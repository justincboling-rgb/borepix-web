import * as THREE from "three";
import { createMachineTextures, ensureUv, installSurface, PALETTE } from "./kit";
import type { MachineTextures, SceneQuality } from "./types";

/**
 * The photographic studio shared by the hero scene and the dev machine lab: renderer color pipeline,
 * a procedural lightformer environment (softbox, strip lights, fill card) baked to PMREM, one soft
 * shadow-casting key with a fill and a faint blush rim, a shadow-catcher floor, the contact-shadow
 * decal assets and the shared procedural textures. Everything is procedural; nothing is fetched.
 *
 * The canvas stays transparent: the clear alpha is 0, the floor only darkens (ShadowMaterial), and the
 * environment is used for lighting only (scene.background stays null).
 */

export type ToneMappingName = "neutral" | "agx" | "aces";
export type ShadowFilter = "vsm" | "pcf";

/** Optional look overrides, for side-by-side tuning in the machine lab. The hero uses the defaults. */
export type StudioLook = {
  toneMapping?: ToneMappingName;
  exposure?: number;
  /** scene.environmentIntensity. */
  environment?: number;
  /** Key light intensity. */
  key?: number;
  shadow?: ShadowFilter;
};

/**
 * Defaults. Khronos PBR Neutral: built for product rendering. Base colors and clean whites survive almost
 * untouched up to the shoulder, highlights roll off without the grey veil of AgX or the hue shifts and
 * crushed mid-whites of ACES. The neon accents are toneMapped: false and unaffected either way.
 */
export const STUDIO_DEFAULTS: Required<StudioLook> = {
  toneMapping: "neutral",
  exposure: 1,
  environment: 1,
  key: 1.6,
  shadow: "vsm",
};

/**
 * Shadow filter per quality: variance shadows (two small blur passes, the softest penumbra) on "high";
 * plain PCF on "low" (phones), which needs no extra passes.
 */
const SHADOW_BY_QUALITY: Record<SceneQuality, ShadowFilter> = { high: "vsm", low: "pcf" };

