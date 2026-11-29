import * as THREE from "three";
import { clamp, frameForStage, smoothstep, STAGES, type HeroFrame, type ModalityId } from "../stages";
import {
  CONTACT_OPACITY,
  POOL_OPACITY,
  createScanRing,
  disposeStagedMachine,
  FLOOR_Y,
  FOV,
  MACHINE_HEIGHT,
  ModalityScene,
  parkPlane,
  setRingLineWidth,
  stageMachine,
  type StagedMachine,
} from "../scene/modality-scene";
import { configureRenderer, createStudio, type StudioLook } from "../scene/studio";
import type { SceneQuality } from "../scene/types";

/**
 * Dev-only machine lab: renders ONE machine with exactly the hero's studio, materials and normalization
 * (it stages the machine through modality-scene's exported helpers, and view=hero runs the real
 * ModalityScene), so what a builder judges here is what ships. Rendering is deterministic: the idle
 * animation is stepped to time `t` without drawing, then one frame is drawn (or a live loop with live=1).
 */

export type LabView = "grid" | "hero" | "single";

export type LabOptions = {
  machine: ModalityId;
  view: LabView;
  /** Single view: machine yaw (degrees, 0 = front facing the camera); null = the hero's landscape yaw. */
  yaw: number | null;
  /** Single view: camera elevation (degrees); null = 7. */
  elev: number | null;
  /** Single view: 1 = whole machine fitted, 2 = twice as close. */
  zoom: number;
  /** Single view: look-at point in normalized machine space (origin on the floor at the footprint center, y up to 2.2, front +Z). */
  focus: readonly [number, number, number] | null;
  quality: SceneQuality;
  /** Idle-animation time in seconds. */
  t: number;
  /** 0–1: show the transition clip and the scan ring at that height; null = off. */
  wipe: number | null;
  live: boolean;
  look: StudioLook;
};

/** A viewport in CSS pixels, top-left origin, with its caption. */
export type LabViewport = { x: number; y: number; w: number; h: number; caption: string };

export type LabStats = {
  /** Last frame, all viewports and the shadow pass. */
  calls: number;
  triangles: number;
  /** Static cost of the machine: color-pass draw calls, shadow casters, triangles. */
  machine: { draws: number; casters: number; triangles: number } | null;
  frameMs: number;
};

export type LabScene = {
  resize(cssWidth: number, cssHeight: number, dpr: number): void;
  /** Draw one frame (advances the clock first when live). */
  render(): void;
  viewports(): LabViewport[];
  stats(): LabStats;
  dispose(): void;
};

const DEG = Math.PI / 180;
const STEP = 1 / 30;
/** Index of each machine in STAGES order (MRI, CT, X-ray), matching the hero scene. */
const MACHINE_INDEX: Record<ModalityId, number> = { mri: 0, ct: 1, xray: 2 };

export function createLabScene(canvas: HTMLCanvasElement, opts: LabOptions): LabScene {
  return opts.view === "hero" ? createHeroLab(canvas, opts) : createStageLab(canvas, opts);
}

/* ───────────────────────── view=hero: the real hero scene ───────────────────────── */

function createHeroLab(canvas: HTMLCanvasElement, opts: LabOptions): LabScene {
  const scene = new ModalityScene(canvas, { quality: opts.quality, reducedMotion: false, look: opts.look });
  const k = MACHINE_INDEX[opts.machine];
  let frame: HeroFrame = frameForStage(k);
  if (opts.wipe !== null) {
    // Outgoing toward the next machine; the last machine is shown incoming from the previous one.
    const stage = k < STAGES.length - 1 ? k + opts.wipe : k - 1 + opts.wipe;
    frame = { ...frame, stage, active: Math.round(stage) };
  }
  scene.setFrame(frame);
  let w = 0;
  let h = 0;
  let clock = 0;
  let frameMs = 0;
  let settled = false;
  return {
    resize(cssWidth, cssHeight, dpr) {
      w = cssWidth;
      h = cssHeight;
      scene.setSize(cssWidth, cssHeight, dpr);
    },
    render() {
      if (w < 1 || h < 1) return;
      const started = performance.now();
      if (!settled) {
        // Settle the entrance and idle animation at time t without drawing.
        const end = Math.max(0, opts.t) * 1000;
        for (clock = 0; clock < end; clock += STEP * 1000) scene.render(clock, false);
        clock = end;
        settled = true;
      } else if (opts.live) {
        clock += 1000 / 60;
      }
      scene.render(clock, true);
      frameMs = performance.now() - started;
    },
    viewports() {
      return [{ x: 0, y: 0, w, h, caption: `Hero frame · ${opts.machine}${opts.wipe !== null ? ` · wipe ${opts.wipe}` : ""}` }];
    },
    stats() {
      return { ...scene.renderStats(), machine: scene.machineStats(k), frameMs };
    },
    dispose() {
      scene.dispose();
    },
  };
}

