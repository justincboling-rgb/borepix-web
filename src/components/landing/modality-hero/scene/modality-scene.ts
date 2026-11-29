import * as THREE from "three";
import { clamp, frameForStage, smoothstep, STAGES, type HeroFrame, type ModalityId } from "../stages";
import { createBuildContext, damp, PALETTE, type BuildContextHandle } from "./kit";
import { buildCArm } from "./machines/c-arm";
import { buildMri } from "./machines/mri";
import { buildCt } from "./machines/ct";
import { configureRenderer, createStudio, type Studio, type StudioLook } from "./studio";
import type { MachineBuilder, MachineRig, SceneQuality } from "./types";

/**
 * The modality hero's WebGL scene: three procedural machines on one shared floor, one camera, and a
 * horizontal scan-plane wipe between them. Pure Three.js, no React; the client component feeds it the
 * hero frame, the pointer and the canvas size, and calls render() once per animation frame.
 *
 * Framing (the DOM copy is laid out around this):
 * - Landscape canvases (aspect >= 1.05): the machine's visual center sits at 63% of the canvas width and
 *   50% of its height. Its silhouette stays inside x 41%–95% and y 15%–85% of the canvas, so the left
 *   ~40% is free for the copy and the top/bottom bands for the nav and the rail.
 * - Portrait canvases (aspect < 1.05): centered horizontally, visual center at 34% of the canvas height,
 *   silhouette inside x 5%–95% and y 13%–55%, so bottom-anchored copy below 55% never overlaps it.
 * - The camera is shifted with setViewOffset (the models stay at the origin), and its distance is
 *   fitted on every resize so all three machines fit those boxes through their whole motion range
 *   (turntable, pointer tilt, transition yaw and the entrance), from phones (0.46) to ultrawide (2.4).
 *
 * Look: the shared photographic studio (studio.ts): lightformer environment, Neutral tone mapping, a soft
 * shadow-casting key on a shadow-catcher floor plus a contact-shadow decal per machine. The machine lab
 * (lab/lab-scene.ts) stages machines through the same exported helpers below, so it never forks the look.
 */

export const FLOOR_Y = -1.1;
export const MACHINE_HEIGHT = 2.2;
export const FOV = 30;
const DPR_CAP: Record<SceneQuality, number> = { high: 1.75, low: 1.35 };

/** Display yaw switches to the portrait pose below this aspect. */
const LANDSCAPE_YAW_ASPECT = 0.85;
/** Framing switches from "machine right of the copy" to "machine above the copy" below this aspect. */
const LANDSCAPE_FRAMING_ASPECT = 1.05;

const TURNTABLE = 0.18;
const DOLLY = 0.035;
const TRANSITION_YAW = 0.55;
const TRANSITION_SCALE = 0.06;
const POINTER_YAW = 0.12;
const POINTER_PITCH = 0.05;
/**
 * How fast the displayed stage follows the scroll frame. Native (touch) scroll arrives in coarse steps
 * and gets real smoothing; when Lenis already smooths wheel input the scene follows almost directly, so
 * the 3D wipe stays in step with the DOM copy and watermark that read the same frame.
 */
const FOLLOW_LAMBDA_NATIVE = 9;
const FOLLOW_LAMBDA_SMOOTHED = 24;
const POINTER_LAMBDA = 4;
const ENTRANCE_MS = 1100;
const ENTRANCE_YAW = 0.4;
const ENTRANCE_DROP = 0.12;
const ENTRANCE_SCALE = 0.93;
/** Contact-shadow (ambient occlusion) decal opacity; the key's real shadow does the rest. */
export const CONTACT_OPACITY = 0.5;
/**
 * Floor light pool under each machine (sRGB color at full opacity): just enough lit floor on the
 * near-black page for the key shadow and the contact occlusion to read. 0 removes it.
 */
export const POOL_COLOR = 0x2b2b2f;
export const POOL_OPACITY = 0.85;
const SETTLE = 1e-4;
/** A clipping-plane constant far enough away that nothing is clipped. */
export const PARKED = 1e4;
/** Ring line half-width in CSS pixels, converted to world units every frame. */
export const RING_LINE_PX = 1.1;

export const BUILDERS: Record<ModalityId, { build: MachineBuilder; seed: number }> = {
  mri: { build: buildMri, seed: 1201 },
  ct: { build: buildCt, seed: 2207 },
  xray: { build: buildCArm, seed: 2402 },
};

type Framing = {
  /** Where the machine's visual center lands, as fractions of the canvas (x from left, y from top). */
  cx: number;
  cy: number;
  /** The box the whole silhouette must stay inside, as canvas fractions. */
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Camera elevation above the machine's center, radians. */
  elevation: number;
};

