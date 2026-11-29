import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { MachineBuildContext, MachineMaterials, MachineTextures, SceneQuality, SurfaceKind } from "./types";

/**
 * Shared kit for the procedural machines: the palette, the shared procedural textures, the per-machine
 * material set, the UV-free micro surface, the build context and a few geometry helpers. WebGL needs
 * numeric colors, so the design-system pinks and neutrals are restated here (same values as
 * src/app/globals.css and dome/parts.ts).
 */
export const PALETTE = {
  /** Neutral clinical white (no blue or pink cast). */
  shell: 0xedede9,
  shellMatte: 0xe6e6e2,
  trim: 0x9c9ea2,
  dark: 0x2a2a2d,
  deep: 0x1a1a1d,
  rubber: 0x161617,
  glass: 0x0a0a0c,
  metal: 0xd2d4d8,
  chrome: 0xdcdee2,
  darkGloss: 0x101012,
  cushion: 0x2a2c32,
  pink: 0xff007f,
  blush: 0xff66c4,
  rose: 0xec4899,
  screen: 0x050507,
} as const;

/* ───────────────────────── procedural textures ───────────────────────── */

export type MachineTextureSet = {
  textures: MachineTextures;
  /** Dispose every shared texture (the scene calls this once, after the machines). */
  dispose(): void;
};

/**
 * The shared textures, generated once per scene from a seed. Pure CPU work on typed arrays (no DOM),
 * about 30–60 ms on a laptop. `anisotropy` is the sampler anisotropy to request (the scene passes the
 * renderer's maximum, capped).
 */
export function createMachineTextures(opts: { seed: number; quality: SceneQuality; anisotropy?: number }): MachineTextureSet {
  const random = seededRandom(opts.seed);
  const noise = createPeriodicNoise(random);
  const aniso = Math.max(1, opts.anisotropy ?? 1);
  const high = opts.quality === "high";

  const textures: MachineTextures = {
    orangePeel: orangePeelTexture(noise, 256),
    ...brushedTextures(noise, high ? 512 : 256),
    ...grainTextures(noise, 256),
    ...ventTextures(256),
    fabricNormal: fabricTexture(random, noise, 256),
  };
  for (const texture of Object.values(textures)) texture.anisotropy = aniso;
  return {
    textures,
    dispose() {
      for (const texture of Object.values(textures)) texture.dispose();
    },
  };
}

type Noise2 = (x: number, y: number, periodX: number, periodY: number) => number;

/** Periodic 2D gradient noise in about [-1, 1]; periods are lattice cells per tile (≤ 256). */
function createPeriodicNoise(random: () => number): Noise2 {
  const perm = new Uint8Array(512);
  for (let i = 0; i < 256; i++) perm[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const t = perm[i];
    perm[i] = perm[j];
    perm[j] = t;
  }
  for (let i = 0; i < 256; i++) perm[256 + i] = perm[i];
  const gx = new Float32Array(256);
  const gy = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const a = random() * Math.PI * 2;
    gx[i] = Math.cos(a);
    gy[i] = Math.sin(a);
  }
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  return (x, y, px, py) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const x0 = ((xi % px) + px) % px;
    const y0 = ((yi % py) + py) % py;
    const x1 = (x0 + 1) % px;
    const y1 = (y0 + 1) % py;
    const h = (ix: number, iy: number) => perm[perm[ix] + iy];
    const dot = (k: number, dx: number, dy: number) => gx[k] * dx + gy[k] * dy;
    const n00 = dot(h(x0, y0), xf, yf);
    const n10 = dot(h(x1, y0), xf - 1, yf);
    const n01 = dot(h(x0, y1), xf, yf - 1);
    const n11 = dot(h(x1, y1), xf - 1, yf - 1);
    const u = fade(xf);
    const v = fade(yf);
    return (n00 + (n10 - n00) * u + (n01 + (n11 - n01) * u - (n00 + (n10 - n00) * u)) * v) * 1.414;
  };
}

