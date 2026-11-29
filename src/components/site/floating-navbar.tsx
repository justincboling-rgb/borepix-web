"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import { cn } from "@/lib/cn";
import { getLenis, subscribeLenis } from "@/lib/scroll/lenis";

/* ───────────────────────── Dock state ─────────────────────────
   The header docks into the floating pill once the page has scrolled DOCK_AFTER px past the point where the
   header sticks (its in-flow top: the height of the release banner above it, or 0 once that is dismissed),
   and settles again only when the page comes back within SETTLE_WITHIN px of that point. The 20px gap is
   hysteresis, so trackpad jitter or a Lenis glide easing out near the line never flickers the shape, and the
   pill only forms once the bar has reached the top edge (never while the banner is still in view). */
const DOCK_AFTER = 24;
const SETTLE_WITHIN = 4;

/** Module-level store: one scroll subscription however many components read it, flipped only on a crossing. */
let docked = false;
let anchor: HTMLElement | null = null;
const listeners = new Set<() => void>();
let detach: (() => void) | null = null;

/** Page scroll at which the header sticks: the document offset of the zero-height anchor just above it. */
function stickAt(): number {
  if (!anchor?.isConnected) return 0;
  return Math.max(0, anchor.getBoundingClientRect().top + window.scrollY);
}

function sync() {
  // Lenis drives the window on desktop, so both values agree; Lenis's is the one being painted mid-glide.
  // Native scroll (touch, reduced motion, /app) has no instance and reads window.scrollY.
  const past = (getLenis()?.scroll ?? window.scrollY) - stickAt();
  const next = docked ? past > SETTLE_WITHIN : past > DOCK_AFTER;
  if (next === docked) return;
  docked = next;
  for (const listener of listeners) listener();
}

function attach(): () => void {
  // Lenis's own scroll event (desktop) plus the native one (touch, reduced motion, keyboard, scrollbar).
  let offLenis: (() => void) | null = null;
  const bindLenis = () => {
    offLenis?.();
    offLenis = getLenis()?.on("scroll", sync) ?? null;
    sync();
  };
  window.addEventListener("scroll", sync, { passive: true });
  // The anchor's offset changes when the banner is dismissed or wraps to another line.
  window.addEventListener("resize", sync, { passive: true });
  const offInstance = subscribeLenis(bindLenis);
  bindLenis();
  return () => {
    window.removeEventListener("scroll", sync);
    window.removeEventListener("resize", sync);
    offInstance();
    offLenis?.();
    offLenis = null;
  };
}

function subscribeDocked(onChange: () => void): () => void {
  listeners.add(onChange);
  detach ??= attach();
  // A remount (StrictMode, React Activity showing the layout again) re-reads the position at once.
  sync();
  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0) {
      detach?.();
      detach = null;
    }
  };
}

const getDocked = () => docked;
const getServerDocked = () => false;

/** True once the page has scrolled past the dock line. False on the server and during hydration. */
export function useHeaderDocked(): boolean {
  return useSyncExternalStore(subscribeDocked, getDocked, getServerDocked);
}

function setAnchor(node: HTMLDivElement | null) {
  anchor = node;
  if (node && listeners.size > 0) sync();
}

/* ───────────────────────── Shell ───────────────────────── */

/* The shape morph. Geometry uses the brand's arrival ease (fast start), so a reversal mid-flight runs the
   same curve forward from wherever the pill is instead of rewinding. */
const EASE = "ease-[cubic-bezier(0.16,1,0.3,1)]";

/* cn() is plain clsx (no tailwind-merge), so each state carries its own full set and no two sets overlap.
   `**:-scroll-mt-20` cancels the root's 5rem scroll-padding-top (meant for in-page anchors) for everything
   in the bar: otherwise focusing a header control while scrolled (Tab, or focus returning to the menu toggle
   or the person icon on Escape) counts as "hidden under the padding" and the browser scrolls the page back
   up to the header's in-flow position. The bar is always on screen, so it never needs scrolling into view. */
