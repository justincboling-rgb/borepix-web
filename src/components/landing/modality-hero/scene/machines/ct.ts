import * as THREE from "three";
import { mergeGeometries, toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";
import { PALETTE, extrude, lathe, mesh, roundedBox, seg, setSurface } from "../kit";
import type { MachineBuildContext, MachineBuilder } from "../types";

/**
 * Procedural multislice CT scanner (generic 64–128 slice wide-bore class, 80 cm aperture), product-shot
 * pose, in the same studio language as the MRI and the C-arm: glossy white covers, a dark inset plinth and
 * one thin neon ring on the aperture lip. Builder rules: ../types.ts. Normalization:
 * research/machine-anatomy.md §4.
 *
 * Frame: Y up, bore axis along Z, gantry face and patient table toward +Z, isocenter 1.02 m above the
 * floor. The content is shifted in Z so the origin sits on the floor under the bounding-box center.
 * Silhouette cues against the MRI: a "doughnut" face (round top, flatter foot) only 0.86 m deep, a large
 * aperture in a light-grey dished ring, a flat rear cover (split in two halves) around a light-grey flared
 * rear ring, vent grilles on the side covers and the rear, and a long cantilevered carbon tabletop. As on
 * real gantries, the covers run down to the floor plinth and hide the tilt bearings; the tilt pivot
 * passes through the isocenter.
 *
 *   root
 *   └─ body                     Z offset that centers the bounding box on the origin
 *       ├─ gantry               tilt pivot = isocenter (0, 1.02, 0), tilt 0
 *       │   └─ iso              isocenter frame
 *       │       shell           domed front cover, side covers (merged lofts)
 *       │       dish            light-grey dished aperture ring and rear flare ring (own shellMatte clone)
 *       │       shellMatte      rear cover, laser marker line, satin fields under the grilles
 *       │       dark            seam shadow gaps, rear split lines, rotating-disc gap, panel and display bezels
 *       │       rubber          shadow-gap frames around the panels, grille backers
 *       │       vent            perforated side and rear grilles (alpha-tested charcoal shellMatte clone)
 *       │       trim            panel jog knobs
 *       │       screenOff       laser localizer windows in the aperture
 *       │       aperture        dark aperture cover, emissive pink near the mouth (own material)
 *       │       ring *          thin neon torus on the lip fillet: the one accent
 *       │       halo *          additive skin over dish, lip and aperture mouth (ignoreBounds, noShadow)
 *       │       screens         two abstract touch-panel UIs (own material, no glass layer)
 *       │       countdown *     slim breathing / countdown strip above the aperture (own material)
 *       ├─ stand (static)       inset dark plinth
 *       └─ table
 *           static              base plate, tapered pedestal, cradle drive housing, slide rails, foot switch
 *           └─ cradle *         z glide: carbon tabletop, split pad, head holder, accessory rails
 *
 * (*) animated in update(): the ring breathes, the cradle glides a few centimeters into the aperture on a
 * long loop, and the breathing display pulses once a second while the cradle holds inside.
 */

type Vec2 = readonly [number, number];
type Vec3 = readonly [number, number, number];

const DEG = Math.PI / 180;

/* ───────────── gantry (meters; gantry space has the isocenter at the origin) ───────────── */

const ISO_Y = 1.02;
/** Tilt pivot height (floor space): through the isocenter, as on real gantries. Default tilt 0. */
const TILT_Y = ISO_Y;
const GANTRY_TILT = 0;

/**
 * Front outline: two superellipse halves |x/a|^n + |(y - cy)/b|^n = 1 that share a and b, a round top
 * (the CT "doughnut", n 2.9, against the MRI's n 4 squircle) and a flatter foot (n 4.4) that sits square
 * on the plinth. 2.12 m wide, top 1.95 m, bottom 0.07 m above the floor.
 */
const FACE = { cy: -0.01, a: 1.06, b: 0.94, nTop: 2.9, nBottom: 4.4 } as const;

/** Aperture radius (80 cm) and the fillet that rolls the lip into the dished front ring. */
const R_AP = 0.4;
const LIP_F = 0.045;
/** z where the lip fillet meets the dish; the dish rises to Z_DISH at its outer edge. */
const Z_LIP = 0.385;
const Z_DISH = 0.44;
/** Dish outer edge (from the aperture radius), the roll into the seam, and the seam gap itself. */
const DISH_A = 0.252;
const DISH_F = 0.008;
const GAP_W = 0.012;
const GAP_D = 0.024;
/** Outer front cover: inner edge, its roll, the domed face and the rim fillet. */
const OUTER_A = DISH_A + DISH_F + GAP_W;
const OUTER_F = 0.01;
const Z_RIM = 0.418;
const BULGE = 0.032;
const RIM_F = 0.075;
/** Panel seams: the front cover wraps back to FRONT_BACK_Z, the side covers run to SIDE_BACK_Z. */
const FRONT_BACK_Z = 0.235;
const SEAM_F = 0.006;
const SIDE_INSET = -0.006;
const SIDE_FRONT_Z = 0.229;
const SIDE_BACK_Z = -0.228;
/**
 * Rear cover: steps in, runs back to REAR_RIM_Z, rolls over a 6 cm edge fillet onto a flat panel that
 * crowns 12 mm toward the opening (REAR_DOME_Z, the rearmost point). A 6 mm shadow gap then separates a
 * light-grey flare ring (the rear twin of the front dish) whose 10 cm fillet opens the bore to about 1 m.
 */
const REAR_FRONT_Z = -0.234;
const REAR_INSET = -0.018;
const REAR_RIM_Z = -0.33;
const REAR_RR = 0.06;
const REAR_CROWN = 0.012;
const REAR_FACE_Z = REAR_RIM_Z - REAR_RR;
const REAR_DOME_Z = REAR_FACE_Z - REAR_CROWN;
/** Flare fillet radius, the small rolls either side of the rear shadow gap, the gap width and depth. */
const FLARE_A = 0.1;
const REAR_ROLL = 0.005;
const REAR_GAP_W = 0.006;
const REAR_GAP_D = 0.02;
/** The flare ring sits 3 mm shy of the panel; the panel's inner edge starts past the roll and the gap. */
const FLARE_Z = REAR_DOME_Z + 0.003;
const REAR_PANEL_A = FLARE_A + REAR_ROLL + REAR_GAP_W;
/** Aperture cover extent (it tucks just inside the rear flare), the rotating-disc gap half width at the scan plane, the laser plane. */
const AP_FRONT_Z = Z_LIP - LIP_F;
const AP_REAR_Z = FLARE_Z + FLARE_A + 0.01;
const SCAN_GAP = 0.0105;
const LASER_Z = 0.3;

/** Neon ring: on the lip fillet at 45 degrees, half sunk into the cover. */
const RING_R = R_AP + LIP_F * (1 - Math.SQRT1_2);
const RING_Z = Z_LIP - LIP_F + LIP_F * Math.SQRT1_2;
const RING_TUBE = 0.0085;

/* ───────────── stand (floor space) ───────────── */

/** Inset dark plinth under the gantry (the MRI's language): size and z center, well inside the covers. */
const PLINTH = { w: 1.1, h: 0.12, d: 0.56, z: 0.04 } as const;

/** Vent grilles on the side covers' lower rear quadrant: center (gantry space), half extents, corner radius. */
const VENT = { z: -0.06, y: -0.47, hz: 0.11, hy: 0.17, r: 0.028 } as const;
/** Perforation pitch: vent tiles per meter (8 x 8 holes per tile, so 6 gives a 21 mm pitch). */
const VENT_TILES = 6;
/** Rear exhaust grille on the lower rear panel, below the opening (gantry space). */
const REAR_GRILLE = { y: -0.74, hw: 0.4, hh: 0.06 } as const;

/* ───────────── patient table (floor space) ───────────── */

const PED_Z = 1.52;
const BASE_H = 0.035;
/** Top of the carbon tabletop on its centerline, its thickness and half width (the head end narrows). */
const TOP_Y = 0.86;
const TOP_T = 0.045;
const TOP_HALF = 0.235;
const TOP_HEAD_HALF = 0.175;
/** The tabletop's shallow trough: its edges rise this much above the centerline. */
const TOP_DISH = 0.012;
/** Cradle drive housing the tabletop rides on: top (7 mm below the tabletop), height, half width, z extent. */
const SUPPORT_TOP = 0.808;
const SUPPORT_H = 0.11;
const SUPPORT_HALF = 0.22;
const SUPPORT_HEAD_Z = 0.9;
const SUPPORT_FOOT_Z = 2.36;
const CRADLE_HEAD_Z = 0.3;
const CRADLE_LEN = 2.25;
const CRADLE_END_Z = CRADLE_HEAD_Z + CRADLE_LEN;

/** Z shift that puts the origin under the center of the footprint (rear dome to tabletop foot end). */
const CENTER_Z = (REAR_DOME_Z + CRADLE_END_Z) / 2;

/* ───────────── idle animation ───────────── */

const BREATH_PERIOD = 6;
const K_MIN = 0.65;
const K_REST = 0.9;
const HALO_BASE = 0.15;
const HALO_RANGE = 0.25;
const HALO_GAP = 0.003;
/** Peak emissive intensity of the aperture cover's mouth glow at k = 1. */
const AP_GLOW = 0.3;

/** Cradle loop: hold out, glide in, hold in (breath-hold countdown), glide out. Seconds. */
const GLIDE_HOLD_OUT = 4;
const GLIDE_IN = 4;
const GLIDE_HOLD_IN = 6;
const GLIDE_OUT = 4;
const GLIDE_PERIOD = GLIDE_HOLD_OUT + GLIDE_IN + GLIDE_HOLD_IN + GLIDE_OUT;
const GLIDE_DISTANCE = 0.05;
/** Breathing display brightness: rest level and the extra pulse during the hold. */
const COUNT_REST = 0.8;
const COUNT_RANGE = 0.2;

/** Display yaw: gantry face and right side cover toward the camera, table toward camera-left (as the MRI). */
const DISPLAY_YAW = { landscape: -38 * DEG, portrait: -18 * DEG };

/* ───────────── squircle loft (same construction as the MRI) ───────────── */

type ContourPoint = { x: number; y: number; nx: number; ny: number };

/**
 * Point on the face outline at polar angle phi (about its own center), with its outward unit normal. The
 * two halves meet at the widest point with a vertical tangent, so the outline stays smooth.
 */
function squircle(phi: number): ContourPoint {
  const { a, b, cy } = FACE;
  const c = Math.cos(phi);
  const s = Math.sin(phi);
  const n = s >= 0 ? FACE.nTop : FACE.nBottom;
  const r = Math.pow(Math.pow(Math.abs(c) / a, n) + Math.pow(Math.abs(s) / b, n), -1 / n);
  const x = r * c;
  const y = r * s;
  const gx = (Math.sign(x) * Math.pow(Math.abs(x) / a, n - 1)) / a;
  const gy = (Math.sign(y) * Math.pow(Math.abs(y) / b, n - 1)) / b;
  const len = Math.hypot(gx, gy);
  return { x, y: y + cy, nx: gx / len, ny: gy / len };
}

/**
 * Profile sample: XY = (1 - s) * (I + a * nI) + s * (O + b * nO), Z = z, where I is on the circle of
 * radius `innerR` around the isocenter and O on the face superellipse (nI, nO outward normals).
 */
type ProfilePoint = { s: number; a: number; b: number; z: number };

/** Curvature weight of the outline sampling: each segment covers ds + OUTLINE_BEND * (turn in radians). */
const OUTLINE_BEND = 0.3;
const loftAngleCache = new Map<number, { uniform: Float64Array; outline: Float64Array }>();

/**
 * Loft angles per segment count: uniform for the round inner circles, and for the face outline a table
 * inverted from its arc length weighted toward the tight corners (the n 4.4 foot would otherwise facet
 * at 11 degrees per segment; this keeps every segment under 7 at the same count). Both sets start at the
 * bottom center, so they stay mirror-symmetric, and every loft of one count shares them, so seams align.
 */
function loftAngles(segments: number): { uniform: Float64Array; outline: Float64Array } {
  const cached = loftAngleCache.get(segments);
  if (cached) return cached;
  const n = 2048;
  const start = -Math.PI / 2;
  const phis = new Float64Array(n + 1);
  const cum = new Float64Array(n + 1);
  phis[0] = start;
  let prev = squircle(start);
  for (let i = 1; i <= n; i++) {
    const phi = start + (i / n) * Math.PI * 2;
    const p = squircle(phi);
    const turn = Math.acos(THREE.MathUtils.clamp(p.nx * prev.nx + p.ny * prev.ny, -1, 1));
    cum[i] = cum[i - 1] + Math.hypot(p.x - prev.x, p.y - prev.y) + OUTLINE_BEND * turn;
    phis[i] = phi;
    prev = p;
  }
  const uniform = new Float64Array(segments);
  const outline = new Float64Array(segments);
  let i = 0;
  for (let j = 0; j < segments; j++) {
    uniform[j] = start + (j / segments) * Math.PI * 2;
    const target = (j / segments) * cum[n];
    while (i < n - 1 && cum[i + 1] < target) i++;
    const f = (target - cum[i]) / (cum[i + 1] - cum[i] || 1);
    outline[j] = phis[i] + (phis[i + 1] - phis[i]) * f;
  }
  const angles = { uniform, outline };
  loftAngleCache.set(segments, angles);
  return angles;
}

/**
 * Sweeps a profile around the bore axis into a closed, smooth, indexed surface. Faces point to the left
 * of the profile direction (with increasing phi): front-to-back on the outside faces outward, outward
 * across the front faces +Z, forward inside an opening faces the axis. Each profile row samples phi by
 * its blend s: uniform on the inner circle (s 0), corner-weighted on the outline (s 1), mixed between.
 */
function loft(ctx: MachineBuildContext, profile: readonly ProfilePoint[], innerR: number, segments: number): THREE.BufferGeometry {
  const m = profile.length;
  const positions = new Float32Array(segments * m * 3);
  const { uniform, outline } = loftAngles(segments);
  for (let j = 0; j < segments; j++) {
    for (let k = 0; k < m; k++) {
      const p = profile[k];
      const phi = uniform[j] + (outline[j] - uniform[j]) * p.s;
      const c = Math.cos(phi);
      const s = Math.sin(phi);
      const o = squircle(phi);
      const ix = c * (innerR + p.a);
      const iy = s * (innerR + p.a);
      const ox = o.x + o.nx * p.b;
      const oy = o.y + o.ny * p.b;
      const i = (j * m + k) * 3;
      positions[i] = ix + (ox - ix) * p.s;
      positions[i + 1] = iy + (oy - iy) * p.s;
      positions[i + 2] = p.z;
    }
  }
  const index: number[] = [];
  for (let j = 0; j < segments; j++) {
    const j1 = (j + 1) % segments;
    for (let k = 0; k < m - 1; k++) {
      const v00 = j * m + k;
      const v01 = j * m + k + 1;
      const v10 = j1 * m + k;
      const v11 = j1 * m + k + 1;
      index.push(v00, v01, v10, v10, v01, v11);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return ctx.track(geometry);
}

/** Quarter-circle samples: f(angle) for angle in (0, pi/2], or [0, pi/2] when includeStart. */
function quarter<T>(steps: number, includeStart: boolean, f: (angle: number) => T): T[] {
  const out: T[] = [];
  for (let i = includeStart ? 0 : 1; i <= steps; i++) out.push(f((i / steps) * (Math.PI / 2)));
  return out;
}

/** Domed outer face height at blend parameter s (0 at the dish seam, 1 at the rim). */
function faceZ(s: number): number {
  return Z_RIM + BULGE * 0.5 * (1 + Math.cos(Math.PI * s));
}

/** Point on the outer front cover (gantry space) at loft angle phi and blend s. */
function facePoint(phi: number, s: number, out: THREE.Vector3): THREE.Vector3 {
  const c = Math.cos(phi);
  const sn = Math.sin(phi);
  const o = squircle(phi);
  const inner = R_AP + OUTER_A + OUTER_F;
  const ix = c * inner;
  const iy = sn * inner;
  const ox = o.x - o.nx * RIM_F;
  const oy = o.y - o.ny * RIM_F;
  return out.set(ix + (ox - ix) * s, iy + (oy - iy) * s, faceZ(s));
}

/** Frame seated on the outer front cover: x right, y up, z along the surface normal, then tilted about x. */
function facePose(phi: number, s: number, tiltX: number): THREE.Matrix4 {
  const p = facePoint(phi, s, new THREE.Vector3());
  const dPhi = facePoint(phi + 1e-3, s, new THREE.Vector3()).sub(p);
  const dS = facePoint(phi, s + 1e-3, new THREE.Vector3()).sub(p);
  const n = new THREE.Vector3().crossVectors(dS, dPhi).normalize();
  if (n.z < 0) n.negate();
  const up = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(up, n).normalize();
  up.crossVectors(n, right).normalize();
  return new THREE.Matrix4().makeBasis(right, up, n).setPosition(p).multiply(new THREE.Matrix4().makeRotationX(tiltX));
}

/** Point on the right half (x > 0) of the face outline at gantry height y, with its outward unit normal. */
function sideOutline(y: number): ContourPoint {
  const { a, b, cy } = FACE;
  const v = (y - cy) / b;
  const n = v >= 0 ? FACE.nTop : FACE.nBottom;
  const av = Math.min(Math.abs(v), 0.999);
  const x = a * Math.pow(1 - Math.pow(av, n), 1 / n);
  const gx = Math.pow(x / a, n - 1) / a;
  const gy = (Math.sign(v) * Math.pow(av, n - 1)) / b;
  const len = Math.hypot(gx, gy);
  return { x, y, nx: gx / len, ny: gy / len };
}

/**
 * A rounded rectangle laid on the side covers (z across, gantry y up), conforming to the curved wall and
 * lifted `lift` off it along the outline normal: a strip of rows, each trimmed to the rounded corners.
 * The wall is straight along z, so two vertices per row suffice. UVs are in meters (u = z, v = y), so a
 * tiled texture keeps its pitch. side = 1 for the +x cover, -1 for the mirrored -x cover.
 */
function sidePatch(
  ctx: MachineBuildContext,
  side: 1 | -1,
  rect: { z: number; y: number; hz: number; hy: number; r: number },
  lift: number,
  rows: number,
): THREE.BufferGeometry {
  const { z, y, hz, hy } = rect;
  const r = Math.min(rect.r, hz, hy);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  for (let i = 0; i <= rows; i++) {
    // Cosine spacing packs rows into the rounded corners.
    const v = -hy * Math.cos((Math.PI * i) / rows);
    const over = Math.abs(v) - (hy - r);
    const w = over > 0 ? hz - r + Math.sqrt(Math.max(0, r * r - over * over)) : hz;
    const o = sideOutline(y + v);
    const px = side * (o.x + o.nx * (SIDE_INSET + lift));
    const py = o.y + o.ny * (SIDE_INSET + lift);
    for (const dz of [-w, w]) {
      positions.push(px, py, z + dz);
      normals.push(side * o.nx, o.ny, 0);
      uvs.push(z + dz, y + v);
    }
  }
  const index: number[] = [];
  for (let i = 0; i < rows; i++) {
    const a0 = i * 2;
    const b0 = a0 + 2;
    // Outward-facing on either side: the mirrored cover needs the opposite winding.
    if (side > 0) index.push(a0, b0, a0 + 1, a0 + 1, b0, b0 + 1);
    else index.push(a0, a0 + 1, b0, a0 + 1, b0 + 1, b0);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  return ctx.track(geometry);
}

/**
 * A narrow strip (height `width` in y) laid along a loft profile at phi 0 (side 1) or pi (side -1), where
 * the inner circle and the outline both cross the x axis, lifted `lift` off the surface: the split line
 * between the upper and lower halves of a cover. Outward-facing for a profile that runs front to back on
 * the outside and then inward across the rear.
 */
function profileStrip(
  ctx: MachineBuildContext,
  profile: readonly ProfilePoint[],
  innerR: number,
  side: 1 | -1,
  width: number,
  lift: number,
): THREE.BufferGeometry {
  const pts = profile.map((p) => ({ x: (1 - p.s) * (innerR + p.a) + p.s * (FACE.a + p.b), y: p.s * FACE.cy, z: p.z }));
  const positions: number[] = [];
  const normals: number[] = [];
  pts.forEach((p, k) => {
    const a = pts[Math.max(0, k - 1)];
    const b = pts[Math.min(pts.length - 1, k + 1)];
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const nx = -(b.z - a.z) / len;
    const nz = (b.x - a.x) / len;
    for (const dy of [-width / 2, width / 2]) {
      positions.push(side * (p.x + nx * lift), p.y + dy, p.z + nz * lift);
      normals.push(side * nx, 0, nz);
    }
  });
  const index: number[] = [];
  for (let k = 0; k < pts.length - 1; k++) {
    const a0 = k * 2;
    const b0 = a0 + 1;
    const a1 = a0 + 2;
    const b1 = a0 + 3;
    if (side > 0) index.push(a0, a1, b0, b0, a1, b1);
    else index.push(a0, b0, a1, b0, b1, a1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(index);
  return ctx.track(geometry);
}

/**
 * Height of the rear panel's crowned face at gantry (x, y): solves for the loft angle whose inner-circle
 * to outline segment passes through the point, then reads the crown at that blend.
 */
function rearPanelZ(x: number, y: number): number {
  const innerR = R_AP + REAR_PANEL_A + REAR_ROLL;
  const b = REAR_INSET - REAR_RR;
  const at = (phi: number) => {
    const o = squircle(phi);
    const ix = Math.cos(phi) * innerR;
    const iy = Math.sin(phi) * innerR;
    return { ix, iy, dx: o.x + o.nx * b - ix, dy: o.y + o.ny * b - iy };
  };
  const cross = (phi: number) => {
    const q = at(phi);
    return q.dx * (y - q.iy) - q.dy * (x - q.ix);
  };
  let lo = Math.atan2(y, x) - 0.4;
  let hi = lo + 0.8;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (cross(lo) * cross(mid) <= 0) hi = mid;
    else lo = mid;
  }
  const q = at((lo + hi) / 2);
  const s = THREE.MathUtils.clamp(((x - q.ix) * q.dx + (y - q.iy) * q.dy) / (q.dx * q.dx + q.dy * q.dy), 0, 1);
  return REAR_FACE_Z - REAR_CROWN * (1 - s);
}

/**
 * Rounded rectangle laid on the rear panel (facing -Z), centered at x 0 and gantry height `cy`, following
 * its crown and lifted `lift` off it. Rows are trimmed to the rounded corners; UVs in meters.
 */
function rearPatch(
  ctx: MachineBuildContext,
  rect: { y: number; hw: number; hh: number; r: number },
  lift: number,
  rows: number,
  cols: number,
): THREE.BufferGeometry {
  const r = Math.min(rect.r, rect.hw, rect.hh);
  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  for (let j = 0; j <= rows; j++) {
    const v = -rect.hh * Math.cos((Math.PI * j) / rows);
    const over = Math.abs(v) - (rect.hh - r);
    const w = over > 0 ? rect.hw - r + Math.sqrt(Math.max(0, r * r - over * over)) : rect.hw;
    for (let i = 0; i <= cols; i++) {
      const x = -w + (2 * w * i) / cols;
      const y = rect.y + v;
      positions.push(x, y, rearPanelZ(x, y) - lift);
      normals.push(0, 0, -1);
      uvs.push(x, y);
    }
  }
  const index: number[] = [];
  const stride = cols + 1;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const v00 = j * stride + i;
      const v10 = v00 + 1;
      const v01 = v00 + stride;
      const v11 = v01 + 1;
      index.push(v00, v01, v10, v10, v01, v11);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  return ctx.track(geometry);
}

/* ───────────── geometry utilities ───────────── */

/** Bakes a transform (optionally inside a parent frame) into a geometry, in place. */
function place<T extends THREE.BufferGeometry>(geometry: T, position: Vec3, rotation: Vec3 = [0, 0, 0], parent?: THREE.Matrix4): T {
  const local = new THREE.Matrix4().compose(
    new THREE.Vector3(position[0], position[1], position[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rotation[0], rotation[1], rotation[2])),
    new THREE.Vector3(1, 1, 1),
  );
  geometry.applyMatrix4(parent ? parent.clone().multiply(local) : local);
  return geometry;
}

/**
 * Merges static parts that share one material into a single mesh (one draw call). Attributes outside
 * `keep` are dropped; indexed parts are expanded when any part is non-indexed. Falls back to separate
 * meshes if three refuses the merge.
 */
function mergedMesh(
  ctx: MachineBuildContext,
  parts: THREE.BufferGeometry[],
  material: THREE.Material,
  keep: readonly string[] = ["position", "normal"],
): THREE.Object3D {
  if (parts.length === 1) return new THREE.Mesh(parts[0], material);
  const mixed = parts.some((g) => g.index === null);
  const prepared = parts.map((g) => {
    const p = mixed && g.index !== null ? ctx.track(g.toNonIndexed()) : g;
    for (const name of Object.keys(p.attributes)) if (!keep.includes(name)) p.deleteAttribute(name);
    return p;
  });
  const merged = mergeGeometries(prepared, false) as THREE.BufferGeometry | null;
  if (merged) return new THREE.Mesh(ctx.track(merged), material);
  const group = new THREE.Group();
  for (const p of prepared) group.add(new THREE.Mesh(p, material));
  return group;
}

/** Collects static parts per material and emits one merged mesh per material into a parent. */
function createBatch(ctx: MachineBuildContext) {
  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  return {
    add(material: THREE.Material, ...geometries: THREE.BufferGeometry[]) {
      const list = parts.get(material);
      if (list) list.push(...geometries);
      else parts.set(material, [...geometries]);
    },
    flush(parent: THREE.Object3D, name: string, withUv: ReadonlySet<THREE.Material> = new Set()) {
      for (const [material, list] of parts) {
        const merged = mergedMesh(ctx, list, material, withUv.has(material) ? ["position", "normal", "uv"] : ["position", "normal"]);
        merged.name = `${name}-${parent.children.length}`;
        parent.add(merged);
      }
      parts.clear();
    },
  };
}

/** Polygon outline with each corner replaced by a quadratic curve that starts `radii[i]` back along both edges. */
function roundedOutline(points: readonly Vec2[], radii: readonly number[], steps: number): Vec2[] {
  const out: Vec2[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const [px, py] = points[(i + n - 1) % n];
    const [cx, cy] = points[i];
    const [nx, ny] = points[(i + 1) % n];
    const l1 = Math.hypot(px - cx, py - cy);
    const l2 = Math.hypot(nx - cx, ny - cy);
    const t1 = Math.min(radii[i], l1 * 0.45) / l1;
    const t2 = Math.min(radii[i], l2 * 0.45) / l2;
    const ax = cx + (px - cx) * t1;
    const ay = cy + (py - cy) * t1;
    const bx = cx + (nx - cx) * t2;
    const by = cy + (ny - cy) * t2;
    for (let k = 0; k <= steps; k++) {
      const u = k / steps;
      const w0 = (1 - u) * (1 - u);
      const w1 = 2 * u * (1 - u);
      const w2 = u * u;
      out.push([w0 * ax + w1 * cx + w2 * bx, w0 * ay + w1 * cy + w2 * by]);
    }
  }
  return out;
}

/**
 * Disc with a rounded top edge, axis +Y, base at y = 0 (buttons, hub caps): a lathe from the center of
 * the top face out over a fillet of radius f and down the side.
 */
function roundedDisc(ctx: MachineBuildContext, r: number, h: number, f: number, segments: number, steps = 3): THREE.BufferGeometry {
  const profile: Vec2[] = [
    [r, 0],
    [r, h - f - 0.0002],
    ...quarter(steps, true, (q): Vec2 => [r - f + f * Math.cos(q), h - f + f * Math.sin(q)]),
    [r - f - 0.0002, h],
    [0, h],
  ];
  return lathe(ctx, profile, segments);
}

/** Smooth normals across bevels and curves, hard edges kept (extrusions come out flat-shaded). */
function smoothExtrude<T extends THREE.BufferGeometry>(geometry: T, crease = 40 * DEG): T {
  toCreasedNormals(geometry, crease);
  return geometry;
}

/** Bends a geometry into the tabletop's shallow trough (y += k x^2), correcting its normals. */
function trough(geometry: THREE.BufferGeometry, centerX = 0): void {
  const pos = geometry.getAttribute("position");
  const nrm = geometry.getAttribute("normal");
  const k = TOP_DISH / (TOP_HALF * TOP_HALF);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) - centerX;
    pos.setY(i, pos.getY(i) + k * x * x);
    if (nrm) {
      const slope = 2 * k * x;
      const nx = nrm.getX(i) - slope * nrm.getY(i);
      const ny = nrm.getY(i);
      const nz = nrm.getZ(i);
      const len = Math.hypot(nx, ny, nz) || 1;
      nrm.setXYZ(i, nx / len, ny / len, nz / len);
    }
  }
  pos.needsUpdate = true;
  if (nrm) nrm.needsUpdate = true;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

/**
 * Per-triangle UVs (meters) for the carbon weave on a non-indexed geometry: `pick` gets the triangle's
 * unit normal and one vertex and returns the projection for it.
 */
function weaveUv(geometry: THREE.BufferGeometry, pick: (n: THREE.Vector3, p: THREE.Vector3) => (p: THREE.Vector3) => Vec2): void {
  const pos = geometry.getAttribute("position");
  const uv = new Float32Array(pos.count * 2);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const e = new THREE.Vector3();
  for (let i = 0; i + 2 < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    n.subVectors(c, b).cross(e.subVectors(a, b)).normalize();
    const project = pick(n, a);
    for (let k = 0; k < 3; k++) {
      const [u, v] = project(e.fromBufferAttribute(pos, i + k));
      uv[(i + k) * 2] = u;
      uv[(i + k) * 2 + 1] = v;
    }
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

/**
 * Tabletop weave: top-down (x, z) wherever the face leans up or down by more than 30 degrees (the bevel's
 * 45-degree facet included, so both triangles of a quad always agree), (y, z) on the long walls, which
 * continues the top's mapping over the edge, and (x, y) on the end caps.
 */
const slabWeave = (n: THREE.Vector3) =>
  Math.abs(n.y) >= 0.5
    ? (p: THREE.Vector3): Vec2 => [p.x, p.z]
    : Math.abs(n.x) >= Math.abs(n.z)
      ? (p: THREE.Vector3): Vec2 => [p.y, p.z]
      : (p: THREE.Vector3): Vec2 => [p.x, p.y];

/**
 * Head-holder weave (U trough around the z axis, before it is placed): (x, y) on the end caps, the arc
 * length at radius `r0` against z on the curved walls, so the twill wraps the U without a seam, and the
 * radius against z on the two narrow rims.
 */
const troughWeave = (r0: number) => (n: THREE.Vector3, a: THREE.Vector3) => {
  if (Math.abs(n.z) >= 0.5) return (p: THREE.Vector3): Vec2 => [p.x, p.y];
  const radial = (n.x * a.x + n.y * a.y) / (Math.hypot(a.x, a.y) || 1);
  return Math.abs(radial) >= 0.5
    ? (p: THREE.Vector3): Vec2 => [Math.atan2(p.y, p.x) * r0, p.z]
    : (p: THREE.Vector3): Vec2 => [Math.hypot(p.x, p.y), p.z];
};

/* ───────────── tapered rounded-rectangle blocks (pedestal) ───────────── */

type Rect = { hw: number; hd: number; r: number };
type Section = Rect & { y: number };

/**
 * Rounded-rectangle contour in (x, z), running toward -z on the +x side so stacked sections face outward.
 * Guard points a hair before and after each corner keep the flat sides flat.
 */
function roundedRectContour(sec: Rect, steps: number): Array<[number, number]> {
  const r = Math.min(sec.r, sec.hw * 0.98, sec.hd * 0.98);
  const eps = Math.max(r * 0.04, 1e-4);
  const out: Array<[number, number]> = [];
  for (let q = 0; q < 4; q++) {
    const a0 = (q * Math.PI) / 2;
    const a1 = a0 + Math.PI / 2;
    const cx = (q === 0 || q === 3 ? 1 : -1) * (sec.hw - r);
    const cz = (q === 0 || q === 1 ? -1 : 1) * (sec.hd - r);
    out.push([cx + r * Math.cos(a0) + eps * Math.sin(a0), cz - r * Math.sin(a0) + eps * Math.cos(a0)]);
    for (let i = 0; i <= steps; i++) {
      const a = a0 + (i / steps) * (Math.PI / 2);
      out.push([cx + r * Math.cos(a), cz - r * Math.sin(a)]);
    }
    out.push([cx + r * Math.cos(a1) - eps * Math.sin(a1), cz - r * Math.sin(a1) - eps * Math.cos(a1)]);
  }
  return out;
}

/** Stacks rounded-rectangle sections (increasing y) into a smooth skin with flat top and bottom caps. */
function pillar(ctx: MachineBuildContext, sections: readonly Section[], steps: number): THREE.BufferGeometry {
  const contours = sections.map((sec) => roundedRectContour(sec, steps));
  const count = contours[0].length;
  const sidePos: number[] = [];
  const sideIdx: number[] = [];
  sections.forEach((sec, i) => {
    for (const [x, z] of contours[i]) sidePos.push(x, sec.y, z);
  });
  for (let i = 0; i < sections.length - 1; i++) {
    for (let k = 0; k < count; k++) {
      const k1 = (k + 1) % count;
      const p00 = i * count + k;
      const p01 = i * count + k1;
      const p10 = (i + 1) * count + k;
      const p11 = (i + 1) * count + k1;
      sideIdx.push(p00, p01, p11, p00, p11, p10);
    }
  }
  const sides = new THREE.BufferGeometry();
  sides.setAttribute("position", new THREE.Float32BufferAttribute(sidePos, 3));
  sides.setIndex(sideIdx);
  sides.computeVertexNormals();

  const cap = (sec: Section, contour: Array<[number, number]>, up: boolean) => {
    const pos: number[] = [0, sec.y, 0];
    const nrm: number[] = [0, up ? 1 : -1, 0];
    for (const [x, z] of contour) {
      pos.push(x, sec.y, z);
      nrm.push(0, up ? 1 : -1, 0);
    }
    const idx: number[] = [];
    for (let k = 0; k < count; k++) {
      const a = 1 + k;
      const b = 1 + ((k + 1) % count);
      if (up) idx.push(0, a, b);
      else idx.push(0, b, a);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
    g.setIndex(idx);
    return g;
  };
  const last = sections.length - 1;
  const merged = mergeGeometries([sides, cap(sections[last], contours[last], true), cap(sections[0], contours[0], false)], false);
  sides.dispose();
  return ctx.track(merged as THREE.BufferGeometry);
}

/** Tapered block from y0 to y1 with optional rounded bottom and top edges (fillet radii fBot, fTop). */
function block(
  ctx: MachineBuildContext,
  y0: number,
  y1: number,
  lo: Rect,
  hi: Rect,
  fBot: number,
  fTop: number,
  cornerSteps: number,
  filletSteps: number,
): THREE.BufferGeometry {
  const at = (y: number, inset = 0): Section => {
    const t = (y - y0) / (y1 - y0);
    return {
      y,
      hw: lo.hw + (hi.hw - lo.hw) * t - inset,
      hd: lo.hd + (hi.hd - lo.hd) * t - inset,
      r: Math.max(0.004, lo.r + (hi.r - lo.r) * t - inset),
    };
  };
  const secs: Section[] = [];
  if (fBot > 0) {
    for (let i = 0; i <= filletSteps; i++) {
      const q = (1 - i / filletSteps) * (Math.PI / 2);
      secs.push({ ...at(y0 + fBot, fBot * (1 - Math.cos(q))), y: y0 + fBot - fBot * Math.sin(q) });
    }
  } else {
    secs.push(at(y0));
  }
  secs.push(at(y0 + fBot + 0.002), at(y1 - fTop - 0.002));
  if (fTop > 0) {
    for (let i = 0; i <= filletSteps; i++) {
      const q = (i / filletSteps) * (Math.PI / 2);
      secs.push({ ...at(y1 - fTop, fTop * (1 - Math.cos(q))), y: y1 - fTop + fTop * Math.sin(q) });
    }
  } else {
    secs.push(at(y1));
  }
  return pillar(ctx, secs, cornerSteps);
}

/* ───────────── textures (DataTexture: no DOM needed) ───────────── */

/** Pixel painter in layout units: `scale` texels per unit, so layouts stay readable at any resolution. */
function createPainter(lw: number, lh: number, scale: number) {
  const w = lw * scale;
  const h = lh * scale;
  const data = new Uint8Array(w * h * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  const blend = (x: number, y: number, hex: number, alpha: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h || alpha <= 0) return;
    // Row 0 of a DataTexture is the bottom of the image, so flip y.
    const i = ((h - 1 - y) * w + x) * 4;
    const rgb = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
    for (let c = 0; c < 3; c++) data[i + c] = Math.round(data[i + c] + (rgb[c] - data[i + c]) * Math.min(1, alpha));
  };
  const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
  return {
    rect(x0: number, y0: number, x1: number, y1: number, hex: number, alpha = 1) {
      const [a, b, c, d] = [x0, y0, x1, y1].map((v) => Math.round(v * scale));
      for (let y = b; y < d; y++) for (let x = a; x < c; x++) blend(x, y, hex, alpha);
    },
    /** Anti-aliased filled ellipse. */
    ellipse(ecx: number, ecy: number, erx: number, ery: number, hex: number, alpha = 1) {
      const [cx, cy, rx, ry] = [ecx, ecy, erx, ery].map((v) => v * scale);
      for (let y = Math.floor(cy - ry - 1); y <= Math.ceil(cy + ry + 1); y++) {
        for (let x = Math.floor(cx - rx - 1); x <= Math.ceil(cx + rx + 1); x++) {
          const d = Math.hypot((x + 0.5 - cx) / rx, (y + 0.5 - cy) / ry);
          blend(x, y, hex, alpha * clamp01((1 - d) * Math.min(rx, ry) + 0.5));
        }
      }
    },
    /** Anti-aliased circle outline. */
    ring(rcx: number, rcy: number, rr: number, rwidth: number, hex: number, alpha = 1) {
      const [cx, cy, r, width] = [rcx, rcy, rr, rwidth].map((v) => v * scale);
      for (let y = Math.floor(cy - r - width); y <= Math.ceil(cy + r + width); y++) {
        for (let x = Math.floor(cx - r - width); x <= Math.ceil(cx + r + width); x++) {
          const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
          blend(x, y, hex, alpha * clamp01(width / 2 + 0.5 - Math.abs(d - r)));
        }
      }
    },
    texture(ctx: MachineBuildContext) {
      const texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.magFilter = THREE.LinearFilter;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.generateMipmaps = true;
      texture.needsUpdate = true;
      return ctx.track(texture);
    },
  };
}

/**
 * Touch panel (the MRI's size and layout): landscape bezel, screen, tilt back toward the operator, jog
 * knob, all in meters. The screen fits the bezel's flat face; the bezel stands proud enough that its top
 * edge stays clear of the cover at the full tilt.
 */
const PANEL = {
  w: 0.22,
  h: 0.145,
  d: 0.04,
  r: 0.013,
  proud: 0.013,
  screenW: 0.19,
  screenH: 0.115,
  tilt: -6 * DEG,
  knobR: 0.026,
  knobH: 0.02,
} as const;
const PANEL_PX = { w: 128, h: 80 } as const;

/** Touch-panel UI: header line, an abstract axial slice tile, list rows, a table-position slider. No text. */
function createPanelTexture(ctx: MachineBuildContext): THREE.DataTexture {
  const p = createPainter(PANEL_PX.w, PANEL_PX.h, 2);
  p.rect(0, 0, PANEL_PX.w, PANEL_PX.h, PALETTE.deep);
  // Header line and two status pips.
  p.rect(8, 6, 58, 9, PALETTE.trim, 0.7);
  p.rect(102, 6, 108, 9, PALETTE.trim, 0.5);
  p.rect(111, 6, 120, 9, PALETTE.shell, 0.8);
  // Slice tile: gantry ring, body outline, two lung fields and the spine.
  p.rect(8, 15, 56, 63, PALETTE.dark);
  p.ring(32, 39, 19, 1.4, PALETTE.shell, 0.75);
  p.ellipse(32, 40, 14, 10, PALETTE.trim, 0.6);
  p.ellipse(26.5, 39, 4.3, 6.2, PALETTE.deep, 0.85);
  p.ellipse(37.5, 39, 4.3, 6.2, PALETTE.deep, 0.85);
  p.ellipse(32, 46.5, 2, 2, PALETTE.shell, 0.7);
  // List rows, the first one selected.
  [40, 28, 34].forEach((len, row) => {
    const y = 16 + row * 11;
    p.rect(62, y, 68, y + 6, row === 0 ? PALETTE.shell : PALETTE.trim, row === 0 ? 0.9 : 0.55);
    p.rect(72, y + 1, Math.min(120, 72 + len), y + 5, PALETTE.trim, row === 0 ? 0.55 : 0.3);
  });
  // Table position slider and a progress track.
  p.rect(62, 53, 120, 55, PALETTE.dark);
  p.rect(62, 53, 92, 55, PALETTE.trim, 0.7);
  p.ellipse(93, 54, 3, 3, PALETTE.shell, 0.9);
  p.rect(8, 69, 120, 72, PALETTE.dark);
  p.rect(8, 69, 76, 72, PALETTE.shell, 0.6);
  return p.texture(ctx);
}

/** Breathing / countdown strip: a slim bezel nearly flush with the cover and its screen (meters). */
const COUNT = { w: 0.22, h: 0.04, d: 0.03, r: 0.008, proud: 0.004, screenW: 0.198, screenH: 0.02 } as const;
const COUNT_PX = { w: 120, h: 12 } as const;

/** Breathing display: a small breath glyph and a row of low-contrast countdown segments. No digits, no text. */
function createCountdownTexture(ctx: MachineBuildContext): THREE.DataTexture {
  const p = createPainter(COUNT_PX.w, COUNT_PX.h, 3);
  p.rect(0, 0, COUNT_PX.w, COUNT_PX.h, PALETTE.deep);
  p.ring(7, 6, 3.4, 0.9, PALETTE.shell, 0.5);
  p.ellipse(7, 6, 1.2, 1.2, PALETTE.shell, 0.5);
  for (let i = 0; i < 10; i++) {
    const x0 = 17 + i * 10;
    p.rect(x0, 4.5, x0 + 7, 7.5, i < 6 ? PALETTE.shell : PALETTE.trim, i < 6 ? 0.42 : 0.16);
  }
  return p.texture(ctx);
}

/** 2/2 twill carbon weave: color (and roughness) modulation, 4 tows per tile. */
function createWeaveTexture(ctx: MachineBuildContext): THREE.DataTexture {
  const n = 32;
  const tows = 4;
  const tw = n / tows;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const tx = Math.floor(x / tw);
      const ty = Math.floor(y / tw);
      const warp = (((tx - ty) % 4) + 4) % 4 < 2;
      const across = ((warp ? x : y) % tw + 0.5) / tw;
      const v = (0.88 + 0.12 * Math.sin(Math.PI * across)) * (warp ? 1 : 0.93);
      const b = Math.round(v * 255);
      data.set([b, b, b, 255], (y * n + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.repeat.set(1 / 0.02, 1 / 0.02);
  texture.needsUpdate = true;
  return ctx.track(texture);
}

/**
 * 1 x 64 linear gradient indexed by the lathe's v (profile point index / (count - 1)): the MRI liner's
 * falloff, bright at the mouth, faint in the tunnel, a little at the rear.
 */
function createApertureGlowTexture(ctx: MachineBuildContext, profile: readonly Vec2[]): THREE.DataTexture {
  const height = 64;
  const last = profile.length - 1;
  const data = new Uint8Array(height * 4);
  for (let h = 0; h < height; h++) {
    const f = ((h + 0.5) / height) * last;
    const i0 = Math.min(last - 1, Math.floor(f));
    const z = THREE.MathUtils.lerp(profile[i0][1], profile[i0 + 1][1], f - i0);
    const front = Math.exp(-(AP_FRONT_Z - z) / 0.14);
    const rear = 0.25 * Math.exp(-(z - AP_REAR_Z) / 0.12);
    const glow = Math.min(1, 0.04 + 0.96 * front + rear);
    const v = Math.round(glow * 255);
    data.set([v, v, v, 255], h * 4);
  }
  const texture = new THREE.DataTexture(data, 1, height, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return ctx.track(texture);
}

/** Dish height at radius r (from the lip fillet to the dish's outer edge). */
function dishZAt(r: number): number {
  const t = THREE.MathUtils.clamp((r - R_AP - LIP_F) / (DISH_A - LIP_F), 0, 1);
  return Z_LIP + (Z_DISH - Z_LIP) * (0.5 - 0.5 * Math.cos(Math.PI * t));
}

/**
 * Halo skin profile (radius, z) and per-point glow weight: HALO_GAP off the dish, over the lip fillet and
 * a few centimeters into the aperture, peaking at the ring and fading to zero at both ends.
 */
function haloProfile(steps: number): { points: Vec2[]; weights: number[] } {
  const points: Vec2[] = [];
  const outer = R_AP + DISH_A * 0.6;
  const inner = R_AP + LIP_F;
  for (let i = 0; i < steps; i++) {
    const r = outer - (outer - inner) * (i / steps);
    points.push([r, dishZAt(r) + HALO_GAP]);
  }
  const lip = LIP_F + HALO_GAP;
  let ringIndex = 0;
  for (let i = 0; i <= steps; i++) {
    const q = (i / steps) * (Math.PI / 2);
    if (q <= Math.PI / 4) ringIndex = points.length;
    points.push([inner - lip * Math.sin(q), AP_FRONT_Z + lip * Math.cos(q)]);
  }
  for (const z of [AP_FRONT_Z - 0.03, AP_FRONT_Z - 0.08, AP_FRONT_Z - 0.15]) points.push([R_AP - HALO_GAP, z]);

  const dist = points.map(() => 0);
  for (let i = ringIndex + 1; i < points.length; i++) {
    dist[i] = dist[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  }
  for (let i = ringIndex - 1; i >= 0; i--) {
    dist[i] = dist[i + 1] - Math.hypot(points[i][0] - points[i + 1][0], points[i][1] - points[i + 1][1]);
  }
  const weights = dist.map((d, i) => {
    if (i === 0 || i === points.length - 1) return 0;
    const sigma = d < 0 ? 0.045 : 0.06;
    return Math.exp(-((d / sigma) ** 2));
  });
  return { points, weights };
}

/* ───────────── builder ───────────── */

export const buildCt: MachineBuilder = (ctx) => {
  const mat = ctx.materials;
  const high = ctx.quality === "high";
  const ringSeg = seg(ctx, 112, 64);
  const fillet = high ? 5 : 3;
  const small = high ? 3 : 2;

  const root = new THREE.Group();
  root.name = "ct";
  const body = new THREE.Group();
  body.name = "ct-body";
  body.position.z = -CENTER_Z;
  root.add(body);

  /* ── machine-specific materials ── */

  const apertureProfile: Vec2[] = [
    [R_AP - 0.0008, AP_FRONT_Z - 0.003],
    [R_AP - 0.0008, SCAN_GAP + 0.003],
    [R_AP - 0.0008, SCAN_GAP + 0.0015],
    [R_AP + 0.008, SCAN_GAP],
    [R_AP + 0.008, -SCAN_GAP],
    [R_AP - 0.0008, -SCAN_GAP - 0.0015],
    [R_AP - 0.0008, -SCAN_GAP - 0.003],
    [R_AP - 0.0008, AP_REAR_Z],
  ];
  // Aperture cover: charcoal like the MRI liner (a touch lighter, as CT covers are), so the mouth glow
  // reads deep magenta rather than pastel.
  const apertureMat = ctx.material(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(PALETTE.dark).lerp(new THREE.Color(PALETTE.shellMatte), 0.06),
      roughness: 0.7,
      metalness: 0.05,
      emissive: PALETTE.pink,
      emissiveMap: createApertureGlowTexture(ctx, apertureProfile),
      emissiveIntensity: AP_GLOW * K_REST,
    }),
  );
  // Dished inner ring: a light-grey satin that sets it apart from the glossy outer cover.
  const dishMat = ctx.material(mat.shellMatte.clone());
  dishMat.color.multiplyScalar(0.84);
  // Perforated grilles: a charcoal satin plate, holes cut by alpha test (pitch large enough to stay
  // legible at hero size), dimpled rims from the matching normal map, over a near-black backer.
  const ventMat = ctx.material(mat.shellMatte.clone());
  ventMat.color.multiplyScalar(0.22);
  ventMat.alphaMap = ctx.tiled(ctx.textures.ventAlpha, VENT_TILES, VENT_TILES);
  ventMat.normalMap = ctx.tiled(ctx.textures.ventNormal, VENT_TILES, VENT_TILES);
  ventMat.alphaTest = 0.5;
  // Table pad: neutral charcoal vinyl, lighter than the carbon tabletop so the cradle keeps an edge line.
  const padMat = ctx.material(mat.cushion.clone());
  padMat.color.set(PALETTE.dark).lerp(new THREE.Color(PALETTE.trim), 0.17);
  padMat.sheenColor.set(0x9c9c9e);
  const weave = createWeaveTexture(ctx);
  const carbonMat = ctx.material(
    setSurface(
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(PALETTE.deep).multiplyScalar(0.9),
        map: weave,
        roughnessMap: weave,
        roughness: 0.42,
        metalness: 0,
        clearcoat: 0.8,
        clearcoatRoughness: 0.1,
      }),
      "gloss",
    ),
  );

  /* ── gantry ── */

  const gantry = new THREE.Group();
  gantry.name = "ct-gantry";
  gantry.position.y = TILT_Y;
  gantry.rotation.x = GANTRY_TILT;
  body.add(gantry);
  const iso = new THREE.Group();
  iso.name = "ct-iso";
  iso.position.y = ISO_Y - TILT_Y;
  gantry.add(iso);
  const g = createBatch(ctx);

  // Dished front ring: aperture wall -> lip fillet -> S-curved dish -> roll down into the seam.
  const dishSteps = high ? 7 : 5;
  const dishGeo = loft(
    ctx,
    [
      { s: 0, a: 0, b: 0, z: AP_FRONT_Z - 0.012 },
      ...quarter(fillet, true, (q) => ({ s: 0, a: LIP_F * (1 - Math.cos(q)), b: 0, z: AP_FRONT_Z + LIP_F * Math.sin(q) })),
      ...Array.from({ length: dishSteps }, (_, i): ProfilePoint => {
        const t = (i + 1) / dishSteps;
        return { s: 0, a: LIP_F + (DISH_A - LIP_F) * t, b: 0, z: Z_LIP + (Z_DISH - Z_LIP) * (0.5 - 0.5 * Math.cos(Math.PI * t)) };
      }),
      ...quarter(small, false, (q) => ({ s: 0, a: DISH_A + DISH_F * Math.sin(q), b: 0, z: Z_DISH - DISH_F + DISH_F * Math.cos(q) })),
      { s: 0, a: DISH_A + DISH_F, b: 0, z: Z_DISH - GAP_D },
    ],
    R_AP,
    ringSeg,
  );

  // Outer front cover: inner wall in the seam -> roll -> domed face -> rim fillet -> short side wrap -> back roll.
  const faceSteps = high ? 7 : 5;
  const zIn = Z_RIM + BULGE;
  const outerGeo = loft(
    ctx,
    [
      { s: 0, a: OUTER_A, b: 0, z: Z_DISH - GAP_D },
      ...quarter(small, true, (q) => ({ s: 0, a: OUTER_A + OUTER_F * (1 - Math.cos(q)), b: 0, z: zIn - OUTER_F + OUTER_F * Math.sin(q) })),
      ...Array.from({ length: faceSteps - 1 }, (_, i): ProfilePoint => {
        const s = (i + 1) / faceSteps;
        return { s, a: OUTER_A + OUTER_F, b: -RIM_F, z: faceZ(s) };
      }),
      ...quarter(fillet, true, (q) => ({ s: 1, a: 0, b: -RIM_F + RIM_F * Math.sin(q), z: Z_RIM - RIM_F + RIM_F * Math.cos(q) })),
      { s: 1, a: 0, b: 0, z: Z_RIM - RIM_F - 0.002 },
      { s: 1, a: 0, b: 0, z: FRONT_BACK_Z + SEAM_F + 0.002 },
      ...quarter(small, true, (q) => ({ s: 1, a: 0, b: -SEAM_F + SEAM_F * Math.cos(q), z: FRONT_BACK_Z + SEAM_F - SEAM_F * Math.sin(q) })),
      { s: 1, a: 0, b: -0.04, z: FRONT_BACK_Z },
    ],
    R_AP,
    ringSeg,
  );

  // Side covers: front flange -> roll -> long flat wall -> roll -> rear flange (guards keep the wall flat).
  const sideGeo = loft(
    ctx,
    [
      { s: 1, a: 0, b: -0.04, z: SIDE_FRONT_Z },
      ...quarter(small, true, (q) => ({ s: 1, a: 0, b: SIDE_INSET - SEAM_F + SEAM_F * Math.sin(q), z: SIDE_FRONT_Z - SEAM_F + SEAM_F * Math.cos(q) })),
      { s: 1, a: 0, b: SIDE_INSET, z: SIDE_FRONT_Z - SEAM_F - 0.002 },
      { s: 1, a: 0, b: SIDE_INSET, z: SIDE_BACK_Z + SEAM_F + 0.002 },
      ...quarter(small, true, (q) => ({ s: 1, a: 0, b: SIDE_INSET - SEAM_F + SEAM_F * Math.cos(q), z: SIDE_BACK_Z + SEAM_F - SEAM_F * Math.sin(q) })),
      { s: 1, a: 0, b: -0.04, z: SIDE_BACK_Z },
    ],
    0,
    ringSeg,
  );

  // Rear cover: steps in, runs back, rolls over a 6 cm edge fillet onto a flat panel with a 12 mm crown,
  // then a small roll down into the shadow gap around the flare ring. The wall -> fillet -> panel run is
  // kept apart so the split lines can follow it.
  const panelA = REAR_PANEL_A + REAR_ROLL;
  const rearRun: ProfilePoint[] = [
    { s: 1, a: panelA, b: REAR_INSET, z: REAR_FRONT_Z - SEAM_F - 0.002 },
    ...quarter(fillet + 1, true, (q) => ({ s: 1, a: panelA, b: REAR_INSET - REAR_RR * (1 - Math.cos(q)), z: REAR_RIM_Z - REAR_RR * Math.sin(q) })),
    ...[2 / 3, 1 / 3, 0].map((s): ProfilePoint => ({ s, a: panelA, b: REAR_INSET - REAR_RR, z: REAR_FACE_Z - REAR_CROWN * (1 - s) })),
  ];
  const rearGeo = loft(
    ctx,
    [
      { s: 1, a: 0, b: -0.04, z: REAR_FRONT_Z },
      ...quarter(small, true, (q) => ({ s: 1, a: 0, b: REAR_INSET - SEAM_F + SEAM_F * Math.sin(q), z: REAR_FRONT_Z - SEAM_F + SEAM_F * Math.cos(q) })),
      ...rearRun,
      ...quarter(small, false, (q) => ({ s: 0, a: panelA - REAR_ROLL * Math.sin(q), b: 0, z: REAR_DOME_Z + REAR_ROLL * (1 - Math.cos(q)) })),
      { s: 0, a: REAR_PANEL_A, b: 0, z: REAR_DOME_Z + REAR_GAP_D },
    ],
    R_AP,
    ringSeg,
  );

  // Rear flare ring (light grey, like the front dish): out of the gap, a small roll, then the 10 cm fillet
  // that opens the bore. Its gap floor is dark.
  const flareGeo = loft(
    ctx,
    [
      { s: 0, a: FLARE_A + REAR_ROLL, b: 0, z: REAR_DOME_Z + REAR_GAP_D },
      ...quarter(small, true, (q) => ({ s: 0, a: FLARE_A + REAR_ROLL * Math.cos(q), b: 0, z: FLARE_Z + REAR_ROLL * (1 - Math.sin(q)) })),
      ...quarter(fillet + 1, false, (q) => ({ s: 0, a: FLARE_A * (1 - Math.sin(q)), b: 0, z: FLARE_Z + FLARE_A * (1 - Math.cos(q)) })),
      { s: 0, a: 0, b: 0, z: AP_REAR_Z + 0.012 },
    ],
    R_AP,
    ringSeg,
  );
  const flareSeam = loft(
    ctx,
    [
      { s: 0, a: REAR_PANEL_A + 0.002, b: 0, z: REAR_DOME_Z + REAR_GAP_D - 0.002 },
      { s: 0, a: FLARE_A + REAR_ROLL - 0.002, b: 0, z: REAR_DOME_Z + REAR_GAP_D - 0.002 },
    ],
    R_AP,
    ringSeg,
  );

  // Shadow gaps: dark floors in the two cover seams and in the dish seam.
  const seamFront = loft(ctx, [{ s: 1, a: 0, b: -0.028, z: FRONT_BACK_Z + 0.001 }, { s: 1, a: 0, b: -0.028, z: SIDE_FRONT_Z - 0.001 }], 0, ringSeg);
  const seamRear = loft(ctx, [{ s: 1, a: 0, b: -0.03, z: SIDE_BACK_Z + 0.001 }, { s: 1, a: 0, b: -0.03, z: REAR_FRONT_Z - 0.001 }], 0, ringSeg);
  const dishSeam = loft(
    ctx,
    [
      { s: 0, a: DISH_A + DISH_F - 0.002, b: 0, z: Z_DISH - GAP_D + 0.002 },
      { s: 0, a: OUTER_A + 0.002, b: 0, z: Z_DISH - GAP_D + 0.002 },
    ],
    R_AP,
    ringSeg,
  );

  g.add(mat.shell, outerGeo, sideGeo);
  g.add(dishMat, dishGeo, flareGeo);
  g.add(mat.shellMatte, rearGeo);
  g.add(mat.dark, seamFront, seamRear, dishSeam, flareSeam);

  // The rear cover is split into upper and lower halves at the bore's height (as real rear covers are,
  // for service): a dark split line from the rear seam, over the edge fillet and across the panel.
  for (const side of [1, -1] as const) g.add(mat.dark, profileStrip(ctx, rearRun, R_AP, side, 0.004, 0.0008));

  // Vent grilles on both side covers, read as a molded inset: a satin field on the glossy cover, a
  // near-black backer 3 mm larger (the recess's shadow gap), the perforated charcoal plate on top.
  const ventRows = high ? 14 : 8;
  const ventParts: THREE.BufferGeometry[] = [];
  const grow = (d: number) => ({ ...VENT, hz: VENT.hz + d, hy: VENT.hy + d, r: VENT.r + d });
  for (const side of [1, -1] as const) {
    g.add(mat.shellMatte, sidePatch(ctx, side, grow(0.011), 0.0004, ventRows));
    g.add(mat.rubber, sidePatch(ctx, side, grow(0.003), 0.0008, ventRows));
    ventParts.push(sidePatch(ctx, side, VENT, 0.0014, ventRows));
  }
  // Rear exhaust grille on the lower rear panel, in the same build-up.
  const grilleRows = high ? 6 : 4;
  const grilleCols = high ? 12 : 6;
  g.add(mat.shellMatte, rearPatch(ctx, { ...REAR_GRILLE, hw: REAR_GRILLE.hw + 0.011, hh: REAR_GRILLE.hh + 0.011, r: 0.025 }, 0.0004, grilleRows, grilleCols));
  g.add(mat.rubber, rearPatch(ctx, { ...REAR_GRILLE, hw: REAR_GRILLE.hw + 0.003, hh: REAR_GRILLE.hh + 0.003, r: 0.017 }, 0.0008, grilleRows, grilleCols));
  ventParts.push(rearPatch(ctx, { ...REAR_GRILLE, r: 0.014 }, 0.0014, grilleRows, grilleCols));

  // Aperture cover (charcoal) with the rotating-disc gap deep inside, a dark floor in that gap, the
  // faint scan-plane marker line at the laser plane and the three laser localizer windows.
  const apSeg = seg(ctx, 96, 64);
  const aperture = mesh(lathe(ctx, apertureProfile, apSeg), apertureMat, undefined, [Math.PI / 2, 0, 0]);
  aperture.name = "ct-aperture";
  const discGap = place(
    lathe(
      ctx,
      [
        [R_AP + 0.0072, SCAN_GAP - 0.0005],
        [R_AP + 0.0072, -SCAN_GAP + 0.0005],
      ],
      apSeg,
    ),
    [0, 0, 0],
    [Math.PI / 2, 0, 0],
  );
  const laserLine = place(
    lathe(
      ctx,
      [
        [R_AP - 0.0016, LASER_Z + 0.0015],
        [R_AP - 0.0016, LASER_Z - 0.0015],
      ],
      apSeg,
    ),
    [0, 0, 0],
    [Math.PI / 2, 0, 0],
  );
  g.add(mat.dark, discGap);
  g.add(mat.shellMatte, laserLine);
  g.add(
    mat.screenOff,
    place(roundedBox(ctx, 0.075, 0.012, 0.018, 0.004, 1), [0, R_AP + 0.0025, LASER_Z]),
    place(roundedBox(ctx, 0.012, 0.075, 0.018, 0.004, 1), [R_AP + 0.0025, 0, LASER_Z]),
    place(roundedBox(ctx, 0.012, 0.075, 0.018, 0.004, 1), [-(R_AP + 0.0025), 0, LASER_Z]),
  );

  // Touch panels either side of the aperture, at the MRI's size: landscape tablets in matte charcoal
  // standing proud inside a dark shadow-gap frame, the screen filling most of the face, one satin jog knob
  // below. The bezel tips back 6 degrees toward the operator; the frame and knob follow the cover. No
  // glass layer (the MRI has none, and a clearcoat sheet mirrored the studio lightformers as a white card).
  const plane = (w: number, h: number) => ctx.track(new THREE.PlaneGeometry(w, h));
  const screenParts: THREE.BufferGeometry[] = [];
  for (const phi of [0, Math.PI]) {
    const seat = facePose(phi, 0.5, 0);
    const pose = facePose(phi, 0.5, PANEL.tilt);
    g.add(mat.rubber, place(roundedBox(ctx, PANEL.w + 0.008, PANEL.h + 0.008, 0.016, PANEL.r + 0.004, 1), [0, 0, 0.001 - 0.008], [0, 0, 0], seat));
    g.add(mat.dark, place(roundedBox(ctx, PANEL.w, PANEL.h, PANEL.d, PANEL.r, high ? 2 : 1), [0, 0, PANEL.proud - PANEL.d / 2], [0, 0, 0], pose));
    screenParts.push(place(plane(PANEL.screenW, PANEL.screenH), [0, 0, PANEL.proud + 0.0006], [0, 0, 0], pose));
    const knob = roundedDisc(ctx, PANEL.knobR, PANEL.knobH, 0.006, seg(ctx, 28, 14));
    g.add(mat.trim, place(knob, [0, -(PANEL.h / 2 + 0.016 + PANEL.knobR), -0.003], [Math.PI / 2, 0, 0], seat));
  }

  // Breathing / countdown strip above the aperture: nearly flush, in its own shadow-gap frame.
  const countPose = facePose(Math.PI / 2, 0.45, 0);
  g.add(mat.rubber, place(roundedBox(ctx, COUNT.w + 0.008, COUNT.h + 0.008, 0.016, COUNT.r + 0.004, 1), [0, 0, 0.001 - 0.008], [0, 0, 0], countPose));
  g.add(mat.dark, place(roundedBox(ctx, COUNT.w, COUNT.h, COUNT.d, COUNT.r, 2), [0, 0, COUNT.proud - COUNT.d / 2], [0, 0, 0], countPose));
  const countMat = ctx.material(new THREE.MeshBasicMaterial({ map: createCountdownTexture(ctx), toneMapped: false }));
  countMat.color.setScalar(COUNT_REST);
  const countdown = mesh(place(plane(COUNT.screenW, COUNT.screenH), [0, 0, COUNT.proud + 0.0006], [0, 0, 0], countPose), countMat);
  countdown.name = "ct-countdown";
  countdown.userData.noShadow = true;

  g.flush(iso, "ct-gantry");

  const vents = mergedMesh(ctx, ventParts, ventMat, ["position", "normal", "uv"]);
  vents.name = "ct-vents";
  vents.userData.noShadow = true;
  const screenMat = ctx.material(new THREE.MeshBasicMaterial({ map: createPanelTexture(ctx), toneMapped: false }));
  const screens = mergedMesh(ctx, screenParts, screenMat, ["position", "normal", "uv"]);
  screens.name = "ct-screens";
  screens.userData.noShadow = true;

  // The one accent: a thin neon ring on the lip fillet.
  const ringMesh = mesh(
    // Unlit, half sunk: six tube sides are enough, the budget goes to the lip it sits on.
    ctx.track(new THREE.TorusGeometry(RING_R, RING_TUBE, 6, seg(ctx, 128, 80))),
    mat.neon,
    [0, 0, RING_Z],
  );
  ringMesh.name = "ct-ring";

  // Its soft halo: an additive skin hugging dish, lip and aperture mouth, faded by vertex colors.
  const halo = haloProfile(high ? 4 : 3);
  const haloSegments = seg(ctx, 72, 48);
  const haloGeo = lathe(ctx, halo.points, haloSegments);
  const haloColors = new Float32Array(haloGeo.attributes.position.count * 3);
  for (let i = 0; i <= haloSegments; i++) {
    halo.weights.forEach((wgt, j) => haloColors.fill(wgt, (i * halo.points.length + j) * 3, (i * halo.points.length + j) * 3 + 3));
  }
  haloGeo.setAttribute("color", new THREE.BufferAttribute(haloColors, 3));
  const haloMat = ctx.material(mat.glow.clone());
  haloMat.vertexColors = true;
  haloMat.side = THREE.DoubleSide;
  const haloMesh = mesh(haloGeo, haloMat, undefined, [Math.PI / 2, 0, 0]);
  haloMesh.name = "ct-halo";
  haloMesh.userData.ignoreBounds = true;
  haloMesh.userData.noShadow = true;

  iso.add(aperture, ringMesh, haloMesh, vents, screens, countdown);

  /* ── stand: one inset dark plinth; the covers hide the tilt bearings (floor space) ── */

  const stand = new THREE.Group();
  stand.name = "ct-stand";
  body.add(stand);
  const plinth = mesh(roundedBox(ctx, PLINTH.w, PLINTH.h, PLINTH.d, 0.02, 1), mat.dark, [0, PLINTH.h / 2, PLINTH.z]);
  plinth.name = "ct-plinth";
  stand.add(plinth);

  /* ── patient table (floor space) ── */

  const table = new THREE.Group();
  table.name = "ct-table";
  body.add(table);
  const corner = high ? 8 : 4;
  const rounds = high ? 4 : 2;
  const ts = createBatch(ctx);

  ts.add(mat.dark, place(roundedBox(ctx, 0.66, BASE_H, 1.12, 0.012, 1), [0, BASE_H / 2, PED_Z]));
  // Tapered pedestal: a fixed lower body, the lift shadow gap, the telescoping upper body whose top is as
  // wide as the cradle drive housing, then a thin dark shadow gap under the housing.
  const upperTop = SUPPORT_TOP - SUPPORT_H - 0.008;
  const pedLower = block(ctx, BASE_H - 0.002, 0.4, { hw: 0.27, hd: 0.46, r: 0.09 }, { hw: 0.25, hd: 0.42, r: 0.08 }, 0, 0.014, corner, rounds);
  const liftGap = block(ctx, 0.385, 0.432, { hw: 0.222, hd: 0.37, r: 0.066 }, { hw: 0.222, hd: 0.37, r: 0.066 }, 0, 0, corner, rounds);
  const pedUpper = block(ctx, 0.418, upperTop, { hw: 0.236, hd: 0.39, r: 0.07 }, { hw: SUPPORT_HALF, hd: 0.34, r: 0.06 }, 0.012, 0.006, corner, rounds);
  const neckGap = block(
    ctx,
    upperTop - 0.006,
    SUPPORT_TOP - SUPPORT_H + 0.006,
    { hw: SUPPORT_HALF - 0.012, hd: 0.32, r: 0.05 },
    { hw: SUPPORT_HALF - 0.012, hd: 0.32, r: 0.05 },
    0,
    0,
    corner,
    rounds,
  );
  for (const part of [pedLower, liftGap, pedUpper, neckGap]) part.translate(0, 0, PED_Z);
  ts.add(mat.shell, pedLower, pedUpper);
  ts.add(mat.dark, liftGap, neckGap);

  // Cradle drive housing: a wide shell block under the whole tabletop run, its head end chamfered up at
  // 35 degrees. Side profile (x = world z, y = world y) extruded across the width; the bevel adds sb all round.
  const sb = 0.01;
  const supBottom = SUPPORT_TOP - SUPPORT_H;
  const nose = 0.032;
  const supportOutline = roundedOutline(
    [
      [SUPPORT_FOOT_Z - sb, supBottom + sb],
      [SUPPORT_FOOT_Z - sb, SUPPORT_TOP - sb],
      [SUPPORT_HEAD_Z + sb, SUPPORT_TOP - sb],
      [SUPPORT_HEAD_Z + sb, SUPPORT_TOP - nose],
      [SUPPORT_HEAD_Z + sb + (SUPPORT_H - nose - sb) / Math.tan(35 * DEG), supBottom + sb],
    ],
    [0.012, 0.012, 0.012, 0.02, 0.04],
    high ? 6 : 3,
  );
  const support = smoothExtrude(extrude(ctx, supportOutline, 2 * SUPPORT_HALF - 2 * sb, sb));
  support.rotateY(-Math.PI / 2); // shape x -> world z, extrusion -> world -x
  support.translate(SUPPORT_HALF - sb, 0, 0);
  ts.add(mat.shell, support);
  // Two dark slide rails on the housing that the tabletop rides on (they fill its 7 mm shadow gap).
  const railLen = SUPPORT_FOOT_Z - SUPPORT_HEAD_Z - 0.14;
  for (const side of [1, -1]) {
    ts.add(mat.dark, place(roundedBox(ctx, 0.03, 0.012, railLen, 0.004, 1), [side * 0.12, SUPPORT_TOP + 0.002, SUPPORT_HEAD_Z + 0.1 + railLen / 2]));
  }
  // Foot switch: two pedals each side of the base plate.
  for (const side of [1, -1]) {
    for (const dz of [-0.33, -0.18]) {
      ts.add(mat.rubber, place(roundedBox(ctx, 0.075, 0.032, 0.11, 0.01, 1), [side * 0.355, 0.026, PED_Z + dz]));
    }
  }
  ts.flush(table, "ct-table");

  const cradle = new THREE.Group();
  cradle.name = "ct-cradle";
  table.add(cradle);
  const cr = createBatch(ctx);

  // Carbon tabletop: plan outline narrowing at the head end, extruded with a rounded bevel (wide enough
  // for the clearcoat to draw an edge line), bent into a shallow trough.
  const tb = 0.012;
  const topOutline = roundedOutline(
    [
      [-(TOP_HEAD_HALF - tb), tb],
      [TOP_HEAD_HALF - tb, tb],
      [TOP_HEAD_HALF - tb, 0.22],
      [TOP_HALF - tb, 0.72],
      [TOP_HALF - tb, CRADLE_LEN - tb],
      [-(TOP_HALF - tb), CRADLE_LEN - tb],
      [-(TOP_HALF - tb), 0.72],
      [-(TOP_HEAD_HALF - tb), 0.22],
    ],
    [0.045, 0.045, 0.2, 0.2, 0.05, 0.05, 0.2, 0.2],
    high ? 8 : 4,
  );
  const top = extrude(ctx, topOutline, TOP_T - 2 * tb, tb);
  top.rotateX(Math.PI / 2);
  top.translate(0, TOP_Y - tb, CRADLE_HEAD_Z);
  trough(top);
  smoothExtrude(top);
  weaveUv(top, slabWeave);
  cr.add(carbonMat, top);

  // Head holder: a carbon U trough at the gantry end with a cushion insert.
  const ro = 0.13;
  const ri = 0.112;
  const hb = 0.004;
  const ht0 = Math.PI + 0.5;
  const ht1 = 2 * Math.PI - 0.5;
  const hSteps = seg(ctx, 28, 14);
  const holderOutline: Vec2[] = [
    ...Array.from({ length: hSteps + 1 }, (_, i): Vec2 => {
      const th = ht0 + ((ht1 - ht0) * i) / hSteps;
      return [(ro - hb) * Math.cos(th), (ro - hb) * Math.sin(th)];
    }),
    ...Array.from({ length: hSteps + 1 }, (_, i): Vec2 => {
      const th = ht1 - ((ht1 - ht0) * i) / hSteps;
      return [(ri + hb) * Math.cos(th), (ri + hb) * Math.sin(th)];
    }),
  ];
  const holderY = TOP_Y + ro - 0.003;
  const holder = smoothExtrude(extrude(ctx, holderOutline, 0.26 - 2 * hb, hb));
  weaveUv(holder, troughWeave((ro + ri) / 2));
  holder.translate(0, holderY, CRADLE_HEAD_Z + 0.02 + hb);
  cr.add(carbonMat, holder);
  const cushionOutline: Vec2[] = Array.from({ length: hSteps + 1 }, (_, i): Vec2 => {
    const th = Math.PI + 0.75 + ((Math.PI - 1.5) * i) / hSteps;
    return [(ri - 0.008) * Math.cos(th), (ri - 0.008) * Math.sin(th)];
  });
  const headPad = smoothExtrude(extrude(ctx, cushionOutline, 0.22, 0.006));
  headPad.translate(0, holderY, CRADLE_HEAD_Z + 0.04);
  cr.add(padMat, headPad);

  // Mattress pad in two segments with a 5 mm seam, following the trough: a narrower shoulder segment where
  // the tabletop tapers, then the body segment to just short of the foot end.
  const padT = 0.035;
  const padY = TOP_Y + padT / 2 + 0.0008;
  const padSegments: Array<{ w: number; z0: number; z1: number }> = [
    { w: 0.34, z0: 0.32, z1: 0.92 },
    { w: 0.4, z0: 0.925, z1: CRADLE_LEN - 0.05 },
  ];
  for (const { w, z0, z1 } of padSegments) {
    const pad = place(roundedBox(ctx, w, padT, z1 - z0, 0.0175, high ? 3 : 2), [0, padY, CRADLE_HEAD_Z + (z0 + z1) / 2]);
    trough(pad);
    cr.add(padMat, pad);
  }

  // Accessory side rails along the foot half, outside the scan range as on real CT cradles: black
  // anodized bars standing 6 mm off the tabletop edge on standoffs (dark, so they read as hardware on the
  // carbon edge rather than a light line that stops mid-table).
  const railY = TOP_Y - TOP_T / 2 + TOP_DISH;
  const railZ0 = CRADLE_HEAD_Z + 1.15;
  const railZ1 = CRADLE_END_Z - 0.06;
  for (const side of [1, -1]) {
    cr.add(mat.dark, place(roundedBox(ctx, 0.008, 0.02, railZ1 - railZ0, 0.003, 1), [side * (TOP_HALF + 0.01), railY, (railZ0 + railZ1) / 2]));
    for (let i = 0; i < 4; i++) {
      const z = railZ0 + 0.06 + ((railZ1 - railZ0 - 0.12) * i) / 3;
      cr.add(mat.dark, place(ctx.track(new THREE.BoxGeometry(0.01, 0.012, 0.022)), [side * (TOP_HALF + 0.002), railY, z]));
    }
  }
  cr.flush(cradle, "ct-cradle", new Set([carbonMat]));

  /* ── idle animation ── */

  const neonBright = new THREE.Color(PALETTE.pink);
  const neonDim = neonBright.clone().multiplyScalar(0.1);
  const glide = { offset: 0, hold: -1 };
  const last = { k: Number.NaN, offset: Number.NaN, count: Number.NaN, halo: Number.NaN };

  /** Cradle loop at time t: offset along Z (negative = into the aperture), hold progress 0–1 or -1. */
  const glideAt = (t: number) => {
    const ease = (u: number) => 0.5 - 0.5 * Math.cos(Math.PI * u);
    let c = t % GLIDE_PERIOD;
    if (c < 0) c += GLIDE_PERIOD;
    glide.hold = -1;
    if (c < GLIDE_HOLD_OUT) {
      glide.offset = 0;
      return glide;
    }
    c -= GLIDE_HOLD_OUT;
    if (c < GLIDE_IN) {
      glide.offset = -GLIDE_DISTANCE * ease(c / GLIDE_IN);
      return glide;
    }
    c -= GLIDE_IN;
    if (c < GLIDE_HOLD_IN) {
      glide.offset = -GLIDE_DISTANCE;
      glide.hold = c / GLIDE_HOLD_IN;
      return glide;
    }
    c -= GLIDE_HOLD_IN;
    glide.offset = -GLIDE_DISTANCE * (1 - ease(Math.min(1, c / GLIDE_OUT)));
    return glide;
  };

  const applyPose = (k: number, offset: number, count: number, presence: number): boolean => {
    const haloOpacity = (HALO_BASE + HALO_RANGE * k) * presence;
    mat.neon.color.lerpColors(neonDim, neonBright, k);
    haloMat.opacity = haloOpacity;
    apertureMat.emissiveIntensity = AP_GLOW * k;
    cradle.position.z = offset;
    countMat.color.setScalar(count);
    const changed = k !== last.k || offset !== last.offset || count !== last.count || haloOpacity !== last.halo;
    last.k = k;
    last.offset = offset;
    last.count = count;
    last.halo = haloOpacity;
    return changed;
  };

  // Rest pose until the first update.
  applyPose(K_REST, 0, COUNT_REST, 1);

  return {
    id: "ct",
    root,
    displayYaw: DISPLAY_YAW,
    update(t, _dt, motion, presence) {
      if (presence <= 0) return false;
      const m = THREE.MathUtils.clamp(motion, 0, 1);
      const breath = 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / BREATH_PERIOD);
      const k = K_REST + (K_MIN + (1 - K_MIN) * breath - K_REST) * m;
      const gl = glideAt(t);
      // One soft beat per second while the cradle holds inside (the breath-hold countdown).
      const beat = gl.hold >= 0 ? 0.5 - 0.5 * Math.cos(2 * Math.PI * gl.hold * GLIDE_HOLD_IN) : 0;
      const changed = applyPose(k, gl.offset * m, COUNT_REST + COUNT_RANGE * beat * m, THREE.MathUtils.clamp(presence, 0, 1));
      return m > 0 || changed;
    },
  };
};
