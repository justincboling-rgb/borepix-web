/**
 * The five layers of the MRI dome, outermost first. The 3D model (dome-three.ts) is the landing hero's
 * scanner (machines/mri.ts) plus three internal layers built to nest inside its bore (dome-internals.ts).
 *
 * Frame: meters, Y up, bore axis along +Z with the front face and the patient table toward +Z, in the
 * scanner's body space (the hero builder's "mri-body" group; isocenter at z = 0, 1.10 m above the floor).
 * - `explode` is how far the layer travels along the bore axis at full explosion: the cover slides back,
 *   the coils telescope forward out of the magnet and the couch rolls forward, in that order.
 * - `anchor` is where the layer's numbered pin sits. "outline" and "ring" pins ride the layer's outer
 *   surface at axial position `z` (in the layer's own frame, isocenter at 0) and turn with the camera, so a
 *   pin never hides behind its own layer; "point" pins are fixed in the table's cradle frame.
 */
export type DomeAnchor =
  | { kind: "outline"; z: number }
  | { kind: "ring"; radius: number; z: number }
  | { kind: "point"; at: readonly [number, number, number] };

export type DomePart = {
  id: "cover" | "magnet" | "gradient" | "rf" | "table";
  name: string;
  /** Compact chip label for narrow layouts. */
  label: string;
  short: string;
  detail: string;
  /** Three engineering facts printed in the hardware blueprint section. */
  specs: readonly [string, string, string];
  explode: number;
  anchor: DomeAnchor;
};

export const DOME_PARTS: readonly DomePart[] = [
  {
    id: "cover",
    name: "Outer cover",
    label: "Cover",
    short: "Housing · 70 cm bore liner",
    detail: "Composite covers and the bore liner. Everything the patient sees, and the only layer that plays no part in the physics.",
    specs: ["70 cm patient bore on wide-bore systems", "RF-transparent composite liner", "Docking rails and landmark laser"],
    explode: -1.62,
    anchor: { kind: "outline", z: 0.3 },
  },
  {
    id: "magnet",
    name: "Superconducting magnet",
    label: "Magnet",
    short: "B₀ · 3.0 T · 4 K helium",
    detail: "Niobium-titanium windings in liquid helium at 4 K produce the static field, B₀. It is on whether the room is empty or not.",
    specs: ["1.5 T, 3.0 T and 7.0 T clinical and research systems", "NbTi windings at 4 K (−269 °C)", "Persistent current with zero resistance"],
    explode: 0,
    anchor: { kind: "ring", radius: 0.885, z: 0.42 },
  },
  {
    id: "gradient",
    name: "Gradient coils",
    label: "Gradients",
    short: "Gx · Gy · Gz · spatial encoding",
    detail: "Three orthogonal coil sets tilt the field linearly across the bore to encode position. Their switching is the knocking you hear.",
    specs: ["Amplitude up to 80 mT/m", "Slew rate up to 200 T/m/s", "Selects the slice, encodes frequency and phase"],
    explode: 0.9,
    anchor: { kind: "ring", radius: 0.507, z: 0.36 },
  },
  {
    id: "rf",
    name: "RF coil and shielding",
    label: "RF coil",
    short: "B₁ · birdcage · Faraday shield",
    detail: "The birdcage transmits the B₁ excitation pulse at the Larmor frequency and, in many protocols, receives the echo; the shielded room keeps every other radio signal out.",
    specs: ["Larmor frequency 127.7 MHz at 3.0 T", "Birdcage transmit; surface coils receive", "Faraday-shielded room keeps stray RF out"],
    explode: 1.75,
    anchor: { kind: "ring", radius: 0.398, z: 0.3 },
  },
  {
    id: "table",
    name: "Patient table",
    label: "Table",
    short: "Couch · landmark · advance to isocenter",
    detail: "The couch lands the region of interest at isocenter, where B₀ is most homogeneous and the image is truest.",
    specs: ["Lands the region of interest at isocenter", "Detachable couch for a Zone IV emergency", "Coil connectors and restraints on the deck"],
    explode: 1.45,
    anchor: { kind: "point", at: [0, 0.15, 2.5] },
  },
] as const;

/* Material colors for the internal layers live here, not in the components, because WebGL needs numeric
   colors rather than tokens. Neutrals and pinks are the design-system values; copper and stainless are
   the real materials of the coils and the cryostat. */
export const DOME_COLORS = {
  pink: 0xff007f,
  blush: 0xff66c4,
  stainless: 0xc6c9ce,
  polished: 0xdadce0,
  band: 0xb3b6bb,
  composite: 0x2b2c30,
  copper: 0xc07a4c,
  winding: 0x8a5634,
  ceramic: 0xe4e1da,
  deep: 0x1a1a1d,
} as const;
