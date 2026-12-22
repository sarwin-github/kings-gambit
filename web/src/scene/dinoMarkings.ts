import * as T from "three";
import type { DinoRank, DinoSide } from "./dinoSkin";

/**
 * Dinosaur surface detail on top of the hide shader in dinoSkin.ts: depth
 * (curvature cavities, macro skin folds, a stronger dorsal-to-belly value
 * ramp), species markings (bands, blotches, spots, a dorsal dotted line,
 * dorsal feature-scale knobs), healed scars, mud on the feet, dust and wear,
 * the mouth interior, lips, lid edges, and horn and claw keratin.
 *
 * Everything is procedural in bind-pose object space, so it holds still when
 * the figure animates, and it survives the board LOD (which only drops
 * triangles). It adds one vertex attribute, `dinoAux` (vec4), written by
 * {@link writeDinoMarks} in finishDinoSkin before the bakes:
 *   x  fine curvature, signed (+ convex, - concave), relative to its neighbourhood
 *   y  broad curvature, signed (muscle bulges +, the valleys between them -)
 *   z, w by the vertex's gloss tag:
 *     skin (gloss >= .6)  z lip-edge proximity 0..1, w lid-edge proximity 0..1
 *     mouth (.25)         z lip→throat depth 0..1, w gum proximity 0..1 (-1 on the tongue)
 *     keratin (.52)       z base→tip 0..1, w kind (0 claw, 1 horn, 2 beak);
 *     (the casque is .762, the frill .78: both read as skin here)
 *                         dinoUV = (cos, sin) of the angle around its axis
 * Uniforms are per material, placed from the bind-pose bones by
 * {@link placeDinoMarks}. One small shared texture (macro folds, 128²).
 */

type Uniforms = Record<string, T.IUniform>;

// ---------------------------------------------------------------- per-rank look

interface MarkLook {
  /** Band frequency (radians per model unit along z), strength, how far down the sides (normal y). */
  band: [number, number, number];
  /** Where the bands run: "tail" (tail only), "back" (tail to the chest), "all" (tail to the neck). */
  bandSpan: "tail" | "back" | "all";
  /** Blotchy mottling (frequency, strength) on the back and tail; spots (frequency, strength). */
  blotch: [number, number];
  spot: [number, number];
  /** Pale dotted line along the dorsal midline (strength). */
  dots: number;
  /**
   * Feature scales (low cones scattered among the basement scales): strength,
   * spacing (model units), radius as a fraction of the spacing, share of cells
   * with one, the up-facing band they cover (normal.y from, to) and the
   * half-width about the midline (1 = anywhere).
   */
  knob: [number, number, number, number, number, number, number];
  /** Rosettes (a big round scale ringed by small ones): strength, spacing, core radius, share of cells. */
  rosette?: [number, number, number, number];
  /** Rugose, cornified skin over the head bosses (0 = none). */
  rugose?: number;
  /** Scale-top versus crevice value contrast (1 = full). */
  scales: number;
  /** Warm sandy mottling over the hide (0 = none). */
  sand?: number;
  /** Raised scutes down the front of the metatarsus (from the crease grooves). */
  metaScutes?: boolean;
  /** Macro fold strength (0..1) and fold tiles per unit. */
  wrinkle: [number, number];
  /** Dorsal-to-belly value ramp strength. */
  ramp: number;
  /** Mud strength, belly dirt strength. */
  mud: [number, number];
  /** Dorsal tint (linear rgb multiplier) toward the back. */
  backTint: [number, number, number];
  /**
   * Plumage: overlapping contour feathers over the body instead of scales
   * (strength, row spacing in model units, and 1 to leave the back, neck top
   * and head top in short down instead: the pawn).
   */
  plume?: [number, number, number];
}

const LOOK: Record<DinoRank, MarkLook> = {
  p: { metaScutes: true, scales: 0.7, band: [0, 0, 0.3], bandSpan: "back", blotch: [0, 0], spot: [0, 0], dots: 0, knob: [0, 0.02, 0.37, 0.7, 0.3, 0.75, 1], wrinkle: [0.35, 9], ramp: 0.5, mud: [0.8, 0.1], backTint: [1, 1, 1], plume: [1, 0.016, 1] },
  n: { metaScutes: true, scales: 0.85, band: [60, 0.42, 0.05], bandSpan: "all", blotch: [26, 0.35], spot: [0, 0], dots: 0, knob: [0.6, 0.0075, 0.36, 0.9, 0.55, 0.85, 0.0055], wrinkle: [0.8, 11], ramp: 1, mud: [0.9, 0.2], backTint: [0.9, 0.86, 0.82] },
  b: { metaScutes: true, scales: 0.8, band: [90, 0.5, 0.1], bandSpan: "tail", blotch: [0, 0], spot: [64, 0.6], dots: 0, knob: [0, 0.02, 0.37, 0.7, 0.3, 0.75, 1], wrinkle: [0.35, 10], ramp: 0.85, mud: [0.8, 0.15], backTint: [1, 1, 1], plume: [0.85, 0.018, 0] },
  r: { scales: 0.85, band: [34, 0.3, -0.2], bandSpan: "all", blotch: [14, 0.45], spot: [0, 0], dots: 0, knob: [0, 0.02, 0.37, 0.7, 0.3, 0.75, 1], rosette: [1, 0.032, 0.0042, 0.55], wrinkle: [1, 7], ramp: 1.1, mud: [1, 0.45], backTint: [0.84, 0.82, 0.8], sand: 0.5 },
  q: { scales: 0.85, band: [0, 0, 0], bandSpan: "back", blotch: [34, 0.85], spot: [0, 0], dots: 0, knob: [1, 0.0115, 0.27, 0.8, -0.2, 0.35, 1], rugose: 0.8, wrinkle: [0.9, 7.5], ramp: 1.05, mud: [0.9, 0.2], backTint: [0.86, 0.76, 0.7] },
  k: { scales: 0.7, band: [80, 0.55, -0.15], bandSpan: "all", blotch: [20, 0.25], spot: [0, 0], dots: 0.75, knob: [0.55, 0.016, 0.17, 0.35, -0.35, 0.25, 1], rugose: 1, wrinkle: [1, 6.5], ramp: 1.1, mud: [1, 0.2], backTint: [0.82, 0.72, 0.64] },
};

interface ScarSpec {
  /** Anchor between two bones (t along a→b; "@snout" is the snout tip), pushed out to the surface on side x (±1). */
  a: string; b: string; t: number; side: 1 | -1; dy?: number;
  /** Direction in object space (projected onto the surface), length, lines, spacing. */
  dir: [number, number, number]; len: number; lines: number; spacing: number;
  /** Line width in model units (default .0026). */
  width?: number;
}
// Deterministic per rank: claw rakes on the flank, a bite on the neck, a nick on the snout.
const SCARS: Partial<Record<DinoRank, ScarSpec[]>> = {
  // The T. rex: a rake across the muzzle, a bite scar under the eye, a long
  // healed gash down the neck, claw rakes on the flank and one on the thigh.
  k: [
    { a: "Head", b: "@snout", t: 0.72, side: -1, dy: 0.004, dir: [0, 0.85, 0.5], len: 0.036, lines: 3, spacing: 0.0115, width: 0.0034 },
    { a: "Head", b: "@snout", t: 0.3, side: 1, dy: -0.012, dir: [0, 0.3, 1], len: 0.03, lines: 1, spacing: 0.01, width: 0.004 },
    { a: "Neck1", b: "Neck3", t: 0.35, side: 1, dir: [0, 0.55, 0.85], len: 0.1, lines: 1, spacing: 0.01, width: 0.0056 },
    { a: "Spine", b: "Torso", t: 0.45, side: -1, dir: [0, 0.75, 0.66], len: 0.085, lines: 3, spacing: 0.012, width: 0.0036 },
    { a: "ThighL", b: "ShinL", t: 0.25, side: 1, dir: [0, 0.9, -0.4], len: 0.05, lines: 2, spacing: 0.011, width: 0.0034 },
  ],
  q: [
    { a: "Spine", b: "Torso", t: 0.6, side: -1, dir: [0, 0.8, -0.6], len: 0.07, lines: 2, spacing: 0.013 },
    { a: "Head", b: "@snout", t: 0.5, side: 1, dy: 0.008, dir: [0, -0.3, 1], len: 0.035, lines: 1, spacing: 0.01 },
  ],
  r: [
    { a: "Spine", b: "Torso", t: 0.35, side: -1, dir: [0, 0.6, 0.8], len: 0.06, lines: 2, spacing: 0.011 },
  ],
};
const MAX_SCARS = 5;

// ---------------------------------------------------------------- shared texture

let wrinkleTex: T.DataTexture | null = null;
let noiseTex: T.DataTexture | null = null;
let wrinkleSlope = 1;
function h2(x: number, y: number, s: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
/** Tileable value noise with the given integer period. */
function tnoise(x: number, y: number, period: number, s: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const w = (a: number) => ((a % period) + period) % period;
  const a = h2(w(ix), w(iy), s), b = h2(w(ix + 1), w(iy), s), c = h2(w(ix), w(iy + 1), s), d = h2(w(ix + 1), w(iy + 1), s);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
/**
 * Macro skin folds: long, wavy creases running along v, repeating along u,
 * fading in and out (tileable). RG = slope (encoded about .5), B = height.
 */
function wrinkleTexture(): T.DataTexture {
  if (wrinkleTex) return wrinkleTex;
  const S = 128, FOLDS = 7;
  const h = new Float32Array(S * S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      const warp = tnoise(u * 4, v * 3, 4, 1) * 1.3 + tnoise(u * 8, v * 6, 8, 2) * 0.45;
      const ph = (u * FOLDS + warp) * Math.PI * 2;
      // Rounded folds, sharp creases between them.
      const fold = Math.pow(Math.abs(Math.sin(ph * 0.5)), 0.55);
      const fadeAlong = 0.35 + 0.65 * tnoise(u * 3 + 7, v * 5, 3, 3) ** 0.7;
      // A few branching secondary creases.
      const fine = Math.pow(Math.abs(Math.sin((u * FOLDS * 2 + warp * 1.7 + tnoise(u * 16, v * 8, 16, 4) * 0.8) * Math.PI)), 0.7);
      h[x + y * S] = 1 - fadeAlong * (1 - fold) - 0.25 * (1 - fine) * fadeAlong;
    }
  const at = (x: number, y: number) => h[((x + S) % S) + ((y + S) % S) * S];
  const data = new Uint8Array(S * S * 4);
  let slope = 1e-6;
  const gx = new Float32Array(S * S), gy = new Float32Array(S * S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      gx[x + y * S] = ((at(x + 1, y) - at(x - 1, y)) * S) / 2;
      gy[x + y * S] = ((at(x, y + 1) - at(x, y - 1)) * S) / 2;
      slope = Math.max(slope, Math.abs(gx[x + y * S]), Math.abs(gy[x + y * S]));
    }
  slope *= 0.6;
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let i = 0; i < S * S; i++) {
    data[i * 4] = byte(0.5 + 0.5 * Math.max(-1, Math.min(1, gx[i] / slope)));
    data[i * 4 + 1] = byte(0.5 + 0.5 * Math.max(-1, Math.min(1, gy[i] / slope)));
    data[i * 4 + 2] = byte(h[i]);
    data[i * 4 + 3] = 255;
  }
  const tex = new T.DataTexture(data, S, S, T.RGBAFormat, T.UnsignedByteType);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.magFilter = T.LinearFilter;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.colorSpace = T.NoColorSpace;
  tex.name = "dino-wrinkle";
  (tex as T.Texture & { __shared?: boolean }).__shared = true; // pieces.ts must not free it with one figure
  tex.needsUpdate = true;
  wrinkleTex = tex;
  wrinkleSlope = slope;
  return tex;
}

/**
 * Lattice values for the hide's value noise: G holds the value at a texel and
 * R the value 37,17 texels on (the next z layer), so one bilinear fetch gives
 * both z layers. It replaced eight sine hashes a call: the same smooth value
 * noise, with a different random layout.
 */
export function noiseTexture(): T.DataTexture {
  if (noiseTex) return noiseTex;
  const S = 256;
  const h = new Uint8Array(S * S);
  let seed = 0x2545f491;
  for (let i = 0; i < S * S; i++) {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    h[i] = (t ^ (t >>> 14)) & 255;
  }
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const i = (x + y * S) * 4;
      data[i] = h[((x + 37) % S) + ((y + 17) % S) * S];
      data[i + 1] = h[x + y * S];
      data[i + 3] = 255;
    }
  const tex = new T.DataTexture(data, S, S, T.RGBAFormat, T.UnsignedByteType);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.magFilter = tex.minFilter = T.LinearFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = T.NoColorSpace;
  tex.name = "dino-noise";
  (tex as T.Texture & { __shared?: boolean }).__shared = true; // pieces.ts must not free it with one figure
  tex.needsUpdate = true;
  noiseTex = tex;
  return tex;
}

