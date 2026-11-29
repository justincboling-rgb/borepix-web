import * as THREE from "three";
import { createBuildContext, damp, PALETTE, type BuildContextHandle } from "@/components/landing/modality-hero/scene/kit";
import { buildMri } from "@/components/landing/modality-hero/scene/machines/mri";
import { configureRenderer, createStudio, type Studio } from "@/components/landing/modality-hero/scene/studio";
import type { SceneQuality } from "@/components/landing/modality-hero/scene/types";
import { buildGradient, buildMagnet, buildRf, GRADIENT, MAGNET, RF } from "./dome-internals";
import { DOME_PARTS, type DomePart } from "./parts";

/**
 * The interactive dome: the landing hero's MRI scanner (machines/mri.ts, unchanged) in the hero's studio
 * (studio.ts), split into five layers that pull apart along the bore axis. The hero builder supplies the
 * outer cover ("mri-gantry") and the patient table ("mri-table", with "mri-cradle" sliding inside it); the
 * magnet, gradient coil and RF coil come from dome-internals.ts and nest inside the bore.
 *
 * Pure Three.js, no React: dome-scene.tsx owns the DOM (a fresh canvas per model: dispose() releases its
 * WebGL context), the events and the render loop. It awaits warm() once, then feeds the inputs in, calls
 * update() and render() once per animation frame and reads `state` and the projected pins back.
 *
 * Hierarchy:  scene ── turntable (world origin on the floor, yaw)
 *                       └─ root ("mri", z shifted so the pivot sits on the turntable axis)
 *                           └─ body ("mri-body"): gantry · table · magnet · gradient · rf, each moving along z
 *
 * The camera never orbits: the machine turns under the studio lights like a product on a turntable, the
 * camera only changes elevation, and its distance is fitted so the whole model (or the focused layer)
 * stays inside the framing box at every yaw, so dragging never pumps the zoom.
 */

export type ScanPhase = "idle" | "advancing" | "scanning" | "returning";

/** The box (canvas fractions, x from the left, y from the top) the model must stay inside. */
export type DomeFraming = { left: number; right: number; top: number; bottom: number };

export type PinProjection = { x: number; y: number; visible: boolean; dim: boolean };

export type DomeOptions = { quality: SceneQuality; reducedMotion: boolean };

export type DomeState = {
  /** 0 assembled, 1 fully exploded (displayed value). */
  explode: number;
  /** 0 table out, 1 cradle at isocenter (displayed value). */
  table: number;
  scanPhase: ScanPhase;
  /** 0–1 while scanning. */
  scanProgress: number;
  /** Layer under the pointer (or the pin/chip being hovered), or -1. */
  hovered: number;
  /** Isolated layer, or -1. */
  selected: number;
};

/* ───────────── constants ───────────── */

const FLOOR_Y = -1.1;
const FOV = 30;
const DPR_CAP: Record<SceneQuality, number> = { high: 1.75, low: 1.35 };
/** Same values as the hero (modality-scene.ts), restated so this chunk never pulls in the other machines. */
const HERO_MRI_SEED = 1201;
const CONTACT_OPACITY = 0.5;
const POOL_COLOR = 0x2b2b2f;
const POOL_OPACITY = 0.85;

/**
 * Display yaw: the hero's product pose when assembled, turning toward a side-on view as it explodes. On
 * portrait canvases (phones) the pose stays more frontal and the camera higher, so the exploded train
 * runs into depth and uses the height of the canvas instead of shrinking to fit its width.
 */
const POSE = {
  landscape: { yaw0: -35, yaw1: -58, el0: 9, el1: 15 },
  portrait: { yaw0: -24, yaw1: -30, el0: 10, el1: 27 },
} as const;
const PORTRAIT_ASPECT = 0.95;
const ELEVATION_MIN = THREE.MathUtils.degToRad(3);
const ELEVATION_MAX = THREE.MathUtils.degToRad(38);
/**
 * Yaw offsets (radians, around the current heading) the zoom fit covers. A window rather than the full
 * circle: end-on headings would bring the near end so close that the usual three-quarter view shrinks to
 * half the frame. The distance follows the heading with a soft damp, so a drag never pumps the zoom.
 */
const FIT_WINDOW = [-0.35, -0.17, 0, 0.17, 0.35] as const;

/** Explode windows per layer (fractions of the explode value): the cover leaves first, the RF coil last. */
const WINDOWS: Record<DomePart["id"], readonly [number, number]> = {
  cover: [0, 0.72],
  magnet: [0, 1],
  gradient: [0.24, 0.88],
  rf: [0.34, 1],
  table: [0.14, 0.84],
};

/** Table travel: it rises 4 cm (so the cradle clears the 70 cm liner), then the head coil reaches isocenter. */
const TABLE_RAISE = 0.04;
const TABLE_ADVANCE = 1.11;

/** Scan timing (seconds). One repetition (TR) carries an RF pulse, slice, phase and readout gradients. */
const SCAN_SECONDS = 4.8;
const SCAN_SECONDS_REDUCED = 2.4;
const TR = 0.8;
/**
 * Cut-away wedge half-angles while scanning, stepped like a technical cutaway: the cover opens widest,
 * the gradient coil least, so its copper stays in view at the edges of the opening. The cover and the
 * magnet step only slightly: a wider step shows a long strip of the magnet's banded steel shell at a
 * grazing angle beside the section, which reads as noise rather than as a layer.
 */
const CUT_HALF = { outer: THREE.MathUtils.degToRad(48), magnet: THREE.MathUtils.degToRad(45), gradient: THREE.MathUtils.degToRad(27) };

const GHOST_OPACITY = 0.085;
/**
 * Ghost fade shaping. Below GHOST_SOLID a layer draws as the opaque original; above it the fade runs from
 * full to ghost opacity, and depth writes stay on until the fade is GHOST_DEPTH of the way, so a layer
 * coming back never shows its own far side (hollow shells, far copper traces) through itself.
 */
const GHOST_SOLID = 0.12;
const GHOST_DEPTH = 0.5;
/** Extra camera distance when a layer is isolated, so its neighbours stay in view (tighter on phones). */
const FOCUS_ROOM = { landscape: 1.35, portrait: 1.05 } as const;
/** Scan close-up on the gantry (landscape; portrait canvases keep the whole machine in frame). */
const SCAN_ROOM = 1.35;
/** Two pins closer than this (CSS px) overlap: only the one in front, or the isolated layer's, shows. */
const PIN_GAP = 30;
const HOVER_GLOW = 0.06;
/** The isolated layer is marked by the others fading; a glow on top would tint the dark coils pink. */
const SELECT_GLOW = 0;

/** Front shroud superellipse (machines/mri.ts FACE), used to seat the cover's pin on its surface. */
const FACE = { cy: 0.03, a: 1.12, b: 1.03, n: 4 } as const;

/* ───────────── small helpers ───────────── */

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const smootherstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
};
/** Trapezoid envelope on [a, b] with soft 0.03 ramps (scan gradients). */
const trap = (x: number, a: number, b: number) => smoothstep(a, a + 0.03, x) * (1 - smoothstep(b - 0.03, b, x));

/** Exact critically damped spring step (stable for any dt). */
function spring(x: number, v: number, target: number, omega: number, dt: number): [number, number] {
  const d = x - target;
  const e = Math.exp(-omega * dt);
  const k = v + omega * d;
  return [target + (d + k * dt) * e, (v - omega * k * dt) * e];
}

/** Every layer, as a fit mask. */
const ALL_LAYERS = -1;
const EDGES = ["left", "right", "top", "bottom"] as const;
const CUT_KEYS = ["outer", "magnet", "gradient"] as const;

type ProgramSlot = { currentProgram?: { isReady?: () => boolean } };

function outlineRadius(phi: number): number {
  const { a, b, n } = FACE;
  return Math.pow(Math.pow(Math.abs(Math.cos(phi)) / a, n) + Math.pow(Math.abs(Math.sin(phi)) / b, n), -1 / n);
}

