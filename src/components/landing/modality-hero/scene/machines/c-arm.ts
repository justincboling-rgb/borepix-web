/**
 * Procedural mobile fluoroscopy C-arm (generic 30 x 30 cm flat-detector class) for the modality hero,
 * built at real scale in meters. Spec: research/machine-anatomy.md section 2 (dimensions, joints, idle
 * motion) and section 4 (display yaw).
 *
 * Frame: Y up. The C lies in the XY plane and opens toward +X; Z is the machine's width, so the side
 * that shows the C letterform faces +Z (the builder "front"). Parts are placed in the spec's frame
 * (origin on the floor under the column axis, arc center at (0.90, 1.04, 0)) inside `model`, which is
 * shifted by -CENTER_X so the root origin sits on the floor under the machine's visual center. The scene
 * normalizes the size and applies the display yaw.
 *
 * Hierarchy (* = animated):
 *
 *   root
 *   └─ model (x = -CENTER_X)
 *      ├─ chassis (static): white body split by a dark belt groove, console tower with a 30° sloped top
 *      │    (touch panel with an abstract fluoroscopy screen), column collar, dark skirt and base nose,
 *      │    rear push handle, rear wheels, front swivel casters
 *      └─ lift *            column stroke (y), a tiny idle lift
 *         ├─ column post (satin)
 *         └─ wigwag         column top pivot (rotY, static)
 *            └─ horizontal  telescoping L-arm (x travel, static)
 *               └─ angulation   arm tip: bearing hub and orbital carriage (rotX, static)
 *                  └─ orbital * rotZ about the arc center, so the C slides through the carriage:
 *                       C arc + dark rail strip,
 *                       detector (white housing, neon edge strip *, additive halo *, dark bezel, glass
 *                       face, front grip), tube head (monoblock, tube port caps, collimator)
 *
 * Static parts are merged per material inside each rigid group, so the whole machine is about 20 meshes
 * (roughly 25k triangles on "high", 12k on "low").
 *
 * Idle (scaled by `motion`, one mechanical axis at a time, like braked real hardware): the C sweeps a
 * few degrees around its carriage, settles, and "acquires a view" (the detector edge strip and its halo
 * swell, the console image brightens); the column lifts 12 mm while the C is parked.
 *
 * Accent: the detector's thin edge strip is the only neon element; the halo around it is the optional
 * additive glow. No text, logos or brand marks anywhere, including the console screen.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { MachineBuildContext, MachineBuilder } from "../types";
import { PALETTE, extrude, mesh, roundedBox, seg, tube } from "../kit";

type Vec3 = readonly [number, number, number];
type Key = readonly [time: number, value: number];

const DEG = Math.PI / 180;

/** Visual center of the machine along X in the spec frame (handle at -0.72, detector grip at +1.36). */
const CENTER_X = 0.32;

/** World (spec-frame) pivots. */
const WIGWAG_Y = 0.955; // column top, bottom of the L-arm
const ANGULATION: Vec3 = [0.22, 1.04, 0]; // arm tip, at arc-center height
const ARC_CENTER_X = 0.9; // the orbital pivot, 0.68 in front of the angulation pivot

/** C arc cross-section (radial 0.12 x wide 0.09) and centerline radius. */
const ARC_INNER = 0.52;
const ARC_OUTER = 0.64;
const ARC_HALF_WIDTH = 0.045;

/** Console tower: sloped top rising toward the rear at 30°, from 0.835 (front) to 1.02 (rear). */
const TOWER_SLOPE = 30 * DEG;
const TOWER_X = -0.46;
const TOWER_TOP_MID = 0.9275;

/* ─────────────── idle choreography (one 30 s loop) ─────────────── */

const CYCLE = 30;
/** Orbital angle in degrees. Peak speed about 2.5°/s, well under the 9°/s motorized rate. */
const ORBITAL_KEYS: readonly Key[] = [
  [0, 0],
  [1.5, 0],
  [6.5, 7],
  [11, 7],
  [17.5, -6],
  [22, -6],
  [27, 0],
  [CYCLE, 0],
];
/** Column lift in meters; it only moves while the C is parked. */
const LIFT_KEYS: readonly Key[] = [
  [0, 0],
  [8.8, 0],
  [10.8, 0.012],
  [19.8, 0.012],
  [21.8, 0],
  [CYCLE, 0],
];
/** Exposure starts, half a second after the C settles at each end position. */
const EXPOSURES = [7, 18] as const;
const EXPOSURE_RISE = 0.2;
const EXPOSURE_HOLD = 0.5;
const EXPOSURE_DECAY = 0.3;

