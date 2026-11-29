"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import type { ModalityId } from "../stages";
import type { LabOptions, LabScene, LabStats, LabView, LabViewport } from "./lab-scene";
import type { ShadowFilter, ToneMappingName } from "../scene/studio";

/**
 * Dev-only machine lab (/dev/machine-lab). Renders one machine with the hero's exact studio, materials
 * and normalization so builders can judge it in isolation. All options come from the query string:
 *
 *   m      mri | ct | xray                     (default mri)
 *   view   grid | hero | single                 (default grid)
 *   yaw    degrees, single view (0 = front)     (default: the hero's landscape yaw)
 *   elev   degrees, single view                 (default 7)
 *   zoom   single view, 1 = fitted              (default 1)
 *   fx fy fz  single view look-at point in normalized machine space (floor center origin, y 0–2.2, front +Z)
 *   q      high | low                           (default high)
 *   t      idle-animation time in seconds       (default 2.5)
 *   bg     stage | grey | white                 (default stage: the hero's black page and pink glow)
 *   wipe   0–1, show the transition clip and the scan ring at that height
 *   stats  1 = renderer and per-machine cost overlay
 *   live   1 = keep animating from t
 *   tm exposure env key shadow   look overrides for tuning only (neutral|agx|aces, numbers, vsm|pcf)
 *
 * After the first frame is drawn, document.title becomes "lab-ready" ("lab-error" if the build failed).
 */

type Background = "stage" | "grey" | "white";

type LabParams = LabOptions & { bg: Background; stats: boolean };

const MACHINES: readonly ModalityId[] = ["mri", "ct", "xray"];
const VIEWS: readonly LabView[] = ["grid", "hero", "single"];
const TONE: readonly ToneMappingName[] = ["neutral", "agx", "aces"];

function num(q: URLSearchParams, key: string): number | null {
  const raw = q.get(key);
  if (raw === null || raw.trim() === "") return null;
  const v = Number(raw);
  return Number.isFinite(v) ? v : null;
}

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function parseLabParams(search: string): LabParams {
  const q = new URLSearchParams(search);
  const fx = num(q, "fx");
  const fy = num(q, "fy");
  const fz = num(q, "fz");
  const wipe = num(q, "wipe");
  const shadow = q.get("shadow");
  return {
    machine: pick(q.get("m"), MACHINES, "mri"),
    view: pick(q.get("view"), VIEWS, "grid"),
    yaw: num(q, "yaw"),
    elev: num(q, "elev"),
    zoom: Math.max(0.1, num(q, "zoom") ?? 1),
    focus: fx !== null || fy !== null || fz !== null ? [fx ?? 0, fy ?? 1.1, fz ?? 0] : null,
    quality: q.get("q") === "low" ? "low" : "high",
    t: Math.max(0, num(q, "t") ?? 2.5),
    wipe: wipe === null ? null : Math.min(1, Math.max(0, wipe)),
    live: q.get("live") === "1",
    look: {
      toneMapping: q.get("tm") ? pick(q.get("tm"), TONE, "neutral") : undefined,
      exposure: num(q, "exposure") ?? undefined,
      environment: num(q, "env") ?? undefined,
      key: num(q, "key") ?? undefined,
      shadow: shadow === "vsm" || shadow === "pcf" ? (shadow as ShadowFilter) : undefined,
    },
    bg: pick(q.get("bg"), ["stage", "grey", "white"] as const, "stage"),
    stats: q.get("stats") === "1",
  };
}

const subscribeLocation = (onChange: () => void) => {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
};

const BACKGROUND: Record<Background, string> = {
  stage: "linear-gradient(to bottom, #0a0a0a, #000000 50%, #000000)",
  grey: "#3a3a3e",
  white: "#ffffff",
};

/** The hero's soft pink glow, centered where the machine stands in one viewport. */
function glowStyle(vp: LabViewport, view: LabView): CSSProperties {
  const hero = view === "hero";
  const cx = vp.x + vp.w * (hero ? 0.63 : 0.5);
  const cy = vp.y + vp.h * 0.5;
  const size = hero ? Math.min(vp.w * 0.64, 992) : Math.min(vp.w, vp.h) * 1.15;
  return {
    position: "absolute",
    left: cx - size / 2,
    top: cy - size / 2,
    width: size,
    height: size,
    borderRadius: "9999px",
    background: "radial-gradient(circle at center, rgba(255, 0, 127, 0.15), rgba(255, 0, 127, 0.045) 35%, transparent 70%)",
    pointerEvents: "none",
  };
}

type Info = { viewports: LabViewport[]; stats: LabStats | null; error: string | null };

