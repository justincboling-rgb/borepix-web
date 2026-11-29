import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { PALETTE, roundedBox, seg, setSurface } from "@/components/landing/modality-hero/scene/kit";
import type { MachineBuildContext } from "@/components/landing/modality-hero/scene/types";
import { DOME_COLORS } from "./parts";

/**
 * The three internal layers of the dome, built to nest inside the hero scanner's bore (machines/mri.ts):
 * the superconducting magnet's cryostat, the gradient coil and the RF birdcage with its shield. Same
 * build contract as the hero machines (meters, everything through `ctx`), same studio material language.
 *
 * Frame: isocenter at the origin, bore axis +Z (front toward +Z), Y up; the dome places each group at the
 * gantry's isocenter. Radii nest with clearance inside the hero gantry (bore liner 0.350 m in the tunnel,
 * flaring to 0.476 m at the mouth; side covers no closer than 0.945 m; plinth top 0.93 m below isocenter;
 * cover roof 1.005 m above isocenter):
 *
 *   RF birdcage legs   0.359–0.373     RF shield    0.388–0.398   |z| ≤ 0.48
 *   gradient former    0.405–0.500     copper       to 0.507      |z| ≤ 0.60
 *   cryostat bore      0.520           shell 0.860, flanges 0.885  |z| ≤ 0.64, turret to 0.985 above
 *   cryostat stand     base on the floor and two saddles, inside the gantry's plinth and side covers
 */

type P2 = readonly [number, number];

export const MAGNET = { rIn: 0.52, rOut: 0.86, rFlange: 0.885, half: 0.64, flange: 0.03 } as const;
export const GRADIENT = { rIn: 0.405, rOut: 0.5, half: 0.6, trace: 0.0045 } as const;
export const RF = { rLeg: 0.366, rShield: 0.392, half: 0.48, ringZ: 0.4, legs: 16 } as const;

export type InternalBuild = {
  group: THREE.Group;
  /** Materials the scan cut-away clips (the RF birdcage itself is never cut: it is an open lattice). */
  clipped: THREE.Material[];
};

/**
 * The layer's cut face for the scan cut-away: its lathe profile as a flat, solid section in the XZ
 * half-plane (x = distance from the bore axis, z = axial, normal ±Y, vertex colors). The dome turns two
 * copies about the bore axis onto the two faces of the wedge, so a cut shell reads solid, not hollow.
 */
export type Sectioned = { section: THREE.BufferGeometry };

export type MagnetBuild = InternalBuild & Sectioned;
export type GradientBuild = InternalBuild &
  Sectioned & { axes: { gx: THREE.MeshPhysicalMaterial; gy: THREE.MeshPhysicalMaterial; gz: THREE.MeshPhysicalMaterial } };
export type RfBuild = InternalBuild & { copper: THREE.MeshPhysicalMaterial };

/* ───────────── helpers ───────────── */

/**
 * Lathe around the bore axis from [radius, z] points. Every interior point is doubled so each segment
 * keeps flat normals (crisp machined edges instead of three's averaged ones). Faces point to the left of
 * the walking direction: walk a closed profile inner wall front-to-back, rear face outward, outer wall
 * back-to-front, front face inward.
 */
function lathe(ctx: MachineBuildContext, points: readonly P2[], segments: number, crisp = true): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  points.forEach(([r, z], i) => {
    pts.push(new THREE.Vector2(r, z));
    if (crisp && i > 0 && i < points.length - 1) pts.push(new THREE.Vector2(r, z));
  });
  const geometry = new THREE.LatheGeometry(pts, segments);
  geometry.rotateX(Math.PI / 2); // lathe +Y becomes the bore axis +Z
  return ctx.track(geometry);
}

/** Closed rectangular ring (a band) from r0 to r1, z0 to z1. */
function band(ctx: MachineBuildContext, r0: number, r1: number, z0: number, z1: number, segments: number): THREE.BufferGeometry {
  return lathe(
    ctx,
    [
      [r0, z1],
      [r0, z0],
      [r1, z0],
      [r1, z1],
      [r0, z1],
    ],
    segments,
  );
}