const SHELL = "pointer-events-auto absolute border **:-scroll-mt-20";
const SHELL_MOTION =
  "transition-[top,right,bottom,left,border-radius,background-color,border-color,box-shadow,backdrop-filter] " +
  `duration-500 ${EASE} motion-reduce:transition-none`;

/** Settled: the full-width glass bar with a bottom hairline. */
const SHELL_SETTLED =
  "top-0 right-0 bottom-0 left-0 rounded-none border-transparent border-b-white/8 bg-ink/80 " +
  "backdrop-blur-md backdrop-saturate-150";

/**
 * Floating: 10px from the top, 52px tall (its bottom edge stays at 62px, above the hero's 64px pin line),
 * inset 12px from the sides (8px under 360px, where the bar is already full), and 75rem wide once the
 * window allows. The 12px and 75rem rules agree at 1224px, so the edges never jump on resize.
 * (Arbitrary min-[…] variants sort before sm/lg in Tailwind's output, so only min-[…] may set left/right.)
 * The fill is 85% card: over pure white (the dome's MRI scrolling under the pill) text-muted links still
 * hold about 5:1; at 70% they fell below 4.5:1.
 */
const SHELL_FLOATING =
  "top-2.5 right-2 bottom-0.5 left-2 min-[360px]:right-3 min-[360px]:left-3 " +
  "min-[1224px]:right-[calc(50%-37.5rem)] min-[1224px]:left-[calc(50%-37.5rem)] " +
  "rounded-2xl border-white/10 bg-card/85 shadow-panel backdrop-blur-xl backdrop-saturate-[1.8]";

/* The content rides the edges inward: container-x padding when settled, tighter pill padding when floating. */
const NAV = "mx-auto flex h-full w-full max-w-[80rem] items-center justify-between gap-4 xl:gap-6";
const NAV_MOTION = `transition-[padding] duration-500 ${EASE} motion-reduce:transition-none`;
const NAV_SETTLED = "px-4 sm:px-6 lg:px-8";
const NAV_FLOATING = "px-2 min-[360px]:px-3 sm:px-4 lg:px-5";

type Props = {
  ref?: Ref<HTMLElement>;
  /** Keep the settled bar while true, whatever the scroll position (the open mobile menu sits under it). */
  settled?: boolean;
  /** The primary navigation's contents: logo, links and actions. */
  children: ReactNode;
  /** Rendered inside the header after the bar, positioned against it (the mobile menu panel). */
  overlay?: ReactNode;
  /** Accessible name of the primary navigation landmark. */
  label?: string;
};

/**
 * The site header's shell. It keeps one constant 64px box in the page flow (sticky under the release
 * banner), and only the glass layer inside it changes shape: a full-width bar at the top of the page, a
 * floating, inset, rounded pill once the page scrolls past the dock line. The swap is a `data-state`
 * toggle with CSS transitions, never a per-frame scroll scrub, and it is instant under reduced motion.
 *
 * The header box itself ignores the pointer, so the transparent margin around the pill lets clicks and
 * wheel input reach the page; the bar and the overlay take pointer events back.
 */
export function FloatingNavbar({ ref, settled = false, children, overlay, label = "Primary" }: Props) {
  const docked = useHeaderDocked();
  const floating = docked && !settled;

  // Transitions switch on two frames after mount, so a page restored mid-scroll paints the pill at once
  // instead of morphing into it on load.
  const [animate, setAnimate] = useState(false);
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setAnimate(true));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, []);

  return (
    <>
      {/* Zero-height marker of the header's in-flow top, the scroll offset where it sticks. */}
      <div ref={setAnchor} aria-hidden className="h-0" />
      <header
        ref={ref}
        data-state={floating ? "floating" : "settled"}
        className="pointer-events-none sticky top-0 z-50 h-16"
      >
        <div data-nav-shell className={cn(SHELL, floating ? SHELL_FLOATING : SHELL_SETTLED, animate && SHELL_MOTION)}>
          <nav aria-label={label} className={cn(NAV, floating ? NAV_FLOATING : NAV_SETTLED, animate && NAV_MOTION)}>
            {children}
          </nav>
        </div>
        {overlay}
      </header>
    </>
  );
}
