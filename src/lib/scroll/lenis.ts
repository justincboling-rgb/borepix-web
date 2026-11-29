import type Lenis from "lenis";
import { useSyncExternalStore } from "react";

/**
 * Module-level handle to the page's Lenis instance, so non-React code (the modal scroll lock in
 * ui/sheet.tsx, the mobile menu, the hero controller) can stop, start or follow it.
 *
 * Lenis is created by <SmoothScroll /> in the marketing layout, and only on devices with a fine,
 * hovering pointer and no reduced-motion preference. Everywhere else this stays null and callers fall
 * back to native scrolling. Note: `window.lenis` is NOT the instance (Lenis only stores version flags there).
 */

let instance: Lenis | null = null;
const listeners = new Set<() => void>();

export function getLenis(): Lenis | null {
  return instance;
}

export function setLenis(next: Lenis | null): void {
  instance = next;
  for (const l of listeners) l();
}

/** Subscribe to the instance being created or destroyed. */
export function subscribeLenis(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The current Lenis instance, or null (server, first render, touch devices, reduced motion). */
export function useLenisInstance(): Lenis | null {
  return useSyncExternalStore(subscribeLenis, getLenis, () => null);
}

/** Kill wheel inertia before a programmatic navigation or on back/forward. Never un-stops a modal lock. */
export function haltScrollInertia(): void {
  const lenis = instance;
  if (!lenis || lenis.isStopped) return;
  lenis.stop();
  lenis.start(); // stop() + start() is the public route to Lenis's private reset()
}

/** Pause page scrolling while a modal layer is open. Pair every call with resumePageScroll(). */
export function pausePageScroll(): void {
  instance?.stop();
}

export function resumePageScroll(): void {
  instance?.start();
}

/**
 * Scroll the page to a Y offset, a selector or an element: a Lenis glide when Lenis runs, otherwise
 * native smooth scrolling (instant under prefers-reduced-motion).
 */
export function scrollToTarget(target: number | string | HTMLElement, opts?: { immediate?: boolean }): void {
  const lenis = instance;
  if (lenis) {
    lenis.scrollTo(target, { immediate: opts?.immediate ?? false });
    return;
  }
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const behavior: ScrollBehavior = opts?.immediate || reduce ? "auto" : "smooth";
  if (typeof target === "number") {
    window.scrollTo({ top: target, behavior });
    return;
  }
  const el = typeof target === "string" ? document.querySelector<HTMLElement>(target) : target;
  el?.scrollIntoView({ behavior, block: "start" });
}