/* ───────────── layer bookkeeping ───────────── */

type MatKind = "lit" | "litMap" | "basic";

type MatState = {
  mat: THREE.Material;
  kind: MatKind;
  baseOpacity: number;
  baseTransparent: boolean;
  baseDepthWrite: boolean;
  baseEmissive: THREE.Color;
  baseIntensity: number;
  /** Extra emissive intensity driven by the scan (copper pulses, liner glow). */
  fx: number;
  ghosted: boolean;
  /** Opacity owned by the scan code (the hero's halo), not by the ghost fade. */
  managed: boolean;
};

type Layer = {
  part: DomePart;
  index: number;
  group: THREE.Object3D;
  window: readonly [number, number];
  /** Body-space bounds at assembly. */
  box: THREE.Box3;
  meshes: { mesh: THREE.Mesh; cast: boolean }[];
  mats: MatState[];
  proxies: THREE.Mesh[];
  /** Whether this layer's proxies hide other layers' pins (the open birdcage does not). */
  occludes: boolean;
  decal: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null;
  decalOpacity: number;
  offset: number;
  ghost: number;
  glow: number;
  applied: { ghost: number; glow: number; fx: number };
};

export class DomeModel {
  readonly state: DomeState = { explode: 0, table: 0, scanPhase: "idle", scanProgress: 0, hovered: -1, selected: -1 };

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.3, 140);
  private readonly quality: SceneQuality;
  private reduced: boolean;
  private studio: Studio | null = null;
  private handle: BuildContextHandle | null = null;

  private readonly turntable = new THREE.Group();
  private root: THREE.Object3D | null = null;
  private bodyZ = 0;
  private isoY = 1.1;
  private liftY = 0.78;
  private layers: Layer[] = [];
  private lift: THREE.Object3D | null = null;
  private cradle: THREE.Object3D | null = null;
  private pedestal: THREE.Object3D | null = null;
  private bars: THREE.Object3D[] = [];
  private neon: THREE.MeshBasicMaterial | null = null;
  private neonRest = new THREE.Color();
  private neonBright = new THREE.Color(PALETTE.pink);
  private halo: THREE.MeshBasicMaterial | null = null;
  private haloRest = 0.42;
  private linerState: MatState | null = null;
  private axes: { gx: MatState; gy: MatState; gz: MatState; rf: MatState } | null = null;
  private pool: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null = null;
  private fx = new THREE.Group();
  private rings: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>[] = [];

  private readonly cuts = {
    outer: [new THREE.Plane(new THREE.Vector3(0, 1, 0), 1e4), new THREE.Plane(new THREE.Vector3(0, 1, 0), 1e4)],
    magnet: [new THREE.Plane(new THREE.Vector3(0, 1, 0), 1e4), new THREE.Plane(new THREE.Vector3(0, 1, 0), 1e4)],
    gradient: [new THREE.Plane(new THREE.Vector3(0, 1, 0), 1e4), new THREE.Plane(new THREE.Vector3(0, 1, 0), 1e4)],
  };
  /** Solid cut faces for the cut-away, one pair per sectioned layer (on the wedge's two faces). */
  private caps: { key: "magnet" | "gradient"; meshes: [THREE.Mesh, THREE.Mesh] }[] = [];
  private cutNow = 0;

  /* inputs */
  private explodeTarget = 0;
  private explodeOmega = 6;
  private explodeVel = 0;
  private tableTarget = 0;
  private tableVel = 0;
  private hoverOverride = -1;
  private pointer: THREE.Vector2 | null = null;
  private pointerDirty = false;
  private dragging = false;

  /* view */
  private userYaw = 0;
  private userYawGoal = 0;
  private yawVel = 0;
  private userPitch = 0;
  private userPitchGoal = 0;
  private pitchVel = 0;
  private focusMix = 0;
  private focusLayer = -1;
  private pivotZ: number | null = null;
  private distance = 0;
  private targetY = 0;
  private framingGoal: DomeFraming = { left: 0.05, right: 0.95, top: 0.12, bottom: 0.9 };
  private framing: DomeFraming = { ...this.framingGoal };
  private cssWidth = 0;
  private cssHeight = 0;
  private pixelRatio = 0;
  private sized = false;
  private shadowRadius = 0;

  /* time */
  private time = 0;
  private lastMs = -1;
  private scanStart = 0;
  private lastTr = -1;
  private ringBirth: number[] = [];
  private dirty = true;
  private wasMoving = false;
  private disposed = false;

  private readonly raycaster = new THREE.Raycaster();
  private readonly v1 = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly v3 = new THREE.Vector3();
  private readonly v4 = new THREE.Vector3();
  private readonly v5 = new THREE.Vector3();
  private readonly q1 = new THREE.Quaternion();
  private readonly ndc = new THREE.Vector2();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly hits: THREE.Intersection[] = [];
  private readonly targets: THREE.Object3D[] = [];
  private readonly pinDepth: number[] = [];
  private readonly train = { cz: 0, cy: 0, halfX: 0, halfZ: 0, radius: 0 };
  private readonly hi = new THREE.Color(PALETTE.blush);
  private readonly tmpColor = new THREE.Color();

  /** Build the model (synchronous). Call warm() and wait for it before the first update/render. */
  constructor(canvas: HTMLCanvasElement, opts: DomeOptions) {
    this.quality = opts.quality;
    this.reduced = opts.reducedMotion;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    try {
      configureRenderer(this.renderer, this.quality);
      this.studio = createStudio(this.renderer, this.scene, this.quality, { floorY: FLOOR_Y });
      this.build(this.studio);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  /* ───────────────────────── build ───────────────────────── */

  private build(studio: Studio): void {
    const handle = createBuildContext(this.quality, HERO_MRI_SEED, studio.textures);
    this.handle = handle;
    const ctx = handle.ctx;
    const rig = buildMri(ctx);
    const root = rig.root;
    this.root = root;
    const find = (name: string) => {
      const obj = root.getObjectByName(name);
      if (!obj) throw new Error(`dome: hero MRI part "${name}" not found`);
      return obj;
    };
    const body = find("mri-body");
    const gantry = find("mri-gantry");
    const table = find("mri-table");
    this.lift = find("mri-lift");
    this.cradle = find("mri-cradle");
    this.pedestal = find("mri-pedestal");
    this.bodyZ = body.position.z;
    this.isoY = gantry.position.y;
    this.liftY = this.lift.position.y;
    root.traverse((o) => {
      if (o.name === "mri-progress") this.bars.push(o);
    });

    // The table shares the shell, trim and dark materials with the gantry; give it its own copies so the
    // two layers can fade and glow independently. (Before prepareMachine, so each copy gets its surface.)
    const copies = new Map<THREE.Material, THREE.Material>();
    table.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || Array.isArray(m.material)) return;
      let copy = copies.get(m.material);
      if (!copy) {
        copy = ctx.material(m.material.clone());
        copies.set(m.material, copy);
      }
      m.material = copy;
    });

    const magnet = buildMagnet(ctx, -this.isoY);
    const gradient = buildGradient(ctx);
    const rf = buildRf(ctx);
    for (const g of [magnet.group, gradient.group, rf.group]) {
      g.position.set(0, this.isoY, 0);
      body.add(g);
    }

    // Scan cut-away: each layer gets a pair of planes (a wedge, clipped only where both agree); the cover
    // and the RF shield share the widest one. Assigned once, parked when unused, so no program recompiles.
    const outer: THREE.Material[] = [...rf.clipped];
    gantry.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !Array.isArray(m.material)) outer.push(m.material);
    });
    const sets: Array<[THREE.Material[], THREE.Plane[]]> = [
      [outer, this.cuts.outer],
      [magnet.clipped, this.cuts.magnet],
      [gradient.clipped, this.cuts.gradient],
    ];
    for (const [materials, planes] of sets) {
      for (const m of materials) {
        m.clippingPlanes = planes;
        m.clipIntersection = true;
        // Cut open, a single-sided shell shows see-through holes; double-sided, it reads as a wall.
        if (!m.transparent && m.side === THREE.FrontSide && !m.userData.keepSide) {
          m.side = THREE.DoubleSide;
          // Ghosted, draw both sides in one pass: one program per look instead of a back and a front pass.
          m.forceSinglePass = true;
        }
      }
    }

    studio.prepareMachine(root, handle.materials);

    const groups: Record<DomePart["id"], THREE.Object3D> = {
      cover: gantry,
      magnet: magnet.group,
      gradient: gradient.group,
      rf: rf.group,
      table,
    };

    root.updateMatrixWorld(true);
    this.layers = DOME_PARTS.map((part, index) => this.makeLayer(part, index, groups[part.id], body));

    // Hero rest-pose handles the scan animates: neon ring, halo, liner glow.
    const ringMesh = gantry.getObjectByName("mri-ring") as THREE.Mesh | undefined;
    if (ringMesh) this.neon = ringMesh.material as THREE.MeshBasicMaterial;
    if (this.neon) this.neonRest.copy(this.neon.color);
    const haloMesh = gantry.getObjectByName("mri-halo") as THREE.Mesh | undefined;
    if (haloMesh) {
      this.halo = haloMesh.material as THREE.MeshBasicMaterial;
      this.haloRest = this.halo.opacity;
      const haloState = this.layers[0].mats.find((x) => x.mat === this.halo);
      if (haloState) haloState.managed = true;
    }
    const linerMesh = gantry.getObjectByName("mri-liner") as THREE.Mesh | undefined;
    const cover = this.layers[0];
    if (linerMesh) this.linerState = cover.mats.find((s) => s.mat === linerMesh.material) ?? null;
    const stateOf = (layer: Layer, mat: THREE.Material) => {
      const s = layer.mats.find((x) => x.mat === mat);
      if (!s) throw new Error("dome: material not tracked");
      return s;
    };
    this.axes = {
      gx: stateOf(this.layers[2], gradient.axes.gx),
      gy: stateOf(this.layers[2], gradient.axes.gy),
      gz: stateOf(this.layers[2], gradient.axes.gz),
      rf: stateOf(this.layers[3], rf.copper),
    };

    this.buildProxies(ctx, gantry, magnet.group, gradient.group, rf.group, table);
    this.buildDecals(ctx, studio, root);
    this.buildFx(ctx, body);
    this.buildCaps(ctx, [
      ["magnet", magnet.group, magnet.section],
      ["gradient", gradient.group, gradient.section],
    ]);

    this.turntable.position.y = FLOOR_Y;
    this.turntable.add(root);
    this.scene.add(this.turntable);
  }

  private makeLayer(part: DomePart, index: number, group: THREE.Object3D, body: THREE.Object3D): Layer {
    const box = new THREE.Box3();
    const corner = new THREE.Vector3();
    const meshes: Layer["meshes"] = [];
    const mats = new Map<THREE.Material, MatState>();
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const material = m.material as THREE.Material;
      meshes.push({ mesh: m, cast: m.castShadow });
      if (!mats.has(material)) {
        const lit = (material as THREE.MeshStandardMaterial).isMeshStandardMaterial;
        const std = material as THREE.MeshStandardMaterial;
        mats.set(material, {
          mat: material,
          kind: lit ? (std.emissiveMap ? "litMap" : "lit") : "basic",
          baseOpacity: material.opacity,
          baseTransparent: material.transparent,
          baseDepthWrite: material.depthWrite,
          baseEmissive: lit ? std.emissive.clone() : new THREE.Color(0, 0, 0),
          baseIntensity: lit ? std.emissiveIntensity : 0,
          fx: 0,
          ghosted: false,
          managed: false,
        });
      }
      if (m.userData.ignoreBounds) return;
      const g = m.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      const b = g.boundingBox;
      if (!b) return;
      for (let i = 0; i < 8; i++) {
        corner.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(m.matrixWorld);
        box.expandByPoint(corner);
      }
    });
    // Root space to body space (root is still at identity here).
    box.translate(new THREE.Vector3(-body.position.x, -body.position.y, -body.position.z));
    return {
      part,
      index,
      group,
      window: WINDOWS[part.id],
      box,
      meshes,
      mats: [...mats.values()],
      proxies: [],
      occludes: part.id !== "rf",
      decal: null,
      decalOpacity: 0,
      offset: 0,
      ghost: 0,
      glow: 0,
      applied: { ghost: -1, glow: -1, fx: -1 },
    };
  }

  /** Invisible, low-poly stand-ins for picking and pin occlusion (the real meshes are far too dense). */
  private buildProxies(
    ctx: BuildContextHandle["ctx"],
    gantry: THREE.Object3D,
    magnet: THREE.Object3D,
    gradient: THREE.Object3D,
    rf: THREE.Object3D,
    table: THREE.Object3D,
  ): void {
    const material = ctx.material(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    const add = (layer: number, parent: THREE.Object3D, geometry: THREE.BufferGeometry, position?: readonly [number, number, number]) => {
      const m = new THREE.Mesh(ctx.track(geometry), material);
      m.visible = false;
      m.userData.layer = layer;
      m.userData.noShadow = true;
      if (position) m.position.set(position[0], position[1], position[2]);
      parent.add(m);
      this.layers[layer].proxies.push(m);
    };
    const tube = (r0: number, r1: number, half: number) => {
      const g = new THREE.LatheGeometry(
        [
          new THREE.Vector2(r0, half),
          new THREE.Vector2(r0, -half),
          new THREE.Vector2(r1, -half),
          new THREE.Vector2(r1, half),
          new THREE.Vector2(r0, half),
        ],
        24,
      );
      g.rotateX(Math.PI / 2);
      return g;
    };
    add(0, gantry, coverProxy());
    add(1, magnet, tube(MAGNET.rIn, MAGNET.rFlange, MAGNET.half));
    // The cryostat stand: base, and the span of the two saddles.
    add(1, magnet, new THREE.BoxGeometry(1.1, 0.12, 1.16), [0, 0.06 - this.isoY, 0]);
    add(1, magnet, new THREE.BoxGeometry(0.56, 0.2, 0.92), [0, 0.2 - this.isoY, 0]);
    add(2, gradient, tube(GRADIENT.rIn, GRADIENT.rOut + 0.007, GRADIENT.half));
    add(3, rf, tube(0.355, RF.rShield + 0.006, RF.half));
    // Table: pedestal (fixed), frame (rises with the lift), cradle slab and head coil (slide with the cradle).
    add(4, table, new THREE.BoxGeometry(0.62, 0.78, 1.44), [0, 0.39, 1.73]);
    if (this.lift) add(4, this.lift, new THREE.BoxGeometry(0.58, 0.06, 2.05), [0, 0.03, 1.965]);
    if (this.cradle) {
      add(4, this.cradle, new THREE.BoxGeometry(0.54, 0.09, 2.11), [0, 0.105, 1.955]);
      add(4, this.cradle, new THREE.BoxGeometry(0.38, 0.2, 0.26), [0, 0.23, 1.11]);
    }
  }

  /** Contact shadows per layer (as the hero's, sized to each footprint) and one floor light pool. */
  private buildDecals(ctx: BuildContextHandle["ctx"], studio: Studio, root: THREE.Object3D): void {
    const opacity: Record<DomePart["id"], number> = { cover: CONTACT_OPACITY, magnet: 0.3, gradient: 0.14, rf: 0.1, table: CONTACT_OPACITY };
    for (const layer of this.layers) {
      const material = ctx.material(
        new THREE.MeshBasicMaterial({ map: studio.contact.texture, transparent: true, depthWrite: false, toneMapped: false, opacity: 0 }),
      );
      const decal = new THREE.Mesh(studio.contact.geometry, material);
      const size = layer.box.getSize(this.v1);
      const center = layer.box.getCenter(this.v2);
      decal.scale.set(size.x * 1.075 + 0.35, 1, size.z * 1.075 + 0.35);
      // Layer groups sit at their own heights in body space; put the decal on the floor under the layer.
      decal.position.set(center.x - layer.group.position.x, 0.004 - layer.group.position.y, center.z - layer.group.position.z);
      decal.renderOrder = -1;
      decal.userData.ignoreBounds = true;
      decal.userData.noShadow = true;
      layer.group.add(decal);
      layer.decal = decal;
      layer.decalOpacity = opacity[layer.part.id];
    }
    const poolMat = ctx.material(
      new THREE.MeshBasicMaterial({
        color: POOL_COLOR,
        map: studio.contact.pool,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        premultipliedAlpha: true,
        dithering: true,
        opacity: POOL_OPACITY,
      }),
    );
    this.pool = new THREE.Mesh(studio.contact.geometry, poolMat);
    this.pool.position.y = 0.001;
    this.pool.renderOrder = -3;
    this.pool.userData.noShadow = true;
    root.add(this.pool);
  }

  /** RF pulse rings: soft additive bands that expand and run along the bore from isocenter. */
  private buildFx(ctx: BuildContextHandle["ctx"], body: THREE.Object3D): void {
    const geometry = ctx.track(new THREE.RingGeometry(0.9, 1, this.quality === "high" ? 96 : 48, 2));
    const pos = geometry.getAttribute("position");
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const r = Math.hypot(pos.getX(i), pos.getY(i));
      const k = 1 - Math.min(1, Math.abs(r - 0.95) / 0.05);
      colors.fill(k, i * 3, i * 3 + 3);
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    for (let i = 0; i < 4; i++) {
      const material = ctx.material(
        new THREE.MeshBasicMaterial({
          color: PALETTE.blush,
          vertexColors: true,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
      );
      const ring = new THREE.Mesh(geometry, material);
      ring.visible = false;
      ring.renderOrder = 5;
      ring.userData.noShadow = true;
      this.fx.add(ring);
      this.rings.push(ring);
      this.ringBirth.push(-10);
    }
    this.fx.position.set(0, this.isoY, 0);
    body.add(this.fx);
  }

  /**
   * Cut faces for the scan cut-away: two copies of each layer's section, hidden until a scan opens the
   * wedge; updateCut() turns them about the bore axis onto the wedge's faces. Never clipped, no shadows.
   */
  private buildCaps(ctx: BuildContextHandle["ctx"], sections: Array<["magnet" | "gradient", THREE.Object3D, THREE.BufferGeometry]>): void {
    const material = ctx.material(
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.15, side: THREE.DoubleSide, dithering: true }),
    );
    for (const [key, group, geometry] of sections) {
      const pair = [0, 1].map(() => {
        const m = new THREE.Mesh(geometry, material);
        m.visible = false;
        m.castShadow = false;
        m.receiveShadow = true;
        m.userData.noShadow = true;
        group.add(m);
        return m;
      });
      this.caps.push({ key, meshes: [pair[0], pair[1]] });
    }
  }

  /**
   * Compile every program before the first frame, solid and ghosted (the ghost switches materials to
   * transparent, which is a different program), so neither the reveal nor isolating a layer hitches.
   * With KHR_parallel_shader_compile the driver links them off the main thread while this waits.
   *
   * renderer.compile() takes the clipping-plane count from the renderer's current clip state instead of
   * the material, so clipped and unclipped meshes are compiled in separate batches, each right after a
   * one-triangle render that leaves the matching state behind (otherwise every clipped program would be
   * compiled twice, the second time synchronously at the first frame). Only the shadow-depth programs are
   * left for the first frame. Resolves early, without error, if the model is disposed meanwhile.
   */
  async warm(): Promise<void> {
    if (this.disposed) return;
    this.camera.position.set(0, 2, 14);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();

    const primer = (clipped: boolean) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
      const material = new THREE.MeshBasicMaterial(clipped ? { clippingPlanes: this.cuts.outer, clipIntersection: true } : {});
      const m = new THREE.Mesh(geometry, material);
      m.frustumCulled = false;
      const scene = new THREE.Scene();
      scene.add(m);
      const dispose = () => {
        geometry.dispose();
        material.dispose();
      };
      return { scene, dispose };
    };
    const primers = { clipped: primer(true), plain: primer(false) };
    const batches: Record<"clipped" | "plain", THREE.Mesh[]> = { clipped: [], plain: [] };
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m.userData.layer !== undefined) return; // pick proxies never draw
      const material = m.material as THREE.Material;
      batches[material.clippingPlanes && material.clippingPlanes.length > 0 ? "clipped" : "plain"].push(m);
    });

    try {
      for (const ghost of [0, 0.5]) {
        for (const layer of this.layers) this.applyLayer(layer, ghost, 0, true);
        const pending = new Set<THREE.Material>();
        for (const key of ["clipped", "plain"] as const) {
          this.renderer.render(primers[key].scene, this.camera);
          for (const m of batches[key]) for (const material of this.renderer.compile(m, this.camera, this.scene)) pending.add(material);
        }
        await this.programsReady(pending);
        if (this.disposed) return;
      }
    } finally {
      primers.clipped.dispose();
      primers.plain.dispose();
      if (!this.disposed) {
        for (const layer of this.layers) this.applyLayer(layer, layer.ghost, layer.glow, true);
        this.renderer.clear();
        this.dirty = true;
      }
    }
  }

  /** Poll until every material's current program has linked (at once without the parallel-compile extension). */
  private async programsReady(materials: Set<THREE.Material>): Promise<void> {
    while (materials.size > 0 && !this.disposed) {
      await new Promise((resolve) => setTimeout(resolve, 16));
      if (this.disposed) return;
      for (const material of materials) {
        const program = (this.renderer.properties.get(material) as ProgramSlot).currentProgram;
        if (!program?.isReady || program.isReady()) materials.delete(material);
      }
    }
  }

  /* ───────────────────────── inputs ───────────────────────── */

  setSize(cssWidth: number, cssHeight: number, devicePixelRatio: number): void {
    if (this.disposed) return;
    if (!(cssWidth >= 1 && cssHeight >= 1)) {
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
    this.camera.aspect = cssWidth / cssHeight;
  }

  /** Box the model must fit in (canvas fractions). The first call (and reduced motion) snaps. */
  setFraming(f: DomeFraming): void {
    const g = this.framingGoal;
    if (g.left === f.left && g.right === f.right && g.top === f.top && g.bottom === f.bottom) return;
    const first = this.distance === 0;
    this.framingGoal = { ...f };
    if (first || this.reduced) this.framing = { ...f };
    this.dirty = true;
  }

  setReducedMotion(reduce: boolean): void {
    if (reduce === this.reduced) return;
    this.reduced = reduce;
    this.yawVel = 0;
    this.pitchVel = 0;
    this.dirty = true;
  }

  /** Explode goal and how briskly to follow it (spring omega; larger follows scroll more directly). */
  setExplodeTarget(target: number, omega: number): void {
    const t = clamp(target, 0, 1);
    if (t === this.explodeTarget && omega === this.explodeOmega) return;
    this.explodeTarget = t;
    this.explodeOmega = omega;
    this.dirty = true;
  }

  setTableTarget(u: number): void {
    if (this.state.scanPhase !== "idle") return;
    this.tableTarget = clamp(u, 0, 1);
    this.dirty = true;
  }

  /** Isolate a layer (others ghost, the camera frames it, the model explodes), or -1 to clear. */
  select(index: number): void {
    const i = index >= 0 && index < this.layers.length ? index : -1;
    if (i === this.state.selected) return;
    this.state.selected = i;
    if (i >= 0) this.focusLayer = i;
    this.dirty = true;
  }

  /** Highlight from the DOM (a pin or chip under the pointer or focus), or -1. */
  setHoverOverride(index: number): void {
    if (index === this.hoverOverride) return;
    this.hoverOverride = index;
    this.dirty = true;
  }

  /** Pointer in normalized device coordinates for hover picking, or null when it leaves. */
  setPointer(ndc: { x: number; y: number } | null): void {
    if (!ndc) {
      if (this.pointer) {
        this.pointer = null;
        this.pointerDirty = true;
        this.dirty = true;
      }
      return;
    }
    if (!this.pointer) this.pointer = new THREE.Vector2();
    this.pointer.set(ndc.x, ndc.y);
    this.pointerDirty = true;
  }

  /** The layer under a point (NDC), skipping ghosted layers, or -1. */
  pick(ndc: { x: number; y: number }): number {
    if (this.disposed || !this.sized) return -1;
    this.turntable.updateMatrixWorld(true);
    this.raycaster.setFromCamera(this.ndc.set(ndc.x, ndc.y), this.camera);
    this.raycaster.far = Infinity;
    const targets = this.targets;
    targets.length = 0;
    for (const layer of this.layers) if (layer.ghost < 0.5) for (const p of layer.proxies) targets.push(p);
    const hits = this.raycaster.intersectObjects(targets, false, this.hits);
    const layer = hits.length > 0 ? (hits[0].object.userData.layer as number) : -1;
    hits.length = 0;
    return layer;
  }

  setDragging(dragging: boolean): void {
    this.dragging = dragging;
    if (dragging) {
      this.yawVel = 0;
      this.pitchVel = 0;
    }
    this.dirty = true;
  }

  /** Direct rotation from a drag (radians). */
  rotateBy(dYaw: number, dPitch: number): void {
    this.userYaw += dYaw;
    this.userYawGoal = this.userYaw;
    this.userPitch = this.clampPitch(this.userPitch + dPitch);
    this.userPitchGoal = this.userPitch;
    this.dirty = true;
  }

  /** Release a drag with a velocity (radians per second): inertia, unless motion is reduced. */
  fling(yawVel: number, pitchVel: number): void {
    this.dragging = false;
    if (this.reduced) return;
    this.yawVel = clamp(yawVel, -9, 9);
    this.pitchVel = clamp(pitchVel, -3, 3);
    this.dirty = true;
  }

  /** Keyboard turn: an eased step (instant under reduced motion). */
  nudge(dYaw: number, dPitch: number): void {
    this.yawVel = 0;
    this.pitchVel = 0;
    this.userYawGoal += dYaw;
    this.userPitchGoal = this.clampPitch(this.userPitchGoal + dPitch);
    if (this.reduced) {
      this.userYaw = this.userYawGoal;
      this.userPitch = this.userPitchGoal;
    }
    this.dirty = true;
  }

  resetView(): void {
    this.yawVel = 0;
    this.pitchVel = 0;
    // Unwind whole turns first, so the reset takes the short way round.
    const turns = Math.round(this.userYaw / (Math.PI * 2));
    this.userYaw -= turns * Math.PI * 2;
    this.userYawGoal = 0;
    this.userPitchGoal = 0;
    if (this.reduced) {
      this.userYaw = 0;
      this.userPitch = 0;
    }
    this.dirty = true;
  }

  startScan(): boolean {
    if (this.state.scanPhase !== "idle") return false;
    this.state.scanPhase = "advancing";
    this.select(-1);
    this.dirty = true;
    return true;
  }

  private clampPitch(p: number): number {
    const base = this.baseElevation();
    return clamp(p, ELEVATION_MIN - base, ELEVATION_MAX - base);
  }

  private pose() {
    return this.camera.aspect < PORTRAIT_ASPECT ? POSE.portrait : POSE.landscape;
  }

  private baseElevation(): number {
    const p = this.pose();
    return THREE.MathUtils.degToRad(p.el0 + (p.el1 - p.el0) * smoothstep(0, 1, this.state.explode));
  }

  /* ───────────────────────── per frame ───────────────────────── */

  /** Advance the simulation to `timeMs`. Returns true while anything still moves. */
  update(timeMs: number): boolean {
    if (this.disposed || !this.sized || !this.root) return false;
    const dt = this.lastMs < 0 ? 0 : clamp((timeMs - this.lastMs) / 1000, 0, 0.1);
    this.lastMs = timeMs;
    this.time += dt;
    const s = this.state;
    const reduce = this.reduced;
    let moving = false;

    /* scan state machine */
    if (s.scanPhase === "advancing" && s.explode < 0.004 && s.table > 0.985 && this.cutNow > 0.97) {
      s.scanPhase = "scanning";
      this.scanStart = this.time;
      this.lastTr = -1;
    } else if (s.scanPhase === "scanning") {
      s.scanProgress = clamp((this.time - this.scanStart) / (reduce ? SCAN_SECONDS_REDUCED : SCAN_SECONDS), 0, 1);
      if (s.scanProgress >= 1) s.scanPhase = "returning";
    } else if (s.scanPhase === "returning" && s.table < 0.015 && this.cutNow < 0.03) {
      s.scanPhase = "idle";
      s.scanProgress = 0;
      this.tableTarget = 0;
    }
    const scanning = s.scanPhase !== "idle";
    if (scanning) moving = true;

    /* explode: a critically damped spring toward the goal (scroll, toggle, focus, scan) */
    let goal = this.explodeTarget;
    let omega = this.explodeOmega;
    if (s.selected >= 0) {
      goal = 1;
      omega = 5.5;
    }
    if (scanning) {
      goal = 0;
      omega = 5.5;
    }
    if (reduce) {
      s.explode = goal;
      this.explodeVel = 0;
    } else {
      [s.explode, this.explodeVel] = spring(s.explode, this.explodeVel, goal, omega, dt);
      if (Math.abs(s.explode - goal) < 2e-4 && Math.abs(this.explodeVel) < 2e-3) {
        s.explode = goal;
        this.explodeVel = 0;
      } else moving = true;
    }

    /* table: spring toward the slider (or the scan) */
    const tableGoal = s.scanPhase === "advancing" || s.scanPhase === "scanning" ? 1 : s.scanPhase === "returning" ? 0 : this.tableTarget;
    if (reduce) {
      s.table = tableGoal;
      this.tableVel = 0;
    } else {
      [s.table, this.tableVel] = spring(s.table, this.tableVel, tableGoal, scanning ? 3.6 : 11, dt);
      if (Math.abs(s.table - tableGoal) < 2e-4 && Math.abs(this.tableVel) < 2e-3) {
        s.table = tableGoal;
        this.tableVel = 0;
      } else moving = true;
    }
    this.poseTable(s.table);

    /* cut-away wedge */
    const cutGoal = s.scanPhase === "advancing" || s.scanPhase === "scanning" ? 1 : 0;
    if (reduce) this.cutNow = cutGoal;
    else {
      this.cutNow = damp(this.cutNow, cutGoal, 3.4, dt);
      if (Math.abs(this.cutNow - cutGoal) < 0.002) this.cutNow = cutGoal;
      else moving = true;
    }

    /* layer offsets along the bore axis */
    for (const layer of this.layers) {
      const [a, b] = layer.window;
      layer.offset = layer.part.explode * smootherstep(a, b, s.explode);
      layer.group.position.z = layer.offset;
    }

    /* hover picking (once per frame, only when the pointer moved) */
    if (this.pointerDirty && !this.dragging) {
      this.pointerDirty = false;
      s.hovered = this.pointer && !scanning ? this.pickPointer(this.pointer) : -1;
    }
    const hovered = this.hoverOverride >= 0 ? this.hoverOverride : s.hovered;

    /* focus: pivot, ghosts, glow (a scan frames the gantry the same way, without ghosting anything) */
    if (scanning) this.focusLayer = 0;
    const focusGoal = s.selected >= 0 || scanning ? 1 : 0;
    if (reduce) this.focusMix = focusGoal;
    else {
      this.focusMix = damp(this.focusMix, focusGoal, 5, dt);
      if (Math.abs(this.focusMix - focusGoal) < 1e-3) this.focusMix = focusGoal;
      else moving = true;
    }
    for (const layer of this.layers) {
      const ghostGoal = s.selected >= 0 && layer.index !== s.selected ? 1 : 0;
      const glowGoal = layer.index === s.selected ? SELECT_GLOW : layer.index === hovered && ghostGoal === 0 ? HOVER_GLOW : 0;
      if (reduce) {
        layer.ghost = ghostGoal;
        layer.glow = glowGoal;
      } else {
        layer.ghost = damp(layer.ghost, ghostGoal, 7, dt);
        layer.glow = damp(layer.glow, glowGoal, 12, dt);
        if (Math.abs(layer.ghost - ghostGoal) < 0.002) layer.ghost = ghostGoal;
        else moving = true;
        if (Math.abs(layer.glow - glowGoal) < 0.001) layer.glow = glowGoal;
        else moving = true;
      }
    }

    /* scan effects (sets material fx) */
    this.updateScanFx(reduce);

    for (const layer of this.layers) {
      this.applyLayer(layer, layer.ghost, layer.glow, false);
      if (layer.decal) layer.decal.material.opacity = this.decalAlpha(layer) * (1 - layer.ghost);
    }

    /* view: yaw and pitch (drag, inertia, keyboard) */
    if (!this.dragging && !reduce && (Math.abs(this.yawVel) > 0.02 || Math.abs(this.pitchVel) > 0.02)) {
      this.userYaw += this.yawVel * dt;
      this.userPitch = this.clampPitch(this.userPitch + this.pitchVel * dt);
      this.userYawGoal = this.userYaw;
      this.userPitchGoal = this.userPitch;
      const decay = Math.exp(-3.2 * dt);
      this.yawVel *= decay;
      this.pitchVel *= decay;
      moving = true;
    } else if (!this.dragging) {
      this.yawVel = 0;
      this.pitchVel = 0;
      if (reduce) {
        this.userYaw = this.userYawGoal;
        this.userPitch = this.userPitchGoal;
      } else {
        this.userYaw = damp(this.userYaw, this.userYawGoal, 7, dt);
        this.userPitch = damp(this.userPitch, this.userPitchGoal, 7, dt);
        if (Math.abs(this.userYaw - this.userYawGoal) < 1e-4) this.userYaw = this.userYawGoal;
        else moving = true;
        if (Math.abs(this.userPitch - this.userPitchGoal) < 1e-4) this.userPitch = this.userPitchGoal;
        else moving = true;
      }
    }
    this.userPitch = this.clampPitch(this.userPitch);

    const ease = smoothstep(0, 1, s.explode);
    const pose = this.pose();
    const yaw = THREE.MathUtils.degToRad(pose.yaw0 + (pose.yaw1 - pose.yaw0) * ease) + this.userYaw;
    const elevation = clamp(this.baseElevation() + this.userPitch, ELEVATION_MIN, ELEVATION_MAX);

    /* pivot: the train's center, or the focused layer's */
    const train = this.trainBounds();
    const fl = this.layers[this.focusLayer];
    const layerZ = fl ? (fl.box.min.z + fl.box.max.z) / 2 + fl.offset : train.cz;
    const layerY = fl ? (fl.box.min.y + fl.box.max.y) / 2 : train.cy;
    const pivotGoal = train.cz + (layerZ - train.cz) * this.focusMix;
    this.pivotZ = pivotGoal;
    this.root.position.z = -(pivotGoal + this.bodyZ);
    this.turntable.rotation.y = yaw;
    if (this.pool) {
      this.pool.position.z = train.cz + this.bodyZ;
      this.pool.scale.set(train.halfX * 2.6 + 2.2, 1, train.halfZ * 2.6 + 2.2);
    }

    /* framing and camera distance */
    const f = this.framing;
    const g = this.framingGoal;
    if (reduce) Object.assign(f, g);
    else {
      let changed = false;
      for (const k of EDGES) {
        const next = damp(f[k], g[k], 8, dt);
        if (Math.abs(next - g[k]) < 1e-4) f[k] = g[k];
        else {
          f[k] = next;
          changed = true;
        }
      }
      if (changed) moving = true;
    }
    const portrait = this.camera.aspect < PORTRAIT_ASPECT;
    const dAll = this.fit(ALL_LAYERS, pivotGoal, train.cy, elevation, yaw);
    let dFocus = dAll;
    if (scanning) {
      // A close-up on the gantry; a portrait canvas is too narrow for that and keeps the couch in frame.
      dFocus = portrait ? dAll : this.fit(1 << 0, pivotGoal, layerY, elevation, yaw) * SCAN_ROOM;
    } else if (fl) {
      dFocus = this.fit(1 << fl.index, pivotGoal, layerY, elevation, yaw) * (portrait ? FOCUS_ROOM.portrait : FOCUS_ROOM.landscape);
    }
    const distGoal = dAll + (dFocus - dAll) * this.focusMix;
    const targetYGoal = FLOOR_Y + train.cy + (layerY - train.cy) * this.focusMix;
    if (this.distance === 0 || reduce) {
      this.distance = distGoal;
      this.targetY = targetYGoal;
    } else {
      this.distance = damp(this.distance, distGoal, this.dragging ? 2.5 : 5, dt);
      this.targetY = damp(this.targetY, targetYGoal, 6, dt);
      if (Math.abs(this.distance - distGoal) > 1e-3 || Math.abs(this.targetY - targetYGoal) > 1e-4) moving = true;
    }
    const w = this.cssWidth;
    const h = this.cssHeight;
    const cx = (f.left + f.right) / 2;
    const cy = (f.top + f.bottom) / 2;
    this.camera.setViewOffset(w, h, (0.5 - cx) * w, (0.5 - cy) * h, w, h);
    this.camera.position.set(0, this.targetY + Math.sin(elevation) * this.distance, Math.cos(elevation) * this.distance);
    this.camera.lookAt(0, this.targetY, 0);
    this.camera.updateMatrixWorld();

    /* shadows follow the turntable radius */
    const radius = train.radius;
    if (Math.abs(radius - this.shadowRadius) > 0.03 && this.studio) {
      this.shadowRadius = radius;
      this.studio.fitShadow(radius + 0.1, FLOOR_Y, FLOOR_Y + 2.25);
    }

    this.turntable.updateMatrixWorld(true);
    this.updateCut();

    // Draw the frame that settles too, not only the ones that move.
    if (moving || this.wasMoving) this.dirty = true;
    this.wasMoving = moving;
    return moving;
  }

  /** Forget the last timestamp, so the first frame after an idle spell advances by zero. */
  resetClock(): void {
    this.lastMs = -1;
  }

  /** Draw if anything changed since the last frame. */
  render(): void {
    if (this.disposed || !this.sized || !this.dirty) return;
    this.dirty = false;
    this.renderer.render(this.scene, this.camera);
  }

  /* ───────────────────────── pose helpers ───────────────────────── */

  private poseTable(u: number): void {
    const raise = smoothstep(0, 0.3, u);
    if (this.lift) this.lift.position.y = this.liftY + TABLE_RAISE * raise;
    if (this.pedestal) this.pedestal.scale.y = 1 + (TABLE_RAISE * raise) / this.liftY;
    if (this.cradle) this.cradle.position.z = -TABLE_ADVANCE * u;
  }

  /** Body-space extent of the whole model at the current offsets (a reused object). */
  private trainBounds(): { cz: number; cy: number; halfX: number; halfZ: number; radius: number } {
    let minZ = Infinity;
    let maxZ = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let halfX = 0;
    for (const l of this.layers) {
      minZ = Math.min(minZ, l.box.min.z + l.offset);
      maxZ = Math.max(maxZ, l.box.max.z + l.offset);
      minY = Math.min(minY, l.box.min.y);
      maxY = Math.max(maxY, l.box.max.y);
      halfX = Math.max(halfX, Math.abs(l.box.min.x), Math.abs(l.box.max.x));
    }
    const cz = (minZ + maxZ) / 2;
    const pivot = this.pivotZ ?? cz;
    const far = Math.max(Math.abs(maxZ - pivot), Math.abs(minZ - pivot));
    const t = this.train;
    t.cz = cz;
    t.cy = (minY + maxY) / 2;
    t.halfX = halfX;
    t.halfZ = (maxZ - minZ) / 2;
    t.radius = Math.hypot(far, halfX);
    return t;
  }

  /**
   * Camera distance that keeps every box corner of the layers in `mask` (bit i = layer i; ALL_LAYERS for
   * the whole model) inside the framing box, for headings around the current one. Same projection algebra
   * as the hero's fit.
   */
  private fit(mask: number, pivotZ: number, centerY: number, elevation: number, yaw: number): number {
    const f = this.framing;
    const cx = (f.left + f.right) / 2;
    const cy = (f.top + f.bottom) / 2;
    const ty = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const tx = ty * this.camera.aspect;
    const xr = 2 * (f.right - cx) * tx;
    const xl = 2 * (f.left - cx) * tx;
    const yt = 2 * (cy - f.top) * ty;
    const yb = 2 * (cy - f.bottom) * ty;
    const se = Math.sin(elevation);
    const ce = Math.cos(elevation);
    let d = 0;
    for (const l of this.layers) {
      if ((mask & (1 << l.index)) === 0) continue;
      const b = l.box;
      for (let c = 0; c < 8; c++) {
        const px = c & 1 ? b.max.x : b.min.x;
        const py = (c & 2 ? b.max.y : b.min.y) - centerY;
        const pz = (c & 4 ? b.max.z : b.min.z) + l.offset - pivotZ;
        for (const offset of FIT_WINDOW) {
          const a = yaw + offset;
          const ca = Math.cos(a);
          const sa = Math.sin(a);
          const x = px * ca + pz * sa;
          const z = -px * sa + pz * ca;
          const toward = py * se + z * ce;
          const up = py * ce - z * se;
          d = Math.max(d, toward + x / xr, toward + x / xl, toward + up / yt, toward + up / yb, toward + 1);
        }
      }
    }
    return clamp(d * 1.02, 2, 120);
  }

  private pickPointer(p: THREE.Vector2): number {
    return this.pick(p);
  }

  /** Fade (ghost) and glow one layer's materials; only touches what changed. */
  private applyLayer(layer: Layer, ghost: number, glow: number, force: boolean): void {
    let fxSum = 0;
    for (const s of layer.mats) fxSum += s.fx;
    const a = layer.applied;
    if (!force && Math.abs(a.ghost - ghost) < 1e-4 && Math.abs(a.glow - glow) < 1e-4 && Math.abs(a.fx - fxSum) < 1e-4) return;
    a.ghost = ghost;
    a.glow = glow;
    a.fx = fxSum;
    this.dirty = true;
    // 0 solid … 1 ghost. Opaque (depth-written, sorted with the solid pass) until the fade begins, and
    // still depth-written for the first half of it, so a returning layer never looks hollow.
    const k = smoothstep(GHOST_SOLID, 1, ghost);
    const ghosted = k > 0;
    const depth = k < GHOST_DEPTH;
    const fade = 1 - (1 - GHOST_OPACITY) * k;
    for (const s of layer.mats) {
      const m = s.mat;
      if (s.ghosted !== ghosted || force) {
        s.ghosted = ghosted;
        const transparent = ghosted || s.baseTransparent;
        if (m.transparent !== transparent) {
          m.transparent = transparent;
          m.needsUpdate = true;
        }
      }
      m.depthWrite = depth ? s.baseDepthWrite : false;
      if (!s.managed) m.opacity = s.baseOpacity * fade;
      if (s.kind === "lit") {
        const std = m as THREE.MeshStandardMaterial;
        std.emissive.copy(s.baseEmissive).multiplyScalar(s.baseIntensity + s.fx);
        if (glow > 0) std.emissive.add(this.tmpColor.copy(this.hi).multiplyScalar(glow));
        std.emissiveIntensity = 1;
      } else if (s.kind === "litMap") {
        (m as THREE.MeshStandardMaterial).emissiveIntensity = s.baseIntensity + s.fx + glow * 3;
      }
    }
    for (const entry of layer.meshes) entry.mesh.castShadow = entry.cast && ghost < 0.5;
  }

  private decalAlpha(layer: Layer): number {
    if (layer.part.id === "cover" || layer.part.id === "table") return layer.decalOpacity;
    // Internal layers only stand on the floor once the cover has moved off them.
    return layer.decalOpacity * smoothstep(0.35, 0.8, this.state.explode);
  }

  /* ───────────────────────── scan ───────────────────────── */

  private updateScanFx(reduce: boolean): void {
    const s = this.state;
    const axes = this.axes;
    if (!axes) return;
    let rf = 0;
    let gx = 0;
    let gy = 0;
    let gz = 0;
    const active = s.scanPhase === "scanning";
    const t = this.time - this.scanStart;
    if (active && reduce) {
      rf = 0.9;
      gx = 0.55;
      gy = 0.55;
      gz = 0.55;
    } else if (active) {
      const tr = Math.floor(t / TR);
      const phi = (t - tr * TR) / TR;
      const sec = phi * TR;
      // Excitation at the start of each TR, a refocusing pulse at 0.35 TR (spin echo).
      rf = Math.exp(-sec / 0.07) + (phi >= 0.35 ? 0.6 * Math.exp(-(sec - 0.35 * TR) / 0.05) : 0);
      gz = trap(phi, 0, 0.13) + 0.55 * trap(phi, 0.33, 0.4);
      gy = trap(phi, 0.16, 0.28);
      gx = trap(phi, 0.44, 0.74);
      if (tr !== this.lastTr) {
        this.lastTr = tr;
        // Two rings per excitation, one running toward each end of the bore.
        const slot = (tr % 2) * 2;
        this.ringBirth[slot] = this.time;
        this.ringBirth[slot + 1] = this.time;
      }
    }
    axes.rf.fx = 0.18 * (active ? 1 : 0) + 2.1 * rf;
    axes.gx.fx = (active ? 0.06 : 0) + 1.5 * gx;
    axes.gy.fx = (active ? 0.06 : 0) + 1.5 * gy;
    axes.gz.fx = (active ? 0.06 : 0) + 1.5 * gz;
    if (this.linerState) this.linerState.fx = 0.55 * rf + (active ? 0.08 : 0);
    if (this.neon) this.neon.color.lerpColors(this.neonRest, this.neonBright, clamp(rf, 0, 1));
    if (this.halo) this.halo.opacity = this.haloRest * (1 + 0.7 * clamp(rf, 0, 1)) * (1 - (1 - GHOST_OPACITY) * smoothstep(GHOST_SOLID, 1, this.layers[0].ghost));
    const bar = s.scanPhase === "scanning" ? s.scanProgress : s.scanPhase === "returning" ? 1 : s.scanPhase === "advancing" ? 0 : 0.62;
    for (const b of this.bars) b.scale.x = Math.max(0.001, bar);

    for (let i = 0; i < this.rings.length; i++) {
      const ring = this.rings[i];
      const age = this.time - this.ringBirth[i];
      if (!active) {
        ring.visible = false;
        continue;
      }
      if (reduce) {
        ring.visible = i === 0;
        ring.scale.setScalar(0.3);
        ring.position.z = 0;
        ring.material.opacity = 0.7;
        continue;
      }
      const life = 0.62;
      ring.visible = age >= 0 && age < life;
      if (!ring.visible) continue;
      const u = age / life;
      const dir = i % 2 === 0 ? 1 : -1;
      ring.scale.setScalar(0.16 + 0.19 * (1 - Math.pow(1 - u, 3)));
      ring.position.z = dir * 0.46 * u;
      ring.material.opacity = 0.95 * Math.pow(1 - u, 1.6);
    }
  }

  /** Point the cut-away wedges at the camera: the upper slice of the bore that faces the viewer. */
  private updateCut(): void {
    const open = smoothstep(0, 1, this.cutNow);
    const cover = this.layers[0];
    const active = open * CUT_HALF.gradient >= 0.002 && !!cover;
    for (const cap of this.caps) {
      cap.meshes[0].visible = active;
      cap.meshes[1].visible = active;
    }
    if (!active) {
      for (const key of CUT_KEYS) {
        for (const p of this.cuts[key]) {
          p.normal.set(0, 1, 0);
          p.constant = 1e4;
        }
      }
      return;
    }
    // Every layer shares the bore axis while a scan runs (the model is assembled), so one frame serves all.
    const origin = cover.group.getWorldPosition(this.v1);
    const axis = this.v2.set(0, 0, 1).transformDirection(cover.group.matrixWorld);
    const toCam = this.v3.copy(this.camera.position).sub(origin);
    toCam.addScaledVector(axis, -toCam.dot(axis)).normalize();
    const u = toCam.addScaledVector(this.up, 0.85).normalize();
    const side = this.v4.crossVectors(axis, u);
    const d = this.v5;
    for (const key of CUT_KEYS) {
      const [p1, p2] = this.cuts[key];
      const half = CUT_HALF[key] * open;
      d.copy(u).multiplyScalar(Math.cos(half)).addScaledVector(side, Math.sin(half));
      p1.normal.crossVectors(axis, d).normalize();
      d.copy(u).multiplyScalar(Math.cos(half)).addScaledVector(side, -Math.sin(half));
      p2.normal.crossVectors(axis, d).normalize().negate();
      p1.constant = -p1.normal.dot(origin);
      p2.constant = -p2.normal.dot(origin);
    }
    // Caps: the wedge's faces sit at ±half around u. In a layer's own frame the bore axis is +Z, so a
    // cap (built in the XZ half-plane) only turns about Z; every layer shares the turntable's rotation.
    const local = d.copy(u).applyQuaternion(cover.group.getWorldQuaternion(this.q1).invert());
    const heading = Math.atan2(local.y, local.x);
    for (const cap of this.caps) {
      const half = CUT_HALF[cap.key] * open;
      cap.meshes[0].rotation.z = heading + half;
      cap.meshes[1].rotation.z = heading - half;
    }
  }

  /* ───────────────────────── pins ───────────────────────── */

  /**
   * Screen position (CSS px from the canvas's top left) of every layer's pin, and whether it shows: not
   * behind the camera, inside the canvas, and not hidden by another (unghosted) layer. Pins hide while a
   * scan runs.
   */
  projectPins(out: PinProjection[]): void {
    if (!this.root || !this.sized) return;
    const s = this.state;
    const cam = this.camera.position;
    // One occluder list per frame: every solid layer's proxies; a pin ignores hits on its own layer.
    const occluders = this.targets;
    occluders.length = 0;
    for (const layer of this.layers) {
      layer.group.updateWorldMatrix(true, false);
      if (layer.occludes && layer.ghost < 0.5) for (const p of layer.proxies) occluders.push(p);
    }
    const depth = this.pinDepth;
    for (let i = 0; i < this.layers.length; i++) {
      const layer = this.layers[i];
      const p = this.anchorWorld(layer, this.v1);
      const ndc = this.v2.copy(p).project(this.camera);
      const x = (ndc.x * 0.5 + 0.5) * this.cssWidth;
      const y = (-ndc.y * 0.5 + 0.5) * this.cssHeight;
      let visible = s.scanPhase === "idle" && ndc.z > -1 && ndc.z < 1;
      visible &&= x > 14 && x < this.cssWidth - 14 && y > 14 && y < this.cssHeight - 14;
      if (visible) {
        const dir = this.v3.copy(p).sub(cam);
        const dist = dir.length();
        this.raycaster.set(cam, dir.normalize());
        this.raycaster.far = dist - 0.03;
        const hits = this.raycaster.intersectObjects(occluders, false, this.hits);
        for (const hit of hits) {
          if (hit.object.userData.layer !== i) {
            visible = false;
            break;
          }
        }
        hits.length = 0;
      }
      depth[i] = ndc.z;
      const o = out[i] ?? (out[i] = { x: 0, y: 0, visible: false, dim: false });
      o.x = x;
      o.y = y;
      o.visible = visible;
      o.dim = s.selected >= 0 && s.selected !== i;
    }
    // Overlapping pins (end-on views): keep the isolated layer's, then an undimmed one, then the nearer.
    for (let i = 0; i < this.layers.length; i++) {
      for (let j = i + 1; j < this.layers.length; j++) {
        const a = out[i];
        const b = out[j];
        if (!a.visible || !b.visible || Math.hypot(a.x - b.x, a.y - b.y) >= PIN_GAP) continue;
        const ra = i === s.selected ? 0 : a.dim ? 2 : 1;
        const rb = j === s.selected ? 0 : b.dim ? 2 : 1;
        if (ra < rb || (ra === rb && depth[i] <= depth[j])) b.visible = false;
        else a.visible = false;
      }
    }
  }

  private anchorWorld(layer: Layer, target: THREE.Vector3): THREE.Vector3 {
    const a = layer.part.anchor;
    if (a.kind === "point") {
      const frame = this.cradle ?? layer.group;
      return frame.localToWorld(target.set(a.at[0], a.at[1], a.at[2]));
    }
    // Camera-facing, raised: the upper shoulder of the layer that faces the viewer.
    const local = layer.group.worldToLocal(this.v3.copy(this.camera.position));
    const len = Math.hypot(local.x, local.y) || 1;
    let nx = local.x / len;
    let ny = local.y / len + 0.75;
    const n = Math.hypot(nx, ny) || 1;
    nx /= n;
    ny /= n;
    const phi = Math.atan2(ny, nx);
    if (a.kind === "outline") {
      const r = outlineRadius(phi) - 0.05;
      return layer.group.localToWorld(target.set(Math.cos(phi) * r, Math.sin(phi) * r + FACE.cy, a.z));
    }
    return layer.group.localToWorld(target.set(nx * a.radius, ny * a.radius, a.z));
  }

  /* ───────────────────────── teardown ───────────────────────── */

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.turntable.removeFromParent();
    // Tracked geometries and textures, every material (the hero set, the table copies, the internals,
    // decals, proxies and rings). Never the studio's shared textures or decal assets.
    this.handle?.dispose();
    this.handle = null;
    this.studio?.dispose();
    this.studio = null;
    this.scene.environment = null;
    this.scene.clear();
    this.layers = [];
    this.caps = [];
    this.renderer.dispose();
    // renderer.dispose() leaves the shadow map's depth and blur programs, their buffers and render targets
    // in the context. Each model gets a fresh canvas (dome-scene.tsx), so release the whole context.
    try {
      if (!this.renderer.getContext().isContextLost()) this.renderer.forceContextLoss();
    } catch {
      // Context already gone.
    }
  }
}

/** Raycast stand-in for the cover: the front shroud's superellipse swept along the gantry, with the bore. */
function coverProxy(): THREE.BufferGeometry {
  const segments = 48;
  const zf = 0.86;
  const zb = -0.86;
  const bore = 0.44;
  const pos: number[] = [];
  for (let j = 0; j < segments; j++) {
    const phi = (j / segments) * Math.PI * 2;
    const r = outlineRadius(phi);
    const ox = Math.cos(phi) * r;
    const oy = Math.sin(phi) * r + FACE.cy;
    const ix = Math.cos(phi) * bore;
    const iy = Math.sin(phi) * bore;
    pos.push(ox, oy, zf, ox, oy, zb, ix, iy, zf, ix, iy, zb);
  }
  const index: number[] = [];
  for (let j = 0; j < segments; j++) {
    const a = j * 4;
    const b = ((j + 1) % segments) * 4;
    const quad = (p: number, q: number, r: number, s: number) => index.push(p, q, r, r, q, s);
    quad(a, a + 1, b, b + 1); // outer wall
    quad(a + 2, a, b + 2, b); // front face
    quad(a + 3, a + 2, b + 3, b + 2); // bore
    quad(a + 1, a + 3, b + 1, b + 3); // rear face
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}