export function MachineLab() {
  const search = useSyncExternalStore(
    subscribeLocation,
    () => window.location.search,
    () => null,
  );
  const params = useMemo(() => (search === null ? null : parseLabParams(search)), [search]);
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [info, setInfo] = useState<Info>({ viewports: [], stats: null, error: null });

  useEffect(() => {
    if (!params) return;
    const box = boxRef.current;
    const canvas = canvasRef.current;
    if (!box || !canvas) return;
    let disposed = false;
    let lab: LabScene | null = null;
    let ro: ResizeObserver | null = null;
    let raf = 0;
    let frames = 0;

    const publish = (scene: LabScene) =>
      setInfo({ viewports: scene.viewports(), stats: params.stats ? scene.stats() : null, error: null });

    import("./lab-scene")
      .then((mod) => {
        if (disposed) return;
        try {
          lab = mod.createLabScene(canvas, params);
        } catch (error) {
          console.error("[machine-lab]", error);
          setInfo({ viewports: [], stats: null, error: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error) });
          document.title = "lab-error";
          return;
        }
        const scene = lab;
        const measure = () => {
          scene.resize(box.clientWidth, box.clientHeight, window.devicePixelRatio || 1);
          scene.render();
          publish(scene);
        };
        ro = new ResizeObserver(measure);
        ro.observe(box);
        measure();
        document.title = "lab-ready";
        if (params.live) {
          const loop = () => {
            scene.render();
            if (++frames % 30 === 0) publish(scene);
            raf = requestAnimationFrame(loop);
          };
          raf = requestAnimationFrame(loop);
        }
      })
      .catch((error: unknown) => {
        setInfo({ viewports: [], stats: null, error: String(error) });
        document.title = "lab-error";
      });

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro?.disconnect();
      lab?.dispose();
      lab = null;
    };
  }, [params]);

  if (!params) return null;
  const light = params.bg === "white";
  const captionClass = light ? "text-black/60" : "text-white/60";
  const box: CSSProperties =
    params.view === "hero"
      ? {
          position: "absolute",
          left: "50%",
          top: "50%",
          width: "min(100vw, 160vh)",
          aspectRatio: "16 / 10",
          transform: "translate(-50%, -50%)",
        }
      : { position: "absolute", inset: 0 };

  return (
    <main className="fixed inset-0 overflow-hidden" style={{ background: params.view === "hero" ? "#000" : BACKGROUND[params.bg] }}>
      <div ref={boxRef} style={{ ...box, background: params.view === "hero" ? BACKGROUND[params.bg] : undefined, overflow: "hidden" }}>
        {params.bg === "stage" && info.viewports.map((vp, i) => <div key={i} aria-hidden style={glowStyle(vp, params.view)} />)}
        <canvas ref={canvasRef} aria-label={`${params.machine} machine lab render`} className="absolute inset-0 block size-full" />
        {info.viewports.length > 1 &&
          info.viewports.map((vp, i) => (
            <div
              key={i}
              className={`pointer-events-none absolute font-mono text-[10px] tracking-[0.14em] uppercase ${captionClass}`}
              style={{ left: vp.x + 12, top: vp.y + 10 }}
            >
              {vp.caption}
            </div>
          ))}
        {info.viewports.length > 1 && (
          <>
            <div className={`pointer-events-none absolute inset-y-0 left-1/2 w-px ${light ? "bg-black/10" : "bg-white/10"}`} />
            <div className={`pointer-events-none absolute inset-x-0 top-1/2 h-px ${light ? "bg-black/10" : "bg-white/10"}`} />
          </>
        )}
      </div>
      {info.stats && (
        <pre
          className={`pointer-events-none absolute top-3 right-3 rounded-md px-3 py-2 font-mono text-[11px] leading-5 ${light ? "bg-black/5 text-black/80" : "bg-white/8 text-white/80"}`}
        >
          {[
            `${params.machine} · ${params.view} · q=${params.quality}`,
            `frame: ${info.stats.calls} calls · ${info.stats.triangles.toLocaleString("en-US")} tris · ${info.stats.frameMs.toFixed(1)} ms`,
            info.stats.machine
              ? `machine: ${info.stats.machine.draws} draws · ${info.stats.machine.casters} casters · ${info.stats.machine.triangles.toLocaleString("en-US")} tris`
              : "",
          ]
            .filter(Boolean)
            .join("\n")}
        </pre>
      )}
      {info.error && (
        <pre className="absolute inset-x-4 bottom-4 max-h-[50vh] overflow-auto rounded-md bg-red-950/90 p-4 font-mono text-[11px] whitespace-pre-wrap text-red-100">
          {info.error}
        </pre>
      )}
    </main>
  );
}