/* ───────────────────────── view=grid / single: one staged machine ───────────────────────── */

type Shot = {
  caption: string;
  /** Machine yaw (pivot rotation), radians. */
  yaw: number;
  elevation: number;
  zoom: number;
  /** Look-at point in machine space (floor at 0); null = the bounding-box center. */
  focus: THREE.Vector3 | null;
};

function createStageLab(canvas: HTMLCanvasElement, opts: LabOptions): LabScene {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
    preserveDrawingBuffer: true,
  });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 120);
  let staged: StagedMachine | null = null;
  let studio: ReturnType<typeof createStudio> | null = null;
  let ring: ReturnType<typeof createScanRing> | null = null;
  try {
    configureRenderer(renderer, opts.quality, opts.look);
    renderer.info.autoReset = false;
    studio = createStudio(renderer, scene, opts.quality, { floorY: FLOOR_Y, look: opts.look });
    staged = stageMachine(opts.machine, opts.quality, studio);
    scene.add(staged.pivot);
    staged.pivot.visible = true;
    studio.fitShadow(staged.radius, FLOOR_Y, FLOOR_Y + staged.high + 0.05);
    ring = createScanRing();
    scene.add(ring.mesh);
  } catch (error) {
    if (staged) disposeStagedMachine(staged);
    ring?.dispose();
    studio?.dispose();
    renderer.dispose();
    throw error;
  }
  const machine = staged;
  const scanRing = ring;
  const lab = studio;

  /* the shots */
  const displayYaw = machine.rig.displayYaw.landscape;
  const shots: Shot[] =
    opts.view === "grid"
      ? [
          { caption: `Hero 3/4 · yaw ${Math.round(displayYaw / DEG)}°`, yaw: displayYaw, elevation: 7 * DEG, zoom: 1, focus: null },
          { caption: "Side profile", yaw: -Math.PI / 2, elevation: 3 * DEG, zoom: 1, focus: null },
          { caption: "Rear 3/4", yaw: Math.PI + 0.62, elevation: 11 * DEG, zoom: 1, focus: null },
          { caption: "Front detail", ...detailShot(machine, displayYaw) },
        ]
      : [
          {
            caption: `yaw ${Math.round(opts.yaw ?? displayYaw / DEG)}° · elev ${opts.elev ?? 7}° · zoom ${opts.zoom}`,
            yaw: opts.yaw !== null ? opts.yaw * DEG : displayYaw,
            elevation: (opts.elev ?? 7) * DEG,
            zoom: opts.zoom,
            focus: opts.focus ? new THREE.Vector3(opts.focus[0], opts.focus[1], opts.focus[2]) : null,
          },
        ];

  /* wipe: the outgoing clip (keeps y >= h) and the scan ring */
  const hStart = clamp(FLOOR_Y + machine.low - 0.12, -1.8, FLOOR_Y - 0.12);
  const hEnd = clamp(FLOOR_Y + machine.high + 0.12, FLOOR_Y + MACHINE_HEIGHT + 0.12, 1.9);
  let ringOpacity = 0;
  let wipeH = 0;
  if (opts.wipe !== null) {
    const mix = clamp(opts.wipe, 0, 1);
    wipeH = hStart + (hEnd - hStart) * mix;
    machine.plane.normal.set(0, 1, 0);
    machine.plane.constant = -wipeH;
    const floorPass = smoothstep(FLOOR_Y - 0.05, FLOOR_Y + 0.3, wipeH);
    machine.shadow.material.opacity = CONTACT_OPACITY * (1 - floorPass);
    machine.pool.material.opacity = POOL_OPACITY * (1 - floorPass);
    const reach = smoothstep(hStart, FLOOR_Y + 0.05, wipeH) * (1 - smoothstep(FLOOR_Y + MACHINE_HEIGHT - 0.05, hEnd, wipeH));
    ringOpacity = Math.sin(Math.PI * mix) * reach * 0.9;
  } else {
    parkPlane(machine.plane);
  }

  /* idle animation, deterministic */
  let clock = 0;
  const advanceTo = (time: number) => {
    while (clock + 1e-6 < time) {
      const dt = Math.min(STEP, time - clock);
      clock += dt;
      machine.rig.update(clock, dt, 1, 1);
    }
  };
  machine.rig.update(0, 0, 1, 1);
  advanceTo(Math.max(0, opts.t));

  let cssW = 0;
  let cssH = 0;
  let frameMs = 0;
  const target = new THREE.Vector3();

  const layout = (): LabViewport[] => {
    if (shots.length === 1) return [{ x: 0, y: 0, w: cssW, h: cssH, caption: shots[0].caption }];
    const hw = Math.floor(cssW / 2);
    const hh = Math.floor(cssH / 2);
    return shots.map((shot, i) => ({ x: (i % 2) * hw, y: Math.floor(i / 2) * hh, w: hw, h: hh, caption: shot.caption }));
  };

  const drawShot = (shot: Shot, vp: LabViewport) => {
    const aspect = vp.w / vp.h;
    machine.pivot.rotation.y = shot.yaw;
    machine.pivot.updateMatrixWorld(true);
    const d = fitDistance(machine, shot.yaw, shot.elevation, aspect) / Math.max(0.05, shot.zoom);
    if (shot.focus) {
      const c = Math.cos(shot.yaw);
      const s = Math.sin(shot.yaw);
      target.set(shot.focus.x * c + shot.focus.z * s, FLOOR_Y + shot.focus.y, -shot.focus.x * s + shot.focus.z * c);
    } else {
      target.set(0, FLOOR_Y + MACHINE_HEIGHT / 2, 0);
    }
    camera.aspect = aspect;
    camera.position.set(target.x, target.y + Math.sin(shot.elevation) * d, target.z + Math.cos(shot.elevation) * d);
    camera.lookAt(target);
    camera.near = Math.max(0.02, d * 0.02);
    camera.far = d + 30;
    camera.updateProjectionMatrix();

    const rm = scanRing.mesh;
    rm.visible = ringOpacity > 0.002;
    if (rm.visible) {
      const rx = machine.halfX * 1.15 + 0.08;
      const rz = machine.halfZ * 1.15 + 0.08;
      rm.position.set(0, wipeH, 0);
      rm.rotation.y = shot.yaw;
      scanRing.uniforms.uR.value.set(rx, rz);
      scanRing.uniforms.uHalf.value.set(rx + 0.35, rz + 0.35);
      scanRing.uniforms.uOpacity.value = ringOpacity;
      setRingLineWidth(scanRing.uniforms, vp.h, d);
    }

    const y = cssH - vp.y - vp.h;
    renderer.setViewport(vp.x, y, vp.w, vp.h);
    renderer.setScissor(vp.x, y, vp.w, vp.h);
    // Each shot turns the machine, so the shadow map follows it.
    renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
  };

  return {
    resize(cssWidth, cssHeight, dpr) {
      cssW = Math.max(1, Math.floor(cssWidth));
      cssH = Math.max(1, Math.floor(cssHeight));
      renderer.setPixelRatio(Math.min(Math.max(dpr || 1, 1), 2));
      renderer.setSize(cssW, cssH, false);
    },
    render() {
      if (cssW < 1 || cssH < 1) return;
      const started = performance.now();
      if (opts.live) advanceTo(clock + 1 / 60);
      renderer.info.reset();
      renderer.shadowMap.autoUpdate = false;
      renderer.setScissorTest(true);
      renderer.setViewport(0, 0, cssW, cssH);
      renderer.setScissor(0, 0, cssW, cssH);
      renderer.clear();
      layout().forEach((vp, i) => drawShot(shots[i], vp));
      renderer.setScissorTest(false);
      frameMs = performance.now() - started;
    },
    viewports: layout,
    stats() {
      return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, machine: machine.stats, frameMs };
    },
    dispose() {
      disposeStagedMachine(machine);
      scanRing.dispose();
      lab.dispose();
      scene.clear();
      renderer.dispose();
    },
  };
}