/** Linear, tileable, mipmapped RGBA8 data texture. */
function dataTexture(data: Uint8Array, size: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Tangent-space normal map from a wrapped height field, scaled so the RMS slope maps to `rms`. */
function normalTexture(height: Float32Array, size: number, rms = 0.35): THREE.DataTexture {
  const dxs = new Float32Array(size * size);
  const dys = new Float32Array(size * size);
  let sum = 0;
  for (let y = 0; y < size; y++) {
    const yu = ((y + 1) % size) * size;
    const yd = ((y - 1 + size) % size) * size;
    for (let x = 0; x < size; x++) {
      const xr = (x + 1) % size;
      const xl = (x - 1 + size) % size;
      const i = y * size + x;
      const dx = (height[y * size + xr] - height[y * size + xl]) * 0.5;
      const dy = (height[yu + x] - height[yd + x]) * 0.5;
      dxs[i] = dx;
      dys[i] = dy;
      sum += dx * dx + dy * dy;
    }
  }
  const k = rms / Math.max(Math.sqrt(sum / (size * size)), 1e-6);
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const nx = -dxs[i] * k;
    const ny = -dys[i] * k;
    const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
    data[i * 4] = Math.round((nx * inv * 0.5 + 0.5) * 255);
    data[i * 4 + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
    data[i * 4 + 2] = Math.round((inv * 0.5 + 0.5) * 255);
    data[i * 4 + 3] = 255;
  }
  return dataTexture(data, size);
}

/** Grey data texture (value in every channel, so G reads as roughness / alpha). */
function greyTexture(values: Float32Array, size: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = Math.round(clamp01(values[i]) * 255);
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  return dataTexture(data, size);
}

function orangePeelTexture(noise: Noise2, size: number): THREE.DataTexture {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      h[y * size + x] =
        noise(u * 12, v * 12, 12, 12) + 0.45 * noise(u * 24 + 7.1, v * 24 + 3.3, 24, 24) + 0.18 * noise(u * 48 + 1.7, v * 48 + 9.2, 48, 48);
    }
  }
  return normalTexture(h, size, 0.3);
}

function brushedTextures(noise: Noise2, size: number): Pick<MachineTextures, "brushedNormal" | "brushedRoughness"> {
  const h = new Float32Array(size * size);
  const r = new Float32Array(size * size);
  const fine = size >= 512 ? 192 : 96;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // Streaks: long along U, tight along V, with a slow wander so the lines are never ruler-straight.
      const wander = 0.6 * noise(u * 3, v * 6, 3, 6);
      const a = noise(u * 2, v * fine + wander, 2, fine);
      const b = noise(u * 4 + 5.3, v * (fine / 2) + wander * 0.5, 4, fine / 2);
      const c = noise(u * 64, v * 64 + 2.2, 64, 64);
      h[y * size + x] = a * 0.6 + b * 0.35 + c * 0.05;
      r[y * size + x] = 0.8 + 0.1 * a + 0.06 * b + 0.04 * noise(u * 8 + 3.1, v * 8, 8, 8);
    }
  }
  return { brushedNormal: normalTexture(h, size, 0.3), brushedRoughness: greyTexture(r, size) };
}

function grainTextures(noise: Noise2, size: number): Pick<MachineTextures, "grainNormal" | "grainRoughness"> {
  const h = new Float32Array(size * size);
  const r = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const n = noise(u * 64, v * 64, 64, 64) * 0.65 + noise(u * 32 + 4.4, v * 32 + 1.9, 32, 32) * 0.35;
      // Stipple: rounded little plateaus rather than smooth hills.
      const s = Math.tanh(n * 2.2);
      h[y * size + x] = s;
      r[y * size + x] = 0.8 + 0.14 * s + 0.04 * noise(u * 8, v * 8 + 6.6, 8, 8);
    }
  }
  return { grainNormal: normalTexture(h, size, 0.4), grainRoughness: greyTexture(r, size) };
}

function ventTextures(size: number): Pick<MachineTextures, "ventAlpha" | "ventNormal"> {
  const cols = 8;
  const rows = 8;
  const pitchX = size / cols;
  const pitchY = size / rows;
  const radius = Math.min(pitchX, pitchY) * 0.3;
  const alpha = new Float32Array(size * size);
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let d = Infinity;
      const row = Math.floor(y / pitchY);
      for (let dr = -1; dr <= 1; dr++) {
        const rr = row + dr;
        const cy = (rr + 0.5) * pitchY;
        const shift = ((rr % 2) + 2) % 2 === 1 ? pitchX / 2 : 0;
        const col = Math.floor((x - shift) / pitchX);
        for (let dc = -1; dc <= 1; dc++) {
          const cx = (col + dc + 0.5) * pitchX + shift;
          d = Math.min(d, Math.hypot(x + 0.5 - cx, y + 0.5 - cy));
        }
      }
      const i = y * size + x;
      alpha[i] = smoothstepJs(radius - 0.75, radius + 0.75, d);
      // Dimple: flat land, a rolled rim and a deep hole.
      height[i] = d > radius * 1.45 ? 1 : d < radius ? 0 : smoothstepJs(radius, radius * 1.45, d);
    }
  }
  return { ventAlpha: greyTexture(alpha, size), ventNormal: normalTexture(height, size, 0.45) };
}