/** Merge geometries that share one material (position, normal, uv kept), tracked. */
function merge(ctx: MachineBuildContext, parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (parts.length === 1) return parts[0];
  const mixed = parts.some((g) => g.index === null);
  const prepared = parts.map((g) => {
    const p = mixed && g.index !== null ? ctx.track(g.toNonIndexed()) : g;
    for (const name of Object.keys(p.attributes)) if (!["position", "normal", "uv"].includes(name)) p.deleteAttribute(name);
    if (!p.getAttribute("uv")) p.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(p.getAttribute("position").count * 2), 2));
    return p;
  });
  const merged = mergeGeometries(prepared, false);
  if (!merged) throw new Error("dome-internals: merge failed");
  return ctx.track(merged);
}

/** A box placed on a ring: tangential width w, radial depth d, axial length l, at radius r, angle a, axial z. */
function ringBox(ctx: MachineBuildContext, w: number, d: number, l: number, r: number, a: number, z: number, rounded = 0): THREE.BufferGeometry {
  const g = rounded > 0 ? roundedBox(ctx, w, d, l, rounded, 1) : ctx.track(new THREE.BoxGeometry(w, d, l));
  // Box local: x tangential, y radial, z axial. Rotate so +Y points along the radius at angle a.
  g.applyMatrix4(
    new THREE.Matrix4().compose(
      new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), a - Math.PI / 2),
      new THREE.Vector3(1, 1, 1),
    ),
  );
  return g;
}

/** Vertical cylinder (Y axis) at x, z from y0 to y1. */
function post(ctx: MachineBuildContext, r: number, x: number, z: number, y0: number, y1: number, segments: number): THREE.BufferGeometry {
  const g = ctx.track(new THREE.CylinderGeometry(r, r, y1 - y0, segments));
  g.translate(x, (y0 + y1) / 2, z);
  return g;
}

/** One painted rectangle of a section: radius r0–r1, axial z0–z1, sRGB color. Later rectangles cover earlier ones. */
type SectionRect = readonly [r0: number, r1: number, z0: number, z1: number, color: number];

/**
 * Tessellate painter-ordered rectangles into non-overlapping quads (one grid cell per distinct color run),
 * so the coplanar regions never z-fight. Wound so the face normal is +Y.
 */
function sectionGeometry(ctx: MachineBuildContext, rects: readonly SectionRect[]): THREE.BufferGeometry {
  const rs = [...new Set(rects.flatMap((r) => [r[0], r[1]]))].sort((a, b) => a - b);
  const zs = [...new Set(rects.flatMap((r) => [r[2], r[3]]))].sort((a, b) => a - b);
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  const quad = (r0: number, r1: number, z0: number, z1: number, hex: number) => {
    c.setHex(hex);
    for (const [r, z] of [
      [r0, z0],
      [r1, z1],
      [r1, z0],
      [r0, z0],
      [r0, z1],
      [r1, z1],
    ]) {
      pos.push(r, 0, z);
      col.push(c.r, c.g, c.b);
    }
  };
  for (let i = 0; i < rs.length - 1; i++) {
    const rc = (rs[i] + rs[i + 1]) / 2;
    let runStart = 0;
    let runColor = -1;
    for (let j = 0; j <= zs.length - 1; j++) {
      let color = -1;
      if (j < zs.length - 1) {
        const zc = (zs[j] + zs[j + 1]) / 2;
        for (const r of rects) if (rc > r[0] && rc < r[1] && zc > r[2] && zc < r[3]) color = r[4];
      }
      if (color === runColor) continue;
      if (runColor >= 0) quad(rs[i], rs[i + 1], zs[runStart], zs[j], runColor);
      runStart = j;
      runColor = color;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geometry.computeBoundingSphere();
  return ctx.track(geometry);
}

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, name: string): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material);
  m.name = name;
  return m;
}