/** Defaults overlaid with the keys of `look` that are actually set (undefined never wins). */
export function resolveLook(look: StudioLook = {}, quality: SceneQuality = "high"): Required<StudioLook> {
  const out = { ...STUDIO_DEFAULTS, shadow: SHADOW_BY_QUALITY[quality] };
  for (const [k, v] of Object.entries(look) as Array<[keyof StudioLook, unknown]>) {
    if (v !== undefined && v !== null) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

const TONE_MAPPING: Record<ToneMappingName, THREE.ToneMapping> = {
  neutral: THREE.NeutralToneMapping,
  agx: THREE.AgXToneMapping,
  aces: THREE.ACESFilmicToneMapping,
};

/** Key direction (toward the light): high, slightly front-left, so the shadow falls back and right. */
const KEY_DIR = new THREE.Vector3(-0.42, 1, 0.5).normalize();
const FILL_DIR = new THREE.Vector3(0.9, 0.35, 0.8).normalize();
/**
 * High behind (about 40 degrees up): side faces get no diffuse and the low hero camera never sees its
 * mirror reflection on horizontal surfaces; only rolled top-rear edges glint.
 */
const RIM_DIR = new THREE.Vector3(0.15, 0.85, -1).normalize();

export type Studio = {
  readonly key: THREE.DirectionalLight;
  readonly floor: THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial>;
  readonly textures: MachineTextures;
  /**
   * Floor decal assets shared by every machine: a unit floor quad (XZ), the radial contact-shadow
   * (ambient occlusion) texture, and the soft light-pool texture that gives the key shadow and the
   * occlusion a lit floor to darken on the near-black page.
   */
  readonly contact: { texture: THREE.Texture; pool: THREE.Texture; geometry: THREE.PlaneGeometry };
  /**
   * Fit the key's shadow camera around a vertical cylinder (radius around the Y axis, world y range)
   * that holds every caster in every pose. Call after the machines are built and normalized.
   */
  fitShadow(radius: number, yMin: number, yMax: number): void;
  /** Prepare every machine material and mesh under `root`: micro surface, clip shadows, shadow flags. */
  prepareMachine(root: THREE.Object3D, materials: Iterable<THREE.Material>): void;
  dispose(): void;
};

/** Color pipeline, tone mapping, shadows and clipping. Safe to call again with another look. */
export function configureRenderer(renderer: THREE.WebGLRenderer, quality: SceneQuality, look: StudioLook = {}): void {
  const l = resolveLook(look, quality);
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = TONE_MAPPING[l.toneMapping];
  renderer.toneMappingExposure = l.exposure;
  renderer.localClippingEnabled = true;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = l.shadow === "vsm" ? THREE.VSMShadowMap : THREE.PCFShadowMap;
}

export function createStudio(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  quality: SceneQuality,
  opts: { floorY: number; seed?: number; look?: StudioLook },
): Studio {
  const look = resolveLook(opts.look, quality);
  const high = quality === "high";
  const owned: Array<{ dispose(): void }> = [];

  /* environment: lightformers baked to PMREM, lighting only */
  const envTarget = bakeEnvironment(renderer, high);
  owned.push(envTarget);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = look.environment;

  /* key: soft shadows */
  const key = new THREE.DirectionalLight(0xffffff, look.key);
  key.castShadow = true;
  const shadow = key.shadow;
  shadow.mapSize.set(high ? 2048 : 1024, high ? 2048 : 1024);
  if (look.shadow === "vsm") {
    // Variance shadows blur well into a studio penumbra; a tiny bias is enough (no acne, no peter-panning).
    shadow.radius = high ? 7 : 4;
    shadow.blurSamples = high ? 16 : 8;
    shadow.bias = -0.0002;
    shadow.normalBias = 0;
  } else {
    shadow.radius = high ? 3 : 2;
    shadow.bias = -0.0004;
    shadow.normalBias = 0.012;
  }
  shadow.intensity = 1;

  const fill = new THREE.DirectionalLight(0xffffff, 0.35);
  // Brand edge glint only: behind the machine, so it lands on silhouette edges, never on the front faces.
  const rim = new THREE.DirectionalLight(PALETTE.blush, 0.08);
  const lights: THREE.Light[] = [key, fill, rim];
  for (const light of lights) scene.add(light);
  scene.add(key.target, fill.target, rim.target);
  fill.position.copy(FILL_DIR).multiplyScalar(10);
  rim.position.copy(RIM_DIR).multiplyScalar(10);

  /* shadow catcher: only darkens, so the DOM behind the transparent canvas shows through */
  const floorGeometry = new THREE.PlaneGeometry(40, 40);
  floorGeometry.rotateX(-Math.PI / 2);
  const floorMaterial = new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.62, depthWrite: false });
  const floor = new THREE.Mesh(floorGeometry, floorMaterial);
  floor.position.y = opts.floorY;
  floor.receiveShadow = true;
  floor.renderOrder = -2;
  floor.userData.ignoreBounds = true;
  scene.add(floor);
  owned.push(floorGeometry, floorMaterial);

  /* contact shadow (ambient occlusion decal) */
  const contactTexture = createContactTexture();
  const poolTexture = createPoolTexture();
  const contactGeometry = new THREE.PlaneGeometry(1, 1);
  contactGeometry.rotateX(-Math.PI / 2);
  owned.push(contactTexture, poolTexture, contactGeometry);

  /* shared procedural textures */
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const textureSet = createMachineTextures({
    seed: opts.seed ?? 4807,
    quality,
    anisotropy: Math.min(maxAniso, high ? 8 : 4),
  });
  owned.push(textureSet);

  const lightView = new THREE.Matrix4();
  const probe = new THREE.Vector3();

  const studio: Studio = {
    key,
    floor,
    textures: textureSet.textures,
    contact: { texture: contactTexture, pool: poolTexture, geometry: contactGeometry },

    fitShadow(radius, yMin, yMax) {
      const target = new THREE.Vector3(0, (yMin + yMax) / 2, 0);
      key.target.position.copy(target);
      key.position.copy(target).addScaledVector(KEY_DIR, 12);
      key.updateMatrixWorld();
      key.target.updateMatrixWorld();
      lightView.lookAt(key.position, target, THREE.Object3D.DEFAULT_UP).setPosition(key.position).invert();
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      const r = radius * 1.04;
      for (const y of [yMin, yMax]) {
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          probe.set(Math.cos(a) * r, y, Math.sin(a) * r).applyMatrix4(lightView);
          minX = Math.min(minX, probe.x);
          maxX = Math.max(maxX, probe.x);
          minY = Math.min(minY, probe.y);
          maxY = Math.max(maxY, probe.y);
          minZ = Math.min(minZ, probe.z);
          maxZ = Math.max(maxZ, probe.z);
        }
      }
      const cam = shadow.camera;
      const pad = 0.05;
      cam.left = minX - pad;
      cam.right = maxX + pad;
      cam.bottom = minY - pad;
      cam.top = maxY + pad;
      // Camera looks down −z: near/far from the probe depths, with room behind the casters for the floor.
      cam.near = Math.max(0.05, -maxZ - 0.5);
      cam.far = -minZ + (yMax - yMin) * 2 + 1;
      cam.updateProjectionMatrix();
      shadow.needsUpdate = true;
    },

    prepareMachine(root, materials) {
      const set = new Set<THREE.Material>(materials);
      for (const material of set) {
        material.clipShadows = true;
        // Long soft gradients on the white covers band in 8 bits without it (a few ALU ops).
        if ((material as THREE.MeshStandardMaterial).isMeshStandardMaterial) material.dithering = true;
        if (high) installSurface(material, textureSet.textures);
      }
      root.traverse((obj) => {
        const meshObj = obj as THREE.Mesh;
        if (!meshObj.isMesh) return;
        const list = Array.isArray(meshObj.material) ? meshObj.material : [meshObj.material];
        let opaque = true;
        let lit = false;
        for (const m of list) {
          if (!m) continue;
          if (!set.has(m)) {
            m.clipShadows = true;
            if ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial) m.dithering = true;
            if (high) installSurface(m, textureSet.textures);
          }
          if (m.transparent || m.blending !== THREE.NormalBlending || m.opacity < 1) opaque = false;
          if ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
            lit = true;
            if (((m as THREE.MeshPhysicalMaterial).anisotropy ?? 0) > 0 && meshObj.geometry) ensureUv(meshObj.geometry);
          }
        }
        const skip = noShadow(meshObj, root);
        meshObj.castShadow = opaque && !skip;
        meshObj.receiveShadow = opaque && lit && !skip;
      });
    },

    dispose() {
      for (const light of lights) {
        light.removeFromParent();
        light.dispose();
      }
      key.target.removeFromParent();
      fill.target.removeFromParent();
      rim.target.removeFromParent();
      floor.removeFromParent();
      if (scene.environment === envTarget.texture) scene.environment = null;
      for (const d of owned) d.dispose();
      owned.length = 0;
    },
  };
  studio.fitShadow(2.5, opts.floorY, opts.floorY + 2.4);
  return studio;
}