/** The hide's dinoHash and dinoNoise (texture-backed value noise, see noiseTexture). */
export const MARK_NOISE = `
uniform sampler2D uDinoNoiseT;
float dinoHash(vec3 p) {
  return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453123);
}
float dinoNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  vec2 uv = i.xy + vec2(37.0, 17.0) * i.z + f.xy;
  vec2 rg = textureLod(uDinoNoiseT, (uv + 0.5) / 256.0, 0.0).yx;
  return mix(rg.x, rg.y, f.z);
}`;

/** Free the shared fold and noise textures (engine teardown). Rebuilt on demand. */
export function disposeDinoMarks(): void {
  wrinkleTex?.dispose();
  wrinkleTex = null;
  noiseTex?.dispose();
  noiseTex = null;
}

/** Fresh uniforms for one hide material (placeDinoMarks fills the placements). */
export function dinoMarkUniforms(rank: DinoRank, side: DinoSide): Uniforms {
  const L = LOOK[rank];
  const wr = wrinkleTexture();
  return {
    uDinoWrink: { value: wr },
    uDinoNoiseT: { value: noiseTexture() },
    // x strength, y tiles per unit, z bump (slope units: height · tiles · stored slope)
    uDinoWrinkle: { value: new T.Vector3(L.wrinkle[0], L.wrinkle[1], 0.0016 * L.wrinkle[1] * wrinkleSlope) },
    uDinoBand: { value: new T.Vector4(L.band[0], L.band[1], L.band[2], 0) },
    uDinoBandZ: { value: new T.Vector2(1e4, -1e4) },
    uDinoBlotch: { value: new T.Vector4(L.blotch[0], L.blotch[1], L.spot[0], L.spot[1]) },
    // x ramp, y dorsal dots, z black side (1), w quadruped
    uDinoLook: { value: new T.Vector4(L.ramp, L.dots, side === "b" ? 1 : 0, rank === "r" ? 1 : 0) },
    // x knob strength, y knob spacing, w scale contrast
    // x strength, y spacing, z midline half-width, w scale contrast
    uDinoKnob: { value: new T.Vector4(L.knob[0], L.knob[1], L.knob[6], L.scales) },
    // x radius / spacing, y share of cells, zw up-facing band
    uDinoKnob2: { value: new T.Vector4(L.knob[2], L.knob[3], L.knob[4], L.knob[5]) },
    uDinoRose: { value: new T.Vector4(...(L.rosette ?? [0, 1, 0, 0])) },
    uDinoRug: { value: L.rugose ?? 0 },
    uDinoBackTint: { value: new T.Vector3(...L.backTint) },
    uDinoSand: { value: L.sand ?? 0 },
    uDinoMeta: { value: L.metaScutes ? 1 : 0 },
    // x plumage strength, y feather row spacing (model units), z down on the
    // back instead (1), w the tail root's z (placeDinoMarks): the back is in front of it
    uDinoPlume: { value: new T.Vector4(...(L.plume ?? [0, 1, 0]), 0) },
    // x ankle y, y knee y, z mud strength, w belly dirt
    uDinoMud: { value: new T.Vector4(0, 0, 0, 0) },
    // head bone (xyz) and its fade radius (w): no mud on the face
    uDinoHead: { value: new T.Vector4(0, 1e4, 0, 0) },
    // mouth: rugae frequency, tongue groove half-width
    uDinoMouth: { value: new T.Vector2(900, 0.002) },
    uDinoScarA: { value: Array.from({ length: MAX_SCARS }, () => new T.Vector4()) },
    uDinoScarB: { value: Array.from({ length: MAX_SCARS }, () => new T.Vector4()) },
    uDinoScarC: { value: Array.from({ length: MAX_SCARS }, () => new T.Vector4()) },
  };
}

// ---------------------------------------------------------------- GLSL

export const MARK_VERTEX_PARS = `
attribute vec4 dinoAux;
varying vec4 vDinoAux;`;

export const MARK_VERTEX_MAIN = `
vDinoAux = dinoAux;`;

export const MARK_FRAGMENT_PARS = `
uniform sampler2D uDinoWrink;
uniform vec3 uDinoWrinkle;
uniform vec4 uDinoBand;
uniform vec2 uDinoBandZ;
uniform vec4 uDinoBlotch;
uniform vec4 uDinoLook;
uniform vec4 uDinoKnob;
uniform vec4 uDinoKnob2;
uniform vec4 uDinoRose;
uniform float uDinoRug;
uniform vec3 uDinoBackTint;
uniform float uDinoSand;
uniform float uDinoMeta;
uniform vec4 uDinoPlume;
uniform vec4 uDinoMud;
uniform vec4 uDinoHead;
uniform vec2 uDinoMouth;
uniform vec4 uDinoScarA[${MAX_SCARS}];
uniform vec4 uDinoScarB[${MAX_SCARS}];
uniform vec4 uDinoScarC[${MAX_SCARS}];
varying vec4 vDinoAux;
float dinoLum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
// Contour feathers on a plane (x along the body, head toward +x; y around it):
// staggered columns, each feather an ellipse from its base back to its tip,
// the one further forward lying on top. Returns (shade, height, occlusion).
vec3 dinoPlume(vec2 q) {
  float col = floor(q.x);
  vec4 top = vec4(-1e3, 0.0, 0.0, 2.0); // column, t (base 0 .. tip 1), across, rr
  for (int k = 0; k <= 2; k++) {
    float c = col + float(k);
    float off = 0.5 * mod(c, 2.0);
    float r0 = floor(q.y - off + 0.5);
    for (int m = -1; m <= 1; m++) {
      vec2 d = q - vec2(c, r0 + float(m) + off);
      vec2 e = vec2((d.x + 0.58) / 0.64, d.y / 0.56);
      float rr = dot(e, e);
      if (rr < 1.0 && c >= top.x) top = vec4(c, clamp(-d.x / 1.22, 0.0, 1.0), e.y, rr);
    }
  }
  if (top.x < -1e2) return vec3(1.0, 0.0, 1.0);
  // The shadow the feather in front casts just past its edge.
  float shadow = 0.0;
  for (int k = 1; k <= 2; k++) {
    float c = top.x + float(k);
    float off = 0.5 * mod(c, 2.0);
    float r0 = floor(q.y - off + 0.5);
    for (int m = -1; m <= 1; m++) {
      vec2 d = q - vec2(c, r0 + float(m) + off);
      vec2 e = vec2((d.x + 0.58) / 0.64, d.y / 0.56);
      shadow = max(shadow, 1.0 - smoothstep(1.0, 1.45, dot(e, e)));
    }
  }
  float t = top.y, ac = abs(top.z);
  float barb = 0.5 + 0.5 * sin((t * 7.0 + ac * 4.0) * 6.2832);
  float shade = (0.84 + 0.22 * smoothstep(0.35, 1.0, t)) * (0.94 + 0.06 * barb) * (1.0 + 0.08 * (1.0 - smoothstep(0.0, 0.07, ac)));
  shade *= 1.0 + 0.06 * smoothstep(0.75, 0.98, top.w);
  float height = sqrt(max(0.0, 1.0 - top.w)) * (0.5 + 0.5 * t) + 0.08 * barb;
  return vec3(shade, height, 1.0 - 0.45 * shadow);
}`;

/**
 * Appended to the hide shader's colour code. Reads its locals (dinoN, dinoW,
 * dinoS, dinoDetail, dinoCrease, dinoPx, dinoEyeM, dinoToothM, dinoFrillM,
 * dinoHideM) and adds to dinoFoldG (object-space relief) and dinoMarkH
 * (a height for the screen-space bump in MARK_NORMAL).
 */
