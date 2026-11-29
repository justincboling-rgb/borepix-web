import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { PALETTE, extrude, lathe, mesh, roundedBox, seg } from "../kit";
import type { MachineBuildContext, MachineBuilder } from "../types";

/**
 * Procedural closed-bore 70 cm clinical MRI scanner (generic 1.5T/3T wide-bore), intact product-shot pose.
 * Spec: research/machine-anatomy.md section 1 (dimensions in meters) and the builder rules in ../types.ts.
 *
 * Frame: Y up, bore axis along Z, front face and patient table toward +Z, isocenter 1.10 m above the
 * floor. The content is shifted in Z so the origin sits on the floor under the bounding-box center.
 *
 *   root
 *   └─ body                    Z offset that centers the bounding box on the origin
 *       ├─ gantry              pivot at the isocenter (0, 1.10, 0)
 *       │   shell              squircle front shroud + side covers (white clearcoat, merged)
 *       │   trim               seam band, rear plate, jog wheels (satin, merged)
 *       │   dark               plinth, panel bezels, laser window (charcoal, merged)
 *       │   liner              flared bore liner, emissive gradient near the mouth (own material)
 *       │   ring *             thin neon torus on the bore lip: the one accent
 *       │   halo *             additive skin over face, lip and bore mouth, vertex-color falloff (ignoreBounds)
 *       │   screens            two abstract control screens, static texture (own material)
 *       │   panelL / panelR    progressBar * (scales in x)
 *       └─ table               floor
 *           pedestal (white), pedestal plinth (dark)
 *           └─ lift            y = 0.78 (top of the pedestal)
 *               frame          satin rail, static
 *               └─ cradleSlide *  z glide
 *                   cradle + head-coil arch (white), pad + coil base (dark)
 *
 * (*) animated in update(): the bore light breathes, the cradle glides a few centimeters in and out on a
 * long loop, and the screens' progress bars fill while the cradle holds inside.
 */

type Vec2 = readonly [number, number];
type Vec3 = readonly [number, number, number];

/* ───────────── dimensions (meters) ───────────── */

const ISO_Y = 1.1;

/**
 * Front shroud outline: superellipse |x/a|^n + |(y - cy)/b|^n = 1 in gantry space (isocenter at the
 * origin). 2.24 m wide, top at 2.16 m and bottom 0.10 m above the floor.
 */
const FACE = { cy: 0.03, a: 1.12, b: 1.03, n: 4 } as const;
/** Front plane of the shroud at its outer rim; the face domes forward by FACE_BULGE toward the bore. */
const FACE_Z = 0.835;
const FACE_BULGE = 0.025;
const FACE_BACK_Z = 0.66;
/** Radius of the bore mouth wall and the fillets that roll the face into it and around the rim. */
const LIP_R = 0.48;
const LIP_FILLET = 0.05;
const RIM_FILLET = 0.08;

/** Offsets of the layered covers from the face outline, along its normal (negative = inward). */
const SEAM_OFFSET = -0.03;
const BODY_OFFSET = -0.055;
const REAR_OFFSET = -0.12;
const BODY_BACK_Z = -0.72;
const REAR_Z = -0.86;
/** Rear opening radius of the rear plate (the liner's back flare tucks just inside it). */
const REAR_R = 0.44;

/** Bore liner profile (radius, z), front to back: 70 cm tunnel with flared ends. */
const LINER_PROFILE: readonly Vec2[] = [
  [0.476, 0.805],
  [0.462, 0.745],
  [0.43, 0.68],
  [0.395, 0.62],
  [0.366, 0.56],
  [0.352, 0.5],
  [0.35, 0.44],
  [0.35, -0.44],
  [0.352, -0.5],
  [0.366, -0.58],
  [0.39, -0.68],
  [0.418, -0.78],
  [0.437, -0.86],
];