const LANDSCAPE_FRAMING: Framing = {
  cx: 0.63,
  cy: 0.5,
  left: 0.41,
  right: 0.95,
  top: 0.15,
  bottom: 0.85,
  elevation: THREE.MathUtils.degToRad(7),
};

const PORTRAIT_FRAMING: Framing = {
  cx: 0.5,
  cy: 0.34,
  left: 0.05,
  right: 0.95,
  top: 0.13,
  bottom: 0.55,
  elevation: THREE.MathUtils.degToRad(4.5),
};

/** One pose a machine can reach, used to fit the camera distance. */
type FitSample = { yaw: number; scale: number; drop: number };

/** A built, normalized, studio-prepared machine (shared by the hero and the machine lab). */
export type StagedMachine = {
  id: ModalityId;
  rig: MachineRig;
  handle: BuildContextHandle;
  /** Yaw, transition scale, entrance offset. Sits on the floor under the machine's center. */
  pivot: THREE.Group;
  /** Pointer pitch, kept separate so the contact shadow stays flat. */
  tilt: THREE.Group;
  /** The scan-plane clip shared by every material of this machine. Only its values ever change. */
  plane: THREE.Plane;
  shadow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  /** Floor light pool decal (fades with the contact shadow during the wipe). */
  pool: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  /** Pivot-local bounding points (x, y, z triples; floor at y = 0) for the framing fit. */
  points: Float32Array;
  /** Footprint half extents in pivot space. */
  halfX: number;
  halfZ: number;
  /** Largest horizontal distance of any counted point from the pivot axis (for the shadow fit). */
  radius: number;
  /** Lowest and highest point of every mesh (counted or not), pivot space (floor at 0). */
  low: number;
  high: number;
  /** Materials found on the meshes but not registered through ctx.material (contract slip); disposed here. */
  extraMaterials: THREE.Material[];
  /** Static cost: meshes (color-pass draw calls), shadow casters and triangles. */
  stats: { draws: number; casters: number; triangles: number };
};

type Machine = StagedMachine & {
  samples: FitSample[];
  /** Displayed yaw and scale this frame (the ring follows them). */
  yaw: number;
  scale: number;
};

export type RingUniforms = {
  uHalf: { value: THREE.Vector2 };
  uR: { value: THREE.Vector2 };
  uWidth: { value: number };
  uOpacity: { value: number };
  uDisc: { value: number };
  uCore: { value: THREE.Color };
  uGlow: { value: THREE.Color };
};