/** Copper for coil traces and the birdcage: a clean metal that can glow pink while it is driven. */
function copper(ctx: MachineBuildContext, roughness = 0.3): THREE.MeshPhysicalMaterial {
  return ctx.material(
    setSurface(
      new THREE.MeshPhysicalMaterial({
        color: DOME_COLORS.copper,
        metalness: 1,
        roughness,
        emissive: DOME_COLORS.pink,
        emissiveIntensity: 0,
      }),
      "metal",
      { scale: 4, strength: 0.5 },
    ),
  );
}

/* ───────────── superconducting magnet ───────────── */

/** Axial centers of the six main NbTi coils (and the bands that hint at them on the shell). */
const COIL_Z = [-0.5, -0.31, -0.11, 0.11, 0.31, 0.5] as const;

/**
 * Cryostat stand (meters, in the magnet's frame). A low base and two saddles, all inside the hero gantry's
 * dark plinth (1.30 × 0.17 × 1.40 m, z −0.75 to 0.65) and side covers while assembled, so the hero look is
 * unchanged; once the cover slides off, the magnet stands on them instead of floating.
 */
const STAND = { baseW: 1.1, baseH: 0.12, baseL: 1.16, saddleW: 0.56, saddleL: 0.08, saddleZ: 0.42, saddleTop: -0.8 } as const;