/** Upper front of the machine, where the controls and screens usually are, seen a little from the side. */
function detailShot(machine: StagedMachine, displayYaw: number): Omit<Shot, "caption"> {
  const p = machine.points;
  let front = -Infinity;
  for (let i = 0; i < p.length; i += 3) if (p[i + 1] > MACHINE_HEIGHT * 0.5) front = Math.max(front, p[i + 2]);
  if (!Number.isFinite(front)) front = machine.halfZ;
  return {
    yaw: displayYaw * 0.55,
    elevation: 9 * DEG,
    zoom: 2.3,
    focus: new THREE.Vector3(0, MACHINE_HEIGHT * 0.62, front - 0.12),
  };
}

/**
 * Camera distance (looking at the bounding-box center from elevation `e`) that fits every bounding point
 * of the machine, turned by `yaw`, inside 84% of the viewport.
 */
function fitDistance(machine: StagedMachine, yaw: number, e: number, aspect: number): number {
  const ty = Math.tan((FOV / 2) * DEG) * 0.84;
  const tx = ty * aspect;
  const se = Math.sin(e);
  const ce = Math.cos(e);
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const p = machine.points;
  let d = 0;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i] * c + p[i + 2] * s;
    const z = -p[i] * s + p[i + 2] * c;
    const y = p[i + 1] - MACHINE_HEIGHT / 2;
    const toward = y * se + z * ce;
    const up = y * ce - z * se;
    d = Math.max(d, toward + Math.abs(x) / tx, toward + Math.abs(up) / ty);
  }
  return d > 0 ? d : 8;
}
