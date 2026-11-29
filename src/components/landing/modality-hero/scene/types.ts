import type * as THREE from "three";
import type { ModalityId } from "../stages";

/**
 * Contract between the scene orchestrator (modality-scene.ts) and the three procedural machine
 * builders (machines/mri.ts, machines/ct.ts, machines/c-arm.ts).
 *
 * Builders:
 * - Build at real scale in meters, Y up, origin on the floor under the machine's visual center, the
 *   machine's "front" facing +Z. The scene normalizes every machine to the same on-screen height
 *   (bounding box ~2.2 units tall, floor at y = -1.1) and applies the display yaw.
 * - Create every material through `ctx` (the shared set in `ctx.materials`, or `ctx.material(...)` for
 *   machine-specific ones). Never create module-level materials: the scene gives each machine its own
 *   material set so it can clip and fade machines independently during transitions.
 * - Register every geometry and texture with `ctx.track(...)` so the scene can dispose it.
 * - Use `ctx.random()` (seeded) instead of Math.random(), so the model is identical on every load.
 * - Mark helper objects that must not count toward the bounding box (halos, beams, light cones,
 *   sagging cables that hang below the floor) with `object.userData.ignoreBounds = true`.
 * - Render no text, logos or brand marks anywhere, including on screens.
 * - Shadows: the scene sets castShadow / receiveShadow on every opaque mesh and clipShadows on every
 *   material. Opt a mesh (or a whole group) out with `object.userData.noShadow = true` (beams, decals,
 *   thin overlays that would only add acne). Transparent and additive materials never cast.
 */

export type SceneQuality = "high" | "low";

/**
 * Shared procedural textures, generated once per scene (seeded, 256–512 px, tileable, linear data,
 * RepeatWrapping, mipmapped) and disposed by the scene. Never dispose them in a builder. To tile one at
 * a different rate on a UV-mapped part, take a tracked clone with `ctx.tiled(texture, u, v)` (clones
 * share the GPU upload).
 *
 * Most parts need none of this directly: the shared materials already carry their micro detail through
 * a UV-free triplanar "surface" (see `setSurface` in kit.ts), and any machine-specific material gets the
 * same treatment with `setSurface(material, kind)`.
 */
export type MachineTextures = {
  /** Molded / painted plastic orange peel: soft tangent-space normal map (~2.5 cm undulation per 1/12 tile). */
  orangePeel: THREE.Texture;
  /** Brushed metal normal map, grain running along +U (texture x). Pair with `brushedRoughness`. */
  brushedNormal: THREE.Texture;
  /** Brushed metal roughness streaks in G (mean ≈ 0.8, so set `roughness` ≈ target / 0.8). */
  brushedRoughness: THREE.Texture;
  /** Fine stipple of dark textured (VDI-style) plastic, roughness in G (mean ≈ 0.8). */
  grainRoughness: THREE.Texture;
  /** Normal map of the same stipple. */
  grainNormal: THREE.Texture;
  /**
   * Perforated grille mask, 8 × 8 staggered round holes per tile: white = solid, black = hole. Use as
   * `alphaMap` with `alphaTest: 0.5` (holes cut through and cast holed shadows) on a UV-mapped panel.
   */
  ventAlpha: THREE.Texture;
  /** Normal map of the same hole pattern (dimpled rims), for grilles that are not cut through. */
  ventNormal: THREE.Texture;
  /** Soft-touch vinyl / upholstery pebble grain normal map, for cushions, pads and grips. */
  fabricNormal: THREE.Texture;
};

/**
 * UV-free micro surface applied by the scene (triplanar, in the mesh's own space, so it never swims
 * while the machine turns). Set it with `setSurface(material, kind)` from kit.ts; it survives
 * `material.clone()` because it lives in `userData.surface`.
 * - gloss: clearcoat orange peel (white covers, piano black)
 * - satin: matte molded plastic, faint peel plus roughness breakup
 * - metal: horizontal brushed grain plus roughness streaks
 * - grain: fine textured plastic stipple (bases, bezels, keyboards)
 * - rubber: soft stipple for tyres, bumpers, cables
 * - fabric: pebbled vinyl for cushions and pads
 */