const HALO_REST = 0.14;
const HALO_PEAK = 0.32;
const SCREEN_REST = 0.8;

const easeInOutSine = (u: number) => 0.5 - 0.5 * Math.cos(Math.PI * u);

/** Piecewise eased interpolation through [time, value] keys; equal neighbours are holds. */
function sampleKeys(keys: readonly Key[], t: number): number {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1] = keys[i];
    if (t <= t1) {
      const [t0, v0] = keys[i - 1];
      return v0 + (v1 - v0) * easeInOutSine((t - t0) / (t1 - t0));
    }
  }
  return keys[keys.length - 1][1];
}

/** Soft exposure envelope: quick eased rise, short hold, exponential decay. */
function exposureEnvelope(tau: number): number {
  if (tau < 0) return 0;
  if (tau < EXPOSURE_RISE) return easeInOutSine(tau / EXPOSURE_RISE);
  if (tau < EXPOSURE_RISE + EXPOSURE_HOLD) return 1;
  return Math.exp(-(tau - EXPOSURE_RISE - EXPOSURE_HOLD) / EXPOSURE_DECAY);
}

/* ─────────────── geometry helpers ─────────────── */

/**
 * Closed, counter-clockwise rounded-rectangle profile in (radius, axis) space for LatheGeometry, so
 * the normals face outward. Guard points a hair before and after each corner arc keep the flat faces
 * flat instead of averaging their normals into the corners.
 */
function roundedRectProfile(
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  radius: number,
  steps: number,
): THREE.Vector2[] {
  const r = Math.min(radius, (x1 - x0) / 2, (y1 - y0) / 2);
  const eps = r * 0.04;
  const mid = (y0 + y1) / 2;
  const pts: THREE.Vector2[] = [new THREE.Vector2(x1, mid)];
  const corners: ReadonlyArray<readonly [number, number, number]> = [
    [x1 - r, y1 - r, 0],
    [x0 + r, y1 - r, Math.PI / 2],
    [x0 + r, y0 + r, Math.PI],
    [x1 - r, y0 + r, Math.PI * 1.5],
  ];
  for (const [cx, cy, a0] of corners) {
    const a1 = a0 + Math.PI / 2;
    pts.push(new THREE.Vector2(cx + r * Math.cos(a0) + eps * Math.sin(a0), cy + r * Math.sin(a0) - eps * Math.cos(a0)));
    for (let i = 0; i <= steps; i++) {
      const a = a0 + (i / steps) * (Math.PI / 2);
      pts.push(new THREE.Vector2(cx + r * Math.cos(a), cy + r * Math.sin(a)));
    }
    pts.push(new THREE.Vector2(cx + r * Math.cos(a1) - eps * Math.sin(a1), cy + r * Math.sin(a1) + eps * Math.cos(a1)));
  }
  pts.push(new THREE.Vector2(x1, mid));
  return pts;
}