/** `floorY`: the floor in the magnet's frame (minus the isocenter height). */
export function buildMagnet(ctx: MachineBuildContext, floorY: number): MagnetBuild {
  const { rIn, rOut, rFlange, half, flange } = MAGNET;
  const segs = seg(ctx, 128, 64);
  const group = new THREE.Group();
  group.name = "dome-magnet";

  const stainless = ctx.material(
    setSurface(
      new THREE.MeshPhysicalMaterial({ color: DOME_COLORS.stainless, metalness: 1, roughness: 0.27, anisotropy: 0.5 }),
      "metal",
    ),
  );
  const polished = ctx.material(new THREE.MeshPhysicalMaterial({ color: DOME_COLORS.polished, metalness: 1, roughness: 0.12 }));
  // Bands: a slightly darker, satin steel, so they read as raised clamp rings rather than stripes.
  const bandMat = ctx.material(
    setSurface(new THREE.MeshPhysicalMaterial({ color: DOME_COLORS.band, metalness: 1, roughness: 0.34, anisotropy: 0.5 }), "metal"),
  );
  const winding = ctx.material(new THREE.MeshStandardMaterial({ color: DOME_COLORS.winding, metalness: 0.85, roughness: 0.42 }));
  const dark = ctx.material(setSurface(new THREE.MeshStandardMaterial({ color: PALETTE.dark, roughness: 0.6 }), "grain"));
  // Inner face of the vacuum vessel: only seen through the scan cut-away, so it faces into the cavity.
  const lining = ctx.material(new THREE.MeshStandardMaterial({ color: DOME_COLORS.deep, roughness: 0.9, side: THREE.FrontSide }));
  lining.userData.keepSide = true;

  // Vacuum vessel: warm bore with a small entry chamfer, recessed end faces between the flanges.
  const ch = 0.012;
  const body = lathe(
    ctx,
    [
      [rIn + ch, half],
      [rIn, half - ch],
      [rIn, -half + ch],
      [rIn + ch, -half],
      [rOut, -half],
      [rOut, half],
      [rIn + ch, half],
    ],
    segs,
  );
  const lining1 = lathe(
    ctx,
    [
      // Reversed walk, inset by 8 mm: faces point into the cavity.
      [rIn + 0.008, half - 0.008],
      [rOut - 0.008, half - 0.008],
      [rOut - 0.008, -half + 0.008],
      [rIn + 0.008, -half + 0.008],
      [rIn + 0.008, half - 0.008],
    ],
    segs,
  );

  // Polished end flanges with chamfered rims.
  const fc = 0.006;
  const flangeAt = (z0: number, z1: number) =>
    lathe(
      ctx,
      [
        [rOut - 0.002, z1],
        [rOut - 0.002, z0],
        [rFlange - fc, z0],
        [rFlange, z0 + fc],
        [rFlange, z1 - fc],
        [rFlange - fc, z1],
        [rOut - 0.002, z1],
      ],
      segs,
    );
  const flanges = merge(ctx, [flangeAt(-half, -half + flange), flangeAt(half - flange, half)]);

  // Coil bands on the shell and the NbTi coil packs inside the vessel (seen only through the cut-away).
  const bands = merge(
    ctx,
    COIL_Z.map((z) => band(ctx, rOut - 0.002, rOut + 0.005, z - 0.016, z + 0.016, segs)),
  );
  const coils = merge(
    ctx,
    COIL_Z.map((z, i) => {
      const w = i === 0 || i === COIL_Z.length - 1 ? 0.09 : 0.06;
      return band(ctx, 0.6, 0.69, z - w / 2, z + w / 2, seg(ctx, 96, 48));
    }),
  );
  const former = band(ctx, 0.585, 0.6, -half + 0.05, half - 0.05, seg(ctx, 96, 48));

  // Helium service turret on top, toward the rear, under the cover roof (top below 0.99 m).
  const tz = -0.3;
  const ts = seg(ctx, 40, 20);
  const turret = merge(ctx, [
    post(ctx, 0.12, 0, tz, rOut - 0.04, rOut + 0.02, ts),
    post(ctx, 0.085, 0, tz, rOut + 0.02, 0.945, ts),
  ]);
  const turretTop = merge(ctx, [
    post(ctx, 0.105, 0, tz, 0.945, 0.962, ts),
    post(ctx, 0.014, -0.045, tz + 0.02, 0.962, 0.985, seg(ctx, 16, 8)),
    post(ctx, 0.014, 0.045, tz - 0.02, 0.962, 0.985, seg(ctx, 16, 8)),
  ]);
  const turretCap = post(ctx, 0.03, 0, tz, 0.962, 0.978, seg(ctx, 20, 10));

  // Stand: base on the floor, saddles from the base into the vessel (their tops stay inside the shell).
  const s = STAND;
  const baseTop = floorY + s.baseH;
  const saddleH = s.saddleTop - baseTop;
  const stand = merge(ctx, [
    roundedBox(ctx, s.baseW, s.baseH, s.baseL, 0.02, 1).translate(0, floorY + s.baseH / 2, 0),
    ...[-s.saddleZ, s.saddleZ].map((z) => roundedBox(ctx, s.saddleW, saddleH, s.saddleL, 0.012, 1).translate(0, baseTop + saddleH / 2, z)),
  ]);
  // Its own copy of the dark material: never clipped, so the stand stays whole under the cut-away.
  const standMat = ctx.material(dark.clone());

  group.add(
    mesh(body, stainless, "magnet-vessel"),
    mesh(lining1, lining, "magnet-lining"),
    mesh(flanges, polished, "magnet-flanges"),
    mesh(bands, bandMat, "magnet-bands"),
    mesh(coils, winding, "magnet-coils"),
    mesh(former, dark, "magnet-former"),
    mesh(turret, stainless, "magnet-turret"),
    mesh(turretTop, polished, "magnet-turret-top"),
    mesh(turretCap, dark, "magnet-turret-cap"),
    mesh(stand, standMat, "magnet-stand"),
  );

  // Section: 8 mm steel walls round the vacuum space, the coil former and the six NbTi packs, polished flanges.
  const wall = 0.008;
  const section = sectionGeometry(ctx, [
    [rIn, rOut, -half, half, DOME_COLORS.stainless],
    [rIn + wall, rOut - wall, -half + wall, half - wall, DOME_COLORS.deep],
    [0.585, 0.6, -half + 0.05, half - 0.05, PALETTE.dark],
    ...COIL_Z.map((z, i): SectionRect => {
      const w = i === 0 || i === COIL_Z.length - 1 ? 0.09 : 0.06;
      return [0.6, 0.69, z - w / 2, z + w / 2, DOME_COLORS.winding];
    }),
    [rOut, rFlange, -half, -half + flange, DOME_COLORS.polished],
    [rOut, rFlange, half - flange, half, DOME_COLORS.polished],
  ]);

  return { group, clipped: [stainless, polished, bandMat, winding, dark, lining], section };
}