export const MARK_COLOR = `
vec3 dinoP = vDinoP.xyz;
float dinoGlv = vDinoP.w;
// Soft toward the rougher skin tags, so a beak or claw edge that cuts across
// triangles blends instead of stepping.
float dinoKerS = step(0.508, dinoGlv) * (1.0 - smoothstep(0.004, 0.2, dinoGlv - 0.52));
float dinoMouthM = 1.0 - step(0.012, abs(dinoGlv - 0.25));
float dinoCasqM = 1.0 - step(0.006, abs(dinoGlv - 0.762));
float dinoFaceM = 1.0 - step(0.008, abs(dinoGlv - 0.74));
float dinoSkinM = dinoHideM * (1.0 - dinoKerS) * (1.0 - dinoMouthM);
float dinoBodyM = dinoSkinM * (1.0 - dinoFrillM) * (1.0 - dinoCasqM);
float dinoMarkH = 0.0;
float dinoMud = 0.0;
float dinoMudWet = 0.0;
float dinoScar = 0.0;
float dinoScarRim = 0.0;
float dinoWrinkV = 0.0;
float dinoKerR = 0.0;
float dinoUp = dinoN.y;
// Far from the camera the scale relief averages out: the cavities and broad
// value changes carry the form instead, a little stronger the smaller the
// figure is on screen.
float dinoFar = smoothstep(0.25, 1.2, dinoPx);
// ---- depth: curvature cavities and muscle separation
{
  float dinoCv = vDinoAux.x, dinoCb = vDinoAux.y;
  float dinoCav = clamp(1.0 + (0.6 + 0.5 * dinoFar) * min(dinoCv, 0.0) + (0.22 + 0.1 * dinoFar) * max(dinoCv, 0.0) + (0.42 + 0.38 * dinoFar) * dinoCb, 0.3, 1.22);
  // Armpits, groin, knee backs, the tail base and under the neck: deeper.
  dinoCav *= 1.0 - 0.2 * smoothstep(-0.05, -0.5, dinoCb);
  diffuseColor.rgb *= mix(1.0, dinoCav, dinoSkinM);
}
// ---- dorsal-to-belly: a darker, tinted back, a paler belly
{
  float dinoRamp = smoothstep(-0.55, 0.9, dinoUp);
  vec3 dinoBack = mix(vec3(1.0), uDinoBackTint, smoothstep(0.1, 0.9, dinoUp));
  // The frill too, so it carries the head and back tone (it read stuck on).
  diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(1.16), vec3(0.74) * dinoBack, dinoRamp), uDinoLook.x * (dinoBodyM + 0.8 * dinoFrillM * dinoSkinM));
}
// ---- raptor foot scutes: dark creased grooves, lighter smoother keratin-like tops
float dinoMetaM = 0.0;
if (uDinoMeta > 0.0) {
  dinoMetaM = (1.0 - smoothstep(uDinoMud.x * 1.0, uDinoMud.x * 1.25, dinoP.y)) * smoothstep(0.05, 0.45, dinoN.z) * dinoSkinM;
  if (dinoMetaM > 0.0) {
    float dinoGrv = smoothstep(0.03, 0.35, dinoCrease);
    diffuseColor.rgb *= mix(1.0, 1.0 - 0.5 * dinoGrv, dinoMetaM);
    // Tops only a shade lighter (brighter tops read as a pale cuff under the shin).
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.06, 0.6 * dinoMetaM * (1.0 - dinoGrv));
    dinoMarkH -= 0.0005 * dinoGrv * dinoMetaM;
    dinoDetail *= 1.0 - 0.4 * dinoMetaM * (1.0 - dinoGrv);
  }
}
// ---- warm sandy mottling (the rook), from the shared low noise
if (uDinoSand > 0.0) {
  float dinoSandM = smoothstep(0.42, 0.68, dinoN9) * dinoBodyM;
  diffuseColor.rgb *= mix(vec3(1.0), vec3(1.14, 1.03, 0.82), uDinoSand * dinoSandM);
  diffuseColor.rgb *= 1.0 - 0.12 * uDinoSand * smoothstep(0.35, 0.15, dinoN9) * dinoBodyM;
}
// ---- plumage (pawn, bishop): overlapping contour feathers over the body,
// rows along the body, each feather's tip lighter, a cast shadow under the
// edge of the feather in front; the scale cells are faded under it (hide).
float dinoPlumeM = uDinoPlume.x * dinoBodyM * (1.0 - dinoFaceM) * smoothstep(uDinoMud.y, uDinoMud.y * 1.5, dinoP.y);
// Not on pixels between the face (.74) and casque (.762) tags: a triangle
// across the crest's edge read as body there and drew feather rows (the
// bishop's striped band along the crest).
dinoPlumeM *= 1.0 - step(0.744, dinoGlv) * (1.0 - step(0.768, dinoGlv));
// The pawn: no feather rows on top of the body, neck and head (in front of
// the tail root, facing up); short soft down there instead, fine strands along the
// body and a broad soft mottle, never scale cells.
float dinoDorsal = uDinoPlume.z * smoothstep(0.1, 0.5, dinoN.y) * smoothstep(uDinoPlume.w - 0.03, uDinoPlume.w + 0.01, dinoP.z);
if (dinoDorsal > 0.001) {
  float dinoDk = uDinoPlume.x * dinoBodyM * dinoDorsal * (1.0 - 0.7 * dinoFar);
  float dinoDn = dinoNoise(vec3(dinoP.x * 700.0, dinoP.y * 700.0, dinoP.z * 90.0)) * 0.6 +
    dinoNoise(vec3(dinoP.x * 1500.0, dinoP.y * 1500.0, dinoP.z * 200.0) + 3.1) * 0.4;
  float dinoDm2 = dinoNoise(dinoP * 28.0 + 5.7);
  diffuseColor.rgb *= mix(1.0, (0.9 + 0.2 * dinoDn) * (0.92 + 0.16 * dinoDm2), dinoDk);
  dinoMarkH += 0.00012 * (dinoDn - 0.5) * dinoDk * (1.0 - dinoFar);
  dinoPlumeM *= 1.0 - dinoDorsal;
}
if (dinoPlumeM > 0.001 && dinoFar < 0.98) {
  vec2 dinoPq = vec2(dinoP.z, 0.0) / uDinoPlume.y;
  vec3 dinoPa = dinoPlume(vec2(dinoPq.x, dinoP.y / uDinoPlume.y * 1.15));
  vec3 dinoPb = dinoPlume(vec2(dinoPq.x, dinoP.x / uDinoPlume.y * 1.15 + 0.37));
  float dinoPs = smoothstep(0.35, 0.75, abs(dinoN.y));
  vec3 dinoPl = mix(dinoPa, dinoPb, dinoPs);
  // Kept at part strength at board distance (the coat read flat there), gone before the rows alias.
  float dinoPk = dinoPlumeM * (1.0 - 0.6 * dinoFar) * (1.0 - smoothstep(0.9, 0.98, dinoFar));
  diffuseColor.rgb *= mix(1.0, dinoPl.x * dinoPl.z, dinoPk);
  dinoMarkH += 0.22 * uDinoPlume.y * dinoPl.y * dinoPlumeM * (1.0 - dinoFar);
}
// ---- ground contact: the underside and inner legs in the body shadow, dust up from the feet
{
  float dinoUnder = smoothstep(0.0, -0.8, dinoUp) * dinoBodyM;
  float dinoInner = smoothstep(0.15, 0.75, -sign(dinoP.x) * dinoN.x) * (1.0 - smoothstep(uDinoMud.y, uDinoMud.y * 2.2, dinoP.y)) * dinoBodyM;
  diffuseColor.rgb *= 1.0 - 0.16 * dinoUnder - 0.18 * dinoInner;
  float dinoDustUp = (1.0 - smoothstep(0.0, uDinoMud.y * 1.4, dinoP.y)) * dinoSkinM;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dinoLum(diffuseColor.rgb)) * vec3(1.12, 1.0, 0.82) + vec3(0.018, 0.015, 0.01), 0.3 * dinoDustUp);
}
// ---- scales: lit tops, dark crevices; worn paler tips on the back, dust in the cracks
{
  float dinoTop = smoothstep(0.12, 0.85, dinoS.b);
  float dinoSc = dinoDetail * dinoSkinM * (1.0 - dinoFar * 0.3) * (1.0 - 0.55 * dinoFaceM);
  // Per-scale hue: the cell value baked into the albedo, read back as a warm
  // or cool shift (averages out at a distance with the mips).
  float dinoCellV = clamp(2.0 * dinoS.a / (0.82 + 0.18 * dinoS.b) * 0.9 - 1.0, -0.15, 0.15);
  diffuseColor.rgb *= 1.0 + dinoCellV * vec3(0.55, 0.05, -0.6) * dinoDetail * dinoSkinM;
  diffuseColor.rgb *= mix(1.0, 1.0 - 0.38 * uDinoKnob.w + 0.62 * uDinoKnob.w * dinoTop, dinoSc);
  float dinoWear = smoothstep(0.72, 0.95, dinoS.b) * smoothstep(0.25, 0.85, dinoUp) * dinoSc;
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.22 + vec3(0.012, 0.01, 0.007), 0.55 * dinoWear * uDinoKnob.w);
  float dinoDust = (1.0 - dinoTop) * smoothstep(0.1, 0.8, dinoUp) * dinoSc;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.13, 0.095), 0.16 * dinoDust);
}
// ---- feature scales: low cones scattered among the basement scales (studs
// on Carnotaurus, sparse flank cones on T. rex, a spine row on the raptor)
if (uDinoKnob.x > 0.0) {
  float dinoKd = smoothstep(uDinoKnob2.z, uDinoKnob2.w, dinoUp) * dinoBodyM * (1.0 - dinoFaceM) *
    (1.0 - smoothstep(uDinoKnob.z * 0.6, uDinoKnob.z, abs(dinoP.x))) * (1.0 - dinoFar) *
    smoothstep(uDinoMud.y, uDinoMud.y * 1.35, dinoP.y);
  if (dinoKd > 0.0) {
    vec3 dinoKc = floor(dinoP / uDinoKnob.y);
    vec3 dinoKj = vec3(dinoHash(dinoKc), dinoHash(dinoKc + 7.1), dinoHash(dinoKc + 3.7));
    vec3 dinoKo = (dinoKc + 0.5 + 0.5 * (dinoKj - 0.5)) * uDinoKnob.y;
    // Distance along the surface (the normal part dropped), so flank studs stay round.
    vec3 dinoKv = dinoP - dinoKo;
    dinoKv -= dinoN * dot(dinoKv, dinoN);
    float dinoKrad = uDinoKnob.y * uDinoKnob2.x * (0.8 + 0.4 * dinoKj.x);
    float dinoKr = length(dinoKv) / dinoKrad;
    float dinoKon = step(1.0 - uDinoKnob2.y, dinoKj.y) * dinoKd * uDinoKnob.x;
    if (dinoKon > 0.0 && dinoKr < 1.4) {
      float dinoKn = (1.0 - smoothstep(0.0, 1.0, dinoKr)) * dinoKon;
      // A cone about .7 of its diameter tall, a worn paler top, a dark groove at its foot.
      dinoMarkH += 1.4 * dinoKrad * dinoKn * (1.0 - dinoKr * 0.6);
      dinoDetail *= 1.0 - 0.6 * dinoKn;
      diffuseColor.rgb *= 1.0 + 0.2 * dinoKn * dinoKn - 0.2 * dinoKon * smoothstep(0.8, 1.0, dinoKr) * (1.0 - smoothstep(1.0, 1.35, dinoKr));
    }
  }
}
// ---- rosettes (Protoceratops): a large round scale in a ring of smaller ones
if (uDinoRose.x > 0.0) {
  float dinoRm = smoothstep(-0.2, 0.25, dinoUp) * dinoBodyM * (1.0 - dinoFaceM) * (1.0 - dinoFar) *
    smoothstep(uDinoMud.y, uDinoMud.y * 1.35, dinoP.y);
  if (dinoRm > 0.0) {
    vec3 dinoRc = floor(dinoP / uDinoRose.y);
    vec3 dinoRj = vec3(dinoHash(dinoRc + 1.3), dinoHash(dinoRc + 5.9), dinoHash(dinoRc + 2.2));
    vec3 dinoRv = dinoP - (dinoRc + 0.5 + 0.4 * (dinoRj - 0.5)) * uDinoRose.y;
    dinoRv -= dinoN * dot(dinoRv, dinoN);
    float dinoRR = uDinoRose.z * (0.8 + 0.4 * dinoRj.x);
    float dinoRr = length(dinoRv) / dinoRR;
    float dinoRon = step(1.0 - uDinoRose.w, dinoRj.y) * dinoRm * uDinoRose.x;
    if (dinoRon > 0.0 && dinoRr < 2.3) {
      // Ring scales: seven to nine around the core, in polar sectors.
      vec3 dinoT1 = normalize(cross(dinoN, vec3(0.0, 0.0, 1.0)) + vec3(1e-4));
      float dinoAng = atan(dot(dinoRv, cross(dinoN, dinoT1)), dot(dinoRv, dinoT1));
      float dinoNs = 7.0 + floor(dinoRj.z * 3.0);
      float dinoSec = (fract(dinoAng / 6.2832 * dinoNs + dinoRj.z * 7.0) - 0.5) * 6.2832 / dinoNs * 1.6;
      float dinoRs = length(vec2(dinoRr - 1.6, dinoSec)) / 0.48;
      float dinoCore = 1.0 - smoothstep(0.86, 1.0, dinoRr);
      float dinoRing = (1.0 - smoothstep(0.7, 1.0, dinoRs)) * (1.0 - dinoCore);
      float dinoDome = sqrt(max(0.0, 1.0 - dinoRr * dinoRr)) + 0.45 * sqrt(max(0.0, 1.0 - dinoRs * dinoRs));
      float dinoGroove = (smoothstep(0.82, 1.0, dinoRr) * (1.0 - smoothstep(1.0, 1.15, dinoRr)) + smoothstep(0.75, 1.0, dinoRs) * (1.0 - smoothstep(1.0, 1.2, dinoRs)) * step(1.0, dinoRr)) * (1.0 - smoothstep(2.0, 2.3, dinoRr));
      dinoMarkH += 0.55 * dinoRR * dinoDome * dinoRon;
      dinoDetail *= 1.0 - 0.75 * (dinoCore + 0.6 * dinoRing) * dinoRon;
      // The core partly unpigmented (paler), as on Psittacosaurus; dirt in the grooves.
      diffuseColor.rgb *= 1.0 + (0.08 * dinoCore + 0.03 * dinoRing) * dinoRon - 0.18 * dinoGroove * dinoRon;
    }
  }
}
// ---- rugose, cornified skin over the head bosses (patches on the top of the head)
if (uDinoRug > 0.0) {
  float dinoHd = 1.0 - smoothstep(uDinoHead.w * 0.75, uDinoHead.w * 1.05, distance(dinoP, uDinoHead.xyz));
  float dinoRgm = dinoHd * smoothstep(0.3, 0.75, dinoUp) * dinoSkinM * (1.0 - dinoEyeM) * uDinoRug * (1.0 - dinoFar);
  if (dinoRgm > 0.0) {
    dinoRgm *= smoothstep(0.38, 0.6, dinoNoise(dinoP * 38.0 + 3.3));
    float dinoCk = 1.0 - smoothstep(0.0, 0.06, abs(dinoNoise(dinoP * 150.0) - 0.5));
    float dinoBumpR = dinoNoise(dinoP * 420.0 + 1.9);
    dinoMarkH += (0.0005 * (dinoBumpR - 0.5) - 0.0004 * dinoCk) * dinoRgm;
    dinoDetail *= 1.0 - 0.7 * dinoRgm;
    diffuseColor.rgb *= 1.0 - (0.12 + 0.3 * dinoCk) * dinoRgm;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dinoLum(diffuseColor.rgb)) * vec3(1.04, 1.0, 0.92), 0.35 * dinoRgm);
  }
}
// ---- macro skin folds (neck, flanks, shoulders, thighs)
if (uDinoWrinkle.x > 0.0 && dinoBodyM > 0.0) {
  float dinoSide = smoothstep(0.15, 0.75, abs(dinoN.x));
  float dinoConc = smoothstep(-0.05, -0.45, vDinoAux.y);
  float dinoWa2 = uDinoWrinkle.x * dinoBodyM * (0.3 + 0.7 * max(max(dinoCrease, dinoSide * 0.8), dinoConc)) * (1.0 - 0.6 * dinoFaceM) *
    smoothstep(uDinoMud.x, uDinoMud.y, dinoP.y) * (1.0 - dinoFar);
  // Zoomed out the folds go too (they tiled like the cells). Sampled only where the folds show, and only on the planes with weight.
  if (dinoWa2 > 0.002) {
    vec3 dinoWp = dinoP * uDinoWrinkle.y;
    float dinoWh = 0.0;
    vec3 dinoWg = vec3(0.0);
    if (dinoW.x > 0.0) { vec4 t = texture2D(uDinoWrink, dinoWp.zy); vec2 g = t.rg * 2.0 - 1.0; dinoWh += t.b * dinoW.x; dinoWg += dinoW.x * vec3(0.0, g.y, g.x); }
    if (dinoW.y > 0.0) { vec4 t = texture2D(uDinoWrink, dinoWp.zx + vec2(0.37, 0.11)); vec2 g = t.rg * 2.0 - 1.0; dinoWh += t.b * dinoW.y; dinoWg += dinoW.y * vec3(g.y, 0.0, g.x); }
    if (dinoW.z > 0.0) { vec4 t = texture2D(uDinoWrink, dinoWp.yx + vec2(0.71, 0.53)); vec2 g = t.rg * 2.0 - 1.0; dinoWh += t.b * dinoW.z; dinoWg += dinoW.z * vec3(g.y, g.x, 0.0); }
    dinoFoldG += dinoWg * (uDinoWrinkle.z * dinoWa2);
    dinoWrinkV = dinoWa2 * (1.0 - dinoWh);
    diffuseColor.rgb *= 1.0 - 0.42 * dinoWrinkV;
  }
}
// ---- species markings: bands, blotches, spots, the dorsal dotted line
{
  float dinoZf = smoothstep(uDinoBandZ.x, uDinoBandZ.x + 0.05, dinoP.z) * (1.0 - smoothstep(uDinoBandZ.y - 0.05, uDinoBandZ.y, dinoP.z));
  if (uDinoBand.y > 0.0 && dinoZf > 0.0) {
    // Thin, wavy transverse bands that bend back down the sides (chevrons),
    // fork and break up.
    float dinoNM = dinoNoise(dinoP * 23.0 + 4.0);
    float dinoBw = dinoNoise(dinoP * vec3(7.0, 9.0, 5.0)) * 2.4 + dinoNM * 0.9;
    float dinoBph = dinoP.z * uDinoBand.x + abs(dinoP.x) * uDinoBand.x * 0.45 + dinoBw;
    float dinoB = smoothstep(0.15, 0.65, sin(dinoBph));
    // Where a band is under about three pixels, its mean instead (no shimmer).
    dinoB = mix(dinoB, 0.33, smoothstep(0.9, 1.8, fwidth(dinoBph)));
    // Breaks along each band (the warp octave, reused).
    dinoB *= smoothstep(0.25, 0.6, 1.25 - dinoNM);
    float dinoBd = smoothstep(uDinoBand.z, uDinoBand.z + 0.55, dinoUp);
    diffuseColor.rgb *= 1.0 - uDinoBand.y * dinoB * dinoBd * dinoZf * dinoBodyM;
  }
  if (uDinoBlotch.y > 0.0) {
    // Irregular dark blotches, densest along the back.
    float dinoN1 = dinoNoise(dinoP * uDinoBlotch.x) * 0.65 + dinoNoise(dinoP * uDinoBlotch.x * 2.3 + 5.0) * 0.35;
    float dinoBl = smoothstep(0.47, 0.6, dinoN1) * smoothstep(-0.3, 0.6, dinoUp);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.42, 0.36, 0.33), uDinoBlotch.y * dinoBl * dinoBodyM);
  }
  if (uDinoBlotch.w > 0.0) {
    float dinoSp = dinoNoise(dinoP * uDinoBlotch.z) * 0.7 + dinoNoise(dinoP * uDinoBlotch.z * 2.2 + 9.0) * 0.3;
    float dinoSpm = smoothstep(0.6, 0.67, dinoSp) * smoothstep(0.0, 0.5, dinoUp) * (1.0 - dinoZf * step(0.5, uDinoBand.y));
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.62, 0.36, 0.26), uDinoBlotch.w * dinoSpm * dinoBodyM);
  }
  if (uDinoLook.y > 0.0 && abs(dinoP.x) < 0.012 && dinoUp > 0.5 && dinoFar < 1.0) {
    // Pale dots along the spine (on the osteoderm bumps where there are some).
    // Small irregular cream dots, each with its own size and a sideways jitter.
    float dinoDz = dinoP.z * 34.0 + dinoNoise(dinoP * 20.0) * 0.4;
    float dinoDi = floor(dinoDz);
    vec3 dinoDh = vec3(dinoHash(vec3(dinoDi, 1.0, 2.0)), dinoHash(vec3(dinoDi, 5.0, 1.0)), dinoHash(vec3(dinoDi, 3.0, 7.0)));
    float dinoDc = (fract(dinoDz) - 0.5 + 0.25 * (dinoDh.z - 0.5)) / 34.0;
    float dinoDr = length(vec2(dinoP.x - 0.006 * (dinoDh.y - 0.5), dinoDc)) * (1.0 + 0.35 * dinoNoise(dinoP * 900.0));
    float dinoDs = 0.0014 + 0.0016 * dinoDh.y;
    float dinoDm = (1.0 - smoothstep(dinoDs * 0.5, dinoDs, dinoDr)) * step(0.35, dinoDh.x) *
      smoothstep(0.55, 0.85, dinoUp) * dinoBodyM * uDinoLook.y * dinoZf * (1.0 - 0.8 * dinoFar);
    vec3 dinoCream = vec3(0.32, 0.27, 0.17) * (1.0 - 0.45 * uDinoLook.z);
    diffuseColor.rgb = mix(diffuseColor.rgb, max(diffuseColor.rgb * 1.35, dinoCream), 0.7 * dinoDm);
    dinoMarkH += 0.0006 * dinoDm;
  }
}
// ---- the casque: horn with fine growth striations along it and a soft
// mottle; the frill: fine bone pits (no ribs)
float dinoCasqN = 0.0;
if (dinoCasqM > 0.0) {
  // Fine and soft: strong y-only lines turned into thick stripes where the
  // crest's flank lies nearly flat.
  float dinoCs = dinoNoise(vec3(dinoP.x * 260.0, dinoP.y * 520.0, dinoP.z * 260.0));
  dinoCasqN = dinoNoise(dinoP * 60.0 + 2.3);
  diffuseColor.rgb *= mix(1.0, (0.88 + 0.2 * dinoCs) * (0.86 + 0.28 * dinoCasqN), dinoCasqM);
  // Warm horn, not grey: a touch more red-yellow, less blue.
  diffuseColor.rgb *= mix(vec3(1.0), vec3(1.06, 0.98, 0.84), dinoCasqM);
  dinoMarkH += 0.00003 * (dinoCs - 0.5) * dinoCasqM;
}
if (dinoFrillM > 0.0) {
  float dinoPit = smoothstep(0.62, 0.75, dinoNoise(dinoP * 420.0));
  diffuseColor.rgb *= 1.0 - dinoFrillM * (0.42 * dinoCrease + 0.1 * dinoPit);
  dinoMarkH -= dinoFrillM * (0.0004 * dinoCrease + 0.00006 * dinoPit);
}
// ---- healed scars: thin, pale pinkish-grey, slightly raised, no scales
for (int i = 0; i < ${MAX_SCARS}; i++) {
  vec4 dinoA = uDinoScarA[i];
  if (dinoA.w <= 0.0) continue;
  vec4 dinoB2 = uDinoScarB[i];
  vec4 dinoC = uDinoScarC[i];
  vec3 dinoD = dinoP - dinoA.xyz;
  float dinoAl = dot(dinoD, dinoB2.xyz);
  float dinoDp = dot(dinoD, dinoC.xyz);
  // Outside the scar box: skip the rest (and its noise).
  if (abs(dinoDp) > 0.03 || abs(dinoAl) > dinoA.w) continue;
  vec3 dinoSd = cross(dinoC.xyz, dinoB2.xyz);
  float dinoAc = dot(dinoD, dinoSd);
  float dinoLines = floor(dinoB2.w), dinoWid = fract(dinoB2.w) * 0.01;
  float dinoOff = (dinoLines - 1.0) * 0.5;
  float dinoK = clamp(floor(dinoAc / dinoC.w + dinoOff + 0.5), 0.0, dinoLines - 1.0);
  float dinoAl2 = dinoAl - dinoA.w * 0.18 * (dinoK - dinoOff);
  float dinoLen = dinoA.w * (0.55 + 0.45 * fract(sin(dinoK * 12.9898 + float(i) * 3.1) * 43758.55));
  float dinoLa = dinoAc - (dinoK - dinoOff) * dinoC.w + 0.0005 * sin(dinoAl2 * 260.0 + dinoK) + 0.00025 * sin(dinoAl2 * 700.0);
  float dinoTp = 1.0 - smoothstep(dinoLen * 0.3, dinoLen * 0.5, abs(dinoAl2));
  // Broken strokes (gaps along each line) and an irregular width, from one noise.
  float dinoBn = dinoNoise(vec3(dinoAl2 * 160.0, dinoK * 3.1 + float(i), 0.7));
  float dinoBrk = smoothstep(0.22, 0.36, dinoBn);
  float dinoWd = dinoWid * (0.35 + 0.65 * dinoTp) * (0.7 + 0.6 * dinoBn);
  float dinoRim = (1.0 - smoothstep(dinoWd, dinoWd * 1.9, abs(dinoLa))) * dinoTp * dinoBrk *
    (1.0 - smoothstep(0.015, 0.03, abs(dinoDp))) * smoothstep(0.2, 0.5, dot(dinoN, dinoC.xyz));
  dinoScarRim = max(dinoScarRim, dinoRim);
  float dinoM = dinoBrk * (1.0 - smoothstep(dinoWd * 0.35, dinoWd, abs(dinoLa))) * dinoTp *
    (1.0 - smoothstep(0.015, 0.03, abs(dinoDp))) * smoothstep(0.2, 0.5, dot(dinoN, dinoC.xyz));
  dinoScar = max(dinoScar, dinoM);
}
if (dinoScarRim > 0.0) {
  dinoScarRim *= dinoSkinM;
  // A darker, raised rim of scar tissue either side of the healed line.
  diffuseColor.rgb *= 1.0 - 0.45 * dinoScarRim * (1.0 - dinoScar);
  dinoMarkH += 0.00025 * dinoScarRim;
  dinoScar *= dinoSkinM;
  // Paler, part desaturated and warm (a cool grey read as chalk).
  vec3 dinoScC = mix(diffuseColor.rgb * 1.3, vec3(dinoLum(diffuseColor.rgb)) * vec3(1.38, 1.26, 1.12), 0.45);
  diffuseColor.rgb = mix(diffuseColor.rgb, dinoScC, 0.8 * dinoScar);
  dinoDetail *= 1.0 - 0.85 * dinoScar;
  dinoMarkH += 0.00035 * dinoScar;
}
// ---- mud on the feet and lower legs, drips, dirt on the belly
if (uDinoMud.z > 0.0 && dinoP.y < uDinoMud.y * 1.5) {
  float dinoM1 = dinoNoise(dinoP * 55.0), dinoM2 = dinoNoise(dinoP * 190.0 + 3.1);
  float dinoDrip = dinoNoise(vec3(dinoP.x * 260.0, dinoP.y * 14.0, dinoP.z * 260.0));
  float dinoTopY = mix(uDinoMud.x * 0.45, mix(uDinoMud.x, uDinoMud.y, 0.45), dinoM1) + (uDinoMud.y - uDinoMud.x) * 0.45 * smoothstep(0.66, 0.86, dinoDrip);
  // The rook (reference): only faint dry dirt on the toes and claws, fading
  // out with no edge (a hard splash line read as socks or hooves).
  float dinoToes = step(0.5, uDinoLook.w);
  dinoTopY = mix(dinoTopY, uDinoMud.x * mix(0.35, 0.7, dinoM1), dinoToes);
  // A soft top edge everywhere: a hard splash line read as a pale cuff at the ankle.
  float dinoEdgeW = mix(0.3 * dinoTopY, 0.75 * dinoTopY, dinoToes);
  // A ragged splash edge from the low noise (the fine one speckled the edge).
  float dinoMh = 1.0 - smoothstep(dinoTopY - dinoEdgeW, dinoTopY + 0.002 + 0.25 * dinoEdgeW * dinoToes, dinoP.y + 0.01 * (dinoM1 - 0.5));
  // Mostly the low noise: the fine one broke the splashes into stud-like dots.
  float dinoSpl = smoothstep(0.34, 0.5, dinoM1 * 0.8 + dinoM2 * 0.2 + 0.3 * (1.0 - dinoP.y / max(uDinoMud.y, 1e-3)));
  dinoMud = dinoMh * mix(dinoSpl, 1.0, 1.0 - smoothstep(0.0, uDinoMud.x * 0.45, dinoP.y)) * uDinoMud.z;
  dinoMud *= smoothstep(uDinoHead.w * 0.7, uDinoHead.w, distance(dinoP, uDinoHead.xyz)) * (1.0 - dinoEyeM) * (1.0 - dinoToothM) * (1.0 - dinoMouthM);
  dinoMud *= 1.0 - 0.55 * dinoToes;
  // Dark wet brown at the toes (about 0x2e241a) drying to tan (about
  // 0x6b5a44) by mid-shin; never plaster grey.
  float dinoDry = mix(smoothstep(0.05, 0.7, dinoP.y / max(uDinoMud.y, 1e-3)), 0.75, dinoToes) * (0.6 + 0.4 * dinoM2);
  vec3 dinoMc = mix(vec3(0.027, 0.018, 0.010), vec3(0.147, 0.102, 0.058), dinoDry) * (0.82 + 0.36 * dinoM2);
  // Dry mud no brighter than about 1.2x the leg under it: tan socks on a dark
  // leg read as a pale cuff at the ankle (the black pawn, the bishop).
  dinoMc = min(dinoMc, vec3(dinoLum(diffuseColor.rgb)) * vec3(1.4, 1.2, 0.95) + 0.003);
  dinoMudWet = dinoMud * (1.0 - dinoDry);
  diffuseColor.rgb = mix(diffuseColor.rgb, dinoMc, dinoMud);
  dinoG *= 1.0 - 0.65 * dinoMud;
  dinoMarkH += 0.00018 * dinoMud * dinoM1;
}
if (uDinoMud.w > 0.0 && dinoUp < -0.35) {
  // Dried dirt on the underside (and the knees of the quadruped).
  float dinoBd2 = smoothstep(-0.35, -0.85, dinoUp) * smoothstep(0.45, 0.62, dinoNoise(dinoP * 40.0 + 1.7)) * dinoBodyM;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.15, 0.12, 0.085), uDinoMud.w * dinoBd2);
  dinoMud = max(dinoMud, uDinoMud.w * dinoBd2 * 0.6);
}
// ---- lips and lid edges: a dark scaly line, never lipstick
if (dinoGlv > 0.6 && (vDinoAux.z > 0.001 || vDinoAux.w > 0.001)) {
  float dinoLip = vDinoAux.z * step(0.6, dinoGlv) * (1.0 - dinoFrillM);
  float dinoLid = vDinoAux.w * step(0.6, dinoGlv) * (1.0 - dinoFrillM);
  // A row of larger, lighter lip scales just above the seam; the seam itself dark.
  float dinoSeam = smoothstep(0.7, 0.95, dinoLip);
  float dinoRow = smoothstep(0.2, 0.45, dinoLip) * (1.0 - smoothstep(0.7, 0.9, dinoLip));
  float dinoTile = smoothstep(0.15, 0.4, abs(sin(dinoP.z * 520.0 + dinoNoise(dinoP * 90.0) * 2.0)));
  diffuseColor.rgb *= mix(1.0, 1.04 * (0.75 + 0.25 * dinoTile), dinoRow);
  dinoMarkH += 0.00018 * dinoRow * dinoTile;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dinoLum(diffuseColor.rgb)) * vec3(0.55, 0.45, 0.4), 0.75 * dinoSeam);
  diffuseColor.rgb *= 1.0 - 0.55 * smoothstep(0.35, 0.95, dinoLid);
  // Wrinkles around the eye: concentric folds.
  float dinoLr = smoothstep(0.05, 0.6, dinoLid) * (1.0 - smoothstep(0.6, 0.95, dinoLid));
  diffuseColor.rgb *= 1.0 - 0.25 * dinoLr * smoothstep(0.3, 0.9, sin(dinoLid * 28.0 + dinoNoise(dinoP * 120.0) * 3.0));
}
// ---- the mouth: wet, darker red toward the throat, palate ridges, gums, tongue
if (dinoMouthM > 0.5) {
  float dinoTh = clamp(vDinoAux.z, 0.0, 1.0), dinoGum = vDinoAux.w;
  vec3 dinoMc2 = diffuseColor.rgb;
  dinoMc2 = mix(dinoMc2, dinoMc2 * vec3(1.05, 0.7, 0.72), 0.6 * dinoTh);
  dinoMc2 *= mix(1.0, 0.45, smoothstep(0.3, 1.0, dinoTh));
  if (dinoGum > -0.5) {
    // The palate: transverse ridges (chevrons) on the roof of the mouth.
    float dinoRoof = smoothstep(-0.05, -0.45, dinoUp) * (1.0 - smoothstep(0.75, 1.0, dinoTh));
    // A pink-red roof (a dark albedo under the wet sheen read as chrome).
    dinoMc2 = mix(dinoMc2, max(dinoMc2, vec3(0.3, 0.09, 0.08)) * vec3(1.15, 0.95, 0.95), 0.6 * dinoRoof);
    float dinoRug = sin(dinoP.z * uDinoMouth.x - abs(dinoP.x) * uDinoMouth.x * 0.7 + dinoNoise(dinoP * 300.0) * 1.2);
    dinoMc2 *= 1.0 - 0.32 * dinoRoof * (1.0 - smoothstep(-0.7, 0.3, dinoRug)) * (1.0 - dinoGum);
    dinoMarkH += 0.00025 * dinoRoof * smoothstep(0.0, 0.9, dinoRug) * (1.0 - dinoGum);
    // Gums: paler, stippled.
    float dinoSt = dinoNoise(dinoP * 900.0);
    dinoMc2 = mix(dinoMc2, dinoMc2 * 1.3 + vec3(0.025, 0.012, 0.012), 0.7 * dinoGum);
    dinoMc2 *= 1.0 - 0.2 * dinoGum * smoothstep(0.55, 0.8, dinoSt);
  } else {
    // The tongue: a lighter top, a centre groove, fine papillae.
    float dinoTop2 = smoothstep(0.0, 0.7, dinoUp);
    float dinoGr = 1.0 - smoothstep(0.0, uDinoMouth.y, abs(dinoP.x));
    dinoMc2 *= (1.0 + 0.3 * dinoTop2) * (1.0 - 0.4 * dinoGr * dinoTop2) * (0.9 + 0.2 * dinoNoise(dinoP * 1100.0));
    dinoMarkH -= 0.0003 * dinoGr * dinoTop2;
  }
  diffuseColor.rgb = dinoMc2;
}
// ---- keratin: worn claw tips with chips; matte, grooved, weathered horn
if (dinoKerS > 0.01) {
  vec3 dinoKc0 = diffuseColor.rgb;
  float dinoKt = clamp(vDinoAux.z, 0.0, 1.0), dinoKind = vDinoAux.w;
  float dinoAng = atan(vDinoUV.y, vDinoUV.x);
  if (dinoKind < 0.5) {
    float dinoChip = smoothstep(0.66, 0.72, dinoNoise(dinoP * 1400.0)) * smoothstep(0.45, 0.9, dinoKt);
    float dinoStr = dinoNoise(vec3(dinoAng * 3.0, dinoKt * 3.0, 0.5));
    diffuseColor.rgb *= 0.85 + 0.3 * dinoStr;
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 2.2 + vec3(0.05, 0.045, 0.035), 0.55 * smoothstep(0.75, 1.0, dinoKt));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.18, 0.15), 0.6 * dinoChip);
    dinoKerR = 0.5 + 0.2 * dinoChip + 0.1 * smoothstep(0.75, 1.0, dinoKt);
  } else if (dinoKind < 1.5) {
    // Lengthwise grooves with dirt in them, chips at the tip, scaly skin
    // running up onto the base.
    float dinoGv = abs(sin(dinoAng * 4.5 + dinoNoise(vec3(dinoKt * 5.0, dinoAng, 1.0)) * 1.6));
    float dinoGroove2 = 1.0 - smoothstep(0.0, 0.35, dinoGv);
    float dinoChip = smoothstep(0.62, 0.7, dinoNoise(dinoP * 700.0)) * smoothstep(0.7, 0.95, dinoKt);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.55, 0.5, 0.45), 0.7 * dinoGroove2);
    diffuseColor.rgb *= 0.88 + 0.24 * dinoNoise(vec3(dinoAng * 2.0, dinoKt * 14.0, 3.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.6 + vec3(0.02), 0.5 * dinoChip);
    dinoMarkH -= 0.00022 * dinoGroove2 * smoothstep(0.1, 0.3, dinoKt) - 0.0001 * dinoChip;
    float dinoSkinUp = 1.0 - smoothstep(0.06, 0.3, dinoKt);
    diffuseColor.rgb *= mix(1.0, (0.62 + 0.62 * smoothstep(0.12, 0.85, dinoS.b)) * dinoS.a * 2.0, 0.8 * dinoSkinUp);
    dinoDetail = max(dinoDetail, dinoSkinUp);
    dinoKerR = 0.72 + 0.1 * dinoGroove2;
  } else if (uDinoLook.w < 0.5) {
    // A beak (the bishop): fine lengthwise striations, a soft mottle, the
    // worn cutting edges and tip paler and smoother, the rest a matte horn.
    float dinoStr = dinoNoise(vec3(dinoP.x * 320.0, dinoP.y * 320.0, dinoP.z * 32.0));
    float dinoBm = dinoNoise(dinoP * 80.0 + 4.1);
    float dinoEdgeK = smoothstep(0.15, 0.65, vDinoAux.x);
    diffuseColor.rgb *= (0.72 + 0.42 * dinoStr) * (0.84 + 0.32 * dinoBm);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.9 + vec3(0.02, 0.017, 0.012), 0.6 * dinoEdgeK);
    dinoMarkH -= 0.00025 * (1.0 - dinoStr) * (1.0 - dinoEdgeK);
    dinoKerR = 0.66 + 0.16 * dinoBm - 0.14 * dinoEdgeK;
  } else {
    float dinoStr = dinoNoise(vec3(dinoP.x * 400.0, dinoP.y * 400.0, dinoP.z * 60.0));
    diffuseColor.rgb *= 0.88 + 0.24 * dinoStr;
    // The rook's beak is skin-toned with a soft keratin sheen (a glossier beak
    // mirrored the grey sky and read as a dark bill).
    dinoKerR = mix(0.45, 0.62, step(0.5, uDinoLook.w));
  }
  diffuseColor.rgb = mix(dinoKc0, diffuseColor.rgb, dinoKerS);
}`;