/** Neon ring: sits on the lip fillet at 45 degrees, half sunk into the white cover. */
const RING_R = LIP_R + LIP_FILLET * (1 - Math.SQRT1_2);
const RING_Z = FACE_Z + FACE_BULGE - LIP_FILLET + LIP_FILLET * Math.SQRT1_2;
const RING_TUBE = 0.0095;

/** Patient table (table space = floor space). */
const LIFT_Y = 0.78;
const CRADLE_HEAD_Z = 0.9;
const CRADLE_LENGTH = 2.11;
const CRADLE_END_Z = CRADLE_HEAD_Z + CRADLE_LENGTH;

/** Z shift that puts the origin under the center of the machine's footprint (rear plate to cradle end). */
const CENTER_Z = (REAR_Z + CRADLE_END_Z) / 2;

/* ───────────── idle animation ───────────── */

/** Breathing of the bore light: k in [0.65, 1] over a slow sine; K_REST is the reduced-motion pose. */
const BREATH_PERIOD = 6;
const K_MIN = 0.65;
const K_REST = 0.9;
/** Halo opacity = (HALO_BASE + HALO_RANGE * k) * presence; its vertex colors carry the falloff. */
const HALO_BASE = 0.15;
const HALO_RANGE = 0.3;
/** Gap between the halo skin and the surfaces it hugs. */
const HALO_GAP = 0.003;
/** Peak emissive intensity of the liner's mouth glow at k = 1. */
const LINER_GLOW = 0.3;

/** Cradle loop: hold out, glide in, hold in (progress bar fills), glide out. Seconds. */
const GLIDE_HOLD_OUT = 3;
const GLIDE_IN = 4;
const GLIDE_HOLD_IN = 5;
const GLIDE_OUT = 4;
const GLIDE_PERIOD = GLIDE_HOLD_OUT + GLIDE_IN + GLIDE_HOLD_IN + GLIDE_OUT;
const GLIDE_DISTANCE = 0.08;
/** Progress bar fill shown in the rest pose. */
const BAR_REST = 0.62;

/** Display yaw from machine-anatomy.md section 4: face and right side cover toward camera, table toward camera-left. */
const DISPLAY_YAW = { landscape: THREE.MathUtils.degToRad(-35), portrait: THREE.MathUtils.degToRad(-15) };

/* ───────────── squircle loft ───────────── */

type ContourPoint = { x: number; y: number; nx: number; ny: number };

/** Point on the face superellipse at polar angle phi (about its own center), with its outward unit normal. */
function squircle(phi: number): ContourPoint {
  const { a, b, n, cy } = FACE;
  const c = Math.cos(phi);
  const s = Math.sin(phi);
  const r = Math.pow(Math.pow(Math.abs(c) / a, n) + Math.pow(Math.abs(s) / b, n), -1 / n);
  const x = r * c;
  const y = r * s;
  // Gradient of |x/a|^n + |y/b|^n (constant factor n dropped).
  const gx = (Math.sign(x) * Math.pow(Math.abs(x) / a, n - 1)) / a;
  const gy = (Math.sign(y) * Math.pow(Math.abs(y) / b, n - 1)) / b;
  const len = Math.hypot(gx, gy);
  return { x, y: y + cy, nx: gx / len, ny: gy / len };
}

/**
 * One cross-section sample. For every polar angle phi it maps to
 *   XY = (1 - s) * (I + a * nI) + s * (O + b * nO),  Z = z
 * where I is on the circle of radius `innerR` around the isocenter (outward normal nI) and O is on the face
 * superellipse (outward normal nO). s = 0 rides the bore opening, s = 1 the outer contour.
 */
type ProfilePoint = { s: number; a: number; b: number; z: number };

/**
 * Sweeps a profile all the way around the bore axis into a closed, smooth, indexed surface. Triangles face
 * to the left of the profile direction when walking with increasing phi: a profile that runs front to back
 * on the outside faces outward, one that runs outward across the front faces +Z, and one that runs forward
 * inside an opening faces the axis.
 */
