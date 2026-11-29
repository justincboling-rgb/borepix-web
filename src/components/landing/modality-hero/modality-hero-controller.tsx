"use client";

import { cancelFrame, frame } from "framer-motion";
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentPropsWithoutRef } from "react";
import { getLenis, scrollToTarget, subscribeLenis } from "@/lib/scroll/lenis";
import { HeroProgressContext, createHeroProgressStore, type HeroProgressStore } from "./progress-store";
import { beatStyle, clamp, frameAt, frameForStage, stageTargetProgress, type HeroFrame } from "./stages";

const REDUCE_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onChange: () => void) {
  const mq = window.matchMedia(REDUCE_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
const getReducedMotion = () => window.matchMedia(REDUCE_QUERY).matches;
const getReducedMotionServer = () => false;

/** Below this opacity a copy beat counts as gone: its calls to action go inert and it stops taking pointer input. */
const HIDDEN_OPACITY = 0.08;

type BeatPaintState = { opacity: number; y: number; hidden: boolean | null };

/**
 * Writes one frame to the copy beats, delta-gated, without re-rendering React. The h1 beat is never made
 * inert or aria-hidden (it must stay in the accessibility tree); only its `[data-hero-actions]` row is.
 */
function createPainter(section: HTMLElement) {
  const beats = Array.from(section.querySelectorAll<HTMLElement>("[data-hero-beat]")).map((el) => ({
    el,
    index: Number(el.dataset.heroBeat ?? 0),
    actions: el.querySelector<HTMLElement>("[data-hero-actions]"),
    last: { opacity: -1, y: Number.NaN, hidden: null } as BeatPaintState,
  }));
  let lastProgress = "";

  return (f: HeroFrame) => {
    for (const beat of beats) {
      const style = beatStyle(f, beat.index);
      const opacity = Math.round(style.opacity * 1000) / 1000;
      const y = Math.round(style.y * 100) / 100;
      const { last, el } = beat;
      if (opacity !== last.opacity) {
        el.style.opacity = String(opacity);
        last.opacity = opacity;
      }
      if (y !== last.y) {
        el.style.transform = `translate3d(0, ${y}px, 0)`;
        last.y = y;
      }
      // A row that holds keyboard focus is never made inert under the user (inert would drop focus to
      // <body>); `watchFocus` re-checks it on the frame after focus moves on.
      const focused = beat.actions?.contains(document.activeElement) ?? false;
      const hidden = opacity < HIDDEN_OPACITY && !focused;
      if (hidden !== last.hidden) {
        el.style.pointerEvents = hidden ? "none" : "";
        if (beat.actions) beat.actions.inert = hidden;
        last.hidden = hidden;
      }
    }
    const progress = f.progress.toFixed(3);
    if (progress !== lastProgress) {
      section.style.setProperty("--hero-progress", progress);
      lastProgress = progress;
    }
  };
}

/**
 * Keeps the faded beats out of the tab order when focus, not scroll, moves. The painter only runs on a
 * progress change, so a row kept focusable for the focus it held would otherwise stay reachable at
 * opacity 0 after that focus left it. And when focus does land in a faded beat (Tab to the next link of
 * the row it was kept for), the playhead goes back to that beat, as a browser scrolls a focused element
 * into view, so focus never sits on an invisible control.
 */
function watchFocus(section: HTMLElement, store: HeroProgressStore, paint: (f: HeroFrame) => void) {
  const repaint = () => paint(store.get());
  // On the next frame: during focusout the new target is not focused yet.
  const onFocusOut = () => {
    frame.render(repaint);
  };
  const onFocusIn = (e: FocusEvent) => {
    const target = e.target;
    if (!(target instanceof Element) || !target.closest("[data-hero-actions]")) return;
    const beat = target.closest<HTMLElement>("[data-hero-beat]");
    if (beat && Number(beat.style.opacity || "1") < HIDDEN_OPACITY) store.goTo(Number(beat.dataset.heroBeat ?? 0));
  };
  section.addEventListener("focusout", onFocusOut);
  section.addEventListener("focusin", onFocusIn);
  return () => {
    section.removeEventListener("focusout", onFocusOut);
    section.removeEventListener("focusin", onFocusIn);
    cancelFrame(repaint);
  };
}

type ModalityHeroControllerProps = ComponentPropsWithoutRef<"section">;

/**
 * The hero's scroll track and playhead. Renders the outer `<section>` (whose height is pure CSS), owns the
 * one progress store and provides it to the stage below.
 *
 * - Scroll mode: progress is how far the page has scrolled through the track while the stage is pinned,
 *   read from Lenis when it runs (desktop, fine pointer) or from native scroll (touch). Computed in
 *   framer-motion's render step, so it lands in the same frame as Lenis's write.
 * - Static mode (prefers-reduced-motion): the track collapses in CSS, nothing follows scroll, and the rail
 *   switches stages instantly.
 *
 * Effects clean up symmetrically, so React Activity hiding and re-showing the route simply re-measures.
 */
export function ModalityHeroController({ children, ...sectionProps }: ModalityHeroControllerProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const [store] = useState(createHeroProgressStore);
  const reducedMotion = useSyncExternalStore(subscribeReducedMotion, getReducedMotion, getReducedMotionServer);

  useEffect(() => {
    // During hydration useSyncExternalStore returns the server snapshot (false) and React re-renders with
    // the live value right after this passive flush. Skip that stale pass: under reduced motion it would
    // measure the collapsed track and store a scroll frame the static branch would then start from.
    if (reducedMotion !== getReducedMotion()) return;
    const section = sectionRef.current;
    if (!section) return;
    const paint = createPainter(section);
    const offFocus = watchFocus(section, store, paint);

    if (reducedMotion) {
      store.setMode("static");
      const initial = frameForStage(store.get().active);
      store.set(initial);
      paint(initial);
      store.setGoTo((index) => {
        const next = frameForStage(index);
        store.set(next);
        paint(next);
      });
      return () => {
        offFocus();
        store.setGoTo(null);
      };
    }

    const stage = section.querySelector<HTMLElement>("[data-hero-stage]");
    let top = 0;
    let range = 1;
    let lastProgress = -1;

    // Layout reads only. The stage is 100svh minus the sticky nav, so its height (not innerHeight, which
    // grows when a mobile URL bar collapses) is what the pinned distance is measured against. The stage
    // pins at its sticky `top` (below the nav), so the playhead starts when the track reaches that line.
    const measure = () => {
      if (!section.isConnected || section.offsetParent === null) return; // hidden by Activity
      const rect = section.getBoundingClientRect();
      const pinTop = stage ? Number.parseFloat(getComputedStyle(stage).top) || 0 : 0;
      top = rect.top + window.scrollY - pinTop;
      const stageHeight = stage?.offsetHeight || window.innerHeight;
      range = Math.max(1, section.offsetHeight - stageHeight);
    };

    const update = () => {
      const lenis = getLenis();
      const scroll = lenis ? lenis.scroll : window.scrollY;
      const progress = clamp((scroll - top) / range, 0, 1);
      if (Math.abs(progress - lastProgress) < 1e-5) return;
      lastProgress = progress;
      const next = frameAt(progress);
      store.set(next);
      paint(next);
    };

    const schedule = () => {
      frame.render(update);
    };
    const remeasure = () => {
      frame.read(measure);
      frame.render(update);
    };

    measure();
    store.setMode("scroll");
    update();

    store.setGoTo((index) => {
      measure();
      scrollToTarget(top + stageTargetProgress(index) * range);
    });

    // Lenis emits "scroll" inside its own frame; re-bind whenever the instance is created or destroyed.
    let offLenis: (() => void) | undefined;
    const bindLenis = () => {
      offLenis?.();
      offLenis = getLenis()?.on("scroll", schedule);
      schedule();
    };
    bindLenis();
    const offInstance = subscribeLenis(bindLenis);

    // Native path: touch devices, keyboard scrolling without Lenis, scroll restoration.
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", remeasure);

    // The release banner can collapse after hydration and sections below can change height, which moves
    // the track; observe both the track and the body.
    const ro = new ResizeObserver(remeasure);
    ro.observe(section);
    ro.observe(document.body);

    return () => {
      offFocus();
      offLenis?.();
      offInstance();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", remeasure);
      ro.disconnect();
      cancelFrame(measure);
      cancelFrame(update);
      store.setGoTo(null);
    };
  }, [store, reducedMotion]);

  return (
    <HeroProgressContext.Provider value={store}>
      <section ref={sectionRef} {...sectionProps}>
        {children}
      </section>
    </HeroProgressContext.Provider>
  );
}
