"use client";

import { useEffect } from "react";

/**
 * Circle-fill hover effect for every element with `data-circle-fill="primary" | "secondary" | "ghost" | "icon"`.
 *
 * Mounted once in the root layout. One pair of delegated `pointerover` / `pointerout` listeners on the
 * document drives every host, so server components, `onClick`, `disabled` and `next/link` stay untouched.
 *
 * - On a mouse entering a host, a circle grows from the exact entry point (relative to the host's
 *   bounding box) until it covers the farthest corner (`Math.hypot` to all four corners, diameter =
 *   2 × that distance), so the sweep takes the same 0.8 s from the centre or from an edge. On leaving it
 *   shrinks toward the exit point. An enter during a leave (or the reverse) tweens on from the current
 *   circle: one tween per host, `overwrite: true`, each host's tweens held in its own `gsap.context()`.
 * - Touch and pen get no effect (their plain CSS states apply), nor do disabled hosts, and nothing
 *   runs under `prefers-reduced-motion: reduce`: the host's `cf-hover:` classes give the end state
 *   instantly instead.
 * - GSAP is imported on the first qualifying hover, so it is not in the initial bundle.
 * - The markup injected into a host is `<span data-cf-clip aria-hidden="true"><span data-cf-dot>` (first
 *   child). While the mouse is over the host it carries `data-cf-active` (stands the CSS hover background
 *   down); from the entry until the dot has fully shrunk it carries `data-cf-live` (holds the label colour
 *   that contrasts with the fill). Styles live in the "Circle fill" block of `src/app/globals.css`.
 */
export function CircleFill() {
  useEffect(() => createCircleFill(), []);
  return null;
}

type Gsap = (typeof import("gsap"))["gsap"];
type GsapContext = ReturnType<Gsap["context"]>;

const HOST_SELECTOR = "[data-circle-fill]";
const DURATION = 0.8;
const EASE = "expo.out";

/** Module-level so StrictMode remounts and route changes share one download. Reset on failure to allow a retry. */
let gsapPromise: Promise<Gsap> | null = null;

function loadGsap(): Promise<Gsap> {
  gsapPromise ??= import("gsap").then(
    (mod) => mod.gsap ?? mod.default,
    (error: unknown) => {
      gsapPromise = null;
      throw error;
    },
  );
  return gsapPromise;
}

type Circle = { x: number; y: number; r: number };

type HostState = {
  host: HTMLElement;
  clip: HTMLSpanElement;
  dot: HTMLSpanElement;
  /** Circle in the clip's local, untransformed pixels; the tween target. */
  circle: Circle;
  /** Half the dot's box: the clip's diagonal, so the dot never scales above 1 (crisp edges). */
  base: number;
  ctx: GsapContext | null;
  /** Last pointer position, replayed if GSAP finishes loading while the host is still hovered. */
  clientX: number;
  clientY: number;
};