/** Centered rounded-rectangle outline (XY plane) for extrusions. */
function roundedRectOutline(halfW: number, halfH: number, radius: number, steps: number): Array<[number, number]> {
  const r = Math.min(radius, halfW, halfH);
  const pts: Array<[number, number]> = [];
  const corners: ReadonlyArray<readonly [number, number, number]> = [
    [halfW - r, halfH - r, 0],
    [-halfW + r, halfH - r, Math.PI / 2],
    [-halfW + r, -halfH + r, Math.PI],
    [halfW - r, -halfH + r, Math.PI * 1.5],
  ];
  for (const [cx, cy, a0] of corners) {
    for (let i = 0; i <= steps; i++) {
      const a = a0 + (i / steps) * (Math.PI / 2);
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  }
  return pts;
}

/**
 * Merge geometries that share a material into one tracked geometry. Mixed indexed / non-indexed inputs
 * are converted to non-indexed first; only position, normal and uv are kept. Returns null if three
 * refuses the merge (the caller then falls back to one mesh per part).
 */
function mergeTracked(ctx: MachineBuildContext, list: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (list.length === 1) return list[0];
  const mixed = list.some((g) => g.index !== null) && list.some((g) => g.index === null);
  const prepared = list.map((g) => {
    const out = mixed && g.index !== null ? ctx.track(g.toNonIndexed()) : g;
    for (const name of Object.keys(out.attributes)) {
      if (name !== "position" && name !== "normal" && name !== "uv") out.deleteAttribute(name);
    }
    return out;
  });
  const merged = mergeGeometries(prepared, false) as THREE.BufferGeometry | null;
  return merged ? ctx.track(merged) : null;
}

/**
 * Collects static parts of one rigid group, transformed into that group's local space, and emits one
 * merged mesh per material. Positions are given in the frame whose point `origin` is the group origin.
 */
function createBatch(ctx: MachineBuildContext, origin: Vec3 = [0, 0, 0]) {
  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const used = new Set<THREE.BufferGeometry>();
  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const position = new THREE.Vector3();
  const unit = new THREE.Vector3(1, 1, 1);

  return {
    add(material: THREE.Material, geometry: THREE.BufferGeometry, at: Vec3 = [0, 0, 0], rotation: Vec3 = [0, 0, 0]) {
      // Transforms are baked in place; a geometry passed twice is cloned so the first copy stays put.
      const g = used.has(geometry) ? ctx.track(geometry.clone()) : geometry;
      used.add(g);
      euler.set(rotation[0], rotation[1], rotation[2]);
      quaternion.setFromEuler(euler);
      position.set(at[0] - origin[0], at[1] - origin[1], at[2] - origin[2]);
      g.applyMatrix4(matrix.compose(position, quaternion, unit));
      const list = parts.get(material);
      if (list) list.push(g);
      else parts.set(material, [g]);
    },
    /** Add one mesh per material to `parent`. */
    flush(parent: THREE.Object3D) {
      for (const [material, list] of parts) {
        const merged = mergeTracked(ctx, list);
        if (merged) parent.add(new THREE.Mesh(merged, material));
        else for (const g of list) parent.add(new THREE.Mesh(g, material));
      }
      parts.clear();
    },
  };
}

/* ─────────────── console screen ─────────────── */

function rgba(hex: number, alpha = 1): string {
  return `rgba(${(hex >> 16) & 255}, ${(hex >> 8) & 255}, ${hex & 255}, ${alpha})`;
}

/**
 * Abstract "last image hold" UI: a round grey fluoroscopy field with soft structures and seeded grain,
 * plus a column of thumbnail tiles. Neutral greys only (pink stays on the detector strip), no text.
 */
function paintConsoleScreen(g: CanvasRenderingContext2D, w: number, h: number, random: () => number) {
  g.fillStyle = rgba(PALETTE.screen);
  g.fillRect(0, 0, w, h);

  const cx = 84;
  const cy = h / 2;
  const r = 64;
  g.save();
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.clip();
  const field = g.createRadialGradient(cx - 8, cy - 10, 6, cx, cy, r);
  field.addColorStop(0, rgba(PALETTE.shell, 0.74));
  field.addColorStop(0.55, rgba(PALETTE.trim, 0.5));
  field.addColorStop(1, rgba(PALETTE.deep));
  g.fillStyle = field;
  g.fillRect(cx - r, cy - r, r * 2, r * 2);
  g.fillStyle = rgba(PALETTE.dark, 0.55);
  g.beginPath();
  g.ellipse(cx - 8, cy + 4, 11, 54, -14 * DEG, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = rgba(PALETTE.dark, 0.32);
  g.beginPath();
  g.ellipse(cx + 22, cy - 4, 7, 40, -9 * DEG, 0, Math.PI * 2);
  g.fill();
  for (let i = 0; i < 900; i++) {
    const a = random() * Math.PI * 2;
    const d = Math.sqrt(random()) * r;
    g.fillStyle =
      random() > 0.5 ? rgba(PALETTE.shell, 0.05 + random() * 0.08) : rgba(PALETTE.deep, 0.08 + random() * 0.1);
    g.fillRect(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 1.3, 1.3);
  }
  g.restore();
  g.strokeStyle = rgba(PALETTE.trim, 0.45);
  g.lineWidth = 2;
  g.beginPath();
  g.arc(cx, cy, r + 3, 0, Math.PI * 2);
  g.stroke();

  for (let i = 0; i < 3; i++) {
    const y = 18 + i * 44;
    const current = i === 0;
    g.fillStyle = rgba(PALETTE.trim, current ? 0.3 : 0.15);
    g.fillRect(168, y, 72, 36);
    g.fillStyle = rgba(PALETTE.shell, current ? 0.38 : 0.18);
    g.beginPath();
    g.arc(185, y + 18, 11, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = rgba(PALETTE.trim, 0.4);
    g.fillRect(204, y + 11, 28, 3);
    g.fillRect(204, y + 20, 18, 3);
  }
}

type ConsoleScreen = {
  material: THREE.MeshBasicMaterial;
  /** Image brightness, 0–1 (multiplies the painted texture). */
  setLevel(level: number): void;
  /** Free the backing canvas. */
  release(): void;
};

/**
 * Screen material: a CanvasTexture painted once (no per-frame redraws); exposure brightness is driven
 * through the material color. Falls back to a plain dark screen when no 2D canvas is available.
 */
function createConsoleScreen(ctx: MachineBuildContext): ConsoleScreen {
  const canvas = typeof document === "undefined" ? null : document.createElement("canvas");
  const g = canvas?.getContext("2d") ?? null;
  if (!canvas || !g) {
    return {
      material: ctx.material(new THREE.MeshBasicMaterial({ color: PALETTE.screen })),
      setLevel() {},
      release() {},
    };
  }
  canvas.width = 256;
  canvas.height = 160;
  paintConsoleScreen(g, canvas.width, canvas.height, ctx.random);
  const texture = ctx.track(new THREE.CanvasTexture(canvas));
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = ctx.material(new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }));
  material.color.setScalar(SCREEN_REST);
  return {
    material,
    setLevel(level) {
      material.color.setScalar(level);
    },
    release() {
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}

/* ─────────────── builder ─────────────── */

export const buildCArm: MachineBuilder = (ctx) => {
  const { shell, trim, dark, glass, neon, glow } = ctx.materials;
  const high = ctx.quality === "high";

  /** Rounded box; "mid" and "min" detail for small parts keeps the triangle count down. */
  const box = (w: number, h: number, d: number, r: number, detail: "full" | "mid" | "min" = "full") =>
    roundedBox(ctx, w, h, d, r, detail === "full" ? (high ? 4 : 2) : detail === "mid" ? (high ? 2 : 1) : 1);
  const cylinder = (r: number, h: number, radial = seg(ctx, 40, 20)) =>
    ctx.track(new THREE.CylinderGeometry(r, r, h, radial, 1));
  const ALONG_Z: Vec3 = [Math.PI / 2, 0, 0]; // cylinder axis Y → Z
  const ALONG_X: Vec3 = [0, 0, Math.PI / 2]; // cylinder axis Y → X

  const root = new THREE.Group();
  root.name = "c-arm";
  const model = new THREE.Group();
  model.position.x = -CENTER_X;
  root.add(model);

  /* ── chassis: mobile base, console tower, handle, wheels (static) ── */
  const chassis = new THREE.Group();
  model.add(chassis);
  const base = createBatch(ctx);

  // Body: lower and upper white shells split by a recessed dark belt line, on a dark skirt.
  base.add(shell, box(0.77, 0.35, 0.8, 0.035), [-0.235, 0.425, 0]);
  base.add(shell, box(0.77, 0.19, 0.8, 0.035), [-0.235, 0.705, 0]);
  base.add(dark, box(0.75, 0.03, 0.78, 0.01, "min"), [-0.235, 0.605, 0]);
  base.add(dark, box(0.75, 0.12, 0.78, 0.03), [-0.235, 0.2, 0]);
  // Base nose reaching forward under the C, carrying the front casters.
  base.add(dark, box(0.34, 0.09, 0.64, 0.03), [0.24, 0.19, 0]);

  // Console tower: a rounded box sheared so its top slopes 30° (rear high). The sheared bottom is
  // buried inside the body.
  const tower = box(0.32, 0.3075, 0.72, 0.035);
  tower.applyMatrix4(new THREE.Matrix4().set(1, 0, 0, 0, -Math.tan(TOWER_SLOPE), 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1));
  base.add(shell, tower, [TOWER_X, 0.77375, 0]);

  // Touch panel on the sloped top, facing forward and up; the screen is its own mesh.
  const slopeNormal = new THREE.Vector3(Math.sin(TOWER_SLOPE), Math.cos(TOWER_SLOPE), 0);
  const panelAt = new THREE.Vector3(TOWER_X, TOWER_TOP_MID, 0);
  const bezelAt = panelAt.clone().addScaledVector(slopeNormal, 0.008);
  base.add(dark, box(0.2, 0.016, 0.3, 0.008, "mid"), [bezelAt.x, bezelAt.y, bezelAt.z], [0, 0, -TOWER_SLOPE]);

  // Column collar (static gasket the post telescopes out of).
  base.add(dark, box(0.24, 0.03, 0.28, 0.01, "mid"), [0, 0.81, 0]);

  // Rear push handle: a U bar on two mounts.
  base.add(
    trim,
    tube(
      ctx,
      [
        [-0.61, 0.915, -0.32],
        [-0.67, 0.93, -0.318],
        [-0.705, 0.945, -0.29],
        [-0.722, 0.95, -0.18],
        [-0.725, 0.95, 0],
        [-0.722, 0.95, 0.18],
        [-0.705, 0.945, 0.29],
        [-0.67, 0.93, 0.318],
        [-0.61, 0.915, 0.32],
      ],
      0.016,
      seg(ctx, 48, 20),
      seg(ctx, 10, 6),
    ),
  );
  for (const z of [-0.32, 0.32]) base.add(trim, box(0.05, 0.06, 0.04, 0.012, "min"), [-0.625, 0.915, z]);

  // Rear wheels (Ø0.20) and front swivel casters (Ø0.125), parked straight. Tires use `dark`, not
  // `rubber`, so they still read against the black page.
  for (const z of [-0.365, 0.365]) {
    base.add(dark, cylinder(0.1, 0.05), [-0.48, 0.1, z], ALONG_Z);
    base.add(trim, cylinder(0.055, 0.056, seg(ctx, 32, 16)), [-0.48, 0.1, z], ALONG_Z);
  }
  for (const z of [-0.25, 0.25]) {
    base.add(dark, cylinder(0.0625, 0.034, seg(ctx, 32, 16)), [0.35, 0.0625, z], ALONG_Z);
    base.add(trim, cylinder(0.026, 0.04, seg(ctx, 20, 10)), [0.35, 0.0625, z], ALONG_Z);
    for (const side of [-0.022, 0.022]) base.add(trim, box(0.05, 0.08, 0.008, 0.003, "min"), [0.345, 0.085, z + side]);
    base.add(trim, box(0.065, 0.012, 0.056, 0.004, "min"), [0.34, 0.131, z]);
    base.add(trim, cylinder(0.014, 0.024, seg(ctx, 16, 8)), [0.33, 0.149, z]);
  }
  base.flush(chassis);

  // Console screen: plane x → panel -Z (operator's right), plane y → up the slope, normal → panel +Y.
  const screen = createConsoleScreen(ctx);
  const screenGeometry = ctx.track(new THREE.PlaneGeometry(0.264, 0.165));
  screenGeometry.applyMatrix4(
    new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0)),
  );
  const consolePanel = new THREE.Group();
  consolePanel.position.copy(panelAt);
  consolePanel.rotation.z = -TOWER_SLOPE;
  consolePanel.add(mesh(screenGeometry, screen.material, [0, 0.0165, 0]));
  chassis.add(consolePanel);

  /* ── lift: column post and everything above it ── */
  const lift = new THREE.Group();
  model.add(lift);
  const liftParts = createBatch(ctx);
  liftParts.add(trim, box(0.2, 0.4, 0.24, 0.025), [0, 0.755, 0]);
  liftParts.flush(lift);

  const wigwag = new THREE.Group();
  wigwag.position.set(0, WIGWAG_Y, 0);
  lift.add(wigwag);
  const horizontal = new THREE.Group();
  wigwag.add(horizontal);

  // Telescoping L-arm: a housing on the column top and a slimmer extension sliding out of it.
  const arm = createBatch(ctx, [0, WIGWAG_Y, 0]);
  arm.add(shell, box(0.25, 0.17, 0.2, 0.035), [-0.005, 1.04, 0]);
  arm.add(shell, box(0.105, 0.14, 0.17, 0.03), [0.1525, 1.04, 0]);
  arm.flush(horizontal);

  /* ── angulation: bearing hub and orbital carriage at the arm tip ── */
  const angulation = new THREE.Group();
  angulation.position.set(ANGULATION[0], ANGULATION[1] - WIGWAG_Y, ANGULATION[2]);
  horizontal.add(angulation);
  const carriage = createBatch(ctx, ANGULATION);
  carriage.add(dark, cylinder(0.076, 0.01, seg(ctx, 32, 16)), [0.203, 1.04, 0], ALONG_X);
  carriage.add(trim, cylinder(0.07, 0.04, seg(ctx, 32, 16)), [0.225, 1.04, 0], ALONG_X);
  // Clamp block hugging the outer back of the C (cheeks 3 cm wider than the arc on each side).
  carriage.add(trim, box(0.09, 0.26, 0.15, 0.03), [ARC_CENTER_X - 0.63, 1.04, 0]);
  carriage.flush(angulation);

  /* ── orbital: the C, detector and tube head, in arc-local coordinates ── */
  const orbital = new THREE.Group();
  orbital.position.set(ARC_CENTER_X - ANGULATION[0], 0, 0);
  angulation.add(orbital);
  const c = createBatch(ctx);

  // C arc: a lathe of the rounded-rect section around Z, on the -X side from top to bottom. It runs
  // 9° past each end so its open ends stay buried in the detector and tube housings.
  const arcExt = 9 * DEG;
  const arc = ctx.track(
    new THREE.LatheGeometry(
      roundedRectProfile(ARC_INNER, ARC_OUTER, -ARC_HALF_WIDTH, ARC_HALF_WIDTH, 0.024, seg(ctx, 4, 2)),
      seg(ctx, 72, 36),
      Math.PI - arcExt,
      Math.PI + 2 * arcExt,
    ),
  );
  c.add(shell, arc, [0, 0, 0], [Math.PI / 2, 0, 0]);
  // Dark orbital rail along the outer rim.
  const railExt = 7 * DEG;
  const rail = ctx.track(
    new THREE.LatheGeometry(
      roundedRectProfile(0.634, 0.647, -0.018, 0.018, 0.005, 1),
      seg(ctx, 72, 36),
      Math.PI - railExt,
      Math.PI + 2 * railExt,
    ),
  );
  c.add(dark, rail, [0, 0, 0], [Math.PI / 2, 0, 0]);

  // Flat-panel detector at the top end: face at local y 0.405, beam axis at x 0.20 (SID 1.00 m).
  c.add(shell, box(0.42, 0.23, 0.42, 0.045), [0.2, 0.555, 0]);
  c.add(dark, box(0.39, 0.031, 0.39, 0.0155), [0.2, 0.4255, 0]);
  c.add(glass, ctx.track(new THREE.BoxGeometry(0.32, 0.006, 0.32)), [0.2, 0.408, 0]);
  c.add(
    trim,
    tube(
      ctx,
      [
        [0.4, 0.565, -0.125],
        [0.438, 0.56, -0.12],
        [0.456, 0.558, -0.07],
        [0.46, 0.558, 0],
        [0.456, 0.558, 0.07],
        [0.438, 0.56, 0.12],
        [0.4, 0.565, 0.125],
      ],
      0.011,
      seg(ctx, 32, 14),
      seg(ctx, 8, 6),
    ),
  );

  // Tube head at the bottom end: monoblock with round tube-port caps on both sides, collimator on top
  // (top face at -0.386, free space about 0.79 m).
  c.add(shell, box(0.34, 0.22, 0.3, 0.05), [0.16, -0.6, 0]);
  c.add(trim, cylinder(0.068, 0.318), [0.2, -0.6, 0], ALONG_Z);
  c.add(dark, cylinder(0.042, 0.326, seg(ctx, 32, 16)), [0.2, -0.6, 0], ALONG_Z);
  c.add(dark, box(0.17, 0.09, 0.17, 0.02), [0.2, -0.445, 0]);
  c.add(trim, box(0.15, 0.014, 0.15, 0.006, "mid"), [0.2, -0.393, 0]);
  c.add(glass, ctx.track(new THREE.BoxGeometry(0.06, 0.004, 0.06)), [0.2, -0.385, 0]);
  c.flush(orbital);

  // The one accent: a thin neon strip wrapping the detector just above its dark face bezel.
  const cornerSteps = seg(ctx, 6, 3);
  const flat: Vec3 = [-Math.PI / 2, 0, 0]; // extrusion +Z → +Y, outline lies in XZ
  const strip = extrude(ctx, roundedRectOutline(0.202, 0.202, 0.035, cornerSteps), 0.012);
  strip.applyMatrix4(new THREE.Matrix4().makeRotationX(flat[0]));
  orbital.add(mesh(strip, neon, [0.2, 0.43, 0]));

  // Soft additive halo: two nested frames around the strip (stepped falloff), excluded from bounds.
  const haloFrame = (outerHalf: number, outerR: number, depth: number, y: number) => {
    const shape = new THREE.Shape(
      roundedRectOutline(outerHalf, outerHalf, outerR, cornerSteps).map(([x, yy]) => new THREE.Vector2(x, yy)),
    );
    shape.holes.push(
      new THREE.Path(roundedRectOutline(0.198, 0.198, 0.03, cornerSteps).map(([x, yy]) => new THREE.Vector2(x, yy))),
    );
    const g = ctx.track(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1 }));
    g.applyMatrix4(new THREE.Matrix4().makeRotationX(flat[0]));
    g.translate(0.2, y, 0);
    return g;
  };
  const haloLayers = [haloFrame(0.214, 0.045, 0.022, 0.425), haloFrame(0.228, 0.055, 0.04, 0.416)];
  const haloGeometry = mergeTracked(ctx, haloLayers);
  const halo = new THREE.Group();
  halo.userData.ignoreBounds = true;
  if (haloGeometry) halo.add(new THREE.Mesh(haloGeometry, glow));
  else for (const g of haloLayers) halo.add(new THREE.Mesh(g, glow));
  for (const child of halo.children) child.userData.ignoreBounds = true;
  orbital.add(halo);

  /* ── idle animation ── */
  const pink = new THREE.Color(PALETTE.pink);
  const blush = new THREE.Color(PALETTE.blush);
  neon.color.copy(pink);
  glow.opacity = HALO_REST;
  // Last applied values, so a reduced-motion snap to the rest pose still reports one moving frame.
  const last = { orbital: Number.NaN, lift: Number.NaN, exposure: Number.NaN, halo: Number.NaN };

  return {
    id: "xray",
    root,
    displayYaw: { landscape: -20 * DEG, portrait: -35 * DEG },
    update(t, _dt, motion, presence) {
      if (presence <= 0) return false;
      const m = Math.min(1, Math.max(0, motion));
      const ct = ((t % CYCLE) + CYCLE) % CYCLE;

      const orbitalAngle = m * sampleKeys(ORBITAL_KEYS, ct) * DEG;
      const liftY = m * sampleKeys(LIFT_KEYS, ct);
      let pulse = 0;
      for (const start of EXPOSURES) pulse = Math.max(pulse, exposureEnvelope(ct - start));
      const exposure = m * pulse;
      const haloOpacity = (HALO_REST + HALO_PEAK * exposure) * Math.min(1, presence);

      orbital.rotation.z = orbitalAngle;
      lift.position.y = liftY;
      neon.color.copy(pink).lerp(blush, 0.5 * exposure);
      glow.opacity = haloOpacity;
      screen.setLevel(SCREEN_REST + (1 - SCREEN_REST) * exposure);

      const changed =
        orbitalAngle !== last.orbital ||
        liftY !== last.lift ||
        exposure !== last.exposure ||
        haloOpacity !== last.halo;
      last.orbital = orbitalAngle;
      last.lift = liftY;
      last.exposure = exposure;
      last.halo = haloOpacity;
      return m > 0 || changed;
    },
    dispose() {
      screen.release();
    },
  };
};
