/**
 * The modality hero's timeline: the three machines, the scroll ranges where each one holds, and the
 * pure math that turns scroll progress into a frame both the DOM layer and the WebGL scene read.
 * No React and no Three.js in here, so the server shell, the client controller and the scene agree
 * on one source of truth.
 */

export type ModalityId = "mri" | "ct" | "xray";

export type ModalityStage = {
  id: ModalityId;
  /** Decorative watermark, two uppercase lines set behind the machine. */
  watermark: readonly [string, string];
  /** Rail label. */
  label: string;
  /** Rail caption, uppercase in the UI. */
  caption: string;
  /** Progress range [start, end] in which this machine is fully on stage. */
  hold: readonly [number, number];
};

/**
 * Hold ranges leave a transition between each pair (0.22–0.40 and 0.60–0.78), a hold:transition ratio
 * of about 60:40, following the reference template's pacing.
 */
export const STAGES: readonly ModalityStage[] = [
  { id: "mri", watermark: ["MRI", "MACHINE"], label: "MRI", caption: "Closed-bore scanner", hold: [0, 0.22] },
  { id: "ct", watermark: ["CT", "SCANNER"], label: "CT Scanner", caption: "Gantry system", hold: [0.4, 0.6] },
  { id: "xray", watermark: ["X-RAY", "MACHINE"], label: "X-Ray", caption: "Mobile C-arm", hold: [0.78, 1] },
] as const;

export const STAGE_COUNT = STAGES.length;

/** A snapshot of the hero at one scroll position. */
export type HeroFrame = {
  /** Raw scroll progress through the hero track, 0–1. */
  progress: number;
  /**
   * Continuous stage coordinate: 0 = MRI, 1 = CT, 2 = X-ray. Integer while holding, eased
   * (smoothstep) and fractional while transitioning.
   */
  stage: number;
  /** Index of the stage nearest the playhead; flips at the midpoint of each transition. */
  active: number;
  /** Presence of each machine, 0–1. Two machines overlap only during a transition. */
  weights: readonly [number, number, number];
  /** 0 while holding; rises 0→1 through each transition (unsmoothed). */
  transition: number;
  /** Fill of each rail segment, 0–1: how far the playhead has travelled through that stage's span. */
  fills: readonly [number, number, number];
};

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Turn scroll progress into a frame. Pure; cheap enough to call every animation frame. */
export function frameAt(progressIn: number): HeroFrame {
  const progress = clamp(progressIn, 0, 1);
  let stage = 0;
  let transition = 0;

  for (let i = 0; i < STAGES.length; i++) {
    const [start, end] = STAGES[i].hold;
    if (progress >= start && progress <= end) {
      stage = i;
      transition = 0;
      break;
    }
    const next = STAGES[i + 1];
    if (next && progress > end && progress < next.hold[0]) {
      const t = (progress - end) / (next.hold[0] - end);
      transition = t;
      stage = i + smoothstep(0, 1, t);
      break;
    }
  }

  const weight = (i: number) => clamp(1 - Math.abs(stage - i), 0, 1);

  // Each rail segment spans from its hold start to the next hold start (the last one to 1).
  const fill = (i: number) => {
    const from = STAGES[i].hold[0];
    const to = STAGES[i + 1]?.hold[0] ?? 1;
    return clamp((progress - from) / (to - from), 0, 1);
  };

  return {
    progress,
    stage,
    active: Math.round(stage),
    weights: [weight(0), weight(1), weight(2)],
    transition,
    fills: [fill(0), fill(1), fill(2)],
  };
}

/** The frame that shows one stage at rest (used by static mode and as the initial frame). */
export function frameForStage(index: number): HeroFrame {
  const i = clamp(Math.round(index), 0, STAGES.length - 1);
  const [start, end] = STAGES[i].hold;
  const f = frameAt(i === 0 ? 0 : (start + end) / 2);
  return { ...f, stage: i, active: i, transition: 0 };
}

/** Progress value a rail button scrolls to: the middle of that stage's hold (the first stage rests at 0). */
export function stageTargetProgress(index: number): number {
  const i = clamp(Math.round(index), 0, STAGES.length - 1);
  if (i === 0) return 0;
  const [start, end] = STAGES[i].hold;
  return (start + end) / 2;
}

/**
 * Opacity and vertical offset for a copy block bound to one stage. Outgoing copy fades over the first
 * 55% of a transition and lifts 12px; incoming copy fades in over the last 58% from +16px, so the two
 * barely overlap (the reference template's cross-fade).
 */
export function beatStyle(frame: HeroFrame, index: number): { opacity: number; y: number } {
  const s = frame.stage;
  if (Math.abs(s - index) < 1e-4) return { opacity: 1, y: 0 };
  const d = s - index; // > 0: the playhead has moved past this stage
  if (Math.abs(d) >= 1) return { opacity: 0, y: d > 0 ? -12 : 16 };
  if (d > 0) {
    const t = smoothstep(0, 0.55, d);
    return { opacity: 1 - t, y: -12 * t };
  }
  const t = smoothstep(0.42, 1, 1 + d);
  return { opacity: t, y: 16 * (1 - t) };
}