/* ───────────── gradient coil ───────────── */

/** One fingerprint loop on the cylinder: an egg-shaped closed curve around (theta0, zc). */
function fingerprintLoop(r: number, theta0: number, zc: number, halfArc: number, halfZ: number, skew: number, steps: number): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const s = Math.cos(t) * halfArc;
    // Flatter on the side facing isocenter, fuller toward the ends: the classic D-ish fingerprint.
    const z = zc + Math.sin(t) * halfZ * (1 + skew * Math.sin(t));
    const theta = theta0 + s / r;
    pts.push(new THREE.Vector3(Math.cos(theta) * r, Math.sin(theta) * r, z));
  }
  return pts;
}

export function buildGradient(ctx: MachineBuildContext): GradientBuild {
  const { rIn, rOut, half, trace } = GRADIENT;
  const high = ctx.quality === "high";
  const segs = seg(ctx, 128, 64);
  const group = new THREE.Group();
  group.name = "dome-gradient";

  const composite = ctx.material(
    setSurface(
      new THREE.MeshPhysicalMaterial({
        color: DOME_COLORS.composite,
        roughness: 0.5,
        metalness: 0,
        clearcoat: 0.45,
        clearcoatRoughness: 0.32,
      }),
      "satin",
    ),
  );
  const gx = copper(ctx);
  const gy = copper(ctx);
  const gz = copper(ctx);
  gx.name = "gradient-gx";
  gy.name = "gradient-gy";
  gz.name = "gradient-gz";

  // Epoxy former: chamfered ends.
  const c = 0.014;
  const former = lathe(
    ctx,
    [
      [rIn + 0.006, half],
      [rIn, half - 0.006],
      [rIn, -half + 0.006],
      [rIn + 0.006, -half],
      [rOut - c, -half],
      [rOut, -half + c],
      [rOut, half - c],
      [rOut - c, half],
      [rIn + 0.006, half],
    ],
    segs,
  );

  // Gx and Gy: four fingerprints each (two per half), Gy turned 90 degrees from Gx.
  const r = rOut + trace * 0.6;
  const loops = high ? 5 : 3;
  const tubeSegs = seg(ctx, 72, 32);
  const radial = high ? 5 : 3;
  const fingerprints = (theta: number) => {
    const out: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      for (const t0 of [theta, theta + Math.PI]) {
        for (let k = 0; k < loops; k++) {
          const f = (k + 1) / loops;
          const pts = fingerprintLoop(r, t0, side * (0.22 + 0.02 * f), 0.05 + 0.2 * f, 0.03 + 0.13 * f, side * 0.15, 48);
          const curve = new THREE.CatmullRomCurve3(pts, true);
          out.push(ctx.track(new THREE.TubeGeometry(curve, tubeSegs, trace, radial, true)));
        }
      }
    }
    return merge(ctx, out);
  };
  const gxGeo = fingerprints(0);
  const gyGeo = fingerprints(Math.PI / 2);

  // Gz: a Maxwell-style pair of winding packs, denser toward the ends.
  const ringZ = high ? [0.455, 0.48, 0.502, 0.522, 0.54, 0.556, 0.571] : [0.46, 0.5, 0.535, 0.565];
  const gzGeo = merge(
    ctx,
    ringZ.flatMap((z) => [-1, 1].map((s) => band(ctx, rOut - 0.002, rOut + trace * 1.6, s * z - 0.0055, s * z + 0.0055, segs))),
  );

  group.add(mesh(former, composite, "gradient-former"), mesh(gxGeo, gx, "gradient-gx"), mesh(gyGeo, gy, "gradient-gy"), mesh(gzGeo, gz, "gradient-gz"));

  // Section: the potted epoxy former, solid, with the Gz winding packs at its outer face.
  const section = sectionGeometry(ctx, [
    [rIn, rOut, -half, half, DOME_COLORS.composite],
    ...ringZ.flatMap((z) => [-1, 1].map((s): SectionRect => [rOut - 0.012, rOut + trace * 1.6, s * z - 0.0055, s * z + 0.0055, DOME_COLORS.copper])),
  ]);
  return { group, clipped: [composite, gx, gy, gz], axes: { gx, gy, gz }, section };
}

