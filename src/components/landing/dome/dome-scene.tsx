"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Check, ChevronUp, Layers, Loader2, Play, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { larmorMHz } from "@/lib/mri-physics";
import { getLenis } from "@/lib/scroll/lenis";
import type { SceneQuality } from "@/components/landing/modality-hero/scene/types";
import { DomeModel, type PinProjection, type ScanPhase } from "./dome-three";
import { DOME_PARTS, type DomePart } from "./parts";

type Props = {
  className?: string;
  /** Called when WebGL cannot be created; the parent swaps in the static fallback. */
  onUnsupported?: () => void;
};

type TableEnd = "out" | "in" | "between";

const PHASE_LABEL: Record<ScanPhase, string> = {
  idle: "Idle",
  advancing: "Table advancing",
  scanning: "Scanning",
  returning: "Table returning",
};

/** Announced once per phase change, so assistive tech is never flooded by the per-frame readout. */
const PHASE_ANNOUNCEMENT: Record<ScanPhase, string> = {
  idle: "",
  advancing: "Scan started. Table advancing to isocenter.",
  scanning: "Scanning. RF pulses and gradient switching.",
  returning: "Scan complete. Table returning.",
};

/** Drag sensitivity: about half a degree per CSS pixel. */
const YAW_PER_PX = Math.PI / 400;
const PITCH_PER_PX = Math.PI / 900;
const KEY_YAW = (15 * Math.PI) / 180;
const KEY_PITCH = (5 * Math.PI) / 180;
/** Explode spring stiffness per source: brisk under Lenis (already smoothed), softer on native scroll. */
const OMEGA_TOGGLE = 5.2;
const OMEGA_SCROLL_LENIS = 18;
const OMEGA_SCROLL_NATIVE = 9;
/** After the toggle, scroll takes over again once its own explode value agrees with the toggle's (±). */
const SCROLL_RESUME = 0.04;

/** Cached per page load: probing creates a throwaway context, so do it once (as the hero does). */
let webglSupport: boolean | null = null;