function farthestCorner(x: number, y: number, w: number, h: number) {
  return Math.max(Math.hypot(x, y), Math.hypot(w - x, y), Math.hypot(x, h - y), Math.hypot(w - x, h - y));
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function isDisabled(host: HTMLElement) {
  return host.matches(":disabled") || host.getAttribute("aria-disabled") === "true";
}

function createCircleFill(): () => void {
  const states = new WeakMap<HTMLElement, HostState>();
  /** Hosts under the mouse right now. */
  const hovered = new Set<HostState>();
  /** Hosts with a visible or animating circle; cleaned up on unmount. */
  const live = new Set<HostState>();
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let gsap: Gsap | null = null;
  let failed = false;
  let destroyed = false;

  // Never inject into server markup React has not hydrated yet (a Suspense boundary still streaming in):
  // an unexpected first child would fail its hydration. React tags every node it owns with one
  // `__reactFiber$<id>` key; read it off <body> (hydrated with the root). If React ever renames it, the
  // guard switches itself off rather than disabling the effect.
  const fiberKey = Object.keys(document.body).find((key) => key.startsWith("__reactFiber$")) ?? null;
  const isHydrated = (host: HTMLElement) => fiberKey === null || fiberKey in host;

  // React replaces a host's children through `textContent` when its only child is a string that changes
  // ("Copy" → "Copied"), which drops the clip: put it back before the next paint. A host that turns
  // disabled while hovered (a pending submit) lets go of its fill.
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      const state = states.get(record.target as HTMLElement);
      if (!state) continue;
      if (record.type === "childList" && state.clip.parentNode !== state.host) mountClip(state);
      if (record.type === "attributes" && hovered.has(state) && isDisabled(state.host)) {
        hovered.delete(state);
        state.host.removeAttribute("data-cf-active");
        if (gsap) shrink(state, state.clientX, state.clientY);
        else reset(state);
      }
    }
  });

  function mountClip(state: HostState) {
    state.host.insertBefore(state.clip, state.host.firstChild);
  }

  function ensureState(host: HTMLElement): HostState {
    const existing = states.get(host);
    if (existing) {
      if (existing.clip.parentNode !== host) mountClip(existing);
      return existing;
    }

    // Reuse markup left by an earlier mount (StrictMode, fast refresh) instead of stacking a second clip.
    let clip = host.querySelector<HTMLSpanElement>(":scope > [data-cf-clip]");
    let dot = clip?.querySelector<HTMLSpanElement>("[data-cf-dot]") ?? null;
    if (!clip || !dot) {
      clip?.remove();
      clip = document.createElement("span");
      clip.setAttribute("data-cf-clip", "");
      clip.setAttribute("aria-hidden", "true");
      dot = document.createElement("span");
      dot.setAttribute("data-cf-dot", "");
      clip.appendChild(dot);
    }
    dot.style.transform = "scale(0)";

    const state: HostState = {
      host,
      clip,
      dot,
      circle: { x: 0, y: 0, r: 0 },
      base: 0,
      ctx: null,
      clientX: 0,
      clientY: 0,
    };
    states.set(host, state);
    if (clip.parentNode !== host) mountClip(state);
    observer.observe(host, { childList: true, attributes: true, attributeFilter: ["disabled", "aria-disabled"] });
    return state;
  }

  /** Pointer position in the clip's local pixels; also resizes the dot if the host changed size. */
  function measure(state: HostState, clientX: number, clientY: number) {
    const { clip, dot } = state;
    const rect = clip.getBoundingClientRect();
    const w = clip.offsetWidth;
    const h = clip.offsetHeight;
    if (!w || !h || !rect.width || !rect.height) return null;
    // offset* sizes ignore transforms; the ratio undoes e.g. an active:scale press on the host.
    const x = clamp(((clientX - rect.left) * w) / rect.width, 0, w);
    const y = clamp(((clientY - rect.top) * h) / rect.height, 0, h);
    const base = Math.ceil(Math.hypot(w, h));
    if (base !== state.base) {
      state.base = base;
      dot.style.width = dot.style.height = `${base * 2}px`;
    }
    return { x, y, w, h };
  }

  function paint(state: HostState) {
    const { circle, base, dot } = state;
    const scale = base > 0 ? circle.r / base : 0;
    dot.style.transform = `translate(${circle.x - base}px, ${circle.y - base}px) scale(${scale})`;
  }

  function setFull(state: HostState, full: boolean) {
    state.clip.toggleAttribute("data-cf-full", full);
  }

  function tween(state: HostState, to: Partial<Circle>, onComplete?: () => void) {
    if (!gsap) return;
    const g = gsap;
    // Kill this host's running tween without reverting it, so the next one starts from the current circle.
    state.ctx ??= g.context(() => {});
    state.ctx.kill(false);
    state.ctx.add(() => {
      g.to(state.circle, {
        ...to,
        duration: DURATION,
        ease: EASE,
        overwrite: true,
        onUpdate: () => paint(state),
        onComplete,
      });
    });
  }

  function reset(state: HostState) {
    state.ctx?.kill(false);
    state.circle.r = 0;
    setFull(state, false);
    paint(state);
    state.host.removeAttribute("data-cf-active");
    state.host.removeAttribute("data-cf-live");
    hovered.delete(state);
    live.delete(state);
  }

  function grow(state: HostState) {
    const m = measure(state, state.clientX, state.clientY);
    if (!m) return;
    const target = farthestCorner(m.x, m.y, m.w, m.h);
    const { circle } = state;
    live.add(state);

    if (circle.r < 0.5) {
      // From rest: start as a point at the entry.
      circle.x = m.x;
      circle.y = m.y;
      circle.r = 0;
      paint(state);
      tween(state, { r: target }, () => setFull(state, true));
    } else if (farthestCorner(circle.x, circle.y, m.w, m.h) <= circle.r) {
      // Re-entered before the shrink uncovered anything: swap for the equivalent full circle.
      state.ctx?.kill(false);
      Object.assign(circle, { x: m.x, y: m.y, r: target });
      paint(state);
      setFull(state, true);
    } else {
      // Mid-shrink: grow back from the current circle toward the new entry point.
      tween(state, { x: m.x, y: m.y, r: target }, () => setFull(state, true));
    }
  }

  function shrink(state: HostState, clientX: number, clientY: number) {
    const { circle, clip } = state;
    if (!state.host.isConnected || circle.r < 0.5) {
      reset(state);
      return;
    }
    const m = measure(state, clientX, clientY);
    if (!m) {
      reset(state);
      return;
    }
    const full = clip.hasAttribute("data-cf-full") || farthestCorner(circle.x, circle.y, m.w, m.h) <= circle.r;
    setFull(state, false);
    // Only a shrink that runs to the end lets go of the label colour; a re-entry kills it first.
    const done = () => {
      live.delete(state);
      state.host.removeAttribute("data-cf-live");
    };
    if (full) {
      // Fully covered: recentre on the exit point at the size that still covers (no visible change),
      // then contract into it.
      Object.assign(circle, { x: m.x, y: m.y, r: farthestCorner(m.x, m.y, m.w, m.h) });
      paint(state);
      tween(state, { r: 0 }, done);
    } else {
      tween(state, { x: m.x, y: m.y, r: 0 }, done);
    }
  }

  function enter(host: HTMLElement, event: PointerEvent) {
    if (failed || reducedMotion.matches || isDisabled(host) || !isHydrated(host)) return;
    const state = ensureState(host);
    state.clientX = event.clientX;
    state.clientY = event.clientY;
    hovered.add(state);
    host.setAttribute("data-cf-active", "");
    host.setAttribute("data-cf-live", "");

    if (gsap) {
      grow(state);
      return;
    }
    loadGsap().then(
      (loaded) => {
        gsap = loaded;
        if (destroyed) return;
        for (const pending of hovered) grow(pending);
      },
      () => {
        // Chunk failed (offline): give the hover back to CSS.
        failed = true;
        for (const pending of [...hovered]) reset(pending);
      },
    );
  }

  function leave(state: HostState, event: PointerEvent) {
    hovered.delete(state);
    state.host.removeAttribute("data-cf-active");
    if (gsap) shrink(state, event.clientX, event.clientY);
    else reset(state);
  }

  function onPointerOver(event: PointerEvent) {
    if (event.pointerType !== "mouse") return;
    const target = event.target;
    if (!(target instanceof Element)) return;

    // Self-heal: a host hidden or moved while hovered (React Activity, a closing dialog) may never get
    // its pointerout.
    for (const state of hovered) {
      if (!state.host.contains(target)) leave(state, event);
    }

    const host = target.closest<HTMLElement>(HOST_SELECTOR);
    if (!host) return;
    const from = event.relatedTarget;
    if (from instanceof Node && host.contains(from)) return; // moving between the host's own children
    enter(host, event);
  }

  function onPointerOut(event: PointerEvent) {
    if (event.pointerType !== "mouse") return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const host = target.closest<HTMLElement>(HOST_SELECTOR);
    if (!host) return;
    const to = event.relatedTarget;
    if (to instanceof Node && host.contains(to)) return;
    const state = states.get(host);
    if (state && hovered.has(state)) leave(state, event);
  }

  function onMotionPreference() {
    if (reducedMotion.matches) for (const state of [...live]) reset(state);
  }

  const options: AddEventListenerOptions = { capture: true, passive: true };
  document.addEventListener("pointerover", onPointerOver, options);
  document.addEventListener("pointerout", onPointerOut, options);
  reducedMotion.addEventListener("change", onMotionPreference);

  return () => {
    destroyed = true;
    document.removeEventListener("pointerover", onPointerOver, options);
    document.removeEventListener("pointerout", onPointerOut, options);
    reducedMotion.removeEventListener("change", onMotionPreference);
    observer.disconnect();
    for (const state of [...live, ...hovered]) {
      state.ctx?.revert();
      reset(state);
    }
  };
}
