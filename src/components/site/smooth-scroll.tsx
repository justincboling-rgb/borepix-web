"use client";

import { cancelFrame, frame, type FrameData } from "framer-motion";
import Lenis from "lenis";
import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { getLenis, haltScrollInertia, setLenis } from "@/lib/scroll/lenis";

/**
 * Lenis runs only for a fine, hovering pointer (mouse or trackpad) without a reduced-motion preference.
 * Touch-first devices keep native scrolling: syncTouch is off anyway, and Lenis's non-passive touch
 * listeners would only add latency there.
 */
const SMOOTH_QUERY = "(prefers-reduced-motion: no-preference) and (hover: hover) and (pointer: fine)";

let smoothQuery: MediaQueryList | null = null;
function getSmoothQuery(): MediaQueryList {
  smoothQuery ??= window.matchMedia(SMOOTH_QUERY);
  return smoothQuery;
}

function subscribeSmoothQuery(onChange: () => void): () => void {
  const mql = getSmoothQuery();
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}

/**
 * Panels marked `data-lenis-prevent-overflow` scroll natively only while they actually overflow (the
 * legal TOC at lg+ on a short window). When they fit, wheel input over them stays smooth like the page.
 * Always-scrollable overlays use the plain `data-lenis-prevent` attribute instead.
 */
function preventIfOverflowing(node: HTMLElement): boolean {
  return (
    node instanceof HTMLElement &&
    node.hasAttribute("data-lenis-prevent-overflow") &&
    node.scrollHeight > node.clientHeight + 1
  );
}

/** Live, so plugging in a mouse or switching reduced motion on creates or destroys Lenis. */
function useSmoothScrollAllowed(): boolean {
  return useSyncExternalStore(
    subscribeSmoothQuery,
    () => getSmoothQuery().matches,
    () => false,
  );
}

/**
 * Site-wide Lenis smooth scrolling for the marketing pages. Mounted once in (marketing)/layout.tsx, not
 * in the root layout: /app and (auth) keep native scrolling for their own scroll containers and native
 * dialogs. With cacheComponents the marketing subtree is hidden while /app is shown, so this instance is
 * destroyed there and created again on return.
 *
 * Lenis is ticked from framer-motion's frameloop (update step), so Lenis, the hero controller and the
 * hero's WebGL render share one rAF and run in a fixed order. Other code reaches the instance through
 * src/lib/scroll/lenis.ts. The modal scroll lock in ui/sheet.tsx subscribes to instance changes while it
 * is held, so an instance created during an open modal is stopped right away.
 */
export function SmoothScroll(): null {
  const enabled = useSmoothScrollAllowed();
  const pathname = usePathname();

  useEffect(() => {
    if (!enabled) return;
    const lenis = new Lenis({
      autoRaf: false,
      lerp: 0.125,
      smoothWheel: true,
      syncTouch: false,
      anchors: true,
      stopInertiaOnNavigate: true,
      respectReducedMotion: true,
      prevent: preventIfOverflowing,
    });
    const tick = ({ timestamp }: FrameData) => {
      lenis.raf(timestamp);
    };
    frame.update(tick, true);
    setLenis(lenis);
    // Back/forward to another page: kill inertia so Next's scroll restoration wins. Browsers also fire
    // popstate for same-page fragment links, and halting there would cancel the glide `anchors` just
    // started, so only a pathname change counts.
    let lastPath = window.location.pathname;
    const onPopState = () => {
      const path = window.location.pathname;
      if (path !== lastPath) haltScrollInertia();
      lastPath = path;
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      cancelFrame(tick);
      setLenis(null);
      lenis.destroy();
    };
  }, [enabled]);

  // Refresh the scroll limit as soon as a route commits instead of after the ResizeObserver debounce.
  // Never scrollTo here: that would undo Next's hash scrolling and scroll={false}.
  useEffect(() => {
    getLenis()?.resize();
  }, [pathname]);

  return null;
}