/* ───────────── RF birdcage and shield ───────────── */

export function buildRf(ctx: MachineBuildContext): RfBuild {
  const { rLeg, rShield, half, ringZ, legs } = RF;
  const segs = seg(ctx, 128, 64);
  const group = new THREE.Group();
  group.name = "dome-rf";
  // An open lattice held mid-air in the exploded view: its shadow would be a floor grate tied to nothing.
  group.userData.noShadow = true;

  const cu = copper(ctx, 0.26);
  cu.name = "rf-copper";
  const ceramic = ctx.material(new THREE.MeshStandardMaterial({ color: DOME_COLORS.ceramic, roughness: 0.48, metalness: 0 }));
  // A thin copper sheet you can see the birdcage through.
  const shieldMat = ctx.material(
    new THREE.MeshPhysicalMaterial({
      color: DOME_COLORS.copper,
      metalness: 0.9,
      roughness: 0.34,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  shieldMat.userData.keepSide = true;

  // Birdcage: two end rings and 16 legs, with capacitor nubs on the ring segments and on every leg.
  const ringW = 0.04;
  const rings = merge(ctx, [band(ctx, 0.359, 0.373, -ringZ - ringW / 2, -ringZ + ringW / 2, segs), band(ctx, 0.359, 0.373, ringZ - ringW / 2, ringZ + ringW / 2, segs)]);
  const legParts: THREE.BufferGeometry[] = [];
  const nubParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < legs; i++) {
    const a = (i / legs) * Math.PI * 2;
    legParts.push(ringBox(ctx, 0.015, 0.006, ringZ * 2, rLeg, a, 0));
    nubParts.push(ringBox(ctx, 0.022, 0.01, 0.018, rLeg + 0.008, a, 0, 0.003));
    const between = a + Math.PI / legs;
    for (const z of [-ringZ, ringZ]) nubParts.push(ringBox(ctx, 0.022, 0.01, 0.018, 0.373 + 0.004, between, z, 0.003));
  }
  const legsGeo = merge(ctx, legParts);
  const nubs = merge(ctx, nubParts);

  // Shield: a thin sheet with solid copper rims at both ends.
  const shield = ctx.track(new THREE.CylinderGeometry(rShield, rShield, half * 2, segs, 1, true));
  shield.rotateX(Math.PI / 2);
  const rims = merge(ctx, [band(ctx, rShield - 0.004, rShield + 0.006, -half, -half + 0.012, segs), band(ctx, rShield - 0.004, rShield + 0.006, half - 0.012, half, segs)]);

  const shieldMesh = mesh(shield, shieldMat, "rf-shield");
  shieldMesh.renderOrder = 2;
  group.add(mesh(rings, cu, "rf-rings"), mesh(legsGeo, cu, "rf-legs"), mesh(nubs, ceramic, "rf-capacitors"), mesh(rims, cu, "rf-rims"), shieldMesh);
  return { group, clipped: [shieldMat], copper: cu };
}
