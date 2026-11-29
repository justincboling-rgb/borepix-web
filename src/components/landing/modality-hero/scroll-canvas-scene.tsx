"use client";

import { cancelFrame, frame, type FrameData } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { getLenis, subscribeLenis } from "@/lib/scroll/lenis";
import { useHeroProgress } from "./progress-store";
import type { ModalityScene } from "./scene/modality-scene";
import type { SceneQuality } from "./scene/types";

/** Cached per page load: probing creates a throwaway context, so do it once. */
let webglSupport: boolean | null = null;

function supportsWebGL(): boolean {
  if (webglSupport !== null) return webglSupport;
  try {
    // three r180 needs WebGL2. The probe canvas is a throwaway, never the scene's canvas: releasing its
    // context right away keeps it from counting toward the browser's live-context limit.
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2");
    webglSupport = gl !== null;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webglSupport = false;
  }
  return webglSupport;
}

function pickQuality(): SceneQuality {
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const narrow = window.innerWidth < 768;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return coarse || narrow || (typeof memory === "number" && memory <= 4) ? "low" : "high";
}

/** Run once the main thread is idle (text paints first), with a timeout; returns a canceller. */
function whenIdle(callback: () => void): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(callback, { timeout: 1200 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(callback, 200);
  return () => window.clearTimeout(id);
}

const clampUnit = (v: number) => Math.min(0.5, Math.max(-0.5, v));

/** Consecutive on-demand frames allowed while settling under reduced motion (a guard, not a loop). */
const MAX_SETTLE_FRAMES = 90;

/**
 * The hero's WebGL stage. Renders a transparent canvas over a soft pink loading glow; once the
 * code-split scene has drawn its first frame the canvas fades in and the glow fades out. The scene
 * reads the hero frame from the progress store every animation frame (framer-motion's frameloop, the
 * same rAF that ticks Lenis), only while the stage is on screen and the tab is visible. Under
 * prefers-reduced-motion it draws on demand instead.
 *
 * Give it a sized, positioned box through `className` (for example `absolute inset-0`).
 */
export function ScrollCanvasScene({ className }: { className?: string }) {
  const store = useHeroProgress();
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas || !supportsWebGL()) return;

    let disposed = false;
    let teardown: (() => void) | null = null;

    const start = (mod: typeof import("./scene/modality-scene")) => {
      const reduceMq = window.matchMedia("(prefers-reduced-motion: reduce)");
      let reduce = reduceMq.matches;

      let scene: ModalityScene;
      try {
        scene = new mod.ModalityScene(canvas, { quality: pickQuality(), reducedMotion: reduce });
      } catch (error) {
        // WebGL context or a machine build failed: keep the glow. Surface it while developing.
        if (process.env.NODE_ENV !== "production") console.error("[ScrollCanvasScene]", error);
        return;
      }

      let looping = false;
      let sized = false;
      let onScreen = true;
      let pageVisible = !document.hidden;
      let contextLost = false;
      let settleFrames = 0;
      let shown = false;

      const canDraw = () => sized && onScreen && pageVisible && !contextLost;

      const draw = (timestamp: number): boolean => {
        scene.setFrame(store.get());
        const moving = scene.render(timestamp);
        if (!shown) {
          shown = true;
          setReady(true);
        }
        return moving;
      };

      // Continuous loop (motion allowed), on framer's frameloop so it shares Lenis's rAF. It runs in the
      // postRender step, the last one: the controller may write the frame from a render-step callback
      // scheduled during Lenis's update, and a keepAlive render callback would run before it (Set
      // insertion order) and draw last frame's progress. postRender always sees this frame's value.
      const tick = ({ timestamp }: FrameData) => {
        draw(timestamp);
      };

      // On-demand frame (reduced motion): draws once, repeats only while the scene reports movement.
      const tickOnce = ({ timestamp }: FrameData) => {
        if (looping || !canDraw()) return;
        if (draw(timestamp) && settleFrames++ < MAX_SETTLE_FRAMES) frame.postRender(tickOnce);
      };

      const sync = () => {
        const want = canDraw() && !reduce;
        if (want && !looping) {
          looping = true;
          frame.postRender(tick, true);
        } else if (!want && looping) {
          looping = false;
          cancelFrame(tick);
        }
      };

      const requestDraw = () => {
        if (looping || !canDraw()) return;
        settleFrames = 0;
        frame.postRender(tickOnce);
      };

      /* size: re-measured on every resize, and on Activity show (the effect re-runs) */
      const measure = () => {
        const w = stage.clientWidth;
        const h = stage.clientHeight;
        sized = w >= 1 && h >= 1;
        if (sized) scene.setSize(w, h, window.devicePixelRatio || 1);
        else scene.setSize(0, 0, 1);
        sync();
        requestDraw();
      };
      const ro = new ResizeObserver(measure);
      ro.observe(stage);
      // Zoom and moving across displays change devicePixelRatio without resizing the box.
      window.addEventListener("resize", measure);

      /* pause off-screen and in background tabs */
      const io = new IntersectionObserver((entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        onScreen = entry.isIntersecting;
        sync();
        requestDraw();
      });
      io.observe(stage);

      const onVisibility = () => {
        pageVisible = !document.hidden;
        sync();
        requestDraw();
      };
      document.addEventListener("visibilitychange", onVisibility);

      /* reduced motion, live */
      const onReduce = () => {
        reduce = reduceMq.matches;
        scene.setReducedMotion(reduce);
        sync();
        requestDraw();
      };
      reduceMq.addEventListener("change", onReduce);

      /* store: frames and mode only matter here in on-demand mode; the loop reads store.get() itself */
      const offFrame = store.subscribe(() => requestDraw());
      const offMode = store.subscribeMode(() => requestDraw());

      /* pointer parallax: desktop pointers only */
      const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
      const onPointerMove = (e: PointerEvent) => {
        if (e.pointerType === "touch") return;
        const r = stage.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return;
        scene.setPointer({
          x: clampUnit((e.clientX - r.left) / r.width - 0.5),
          y: clampUnit((e.clientY - r.top) / r.height - 0.5),
        });
      };
      const onPointerLeave = () => scene.setPointer(null);
      if (finePointer) {
        window.addEventListener("pointermove", onPointerMove, { passive: true });
        document.documentElement.addEventListener("pointerleave", onPointerLeave);
        window.addEventListener("blur", onPointerLeave);
      }

      /* Lenis smooths desktop wheel input; the scene then follows the frame more directly */
      const syncSmoothing = () => scene.setInputSmoothed(getLenis() !== null);
      syncSmoothing();
      const offLenis = subscribeLenis(syncSmoothing);

      /* context loss: stop drawing, let the browser restore it, then rebuild. three restores its own GL
         state but not render-target textures, so the PMREM environment (all the glossy reflections) would
         stay black; a fresh scene regenerates it. */
      const onContextLost = (e: Event) => {
        e.preventDefault();
        contextLost = true;
        sync();
      };
      const onContextRestored = () => {
        frame.postRender(() => {
          if (disposed) return;
          teardown?.();
          teardown = null;
          start(mod);
        });
      };
      canvas.addEventListener("webglcontextlost", onContextLost);
      canvas.addEventListener("webglcontextrestored", onContextRestored);

      measure();

      teardown = () => {
        ro.disconnect();
        io.disconnect();
        window.removeEventListener("resize", measure);
        document.removeEventListener("visibilitychange", onVisibility);
        reduceMq.removeEventListener("change", onReduce);
        offFrame();
        offMode();
        if (finePointer) {
          window.removeEventListener("pointermove", onPointerMove);
          document.documentElement.removeEventListener("pointerleave", onPointerLeave);
          window.removeEventListener("blur", onPointerLeave);
        }
        canvas.removeEventListener("webglcontextlost", onContextLost);
        canvas.removeEventListener("webglcontextrestored", onContextRestored);
        offLenis();
        looping = false;
        cancelFrame(tick);
        cancelFrame(tickOnce);
        // Back to the glow until the next scene draws (Activity keeps this state across hide/show).
        setReady(false);
        scene.dispose();
      };
    };

    const cancelIdle = whenIdle(() => {
      import("./scene/modality-scene")
        .then((mod) => {
          if (!disposed) start(mod);
        })
        .catch(() => {
          // The chunk failed to load: the glow stays, the copy is unaffected.
        });
    });

    return () => {
      disposed = true;
      cancelIdle();
      teardown?.();
      teardown = null;
    };
  }, [store]);

  return (
    <div className={cn("pointer-events-none select-none", className)}>
      <div ref={stageRef} className="relative size-full">
        {/* Loading glow, centered where the machine will stand: 50% / 34% on portrait, 63% / 50% on landscape. */}
        <div
          aria-hidden="true"
          className={cn(
            "absolute inset-0 bg-radial-[ellipse_48%_26%_at_50%_34%] from-pink/16 via-pink/5 to-transparent transition-opacity duration-700 ease-out-expo motion-reduce:transition-none [@media(min-aspect-ratio:21/20)]:bg-radial-[ellipse_30%_40%_at_63%_50%]",
            ready ? "opacity-0" : "opacity-100",
          )}
        />
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className={cn(
            "absolute inset-0 block size-full transition-opacity duration-700 ease-out-expo motion-reduce:transition-none",
            ready ? "opacity-100" : "opacity-0",
          )}
        />
      </div>
    </div>
  );
}