export type SurfaceKind = "gloss" | "satin" | "metal" | "grain" | "rubber" | "fabric";

export type MachineMaterials = {
  /** Glossy white clearcoat covers (MeshPhysicalMaterial). */
  shell: THREE.MeshPhysicalMaterial;
  /** Satin grey metal trim, handles, rails. */
  trim: THREE.MeshStandardMaterial;
  /** Dark charcoal plastics: bore liner, bases, keyboards. Kept at or above #26262b so it reads on black. */
  dark: THREE.MeshStandardMaterial;
  /** Near-black rubber: wheels, bumpers, cables, pads. */
  rubber: THREE.MeshStandardMaterial;
  /** Dark glossy glass for screens and the detector face (MeshPhysicalMaterial). */
  glass: THREE.MeshPhysicalMaterial;
  /** Solid neon pink, unlit, not tone mapped: status rings, indicator strips. */
  neon: THREE.MeshBasicMaterial;
  /** Additive blush halo, low opacity, no depth write: soft glows around neon parts. */
  glow: THREE.MeshBasicMaterial;
  /** Satin (eggshell) white molded plastic: secondary covers, handles, columns, the table base. */
  shellMatte: THREE.MeshPhysicalMaterial;
  /**
   * Brushed aluminium (metalness 1, anisotropic). The anisotropic highlight runs along the geometry's
   * +U direction (geometry without UVs gets a box-projected set from the scene); the brushed grain itself
   * is triplanar and horizontal.
   */
  metal: THREE.MeshPhysicalMaterial;
  /** Polished chrome: posts, knobs, hinge pins, small fasteners. Use sparingly. */
  chrome: THREE.MeshPhysicalMaterial;
  /** Piano-black clearcoat plastic: monitor bezels, control pods, accent caps. */
  darkGloss: THREE.MeshPhysicalMaterial;
  /** Soft-touch vinyl upholstery with sheen: table pads, cushions, head rests, arm boards. */
  cushion: THREE.MeshPhysicalMaterial;
  /** A powered-off screen: black glass with crisp studio reflections. */
  screenOff: THREE.MeshPhysicalMaterial;
};

export type MachineBuildContext = {
  materials: MachineMaterials;
  quality: SceneQuality;
  /** Register a disposable (geometry, texture, render target) for teardown; returns it. */
  track<T extends { dispose(): void }>(item: T): T;
  /** Register a machine-specific material (screens, shaders); the scene will clip and fade it too. */
  material<T extends THREE.Material>(material: T): T;
  /** Seeded PRNG in [0, 1). */
  random(): number;
  /** The scene's shared procedural textures (see MachineTextures). Do not dispose them. */
  textures: MachineTextures;
  /**
   * A tracked clone of a shared texture with its own repeat (and optional offset), for UV-mapped use
   * such as `alphaMap` on a grille panel. The clone shares the GPU upload with the original.
   */
  tiled(texture: THREE.Texture, repeatU: number, repeatV?: number): THREE.Texture;
};

export type MachineRig = {
  id: ModalityId;
  /** Root group at real scale (meters). The scene parents and normalizes it. */
  root: THREE.Group;
  /** Display yaw in radians around Y, applied by the scene, for landscape and portrait viewports. */
  displayYaw: { landscape: number; portrait: number };
  /**
   * Advance the idle animation.
   * @param t seconds since the scene started
   * @param dt seconds since the last frame (clamped to ≤ 0.1)
   * @param motion 0–1. 0 under prefers-reduced-motion: hold the rest pose, no movement.
   * @param presence 0–1 visibility of this machine. Skip work when 0.
   * @returns true while something is still moving (the scene keeps rendering), false when settled.
   */
  update(t: number, dt: number, motion: number, presence: number): boolean;
  /** Free anything not registered through ctx.track / ctx.material. Optional. */
  dispose?(): void;
};

export type MachineBuilder = (ctx: MachineBuildContext) => MachineRig;