function fabricTexture(random: () => number, noise: Noise2, size: number): THREE.DataTexture {
  // Periodic Worley pebbles (F2 − F1 creases) with a little fine noise: pebbled vinyl.
  const cells = 22;
  const px = new Float32Array(cells * cells);
  const py = new Float32Array(cells * cells);
  for (let i = 0; i < cells * cells; i++) {
    px[i] = 0.15 + random() * 0.7;
    py[i] = 0.15 + random() * 0.7;
  }
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * cells;
      const gy = (y / size) * cells;
      const cx = Math.floor(gx);
      const cy = Math.floor(gy);
      let f1 = Infinity;
      let f2 = Infinity;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const ix = (((cx + i) % cells) + cells) % cells;
          const iy = (((cy + j) % cells) + cells) % cells;
          const k = iy * cells + ix;
          const d = Math.hypot(cx + i + px[k] - gx, cy + j + py[k] - gy);
          if (d < f1) {
            f2 = f1;
            f1 = d;
          } else if (d < f2) {
            f2 = d;
          }
        }
      }
      const u = x / size;
      const v = y / size;
      h[y * size + x] = smoothstepJs(0, 0.32, f2 - f1) + 0.12 * noise(u * 64, v * 64, 64, 64);
    }
  }
  return normalTexture(h, size, 0.4);
}

/* ───────────────────────── materials ───────────────────────── */

/** Mark a material for the scene's UV-free micro surface. Survives clone() (it lives in userData). */
export function setSurface<T extends THREE.Material>(material: T, kind: SurfaceKind, opts?: { scale?: number; strength?: number }): T {
  material.userData.surface = { kind, scale: opts?.scale, strength: opts?.strength };
  return material;
}

/**
 * One material set per machine, so the scene can clip and fade machines independently. Physically
 * plausible values: dielectric F0 0.04 (ior 1.5), whites at albedo ≈ 0.84, metals at measured F0.
 */