function supportsWebGL(): boolean {
  if (webglSupport !== null) return webglSupport;
  try {
    // three r180 needs WebGL2. Release the probe's context at once so it never counts toward the limit.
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

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const pad2 = (n: number) => String(n).padStart(2, "0");

/** Slider value text. Exploded, the couch rolls forward with its layer, so "in" no longer means isocenter. */
function tableText(u: number, exploded: boolean): string {
  if (u > 0.985) return exploded ? "Table in" : "Table at isocenter";
  if (u < 0.015) return "Table out";
  return `Table ${Math.round(u * 100)} percent in`;
}

/**
 * The interactive MRI dome: the landing hero's scanner, split into its five layers. Drag to turn it,
 * explode it (toggle or page scroll), pick a numbered pin or chip to isolate a layer and read about it,
 * slide the table, or run a scan. Per-frame values are written straight to the DOM; React state only
 * tracks discrete UI changes. The canvas is transparent, so the stage has no box of its own.
 *
 * Layout: from lg the canvas fills the stage, the layer list and details sit in a right column and the
 * controls along the bottom left; below lg the list and controls stack under the canvas and the details
 * open as a sheet over the canvas, collapsed to the layer's name until asked for more. An invisible frame
 * element marks where the model may go; the model fits itself to that box, so the layout lives in CSS.
 *
 * Lifecycle: the model is built only once the stage is within a screen of the viewport (also after an
 * Activity reveal of the page), on a canvas created for it and removed with it, so a rebuild never
 * inherits the previous model's WebGL context.
 */
export function DomeScene({ className, onUnsupported }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);
  const sliderRef = useRef<HTMLInputElement>(null);
  const pinRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const chipRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const modelRef = useRef<DomeModel | null>(null);
  const kickRef = useRef<() => void>(() => {});
  const selectedRef = useRef(-1);
  const lastTriggerRef = useRef<HTMLElement | null>(null);
  const sliderDragRef = useRef(false);
  const explodeRef = useRef<{ mode: "scroll" | "manual"; manual: boolean; scroll: number; reduce: boolean }>({
    mode: "scroll",
    manual: false,
    scroll: 0,
    reduce: false,
  });

  const hintId = useId();
  const panelTitleId = useId();

  const [ready, setReady] = useState(false);
  const [exploded, setExploded] = useState(false);
  const [selected, setSelected] = useState(-1);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [phase, setPhase] = useState<ScanPhase>("idle");
  const [tableEnd, setTableEnd] = useState<TableEnd>("out");
  const [announcement, setAnnouncement] = useState("");

  const scanning = phase !== "idle";

  const select = useCallback((index: number, trigger?: HTMLElement | null) => {
    const model = modelRef.current;
    if (model && model.state.scanPhase !== "idle") return;
    const next = index >= 0 && index < DOME_PARTS.length ? index : -1;
    selectedRef.current = next;
    setSelected(next);
    setSheetOpen(false);
    if (trigger) lastTriggerRef.current = trigger;
    model?.select(next);
    setAnnouncement(next >= 0 ? `${DOME_PARTS[next].name} isolated. Other layers dimmed.` : "All layers shown.");
    kickRef.current();
  }, []);

  const toggleSelect = useCallback(
    (index: number, trigger?: HTMLElement | null) => select(selectedRef.current === index ? -1 : index, trigger),
    [select],
  );

  const clearSelection = useCallback(() => {
    if (selectedRef.current < 0) return;
    const active = document.activeElement;
    const inPanel = active instanceof HTMLElement && active.closest("[data-dome-panel]");
    select(-1);
    if (inPanel) (lastTriggerRef.current ?? stageRef.current)?.focus();
  }, [select]);

  /* ───────────── model lifecycle, render loop and events ───────────── */

  useEffect(() => {
    const stage = stageRef.current;
    const host = canvasHostRef.current;
    const frameEl = frameRef.current;
    if (!stage || !host || !frameEl) return;
    if (!supportsWebGL()) {
      onUnsupported?.();
      return;
    }

    let disposed = false;
    let teardown: (() => void) | null = null;

    const start = () => {
      const reduceMq = window.matchMedia("(prefers-reduced-motion: reduce)");
      const ex = explodeRef.current;
      ex.reduce = reduceMq.matches;

      // A fresh canvas per model: dispose() releases its context, so nothing of the last model lingers.
      const canvas = document.createElement("canvas");
      canvas.className = "block size-full";
      host.appendChild(canvas);

      let model: DomeModel;
      try {
        model = new DomeModel(canvas, { quality: pickQuality(), reducedMotion: ex.reduce });
      } catch (error) {
        if (process.env.NODE_ENV !== "production") console.error("[DomeScene]", error);
        canvas.remove();
        onUnsupported?.();
        return;
      }
      modelRef.current = model;
      model.select(selectedRef.current);

      // React state outlives a rebuild (Activity hide and show, context restore) but the model does not: a new
      // model starts idle with the table out, so sync the scan state from it now (without an announcement),
      // or a scan torn down mid-way would leave the controls disabled.
      const initialEnd: TableEnd = model.state.table > 0.985 ? "in" : model.state.table < 0.015 ? "out" : "between";
      setPhase(model.state.scanPhase);
      setTableEnd(initialEnd);
      const statusEl = statusRef.current;

      let stopped = false;
      let warmed = false;
      let raf = 0;
      let sized = false;
      let onScreen = true;
      let pageVisible = !document.hidden;
      let contextLost = false;
      let shown = false;
      let lastPhase: ScanPhase = model.state.scanPhase;
      let lastStatus = "";
      let lastSlider = -1;
      let lastSliderText = "";
      let lastEnd: TableEnd = initialEnd;
      let lastCursor = "";
      const pins: PinProjection[] = [];
      const pinShown: boolean[] = DOME_PARTS.map(() => false);

      const canDraw = () => warmed && sized && onScreen && pageVisible && !contextLost;

      const paint = () => {
        const s = model.state;
        if (s.scanPhase !== lastPhase) {
          lastPhase = s.scanPhase;
          setPhase(s.scanPhase);
          setAnnouncement(PHASE_ANNOUNCEMENT[s.scanPhase]);
          if (s.scanPhase !== "idle" && selectedRef.current >= 0) {
            selectedRef.current = -1;
            setSelected(-1);
          }
        }
        const apart = s.explode > 0.01;
        const status =
          s.scanPhase === "scanning"
            ? `${PHASE_LABEL.scanning} · ${String(Math.round(s.scanProgress * 100)).padStart(3, "0")}%`
            : s.scanPhase === "idle"
              ? `${PHASE_LABEL.idle} · ${s.table > 0.985 ? (apart ? "table in" : "table at isocenter") : s.table < 0.015 ? "table out" : `table ${Math.round(s.table * 100)}% in`}`
              : PHASE_LABEL[s.scanPhase];
        if (status !== lastStatus && statusRef.current) {
          lastStatus = status;
          statusRef.current.textContent = status;
        }
        const slider = sliderRef.current;
        const value = Math.round(s.table * 100);
        const sliderText = tableText(s.table, apart);
        if (
          slider &&
          !sliderDragRef.current &&
          (value !== lastSlider || sliderText !== lastSliderText) &&
          (s.scanPhase !== "idle" || document.activeElement !== slider)
        ) {
          lastSlider = value;
          lastSliderText = sliderText;
          slider.value = String(value);
          slider.setAttribute("aria-valuetext", sliderText);
        }
        const end: TableEnd = s.table > 0.985 ? "in" : s.table < 0.015 ? "out" : "between";
        if (end !== lastEnd) {
          lastEnd = end;
          setTableEnd(end);
        }
        const cursor = s.hovered >= 0 ? "pointer" : "grab";
        if (cursor !== lastCursor && !stage.dataset.dragging) {
          lastCursor = cursor;
          stage.style.cursor = cursor;
        }
        model.projectPins(pins);
        for (let i = 0; i < pins.length; i++) {
          const p = pins[i];
          const el = pinRefs.current[i];
          if (!el) continue;
          el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
          if (pinShown[i] !== p.visible) {
            pinShown[i] = p.visible;
            el.dataset.visible = p.visible ? "true" : "false";
            el.inert = !p.visible;
          }
          el.dataset.dim = p.dim ? "true" : "false";
        }
      };

      const frame = (now: number) => {
        raf = 0;
        if (!canDraw() || stopped) return;
        const moving = model.update(now);
        model.render();
        paint();
        if (!shown) {
          shown = true;
          setReady(true);
        }
        if (moving) raf = requestAnimationFrame(frame);
        else model.resetClock();
      };

      const kick = () => {
        if (!raf && canDraw() && !stopped) raf = requestAnimationFrame(frame);
      };
      kickRef.current = kick;

      /* size and framing: the frame element's box, as fractions of the stage */
      const measure = () => {
        const w = stage.clientWidth;
        const h = stage.clientHeight;
        sized = w >= 1 && h >= 1;
        model.setSize(w, h, window.devicePixelRatio || 1);
        if (sized) {
          model.setFraming({
            left: frameEl.offsetLeft / w,
            right: (frameEl.offsetLeft + frameEl.offsetWidth) / w,
            top: frameEl.offsetTop / h,
            bottom: (frameEl.offsetTop + frameEl.offsetHeight) / h,
          });
        }
        kick();
      };
      const ro = new ResizeObserver(measure);
      ro.observe(stage);
      ro.observe(frameEl);
      window.addEventListener("resize", measure);

      /* scroll-linked explode: from the stage centre at 85% of the viewport height to 35% */
      const applyExplode = () => {
        const reduce = ex.reduce;
        if (ex.mode === "manual" || reduce) {
          model.setExplodeTarget(ex.manual ? 1 : 0, OMEGA_TOGGLE);
          setExploded(ex.manual);
        } else {
          model.setExplodeTarget(ex.scroll, getLenis() ? OMEGA_SCROLL_LENIS : OMEGA_SCROLL_NATIVE);
          setExploded(ex.scroll >= 0.5);
        }
        kick();
      };
      /** Scroll position as explode (0–1); true when it changed. */
      const readScroll = () => {
        const r = stage.getBoundingClientRect();
        const vh = window.innerHeight || 1;
        const c = (r.top + r.height / 2) / vh;
        const p = clamp((0.85 - c) / 0.5, 0, 1);
        const eased = p * p * (3 - 2 * p);
        if (Math.abs(eased - ex.scroll) < 1e-4) return false;
        ex.scroll = eased;
        return true;
      };
      /** The toggle holds until scroll agrees with it, or until the stage leaves the viewport. */
      const resumeScroll = () => {
        if (ex.mode !== "manual") return;
        ex.mode = "scroll";
        if (!ex.reduce) applyExplode();
      };
      const onScroll = () => {
        if (!onScreen || !readScroll()) return;
        if (ex.mode === "manual" && Math.abs(ex.scroll - (ex.manual ? 1 : 0)) < SCROLL_RESUME) resumeScroll();
        else if (ex.mode === "scroll" && !ex.reduce) applyExplode();
      };
      window.addEventListener("scroll", onScroll, { passive: true });
      readScroll();
      applyExplode();

      /* pause off-screen and in background tabs; leaving the viewport hands the explode back to scroll */
      const io = new IntersectionObserver((entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        onScreen = entry.isIntersecting;
        if (onScreen) onScroll();
        else {
          readScroll();
          resumeScroll();
        }
        kick();
      });
      io.observe(stage);
      const onVisibility = () => {
        pageVisible = !document.hidden;
        kick();
      };
      document.addEventListener("visibilitychange", onVisibility);

      const onReduce = () => {
        ex.reduce = reduceMq.matches;
        model.setReducedMotion(ex.reduce);
        applyExplode();
      };
      reduceMq.addEventListener("change", onReduce);

      /* pointer: drag to turn (with inertia), tap or click to pick, hover to highlight */
      type Drag = { id: number; x: number; y: number; sx: number; sy: number; t: number; moved: boolean; vx: number; vy: number; mouse: boolean };
      let drag: Drag | null = null;
      const ndcOf = (e: PointerEvent) => {
        const r = stage.getBoundingClientRect();
        return { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1 };
      };
      const onPointerDown = (e: PointerEvent) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if ((e.target as Element).closest("button, input, a, [data-dome-panel]")) return;
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: e.timeStamp, moved: false, vx: 0, vy: 0, mouse: e.pointerType !== "touch" };
      };
      const onPointerMove = (e: PointerEvent) => {
        // A press released off the stage before the drag took capture: the button is up, so it is over.
        if (drag && e.pointerId === drag.id && e.pointerType !== "touch" && e.buttons === 0) endDrag(e, true);
        if (drag && e.pointerId === drag.id) {
          const dx = e.clientX - drag.x;
          const dy = e.clientY - drag.y;
          const dtMs = Math.max(1, e.timeStamp - drag.t);
          drag.x = e.clientX;
          drag.y = e.clientY;
          drag.t = e.timeStamp;
          if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6) {
            drag.moved = true;
            model.setDragging(true);
            model.setPointer(null);
            stage.dataset.dragging = "true";
            stage.style.cursor = "grabbing";
            try {
              stage.setPointerCapture(e.pointerId);
            } catch {
              // The pointer is already gone.
            }
          }
          if (drag.moved) {
            const yaw = dx * YAW_PER_PX;
            const pitch = drag.mouse ? dy * PITCH_PER_PX : 0;
            model.rotateBy(yaw, pitch);
            const k = 0.35;
            drag.vx = drag.vx * (1 - k) + (yaw / dtMs) * 1000 * k;
            drag.vy = drag.vy * (1 - k) + (pitch / dtMs) * 1000 * k;
          }
          kick();
          return;
        }
        if (e.pointerType === "touch") return;
        model.setPointer(ndcOf(e));
        kick();
      };
      const endDrag = (e: PointerEvent, cancelled: boolean) => {
        if (!drag || e.pointerId !== drag.id) return;
        const d = drag;
        drag = null;
        delete stage.dataset.dragging;
        lastCursor = "";
        if (d.moved) {
          // A pause before release kills the fling.
          const still = e.timeStamp - d.t > 90;
          if (cancelled || still) model.setDragging(false);
          else model.fling(d.vx, d.vy);
        } else if (!cancelled) {
          const hit = model.pick(ndcOf(e));
          if (hit >= 0) toggleSelect(hit, stage);
          else if (selectedRef.current >= 0) select(-1);
        }
        kick();
      };
      const onPointerUp = (e: PointerEvent) => endDrag(e, false);
      const onPointerCancel = (e: PointerEvent) => endDrag(e, true);
      // A release anywhere else (the layer column and controls are siblings of the stage, not children) ends
      // a press that never took capture. Bubble phase, so the stage's own pointerup runs first and picks.
      const onWindowPointerEnd = (e: PointerEvent) => endDrag(e, true);
      const onPointerLeave = (e: PointerEvent) => {
        if (e.pointerType === "touch") return;
        model.setPointer(null);
        kick();
      };
      stage.addEventListener("pointerdown", onPointerDown);
      stage.addEventListener("pointermove", onPointerMove);
      stage.addEventListener("pointerup", onPointerUp);
      stage.addEventListener("pointercancel", onPointerCancel);
      stage.addEventListener("pointerleave", onPointerLeave);
      window.addEventListener("pointerup", onWindowPointerEnd);
      window.addEventListener("pointercancel", onWindowPointerEnd);

      /* context loss: stop, let the browser restore it, then rebuild on a new canvas (the PMREM environment is lost) */
      const onContextLost = (e: Event) => {
        e.preventDefault();
        contextLost = true;
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
      };
      const onContextRestored = () => {
        if (disposed) return;
        teardown?.();
        teardown = null;
        start();
      };
      canvas.addEventListener("webglcontextlost", onContextLost);
      canvas.addEventListener("webglcontextrestored", onContextRestored);

      measure();

      // Programs compile in parallel where the browser can; the loop starts once they are linked.
      model.warm().then(
        () => {
          if (stopped) return;
          warmed = true;
          kick();
        },
        (error: unknown) => {
          if (stopped) return;
          if (process.env.NODE_ENV !== "production") console.error("[DomeScene] warm-up", error);
          warmed = true;
          kick();
        },
      );

      teardown = () => {
        stopped = true;
        kickRef.current = () => {};
        ro.disconnect();
        io.disconnect();
        window.removeEventListener("resize", measure);
        window.removeEventListener("scroll", onScroll);
        document.removeEventListener("visibilitychange", onVisibility);
        reduceMq.removeEventListener("change", onReduce);
        stage.removeEventListener("pointerdown", onPointerDown);
        stage.removeEventListener("pointermove", onPointerMove);
        stage.removeEventListener("pointerup", onPointerUp);
        stage.removeEventListener("pointercancel", onPointerCancel);
        stage.removeEventListener("pointerleave", onPointerLeave);
        window.removeEventListener("pointerup", onWindowPointerEnd);
        window.removeEventListener("pointercancel", onWindowPointerEnd);
        canvas.removeEventListener("webglcontextlost", onContextLost);
        canvas.removeEventListener("webglcontextrestored", onContextRestored);
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        delete stage.dataset.dragging;
        // The next model starts idle with the table out; don't show this one's readout until it paints.
        // (Captured at build: an Activity hide detaches refs before this cleanup runs.)
        if (statusEl) statusEl.textContent = `${PHASE_LABEL.idle} · table out`;
        model.dispose();
        canvas.remove();
        modelRef.current = null;
        setReady(false);
      };
    };

    // Build only near the viewport: an Activity reveal of the page at the top must not rebuild a dome
    // several screens down (while the hero rebuilds too). Same margin as LazyDome.
    const near = new IntersectionObserver(
      (entries) => {
        if (disposed || teardown || !entries.some((entry) => entry.isIntersecting)) return;
        near.disconnect();
        start();
      },
      { rootMargin: "100% 0px" },
    );
    near.observe(stage);
    return () => {
      disposed = true;
      near.disconnect();
      teardown?.();
      teardown = null;
    };
  }, [onUnsupported, select, toggleSelect]);

  /* Escape clears the isolated layer while focus is in the dome (or nowhere, after a pin click). */
  useEffect(() => {
    if (selected < 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const active = document.activeElement;
      if (active && active !== document.body && !rootRef.current?.contains(active)) return;
      clearSelection();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selected, clearSelection]);

  /* ───────────── handlers ───────────── */

  const onStageKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const model = modelRef.current;
    if (!model) return;
    const map: Record<string, [number, number] | "reset"> = {
      ArrowLeft: [-KEY_YAW, 0],
      ArrowRight: [KEY_YAW, 0],
      ArrowUp: [0, KEY_PITCH],
      ArrowDown: [0, -KEY_PITCH],
      Home: "reset",
    };
    const action = map[e.key];
    if (!action) return;
    e.preventDefault();
    if (action === "reset") model.resetView();
    else model.nudge(action[0], action[1]);
    kickRef.current();
  };

  // Pressed follows what the model shows: an isolated layer always shows the exploded view, a scan never does.
  const explodedShown = !scanning && (exploded || selected >= 0);

  const toggleExplode = () => {
    const ex = explodeRef.current;
    const next = !explodedShown;
    if (selected >= 0) select(-1);
    ex.mode = "manual";
    ex.manual = next;
    setExploded(next);
    modelRef.current?.setExplodeTarget(next ? 1 : 0, OMEGA_TOGGLE);
    kickRef.current();
  };

  const runScan = () => {
    const model = modelRef.current;
    if (!model) return;
    if (model.startScan()) {
      selectedRef.current = -1;
      setSelected(-1);
      kickRef.current();
    }
  };

  const resetView = () => {
    modelRef.current?.resetView();
    kickRef.current();
  };

  const active = selected >= 0 ? DOME_PARTS[selected] : null;
  const hover = (i: number) => () => {
    modelRef.current?.setHoverOverride(i);
    kickRef.current();
  };

  return (
    <div ref={rootRef} className={cn("absolute inset-0 flex flex-col select-none lg:block", className)}>
      {/* Canvas stage: drag to turn, click a layer to isolate it. Fills the box from lg, the top part below. */}
      <div
        ref={stageRef}
        role="group"
        tabIndex={0}
        aria-roledescription="3D model"
        aria-label="MRI scanner, five layers"
        aria-describedby={hintId}
        onKeyDown={onStageKey}
        className="relative min-h-0 flex-1 cursor-grab touch-pan-y rounded-2xl outline-offset-[-2px] lg:absolute lg:inset-0 lg:outline-offset-4"
      >
        <p id={hintId} className="sr-only">
          Drag, or use the left and right arrow keys, to turn the scanner; up and down tilt it, Home resets the view. Choose a layer from
          the layer list to isolate it.
        </p>
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-radial-[ellipse_50%_42%_at_50%_58%] from-pink/10 via-pink/3 to-transparent lg:bg-radial-[ellipse_38%_44%_at_37%_55%]"
        />
        {/* The model's canvas is created per build inside this box (see the lifecycle effect). */}
        <div
          ref={canvasHostRef}
          aria-hidden="true"
          className={cn(
            "absolute inset-0 transition-opacity duration-700 ease-out-expo motion-reduce:transition-none mask-t-from-96% mask-b-from-86% mask-l-from-96% mask-r-from-96% lg:mask-r-from-72% lg:mask-r-to-80%",
            ready ? "opacity-100" : "opacity-0",
          )}
        />

        {/* Where the model may go (measured, never shown): clear of the readouts, the layer column, the controls
            and, below lg, the details sheet (collapsed or open). */}
        <div
          ref={frameRef}
          aria-hidden
          data-panel={active ? (sheetOpen ? "open" : "sheet") : "none"}
          className="pointer-events-none invisible absolute inset-x-[4%] top-[17%] bottom-[5%] data-[panel=open]:top-[5%] data-[panel=open]:bottom-[62%] data-[panel=sheet]:top-[5%] data-[panel=sheet]:bottom-[26%] lg:top-[15%] lg:right-[27%] lg:bottom-[19%] lg:left-[2%] lg:data-[panel=open]:top-[15%] lg:data-[panel=open]:bottom-[19%] lg:data-[panel=sheet]:top-[15%] lg:data-[panel=sheet]:bottom-[19%]"
        />

        {/* Numbered pins, projected onto each layer every frame. Pointer targets; the layer list is the keyboard path. */}
        {DOME_PARTS.map((part, i) => (
          <button
            key={part.id}
            ref={(el) => {
              pinRefs.current[i] = el;
            }}
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            data-visible="false"
            data-dim="false"
            onPointerDown={(e) => e.preventDefault()}
            onClick={(e) => toggleSelect(i, chipRefs.current[i] ?? e.currentTarget)}
            onPointerEnter={hover(i)}
            onPointerLeave={hover(-1)}
            style={{ transform: "translate(-50%, -50%)" }}
            className={cn(
              "absolute top-0 left-0 z-10 inline-flex size-7 items-center justify-center rounded-full border font-mono text-[0.6875rem] font-semibold tabular-nums transition-[opacity,background-color,border-color,color] duration-200 ease-out before:absolute before:-inset-2 before:content-[''] data-[dim=true]:opacity-60 data-[visible=false]:pointer-events-none data-[visible=false]:opacity-0 motion-reduce:transition-none",
              selected === i
                ? "border-pink-strong bg-pink-strong text-white shadow-[var(--shadow-glow-sm)]"
                : "border-pink/60 bg-ink/80 text-blush backdrop-blur hover:border-blush hover:text-fg",
            )}
          >
            {i + 1}
          </button>
        ))}

        {/* Readouts */}
        <div
          className={cn(
            "pointer-events-none absolute top-3 left-4 z-10 flex flex-col gap-1 transition-opacity duration-200 sm:top-4 sm:left-5 lg:top-0 lg:left-0",
            active && "max-lg:opacity-0",
          )}
        >
          <p className="eyebrow">Interactive · MRI bore anatomy</p>
          <p className="font-mono text-[0.6875rem] tracking-[0.16em] text-fg/70 uppercase">
            B₀ 3.0 T · ƒ₀ {larmorMHz(3).toFixed(1)} MHz · Bore 70 cm
          </p>
          <p className="mt-1 flex items-center gap-2 font-mono text-[0.6875rem] tracking-[0.16em] text-fg/70 uppercase">
            <span className="relative inline-flex size-2">
              <span className={cn("absolute inset-0 rounded-full bg-pink/60", scanning && "animate-ping motion-reduce:animate-none")} />
              <span className="relative inline-block size-2 rounded-full bg-pink" />
            </span>
            <span ref={statusRef}>Idle · table out</span>
          </p>
        </div>

        {/* Details sheet over the canvas below lg: the layer's name first, the rest on request. */}
        {active ? (
          <DetailPanel
            part={active}
            index={selected}
            titleId={`${panelTitleId}-sheet`}
            onClose={clearSelection}
            collapsed={!sheetOpen}
            onToggle={() => setSheetOpen((open) => !open)}
            className="absolute inset-x-3 bottom-3 z-20 max-h-[60%] lg:hidden"
          />
        ) : null}
      </div>

      {/* Layer list (and the details from lg): the keyboard and screen-reader path to every layer. */}
      <div className="relative z-10 order-2 px-3 pt-3 sm:px-0 lg:absolute lg:top-0 lg:right-0 lg:bottom-0 lg:flex lg:w-[17.5rem] lg:flex-col lg:gap-3 lg:p-0">
        <div>
          <p className="mb-2 hidden font-mono text-[0.6875rem] tracking-[0.16em] text-muted uppercase lg:block">Layers · outer to inner</p>
          <ul aria-label="MRI layers, outer to inner" className="grid grid-cols-5 gap-1.5 lg:flex lg:flex-col lg:gap-1">
            {DOME_PARTS.map((part, i) => {
              const on = selected === i;
              return (
                <li key={part.id}>
                  <button
                    ref={(el) => {
                      chipRefs.current[i] = el;
                    }}
                    type="button"
                    aria-pressed={on}
                    aria-disabled={scanning || undefined}
                    onClick={(e) => {
                      if (!scanning) toggleSelect(i, e.currentTarget);
                    }}
                    onPointerEnter={hover(i)}
                    onPointerLeave={hover(-1)}
                    onFocus={hover(i)}
                    onBlur={hover(-1)}
                    className={cn(
                      "group flex min-h-12 w-full flex-col items-center justify-center rounded-xl border px-1 py-1 text-center text-[0.6875rem] leading-tight font-medium transition-colors duration-150 lg:min-h-11 lg:flex-row lg:justify-start lg:gap-2 lg:px-3 lg:py-0 lg:text-left lg:text-sm",
                      on ? "border-pink/60 bg-pink/12 text-fg" : "glass border-white/10 text-muted hover:border-pink/40 hover:text-fg",
                      scanning && "cursor-not-allowed opacity-50",
                    )}
                  >
                    <span className={cn("num text-[0.6875rem] font-semibold", on ? "text-blush" : "text-muted group-hover:text-blush")}>{pad2(i + 1)}</span>
                    <span className="lg:hidden">{part.label}</span>
                    <span className="hidden lg:inline">{part.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
        {active ? <DetailPanel part={active} index={selected} titleId={`${panelTitleId}-column`} onClose={clearSelection} className="hidden min-h-0 lg:flex" /> : null}
        {!active ? (
          <p className="hidden text-sm leading-relaxed text-muted lg:block">
            Pick a pin on the scanner, or a layer above, to isolate it and read what it does. Escape shows every layer again.
          </p>
        ) : null}
      </div>

      {/* Controls: under the list below lg, along the bottom left of the stage from lg. */}
      <div className="relative z-10 order-3 flex flex-col gap-3 px-3 pt-3 pb-1 sm:px-0 lg:absolute lg:right-[19rem] lg:bottom-0 lg:left-0 lg:p-0">
        <p className="text-sm text-muted">
          <span className="pointer-coarse:hidden">Drag to turn the scanner.</span>
          <span className="hidden pointer-coarse:inline">Swipe sideways to turn the scanner.</span>{" "}
          <span className="hidden sm:inline">The pins isolate a layer.</span>
        </p>
        <div className="grid grid-cols-[1fr_1fr_auto] gap-2 sm:flex sm:flex-wrap sm:items-center">
          <Button
            variant="secondary"
            size="sm"
            aria-pressed={explodedShown}
            disabled={scanning}
            onClick={toggleExplode}
            // Pressed: blush label and icon at rest. Not !important, so the circle fill's white label wins on hover.
            className="glass aria-pressed:border-pink/60 aria-pressed:text-blush"
          >
            <Layers className="size-4" strokeWidth={1.75} aria-hidden />
            Exploded view
          </Button>
          <Button variant="secondary" size="sm" disabled={scanning} onClick={runScan} className="glass sm:w-[10.5rem] sm:justify-start">
            {scanning ? (
              <Loader2 className="size-4 animate-spin text-blush motion-reduce:animate-none" strokeWidth={1.75} aria-hidden />
            ) : (
              <Play className="size-4 text-blush" strokeWidth={1.75} aria-hidden />
            )}
            {scanning ? PHASE_LABEL[phase] : "Run scan"}
          </Button>
          <Button variant="secondary" size="sm" onClick={resetView} aria-label="Reset view" className="glass min-w-11 px-0">
            <RotateCcw className="size-4" strokeWidth={1.75} aria-hidden />
          </Button>
          <label className="glass col-span-3 flex min-h-11 items-center gap-3 rounded-xl px-3 sm:min-w-[19rem] sm:flex-1 lg:max-w-md">
            <span className="sr-only">Table position</span>
            <span
              aria-hidden
              className={cn(
                "font-mono text-[0.625rem] font-semibold tracking-[0.14em] whitespace-nowrap uppercase transition-colors duration-150",
                tableEnd === "out" ? "text-blush" : "text-muted",
              )}
            >
              Table out
            </span>
            <input
              ref={sliderRef}
              type="range"
              min={0}
              max={100}
              step={1}
              defaultValue={0}
              disabled={scanning}
              aria-valuetext="Table out"
              onPointerDown={() => {
                sliderDragRef.current = true;
              }}
              onPointerUp={() => {
                sliderDragRef.current = false;
              }}
              onPointerCancel={() => {
                sliderDragRef.current = false;
              }}
              onInput={(e) => {
                const u = Number(e.currentTarget.value) / 100;
                const model = modelRef.current;
                e.currentTarget.setAttribute("aria-valuetext", tableText(u, (model?.state.explode ?? 0) > 0.01));
                model?.setTableTarget(u);
                kickRef.current();
              }}
              className="h-11 w-full min-w-0 cursor-pointer accent-pink disabled:cursor-not-allowed disabled:opacity-50"
            />
            <span
              aria-hidden
              className={cn(
                "font-mono text-[0.625rem] font-semibold tracking-[0.14em] whitespace-nowrap uppercase transition-colors duration-150",
                tableEnd === "in" ? "text-blush" : "text-muted",
              )}
            >
              Table in
            </span>
          </label>
        </div>
        <p className="sr-only" aria-live="polite">
          {announcement}
        </p>
      </div>
    </div>
  );
}

/**
 * The isolated layer's technical description: name, line, detail and its three specs. With `onToggle` it
 * is the phone sheet: collapsed to the name and line (so the model keeps most of the canvas), with a
 * Details button that opens the rest.
 */
function DetailPanel({
  part,
  index,
  titleId,
  onClose,
  collapsed = false,
  onToggle,
  className,
}: {
  part: DomePart;
  index: number;
  titleId: string;
  onClose: () => void;
  collapsed?: boolean;
  onToggle?: () => void;
  className?: string;
}) {
  const bodyId = `${titleId}-body`;
  return (
    <div
      role="region"
      aria-labelledby={titleId}
      data-dome-panel
      data-lenis-prevent
      className={cn("glass flex-col overflow-y-auto overscroll-contain rounded-2xl border border-pink/25 p-4", className)}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-[0.6875rem] tracking-[0.16em] text-blush uppercase">
            Layer {pad2(index + 1)} / {pad2(DOME_PARTS.length)}
          </p>
          <p id={titleId} className="mt-1 text-lg leading-snug font-semibold text-fg">
            {part.name}
          </p>
          <p className="mt-1 font-mono text-[0.6875rem] tracking-[0.14em] text-muted uppercase">{part.short}</p>
        </div>
        <div className="-mt-1.5 -mr-1.5 flex shrink-0 items-center">
          {onToggle ? (
            <button
              type="button"
              onClick={onToggle}
              aria-expanded={!collapsed}
              aria-controls={bodyId}
              className="inline-flex min-h-11 items-center gap-1 rounded-xl px-2.5 text-sm font-medium text-blush transition-colors duration-150 hover:bg-white/10 hover:text-fg"
            >
              Details
              <ChevronUp
                className={cn("size-4 transition-transform duration-200 motion-reduce:transition-none", !collapsed && "rotate-180")}
                strokeWidth={1.75}
                aria-hidden
              />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close layer details"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-muted transition-colors duration-150 hover:bg-white/10 hover:text-fg"
          >
            <X className="size-5" strokeWidth={1.75} aria-hidden />
          </button>
        </div>
      </div>
      <div id={bodyId} hidden={collapsed}>
        <p className="mt-2.5 text-sm leading-normal text-fg/85">{part.detail}</p>
        <ul className="mt-3 space-y-1 border-t border-white/8 pt-3 text-[0.8125rem] leading-snug text-muted">
          {part.specs.map((spec) => (
            <li key={spec} className="flex items-start gap-2">
              <Check className="mt-0.5 size-3.5 shrink-0 text-blush" strokeWidth={2} aria-hidden />
              <span>{spec}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