/** Before the lights: a warm glow through thin parts lit from behind (wrap light, not SSS). */
export const MARK_EMISSIVE = `
#if NUM_DIR_LIGHTS > 0
{
  float dinoThin = clamp(dinoFrillM * smoothstep(0.55, 0.95, vDinoUV.x) + 0.7 * dinoCasqM +
    step(0.6, dinoGlv) * clamp(vDinoAux.z, 0.0, 1.0) * smoothstep(0.1, -0.5, dinoUp) +
    0.6 * (1.0 - smoothstep(uDinoFoot.x, uDinoFoot.y, dinoP.y)) * dinoSkinM, 0.0, 1.0);
  vec3 dinoLd = directionalLights[0].direction;
  // Only where the light comes from behind the surface.
  if (dinoThin > 0.0 && dot(normal, dinoLd) < 0.3) {
    vec3 dinoVv = normalize(vViewPosition);
    float dinoBackL = pow(clamp(dot(dinoVv, -normalize(dinoLd + normal * 0.35)), 0.0, 1.0), 3.0);
    float dinoWrapL = clamp((dot(-normal, dinoLd) + 0.3) / 1.3, 0.0, 1.0);
    totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.45, 0.28) * directionalLights[0].color * ((0.35 * dinoBackL + 0.1 * dinoWrapL) * dinoThin);
  }
}
#endif`;

