"use client";

import { cancelFrame, frame } from "framer-motion";
import { useEffect, useRef, type CSSProperties } from "react";
import { useHeroProgress } from "./progress-store";
import { STAGES, smoothstep, type HeroFrame } from "./stages";

const PARALLAX_QUERY = "(hover: hover) and (pointer: fine)";
const REDUCE_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * First-paint size, before fonts load and the real measurement replaces it: the widest line's character
 * count times an average Geist 880 advance at -0.07em, capped at 19vw. Pure, so the server and client agree.
 */
function initialSize(lines: readonly [string, string]): string {
  const chars = Math.max(lines[0].length, lines[1].length);
  return `min(19vw, calc((100vw - 2.5rem) / ${(chars * 0.62).toFixed(2)}))`;
}

/** Horizontal breathing room the widest line keeps from the stage edges. */
const gutterFor = (width: number) => (width < 640 ? 20 : width < 1024 ? 32 : 48);

/**
 * Giant two-line words behind the machine ("MRI / MACHINE" ...), after the studio template's background
 * word. Decorative and aria-hidden. Each word is fitted so its widest line spans the stage minus gutters
 * (capped at 19vw), and the three cross-fade with the playhead: no React re-render per frame, only
 * delta-gated opacity and transform writes. Static mode switches instantly because its frames are whole
 * stages. Fine pointers get a slight parallax.
 */
export function ModalityWatermark() {
  const store = useHeroProgress();
  const rootRef = useRef<HTMLDivElement>(null);
  const parallaxRef = useRef<HTMLDivElement>(null);

  // Scroll-linked cross-fade.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const words = Array.from(root.querySelectorAll<HTMLElement>("[data-watermark-word]"));
    const last = words.map(() => ({ opacity: -1, y: Number.NaN }));

    const paint = (f: HeroFrame) => {
      words.forEach((el, i) => {
        const opacity = Math.round(smoothstep(0.35, 1, f.weights[i] ?? 0) * 1000) / 1000;
        // Words the playhead has passed drift up; upcoming words wait slightly below.
        const direction = i < f.stage ? -1 : 1;
        const y = Math.round(direction * (1 - opacity) * 10 * 100) / 100;
        const prev = last[i];
        if (opacity === prev.opacity && y === prev.y) return;
        prev.opacity = opacity;
        prev.y = y;
        el.style.opacity = String(opacity);
        el.style.transform = `translate3d(0, ${y}px, 0) scale(${(0.95 + 0.05 * opacity).toFixed(4)})`;
      });
    };

    paint(store.get());
    return store.subscribe(paint);
  }, [store]);

  // Fit each word to the stage width. Re-runs on resize and once the display font has loaded.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const words = Array.from(root.querySelectorAll<HTMLElement>("[data-watermark-word]"));
    let alive = true;

    const fit = () => {
      if (!alive) return;
      const stage = root.offsetParent as HTMLElement | null; // null while hidden by Activity
      if (!stage) return;
      const width = stage.clientWidth;
      const height = stage.clientHeight;
      if (!width || !height) return;
      const available = width - gutterFor(width) * 2;
      // 19vw cap; two lines at 0.85 line-height also stay within ~60% of the stage height.
      const cap = Math.min(width * 0.19, height * 0.34);
      // Read everything first, then write, so the browser lays out once.
      const measured = words.map((el) => ({
        el,
        size: Number.parseFloat(getComputedStyle(el).fontSize),
        lineWidth: el.offsetWidth,
      }));
      for (const { el, size, lineWidth } of measured) {
        if (!size || !lineWidth) continue;
        const next = Math.min(cap, (size * available) / lineWidth);
        el.style.setProperty("--wm-size", `${next.toFixed(1)}px`);
      }
    };

    const ro = new ResizeObserver(fit);
    ro.observe(root.offsetParent ?? root);
    const fonts = document.fonts;
    void fonts?.ready.then(fit);
    fonts?.addEventListener("loadingdone", fit);

    return () => {
      alive = false;
      ro.disconnect();
      fonts?.removeEventListener("loadingdone", fit);
    };
  }, []);

  // Pointer parallax: desktop fine pointers only, never under reduced motion.
  useEffect(() => {
    const el = parallaxRef.current;
    if (!el) return;
    const fine = window.matchMedia(PARALLAX_QUERY);
    const reduce = window.matchMedia(REDUCE_QUERY);
    let x = 0;
    let y = 0;
    let attached = false;

    const apply = () => {
      el.style.transform = `translate3d(${(x * -14).toFixed(2)}px, ${(y * -8).toFixed(2)}px, 0)`;
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      x = (event.clientX / window.innerWidth) * 2 - 1;
      y = (event.clientY / window.innerHeight) * 2 - 1;
      frame.render(apply);
    };
    const sync = () => {
      const want = fine.matches && !reduce.matches;
      if (want && !attached) {
        window.addEventListener("pointermove", onMove, { passive: true });
        attached = true;
      } else if (!want && attached) {
        window.removeEventListener("pointermove", onMove);
        attached = false;
        cancelFrame(apply);
        el.style.transform = "";
      }
    };

    sync();
    fine.addEventListener("change", sync);
    reduce.addEventListener("change", sync);
    return () => {
      fine.removeEventListener("change", sync);
      reduce.removeEventListener("change", sync);
      window.removeEventListener("pointermove", onMove);
      cancelFrame(apply);
      el.style.transform = "";
    };
  }, []);

  return (
    <div
      ref={rootRef}
      aria-hidden
      className="pointer-events-none absolute inset-x-0 top-[21%] z-[1] -translate-y-1/2 select-none [@media(min-aspect-ratio:21/20)]:top-[38%]"
    >
      <div
        ref={parallaxRef}
        className="grid place-items-center duration-700 ease-out [@media(hover:hover)_and_(pointer:fine)]:transition-transform"
      >
        {STAGES.map((stage, i) => (
          <div
            key={stage.id}
            data-watermark-word
            className="[grid-area:1/1] text-center font-display text-[length:var(--wm-size,var(--wm-default))] leading-[0.85] font-[880] tracking-[-0.07em] whitespace-nowrap text-blush/[0.09] uppercase will-change-[opacity,transform] [@media(min-aspect-ratio:21/20)]:text-blush/[0.07]"
            style={{ "--wm-default": initialSize(stage.watermark), opacity: i === 0 ? 1 : 0 } as CSSProperties}
          >
            <span className="block">{stage.watermark[0]}</span>
            <span className="block">{stage.watermark[1]}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
