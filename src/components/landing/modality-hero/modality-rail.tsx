"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { cn } from "@/lib/cn";
import { useHeroProgress, type HeroProgressStore } from "./progress-store";
import { STAGES, type HeroFrame } from "./stages";

const pad = (i: number) => String(i + 1).padStart(2, "0");
const serverActive = () => 0;

/** Index of the stage on screen. Re-renders only when it changes: three times per full scroll. */
function useActiveStage(store: HeroProgressStore): number {
  return useSyncExternalStore(store.subscribe, () => store.get().active, serverActive);
}

/** The topline's "01 / MRI" readout. Decorative; the shell renders it inside an aria-hidden row. */
export function ModalityStageLabel({ className }: { className?: string }) {
  const store = useHeroProgress();
  const active = useActiveStage(store);
  const stage = STAGES[active] ?? STAGES[0];
  return (
    <span className={className}>
      <span className="text-blush tabular-nums">{pad(active)}</span>
      <span className="px-1.5 text-subtle">/</span>
      {stage.label}
    </span>
  );
}

/**
 * Bottom rail, after the studio template: a caption row, then one button per machine with a 2px hairline
 * track whose pink fill follows the playhead. Clicking glides the page to that machine's hold (scroll
 * mode) or switches to it instantly (reduced motion). Fills are written per frame through the DOM; React
 * state holds only the active index.
 */
export function ModalityRail() {
  const store = useHeroProgress();
  const active = useActiveStage(store);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const fills = Array.from(root.querySelectorAll<HTMLElement>("[data-rail-fill]"));
    const last = fills.map(() => -1);

    const paint = (f: HeroFrame) => {
      // Static mode has no travel to show: segments up to the active machine read as complete.
      const isStatic = store.getMode() === "static";
      fills.forEach((el, i) => {
        const raw = isStatic ? (i <= f.active ? 1 : 0) : (f.fills[i] ?? 0);
        const value = Math.round(raw * 1000) / 1000;
        if (value === last[i]) return;
        last[i] = value;
        el.style.transform = `scaleX(${value})`;
      });
    };

    paint(store.get());
    const offFrame = store.subscribe(paint);
    const offMode = store.subscribeMode(() => paint(store.get()));
    return () => {
      offFrame();
      offMode();
    };
  }, [store]);

  return (
    <div ref={rootRef} role="group" aria-labelledby="hero-rail-label">
      <p
        id="hero-rail-label"
        className="mb-2 hidden text-[10px] leading-none font-semibold tracking-[0.18em] text-muted uppercase sm:block [@media(max-height:620px)]:hidden"
      >
        Explore the modalities
      </p>

      <ol className="grid grid-cols-3 gap-3 sm:gap-6 lg:gap-8">
        {STAGES.map((stage, i) => {
          const isActive = i === active;
          return (
            <li key={stage.id} className="min-w-0">
              <button
                type="button"
                onClick={() => store.goTo(i)}
                // Lower-case only the caption's first letter, so "Mobile C-arm" reads "mobile C-arm".
                aria-label={`Show the ${stage.label}, ${stage.caption.charAt(0).toLowerCase()}${stage.caption.slice(1)}`}
                aria-current={isActive ? "step" : undefined}
                className="group flex min-h-11 w-full flex-col items-stretch justify-center gap-2 rounded-md py-2 text-left"
              >
                <span aria-hidden className="relative block h-0.5 w-full rounded-full bg-white/10">
                  <span
                    data-rail-fill
                    className={cn(
                      "absolute inset-0 origin-left rounded-full bg-pink [transform:scaleX(0)]",
                      isActive && "shadow-[0_0_10px_color-mix(in_srgb,var(--color-pink)_55%,transparent)]",
                    )}
                  />
                </span>
                <span className="flex min-w-0 items-baseline gap-2">
                  <span
                    className={cn(
                      "hidden text-[10px] font-semibold tabular-nums sm:inline",
                      isActive ? "text-blush" : "text-muted",
                    )}
                  >
                    {pad(i)}
                  </span>
                  <span
                    className={cn(
                      "truncate text-xs font-medium tracking-[0.01em] transition-colors duration-150 sm:text-[0.8125rem]",
                      isActive ? "text-fg" : "text-muted group-hover:text-silver",
                    )}
                  >
                    {stage.label}
                  </span>
                </span>
                <span className="hidden truncate text-[10px] leading-none font-medium tracking-[0.13em] text-muted uppercase sm:block [@media(max-height:620px)]:hidden">
                  {stage.caption}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