/** After the lights: the eye keeps only the one emissive catchlight (two key lights gave two big glints). */
export const MARK_LIGHTS = `
reflectedLight.directSpecular *= mix(1.0, 0.15, dinoEyeM);`;

/** After the hide roughness: wet mouth, matte mud, a drier back, keratin by kind. */
export const MARK_ROUGHNESS = `
{
  float dinoR2 = roughnessFactor;
  // Dry, dusty back; an oily sheen in folds and around the eyes and mouth.
  dinoR2 += 0.14 * (smoothstep(0.1, 0.9, dinoUp) - 0.5) * dinoBodyM;
  dinoR2 -= (0.12 * smoothstep(-0.05, -0.45, vDinoAux.y) + 0.12 * step(0.6, dinoGlv) * clamp(max(vDinoAux.z, vDinoAux.w), 0.0, 1.0)) * dinoSkinM;
  dinoR2 += 0.12 * dinoWrinkV;
  dinoR2 = mix(dinoR2, 0.5, 0.6 * dinoScar);
  // Wet mud glossier, dry mud chalky (wet no glossier than .6: a white ring of
  // highlight on the bishop tarsus).
  dinoR2 = mix(dinoR2, mix(0.96, 0.6, clamp(dinoMudWet / max(dinoMud, 1e-3), 0.0, 1.0)), 0.9 * clamp(dinoMud, 0.0, 1.0));
  // Wet but not mirror-like: about .3 to .4.
  dinoR2 = mix(dinoR2, vDinoAux.w < -0.5 ? 0.45 : 0.45 + 0.1 * vDinoAux.z, dinoMouthM);
  // Matte horn (glossier, its top mirrored the grey sky).
  dinoR2 = mix(dinoR2, 0.72 + 0.14 * dinoCasqN, dinoCasqM);
  dinoR2 = mix(dinoR2, 0.62, 0.7 * dinoMetaM * (1.0 - smoothstep(0.03, 0.35, dinoCrease)));
  if (dinoKerR > 0.0) dinoR2 = mix(dinoR2, dinoKerR, dinoKerS);
  // The eye: wet but not a mirror; the catchlight (emissive) stays crisp.
  dinoR2 = mix(dinoR2, 0.16, dinoEyeM);
  roughnessFactor = clamp(dinoR2, 0.03, 1.0);
  dinoSpec *= mix(1.0, 0.55, dinoCasqM);
  dinoSpec *= (1.0 - 0.65 * clamp(dinoMud, 0.0, 1.0)) * mix(1.0, 0.5 - 0.2 * clamp(vDinoAux.z, 0.0, 1.0), dinoMouthM) * mix(1.0, 0.45, dinoEyeM);
}`;