/** True when the mesh or an ancestor (up to `stop`) opts out of shadows. */
function noShadow(obj: THREE.Object3D, stop: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = obj; o; o = o.parent) {
    if (o.userData.noShadow) return true;
    if (o === stop) break;
  }
  return false;
}

/* ───────────────────────── environment ───────────────────────── */

/**
 * A photographic studio as seen from the machine: dark surroundings, a large overhead softbox in line
 * with the key, two tall strip lights (left brighter), a broad low front fill card, a dim neutral floor
 * bounce and a neutral overhead-back rim softbox. Every emitter is neutral white, so white covers stay
 * white; their long, soft-edged reflections are what reads as "product photo".
 */
function bakeEnvironment(renderer: THREE.WebGLRenderer, high: boolean): THREE.WebGLRenderTarget {
  const env = new THREE.Scene();
  env.background = new THREE.Color(0.006, 0.006, 0.007);
  const disposables: Array<{ dispose(): void }> = [];

  const card = (
    width: number,
    height: number,
    intensity: number,
    position: THREE.Vector3,
    falloff: "box" | "strip" | "flat",
  ) => {
    const geometry = new THREE.PlaneGeometry(width, height, 12, 12);
    // Diffuser falloff baked into vertex colors: a hot center easing toward the edges.
    const pos = geometry.getAttribute("position");
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const u = (pos.getX(i) / width) * 2;
      const v = (pos.getY(i) / height) * 2;
      const k =
        falloff === "box" ? 1 - 0.35 * Math.min(1, u * u + v * v) : falloff === "strip" ? 1 - 0.55 * Math.pow(Math.abs(v), 4) - 0.2 * u * u : 1;
      colors[i * 3] = k;
      colors[i * 3 + 1] = k;
      colors[i * 3 + 2] = k;
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false });
    material.color.setScalar(intensity);
    const m = new THREE.Mesh(geometry, material);
    m.position.copy(position);
    m.lookAt(0, 0, 0);
    env.add(m);
    disposables.push(geometry, material);
    return m;
  };

  // Overhead softbox, centred on the key direction.
  card(5.2, 4.2, 5.5, KEY_DIR.clone().multiplyScalar(7), "box");
  // Tall strips: long vertical highlights down the curved corners.
  card(0.9, 6.5, 11, new THREE.Vector3(-6.2, 1.2, 2.4), "strip");
  card(0.7, 6.5, 7, new THREE.Vector3(6.4, 1.2, 1.4), "strip");
  // Neutral overhead-back rim softbox: what dark tops and rear edges reflect at grazing angles.
  card(7, 1.4, 1.6, new THREE.Vector3(0, 4.6, -5.6), "strip");
  // Broad low front fill card, gently lifts faces turned to the camera.
  card(9, 2.2, 0.9, new THREE.Vector3(0, -0.3, 8), "flat");
  // Dim neutral floor bounce.
  const bounce = card(16, 16, 0.12, new THREE.Vector3(0, -3.2, 0), "flat");
  bounce.lookAt(0, 0, 0);
  // No blush emitter here: rough dark plastics reflect a wide, blurred slice of whatever is behind them,
  // so even a small pink card tints every dark top plum. The brand glint comes from the rim light only.

  const pmrem = new THREE.PMREMGenerator(renderer);
  let target: THREE.WebGLRenderTarget;
  try {
    target = pmrem.fromScene(env, high ? 0.008 : 0.02, 0.1, 50, { size: high ? 256 : 128 });
  } finally {
    pmrem.dispose();
    for (const d of disposables) d.dispose();
  }
  return target;
}