function loft(
  ctx: MachineBuildContext,
  profile: readonly ProfilePoint[],
  innerR: number,
  segments: number,
): THREE.BufferGeometry {
  const m = profile.length;
  const positions = new Float32Array(segments * m * 3);
  for (let j = 0; j < segments; j++) {
    const phi = (j / segments) * Math.PI * 2;
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    const o = squircle(phi);
    for (let k = 0; k < m; k++) {
      const p = profile[k];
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
function quarter(steps: number, includeStart: boolean, f: (angle: number) => ProfilePoint): ProfilePoint[] {
  const out: ProfilePoint[] = [];
  for (let i = includeStart ? 0 : 1; i <= steps; i++) out.push(f((i / steps) * (Math.PI / 2)));
  return out;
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
 * `keep` are dropped so lofts, primitives and extrusions can merge; indexed parts are expanded when any
 * part is non-indexed. Falls back to separate meshes if three refuses the merge.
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

/* ───────────── textures (DataTexture: no DOM needed) ───────────── */

/** Linear emissive strength along the bore: bright at the mouth, faint in the tunnel, a little at the rear. */
function linerGlowAt(z: number): number {
  const front = Math.exp(-(LINER_PROFILE[0][1] - z) / 0.14);
  const rear = 0.25 * Math.exp(-(z - LINER_PROFILE[LINER_PROFILE.length - 1][1]) / 0.12);
  return Math.min(1, 0.04 + 0.96 * front + rear);
}

/**
 * Halo skin profile (radius, z) and per-point glow weight: it runs HALO_GAP off the surfaces from the face,
 * over the lip fillet and a few centimeters into the liner, peaking at the neon ring and fading to zero at
 * both ends, so the additive glow reads as light spilling onto the cover and into the bore.
 */
function haloProfile(steps: number): { points: Vec2[]; weights: number[] } {
  const points: Vec2[] = [];
  const zLip = FACE_Z + FACE_BULGE;
  const faceEdge = LIP_R + LIP_FILLET;
  const faceOuter = 0.66;
  for (let i = 0; i < steps; i++) {
    const r = faceOuter - (faceOuter - faceEdge) * (i / steps);
    // Same dome as the shroud, with s measured over a typical face span.
    const s = (r - faceEdge) / 0.55;
    points.push([r, FACE_Z + FACE_BULGE * 0.5 * (1 + Math.cos(Math.PI * s)) + HALO_GAP]);
  }
  const lip = LIP_FILLET + HALO_GAP;
  let ringIndex = 0;
  for (let i = 0; i <= steps; i++) {
    const q = (i / steps) * (Math.PI / 2);
    if (q <= Math.PI / 4) ringIndex = points.length;
    points.push([faceEdge - lip * Math.sin(q), zLip - LIP_FILLET + lip * Math.cos(q)]);
  }
  for (const [r, z] of LINER_PROFILE.slice(0, 3)) points.push([r - HALO_GAP, z]);

  // Arc length from the ring, then a gaussian falloff (tighter on the face than into the bore).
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

/** 1 x 64 linear gradient indexed by the lathe's v coordinate (v = profile point index / (count - 1)). */
function createLinerGlowTexture(ctx: MachineBuildContext): THREE.DataTexture {
  const height = 64;
  const last = LINER_PROFILE.length - 1;
  const data = new Uint8Array(height * 4);
  for (let h = 0; h < height; h++) {
    const f = ((h + 0.5) / height) * last;
    const i0 = Math.min(last - 1, Math.floor(f));
    const z = THREE.MathUtils.lerp(LINER_PROFILE[i0][1], LINER_PROFILE[i0 + 1][1], f - i0);
    const v = Math.round(linerGlowAt(z) * 255);
    data.set([v, v, v, 255], h * 4);
  }
  const texture = new THREE.DataTexture(data, 1, height, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return ctx.track(texture);
}

const SCREEN_PX = { w: 128, h: 80 } as const;
/** Progress track on the screen, in texture pixels (x0, y0, x1, y1), y down from the top. */
const SCREEN_TRACK = [12, 64, 116, 67] as const;

/** Abstract control-screen UI: a header line, a bore glyph tile, list rows and a progress track. No text. */
function createScreenTexture(ctx: MachineBuildContext): THREE.DataTexture {
  const { w, h } = SCREEN_PX;
  const data = new Uint8Array(w * h * 4);
  const blend = (x: number, y: number, hex: number, alpha: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h || alpha <= 0) return;
    // Row 0 of a DataTexture is the bottom of the image, so flip y.
    const i = ((h - 1 - y) * w + x) * 4;
    const rgb = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
    for (let c = 0; c < 3; c++) data[i + c] = Math.round(data[i + c] + (rgb[c] - data[i + c]) * alpha);
    data[i + 3] = 255;
  };
  const rect = (x0: number, y0: number, x1: number, y1: number, hex: number, alpha = 1) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) blend(x, y, hex, alpha);
  };

  rect(0, 0, w, h, PALETTE.deep);
  // Header line and two status pips.
  rect(8, 6, 58, 9, PALETTE.trim, 0.7);
  rect(102, 6, 108, 9, PALETTE.trim, 0.5);
  rect(111, 6, 120, 9, PALETTE.shell, 0.8);
  // Left tile: a ring with a bar through it (bore and table), anti-aliased.
  rect(8, 15, 56, 57, PALETTE.dark);
  for (let y = 15; y < 57; y++) {
    for (let x = 8; x < 56; x++) {
      const d = Math.hypot(x + 0.5 - 32, y + 0.5 - 36);
      blend(x, y, PALETTE.shell, 0.85 * THREE.MathUtils.clamp(1.5 - Math.abs(d - 12), 0, 1));
    }
  }
  rect(16, 41, 48, 43, PALETTE.trim, 0.8);
  // Right column: four list rows, the first one selected.
  const lengths = [40, 28, 34, 22];
  lengths.forEach((len, row) => {
    const y = 16 + row * 11;
    rect(62, y, 68, y + 6, row === 0 ? PALETTE.shell : PALETTE.trim, row === 0 ? 0.9 : 0.55);
    rect(72, y + 1, 72 + len, y + 5, PALETTE.trim, row === 0 ? 0.55 : 0.3);
  });
  // Progress track; the live bar is a separate mesh scaled in update().
  rect(SCREEN_TRACK[0], SCREEN_TRACK[1], SCREEN_TRACK[2], SCREEN_TRACK[3], PALETTE.dark);

  const texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return ctx.track(texture);
}

/* ───────────── builder ───────────── */

export const buildMri: MachineBuilder = (ctx) => {
  const mat = ctx.materials;
  const high = ctx.quality === "high";
  const ring = seg(ctx, 128, 64);
  const fillet = high ? 6 : 3;

  const root = new THREE.Group();
  root.name = "mri";
  const body = new THREE.Group();
  body.name = "mri-body";
  body.position.z = -CENTER_Z;
  root.add(body);

  /* ── gantry (pivot at the isocenter) ── */

  const gantry = new THREE.Group();
  gantry.name = "mri-gantry";
  gantry.position.y = ISO_Y;
  body.add(gantry);
  /** Floor height to gantry space. */
  const gy = (y: number) => y - ISO_Y;

  // Front shroud: bore wall -> lip fillet -> domed face -> rim fillet -> side wall -> back lip.
  const zLip = FACE_Z + FACE_BULGE;
  const faceSteps = high ? 8 : 4;
  const backFillet = 0.02;
  const faceProfile: ProfilePoint[] = [
    { s: 0, a: 0, b: 0, z: zLip - LIP_FILLET - 0.06 },
    ...quarter(fillet, true, (q) => ({
      s: 0,
      a: LIP_FILLET * (1 - Math.cos(q)),
      b: 0,
      z: zLip - LIP_FILLET + LIP_FILLET * Math.sin(q),
    })),
    ...Array.from({ length: faceSteps - 1 }, (_, i): ProfilePoint => {
      const s = (i + 1) / faceSteps;
      return { s, a: LIP_FILLET, b: -RIM_FILLET, z: FACE_Z + FACE_BULGE * 0.5 * (1 + Math.cos(Math.PI * s)) };
    }),
    ...quarter(fillet, true, (q) => ({
      s: 1,
      a: 0,
      b: -RIM_FILLET + RIM_FILLET * Math.sin(q),
      z: FACE_Z - RIM_FILLET + RIM_FILLET * Math.cos(q),
    })),
    { s: 1, a: 0, b: 0, z: FACE_BACK_Z + backFillet },
    ...quarter(high ? 3 : 2, false, (q) => ({
      s: 1,
      a: 0,
      b: -backFillet + backFillet * Math.cos(q),
      z: FACE_BACK_Z + backFillet - backFillet * Math.sin(q),
    })),
    { s: 1, a: 0, b: -0.065, z: FACE_BACK_Z },
  ];
  const faceGeo = loft(ctx, faceProfile, LIP_R, ring);

  // Side covers: one skin from behind the seam band to a rounded rear edge that turns in toward the rear plate.
  const bodyFillet = 0.06;
  const bodyGeo = loft(
    ctx,
    [
      { s: 1, a: 0, b: BODY_OFFSET, z: 0.645 },
      { s: 1, a: 0, b: BODY_OFFSET, z: BODY_BACK_Z + bodyFillet },
      ...quarter(fillet - 1, false, (q) => ({
        s: 1,
        a: 0,
        b: BODY_OFFSET - bodyFillet + bodyFillet * Math.cos(q),
        z: BODY_BACK_Z + bodyFillet - bodyFillet * Math.sin(q),
      })),
      { s: 1, a: 0, b: REAR_OFFSET - 0.03, z: BODY_BACK_Z },
    ],
    0,
    ring,
  );

  // Seam band: a thin satin strip in the step between the shroud and the side covers.
  const seamGeo = loft(
    ctx,
    [
      { s: 1, a: 0, b: SEAM_OFFSET - 0.03, z: 0.662 },
      { s: 1, a: 0, b: SEAM_OFFSET, z: 0.66 },
      { s: 1, a: 0, b: SEAM_OFFSET, z: 0.632 },
      { s: 1, a: 0, b: SEAM_OFFSET - 0.03, z: 0.63 },
    ],
    0,
    ring,
  );

  // Rear plate: satin, smaller outline, closed back face with the rear bore opening.
  const rearFillet = 0.035;
  const rearInnerFillet = 0.025;
  const rearGeo = loft(
    ctx,
    [
      { s: 1, a: 0, b: REAR_OFFSET, z: -0.7 },
      { s: 1, a: 0, b: REAR_OFFSET, z: REAR_Z + rearFillet },
      ...quarter(high ? 4 : 2, false, (q) => ({
        s: 1,
        a: 0,
        b: REAR_OFFSET - rearFillet * (1 - Math.cos(q)),
        z: REAR_Z + rearFillet - rearFillet * Math.sin(q),
      })),
      ...quarter(high ? 4 : 2, true, (q) => ({
        s: 0,
        a: rearInnerFillet * (1 - Math.sin(q)),
        b: 0,
        z: REAR_Z + rearInnerFillet - rearInnerFillet * Math.cos(q),
      })),
      { s: 0, a: 0, b: 0, z: -0.78 },
    ],
    REAR_R,
    ring,
  );

  // Control panels: two tilted tablets either side of the bore. Bezels are deep enough to stay seated on
  // the domed face; the screens share one texture and the progress bars animate on their own.
  const panelSpecs = [-1, 1].map((side) => {
    const group = new THREE.Group();
    group.name = side < 0 ? "mri-panel-left" : "mri-panel-right";
    group.position.set(side * 0.7, 0.02, 0.8605);
    group.rotation.set(THREE.MathUtils.degToRad(-8), 0, 0);
    group.updateMatrix();
    return { side, group };
  });
  const bezelDepth = 0.05;
  const screenW = 0.205;
  const screenH = 0.128;
  const screenZ = bezelDepth / 2 + 0.0008;

  const darkParts: THREE.BufferGeometry[] = [
    // Plinth: inset dark base so the white covers read as floating.
    place(roundedBox(ctx, 1.3, 0.17, 1.4, 0.02, high ? 2 : 1), [0, gy(0.085), -0.05]),
    // Laser localizer window above the bore.
    place(roundedBox(ctx, 0.18, 0.014, 0.012, 0.004, 1), [0, 0.62, 0.8596]),
  ];
  const trimParts: THREE.BufferGeometry[] = [seamGeo, rearGeo];
  const screenParts: THREE.BufferGeometry[] = [];
  for (const { side, group } of panelSpecs) {
    darkParts.push(place(roundedBox(ctx, 0.24, 0.16, bezelDepth, 0.012, high ? 2 : 1), [0, 0, 0], [0, 0, 0], group.matrix));
    screenParts.push(place(ctx.track(new THREE.PlaneGeometry(screenW, screenH)), [0, 0, screenZ], [0, 0, 0], group.matrix));
    const jog = ctx.track(new THREE.CylinderGeometry(0.032, 0.032, 0.03, seg(ctx, 28, 14)));
    trimParts.push(place(jog, [side * 0.7, -0.13, 0.866], [Math.PI / 2, 0, 0]));
  }

  const shellMesh = mergedMesh(ctx, [faceGeo, bodyGeo], mat.shell);
  shellMesh.name = "mri-shell";
  const trimMesh = mergedMesh(ctx, trimParts, mat.trim);
  trimMesh.name = "mri-trim";
  const darkMesh = mergedMesh(ctx, darkParts, mat.dark);
  darkMesh.name = "mri-dark";

  // Bore liner: lathe around +Y turned onto Z. Profile runs front to back, so its faces point at the axis.
  const linerGlow = createLinerGlowTexture(ctx);
  const linerMat = ctx.material(
    new THREE.MeshStandardMaterial({
      color: PALETTE.dark,
      roughness: 0.72,
      metalness: 0.05,
      emissive: PALETTE.pink,
      emissiveMap: linerGlow,
      emissiveIntensity: LINER_GLOW * K_REST,
    }),
  );
  const liner = mesh(lathe(ctx, LINER_PROFILE, seg(ctx, 96, 48)), linerMat, undefined, [Math.PI / 2, 0, 0]);
  liner.name = "mri-liner";

  // The one accent: a thin neon ring on the bore lip.
  const ringMesh = mesh(
    ctx.track(new THREE.TorusGeometry(RING_R, RING_TUBE, seg(ctx, 10, 6), seg(ctx, 160, 80))),
    mat.neon,
    [0, 0, RING_Z],
  );
  ringMesh.name = "mri-ring";

  // Its soft halo: an additive skin hugging the face, lip and bore mouth, faded by vertex colors. It uses
  // its own copy of the glow material (vertex colors on, both sides) so the shared one stays untouched.
  const halo = haloProfile(high ? 8 : 4);
  const haloSegments = seg(ctx, 128, 64);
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
  haloMesh.name = "mri-halo";
  haloMesh.userData.ignoreBounds = true;

  // Screens: unlit, not tone mapped, so the abstract UI reads at its palette values.
  const screenMat = ctx.material(new THREE.MeshBasicMaterial({ map: createScreenTexture(ctx), toneMapped: false }));
  const screens = mergedMesh(ctx, screenParts, screenMat, ["position", "normal", "uv"]);
  screens.name = "mri-screens";

  // Progress bars: a plane whose left edge sits at the origin, so scaling x fills it from the left.
  const toPlane = (px: number, py: number): [number, number] => [
    (px / SCREEN_PX.w - 0.5) * screenW,
    (0.5 - py / SCREEN_PX.h) * screenH,
  ];
  const [trackX0, trackY0] = toPlane(SCREEN_TRACK[0], SCREEN_TRACK[1]);
  const [trackX1, trackY1] = toPlane(SCREEN_TRACK[2], SCREEN_TRACK[3]);
  const barLength = trackX1 - trackX0;
  const barGeo = ctx.track(new THREE.PlaneGeometry(barLength, trackY0 - trackY1));
  barGeo.translate(barLength / 2, 0, 0);
  const barMat = ctx.material(
    new THREE.MeshBasicMaterial({ color: new THREE.Color(PALETTE.shell).multiplyScalar(0.75), toneMapped: false }),
  );
  const bars = panelSpecs.map(({ group }) => {
    const bar = mesh(barGeo, barMat, [trackX0, (trackY0 + trackY1) / 2, screenZ + 0.0008]);
    bar.name = "mri-progress";
    group.add(bar);
    return bar;
  });

  gantry.add(shellMesh, trimMesh, darkMesh, liner, ringMesh, haloMesh, screens, ...panelSpecs.map((p) => p.group));

  /* ── patient table ── */

  const table = new THREE.Group();
  table.name = "mri-table";
  body.add(table);

  // Pedestal: side profile (x = table z, y = height) that leans toward the gantry, extruded across the
  // table width; the bevel adds 0.02 all round (top meets the frame at 0.78, bottom sinks into the plinth).
  const pedWidth = 0.5;
  const pedBevel = 0.02;
  const pedOutline = roundedOutline(
    [
      [1.28, 0.06],
      [2.32, 0.06],
      [2.42, 0.76],
      [1.02, 0.76],
    ],
    [0.03, 0.03, 0.08, 0.12],
    high ? 8 : 4,
  );
  const pedGeo = extrude(ctx, pedOutline, pedWidth - 2 * pedBevel, pedBevel);
  pedGeo.rotateY(-Math.PI / 2); // shape x -> world z, extrusion -> world -x
  pedGeo.translate((pedWidth - 2 * pedBevel) / 2, 0, 0);
  const pedestal = mesh(pedGeo, mat.shell);
  pedestal.name = "mri-pedestal";
  const pedPlinth = mesh(roundedBox(ctx, 0.62, 0.06, 1.3, 0.015, high ? 2 : 1), mat.dark, [0, 0.03, 1.8]);
  pedPlinth.name = "mri-pedestal-plinth";
  table.add(pedestal, pedPlinth);

  const lift = new THREE.Group();
  lift.name = "mri-lift";
  lift.position.y = LIFT_Y;
  table.add(lift);

  const frame = mesh(roundedBox(ctx, 0.58, 0.06, 2.05, 0.018, high ? 3 : 2), mat.trim, [0, 0.03, 1.965]);
  frame.name = "mri-frame";
  lift.add(frame);

  const cradleSlide = new THREE.Group();
  cradleSlide.name = "mri-cradle";
  lift.add(cradleSlide);

  // Head coil arch: a half ring (C outline in XY) extruded along the bore axis, standing on its base.
  const archSteps = seg(ctx, 24, 12);
  const archOuter = 0.185;
  const archInner = 0.15;
  const archOutline: Vec2[] = [];
  for (let i = 0; i <= archSteps; i++) {
    const t = (i / archSteps) * Math.PI;
    archOutline.push([Math.cos(t) * archOuter, Math.sin(t) * archOuter]);
  }
  for (let i = archSteps; i >= 0; i--) {
    const t = (i / archSteps) * Math.PI;
    archOutline.push([Math.cos(t) * archInner, Math.sin(t) * archInner]);
  }
  const archGeo = place(extrude(ctx, archOutline, 0.24, 0.008), [0, 0.145, 0.99]);

  const cradleShell = mergedMesh(
    ctx,
    [
      place(roundedBox(ctx, 0.54, 0.035, CRADLE_LENGTH, 0.012, high ? 3 : 2), [0, 0.0775, CRADLE_HEAD_Z + CRADLE_LENGTH / 2]),
      archGeo,
    ],
    mat.shell,
  );
  cradleShell.name = "mri-cradle-shell";
  const cradleDark = mergedMesh(
    ctx,
    [
      // Pad from behind the head coil to just short of the foot end.
      place(roundedBox(ctx, 0.5, 0.05, 1.63, 0.02, high ? 3 : 2), [0, 0.12, 2.135]),
      // Head coil base.
      place(roundedBox(ctx, 0.42, 0.05, 0.38, 0.015, high ? 2 : 1), [0, 0.12, 1.11]),
    ],
    mat.dark,
  );
  cradleDark.name = "mri-cradle-dark";
  cradleSlide.add(cradleShell, cradleDark);

  /* ── idle animation ── */

  const neonBright = new THREE.Color(PALETTE.pink);
  const neonDim = neonBright.clone().multiplyScalar(0.1); // about #5a002d in sRGB
  const glide = { offset: 0, bar: 0 };

  /** Cradle loop at time t: offset along Z (negative = into the bore) and progress bar fill, 0-1. */
  const glideAt = (t: number) => {
    const ease = (u: number) => 0.5 - 0.5 * Math.cos(Math.PI * u);
    let c = t % GLIDE_PERIOD;
    if (c < 0) c += GLIDE_PERIOD;
    if (c < GLIDE_HOLD_OUT) {
      glide.offset = 0;
      glide.bar = 0;
      return glide;
    }
    c -= GLIDE_HOLD_OUT;
    if (c < GLIDE_IN) {
      glide.offset = -GLIDE_DISTANCE * ease(c / GLIDE_IN);
      glide.bar = 0;
      return glide;
    }
    c -= GLIDE_IN;
    if (c < GLIDE_HOLD_IN) {
      glide.offset = -GLIDE_DISTANCE;
      glide.bar = c / GLIDE_HOLD_IN;
      return glide;
    }
    c -= GLIDE_HOLD_IN;
    const u = ease(Math.min(1, c / GLIDE_OUT));
    glide.offset = -GLIDE_DISTANCE * (1 - u);
    glide.bar = 1 - u;
    return glide;
  };

  const applyPose = (k: number, offset: number, bar: number, presence: number) => {
    mat.neon.color.lerpColors(neonDim, neonBright, k);
    // The halo is additive, so it also fades with the machine's presence.
    haloMat.opacity = (HALO_BASE + HALO_RANGE * k) * presence;
    linerMat.emissiveIntensity = LINER_GLOW * k;
    cradleSlide.position.z = offset;
    for (const b of bars) b.scale.x = Math.max(0.001, bar);
  };

  // Rest pose until the first update.
  applyPose(K_REST, 0, BAR_REST, 1);

  return {
    id: "mri",
    root,
    displayYaw: DISPLAY_YAW,
    update(t, _dt, motion, presence) {
      if (presence <= 0) return false;
      const m = THREE.MathUtils.clamp(motion, 0, 1);
      const breath = 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / BREATH_PERIOD);
      const k = K_REST + (K_MIN + (1 - K_MIN) * breath - K_REST) * m;
      const g = glideAt(t);
      applyPose(k, g.offset * m, BAR_REST + (g.bar - BAR_REST) * m, THREE.MathUtils.clamp(presence, 0, 1));
      return m > 0;
    },
  };
};