const RING_VERTEX = /* glsl */ `
uniform vec2 uHalf;
varying vec2 vQ;
void main() {
  vec3 p = vec3(position.x * uHalf.x, 0.0, position.z * uHalf.y);
  vQ = p.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

// A thin ellipse outline of constant world width (first-order distance to the ellipse), a soft halo
// and a very faint disc that brightens toward the rim: a clean scan plane, nothing noisy.
const RING_FRAGMENT = /* glsl */ `
uniform vec2 uR;
uniform float uWidth;
uniform float uOpacity;
uniform float uDisc;
uniform vec3 uCore;
uniform vec3 uGlow;
varying vec2 vQ;
void main() {
  float k = length(vQ / uR);
  float grad = length(vQ / (uR * uR)) / max(k, 1e-5);
  float d = (k - 1.0) / max(grad, 1e-5);
  float core = exp(-(d * d) / (uWidth * uWidth));
  float halo = exp(-abs(d) / (uWidth * 7.0)) * 0.4;
  float inside = 1.0 - smoothstep(-uWidth, uWidth * 0.5, d);
  float disc = uDisc * inside * (0.2 + 0.8 * k * k * k);
  vec3 color = min(uCore * core + uGlow * (halo + disc), vec3(1.0));
  // The canvas is transparent over the DOM, and additive blending also accumulates alpha. A constant
  // alpha would paint the whole quad as a dark slab over the watermark, so alpha follows the glow.
  float intensity = max(max(color.r, color.g), color.b);
  gl_FragColor = vec4(color, uOpacity * sqrt(intensity));
  #include <colorspace_fragment>
}
`;

export type ModalitySceneOptions = {
  quality: SceneQuality;
  reducedMotion: boolean;
  /** Look overrides for tuning in the machine lab only; the hero always uses the studio defaults. */
  look?: StudioLook;
};

export class ModalityScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 80);
  private readonly quality: SceneQuality;
  private readonly machines: Machine[] = [];
  private studio: Studio | null = null;
  private ring: ScanRing | null = null;

  private reduced: boolean;
  private inputSmoothed = false;
  private target: HeroFrame = frameForStage(0);
  private primed = false;
  private stageNow = 0;
  private progressNow = 0;
  private pointer: { x: number; y: number } | null = null;
  private pointerYaw = 0;
  private pointerPitch = 0;

  private framing: Framing = LANDSCAPE_FRAMING;
  private portraitYaw = false;
  private distance = 10;
  private cssWidth = 0;
  private cssHeight = 0;
  private pixelRatio = 0;
  private sized = false;

  /** Scan-plane travel: from just under the lowest part to just over the tallest. */
  private hStart = FLOOR_Y - 0.12;
  private hEnd = FLOOR_Y + MACHINE_HEIGHT + 0.12;

  private startMs = -1;
  private lastMs = 0;
  private entranceStart = -1;
  private dirty = true;
  private wasMoving = false;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, opts: ModalitySceneOptions) {
    this.quality = opts.quality;
    this.reduced = opts.reducedMotion;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    try {
      configureRenderer(this.renderer, this.quality, opts.look);
      this.studio = createStudio(this.renderer, this.scene, this.quality, { floorY: FLOOR_Y, look: opts.look });
      this.ring = createScanRing();
      this.scene.add(this.ring.mesh);
      this.buildMachines(this.studio);
      this.precompile();
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  /* ───────────────────────── public API ───────────────────────── */

  setSize(cssWidth: number, cssHeight: number, devicePixelRatio: number): void {
    if (this.disposed) return;
    if (!(cssWidth >= 1 && cssHeight >= 1)) {
      // Hidden (Activity) or collapsed: keep the last frame, draw again once measured.
      this.sized = false;
      return;
    }
    this.sized = true;
    this.dirty = true;
    const ratio = Math.min(Math.max(devicePixelRatio || 1, 1), DPR_CAP[this.quality]);
    if (cssWidth === this.cssWidth && cssHeight === this.cssHeight && ratio === this.pixelRatio) return;
    this.cssWidth = cssWidth;
    this.cssHeight = cssHeight;
    this.pixelRatio = ratio;

    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(cssWidth, cssHeight, false);

    const aspect = cssWidth / cssHeight;
    this.portraitYaw = aspect < LANDSCAPE_YAW_ASPECT;
    this.framing = aspect >= LANDSCAPE_FRAMING_ASPECT ? LANDSCAPE_FRAMING : PORTRAIT_FRAMING;
    const f = this.framing;
    this.camera.aspect = aspect;
    // Shift the projection, not the models: the origin lands at (cx, cy) of the canvas.
    this.camera.setViewOffset(cssWidth, cssHeight, (0.5 - f.cx) * cssWidth, (0.5 - f.cy) * cssHeight, cssWidth, cssHeight);
    this.distance = this.fitDistance(aspect);
  }

  setFrame(frame: HeroFrame): void {
    if (this.disposed || frame === this.target) return;
    this.target = frame;
    if (!this.primed) {
      this.primed = true;
      this.stageNow = frame.stage;
      this.progressNow = frame.progress;
    }
    this.dirty = true;
  }

  setPointer(p: { x: number; y: number } | null): void {
    if (this.disposed) return;
    const next = p ? { x: clamp(p.x, -0.5, 0.5), y: clamp(p.y, -0.5, 0.5) } : null;
    const prev = this.pointer;
    if (prev === next || (prev && next && prev.x === next.x && prev.y === next.y)) return;
    this.pointer = next;
    this.dirty = true;
  }

  /** True while Lenis smooths the scroll input (desktop wheel), so the scene follows it more directly. */
  setInputSmoothed(smoothed: boolean): void {
    this.inputSmoothed = smoothed;
  }

  setReducedMotion(reduce: boolean): void {
    if (this.disposed || reduce === this.reduced) return;
    this.reduced = reduce;
    if (reduce) {
      this.stageNow = this.target.stage;
      this.progressNow = this.target.progress;
      this.pointerYaw = 0;
      this.pointerPitch = 0;
      this.entranceStart = -1;
    }
    this.dirty = true;
  }

  /**
   * Advance and draw one frame. Returns true while anything is still moving. `draw: false` advances the
   * simulation without drawing (the machine lab uses it to settle idle animations at a given time).
   */
  render(timeMs: number, draw = true): boolean {
    if (this.disposed || !this.sized) return false;
    if (this.startMs < 0) {
      this.startMs = timeMs;
      this.lastMs = timeMs;
      if (!this.reduced) this.entranceStart = timeMs;
    }
    const dt = clamp((timeMs - this.lastMs) / 1000, 0, 0.1);
    this.lastMs = timeMs;
    const t = (timeMs - this.startMs) / 1000;
    const reduce = this.reduced;
    const frame = this.target;
    let moving = false;

    /* follow the scroll-driven frame (Lenis already smooths wheel input; this mostly evens out touch) */
    if (reduce) {
      this.stageNow = frame.active;
      this.progressNow = frame.progress;
    } else {
      const follow = this.inputSmoothed ? FOLLOW_LAMBDA_SMOOTHED : FOLLOW_LAMBDA_NATIVE;
      this.stageNow = damp(this.stageNow, frame.stage, follow, dt);
      if (Math.abs(this.stageNow - frame.stage) < SETTLE) this.stageNow = frame.stage;
      else moving = true;
      this.progressNow = damp(this.progressNow, frame.progress, follow, dt);
      if (Math.abs(this.progressNow - frame.progress) < SETTLE) this.progressNow = frame.progress;
      else moving = true;
    }

    /* pointer parallax */
    const pointer = reduce ? null : this.pointer;
    const yawTarget = pointer ? pointer.x * 2 * POINTER_YAW : 0;
    const pitchTarget = pointer ? pointer.y * 2 * POINTER_PITCH : 0;
    if (reduce) {
      this.pointerYaw = 0;
      this.pointerPitch = 0;
    } else {
      this.pointerYaw = damp(this.pointerYaw, yawTarget, POINTER_LAMBDA, dt);
      this.pointerPitch = damp(this.pointerPitch, pitchTarget, POINTER_LAMBDA, dt);
      if (Math.abs(this.pointerYaw - yawTarget) < SETTLE && Math.abs(this.pointerPitch - pitchTarget) < SETTLE) {
        this.pointerYaw = yawTarget;
        this.pointerPitch = pitchTarget;
      } else {
        moving = true;
      }
    }

    /* entrance: yaw +0.4 → 0, y −0.12 → 0, scale 0.93 → 1, easeOutCubic */
    let enter = 1;
    if (!reduce && this.entranceStart >= 0) {
      const r = clamp((timeMs - this.entranceStart) / ENTRANCE_MS, 0, 1);
      enter = 1 - Math.pow(1 - r, 3);
      if (r < 1) moving = true;
      else this.entranceStart = -1;
    }

    /* which pair of machines is on stage, and how far the scan plane has travelled */
    const last = STAGES.length - 1;
    const s = reduce ? clamp(frame.active, 0, last) : clamp(this.stageNow, 0, last);
    const lower = Math.min(Math.floor(s), last);
    const mix = lower < last ? clamp(s - lower, 0, 1) : 0;
    const transitioning = !reduce && mix > SETTLE && mix < 1 - SETTLE;
    const h = this.hStart + (this.hEnd - this.hStart) * mix;
    const floorPass = smoothstep(FLOOR_Y - 0.05, FLOOR_Y + 0.3, h);

    let dollySum = 0;
    let weightSum = 0;

    this.machines.forEach((m, k) => {
      const weight = reduce ? (k === Math.round(s) ? 1 : 0) : clamp(1 - Math.abs(s - k), 0, 1);
      const visible = weight > SETTLE;
      m.pivot.visible = visible;
      if (!visible) {
        this.park(m.plane);
        return;
      }

      let yawShift = 0;
      let scale = 1;
      let shadowFade = 1;
      if (transitioning && k === lower) {
        // Outgoing: keeps y >= h, yaws away and shrinks.
        yawShift = TRANSITION_YAW * mix;
        scale = 1 - TRANSITION_SCALE * mix;
        m.plane.normal.set(0, 1, 0);
        m.plane.constant = -h;
        shadowFade = 1 - floorPass;
      } else if (transitioning && k === lower + 1) {
        // Incoming: keeps y <= h, yaws in from the other side and grows.
        yawShift = -TRANSITION_YAW * (1 - mix);
        scale = 1 - TRANSITION_SCALE * (1 - mix);
        m.plane.normal.set(0, -1, 0);
        m.plane.constant = h;
        shadowFade = floorPass;
      } else {
        this.park(m.plane);
      }

      const u = holdProgress(k, this.progressNow);
      const turn = reduce ? 0 : k === 0 ? TURNTABLE * u : TURNTABLE * (2 * u - 1);
      const yaw = this.baseYaw(m) + turn + yawShift + this.pointerYaw + ENTRANCE_YAW * (1 - enter);
      const totalScale = scale * (ENTRANCE_SCALE + (1 - ENTRANCE_SCALE) * enter);
      m.pivot.rotation.y = yaw;
      m.pivot.position.y = FLOOR_Y - ENTRANCE_DROP * (1 - enter);
      m.pivot.scale.setScalar(totalScale);
      m.tilt.rotation.x = this.pointerPitch;
      m.shadow.material.opacity = CONTACT_OPACITY * shadowFade;
      m.pool.material.opacity = POOL_OPACITY * shadowFade;
      m.yaw = yaw;
      m.scale = totalScale;

      dollySum += weight * (reduce ? 1 : 1 + DOLLY * (1 - u));
      weightSum += weight;

      if (m.rig.update(t, dt, reduce ? 0 : 1, weight)) moving = true;
    });

    this.updateRing(transitioning, lower, mix, h);

    /* camera: fitted distance, a slight push-in through each hold */
    const dolly = weightSum > 0 ? dollySum / weightSum : 1;
    const dist = this.distance * dolly;
    const e = this.framing.elevation;
    this.camera.position.set(0, Math.sin(e) * dist, Math.cos(e) * dist);
    this.camera.lookAt(0, 0, 0);
    if (this.ring) setRingLineWidth(this.ring.uniforms, this.cssHeight, dist);

    if (!draw) {
      this.dirty = true;
      return moving;
    }
    if (this.dirty || moving || this.wasMoving) this.renderer.render(this.scene, this.camera);
    this.dirty = false;
    this.wasMoving = moving;
    return moving;
  }

  /** Draw calls and triangles of the last drawn frame, shadow pass included (the lab's stats overlay). */
  renderStats(): { calls: number; triangles: number } {
    const info = this.renderer.info.render;
    return { calls: info.calls, triangles: info.triangles };
  }

  /** Static cost of one machine (STAGES index): color-pass draws, shadow casters, triangles. */
  machineStats(index: number): StagedMachine["stats"] | null {
    return this.machines[index]?.stats ?? null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const m of this.machines) disposeStagedMachine(m);
    this.machines.length = 0;

    this.ring?.dispose();
    this.ring = null;
    // After the machines: the studio owns the shared textures their materials sampled.
    this.studio?.dispose();
    this.studio = null;
    this.scene.environment = null;
    this.scene.clear();

    // Leave the canvas transparent: the context (and its last frame) outlives this scene when React
    // Activity hides the route, and a stale machine must not show when the route is shown again.
    try {
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.clear();
    } catch {
      // Context already lost: nothing on the canvas to clear.
    }

    // Frees programs, buffers and render lists. The context stays with the canvas, which React reuses
    // on StrictMode remount and Activity show, so no forceContextLoss() here.
    this.renderer.dispose();
  }

  /* ───────────────────────── setup ───────────────────────── */

  private buildMachines(studio: Studio): void {
    let radius = 0;
    let top = FLOOR_Y + MACHINE_HEIGHT;
    STAGES.forEach((stage, index) => {
      const staged = stageMachine(stage.id, this.quality, studio);
      this.scene.add(staged.pivot);
      this.hStart = Math.min(this.hStart, FLOOR_Y + staged.low - 0.12);
      this.hEnd = Math.max(this.hEnd, FLOOR_Y + staged.high + 0.12);
      radius = Math.max(radius, staged.radius);
      top = Math.max(top, FLOOR_Y + staged.high);
      this.machines.push({ ...staged, samples: fitSamples(index), yaw: 0, scale: 1 });
    });

    this.hStart = clamp(this.hStart, -1.8, FLOOR_Y - 0.12);
    this.hEnd = clamp(this.hEnd, FLOOR_Y + MACHINE_HEIGHT + 0.12, 1.9);
    // Every pose stays inside this cylinder: yaw turns about the axis, the scales only shrink.
    studio.fitShadow(radius, FLOOR_Y - ENTRANCE_DROP, Math.min(top, 1.9) + 0.05);
  }

  /**
   * Build every program up front (all machines visible, planes set) so the first wipe never hitches.
   * This draws one throwaway frame instead of calling renderer.compile(): in three r180 compile() never
   * updates the clipping state, so it would build every machine program with zero clipping planes and the
   * first real render would compile them all again. The canvas is still at opacity 0 here, and the frame
   * is cleared straight away.
   */
  private precompile(): void {
    for (const m of this.machines) m.pivot.visible = true;
    if (this.ring) this.ring.mesh.visible = true;
    this.camera.position.set(0, 1, 10);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
    // Shadows are on, so this also builds the depth programs (with their clipping) for the shadow pass.
    this.renderer.render(this.scene, this.camera);
    this.renderer.clear();
    for (const m of this.machines) m.pivot.visible = false;
    if (this.ring) this.ring.mesh.visible = false;
  }

  /* ───────────────────────── per frame ───────────────────────── */

  private park(plane: THREE.Plane): void {
    parkPlane(plane);
  }

  private baseYaw(m: Machine): number {
    return this.portraitYaw ? m.rig.displayYaw.portrait : m.rig.displayYaw.landscape;
  }

  private updateRing(transitioning: boolean, lower: number, mix: number, h: number): void {
    const ring = this.ring?.mesh;
    const uniforms = this.ring?.uniforms;
    if (!ring || !uniforms) return;
    const out = this.machines[lower];
    const inc = this.machines[lower + 1];
    // Fade near the ends of the travel too, so the ring never hangs below the floor or above the machines.
    const reach =
      smoothstep(this.hStart, FLOOR_Y + 0.05, h) * (1 - smoothstep(FLOOR_Y + MACHINE_HEIGHT - 0.05, this.hEnd, h));
    const opacity = transitioning && out && inc ? Math.sin(Math.PI * mix) * reach * 0.9 : 0;
    ring.visible = opacity > 0.002;
    if (!ring.visible || !out || !inc) return;
    const rx = (out.halfX * out.scale + (inc.halfX * inc.scale - out.halfX * out.scale) * mix) * 1.15 + 0.08;
    const rz = (out.halfZ * out.scale + (inc.halfZ * inc.scale - out.halfZ * out.scale) * mix) * 1.15 + 0.08;
    ring.position.set(0, h, 0);
    ring.rotation.y = out.yaw + (inc.yaw - out.yaw) * mix;
    uniforms.uR.value.set(rx, rz);
    uniforms.uHalf.value.set(rx + 0.35, rz + 0.35);
    uniforms.uOpacity.value = opacity;
  }

  /**
   * Camera distance that keeps every machine's silhouette inside the framing box through all the poses
   * it can reach. Linear per point (see the projection algebra below), so it is exact for the sampled
   * poses and cheap enough to rerun on every resize.
   */
  private fitDistance(aspect: number): number {
    const f = this.framing;
    const ty = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const tx = ty * aspect;
    // Allowed NDC-like extents around the projection center, already multiplied by the frustum slopes.
    const xr = 2 * (f.right - f.cx) * tx;
    const xl = 2 * (f.left - f.cx) * tx; // negative
    const yt = 2 * (f.cy - f.top) * ty;
    const yb = 2 * (f.cy - f.bottom) * ty; // negative
    const se = Math.sin(f.elevation);
    const ce = Math.cos(f.elevation);
    let d = 0;
    for (const m of this.machines) {
      const base = this.baseYaw(m);
      const p = m.points;
      for (const sample of m.samples) {
        const yaw = base + sample.yaw;
        const c = Math.cos(yaw);
        const sn = Math.sin(yaw);
        for (let i = 0; i < p.length; i += 3) {
          // Pivot yaw (three's rotation.y), then the pivot's scale and floor offset.
          const x = (p[i] * c + p[i + 2] * sn) * sample.scale;
          const z = (-p[i] * sn + p[i + 2] * c) * sample.scale;
          const y = FLOOR_Y + sample.drop + p[i + 1] * sample.scale;
          // Camera sits at d·(0, sin e, cos e) looking at the origin: depth = d − p·dir, up = p·u.
          const toward = y * se + z * ce;
          const up = y * ce - z * se;
          d = Math.max(d, toward + x / xr, toward + x / xl, toward + up / yt, toward + up / yb, toward + 1);
        }
      }
    }
    return d > 0 ? clamp(d * 1.02, 3, 60) : 10;
  }
}

/* ───────────────────────── helpers ───────────────────────── */

/** 0–1 position of the playhead inside stage `index`'s hold range. */
function holdProgress(index: number, progress: number): number {
  const [a, b] = STAGES[index].hold;
  return clamp((progress - a) / Math.max(1e-6, b - a), 0, 1);
}

/** Every pose (yaw offset from the display yaw, scale, vertical drop) machine `index` can reach. */
function fitSamples(index: number): FitSample[] {
  const lo = (index === 0 ? 0 : -TURNTABLE) - POINTER_YAW;
  const hi = TURNTABLE + POINTER_YAW;
  const out: FitSample[] = [];
  for (let i = 0; i <= 4; i++) out.push({ yaw: lo + ((hi - lo) * i) / 4, scale: 1, drop: 0 });
  for (let j = 1; j <= 3; j++) {
    const scale = 1 - (TRANSITION_SCALE * j) / 3;
    if (index < STAGES.length - 1) out.push({ yaw: hi + (TRANSITION_YAW * j) / 3, scale, drop: 0 });
    if (index > 0) out.push({ yaw: lo - (TRANSITION_YAW * j) / 3, scale, drop: 0 });
  }
  out.push({ yaw: hi + ENTRANCE_YAW, scale: ENTRANCE_SCALE, drop: -ENTRANCE_DROP });
  out.push({ yaw: lo + ENTRANCE_YAW, scale: ENTRANCE_SCALE, drop: -ENTRANCE_DROP });
  return out;
}

/** True when the object or any ancestor up to `stop` opts out of the bounding box. */
function isIgnored(obj: THREE.Object3D, stop: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = obj; o; o = o.parent) {
    if (o.userData.ignoreBounds) return true;
    if (o === stop) break;
  }
  return false;
}

function localBox(obj: THREE.Object3D): THREE.Box3 | null {
  const meshObj = obj as THREE.Mesh;
  if (!meshObj.isMesh) return null;
  const inst = obj as THREE.InstancedMesh;
  if (inst.isInstancedMesh) {
    if (!inst.boundingBox) inst.computeBoundingBox();
    return inst.boundingBox && !inst.boundingBox.isEmpty() ? inst.boundingBox : null;
  }
  const geometry = meshObj.geometry as THREE.BufferGeometry | undefined;
  if (!geometry) return null;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  return geometry.boundingBox && !geometry.boundingBox.isEmpty() ? geometry.boundingBox : null;
}

/**
 * Bounds of a freshly built machine in the frame of its (identity) pivot: `bounds` over meshes that
 * count, `all` over every mesh, and `points` = the 8 transformed corners of each counted mesh's box.
 */
function measure(root: THREE.Object3D): { bounds: THREE.Box3; all: THREE.Box3; points: number[] } {
  const bounds = new THREE.Box3();
  const all = new THREE.Box3();
  const points: number[] = [];
  const corner = new THREE.Vector3();
  root.traverse((obj) => {
    const box = localBox(obj);
    if (!box) return;
    const counted = !isIgnored(obj, root);
    for (let i = 0; i < 8; i++) {
      corner
        .set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z)
        .applyMatrix4(obj.matrixWorld);
      all.expandByPoint(corner);
      if (counted) {
        bounds.expandByPoint(corner);
        points.push(corner.x, corner.y, corner.z);
      }
    }
  });
  return { bounds, all, points };
}

/* ───────────────────────── staging (shared with the machine lab) ───────────────────────── */

export function parkPlane(plane: THREE.Plane): void {
  plane.normal.set(0, 1, 0);
  plane.constant = PARKED;
}

/**
 * Build one machine with the scene's shared textures, normalize it (2.2 units tall, centered on x/z,
 * floor at pivot y = 0), give every material the machine's clipping plane, prepare it for the studio
 * (micro surface, clip shadows, cast/receive flags) and add its contact-shadow decal. The pivot is
 * returned hidden and unparented, at pivot.position.y = FLOOR_Y.
 */
export function stageMachine(id: ModalityId, quality: SceneQuality, studio: Studio): StagedMachine {
  const spec = BUILDERS[id];
  const handle = createBuildContext(quality, spec.seed, studio.textures);
  let rig: MachineRig;
  try {
    rig = spec.build(handle.ctx);
  } catch (error) {
    handle.dispose();
    throw error;
  }

  const pivot = new THREE.Group();
  const tilt = new THREE.Group();
  const normalizer = new THREE.Group();
  pivot.add(tilt);
  tilt.add(normalizer);
  normalizer.add(rig.root);
  pivot.name = `modality-${id}`;

  pivot.updateMatrixWorld(true);
  const { bounds, all, points } = measure(rig.root);
  if (bounds.isEmpty()) bounds.copy(all.isEmpty() ? new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5)) : all);
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const s = size.y > 1e-6 ? MACHINE_HEIGHT / size.y : 1;
  normalizer.scale.setScalar(s);
  normalizer.position.set(-center.x * s, -bounds.min.y * s, -center.z * s);

  const local = new Float32Array(points.length);
  let radius = 0;
  for (let i = 0; i < points.length; i += 3) {
    local[i] = (points[i] - center.x) * s;
    local[i + 1] = (points[i + 1] - bounds.min.y) * s;
    local[i + 2] = (points[i + 2] - center.z) * s;
    radius = Math.max(radius, Math.hypot(local[i], local[i + 2]));
  }
  const low = all.isEmpty() ? 0 : (all.min.y - bounds.min.y) * s;
  const high = all.isEmpty() ? MACHINE_HEIGHT : (all.max.y - bounds.min.y) * s;
  const halfX = (size.x * s) / 2;
  const halfZ = (size.z * s) / 2;

  /* clipping: one plane per machine, assigned once; only its values move afterwards */
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), PARKED);
  const planes = [plane];
  const known = new Set<THREE.Material>(handle.materials);
  const extraMaterials: THREE.Material[] = [];
  rig.root.traverse((obj) => {
    const mat = (obj as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (!mat) return;
    for (const one of Array.isArray(mat) ? mat : [mat]) {
      if (known.has(one)) continue;
      known.add(one);
      extraMaterials.push(one);
    }
  });
  for (const mat of known) {
    mat.clippingPlanes = planes;
    // The wipe cuts meshes open with no cap. Single-sided, the far inner walls would be culled and the
    // machine would show see-through holes along the scan line; double-sided, the cut reads as a shell.
    // Set once here, before precompile, so it never triggers a recompile.
    if (!mat.transparent && mat.side === THREE.FrontSide) mat.side = THREE.DoubleSide;
  }
  // Micro surface, clipShadows, castShadow / receiveShadow (also before precompile).
  studio.prepareMachine(rig.root, known);

  /* contact shadow (ambient occlusion), flat on the floor, sized to the footprint */
  const shadow = new THREE.Mesh(
    studio.contact.geometry,
    new THREE.MeshBasicMaterial({
      map: studio.contact.texture,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      opacity: CONTACT_OPACITY,
    }),
  );
  shadow.scale.set(halfX * 2.15 + 0.35, 1, halfZ * 2.15 + 0.35);
  shadow.position.y = 0.004;
  shadow.renderOrder = -1;
  shadow.userData.ignoreBounds = true;
  pivot.add(shadow);

  /* floor light pool, drawn first: the shadow catcher and the contact decal darken it */
  const pool = new THREE.Mesh(
    studio.contact.geometry,
    new THREE.MeshBasicMaterial({
      color: POOL_COLOR,
      map: studio.contact.pool,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      // Its soft falloff spans only ~40 output levels on the dark page. Premultiplied output puts the
      // dither noise on the stored value (straight alpha would scale it below one step), so no rings.
      premultipliedAlpha: true,
      dithering: true,
      opacity: POOL_OPACITY,
    }),
  );
  pool.scale.set(halfX * 2.6 + 2.2, 1, halfZ * 2.6 + 2.2);
  pool.position.y = 0.001;
  pool.renderOrder = -3;
  pool.userData.ignoreBounds = true;
  pool.userData.noShadow = true;
  pivot.add(pool);

  pivot.position.y = FLOOR_Y;
  pivot.visible = false;

  return {
    id,
    rig,
    handle,
    pivot,
    tilt,
    plane,
    shadow,
    pool,
    points: local,
    halfX,
    halfZ,
    radius,
    low,
    high,
    extraMaterials,
    stats: machineStats(rig.root),
  };
}

/** Free everything a staged machine owns (not the studio's shared textures or decal assets). */
export function disposeStagedMachine(m: StagedMachine): void {
  m.pivot.removeFromParent();
  try {
    m.rig.dispose?.();
  } catch {
    // A builder's own teardown failing must not leak the rest of the scene.
  }
  const geometries = new Set<THREE.BufferGeometry>();
  m.rig.root.traverse((obj) => {
    const inst = obj as THREE.InstancedMesh;
    if (inst.isInstancedMesh) inst.dispose();
    const geometry = (obj as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (geometry) geometries.add(geometry);
  });
  for (const g of geometries) g.dispose();
  for (const mat of m.extraMaterials) disposeMaterialTextures(mat);
  for (const mat of m.extraMaterials) mat.dispose();
  for (const mat of m.handle.materials) disposeMaterialTextures(mat);
  m.handle.dispose();
  m.shadow.material.dispose();
  m.pool.material.dispose();
}

/** Color-pass draw calls, shadow casters and triangles of one machine (static, after staging). */
function machineStats(root: THREE.Object3D): { draws: number; casters: number; triangles: number } {
  let draws = 0;
  let casters = 0;
  let triangles = 0;
  root.traverse((obj) => {
    const meshObj = obj as THREE.Mesh;
    if (!meshObj.isMesh || !meshObj.geometry) return;
    const geometry = meshObj.geometry;
    const instances = (obj as THREE.InstancedMesh).isInstancedMesh ? (obj as THREE.InstancedMesh).count : 1;
    const groups = Array.isArray(meshObj.material) ? Math.max(1, geometry.groups.length) : 1;
    const count = geometry.index ? geometry.index.count : (geometry.getAttribute("position")?.count ?? 0);
    draws += groups;
    if (meshObj.castShadow) casters += groups;
    triangles += Math.floor(count / 3) * instances;
  });
  return { draws, casters, triangles };
}

export type ScanRing = {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  uniforms: RingUniforms;
  dispose(): void;
};

/** The transition's scan ring (hidden; the caller positions it and sets its uniforms). */
export function createScanRing(): ScanRing {
  const geometry = new THREE.PlaneGeometry(2, 2);
  geometry.rotateX(-Math.PI / 2);
  const uniforms: RingUniforms = {
    uHalf: { value: new THREE.Vector2(1, 1) },
    uR: { value: new THREE.Vector2(1, 1) },
    uWidth: { value: 0.008 },
    uOpacity: { value: 0 },
    uDisc: { value: 0.05 },
    uCore: { value: new THREE.Color(PALETTE.blush) },
    uGlow: { value: new THREE.Color(PALETTE.pink) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: RING_VERTEX,
    fragmentShader: RING_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  mesh.visible = false;
  return {
    mesh,
    uniforms,
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}

/** Keep the ring's line a constant RING_LINE_PX wide on screen for a camera at `distance`. */
export function setRingLineWidth(uniforms: RingUniforms, cssHeight: number, distance: number): void {
  const pxPerUnit = cssHeight / (2 * distance * Math.tan(THREE.MathUtils.degToRad(FOV / 2)));
  uniforms.uWidth.value = RING_LINE_PX / Math.max(pxPerUnit, 1e-3);
}

/** Dispose textures a material references directly (maps the builder may not have tracked). */
function disposeMaterialTextures(material: THREE.Material): void {
  for (const value of Object.values(material)) {
    if (value && typeof value === "object" && (value as THREE.Texture).isTexture) (value as THREE.Texture).dispose();
  }
}