/* ───────────────────────── contact shadow ───────────────────────── */

/**
 * Radial ambient-occlusion falloff: a dense core that fades fast, then a long faint tail, like the
 * occlusion of a heavy object standing on a studio floor (straight from the sRGB hex: no tint).
 */
function createContactTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext("2d");
  if (g) {
    const hex = PALETTE.screen;
    const rgb = `${(hex >> 16) & 255}, ${(hex >> 8) & 255}, ${hex & 255}`;
    const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, `rgba(${rgb}, 1)`);
    grad.addColorStop(0.3, `rgba(${rgb}, 0.82)`);
    grad.addColorStop(0.55, `rgba(${rgb}, 0.38)`);
    grad.addColorStop(0.78, `rgba(${rgb}, 0.1)`);
    grad.addColorStop(1, `rgba(${rgb}, 0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * The floor light pool: white with a long soft alpha falloff (the material color sets its brightness).
 * Light spilling from the overhead softbox onto a dark studio floor, fading into the page well before
 * the decal's edge.
 */
function createPoolTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext("2d");
  if (g) {
    const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (let i = 0; i <= 10; i++) {
      const r = i / 10;
      // Smooth (Gaussian-like) falloff, exactly 0 at the rim.
      const a = Math.exp(-4.2 * r * r) * (1 - r * r);
      grad.addColorStop(r, `rgba(255, 255, 255, ${a.toFixed(4)})`);
    }
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
