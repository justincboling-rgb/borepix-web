"use client";

import { useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

function subscribe(onChange: () => void): () => void {
  const mq = window.matchMedia(QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

const getSnapshot = () => window.matchMedia(QUERY).matches;
const getServerSnapshot = () => false;

/**
 * The visitor's reduced-motion preference, hydration-safe. It is false on the server and during the
 * hydration render (so the markup matches the server HTML), then React re-renders with the real value.
 * Framer Motion's `useReducedMotion()` reads the media query during hydration instead, so any SSR'd
 * `initial` style that depends on it mismatches for visitors who prefer reduced motion.
 */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