export function createMachineMaterials(): MachineMaterials {
  return {
    shell: setSurface(
      new THREE.MeshPhysicalMaterial({
        color: PALETTE.shell,
        roughness: 0.38,
        metalness: 0,
        specularIntensity: 0.6,
        clearcoat: 1,
        clearcoatRoughness: 0.075,
        ior: 1.5,
      }),
      "gloss",
    ),
    trim: setSurface(new THREE.MeshStandardMaterial({ color: PALETTE.trim, roughness: 0.42, metalness: 0.55 }), "satin"),
    dark: setSurface(new THREE.MeshStandardMaterial({ color: PALETTE.dark, roughness: 0.64, metalness: 0 }), "grain"),
    rubber: setSurface(new THREE.MeshStandardMaterial({ color: PALETTE.rubber, roughness: 0.82, metalness: 0 }), "rubber"),
    glass: new THREE.MeshPhysicalMaterial({
      color: PALETTE.glass,
      roughness: 0.08,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      ior: 1.52,
    }),
    neon: new THREE.MeshBasicMaterial({ color: PALETTE.pink, toneMapped: false }),
    glow: new THREE.MeshBasicMaterial({
      color: PALETTE.blush,
      transparent: true,
      opacity: 0.2,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
    shellMatte: setSurface(
      new THREE.MeshPhysicalMaterial({
        color: PALETTE.shellMatte,
        roughness: 0.56,
        metalness: 0,
        specularIntensity: 0.7,
        clearcoat: 0.18,
        clearcoatRoughness: 0.38,
      }),
      "satin",
    ),
    metal: setSurface(
      new THREE.MeshPhysicalMaterial({
        color: PALETTE.metal,
        roughness: 0.34,
        metalness: 1,
        anisotropy: 0.55,
        anisotropyRotation: 0,
      }),
      "metal",
    ),
    chrome: new THREE.MeshPhysicalMaterial({ color: PALETTE.chrome, roughness: 0.06, metalness: 1 }),
    darkGloss: setSurface(
      new THREE.MeshPhysicalMaterial({
        color: PALETTE.darkGloss,
        roughness: 0.32,
        metalness: 0,
        clearcoat: 1,
        clearcoatRoughness: 0.04,
      }),
      "gloss",
    ),
    cushion: setSurface(
      new THREE.MeshPhysicalMaterial({
        color: PALETTE.cushion,
        roughness: 0.62,
        metalness: 0,
        sheen: 0.6,
        sheenRoughness: 0.45,
        sheenColor: new THREE.Color(0x9a9ca4),
        specularIntensity: 0.5,
      }),
      "fabric",
    ),
    screenOff: new THREE.MeshPhysicalMaterial({
      color: 0x040405,
      roughness: 0.04,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      ior: 1.52,
    }),
  };
}

/* ───────────────────────── micro surface (triplanar) ───────────────────────── */

type SurfaceSpec = {
  normal: keyof MachineTextures;
  rough?: keyof MachineTextures;
  /** Tiles per meter (in the mesh's own space). */
  scale: number;
  /** Normal perturbation on the base layer and on the clearcoat. */
  base: number;
  coat: number;
  /** 0–1 blend toward the roughness texture (mean 0.8 → factor 1). */
  rough01: number;
};

const SURFACES: Record<SurfaceKind, SurfaceSpec> = {
  // Real orange peel tilts the surface by well under a degree: enough to wobble a strip-light
  // reflection, never enough to read as texture in the diffuse shading.
  gloss: { normal: "orangePeel", scale: 5, base: 0, coat: 0.005, rough01: 0 },
  satin: { normal: "orangePeel", rough: "grainRoughness", scale: 5, base: 0.012, coat: 0.004, rough01: 0.25 },
  metal: { normal: "brushedNormal", rough: "brushedRoughness", scale: 1.6, base: 0.1, coat: 0, rough01: 0.8 },
  grain: { normal: "grainNormal", rough: "grainRoughness", scale: 9, base: 0.22, coat: 0, rough01: 0.5 },
  rubber: { normal: "grainNormal", rough: "grainRoughness", scale: 6, base: 0.14, coat: 0, rough01: 0.35 },
  fabric: { normal: "fabricNormal", scale: 6.5, base: 0.3, coat: 0, rough01: 0 },
};

const SURFACE_VERTEX_PARS = /* glsl */ `
varying vec3 vSurfPos;
varying vec3 vSurfNrm;
varying vec3 vSurfAx;
varying vec3 vSurfAy;
varying vec3 vSurfAz;
vec3 surfAxis( vec3 a ) {
  vec3 t = a;
  #ifdef USE_INSTANCING
    mat3 sim = mat3( instanceMatrix );
    t /= vec3( dot( sim[ 0 ], sim[ 0 ] ), dot( sim[ 1 ], sim[ 1 ] ), dot( sim[ 2 ], sim[ 2 ] ) );
    t = sim * t;
  #endif
  return normalize( normalMatrix * t );
}
`;

const SURFACE_VERTEX = /* glsl */ `
vSurfPos = transformed;
vSurfNrm = objectNormal;
vSurfAx = surfAxis( vec3( 1.0, 0.0, 0.0 ) );
vSurfAy = surfAxis( vec3( 0.0, 1.0, 0.0 ) );
vSurfAz = surfAxis( vec3( 0.0, 0.0, 1.0 ) );
`;

const SURFACE_FRAGMENT_PARS = /* glsl */ `
uniform sampler2D uSurfNormal;
uniform float uSurfScale;
uniform float uSurfBase;
uniform float uSurfCoat;
#ifdef SURF_ROUGH
  uniform sampler2D uSurfRough;
  uniform float uSurfRough01;
#endif
varying vec3 vSurfPos;
varying vec3 vSurfNrm;
varying vec3 vSurfAx;
varying vec3 vSurfAy;
varying vec3 vSurfAz;
`;

// After roughnessmap_fragment: triplanar weights, roughness breakup and the object-space normal offset.
const SURFACE_FRAGMENT_ROUGH = /* glsl */ `
vec3 surfN = normalize( vSurfNrm );
vec3 surfW = pow( abs( surfN ), vec3( 4.0 ) );
surfW /= max( surfW.x + surfW.y + surfW.z, 1e-5 );
vec3 surfP = vSurfPos * uSurfScale;
#ifdef SURF_ROUGH
  float surfR = texture2D( uSurfRough, surfP.zy ).g * surfW.x + texture2D( uSurfRough, surfP.xz ).g * surfW.y + texture2D( uSurfRough, surfP.xy ).g * surfW.z;
  roughnessFactor = clamp( roughnessFactor * mix( 1.0, surfR * 1.25, uSurfRough01 ), 0.0, 1.0 );
#endif
vec2 surfTx = texture2D( uSurfNormal, surfP.zy ).xy * 2.0 - 1.0;
vec2 surfTy = texture2D( uSurfNormal, surfP.xz ).xy * 2.0 - 1.0;
vec2 surfTz = texture2D( uSurfNormal, surfP.xy ).xy * 2.0 - 1.0;
vec3 surfDelta = vec3( 0.0, surfTx.y, surfTx.x ) * surfW.x + vec3( surfTy.x, 0.0, surfTy.y ) * surfW.y + vec3( surfTz.x, surfTz.y, 0.0 ) * surfW.z;
surfDelta -= surfN * dot( surfDelta, surfN );
`;

const SURFACE_FRAGMENT_NORMAL = /* glsl */ `
vec3 surfView = mat3( vSurfAx, vSurfAy, vSurfAz ) * surfDelta * faceDirection;
normal = normalize( normal + surfView * uSurfBase );
`;

const SURFACE_FRAGMENT_COAT = /* glsl */ `
#ifdef USE_CLEARCOAT
  clearcoatNormal = normalize( clearcoatNormal + surfView * uSurfCoat );
#endif
`;

function inject(source: string, anchor: string, code: string, label: string): string {
  if (!source.includes(anchor)) {
    if (process.env.NODE_ENV !== "production") console.warn(`[surface] ${label}: anchor ${anchor} not found`);
    return source;
  }
  return source.replace(anchor, `${anchor}\n${code}`);
}

/**
 * Attach the micro surface named in `material.userData.surface` (set with setSurface) to a lit standard
 * or physical material. Idempotent; a no-op for other materials or when the material has no surface.
 * The scene calls it for every machine material before the first (precompile) frame.
 */
export function installSurface(material: THREE.Material, textures: MachineTextures): void {
  const standard = material as THREE.MeshStandardMaterial;
  const spec = material.userData.surface as { kind?: SurfaceKind; scale?: number; strength?: number } | undefined;
  if (!standard.isMeshStandardMaterial || !spec?.kind || !(spec.kind in SURFACES)) return;
  if (material.userData.surfaceInstalled) return;
  material.userData.surfaceInstalled = true;
  const base = SURFACES[spec.kind];
  const strength = spec.strength ?? 1;
  const rough = base.rough ? textures[base.rough] : null;
  const key = `surf:${rough ? "r" : ""}`;
  material.customProgramCacheKey = () => key;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSurfNormal = { value: textures[base.normal] };
    shader.uniforms.uSurfScale = { value: spec.scale ?? base.scale };
    shader.uniforms.uSurfBase = { value: base.base * strength };
    shader.uniforms.uSurfCoat = { value: base.coat * strength };
    if (rough) {
      shader.uniforms.uSurfRough = { value: rough };
      shader.uniforms.uSurfRough01 = { value: base.rough01 };
    }
    shader.defines = { ...shader.defines, SURF_DETAIL: "" };
    if (rough) shader.defines.SURF_ROUGH = "";
    let vs = shader.vertexShader;
    vs = inject(vs, "#include <common>", SURFACE_VERTEX_PARS, "vertex pars");
    vs = inject(vs, "#include <begin_vertex>", SURFACE_VERTEX, "vertex");
    shader.vertexShader = vs;
    let fs = shader.fragmentShader;
    fs = inject(fs, "#include <common>", SURFACE_FRAGMENT_PARS, "fragment pars");
    fs = inject(fs, "#include <roughnessmap_fragment>", SURFACE_FRAGMENT_ROUGH, "roughness");
    fs = inject(fs, "#include <normal_fragment_maps>", SURFACE_FRAGMENT_NORMAL, "normal");
    fs = inject(fs, "#include <clearcoat_normal_fragment_maps>", SURFACE_FRAGMENT_COAT, "clearcoat");
    shader.fragmentShader = fs;
  };
  material.needsUpdate = true;
}

/** Box-projected UVs for geometry that has none (anisotropic materials derive their tangent from uv). */
export function ensureUv(geometry: THREE.BufferGeometry): void {
  if (geometry.getAttribute("uv")) return;
  const pos = geometry.getAttribute("position");
  const nrm = geometry.getAttribute("normal");
  if (!pos) return;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const ax = nrm ? Math.abs(nrm.getX(i)) : 0;
    const ay = nrm ? Math.abs(nrm.getY(i)) : 1;
    const az = nrm ? Math.abs(nrm.getZ(i)) : 0;
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (ax >= ay && ax >= az) {
      uv[i * 2] = z;
      uv[i * 2 + 1] = y;
    } else if (ay >= az) {
      uv[i * 2] = x;
      uv[i * 2 + 1] = z;
    } else {
      uv[i * 2] = x;
      uv[i * 2 + 1] = y;
    }
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

/* ───────────────────────── build context ───────────────────────── */

/** Mulberry32: small, fast, seeded PRNG in [0, 1). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type BuildContextHandle = {
  ctx: MachineBuildContext;
  /** Every material this machine uses (shared set plus machine-specific), for clipping and fading. */
  materials: THREE.Material[];
  /** Dispose every tracked geometry, texture and material (never the scene's shared textures). */
  dispose(): void;
};

/**
 * Build context for one machine. Pass the scene's shared textures; without them the handle generates
 * (and disposes) a private set, which is only meant for isolated tests.
 */
export function createBuildContext(quality: SceneQuality, seed: number, textures?: MachineTextures): BuildContextHandle {
  const shared = createMachineMaterials();
  const materials: THREE.Material[] = Object.values(shared);
  const disposables: Array<{ dispose(): void }> = [];
  const own = textures ? null : createMachineTextures({ seed: 7, quality });
  const set = textures ?? (own as MachineTextureSet).textures;
  const ctx: MachineBuildContext = {
    materials: shared,
    quality,
    track(item) {
      disposables.push(item);
      return item;
    },
    material(material) {
      materials.push(material);
      return material;
    },
    random: seededRandom(seed),
    textures: set,
    tiled(texture, repeatU, repeatV = repeatU) {
      const copy = texture.clone();
      copy.repeat.set(repeatU, repeatV);
      copy.needsUpdate = true;
      disposables.push(copy);
      return copy;
    },
  };
  return {
    ctx,
    materials,
    dispose() {
      for (const d of disposables) d.dispose();
      for (const m of materials) m.dispose();
      disposables.length = 0;
      own?.dispose();
    },
  };
}

/* ───────────── geometry helpers (all results are tracked) ───────────── */

/** Segment count scaled by quality. */
export function seg(ctx: MachineBuildContext, high: number, low = Math.max(8, Math.round(high / 2))): number {
  return ctx.quality === "high" ? high : low;
}

/** Box with rounded edges, centered on the origin. */
export function roundedBox(
  ctx: MachineBuildContext,
  width: number,
  height: number,
  depth: number,
  radius: number,
  segments = ctx.quality === "high" ? 4 : 2,
): THREE.BufferGeometry {
  const r = Math.min(radius, width / 2, height / 2, depth / 2) * 0.999;
  return ctx.track(new RoundedBoxGeometry(width, height, depth, segments, r));
}

/** Surface of revolution around +Y from [radius, y] pairs. */
export function lathe(
  ctx: MachineBuildContext,
  profile: ReadonlyArray<readonly [number, number]>,
  segments = seg(ctx, 96, 48),
): THREE.LatheGeometry {
  return ctx.track(
    new THREE.LatheGeometry(
      profile.map(([r, y]) => new THREE.Vector2(r, y)),
      segments,
    ),
  );
}

/** Tube along a smooth curve through points (cables, handles, rails). */
export function tube(
  ctx: MachineBuildContext,
  points: ReadonlyArray<readonly [number, number, number]>,
  radius: number,
  tubularSegments = seg(ctx, 64, 24),
  radialSegments = seg(ctx, 10, 6),
): THREE.TubeGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  return ctx.track(new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, false));
}

/** Extrude a 2D outline (XY plane) along +Z by `depth`, with an optional bevel. */
export function extrude(
  ctx: MachineBuildContext,
  outline: ReadonlyArray<readonly [number, number]>,
  depth: number,
  bevel = 0,
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  return ctx.track(
    new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: ctx.quality === "high" ? 3 : 1,
      curveSegments: seg(ctx, 24, 10),
    }),
  );
}

/** Convenience: a mesh with the given geometry and material, positioned. */
export function mesh(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  position?: readonly [number, number, number],
  rotation?: readonly [number, number, number],
): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material);
  if (position) m.position.set(position[0], position[1], position[2]);
  if (rotation) m.rotation.set(rotation[0], rotation[1], rotation[2]);
  return m;
}

/** Frame-rate independent exponential approach: move `current` toward `target` at rate `lambda` per second. */
export function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstepJs(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}