/** After the hide normal: the screen-space bump of dinoMarkH (model units). */
export const MARK_NORMAL = `
{
  vec2 dinoMD = vec2(dFdx(dinoMarkH), dFdy(dinoMarkH));
  vec3 dinoQx = dFdx(-vViewPosition), dinoQy = dFdy(-vViewPosition);
  float dinoUnit = length(dinoQx) / max(length(dFdx(vDinoP.xyz)), 1e-8);
  if (abs(dinoMD.x) + abs(dinoMD.y) > 0.0) {
    vec3 dinoR1 = cross(dinoQy, normal), dinoR2 = cross(normal, dinoQx);
    float dinoDet = dot(dinoQx, dinoR1);
    vec3 dinoGr = sign(dinoDet) * (dinoMD.x * dinoR1 + dinoMD.y * dinoR2) * dinoUnit;
    normal = normalize(abs(dinoDet) * normal - dinoGr);
  }
}`;

// ---------------------------------------------------------------- vertex data

const near = (a: number, b: number, e: number) => Math.abs(a - b) < e;
const sm = (x: number, a: number, b: number) => T.MathUtils.smoothstep(x, a, b);
/** Curvature normalisation (1/model units): fine detail, the body's mean, broad range. */
const CURV_FINE = 22, CURV_MID = 14, CURV_BROAD = 30;

/** A uniform grid over points for nearest-within-one-cell queries. */
class Grid {
  private cells = new Map<string, number[]>();
  constructor(private pts: Float32Array, ids: number[], private cell: number) {
    for (const i of ids) {
      const k = this.key(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]);
      (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(i);
    }
  }
  private key(x: number, y: number, z: number) {
    return `${Math.floor(x / this.cell)},${Math.floor(y / this.cell)},${Math.floor(z / this.cell)}`;
  }
  /** The nearest point within about one cell: [distance, index] (Infinity, -1 if none). */
  nearest(x: number, y: number, z: number): [number, number] {
    const c = this.cell, cx = Math.floor(x / c), cy = Math.floor(y / c), cz = Math.floor(z / c);
    let best = Infinity, at = -1;
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (let k = -1; k <= 1; k++) {
          const list = this.cells.get(`${cx + i},${cy + j},${cz + k}`);
          if (!list) continue;
          for (const v of list) {
            const d = (this.pts[v * 3] - x) ** 2 + (this.pts[v * 3 + 1] - y) ** 2 + (this.pts[v * 3 + 2] - z) ** 2;
            if (d < best) { best = d; at = v; }
          }
        }
    return [Math.sqrt(best), at];
  }
}

export interface MarkInput {
  /** Linear colours of the palette's mouth, gums and tongue (to find the tongue). */
  mouth: T.Color; gums: T.Color; tongue: T.Color;
  /** Bind-pose head bone, or null. */
  head: T.Vector3 | null;
  side: DinoSide;
  /** The rank, for rank-specific keratin (the rook's ivory claws and skin-toned beak). */
  rank?: DinoRank;
  /** Bind-pose ankle and knee heights: the leg and foot colours are blended across the ankle. */
  legs?: { ankle: number; knee: number } | null;
}
export interface MarkStats { mouthLen: number; mouthWidth: number; snout: T.Vector3 | null }

/**
 * Writes `dinoAux` (and the keratin angle into `dinoUV`) for one hide
 * geometry, and recolours horn keratin (a dark grey-brown tip grading into
 * the skin at its root). Run after writeDinoUV, before the bakes.
 */
export function writeDinoMarks(g: T.BufferGeometry, inp: MarkInput): MarkStats {
  const pos = g.getAttribute("position"), nrm = g.getAttribute("normal"), gl = g.getAttribute("gloss");
  const color = g.getAttribute("color") as T.BufferAttribute | undefined;
  const count = pos.count;
  const aux = new Float32Array(count * 4);
  const stats: MarkStats = { mouthLen: 0, mouthWidth: 0, snout: null };
  if (!gl || !nrm) {
    g.setAttribute("dinoAux", new T.BufferAttribute(aux, 4));
    return stats;
  }
  const P = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) { P[i * 3] = pos.getX(i); P[i * 3 + 1] = pos.getY(i); P[i * 3 + 2] = pos.getZ(i); }

  // ---- curvature over welded positions
  const canon = new Int32Array(count);
  const keyOf = new Map<string, number>();
  let nc = 0;
  for (let i = 0; i < count; i++) {
    const k = `${Math.round(P[i * 3] * 2e4)},${Math.round(P[i * 3 + 1] * 2e4)},${Math.round(P[i * 3 + 2] * 2e4)}`;
    let c = keyOf.get(k);
    if (c === undefined) { c = nc++; keyOf.set(k, c); }
    canon[i] = c;
  }
  const cp = new Float32Array(nc * 3), cn = new Float32Array(nc * 3);
  for (let i = 0; i < count; i++) {
    const c = canon[i];
    cp[c * 3] = P[i * 3]; cp[c * 3 + 1] = P[i * 3 + 1]; cp[c * 3 + 2] = P[i * 3 + 2];
    cn[c * 3] += nrm.getX(i); cn[c * 3 + 1] += nrm.getY(i); cn[c * 3 + 2] += nrm.getZ(i);
  }
  for (let c = 0; c < nc; c++) {
    const l = Math.hypot(cn[c * 3], cn[c * 3 + 1], cn[c * 3 + 2]) || 1;
    cn[c * 3] /= l; cn[c * 3 + 1] /= l; cn[c * 3 + 2] /= l;
  }
  const index = g.index;
  const edges: number[] = [];
  if (index) {
    for (let t = 0; t + 2 < index.count; t += 3) {
      const a = canon[index.getX(t)], b = canon[index.getX(t + 1)], c = canon[index.getX(t + 2)];
      if (a !== b) edges.push(a, b);
      if (b !== c) edges.push(b, c);
      if (c !== a) edges.push(c, a);
    }
  }
  const kSum = new Float32Array(nc), kN = new Float32Array(nc);
  for (let e = 0; e < edges.length; e += 2) {
    const a = edges[e], b = edges[e + 1];
    const dx = cp[a * 3] - cp[b * 3], dy = cp[a * 3 + 1] - cp[b * 3 + 1], dz = cp[a * 3 + 2] - cp[b * 3 + 2];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < 1e-14) continue;
    const k = ((cn[a * 3] - cn[b * 3]) * dx + (cn[a * 3 + 1] - cn[b * 3 + 1]) * dy + (cn[a * 3 + 2] - cn[b * 3 + 2]) * dz) / d2;
    kSum[a] += k; kN[a]++; kSum[b] += k; kN[b]++;
  }
  let raw = new Float32Array(nc);
  for (let c = 0; c < nc; c++) raw[c] = kN[c] ? kSum[c] / kN[c] : 0;
  const smoothPass = (src: Float32Array) => {
    const s = new Float32Array(nc), n = new Float32Array(nc);
    for (let e = 0; e < edges.length; e += 2) {
      const a = edges[e], b = edges[e + 1];
      s[a] += src[b]; n[a]++; s[b] += src[a]; n[b]++;
    }
    const out = new Float32Array(nc);
    for (let c = 0; c < nc; c++) out[c] = n[c] ? 0.5 * src[c] + (0.5 * s[c]) / n[c] : src[c];
    return out;
  };
  // A little smoothing for the fine term (it is noisy), more for the broad one.
  raw = smoothPass(raw);
  let broad = raw;
  for (let k = 0; k < 8; k++) broad = smoothPass(broad);
  for (let i = 0; i < count; i++) {
    const c = canon[i];
    aux[i * 4] = Math.max(-1, Math.min(1, (raw[c] - broad[c]) / CURV_FINE));
    // Broad: relative to the body's typical convexity (about 1/radius of the trunk).
    aux[i * 4 + 1] = Math.max(-1, Math.min(1, (broad[c] - CURV_MID) / CURV_BROAD));
  }

  // ---- tags
  const mouth: number[] = [], teeth: number[] = [], ker: number[] = [], eye: number[] = [], skin: number[] = [];
  for (let i = 0; i < count; i++) {
    const v = gl.getX(i);
    if (v > 0.001 && v < 0.12) eye.push(i);
    else if (near(v, 0.25, 0.012)) mouth.push(i);
    else if (near(v, 0.35, 0.012)) teeth.push(i);
    else if (near(v, 0.52, 0.012)) ker.push(i);
    else if (v >= 0.6 && !near(v, 0.78, 0.004)) skin.push(i);
  }
  let snoutZ = -Infinity;
  for (let i = 0; i < count; i++) if (P[i * 3 + 2] > snoutZ) { snoutZ = P[i * 3 + 2]; stats.snout = new T.Vector3(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); }

  // ---- mouth: depth, gums, tongue; the lip edge on the skin around it
  if (mouth.length > 4) {
    let z0 = Infinity, z1 = -Infinity, x1 = 0;
    for (const i of mouth) { z0 = Math.min(z0, P[i * 3 + 2]); z1 = Math.max(z1, P[i * 3 + 2]); x1 = Math.max(x1, Math.abs(P[i * 3])); }
    const len = Math.max(z1 - z0, 1e-4);
    stats.mouthLen = len;
    stats.mouthWidth = x1;
    const rim = teeth.length ? teeth : ker;
    const gumR = Math.max(0.004, len * 0.08);
    const rimGrid = rim.length ? new Grid(P, rim, gumR) : null;
    const ratio = (c: T.Color) => c.g / Math.max(c.r, 1e-4);
    const rt = ratio(inp.tongue), rg = Math.max(ratio(inp.gums), ratio(inp.mouth));
    const tongueCut = rt > rg + 0.02 ? (rt + rg) / 2 : Infinity;
    for (const i of mouth) {
      aux[i * 4 + 2] = (z1 - P[i * 3 + 2]) / len;
      const isTongue = !!color && color.getX(i) > 1e-4 && color.getY(i) / color.getX(i) > tongueCut;
      aux[i * 4 + 3] = isTongue ? -1 : rimGrid ? 1 - sm(rimGrid.nearest(P[i * 3], P[i * 3 + 1], P[i * 3 + 2])[0], 0, gumR) : 0;
    }
    const lipR = Math.max(0.004, len * 0.07);
    const edge = new Grid(P, [...mouth, ...teeth], lipR);
    for (const i of skin) {
      const d = edge.nearest(P[i * 3], P[i * 3 + 1], P[i * 3 + 2])[0];
      if (d < lipR) aux[i * 4 + 2] = 1 - sm(d, 0, lipR);
    }
  }
  // ---- lid edges around the eyes
  if (eye.length > 4) {
    let r = 0;
    const one = eye.filter((i) => P[i * 3] > 0);
    if (one.length) {
      let lo = Infinity, hi = -Infinity;
      for (const i of one) { lo = Math.min(lo, P[i * 3 + 1]); hi = Math.max(hi, P[i * 3 + 1]); }
      r = (hi - lo) / 2;
    }
    const lidR = Math.max(0.003, r * 1.6);
    const eg = new Grid(P, eye, lidR);
    for (const i of skin) {
      const d = eg.nearest(P[i * 3], P[i * 3 + 1], P[i * 3 + 2])[0];
      if (d < lidR) aux[i * 4 + 3] = 1 - sm(d, 0, lidR);
    }
  }

  // ---- keratin: claws, horns, beak
  if (ker.length) {
    const parent = new Int32Array(count).map((_, i) => i);
    const find = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    const isK = new Uint8Array(count);
    for (const i of ker) isK[i] = 1;
    if (index) for (let t = 0; t + 2 < index.count; t += 3) {
      const a = index.getX(t), b = index.getX(t + 1), c = index.getX(t + 2);
      if (!isK[a] || !isK[b] || !isK[c]) continue;
      parent[find(b)] = find(a); parent[find(c)] = find(a);
    }
    // Welded seams join a part with itself.
    const byCanon = new Map<number, number>();
    for (const i of ker) { const c = canon[i], o = byCanon.get(c); if (o === undefined) byCanon.set(c, i); else parent[find(i)] = find(o); }
    const groups = new Map<number, number[]>();
    for (const i of ker) { const r = find(i); (groups.get(r) ?? groups.set(r, []).get(r)!).push(i); }
    const uv = g.getAttribute("dinoUV") as T.BufferAttribute | undefined;
    const skinGrid = new Grid(P, skin, 0.02);
    const head = inp.head;
    const snoutLen = head && stats.snout ? stats.snout.distanceTo(head) : 0.15;
    const mid = head && stats.snout ? head.clone().lerp(stats.snout, 0.5) : null;
    const hornTip = new T.Color(0x3b342c), hornMid = new T.Color(0x5e5446), tc = new T.Color(), base = new T.Color(), tmpc = new T.Color();
    const rookKer = inp.rank === "r";
    const clawRoot = new T.Color(0x8a7a5c), clawTip = new T.Color(0xb4a684);
    const d = new T.Vector3();
    for (const ids of groups.values()) {
      const centre = new T.Vector3();
      let zmax = -Infinity;
      for (const i of ids) { centre.x += P[i * 3]; centre.y += P[i * 3 + 1]; centre.z += P[i * 3 + 2]; zmax = Math.max(zmax, P[i * 3 + 2]); }
      centre.divideScalar(ids.length);
      const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (const i of ids) {
        const v = [P[i * 3] - centre.x, P[i * 3 + 1] - centre.y, P[i * 3 + 2] - centre.z];
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m[r * 3 + c] += v[r] * v[c];
      }
      const axis = new T.Vector3(0.3, 1, 0.2).normalize();
      for (let k = 0; k < 20; k++) {
        axis.set(m[0] * axis.x + m[1] * axis.y + m[2] * axis.z, m[3] * axis.x + m[4] * axis.y + m[5] * axis.z, m[6] * axis.x + m[7] * axis.y + m[8] * axis.z);
        if (axis.lengthSq() < 1e-30) { axis.set(0, 1, 0); break; }
        axis.normalize();
      }
      const proj = ids.map((i) => d.set(P[i * 3] - centre.x, P[i * 3 + 1] - centre.y, P[i * 3 + 2] - centre.z).dot(axis));
      let lo = Infinity, hi = -Infinity;
      for (const v of proj) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
      const span = Math.max(hi - lo, 1e-9);
      // The root is the end nearest the skin.
      let dLo = 0, dHi = 0, nLo = 0, nHi = 0;
      const nearSkin = ids.map((i) => skinGrid.nearest(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]));
      ids.forEach((_, j) => {
        const dd = Number.isFinite(nearSkin[j][0]) ? nearSkin[j][0] : 0.02;
        if (proj[j] < lo + 0.2 * span) { dLo += dd; nLo++; }
        else if (proj[j] > hi - 0.2 * span) { dHi += dd; nHi++; }
      });
      const tipHigh = (nHi ? dHi / nHi : 0) >= (nLo ? dLo / nLo : 0);
      const isBeak = zmax >= snoutZ - 0.004;
      const isHorn = !isBeak && !!mid && !!head && centre.distanceTo(mid) < snoutLen * 1.3 && centre.y > head.y - 0.3 * snoutLen;
      const kind = isBeak ? 2 : isHorn ? 1 : 0;
      const right = new T.Vector3(1, 0, 0).addScaledVector(axis, -axis.x);
      if (right.lengthSq() < 1e-6) right.set(0, 0, 1).addScaledVector(axis, -axis.z);
      right.normalize();
      const upv = new T.Vector3().crossVectors(axis, right);
      const tOf = (j: number) => (tipHigh ? (proj[j] - lo) / span : (hi - proj[j]) / span);
      // Horn root colour: the skin next to its root.
      if (kind === 1 && color) {
        base.setRGB(0, 0, 0);
        let nb = 0;
        ids.forEach((_, j) => {
          const s = nearSkin[j][1];
          if (tOf(j) > 0.2 || s < 0) return;
          base.r += color.getX(s); base.g += color.getY(s); base.b += color.getZ(s); nb++;
        });
        if (nb) base.multiplyScalar(1 / nb);
        else base.copy(hornMid);
      }
      const dark = inp.side === "b" ? 0.75 : 1;
      ids.forEach((i, j) => {
        const t = tOf(j);
        aux[i * 4 + 2] = t;
        aux[i * 4 + 3] = kind;
        d.set(P[i * 3] - centre.x, P[i * 3 + 1] - centre.y, P[i * 3 + 2] - centre.z);
        const a = Math.atan2(d.dot(upv), d.dot(right));
        uv?.setXY(i, Math.cos(a), Math.sin(a));
        if (kind === 1 && color) {
          tc.copy(base).lerp(tmpc.copy(hornMid).multiplyScalar(dark).lerp(base, 0.35), sm(t, 0.05, 0.45));
          tc.lerp(tmpc.copy(hornTip).multiplyScalar(dark), sm(t, 0.45, 1));
          color.setXYZ(i, tc.r, tc.g, tc.b);
        } else if (rookKer && color && kind === 0) {
          // Protoceratops (reference): cream-ivory claws, a warmer root.
          tc.copy(clawRoot).lerp(clawTip, sm(t, 0.1, 0.9)).multiplyScalar(inp.side === "b" ? 0.8 : 1);
          color.setXYZ(i, tc.r, tc.g, tc.b);
        } else if (rookKer && color && kind === 2) {
          // The beak in the skin's colour, paler and a little greyer (keratin sheen from the roughness).
          const s = nearSkin[j][1];
          if (s >= 0) tc.setRGB(color.getX(s), color.getY(s), color.getZ(s));
          else tc.setRGB(color.getX(i), color.getY(i), color.getZ(i));
          const grey = 0.3 * tc.r + 0.59 * tc.g + 0.11 * tc.b;
          tc.lerp(tmpc.setRGB(grey, grey, grey), 0.25).multiplyScalar(1.4 + 0.1 * sm(t, 0.6, 1)); // it faces down, in the head's shade
          color.setXYZ(i, tc.r, tc.g, tc.b);
        }
      });
    }
    if (uv) uv.needsUpdate = true;
    if (color) color.needsUpdate = true;
  }
  if (color && inp.legs) blendAnkle(P, gl, color, inp.legs.ankle, inp.legs.knee);
  g.setAttribute("dinoAux", new T.BufferAttribute(aux, 4));
  return stats;
}

/**
 * The shin (leg part) and the tarsus (foot part) take different colours,
 * which met in a hard ring at the ankle. Blurs the hide and foot colours in
 * a band around the ankle height (a spatial average, so separate part
 * meshes blend too), fading to the original colours at the band's edges.
 */
function blendAnkle(P: Float32Array, gl: T.BufferAttribute | T.InterleavedBufferAttribute, color: T.BufferAttribute, ankle: number, knee: number): void {
  const band = 0.35 * Math.max(knee - ankle, 0.02), r = 0.6 * band;
  const ids: number[] = [];
  for (let i = 0; i < gl.count; i++) {
    const g = gl.getX(i);
    if ((Math.abs(g - 0.8) < 0.01 || Math.abs(g - 0.72) < 0.01) && Math.abs(P[i * 3 + 1] - ankle) < band + r) ids.push(i);
  }
  if (!ids.length) return;
  const cells = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${Math.floor(x / r)},${Math.floor(y / r)},${Math.floor(z / r)}`;
  for (const i of ids) {
    const k = key(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    (cells.get(k) ?? cells.set(k, []).get(k)!).push(i);
  }
  const out = new Float32Array(ids.length * 3);
  ids.forEach((i, j) => {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
    const w = 1 - sm(Math.abs(y - ankle), 0, band);
    if (w <= 0) { out[j * 3] = color.getX(i); out[j * 3 + 1] = color.getY(i); out[j * 3 + 2] = color.getZ(i); return; }
    let sr = 0, sg = 0, sb = 0, n = 0;
    const cx = Math.floor(x / r), cy = Math.floor(y / r), cz = Math.floor(z / r);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      for (const o of cells.get(`${cx + a},${cy + b},${cz + c}`) ?? []) {
        const dx = P[o * 3] - x, dy = P[o * 3 + 1] - y, dz = P[o * 3 + 2] - z;
        if (dx * dx + dy * dy + dz * dz > r * r) continue;
        sr += color.getX(o); sg += color.getY(o); sb += color.getZ(o); n++;
      }
    }
    const f = n ? w : 0;
    out[j * 3] = color.getX(i) + (sr / Math.max(n, 1) - color.getX(i)) * f;
    out[j * 3 + 1] = color.getY(i) + (sg / Math.max(n, 1) - color.getY(i)) * f;
    out[j * 3 + 2] = color.getZ(i) + (sb / Math.max(n, 1) - color.getZ(i)) * f;
  });
  ids.forEach((i, j) => color.setXYZ(i, out[j * 3], out[j * 3 + 1], out[j * 3 + 2]));
  color.needsUpdate = true;
}

/** Bind-pose bone positions in the mesh's geometry space. */
function bindBones(mesh: T.SkinnedMesh): Map<string, T.Vector3> {
  const out = new Map<string, T.Vector3>();
  const sk = mesh.skeleton;
  if (!sk) return out;
  const m = new T.Matrix4();
  sk.bones.forEach((b, i) => {
    const inv = sk.boneInverses[i];
    if (!inv) return;
    m.copy(inv).invert();
    out.set(b.name, new T.Vector3().setFromMatrixPosition(m).applyMatrix4(mesh.bindMatrixInverse));
  });
  return out;
}

/** The head bone's bind position, or null. */
export function dinoHeadBone(mesh: T.Mesh): T.Vector3 | null {
  return (mesh as T.SkinnedMesh).isSkinnedMesh ? bindBones(mesh as T.SkinnedMesh).get("Head") ?? null : null;
}

/** Bind-pose ankle (MetaL) and knee (ShinL) heights, or null. */
export function dinoLegBones(mesh: T.Mesh): { ankle: number; knee: number } | null {
  if (!(mesh as T.SkinnedMesh).isSkinnedMesh) return null;
  const bones = bindBones(mesh as T.SkinnedMesh);
  const ankle = bones.get("MetaL"), knee = bones.get("ShinL");
  return ankle && knee && knee.y > ankle.y ? { ankle: ankle.y, knee: knee.y } : null;
}

/**
 * Sets one figure's mark placements from its bind-pose bones: mud heights,
 * the band span, the head (no mud there), the mouth scale and the scars.
 */
export function placeDinoMarks(mesh: T.Mesh, uniforms: Uniforms, rank: DinoRank, stats: MarkStats): void {
  if (!(mesh as T.SkinnedMesh).isSkinnedMesh) return;
  const bones = bindBones(mesh as T.SkinnedMesh);
  const g = mesh.geometry;
  const pos = g.getAttribute("position"), nrm = g.getAttribute("normal"), gl = g.getAttribute("gloss");
  if (!g.boundingBox) g.computeBoundingBox();
  const box = g.boundingBox!;
  const L = LOOK[rank];
  const knee = bones.get("ShinL"), ankle = bones.get("MetaL");
  if (knee && ankle) uniforms.uDinoMud.value.set(Math.max(0.01, ankle.y), Math.max(ankle.y + 0.01, knee.y * 0.9), L.mud[0], L.mud[1]);
  const head = bones.get("Head");
  if (head) {
    const r = stats.snout ? stats.snout.distanceTo(head) * 1.15 : 0.1;
    uniforms.uDinoHead.value.set(head.x, head.y, head.z, r);
  }
  const z = (name: string, fallback: number) => bones.get(name)?.z ?? fallback;
  uniforms.uDinoPlume.value.w = z("Tail1", 0);
  const to = L.bandSpan === "tail" ? z("Tail1", 0) : L.bandSpan === "back" ? z("Torso", 0.1) : z("Neck2", 0.2);
  uniforms.uDinoBandZ.value.set(box.min.z - 0.1, to);
  if (stats.mouthLen > 0) {
    // About 9 palate ridges along the mouth; a tongue groove a sixth of its width.
    uniforms.uDinoMouth.value.set((Math.PI * 2 * 9) / stats.mouthLen, Math.max(0.0008, stats.mouthWidth * 0.12));
  }
  // Scars: anchored on the outermost skin vertex near the line through the
  // anchor along x, with that vertex's normal.
  const specs = SCARS[rank] ?? [];
  const A = uniforms.uDinoScarA.value as T.Vector4[], B = uniforms.uDinoScarB.value as T.Vector4[], C = uniforms.uDinoScarC.value as T.Vector4[];
  A.forEach((v) => v.set(0, 0, 0, 0));
  specs.slice(0, MAX_SCARS).forEach((s, k) => {
    const a = bones.get(s.a), b = s.b === "@snout" ? stats.snout : bones.get(s.b);
    if (!a || !b || !pos || !nrm || !gl) return;
    const target = a.clone().lerp(b, s.t);
    target.y += s.dy ?? 0;
    let best = -1, bestX = -Infinity;
    const rho = 0.022;
    for (let i = 0; i < pos.count; i++) {
      if (gl.getX(i) < 0.6) continue;
      const dy = pos.getY(i) - target.y, dz = pos.getZ(i) - target.z;
      if (dy * dy + dz * dz > rho * rho) continue;
      const x = pos.getX(i) * s.side;
      if (x > bestX && nrm.getX(i) * s.side > 0.2) { bestX = x; best = i; }
    }
    if (best < 0) return;
    const p = new T.Vector3().fromBufferAttribute(pos, best);
    const n = new T.Vector3().fromBufferAttribute(nrm, best).normalize();
    const dir = new T.Vector3(...s.dir);
    dir.addScaledVector(n, -dir.dot(n)).normalize();
    A[k].set(p.x, p.y, p.z, s.len);
    // w: line count, plus the width (model units ×100) as the fraction.
    B[k].set(dir.x, dir.y, dir.z, s.lines + Math.min(0.99, (s.width ?? 0.0026) * 100));
    C[k].set(n.x, n.y, n.z, s.spacing);
  });
}
