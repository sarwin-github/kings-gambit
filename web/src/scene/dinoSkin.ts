import * as T from "three";
import { bakeOcclusion } from "./anatomy/occlusion";
import { bakeEdges } from "./anatomy/edges";
import { cachedStep } from "./figureCache";
import {
  MARK_COLOR, MARK_EMISSIVE, MARK_FRAGMENT_PARS, MARK_LIGHTS, MARK_NOISE, MARK_NORMAL, MARK_ROUGHNESS, MARK_VERTEX_MAIN, MARK_VERTEX_PARS,
  dinoHeadBone, dinoLegBones, dinoMarkUniforms, disposeDinoMarks, noiseTexture, placeDinoMarks, writeDinoMarks, type MarkStats,
} from "./dinoMarkings";

/**
 * Dinosaur army skin and plumage (materials only; shapes live in dinosaurs.ts).
 *
 * CONTRACT between the two files. dinosaurs.ts writes these geometry
 * attributes; this file's materials read them. Object space is the figure's
 * bind pose: +y up, +z toward the head, -z toward the tail, about one unit long.
 *
 * Hide meshes (dinoHideMaterial):
 *   position  bind-pose object space. Also drives the triplanar scale detail,
 *             so the scales stay the same size everywhere and never stretch.
 *   normal, color (vertex colour = the final hue, linear, before AO), skinIndex, skinWeight.
 *   gloss     float 0..1: the roughness for that vertex. Hide about .8, keratin
 *             about .5, teeth .35, mouth .25, cornea .05. Below .12 the vertex
 *             also gets the eye glint (a catchlight that follows the camera).
 *   detail    float 0..1: how much scale detail and relief shows. 0 on
 *             keratin, teeth, mouth and eyes.
 *   crease    float 0..1: wrinkle-fold mask (neck folds, armpits, inner knees).
 *   The tops of the toes and metatarsals get scutes automatically (a band
 *   above the soles, facing up or forward; set by finishDinoSkin).
 *
 * Feather cards (dinoFeatherMaterial):
 *   uv        u across the vane 0..1 (rachis at .5), v from base 0 to tip 1:
 *             one feather sprite per card. The sprite carries the vane outline
 *             in alpha (alphaTest .5), so the card can be a plain quad strip.
 *   color     the feather's tint (dinoShade, or palette.feather).
 *   flutter   vec2: (distance along the feather 0..1, phase in radians).
 *             The phase should differ per feather: it also seeds that
 *             feather's ±6% value jitter. The tip darkens toward
 *             palette.featherTip in the shader.
 *
 * Fuzz shells (dinoFuzz): the body geometry carries `fuzz`, a float 0..1 for
 * where body plumage grows and how long it is (1 = about 1.6% of the body
 * length on the bishop). Only p, n and b get shells. Add the returned meshes
 * next to the body (same parent, same transform).
 *
 * Missing attributes: three.js reads an absent attribute as 0. The shaders
 * treat gloss < .01 as .8; detail 0 means plain hide, crease 0 no folds,
 * flutter (0,0) a still feather, fuzz 0 no plumage. finishDinoSkin also fills
 * absent gloss/detail/crease (.8 / 1 / 0) and flutter (0,0) on the
 * geometry, so call it once the whole figure is built.
 *
 * Colours: dinoShade(rank, side, normal, pos, part, edge) gives a
 * countershaded, mottled, species-patterned vertex colour (linear) for any
 * point; the shape builder may use it or paint its own.
 *
 * In game every figure material is cloned (pieces.ts), and Material.clone
 * drops onBeforeCompile; materials here carry userData.chainShader so
 * pieces.ts re-runs their patch before its dissolve. Keep that flag, and
 * userData.naturalHide (skips the faction tint), on anything made here.
 */
export type DinoRank = "p" | "n" | "b" | "r" | "q" | "k";
export type DinoSide = "w" | "b";
/** Body region hints for dinoShade. */
export type DinoPart = "body" | "neck" | "head" | "tail" | "arm" | "leg" | "foot" | "frill" | "casque";

export interface DinoPalette {
  back: number; flank: number; belly: number; mottle: number;
  keratin: number; mouth: number; tongue: number; gums: number; teeth: number; eye: number;
  /** Feather base and tip colours (feathered ranks). */
  feather: number; featherTip: number;
  /** Rank-specific accents: casque (b), frill (r), ochre wash (q). */
  accent: number; accent2: number;
  /** Shins and feet (scuted skin below the ankle). */
  shin: number;
}

const WHITE: Record<DinoRank, DinoPalette> = {
  // Microraptor, white side: warm slate-bronze (a lighter, warmer coat than
  // the black side's glossy black, BLACK_PAWN), darker tips and a faint
  // bronze-olive sheen, so the two sides tell apart at board distance.
  p: { back: 0x685e4b, flank: 0x786c53, belly: 0xb2a281, mottle: 0x433b2e, keratin: 0x2a2824, mouth: 0xa86a72, tongue: 0xc08a8e, gums: 0xb57a7e, teeth: 0xd6c69c, eye: 0xc9a040, feather: 0x6c5f49, featherTip: 0x352f23, accent: 0x8d7743, accent2: 0x484132, shin: 0x554d3a },
  // Velociraptor (the fallback for the GLB knight): ochre flanks, a dark
  // umber back and bands, pale belly (the scanned reference: back V .25,
  // flank V .5, saturation about .6).
  n: { back: 0x5e4428, flank: 0x9a7a4a, belly: 0xd8c4a0, mottle: 0x3a2414, keratin: 0x2a2824, mouth: 0xa86a72, tongue: 0xc08a8e, gums: 0xb57a7e, teeth: 0xd6c69c, eye: 0xc9902e, feather: 0x6c4e32, featherTip: 0x34251a, accent: 0x5a4030, accent2: 0xd8c4a2, shin: 0x5e4a36 },
  b: { back: 0x6b523d, flank: 0x81684f, belly: 0xa89a85, mottle: 0x4c2618, keratin: 0x3a3027, mouth: 0xa86a72, tongue: 0xc08a8e, gums: 0xb57a7e, teeth: 0xd6c69c, eye: 0xb8682a, feather: 0x654d38, featherTip: 0x3c2117, accent: 0x575c69, accent2: 0x727781, shin: 0x5f616b },
  // Protoceratops: sand and ochre, darker on the back, pale belly (stronger
  // countershading, as on the scanned references).
  r: { back: 0x7f6241, flank: 0xc59c60, belly: 0xe5d2ab, mottle: 0x48321d, keratin: 0x2e2e30, mouth: 0xa86a72, tongue: 0xc08a8e, gums: 0xb57a7e, teeth: 0xd6c69c, eye: 0xa8622a, feather: 0x847966, featherTip: 0x5e5447, accent: 0x6e6e59, accent2: 0x535846, shin: 0xa89778 },
  // Carnotaurus: grey-brown and low in saturation (reference S about .2),
  // with the rust kept for the head wash (accent).
  q: { back: 0x544238, flank: 0x806a58, belly: 0xc4b49e, mottle: 0x2c221c, keratin: 0x3a3430, mouth: 0xa86a72, tongue: 0xc08a8e, gums: 0xb57a7e, teeth: 0xd6c69c, eye: 0xd0a030, feather: 0xa3645a, featherTip: 0x7d4740, accent: 0x9c7448, accent2: 0x7a5a4a, shin: 0xa49a8a },
  k: { back: 0x413c2e, flank: 0x80765a, belly: 0xb0a586, mottle: 0x2c291e, keratin: 0x2a2824, mouth: 0xa86a72, tongue: 0xc08a8e, gums: 0xb57a7e, teeth: 0xd6c69c, eye: 0xd8b030, feather: 0x6f6656, featherTip: 0x463d2e, accent: 0x4a4636, accent2: 0x8a8470, shin: 0x39352b },
};

/**
 * Species colours from the user's references, muted toward the research notes
 * (grey-olive T. rex, dusty rust Carnotaurus, sand and ochre for the three
 * Mongolian species); black keeps the hue, 38% darker
 * in sRGB (scaling a linear colour by .65 was only about 18% darker on screen).
 */
const BLACK_SIDE = 0.62;
/**
 * The black side darkens the back and pattern more than the belly, so the
 * countershading and bands still read on a dark figure (a flat 38% left the
 * black hides one even umber); the back, which the board camera sees most,
 * stays far darker than white.
 */
const BLACK_KEY: Partial<Record<keyof DinoPalette, number>> = { back: 0.56, mottle: 0.52, flank: 0.62, belly: 0.78 };
/**
 * The black Microraptor: a deep warm brown-black, the same family as the other
 * black ranks (its old blue-black glossy coat stood out of the set).
 */
const BLACK_PAWN: Partial<DinoPalette> = {
  back: 0x493e33, flank: 0x4a3f34, belly: 0x807362, mottle: 0x2a231c, keratin: 0x282420,
  feather: 0x3c3229, featherTip: 0x1e1915, accent: 0x4a3e2a, accent2: 0x3a332b, shin: 0x362f27,
};
/**
 * Per-rank black factors for the dark ranks: at the board camera the black
 * T. rex and Carnotaurus went to near-black silhouettes, losing their
 * pattern. These keep them dark olive and umber (still darker than white).
 */
const BLACK_LIFT: Partial<Record<DinoRank, Partial<Record<keyof DinoPalette, number>>>> = {
  k: { back: 0.82, flank: 0.8, mottle: 0.74, belly: 0.72, shin: 0.78, accent: 0.8 },
  q: { back: 0.74, flank: 0.72, mottle: 0.68 },
  // The rook's dark back swallowed it on the board (army harmonization).
  r: { back: 0.62, flank: 0.68, mottle: 0.58, belly: 0.8 },
};
const rgb = { r: 0, g: 0, b: 0 };
export function dinoPalette(rank: DinoRank, side: DinoSide): DinoPalette {
  const base = WHITE[rank];
  if (side === "w") return { ...base };
  const keep = new Set<keyof DinoPalette>(["mouth", "tongue", "gums", "teeth", "eye"]);
  const out = { ...base };
  for (const key of Object.keys(base) as (keyof DinoPalette)[]) {
    if (keep.has(key)) continue;
    const c = new T.Color(base[key]).getRGB(rgb, T.SRGBColorSpace);
    const k = BLACK_LIFT[rank]?.[key] ?? BLACK_KEY[key] ?? BLACK_SIDE;
    out[key] = new T.Color().setRGB(c.r * k, c.g * k, c.b * k, T.SRGBColorSpace).getHex();
  }
  if (rank === "p") Object.assign(out, BLACK_PAWN);
  return out;
}

// ---------------------------------------------------------------- noise

function hash3(x: number, y: number, z: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const fade = (t: number) => t * t * (3 - 2 * t);
/** Trilinear value noise; `wrap` makes it tile with that period on x and y. */
function valueNoise(x: number, y: number, z: number, wrap = 0): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = fade(x - ix), fy = fade(y - iy), fz = fade(z - iz);
  const w = (a: number) => (wrap ? ((a % wrap) + wrap) % wrap : a);
  const at = (i: number, j: number, k: number) => hash3(w(ix + i), w(iy + j), iz + k);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  return lerp(
    lerp(lerp(at(0, 0, 0), at(1, 0, 0), fx), lerp(at(0, 1, 0), at(1, 1, 0), fx), fy),
    lerp(lerp(at(0, 0, 1), at(1, 0, 1), fx), lerp(at(0, 1, 1), at(1, 1, 1), fx), fy),
    fz,
  );
}
function fbm(x: number, y: number, z: number): number {
  return valueNoise(x, y, z) * 0.55 + valueNoise(x * 2.03 + 17, y * 2.03, z * 2.03) * 0.3 + valueNoise(x * 4.1, y * 4.1 + 31, z * 4.1) * 0.15;
}
const smooth = (x: number, a: number, b: number) => T.MathUtils.smoothstep(x, a, b);

// ---------------------------------------------------------------- textures

type Shared = T.Texture & { __shared?: boolean };
const textures = new Map<string, T.DataTexture>();
/** Per detail variant: the largest stored slope, to decode the gradient. */
const slopes = new Map<string, number>();

function finishTexture(tex: T.DataTexture, mipmaps: boolean): T.DataTexture {
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.magFilter = T.LinearFilter;
  tex.minFilter = mipmaps ? T.LinearMipmapLinearFilter : T.LinearFilter;
  tex.generateMipmaps = mipmaps && !tex.mipmaps.length;
  // Clamped to the device's maximum by three.js.
  tex.anisotropy = 8;
  (tex as Shared).__shared = true; // pieces.ts must not free it with one figure
  tex.needsUpdate = true;
  return tex;
}

type Variant = "pebble" | "feature" | "tubercle" | "scute";
const SIZE = 256;

/**
 * A tileable scale height field: Voronoi pebbles, pebbles with larger feature
 * scales, tubercles in granules, or overlapping scutes. Values 0..1.
 */
/** Per texel: a random value for the scale cell it lies in (per-scale colour). */
const cellRandom = new Map<Variant, Float32Array>();
function heightField(variant: Variant): Float32Array {
  const S = SIZE;
  const h = new Float32Array(S * S);
  const rnd = new Float32Array(S * S);
  cellRandom.set(variant, rnd);
  let cellR = 0.5;
  const voronoi = (u: number, v: number, n: number, seed: number) => {
    const x = u * n, y = v * n, cx = Math.floor(x), cy = Math.floor(y);
    let f1 = 9, f2 = 9, id = 0;
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const gx = cx + i, gy = cy + j;
        const wx = ((gx % n) + n) % n, wy = ((gy % n) + n) % n;
        const px = gx + 0.1 + 0.8 * hash3(wx, wy, seed), py = gy + 0.1 + 0.8 * hash3(wx, wy, seed + 1);
        const d = Math.hypot(px - x, py - y);
        if (d < f1) { f2 = f1; f1 = d; id = wx + wy * 977; }
        else if (d < f2) f2 = d;
      }
    return { f1, f2, id };
  };
  const pebble = (u: number, v: number, n: number, seed: number) => {
    const c = voronoi(u, v, n, seed);
    const dome = smooth(c.f2 - c.f1, 0, 0.3);
    cellR = hash3(c.id, seed, 13);
    return Math.pow(dome, 0.9) * (0.78 + 0.22 * hash3(c.id, seed, 7));
  };
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S, v = (y + 0.5) / S;
      let value: number;
      if (variant === "pebble") value = pebble(u, v, 16, 3);
      else if (variant === "feature") {
        // Small pebbles, and in about a third of the larger cells one big
        // rounded feature scale ringed by a groove (Bell et al. 2017).
        const small = pebble(u, v, 18, 5);
        const n = 5, gx = Math.floor(u * n), gy = Math.floor(v * n);
        let dome = 0, ring = 1;
        for (let j = -1; j <= 1; j++)
          for (let i = -1; i <= 1; i++) {
            const cx = gx + i, cy = gy + j, wx = ((cx % n) + n) % n, wy = ((cy % n) + n) % n;
            if (hash3(wx, wy, 41) > 0.24) continue;
            const px = cx + 0.3 + 0.4 * hash3(wx, wy, 42), py = cy + 0.3 + 0.4 * hash3(wx, wy, 43);
            const r = 0.2 + 0.08 * hash3(wx, wy, 44);
            const d = Math.hypot(px - u * n, py - v * n) / r;
            if (d < 1) dome = Math.max(dome, 1.1 * Math.sqrt(1 - d * d));
            else ring = Math.min(ring, smooth(d, 1, 1.25));
          }
        value = dome > 0 ? Math.max(dome, small * 0.3) : small * ring;
      } else if (variant === "tubercle") {
        // Round tubercles set in fine granules (Protoceratops).
        // Only about a third of the cells carry a tubercle; the rest is granules.
        const c = voronoi(u, v, 9, 11);
        const r = 0.24 + 0.08 * hash3(c.id, 3, 3);
        const tub = hash3(c.id, 4, 4) < 0.34 && c.f1 < r ? Math.sqrt(1 - (c.f1 / r) ** 2) * (0.8 + 0.2 * hash3(c.id, 2, 2)) : 0;
        // Pebbly granules strong enough to read between the tubercles (at .45
        // the hide read as smooth rubber).
        value = Math.max(tub * 0.9, pebble(u, v, 22, 13) * 0.72);
      } else {
        // Overlapping scutes in staggered rows (toes and metatarsals).
        const rows = 8, cols = 3;
        const row = Math.floor(v * rows), fr = v * rows - row;
        const fu = (u * cols + (row % 2) * 0.5) % 1, col = Math.floor(u * cols + (row % 2) * 0.5);
        value = smooth(fr, 0, 0.85) * (1 - smooth(fr, 0.9, 1)) * smooth(fu, 0, 0.07) * (1 - smooth(fu, 0.93, 1));
        value *= 0.82 + 0.18 * hash3(row, col % cols, 9);
        cellR = hash3(row, col % cols, 21);
        value = Math.max(value, 0.08);
      }
      h[x + y * S] = value + 0.03 * (hash3(x, y, 99) - 0.5);
      rnd[x + y * S] = cellR;
    }
  return h;
}

/**
 * RGBA detail map for one variant: RG = the height's slope (tile units,
 * encoded about .5), B = height, A = greyscale albedo / 2 (averages .5, so
 * the shader's `2*A` averages 1 and never shifts the hue).
 */
function detailTexture(variant: Variant): T.DataTexture {
  const cached = textures.get(variant);
  if (cached) return cached;
  const S = SIZE;
  const h = heightField(variant);
  const at = (x: number, y: number) => h[((x + S) % S) + ((y + S) % S) * S];
  const gx = new Float32Array(S * S), gy = new Float32Array(S * S);
  let slope = 1e-6, mean = 0;
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const i = x + y * S;
      gx[i] = ((at(x + 1, y) - at(x - 1, y)) * S) / 2;
      gy[i] = ((at(x, y + 1) - at(x, y - 1)) * S) / 2;
      slope = Math.max(slope, Math.abs(gx[i]), Math.abs(gy[i]));
      mean += 0.82 + 0.18 * h[i];
    }
  // Slopes past 60% of the largest are rare groove walls: clip them, so the
  // rest keeps its precision in eight bits.
  slope *= 0.6;
  mean /= S * S;
  const data = new Uint8Array(S * S * 4);
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let i = 0; i < S * S; i++) {
    data[i * 4] = byte(0.5 + 0.5 * Math.max(-1, Math.min(1, gx[i] / slope)));
    data[i * 4 + 1] = byte(0.5 + 0.5 * Math.max(-1, Math.min(1, gy[i] / slope)));
    data[i * 4 + 2] = byte(h[i]);
    // Crevices darker, scale tops lighter; normalised to average 1 (stored /2).
    // Each scale cell its own value, about ±9% (averages out in the mips).
    const cell = cellRandom.get(variant);
    data[i * 4 + 3] = byte(((0.82 + 0.18 * h[i]) / mean) * (1 + 0.18 * ((cell ? cell[i] : 0.5) - 0.5)) * 0.5);
  }
  const tex = finishTexture(new T.DataTexture(data, S, S, T.RGBAFormat, T.UnsignedByteType), true);
  tex.colorSpace = T.NoColorSpace;
  tex.name = `dino-detail-${variant}`;
  textures.set(variant, tex);
  slopes.set(variant, slope);
  return tex;
}

/**
 * The feather sprite: a pale rachis, barbs at about 30° to it, an
 * asymmetric vane with a frayed, soft edge and a downy base. RGB is a
 * greyscale value (the vertex colour gives the hue); alpha is the vane.
 * Mipmaps are built by hand and keep the alpha coverage at the .5 cut, so
 * distant feathers do not thin out and vanish.
 */
function featherTexture(): T.DataTexture {
  const cached = textures.get("feather");
  if (cached) return cached;
  const W = 128, H = 256;
  const rgba = new Float32Array(W * H * 4);
  // Relief for the normal map (featherRelief): camber, rachis, barbs, the base
  // tucked under the row above; and occlusion (the row above, barb grooves).
  const height = new Float32Array(W * H), occl = new Float32Array(W * H);
  const a = 0.35, b = 0.5, norm = Math.pow(a / (a + b), a) * Math.pow(b / (a + b), b);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W, v = (y + 0.5) / H;
      const s = Math.max(0, Math.min(1, (v - 0.07) / 0.93));
      const half = (0.47 * Math.pow(s, a) * Math.pow(1 - s, b)) / norm;
      const side = u < 0.5 ? 0 : 1;
      const d = Math.abs(u - 0.5);
      const width = half * (side ? 1 : 0.72); // narrower leading vane
      // Barbs leave the shaft at about 30°, toward the tip (card about 4:1).
      const along = v * 4 - 1.73 * d;
      const barb = Math.floor(along * 15);
      const stripe = 0.5 + 0.5 * Math.cos(along * 15 * Math.PI * 2);
      const r1 = hash3(barb, side, 3), split = hash3(Math.floor(barb / 3), side, 5);
      const edge = width * (0.94 + 0.06 * r1);
      const soft = 2.2 / W;
      let alpha = 1 - smooth(d, edge - soft, edge);
      // Frayed margin: barbs part a little near the edge, and a rare one splits
      // apart (more read as jagged paper strips).
      const outer = smooth(d / Math.max(edge, 1e-4), 0.55, 1);
      alpha *= 1 - outer * (1 - stripe) * 0.3;
      if (split < 0.03 && d > 0.6 * edge) alpha *= 0.15;
      // Downy base: loose, wispy barbs.
      if (s < 0.18) alpha *= smooth(s, 0, 0.18) * (0.55 + 0.45 * hash3(x, y, 8)) + 0.2 * (1 - smooth(d, 0, edge));
      let value = 0.8 + 0.07 * (stripe - 0.5) - 0.06 * (1 - outer);
      // The rachis: tapering, pale, opaque.
      const shaft = 0.012 + 0.03 * (1 - v);
      const across = Math.min(1, d / Math.max(edge, 1e-4));
      // Each vane cambered (high by the shaft, curling down to its margin), the
      // barbs as fine ridges, the base dipping under the row above.
      let hgt = 0.55 * (1 - across * across) + 0.1 * stripe - 0.35 * (1 - smooth(s, 0.04, 0.32));
      let ao = (0.5 + 0.5 * smooth(s, 0.02, 0.4)) * (1 - 0.22 * (1 - stripe) * smooth(across, 0.1, 0.5)) * (1 - 0.18 * smooth(across, 0.7, 1));
      if (d < shaft && v < 0.985) {
        alpha = 1;
        value = 0.93 - 0.18 * smooth(d / shaft, 0.6, 1);
        hgt += 0.45 * (1 - smooth(d / shaft, 0.2, 1));
      } else if (d < shaft * 2.2) ao *= 0.86 + 0.14 * smooth(d / shaft, 1, 2.2);
      height[x + y * W] = hgt;
      occl[x + y * W] = ao;
      const i = (x + y * W) * 4;
      rgba[i] = rgba[i + 1] = rgba[i + 2] = value;
      rgba[i + 3] = Math.max(0, Math.min(1, alpha));
    }
  const coverage = (img: Float32Array, k: number) => {
    let n = 0;
    for (let i = 3; i < img.length; i += 4) if (img[i] * k > 0.5) n++;
    return n / (img.length / 4);
  };
  const target = coverage(rgba, 1);
  const toBytes = (img: Float32Array, k: number) => {
    const out = new Uint8Array(img.length);
    for (let i = 0; i < img.length; i++) out[i] = Math.round(255 * Math.max(0, Math.min(1, (i & 3) === 3 ? img[i] * k : img[i])));
    return out;
  };
  const mipmaps: { data: Uint8Array; width: number; height: number }[] = [{ data: toBytes(rgba, 1), width: W, height: H }];
  let img = rgba, w = W, hgt = H;
  while (w > 1 || hgt > 1) {
    const nw = Math.max(1, w >> 1), nh = Math.max(1, hgt >> 1);
    const next = new Float32Array(nw * nh * 4);
    for (let y = 0; y < nh; y++)
      for (let x = 0; x < nw; x++)
        for (let c = 0; c < 4; c++) {
          let sum = 0, n = 0;
          for (let j = 0; j < (hgt > 1 ? 2 : 1); j++)
            for (let i = 0; i < (w > 1 ? 2 : 1); i++) {
              sum += img[((Math.min(w - 1, x * 2 + i)) + Math.min(hgt - 1, y * 2 + j) * w) * 4 + c];
              n++;
            }
          next[(x + y * nw) * 4 + c] = sum / n;
        }
    // Scale alpha so the share above the cut matches the full-size sprite.
    let lo = 0.5, hi = 4;
    for (let k = 0; k < 14; k++) {
      const mid = (lo + hi) / 2;
      if (coverage(next, mid) < target) lo = mid;
      else hi = mid;
    }
    mipmaps.push({ data: toBytes(next, (lo + hi) / 2), width: nw, height: nh });
    img = next; w = nw; hgt = nh;
  }
  const tex = new T.DataTexture(mipmaps[0].data, W, H, T.RGBAFormat, T.UnsignedByteType);
  tex.mipmaps = mipmaps as unknown as T.DataTexture["mipmaps"];
  finishTexture(tex, true);
  tex.colorSpace = T.SRGBColorSpace;
  tex.name = "dino-feather";
  textures.set("feather", tex);
  featherRelief(height, occl, W, H);
  return tex;
}

/**
 * The feather sprite's normal map (RGB, tangent space; the cards carry no
 * tangents, three.js derives them from the uv) and occlusion (A), from the
 * sprite's relief: camber, rachis, barb ridges, the tucked base.
 */
function featherRelief(height: Float32Array, occl: Float32Array, W: number, H: number): void {
  const data = new Uint8Array(W * H * 4);
  // Slope scale: the vane is about a quarter as wide as it is long.
  const kx = 3.2, ky = 0.8;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const at = (i: number, j: number) => height[Math.max(0, Math.min(W - 1, i)) + Math.max(0, Math.min(H - 1, j)) * W];
      const dx = (at(x + 1, y) - at(x - 1, y)) * 0.5 * W / 128 * kx;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 0.5 * H / 256 * ky;
      const n = new T.Vector3(-dx, -dy, 1).normalize();
      const i = (x + y * W) * 4;
      data[i] = Math.round((n.x * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((n.y * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((n.z * 0.5 + 0.5) * 255);
      data[i + 3] = Math.round(Math.max(0, Math.min(1, occl[x + y * W])) * 255);
    }
  const tex = new T.DataTexture(data, W, H, T.RGBAFormat, T.UnsignedByteType);
  finishTexture(tex, true);
  tex.colorSpace = T.NoColorSpace;
  tex.name = "dino-feather-relief";
  textures.set("feather-relief", tex);
}
function featherReliefTexture(): T.DataTexture {
  featherTexture();
  return textures.get("feather-relief")!;
}

/** Fuzz strands: per-texel strand length 0..1 in soft clumps (tileable). */
function strandTexture(): T.DataTexture {
  const cached = textures.get("strand");
  if (cached) return cached;
  const S = 128;
  const data = new Uint8Array(S * S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const clump = valueNoise((x / S) * 12, (y / S) * 12, 0.5, 12);
      const r = hash3(x, y, 21);
      data[x + y * S] = Math.round(255 * Math.pow(r, 0.6) * (0.45 + 0.55 * clump));
    }
  const tex = new T.DataTexture(data, S, S, T.RedFormat, T.UnsignedByteType);
  tex.unpackAlignment = 1;
  finishTexture(tex, true);
  tex.colorSpace = T.NoColorSpace;
  tex.name = "dino-strand";
  textures.set("strand", tex);
  return tex;
}

// ---------------------------------------------------------------- shader patches

type Shader = Parameters<T.Material["onBeforeCompile"]>[0];

/** Inserts code next to a chunk include; a missing anchor is reported, not ignored silently. */
function inject(source: string, anchor: string, code: string, before = false): string {
  if (!source.includes(anchor)) {
    console.warn(`[dinoSkin] shader anchor missing: ${anchor}`);
    return source;
  }
  return source.replace(anchor, before ? `${code}\n${anchor}` : `${anchor}\n${code}`);
}

// The hide noise (dinoHash, dinoNoise) is MARK_NOISE in dinoMarkings.ts.

const HIDE_VERTEX_PARS = `
attribute float gloss;
attribute float detail;
attribute float crease;
attribute vec2 dinoUV;
varying vec2 vDinoUV;
varying vec4 vDinoP;
varying vec4 vDinoN;
varying vec4 vDinoAX;
varying vec3 vDinoAY;
varying vec3 vDinoAZ;`;

// Bind-pose position and normal (before skinning) drive the triplanar
// detail; the axes carry object-space slopes into view space after skinning.
const HIDE_VERTEX_MAIN = `
vDinoP = vec4(position, gloss);
vDinoN = vec4(normal, detail);
vDinoUV = dinoUV;
{
  mat3 dinoM = normalMatrix;
  #ifdef USE_SKINNING
    dinoM = normalMatrix * mat3(skinMatrix);
  #endif
  vDinoAX = vec4(dinoM[0], crease);
  vDinoAY = dinoM[1];
  vDinoAZ = dinoM[2];
}`;

const HIDE_FRAGMENT_PARS = `
uniform sampler2D uDinoTex;
uniform sampler2D uDinoScute;
uniform float uDinoScale;
uniform float uDinoBase;
uniform float uDinoScuteScale;
uniform float uDinoBump;
uniform float uDinoScuteBump;
uniform float uDinoFold;
uniform float uDinoFoldBump;
uniform vec2 uDinoFace;
uniform vec2 uDinoFoot;
uniform float uDinoGlint;
uniform vec3 uDinoIris;
uniform float uDinoSlit;
uniform float uDinoFrill;
uniform float uDinoHeadFine;
varying vec2 vDinoUV;
varying vec4 vDinoP;
varying vec4 vDinoN;
varying vec4 vDinoAX;
varying vec3 vDinoAY;
varying vec3 vDinoAZ;
${MARK_NOISE}
// Triplanar with the weights already thinned (see dinoW): a plane with no
// weight is not sampled at all (most pixels need one or two of the three).
vec4 dinoTri(sampler2D tex, vec3 p, vec3 w, out vec3 grad) {
  vec4 r = vec4(0.0);
  grad = vec3(0.0);
  if (w.x > 0.0) {
    vec4 a = texture2D(tex, p.zy + vec2(0.31, 0.17));
    vec2 ga = a.rg * 2.0 - 1.0;
    grad += w.x * vec3(0.0, ga.y, ga.x);
    r += a * w.x;
  }
  if (w.y > 0.0) {
    vec4 b = texture2D(tex, p.xz + vec2(0.63, 0.41));
    vec2 gb = b.rg * 2.0 - 1.0;
    grad += w.y * vec3(gb.x, 0.0, gb.y);
    r += b * w.y;
  }
  if (w.z > 0.0) {
    vec4 c = texture2D(tex, p.xy + vec2(0.11, 0.77));
    vec2 gc = c.rg * 2.0 - 1.0;
    grad += w.z * vec3(gc.x, gc.y, 0.0);
    r += c * w.z;
  }
  return r;
}`;

const HIDE_COLOR = `
vec3 dinoN = normalize(vDinoN.xyz);
vec3 dinoW = pow(abs(dinoN), vec3(4.0));
dinoW /= max(dot(dinoW, vec3(1.0)), 1e-4);
// Thin out planes under 4% and renormalise: they were invisible, but each one
// cost a texture read in every triplanar lookup.
dinoW *= step(0.04, dinoW);
dinoW /= max(dot(dinoW, vec3(1.0)), 1e-4);
float dinoDetail = clamp(vDinoN.w, 0.0, 1.0);
float dinoCrease = clamp(vDinoAX.w, 0.0, 1.0);
// Cells per pixel: past about a third of a cell the relief fades out (the
// mipmapped albedo already averages to 1), so distant scales cannot shimmer.
// dinoPx counts the base cells (the board-distance layers and the marks fade
// on it); dinoPxF the fine cells, which are finer on the big species.
float dinoPx = length(fwidth(vDinoP.xyz)) * uDinoBase * 16.0;
float dinoPxF = dinoPx * (uDinoScale / uDinoBase);
// The cells fade out while they are still a few pixels across: zoomed out, a
// cell pattern reads as floor tiles, so only soft mottling is left there.
float dinoNear = 1.0 - smoothstep(0.3, 0.75, dinoPxF);
float dinoFarW = smoothstep(0.25, 0.75, dinoPxF);
// One low noise shared by the big-scale patches and the value drift.
float dinoN9 = dinoNoise(vDinoP.xyz * 9.0 + 1.3);
vec3 dinoG = vec3(0.0);
vec4 dinoS = vec4(0.5, 0.5, 0.45, 0.5);
// Face skin: finer, lower scales (big even plates there read as a giraffe
// print). Two fixed scales crossfaded across the tag edge (a spatially
// varying scale would smear the pattern); both are sampled only on the edge.
// A narrow band: the foot (.72) and frill (.78) tags are near the face (.74)
// and a wide band sampled them twice.
float dinoFaceF = 1.0 - smoothstep(0.002, 0.012, abs(vDinoP.w - 0.74));
// The pawn: the face's fine scales over the whole head hide too (the head
// top's body-sized cells read as a giraffe print), sampled through a slow
// warp so the cells vary in size and shape.
dinoFaceF = max(dinoFaceF, uDinoHeadFine * (1.0 - step(0.01, abs(vDinoP.w - 0.8))) *
  (1.0 - smoothstep(uDinoHead.w * 1.0, uDinoHead.w * 1.35, distance(vDinoP.xyz, uDinoHead.xyz))));
if (dinoNear > 0.0) {
  if (dinoFaceF < 0.98) dinoS = dinoTri(uDinoTex, vDinoP.xyz * uDinoScale, dinoW, dinoG);
  if (dinoFaceF > 0.02) {
    vec3 dinoGf;
    vec3 dinoFq = vDinoP.xyz * (uDinoScale * uDinoFace.x);
    dinoFq += uDinoHeadFine * 0.7 * (vec3(dinoNoise(dinoFq * 0.21), dinoNoise(dinoFq * 0.21 + 7.1), dinoNoise(dinoFq * 0.21 + 3.3)) - 0.5);
    vec4 dinoSf = dinoTri(uDinoTex, dinoFq + 0.13, dinoW, dinoGf);
    dinoS = mix(dinoS, dinoSf, dinoFaceF);
    dinoG = mix(dinoG, dinoGf * (uDinoFace.y * uDinoFace.x), dinoFaceF);
  }
  dinoG *= uDinoBump * dinoNear;
  // Larger scales (about 1.8x, as tall) on the back and the face, in
  // patches, so the scale size changes by region; folds keep the fine ones.
  // Only a sparse scattering on the back hide (not the face), among fine skin.
  float dinoBigM = smoothstep(0.35, 0.85, dinoN.y) * (1.0 - dinoCrease) * step(0.77, vDinoP.w) * smoothstep(0.58, 0.72, dinoN9);
  // The rook's frill: pebbly larger scales all over (reference).
  dinoBigM = max(dinoBigM, uDinoFrill * (1.0 - step(0.006, abs(vDinoP.w - 0.78))));
  if (dinoBigM > 0.0) {
    vec3 dinoG2;
    vec4 dinoS2 = dinoTri(uDinoTex, vDinoP.xyz * (uDinoScale * 0.55) + 0.21, dinoW, dinoG2);
    float dinoNear2 = 1.0 - smoothstep(0.45, 1.3, dinoPxF * 0.55);
    dinoS = mix(dinoS, dinoS2, dinoBigM);
    dinoG = mix(dinoG, dinoG2 * (uDinoBump * dinoNear2), dinoBigM);
  }
}
// Zoomed out: no cells (a coarser cell layer read as floor tiles), only soft
// value mottling, so the hide is not flat.
if (dinoFarW > 0.0) {
  float dinoMot = dinoNoise(vDinoP.xyz * 34.0 + 0.7) - 0.5;
  dinoS.a = mix(dinoS.a, 0.5 + 0.16 * dinoMot + 0.08 * (dinoN9 - 0.5), dinoFarW);
}
// Scutes on the tops of the toes and metatarsals: a band above the soles,
// facing up or forward (sampled only there).
float dinoScuteM = (1.0 - smoothstep(uDinoFoot.x, uDinoFoot.y, vDinoP.y)) *
  smoothstep(0.1, 0.55, dot(dinoN, vec3(0.0, 0.71, 0.71)));
if (dinoScuteM > 0.0) {
  vec3 dinoGS;
  vec4 dinoSS = dinoTri(uDinoScute, vDinoP.xyz * uDinoScuteScale, dinoW, dinoGS);
  dinoSS.a = mix(0.5, dinoSS.a, 0.6);
  dinoS = mix(dinoS, dinoSS, dinoScuteM);
  dinoG = mix(dinoG, dinoGS * (uDinoScuteBump * (1.0 - smoothstep(0.3, 0.75, dinoPx * uDinoScuteScale / uDinoBase))), dinoScuteM);
}
// Wrinkle folds across the neck and joints, where the crease mask says.
// Skipped (no texture reads inside) wherever there is no crease.
float dinoValley = 0.0;
vec3 dinoFoldG = vec3(0.0);
if (dinoCrease > 0.002) {
  // Long, uneven folds: a strongly warped phase, and a second noise that
  // fades whole stretches of each fold in and out, so they never line up
  // into regular rings.
  float dinoWarp = dinoNoise(vDinoP.xyz * 7.0) * 3.6 + dinoNoise(vDinoP.xyz * 17.0 + 5.3) * 1.2;
  float dinoFoldPh = (vDinoP.z + 0.45 * vDinoP.y + 0.25 * vDinoP.x) * uDinoFold + dinoWarp;
  float dinoFoldA = dinoCrease * smoothstep(0.3, 0.75, dinoNoise(vDinoP.xyz * 11.0 + 9.1));
  dinoValley = smoothstep(0.45, 1.0, -sin(dinoFoldPh)) * dinoFoldA;
  dinoFoldG = cos(dinoFoldPh) * vec3(0.25, 0.45, 1.0) * (dinoFoldA * uDinoFoldBump);
}
// Regions by their gloss tag (finishDinoSkin writes dinoUV for each):
// eye < .12 (uv on the eye disc), teeth .35 (base-to-tip, stain seed),
// frill .78 (rim distance, fan angle).
float dinoEyeM = step(0.001, vDinoP.w) * (1.0 - step(0.12, vDinoP.w));
float dinoToothM = 1.0 - smoothstep(0.01, 0.03, abs(vDinoP.w - 0.35));
float dinoFrillM = uDinoFrill * (1.0 - step(0.006, abs(vDinoP.w - 0.78))) * smoothstep(0.08, 0.22, vDinoUV.x);
float dinoHideM = (1.0 - dinoEyeM) * (1.0 - dinoToothM);
// The bony shield (reference): pebbly scales over the face, no radial ribs.
// A paler patch high in the middle inside a darker band, and a paler bony rim.
// Bone shows as fine pits (vascular foramina) and short faint striae, mostly
// toward the rim where the hide is thin.
float dinoFrillH = 0.0;
float dinoGroove = 0.0;
if (dinoFrillM > 0.0) {
  float dinoFr = vDinoUV.x, dinoFp = vDinoUV.y;
  float dinoRimB = smoothstep(0.84, 0.97, dinoFr);
  float dinoPitF = smoothstep(0.74, 0.86, dinoNoise(vDinoP.xyz * 300.0 + 3.7));
  float dinoStria = smoothstep(0.58, 0.82, dinoNoise(vec3(dinoFp * 90.0, dinoFr * 16.0, 4.3))) * smoothstep(0.75, 0.95, dinoFr);
  dinoGroove = (0.7 * dinoPitF + 0.25 * dinoStria) * dinoFrillM;
  dinoFrillH = -0.00009 * dinoGroove;
  float dinoPatch = exp(-pow((dinoFr - 0.56) / 0.2, 2.0) - pow(dinoFp / 0.6, 2.0));
  float dinoBand = smoothstep(0.3, 0.55, dinoFr) * (1.0 - smoothstep(0.78, 0.9, dinoFr)) * (1.0 - dinoPatch);
  vec3 dinoTone = vec3((1.0 + 0.4 * dinoPatch) * (1.0 - 0.3 * dinoBand) * (1.0 + 0.22 * dinoRimB));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * dinoTone, dinoFrillM);
  // The rim bead: worn bone, a little greyer.
  float dinoRimL = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
  diffuseColor.rgb = mix(diffuseColor.rgb, dinoRimL * vec3(1.06, 1.0, 0.88), 0.3 * dinoRimB * dinoFrillM);
  dinoDetail *= 1.0 - (0.12 + 0.45 * dinoRimB) * dinoFrillM;
  diffuseColor.rgb *= 1.0 - 0.12 * dinoGroove;
}
vec2 dinoFrillD = vec2(dFdx(dinoFrillH), dFdy(dinoFrillH));
// Under plumage (pawn, bishop body hide) the scale cells mostly give way to
// the feather rows drawn in the markings pass.
dinoDetail *= 1.0 - 0.8 * uDinoPlume.x * (1.0 - step(0.01, abs(vDinoP.w - 0.8))) * smoothstep(uDinoMud.y, uDinoMud.y * 1.5, vDinoP.y);
// The casque is horn over bone: no scale cells (its striations are in the markings).
dinoDetail *= 1.0 - 0.85 * smoothstep(0.742, 0.75, vDinoP.w) * (1.0 - step(0.768, vDinoP.w));
// Cavities: scale crevices, fold valleys and creased skin go darker.
diffuseColor.rgb *= mix(1.0, dinoS.a * 2.0, 0.95 * dinoDetail) * (1.0 - 0.16 * dinoValley) * (1.0 - 0.1 * dinoCrease * dinoHideM);
// Low-frequency roughness and value drift, so the sheen is never uniform.
float dinoDrift = dinoN9;
diffuseColor.rgb *= 1.0 + 0.08 * (dinoDrift - 0.5) * dinoHideM;
if (dinoEyeM > 0.5) {
  // Iris with radial fibres, a darker limbal ring and a slit or round pupil,
  // the edge shaded under the lids and brow.
  vec2 dinoE = vDinoUV;
  float dinoEr = length(dinoE);
  float dinoAng = atan(dinoE.y, dinoE.x);
  vec2 dinoCs = vec2(cos(dinoAng), sin(dinoAng));
  float dinoFib = dinoNoise(vec3(dinoCs * 9.0, dinoEr * 3.0)) * 0.6 + dinoNoise(vec3(dinoCs * 26.0, dinoEr * 5.0 + 4.0)) * 0.4;
  vec3 dinoIris = uDinoIris * (0.62 + 0.75 * dinoFib);
  dinoIris *= mix(1.0, 0.5, smoothstep(0.4, 0.78, dinoEr));
  dinoIris = mix(dinoIris, uDinoIris * 1.3, 0.4 * (1.0 - smoothstep(0.16, 0.42, dinoEr)));
  vec3 dinoEc = mix(dinoIris, uDinoIris * 0.1, smoothstep(0.72, 0.86, dinoEr));
  float dinoPup = uDinoSlit > 0.5 ? length(dinoE / vec2(0.11, 0.62)) : dinoEr / 0.27;
  dinoEc = mix(dinoEc, vec3(0.004), 1.0 - smoothstep(0.82, 1.0, dinoPup));
  float dinoLid = 1.0 - 0.62 * smoothstep(0.55, 1.05, dinoEr + 0.35 * max(dinoE.y, 0.0));
  diffuseColor.rgb *= dinoEc * dinoLid;
}
float dinoStreak = 0.0;
if (dinoToothM > 0.0) {
  // Enamel: faint vertical streaks and serration lines.
  dinoStreak = dinoNoise(vec3(vDinoP.x * 900.0, vDinoP.y * 45.0, vDinoP.z * 900.0));
  diffuseColor.rgb *= mix(1.0, 0.9 + 0.14 * dinoStreak, dinoToothM);
}`;

const HIDE_ROUGHNESS = `
{
  float dinoGl = vDinoP.w > 0.01 ? vDinoP.w : 0.8;
  // Scale tops a little glossier, crevices and fold valleys rougher.
  // A little glossier than the tags alone (dry hide about .65-.7 on the scanned
  // references; mouth and eyes wetter, set by their own tags).
  float dinoR = dinoGl - 0.32 * (dinoS.b - 0.5) * dinoDetail + 0.14 * dinoValley + (-0.02 + 0.12 * (dinoDrift - 0.5)) * dinoHideM;
  // The frill is harder bone (grooves rougher); enamel glossy.
  dinoR = mix(dinoR, 0.68 + 0.14 * dinoGroove, dinoFrillM);
  dinoR = mix(dinoR, 0.22 + 0.08 * dinoStreak, dinoToothM);
  roughnessFactor = clamp(dinoR, 0.03, 1.0);
}
// Reflections fade in the scale crevices and fold valleys.
float dinoSpec = mix(1.0, mix(0.45, 1.05, dinoS.b), dinoDetail * dinoHideM) * (1.0 - 0.4 * dinoValley);`;

const HIDE_NORMAL = `
{
  vec3 dinoGo = dinoG * dinoDetail + dinoFoldG;
  vec3 dinoGv = dinoGo.x * vDinoAX.xyz + dinoGo.y * vDinoAY + dinoGo.z * vDinoAZ;
  float dinoFd = 1.0;
  #ifdef DOUBLE_SIDED
    dinoFd = faceDirection;
  #endif
  normal = normalize(normal - dinoFd * (dinoGv - dot(dinoGv, normal) * normal));
}
if (uDinoFrill > 0.5) {
  // Groove relief from screen-space derivatives of its height, in view units.
  vec3 dinoQx = dFdx(-vViewPosition), dinoQy = dFdy(-vViewPosition);
  float dinoUnit = length(dinoQx) / max(length(dFdx(vDinoP.xyz)), 1e-8);
  vec3 dinoR1 = cross(dinoQy, normal), dinoR2 = cross(normal, dinoQx);
  float dinoDet = dot(dinoQx, dinoR1);
  vec3 dinoGr = sign(dinoDet) * (dinoFrillD.x * dinoR1 + dinoFrillD.y * dinoR2) * dinoUnit;
  if (dinoFrillM > 0.0) normal = normalize(abs(dinoDet) * normal - dinoGr);
}`;

// A catchlight on the cornea that follows the camera, so the eye reads wet
// and alive under any key light.
const HIDE_EMISSIVE = `
if (dinoEyeM > 0.5) {
  // One small crisp catchlight, not a glowing dot.
  float dinoEye = smoothstep(0.9965, 0.9985, dot(normal, normalize(vec3(-0.38, 0.52, 0.76))));
  totalEmissiveRadiance += vec3(uDinoGlint * dinoEye);
}
{
  // Warm light bleeding through at the silhouette (cheap subsurface), and a
  // little through the enamel toward the tooth tips.
  float dinoFres = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.5);
  totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.5, 0.36) * (0.16 * dinoFres * dinoHideM);
  totalEmissiveRadiance += diffuseColor.rgb * (0.08 * vDinoUV.x * dinoToothM);
}`;

const HIDE_SPECULAR = `
radiance *= dinoSpec;`;

interface HideLook { variant: Exclude<Variant, "scute">; scale: number; bump: number; fold: number; fine: number; face: [number, number] }
// scale: texture tiles per model unit (cells per tile: pebble 16, feature 18,
// tubercle 9) for the board-distance layer; fine: the close-up cells are that
// much finer (same slopes, so lower relief); face: face cell size multiplier
// and relief. Fine and face cells follow the readable sizes in the research
// notes as fractions of body length: T. rex body .0025, face .0033;
// Carnotaurus .0024 / .0033; Velociraptor .0026 / .0017; Protoceratops .003
// basement (its feature scales are the rosettes, dinoMarkings.ts) / .002.
const HIDE_LOOK: Record<DinoRank, HideLook> = {
  p: { variant: "pebble", scale: 22, bump: 0.00031, fold: 260, fine: 1, face: [2.2, 0.5] },
  n: { variant: "pebble", scale: 20, bump: 0.00035, fold: 250, fine: 1.4, face: [1.5, 0.55] },
  b: { variant: "pebble", scale: 20, bump: 0.00035, fold: 250, fine: 1, face: [1.55, 0.55] },
  r: { variant: "pebble", scale: 12, bump: 0.00085, fold: 150, fine: 2, face: [1.55, 1.0] },
  q: { variant: "feature", scale: 16, bump: 0.00046, fold: 150, fine: 1.4, face: [0.73, 0.7] },
  k: { variant: "feature", scale: 13, bump: 0.00052, fold: 135, fine: 1.6, face: [0.76, 0.7] },
};

/** Scute tiles per model unit (8 rows a tile, so rows about .018 apart). */
const SCUTE_SCALE = 7;
type Uniforms = Record<string, T.IUniform>;
const hideUniforms = new WeakMap<T.Material, Uniforms>();

/** Marks a material as ours: natural colours, and a patch pieces.ts must keep. */
function own(material: T.MeshStandardMaterial, name: string, key: string, uniforms: Uniforms, patch: (shader: Shader) => void) {
  material.name = name;
  material.userData.naturalHide = true;
  material.userData.chainShader = true;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    patch(shader);
  };
  material.customProgramCacheKey = () => key;
}

/** Scaled hide: triplanar scales, scutes, folds, per-vertex roughness, eye glint. */
export function dinoHideMaterial(rank: DinoRank, _side: DinoSide): T.MeshStandardMaterial {
  // envMapIntensity .6: a softer environment fill, so the cavities and the
  // back-to-belly ramp keep their shadow on the board (pieces.ts leaves
  // natural hides as they are).
  const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, envMapIntensity: 0.6 });
  const look = HIDE_LOOK[rank];
  const tex = detailTexture(look.variant), scute = detailTexture("scute");
  const uniforms: Uniforms = {
    uDinoTex: { value: tex },
    uDinoScute: { value: scute },
    uDinoScale: { value: look.scale * look.fine },
    uDinoBase: { value: look.scale },
    uDinoScuteScale: { value: SCUTE_SCALE },
    // Height A·h(p·scale) has slope A·scale·(stored slope).
    uDinoBump: { value: look.bump * look.scale * slopes.get(look.variant)! },
    uDinoScuteBump: { value: 0.0011 * SCUTE_SCALE * slopes.get("scute")! },
    uDinoFold: { value: look.fold },
    uDinoFoldBump: { value: 0.0008 * look.fold },
    // Face scales: size multiplier and relief (flatter, larger plates on the
    // big carnivores; finer on the raptor and the rook; see HIDE_LOOK).
    uDinoFace: { value: new T.Vector2(...look.face) },
    // No scutes until finishDinoSkin knows where the soles are.
    uDinoFoot: { value: new T.Vector2(-1e4, -1e4 + 1) },
    uDinoGlint: { value: 1.2 },
    uDinoIris: { value: linear(WHITE[rank].eye) },
    // Slit pupils for the theropods; round for Oviraptor and Protoceratops.
    uDinoSlit: { value: rank === "b" || rank === "r" ? 0 : 1 },
    uDinoFrill: { value: rank === "r" ? 1 : 0 },
    // 1: the face's fine, warped scales over the whole head (the pawn)
    uDinoHeadFine: { value: rank === "p" ? 1 : 0 },
    // Markings, mud, scars, mouth and keratin detail (dinoMarkings.ts).
    ...dinoMarkUniforms(rank, _side),
  };
  hideUniforms.set(material, uniforms);
  material.userData.dinoSide = _side;
  own(material, `dino-hide-${rank}`, "dino-hide-5", uniforms, (shader) => {
    let v = shader.vertexShader, f = shader.fragmentShader;
    v = inject(v, "#include <common>", HIDE_VERTEX_PARS + MARK_VERTEX_PARS);
    v = inject(v, "#include <defaultnormal_vertex>", HIDE_VERTEX_MAIN + MARK_VERTEX_MAIN);
    f = inject(f, "#include <common>", HIDE_FRAGMENT_PARS + MARK_FRAGMENT_PARS);
    f = inject(f, "#include <color_fragment>", HIDE_COLOR + MARK_COLOR);
    f = inject(f, "#include <roughnessmap_fragment>", HIDE_ROUGHNESS + MARK_ROUGHNESS);
    f = inject(f, "#include <normal_fragment_maps>", HIDE_NORMAL + MARK_NORMAL);
    f = inject(f, "#include <emissivemap_fragment>", HIDE_EMISSIVE + MARK_EMISSIVE);
    f = inject(f, "#include <lights_fragment_end>", HIDE_SPECULAR, true);
    f = inject(f, "#include <lights_fragment_end>", MARK_LIGHTS);
    shader.vertexShader = v;
    shader.fragmentShader = f;
  });
  return material;
}

/**
 * One clock for every feather. three.js reads `value` each time it uploads
 * the material's uniforms, so a getter keeps it current with no per-frame
 * hook and survives material clones.
 */
const DINO_TIME: T.IUniform<number> = {
  get value() {
    return (performance.now() * 0.001) % 3600;
  },
  set value(_v: number) {},
};

const FEATHER_VERTEX_PARS = `
attribute vec2 flutter;
uniform float uDinoTime;
uniform vec2 uDinoFlutter;
varying float vDinoJit;
varying float vDinoT;`;

// After skinning: the outer part of each feather ripples along its normal.
const FEATHER_VERTEX_MAIN = `
{
  float dinoFl = flutter.x * flutter.x;
  float dinoPh = uDinoTime * uDinoFlutter.y + flutter.y;
  float dinoWave = sin(dinoPh) + 0.35 * sin(dinoPh * 2.3 + 1.7);
  transformed += normalize(objectNormal + vec3(0.0, 1e-5, 0.0)) * (dinoFl * uDinoFlutter.x * dinoWave);
  vDinoJit = 1.0 + 0.22 * (fract(sin(flutter.y * 12.9898 + 4.1) * 43758.5453) - 0.5);
  vDinoT = flutter.x;
}`;

const FEATHER_FRAGMENT_PARS = `
uniform vec3 uDinoTip;
uniform vec3 uDinoSheen;
uniform vec3 uDinoSheen2;
uniform float uDinoBar;
uniform float uDinoEdge;
uniform vec3 uDinoAniso;
varying float vDinoJit;
varying float vDinoT;`;

const FEATHER_COLOR = `
#ifdef USE_MAP
  // Small coat cards (whose own length is a small part of flutter.x) get
  // only part of the tip darkening and bars, so a coat never turns to spots.
  float dinoOwn = clamp(vDinoT / max(vMapUv.y, 0.05), 0.0, 1.0);
  diffuseColor.rgb *= mix(vec3(1.0), uDinoTip, 0.75 * dinoOwn * smoothstep(0.45, 1.0, vMapUv.y));
  // Shade where the row above overlaps the base; coat feathers darker at the
  // base and a little lighter at the tip.
  diffuseColor.rgb *= mix(0.8, 1.0, smoothstep(0.0, 0.4, vMapUv.y));
  diffuseColor.rgb *= mix(1.0, mix(0.78, 1.12, smoothstep(0.15, 0.9, vMapUv.y)), 0.8 * (1.0 - dinoOwn));
  // Three soft darker bars across the vane, slanted with the barbs, so a
  // folded wing reads against the body.
  float dinoBar = smoothstep(0.25, 0.75, sin((vMapUv.y - 0.45 * abs(vMapUv.x - 0.5)) * 18.85 + 1.2) * 0.5 + 0.5);
  diffuseColor.rgb *= 1.0 - uDinoBar * dinoOwn * dinoBar * smoothstep(0.1, 0.3, vMapUv.y);
  // Pawn: lighter bronze vane edges and tips, so single feathers read.
  float dinoVe = smoothstep(0.25, 0.45, abs(vMapUv.x - 0.5)) + smoothstep(0.88, 0.99, vMapUv.y);
  diffuseColor.rgb += uDinoEdge * vec3(0.05, 0.04, 0.02) * clamp(dinoVe, 0.0, 1.0);
#endif
float dinoFAo = 1.0;
#ifdef USE_NORMALMAP
  // Occlusion between the rows and in the barb grooves (the relief map's alpha).
  dinoFAo = texture2D(normalMap, vNormalMapUv).a;
  diffuseColor.rgb *= mix(1.0, dinoFAo, 0.85);
#endif
diffuseColor.rgb *= vDinoJit;`;

// Microraptor: a cheap, faint iridescence, stronger toward the rim and
// shifting hue with the viewing angle. Zero elsewhere.
const FEATHER_SHEEN = `
{
  float dinoFr = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.0);
  // Thin-film hue that walks with the angle (white: bronze to olive;
  // black: dull bronze to dark teal, kept warm to match the black army).
  float dinoWalk = 0.5 + 0.5 * sin(dot(normal, vec3(2.1, 3.3, 1.7)) * 2.5);
  vec3 dinoSh = mix(uDinoSheen, uDinoSheen2, dinoWalk);
  // Moderate at grazing angles (flat smooth cards otherwise glare white), and
  // weaker on the small coat cards (it speckled them teal).
  float dinoOwnS = clamp(vDinoT / max(vMapUv.y, 0.05), 0.0, 1.0);
  diffuseColor.rgb += dinoSh * (0.16 + 0.45 * dinoFr) * mix(0.35, 1.0, dinoOwnS) * dinoFAo;
}
#if NUM_DIR_LIGHTS > 0
{
  // A soft highlight stretched along the barbs (Kajiya-Kay on the barb
  // direction, about 30 degrees off the shaft), dimmed in the occluded rows.
  vec3 dinoPx = dFdx(-vViewPosition), dinoPy = dFdy(-vViewPosition);
  vec2 dinoUx = dFdx(vMapUv), dinoUy = dFdy(vMapUv);
  float dinoDet = dinoUx.x * dinoUy.y - dinoUx.y * dinoUy.x;
  vec3 dinoTu = (dinoPx * dinoUy.y - dinoPy * dinoUx.y) * sign(dinoDet);
  vec3 dinoTv = (dinoPy * dinoUx.x - dinoPx * dinoUy.x) * sign(dinoDet);
  vec3 dinoB = normalize(normalize(dinoTv + 1e-9) * 0.87 + normalize(dinoTu + 1e-9) * (vMapUv.x < 0.5 ? -0.5 : 0.5));
  vec3 dinoL = directionalLights[0].direction;
  vec3 dinoH = normalize(dinoL + normalize(vViewPosition));
  float dinoBh = dot(dinoB, dinoH);
  float dinoAn = pow(sqrt(max(0.0, 1.0 - dinoBh * dinoBh)), 48.0);
  totalEmissiveRadiance += uDinoAniso * directionalLights[0].color * dinoAn * clamp(dot(normal, dinoL), 0.0, 1.0) * dinoFAo * dinoFAo;
}
#endif`;

// Feather roughness: the occluded rows and grooves rougher, the exposed vane
// and shaft a little smoother.
const FEATHER_ROUGHNESS = `
roughnessFactor = clamp(roughnessFactor + 0.22 * (1.0 - dinoFAo) - 0.06, 0.7, 1.0);`;

function linear(hex: number) {
  return new T.Color(hex);
}

/** Feather cards: an alpha-tested feather sprite, tip shading, flutter and (pawn) sheen. */
export function dinoFeatherMaterial(rank: DinoRank, side: DinoSide): T.MeshStandardMaterial {
  const pawn = rank === "p";
  const material = new T.MeshStandardMaterial({
    vertexColors: true,
    // A softer environment fill: flat smooth cards otherwise glare.
    envMapIntensity: 0.6,
    // Rough: at .55 the key light's highlight burned white on the cards
    // (the tail-root starburst, white specks on the black pawn's edges).
    roughness: pawn ? 0.8 : 0.78,
    metalness: 0,
    side: T.DoubleSide,
    map: featherTexture(),
    // Per-feather relief: camber, rachis, barbs, the base under the row above.
    normalMap: featherReliefTexture(),
    normalScale: new T.Vector2(pawn ? 1.1 : 0.9, pawn ? 1.1 : 0.9),
    // No alphaToCoverage: the post-processing chain renders into a target
    // without MSAA, where coverage would only fatten the edges.
    alphaTest: 0.5,
  });
  const pal = dinoPalette(rank, side);
  const base = linear(pal.feather), tip = linear(pal.featherTip);
  const ratio = new T.Vector3(
    T.MathUtils.clamp(tip.r / Math.max(base.r, 1e-3), 0.15, 1.5),
    T.MathUtils.clamp(tip.g / Math.max(base.g, 1e-3), 0.15, 1.5),
    T.MathUtils.clamp(tip.b / Math.max(base.b, 1e-3), 0.15, 1.5),
  );
  const uniforms: Uniforms = {
    uDinoTime: DINO_TIME,
    // Amplitude in model units at the feather tip, angular frequency.
    uDinoFlutter: { value: new T.Vector2(pawn ? 0.0035 : rank === "n" ? 0.0045 : 0.004, pawn ? 9 : 6.5) },
    uDinoTip: { value: ratio },
    uDinoBar: { value: 0.2 },
    // The black pawn: the additive edge and sheen are kept faint, or they lift
    // its dark wing cards into a pale olive patch on the flank.
    uDinoEdge: { value: pawn ? (side === "w" ? 1 : 0.45) : 0 },
    uDinoSheen: { value: pawn ? new T.Color(side === "w" ? 0x5a4a1e : 0x1c170e) : new T.Color(0) },
    uDinoSheen2: { value: pawn ? new T.Color(side === "w" ? 0x4a4628 : 0x18160f) : new T.Color(0) },
    // The barb highlight: warm and faint (never plastic, never blue).
    // It is emissive (it ignores the albedo), so the black pawn takes far less:
    // at the white strength it washed its dark wing out to pale olive.
    uDinoAniso: { value: new T.Vector3(1, 0.9, 0.72).multiplyScalar(pawn ? (side === "w" ? 0.05 : 0.014) : 0.045) },
  };
  own(material, `dino-feather-${rank}`, "dino-feather-5", uniforms, (shader) => {
    let v = shader.vertexShader, f = shader.fragmentShader;
    v = inject(v, "#include <common>", FEATHER_VERTEX_PARS);
    v = inject(v, "#include <project_vertex>", FEATHER_VERTEX_MAIN, true);
    f = inject(f, "#include <common>", FEATHER_FRAGMENT_PARS);
    f = inject(f, "#include <color_fragment>", FEATHER_COLOR);
    f = inject(f, "#include <normal_fragment_maps>", FEATHER_SHEEN);
    f = inject(f, "#include <roughnessmap_fragment>", FEATHER_ROUGHNESS);
    shader.vertexShader = v;
    shader.fragmentShader = f;
  });
  return material;
}

const FUZZ_VERTEX_PARS = `
attribute float fuzz;
attribute float shell;
uniform float uDinoFuzzLen;
uniform vec2 uDinoDown;
varying vec4 vDinoFP;
varying vec3 vDinoFN;
varying float vDinoShell;`;

// After skinning: each shell sits further out along the normal, sagging a
// little at the tips.
const FUZZ_VERTEX_MAIN = `
vDinoFP = vec4(position, fuzz);
vDinoFN = normal;
vDinoShell = shell;
{
  // The pawn's back, neck top and head top (facing up, in front of the
  // tail root): short down, about half as long, so it reads as soft skin from above.
  float dinoDownV = uDinoDown.x * smoothstep(0.1, 0.5, normal.y) * smoothstep(uDinoDown.y - 0.03, uDinoDown.y + 0.01, position.z);
  // Where the surface turns edge-on to the view the shells close in on the
  // skin and lose their tip sag: stacked there they only made a ragged fringe
  // along the outline.
  vec3 dinoVN = normalize(normalMatrix * objectNormal + vec3(0.0, 1e-5, 0.0));
  vec3 dinoVP = normalize((modelViewMatrix * vec4(transformed, 1.0)).xyz);
  float dinoFace = smoothstep(0.1, 0.45, abs(dot(dinoVN, dinoVP)));
  float dinoLen = fuzz * uDinoFuzzLen * shell * (1.0 - 0.5 * dinoDownV) * mix(0.4, 1.0, dinoFace);
  transformed += normalize(objectNormal + vec3(0.0, 1e-5, 0.0)) * dinoLen;
  transformed.y -= 0.35 * dinoLen * shell * dinoFace;
}`;

const FUZZ_FRAGMENT_PARS = `
uniform sampler2D uDinoStrand;
uniform float uDinoStrandScale;
uniform vec2 uDinoDown;
varying vec4 vDinoFP;
varying vec3 vDinoFN;
varying float vDinoShell;
${MARK_NOISE}`;

const FUZZ_COLOR = `
{
  vec3 dinoFw = pow(abs(normalize(vDinoFN)), vec3(4.0));
  dinoFw /= max(dot(dinoFw, vec3(1.0)), 1e-4);
  vec3 dinoFp = vDinoFP.xyz * uDinoStrandScale;
  float dinoStrand = texture2D(uDinoStrand, dinoFp.zy).r * dinoFw.x +
    texture2D(uDinoStrand, dinoFp.xz + 0.37).r * dinoFw.y +
    texture2D(uDinoStrand, dinoFp.xy + 0.71).r * dinoFw.z;
  // Near the silhouette (surface edge-on to the view) the outer shells keep
  // fewer strands and a little less light, so the outline is soft, not a
  // jagged pale fringe.
  float dinoEdge = 1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition)));
  dinoEdge *= dinoEdge;
  // Strands thin out with height, and where the plumage is short.
  if (vDinoFP.w < 0.03 || dinoStrand < vDinoShell * 0.8 + 0.1 + 0.3 * (1.0 - vDinoFP.w) + 0.8 * dinoEdge * vDinoShell) discard;
  diffuseColor.rgb *= mix(0.8, 1.0, vDinoShell) * (1.0 - 0.15 * dinoEdge * vDinoShell);
  // The down on the pawn's back: each strand a little lighter or darker,
  // darker at the root, a broad soft mottle and a faintly darker midline, so
  // it is not one flat tone.
  float dinoDownF = uDinoDown.x * smoothstep(0.1, 0.5, normalize(vDinoFN).y) * smoothstep(uDinoDown.y - 0.03, uDinoDown.y + 0.01, vDinoFP.z);
  if (dinoDownF > 0.001) {
    float dinoSv = fract(dinoStrand * 7.31 + dinoFp.x * 0.37);
    float dinoMo = dinoNoise(vDinoFP.xyz * 26.0 + 5.7) * 0.65 + dinoNoise(vDinoFP.xyz * 70.0 + 1.9) * 0.35;
    float dinoMid = 1.0 - 0.08 * smoothstep(0.86, 0.98, normalize(vDinoFN).y);
    diffuseColor.rgb *= mix(1.0, (0.88 + 0.26 * dinoSv) * (0.82 + 0.4 * dinoMo) * dinoMid * mix(0.92, 1.14, vDinoShell), dinoDownF);
  }
}`;

// The knight is scaly (no fuzz).
const FUZZ_LAYERS: Partial<Record<DinoRank, number>> = { p: 5, b: 8 };

/** Body geometry → its shell geometry; shell geometry → body geometry. */
const fuzzOf = new WeakMap<T.BufferGeometry, T.InstancedBufferGeometry>();
const bodyOf = new WeakMap<T.BufferGeometry, T.BufferGeometry>();

/**
 * Points the shell geometry at the body's current attributes, index and
 * bounds (the same buffer objects, so nothing is copied or uploaded twice).
 * Run again after the bakes, which replace the body's colour attribute.
 */
function shareBody(fuzz: T.InstancedBufferGeometry, body: T.BufferGeometry) {
  for (const name of Object.keys(fuzz.attributes)) if (name !== "shell" && !(name in body.attributes)) fuzz.deleteAttribute(name);
  for (const [name, attr] of Object.entries(body.attributes)) fuzz.setAttribute(name, attr);
  fuzz.setIndex(furIndex(body));
  fuzz.clearGroups();
  for (const group of body.groups) fuzz.addGroup(group.start, group.count, group.materialIndex);
  fuzz.setDrawRange(body.drawRange.start, body.drawRange.count);
  fuzz.boundingBox = body.boundingBox?.clone() ?? null;
  fuzz.boundingSphere = body.boundingSphere?.clone() ?? null;
}

/** The body's triangles with fur on at least one corner (cached per body index). */
const furIndices = new WeakMap<T.BufferAttribute, T.BufferAttribute>();
function furIndex(body: T.BufferGeometry): T.BufferAttribute | null {
  const index = body.index, fuzz = body.getAttribute("fuzz");
  if (!index || !fuzz) return index;
  let out = furIndices.get(index);
  if (out) return out;
  const kept: number[] = [];
  for (let t = 0; t + 2 < index.count; t += 3) {
    const a = index.getX(t), b = index.getX(t + 1), c = index.getX(t + 2);
    if (fuzz.getX(a) > 0 || fuzz.getX(b) > 0 || fuzz.getX(c) > 0) kept.push(a, b, c);
  }
  const count = body.getAttribute("position").count;
  out = new T.BufferAttribute(count < 65535 ? new Uint16Array(kept) : new Uint32Array(kept), 1);
  furIndices.set(index, out);
  return out;
}

/**
 * Every shell in one draw: the body's own buffers drawn `layers` times as
 * instances, with a per-instance `shell` height (1/N … 1). Cached per body
 * geometry, and disposed with it.
 */
function fuzzGeometry(body: T.BufferGeometry, layers: number): T.InstancedBufferGeometry {
  let fuzz = fuzzOf.get(body);
  if (fuzz && fuzz.instanceCount === layers) return fuzz;
  fuzz = new T.InstancedBufferGeometry();
  fuzz.instanceCount = layers;
  fuzz.setAttribute("shell", new T.InstancedBufferAttribute(Float32Array.from({ length: layers }, (_, i) => (i + 1) / layers), 1));
  shareBody(fuzz, body);
  fuzzOf.set(body, fuzz);
  bodyOf.set(fuzz, body);
  const owned = fuzz;
  body.addEventListener("dispose", () => { owned.dispose(); fuzzOf.delete(body); });
  return fuzz;
}

/** A bone's bind-pose z in the mesh's space (0 if there is no such bone). */
function bindZ(body: T.SkinnedMesh, name: string): number {
  const i = body.skeleton.bones.findIndex((bone) => bone.name === name);
  return i < 0 ? 0 : new T.Matrix4().copy(body.skeleton.boneInverses[i]).invert().elements[14];
}

/**
 * Body plumage: 5 (p), 7 (n) or 8 (b) alpha-cut shells, pushed out by `fuzz`
 * in the vertex shader; none for r, q and k. One SkinnedMesh on the body's
 * skeleton, its shells drawn as instances of the body's own buffers (one draw
 * call, not one per shell). It casts no shadow and sits out of the SSAO
 * normal pass. Returns [] or [mesh].
 */
export function dinoFuzz(body: T.SkinnedMesh, rank: DinoRank, _side: DinoSide): T.SkinnedMesh[] {
  const layers = FUZZ_LAYERS[rank] ?? 0;
  if (!layers) return [];
  const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  const uniforms: Uniforms = {
    uDinoFuzzLen: { value: rank === "b" ? 0.016 : rank === "n" ? 0.012 : 0.01 },
    uDinoStrand: { value: strandTexture() },
    uDinoStrandScale: { value: 16 },
    // x 1: the back in short down (the pawn), y the tail root's z
    uDinoDown: { value: new T.Vector2(rank === "p" ? 1 : 0, bindZ(body, "Tail1")) },
    uDinoNoiseT: { value: noiseTexture() },
  };
  own(material, `dino-fuzz-${rank}`, "dino-fuzz-4", uniforms, (shader) => {
    let v = shader.vertexShader, f = shader.fragmentShader;
    v = inject(v, "#include <common>", FUZZ_VERTEX_PARS);
    v = inject(v, "#include <project_vertex>", FUZZ_VERTEX_MAIN, true);
    f = inject(f, "#include <common>", FUZZ_FRAGMENT_PARS);
    f = inject(f, "#include <color_fragment>", FUZZ_COLOR);
    shader.vertexShader = v;
    shader.fragmentShader = f;
  });
  const shell = new T.SkinnedMesh(fuzzGeometry(body.geometry, layers), material);
  shell.name = "DinoFuzz";
  shell.position.copy(body.position);
  shell.quaternion.copy(body.quaternion);
  shell.scale.copy(body.scale);
  shell.bind(body.skeleton, body.bindMatrix);
  shell.castShadow = false;
  shell.frustumCulled = body.frustumCulled;
  shell.userData.dinoFuzz = true;
  shell.userData.noAO = true;
  shell.userData.noShadow = true;
  shell.userData.shadowEligible = false;
  return [shell];
}

// ---------------------------------------------------------------- colours

interface LinearPalette { [key: string]: T.Color }
const linearPalettes = new Map<string, LinearPalette>();
function linearPalette(rank: DinoRank, side: DinoSide): LinearPalette {
  const key = rank + side;
  let pal = linearPalettes.get(key);
  if (!pal) {
    const hex = dinoPalette(rank, side);
    pal = {};
    for (const [name, value] of Object.entries(hex)) pal[name] = new T.Color(value);
    linearPalettes.set(key, pal);
  }
  return pal;
}

const tmp = new T.Color();
/**
 * A vertex colour (linear) for one point of a dinosaur:
 * - a soft dorsal-to-belly gradient on the normal's y (no ring-angle stripes);
 * - large object-space blotches (±20%) and finer fbm mottling (about ±30%);
 * - species patterns: Oviraptor rust spots on the upper half and bands on
 *   the tail only; Protoceratops saddle blotches; Carnotaurus ochre face and
 *   flank wash; T. rex darker dorsum and neck.
 * @param normal unit normal, +y up (object or world space; only y and x are read)
 * @param pos bind-pose object position (+z toward the head)
 * @param part body region; casque/frill/foot pick their own colours
 * @param edge 0..1 toward a rim or tip (frill rim, casque top, claw tip)
 */
export function dinoShade(
  rank: DinoRank,
  side: DinoSide,
  normal: T.Vector3,
  pos: T.Vector3,
  part: DinoPart = "body",
  edge = 0,
  out = new T.Color(),
): T.Color {
  const pal = linearPalette(rank, side);
  const up = normal.y;
  // Pale only on the underside; the flanks keep the flank colour. On the head
  // only the throat under the jaw is pale, never the front of the snout.
  // The trunk skin over the back of the thighs faces back and down: it is not
  // belly (it read as a pale disc on the queen thigh).
  const t = smooth(part === "head" ? up + 0.8 * Math.max(0, normal.z) : part === "body" ? up + 0.9 * Math.max(0, -normal.z) : up, -0.9, 0.8);
  const limb = part === "arm" || part === "leg" || part === "foot";
  if (limb) {
    // A limb's underside is not belly: a pale stripe down every leg reads wrong.
    out.copy(pal.flank).lerp(pal.back, 0.5 * smooth(up, 0.2, 1)).lerp(pal.belly, (rank === "q" ? 0.45 : 0.2) * (1 - smooth(t, 0, 0.4)));
    // The inner thigh carries the belly colour down, so the leg tube under
    // the belly has no hard seam (the queen most: cream inner legs).
    if (part === "leg") {
      const y0 = pos.y;
      const inner = smooth(-normal.x * Math.sign(pos.x || 1), 0.05, 0.75) * (1 - smooth(up, 0, 0.7));
      out.lerp(pal.belly, (rank === "q" ? 0.7 : 0.3) * inner);
      // The queen: the back and underside of the thigh pale too, so its
      // outline against the cream belly is soft.
      if (rank === "q") out.lerp(pal.belly, 0.5 * (1 - smooth(up, -0.45, 0.25)) * (1 - smooth(normal.z, -0.2, 0.5)));
      // Where the thigh meets the trunk (about y .3 to .4 on the queen) the
      // leg takes the belly colour around it, so the join has no hard line.
      if (rank === "q") out.lerp(pal.belly, 0.85 * smooth(y0, 0.29, 0.38) * (1 - smooth(up, 0.35, 0.85)));
    }
  } else {
    if (t < 0.4) out.copy(pal.belly).lerp(pal.flank, smooth(t, 0, 0.4));
    else out.copy(pal.flank).lerp(pal.back, smooth(t, 0.4, 1));
    // Stronger countershading: a darker dorsum, a lighter belly.
    out.multiplyScalar(1.08 - 0.26 * smooth(up, 0.15, 0.95));
  }
  const upper = smooth(up, -0.05, 0.45);
  const x = pos.x, y = pos.y, z = pos.z;

  if (part === "casque") {
    // Keratin over bone: the face's blue-grey at the base (no glued-on
    // edge), a warm dark horn above, only a shade paler along the top (a
    // brighter rim read as grey).
    const e = T.MathUtils.clamp(edge, 0, 1);
    out.copy(pal.accent).multiplyScalar(0.72).lerp(tmp.copy(pal.keratin).multiplyScalar(1.45).lerp(pal.accent, 0.2), smooth(e, 0.04, 0.4));
    out.multiplyScalar(1 + 0.12 * smooth(e, 0.85, 1));
  } else if (part === "frill") {
    // The same hide as the head top (reference): it grows from the skull.
    // The centre patch, darker band and bony rim are toned in the shader.
    out.copy(pal.back).lerp(pal.flank, 0.3);
    out.lerp(tmp.copy(pal.back).multiplyScalar(0.85).lerp(pal.accent2, 0.2), 0.35 * smooth(edge, 0.6, 1.0));
    // Worn knobs on the rim: only a shade lighter than the rim band.
    out.multiplyScalar(1 + 0.12 * smooth(edge, 0.9, 0.99));
    // Gentle mottling, as on the back.
    out.multiplyScalar(0.92 + 0.16 * fbm(x * 18 + 4, y * 18, z * 18));
  } else if (part === "foot" || part === "leg") {
    const low = part === "foot" ? 1 : smooth(-up, -0.4, 0.6) * 0.5;
    // The rook's feet stay close to its limb colour: no dark socks.
    // The queen: pale shins below the knee (about y .2), by height.
    const legTo = rank === "b" ? 0.1 + 0.2 * low : rank === "k" ? 0.5 : rank === "q" ? 0.75 * (1 - smooth(y, 0.08, 0.3)) : 0.35 + 0.3 * low;
    out.lerp(pal.shin, part === "foot" ? (rank === "r" ? 0.55 : 0.85) : legTo);
  }

  if (rank === "b" && part === "head") {
    // Blue-grey face like the casque, a shade darker; the buff body colour
    // starts at the neck, where the feathers begin.
    // (Darker than the palette: the lit dome otherwise reads near-white lavender.)
    out.copy(pal.accent).multiplyScalar(0.72).lerp(tmp.copy(pal.accent2).multiplyScalar(0.8), 0.25 * smooth(-up, 0.3, 0.9));
  } else if (rank === "b") {
    if (part === "tail") {
      // Bands only on the tail.
      const band = smooth(Math.sin(z * 160 + 2.1 * fbm(x * 9, y * 9, z * 9)), 0.2, 0.5);
      out.lerp(pal.mottle, 0.85 * band * upper);
    } else if (part !== "casque" && part !== "foot") {
      // Small rust spots on the upper half, the arms and the thighs.
      const n = valueNoise(x * 110 + 3.1, y * 110, z * 110);
      const where = part === "arm" ? Math.max(upper, 0.7) : part === "leg" ? Math.max(upper, 0.7) * smooth(y, 0.22, 0.32) : upper;
      out.lerp(pal.mottle, 0.9 * smooth(n, 0.58, 0.64) * where);
    }
  } else if (rank === "r") {
    // Pale forelimbs, at most about 30% toward the belly, paling softly from
    // the shoulder (about y .24 above the ground) toward the wrist.
    if (part === "arm") out.lerp(pal.belly, 0.3 * smooth(0.24 - y, 0, 0.18));
    if (part === "body" || part === "tail" || part === "neck") {
      const n = fbm(x * 7 + 1.3, y * 5, z * 11);
      const saddle = smooth(n, 0.46, 0.54) * smooth(up, 0.1, 0.55);
      out.lerp(pal.mottle, saddle).multiplyScalar(1 + 0.18 * (1 - saddle) * smooth(n, 0.3, 0.45));
    }
  } else if (rank === "q") {
    if (part === "head" || part === "neck") {
      // Ochre cheeks that carry on down the neck (the body blend takes it
      // into the flank wash), broken up so it never reads as a mask.
      const wash = 0.28 * smooth(Math.abs(normal.x), 0.3, 0.9) * (0.65 + 0.7 * fbm(x * 9 + 2, y * 9, z * 9));
      out.lerp(pal.accent, (part === "neck" ? 0.75 : 1) * wash);
      if (part === "head" && up < -0.5) out.lerp(pal.belly, smooth(-up, 0.5, 0.9) * (1 - smooth(normal.z, 0.2, 0.6)) * 0.6);
    } else if (part === "body") {
      // Ochre wash over the flanks.
      const flank = smooth(Math.abs(normal.x), 0.45, 0.9) * (1 - Math.abs(up));
      out.lerp(pal.accent, 0.18 * flank * (0.5 + 0.5 * fbm(x * 6, y * 6, z * 6)));
    }
    // Pale grey-white lower legs (part leg reaches the shin colour lower
    // down), dark grey feet, a head darker than the body (reference).
    if (part === "foot") out.copy(pal.keratin).multiplyScalar(1.5);
    if (part === "head") out.multiplyScalar(0.8);
    if (part === "body" || part === "neck" || part === "tail") out.multiplyScalar(1 - 0.22 * smooth(up, 0.4, 1));
  } else if (rank === "k") {
    // Dark back and neck, lighter flanks (reference).
    if (part === "neck" || part === "head") out.lerp(pal.back, 0.55 * upper);
    if (part === "body" || part === "tail") out.multiplyScalar(1 - 0.18 * smooth(up, 0.45, 1));
    if (part === "body") out.multiplyScalar(1 + 0.08 * smooth(Math.abs(normal.x), 0.6, 0.95) * (1 - smooth(up, 0.2, 0.6)));
  }

  // Large blotches, then finer mottling (the references have about twice the
  // value contrast a flat countershade gives).
  const soft = part === "casque" ? 0.3 : 1;
  out.multiplyScalar(1 + 0.4 * soft * (fbm(x * 3.5 + 9, y * 3.5, z * 3.5) - 0.5));
  const m = fbm(x * 14 + 5, y * 14, z * 14) - 0.5;
  out.multiplyScalar(1 + 0.65 * m * soft);
  // Hue drift in the mottling, toward the species' mottle colour.
  tmp.copy(pal.mottle);
  out.lerp(tmp, Math.max(0, -m) * 0.4 * soft);
  return out;
}

/**
 * Horn, beak and claw keratin: one even colour, a touch lighter only at the
 * very tip, blended into the hide over the root ring alone.
 * @param t 0 at the root .. 1 at the tip
 * @param km 0 on the root ring .. 1 keratin (the blend into `skin`)
 * @param skin the hide colour at the root (dinoShade), or null
 */
export function dinoKeratin(rank: DinoRank, side: DinoSide, t: number, km = 1, skin: T.Color | null = null, out = new T.Color()): T.Color {
  out.copy(linearPalette(rank, side).keratin).multiplyScalar(1 + 0.12 * smooth(t, 0.75, 1));
  if (skin && km < 1) out.lerp(skin, 1 - T.MathUtils.clamp(km, 0, 1));
  return out;
}

// ---------------------------------------------------------------- final pass

function ensureAttribute(geometry: T.BufferGeometry, name: string, size: number, value: number) {
  if (geometry.getAttribute(name)) return;
  const count = geometry.getAttribute("position").count;
  geometry.setAttribute(name, new T.BufferAttribute(new Float32Array(count * size).fill(value), size));
}

const AO_TINT = new T.Color(1, 0.9, 0.86);
const AO = { strength: 1, floor: 0.22 };
/** Deeper cavities: the baked occlusion is pushed through this power. */
const AO_POWER = 1.6;

const TOOTH_GUM = new T.Color(0xa89068), TOOTH_TIP = new T.Color(0xe8dcc0), TOOTH_STAIN = new T.Color(0x7a5a34);

/** Union-find over the triangles whose three corners all pass `keep`. */
function components(g: T.BufferGeometry, keep: Uint8Array): Int32Array {
  const parent = new Int32Array(keep.length).map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const index = g.index;
  const tris = index ? index.count : keep.length;
  for (let t = 0; t + 2 < tris; t += 3) {
    const a = index ? index.getX(t) : t, b = index ? index.getX(t + 1) : t + 1, c = index ? index.getX(t + 2) : t + 2;
    if (!keep[a] || !keep[b] || !keep[c]) continue;
    parent[find(b)] = find(a);
    parent[find(c)] = find(a);
  }
  const out = new Int32Array(keep.length).fill(-1);
  for (let i = 0; i < keep.length; i++) if (keep[i]) out[i] = find(i);
  return out;
}

/** Main axis of a point set (power iteration on the covariance). */
function mainAxis(points: T.Vector3[], centre: T.Vector3): T.Vector3 {
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const d = new T.Vector3();
  for (const p of points) {
    d.subVectors(p, centre);
    const v = [d.x, d.y, d.z];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m[r * 3 + c] += v[r] * v[c];
  }
  const axis = new T.Vector3(0.3, 1, 0.2).normalize();
  for (let k = 0; k < 24; k++) {
    axis.set(m[0] * axis.x + m[1] * axis.y + m[2] * axis.z, m[3] * axis.x + m[4] * axis.y + m[5] * axis.z, m[6] * axis.x + m[7] * axis.y + m[8] * axis.z);
    if (axis.lengthSq() < 1e-30) return axis.set(0, 1, 0);
    axis.normalize();
  }
  return axis;
}

/**
 * The per-vertex `dinoUV` the hide shader reads, by gloss tag, and the
 * vertex colours the shader builds on (run before the bakes):
 * - eye (gloss < .12): coordinates on the eye disc, centred on the pupil,
 *   +y up, 1 at the disc edge; the colour goes white (the shader paints the
 *   iris, so only the baked occlusion stays in the vertex colour);
 * - teeth (.35): base-to-tip 0..1 (the `aux` attribute when the geometry
 *   has one, else the tooth's long axis, its narrower end the tip) and a stain
 *   seed per tooth; the colour is the ivory ramp, yellowed at the gum;
 * - frill (.78): distance base-to-rim 0..1 (`aux` when present) and the fan
 *   angle (radians, 0 up the middle) around the frill's base centre.
 */
function writeDinoUV(g: T.BufferGeometry): void {
  const pos = g.getAttribute("position"), gl = g.getAttribute("gloss"), nrm = g.getAttribute("normal");
  if (!pos || !gl) return;
  const count = pos.count;
  const uv = new Float32Array(count * 2);
  const aux = g.getAttribute("aux");
  const color = g.getAttribute("color") as T.BufferAttribute | undefined;
  const p = new T.Vector3(), d = new T.Vector3();
  const eye = new Uint8Array(count), tooth = new Uint8Array(count), frill = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const v = gl.getX(i);
    if (v > 0.001 && v < 0.12) eye[i] = 1;
    else if (Math.abs(v - 0.35) < 0.01) tooth[i] = 1;
    else if (Math.abs(v - 0.78) < 0.004) frill[i] = 1;
  }

  // Eyes: one disc per side.
  const eyeCentres: T.Vector3[] = [];
  for (const side of [-1, 1]) {
    const ids: number[] = [];
    for (let i = 0; i < count; i++) if (eye[i] && Math.sign(pos.getX(i)) === side) ids.push(i);
    if (ids.length < 4) continue;
    const c = new T.Vector3(), axis = new T.Vector3();
    for (const i of ids) {
      c.add(p.fromBufferAttribute(pos, i));
      if (nrm) axis.add(d.fromBufferAttribute(nrm, i));
    }
    c.divideScalar(ids.length);
    axis.divideScalar(ids.length);
    if (axis.length() < 0.3) axis.set(side, 0, 0.3);
    axis.normalize();
    const up = new T.Vector3(0, 1, 0).addScaledVector(axis, -axis.y);
    if (up.lengthSq() < 1e-6) up.set(0, 0, 1);
    up.normalize();
    const right = new T.Vector3().crossVectors(up, axis);
    let radius = 1e-6;
    for (const i of ids) {
      d.fromBufferAttribute(pos, i).sub(c);
      radius = Math.max(radius, Math.hypot(d.dot(right), d.dot(up)));
    }
    for (const i of ids) {
      d.fromBufferAttribute(pos, i).sub(c);
      uv[i * 2] = d.dot(right) / radius;
      uv[i * 2 + 1] = d.dot(up) / radius;
      color?.setXYZ(i, 1, 1, 1);
    }
    eyeCentres.push(c);
  }

  // Teeth: each tooth on its own.
  const toothOf = components(g, tooth);
  const groups = new Map<number, number[]>();
  for (let i = 0; i < count; i++) if (toothOf[i] >= 0) (groups.get(toothOf[i]) ?? groups.set(toothOf[i], []).get(toothOf[i])!).push(i);
  let k = 0;
  const c = new T.Color();
  for (const ids of groups.values()) {
    const seed = hash3(k++, ids.length, 3);
    const t = new Float32Array(ids.length);
    if (aux) ids.forEach((i, j) => { t[j] = T.MathUtils.clamp(aux.getX(i), 0, 1); });
    else {
      const pts = ids.map((i) => new T.Vector3().fromBufferAttribute(pos, i));
      const centre = pts.reduce((a, q) => a.add(q), new T.Vector3()).divideScalar(pts.length);
      const axis = mainAxis(pts, centre);
      const proj = pts.map((q) => d.subVectors(q, centre).dot(axis));
      let lo = Infinity, hi = -Infinity;
      for (const v of proj) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
      // The tip is the narrower end.
      const spread = (from: number, to: number) => {
        let sum = 0, n = 0;
        pts.forEach((q, j) => {
          if (proj[j] < from || proj[j] > to) return;
          d.subVectors(q, centre);
          sum += d.addScaledVector(axis, -d.dot(axis)).length();
          n++;
        });
        return n ? sum / n : 0;
      };
      const span = Math.max(hi - lo, 1e-9);
      const tipHigh = spread(hi - 0.2 * span, hi) <= spread(lo, lo + 0.2 * span);
      proj.forEach((v, j) => { t[j] = tipHigh ? (v - lo) / span : (hi - v) / span; });
    }
    ids.forEach((i, j) => {
      uv[i * 2] = t[j];
      uv[i * 2 + 1] = seed;
      if (!color) return;
      c.copy(TOOTH_GUM).lerp(TOOTH_TIP, smooth(t[j], 0.05, 0.8));
      // Dirt and stain differ tooth to tooth, heaviest toward the gum.
      c.lerp(TOOTH_STAIN, (0.1 + 0.25 * seed) * (1 - smooth(t[j], 0.1, 0.6)));
      c.multiplyScalar(0.9 + 0.14 * hash3(k, 7, 11));
      color.setXYZ(i, c.r, c.g, c.b);
    });
  }

  // Frill: a fan around its base centre.
  const fids: number[] = [];
  for (let i = 0; i < count; i++) if (frill[i]) fids.push(i);
  if (fids.length > 8) {
    const all = new T.Vector3();
    for (const i of fids) all.add(p.fromBufferAttribute(pos, i));
    all.divideScalar(fids.length);
    const base = new T.Vector3();
    let nb = 0;
    if (aux) {
      for (const i of fids) if (aux.getX(i) < 0.2) { base.add(p.fromBufferAttribute(pos, i)); nb++; }
    } else if (eyeCentres.length) {
      // No aux: the base is the part nearest the eyes.
      const mid = eyeCentres.reduce((a, q) => a.add(q), new T.Vector3()).divideScalar(eyeCentres.length);
      const near = fids.map((i) => [i, p.fromBufferAttribute(pos, i).distanceTo(mid)] as const).sort((a, b) => a[1] - b[1]);
      for (const [i] of near.slice(0, Math.max(4, Math.floor(near.length * 0.12)))) { base.add(p.fromBufferAttribute(pos, i)); nb++; }
    }
    if (nb) {
      base.divideScalar(nb);
      base.x = 0;
      const mid = all.clone().sub(base);
      mid.x = 0;
      if (mid.lengthSq() < 1e-12) mid.set(0, 1, 0);
      mid.normalize();
      let lo = Infinity, hi = -Infinity;
      for (const i of fids) {
        const r = d.fromBufferAttribute(pos, i).sub(base).length();
        lo = Math.min(lo, r);
        hi = Math.max(hi, r);
      }
      for (const i of fids) {
        d.fromBufferAttribute(pos, i).sub(base);
        uv[i * 2] = aux ? T.MathUtils.clamp(aux.getX(i), 0, 1) : (d.length() - lo) / Math.max(hi - lo, 1e-9);
        uv[i * 2 + 1] = Math.atan2(d.x, d.dot(mid));
      }
    }
  }
  g.setAttribute("dinoUV", new T.BufferAttribute(uv, 2));
  if (color) color.needsUpdate = true;
}

/** The figure's side, as its hide material recorded it. */
function sideOf(hides: T.Mesh[]): DinoSide {
  const m = hides[0]?.material;
  return ((Array.isArray(m) ? m[0] : m)?.userData.dinoSide as DinoSide | undefined) ?? "w";
}

/**
 * Final pass once the whole figure is built (feathers and fuzz included):
 * fills absent attributes, places the scute band above the soles, marks
 * plumage out of the SSAO and shadow passes, then bakes warm-tinted
 * occlusion and light edges into the vertex colours (anatomy/occlusion, edges).
 * Fuzz shells draw the body's own buffers and are left out of the bakes, so
 * nothing is baked twice; feather cards take occlusion but not edges.
 */
export function finishDinoSkin(root: T.Object3D, _rank: DinoRank): void {
  root.updateMatrixWorld(true);
  const hides: T.Mesh[] = [], feathers: T.Mesh[] = [], solids: T.Mesh[] = [], fuzz: T.Mesh[] = [];
  root.traverse((o) => {
    const mesh = o as T.Mesh;
    if (!mesh.isMesh || !mesh.geometry?.getAttribute("position")) return;
    if (mesh.userData.dinoFuzz) {
      mesh.userData.noAO = true;
      mesh.userData.noShadow = true;
      mesh.userData.shadowEligible = false;
      mesh.castShadow = false;
      fuzz.push(mesh);
      return;
    }
    const material = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as T.Material;
    const name = material?.name ?? "";
    if (name.startsWith("dino-feather")) {
      feathers.push(mesh);
      mesh.userData.noAO = true;
      // Board LOD (pieces.ts boardMesh) shreds the thin cards.
      mesh.geometry.userData.noBoardLod = true;
    } else {
      if (name.startsWith("dino-hide")) hides.push(mesh);
      solids.push(mesh);
    }
  });

  let minY = Infinity, maxY = -Infinity;
  for (const mesh of hides) {
    const g = mesh.geometry;
    ensureAttribute(g, "gloss", 1, 0.8);
    ensureAttribute(g, "detail", 1, 1);
    ensureAttribute(g, "crease", 1, 0);
    if (!g.boundingBox) g.computeBoundingBox();
    minY = Math.min(minY, g.boundingBox!.min.y);
    maxY = Math.max(maxY, g.boundingBox!.max.y);
  }
  for (const mesh of feathers) ensureAttribute(mesh.geometry, "flutter", 2, 0);
  for (const g of new Set(hides.map((mesh) => mesh.geometry))) writeDinoUV(g);
  // Surface marks (dinoMarkings.ts): curvature, lips, mouth, keratin; then
  // each material's placements from its bones (mud, bands, scars).
  const pal = linearPalette(_rank, sideOf(hides));
  const marked = new Map<T.BufferGeometry, MarkStats>();
  for (const mesh of hides) {
    let stats = marked.get(mesh.geometry);
    if (!stats) {
      stats = writeDinoMarks(mesh.geometry, { mouth: pal.mouth, gums: pal.gums, tongue: pal.tongue, head: dinoHeadBone(mesh), side: sideOf(hides), rank: _rank, legs: dinoLegBones(mesh) });
      marked.set(mesh.geometry, stats);
    }
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of list) {
      const u = hideUniforms.get(material);
      if (u) placeDinoMarks(mesh, u, _rank, stats);
    }
  }
  if (Number.isFinite(minY)) {
    const height = Math.max(1e-3, maxY - minY);
    for (const mesh of hides) {
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of list) hideUniforms.get(material)?.uDinoFoot.value.set(minY + 0.05 * height, minY + 0.2 * height);
    }
  }

  // Stand-ins that hold the chosen meshes only, each geometry once.
  const proxies = (list: T.Mesh[]) => {
    const group = new T.Group();
    const inverse = root.matrixWorld.clone().invert();
    const seen = new Set<T.BufferGeometry>();
    for (const mesh of list) {
      if (seen.has(mesh.geometry) || !mesh.geometry.getAttribute("color")) continue;
      seen.add(mesh.geometry);
      const proxy = new T.Mesh(mesh.geometry, mesh.material);
      proxy.name = mesh.name;
      proxy.userData = mesh.userData;
      proxy.matrixAutoUpdate = false;
      proxy.matrix.multiplyMatrices(inverse, mesh.matrixWorld);
      group.add(proxy);
    }
    return group;
  };

  cachedStep(root, "dino-bakes", () => {
    const occluders = proxies([...solids, ...feathers]);
    const before = new Map<T.BufferGeometry, T.BufferAttribute | T.InterleavedBufferAttribute>();
    for (const proxy of occluders.children as T.Mesh[]) before.set(proxy.geometry, proxy.geometry.getAttribute("color"));
    // Teeth keep one ivory ramp: deep in the jaw the occlusion turned the
    // lower teeth brown-grey while the upper ones stayed ivory.
    const teeth = new Map<T.BufferGeometry, Map<number, [number, number, number]>>();
    for (const mesh of hides) {
      const gl = mesh.geometry.getAttribute("gloss"), col = mesh.geometry.getAttribute("color");
      if (teeth.has(mesh.geometry) || !gl || !col) continue;
      const kept = new Map<number, [number, number, number]>();
      for (let i = 0; i < gl.count; i++) if (Math.abs(gl.getX(i) - 0.35) < 0.004) kept.set(i, [col.getX(i), col.getY(i), col.getZ(i)]);
      // The rook's ivory toe claws and its beak too: the occlusion took them to dark brown-grey.
      const aux = mesh.geometry.getAttribute("dinoAux");
      if (_rank === "r" && aux) for (let i = 0; i < gl.count; i++) if (Math.abs(gl.getX(i) - 0.52) < 0.012 && aux.getW(i) !== 1) kept.set(i, [col.getX(i), col.getY(i), col.getZ(i)]);
      teeth.set(mesh.geometry, kept);
    }
    bakeOcclusion(occluders, AO);
    // Warm the shade: the darker a vertex went, the more it keeps red.
    for (const [geometry, original] of before) {
      const baked = geometry.getAttribute("color");
      if (baked === original) continue;
      const out = new Float32Array(original.count * 3);
      for (let i = 0; i < original.count; i++) {
        const r = original.getX(i), g = original.getY(i), b = original.getZ(i);
        const sum = r + g + b;
        const k = Math.pow(sum > 1e-5 ? Math.min(1, (baked.getX(i) + baked.getY(i) + baked.getZ(i)) / sum) : 1, AO_POWER);
        const open = T.MathUtils.clamp((k - AO.floor) / (1 - AO.floor), 0, 1);
        out[i * 3] = r * k * (AO_TINT.r + (1 - AO_TINT.r) * open);
        out[i * 3 + 1] = g * k * (AO_TINT.g + (1 - AO_TINT.g) * open);
        out[i * 3 + 2] = b * k * (AO_TINT.b + (1 - AO_TINT.b) * open);
      }
      const kept = teeth.get(geometry);
      if (kept) for (const [i, [r, g, b]] of kept) {
        const k = T.MathUtils.clamp((out[i * 3] + out[i * 3 + 1] + out[i * 3 + 2]) / Math.max(r + g + b, 1e-5), 0, 1);
        const keep = 0.85 + 0.15 * k;
        out[i * 3] = r * keep; out[i * 3 + 1] = g * keep; out[i * 3 + 2] = b * keep;
      }
      geometry.setAttribute("color", new T.BufferAttribute(out, 3));
    }
    // The frill keeps its occlusion but no edge light: its thin ribbed shield
    // and rim were lifted to near white.
    const keepFrill = new Map<T.BufferGeometry, Map<number, [number, number, number]>>();
    for (const mesh of hides) {
      const gl = mesh.geometry.getAttribute("gloss");
      if (keepFrill.has(mesh.geometry) || !gl) continue;
      const kept = new Map<number, [number, number, number]>();
      const col = mesh.geometry.getAttribute("color");
      for (let i = 0; col && i < gl.count; i++) if (Math.abs(gl.getX(i) - 0.78) < 0.004) kept.set(i, [col.getX(i), col.getY(i), col.getZ(i)]);
      keepFrill.set(mesh.geometry, kept);
    }
    bakeEdges(proxies(solids), { edge: 0.12 });
    for (const [geometry, kept] of keepFrill) {
      const col = geometry.getAttribute("color") as T.BufferAttribute;
      if (!col || !kept.size) continue;
      for (const [i, [r, g, b]] of kept) col.setXYZ(i, r, g, b);
      col.needsUpdate = true;
    }
  });
  // The bakes (or their replay) replaced the body's colours: the shells follow.
  for (const mesh of fuzz) {
    const body = bodyOf.get(mesh.geometry);
    if (body) shareBody(mesh.geometry as T.InstancedBufferGeometry, body);
  }
}

/** Free the shared generated textures (engine teardown). Rebuilt on demand. */
export function disposeDinoSkin(): void {
  for (const tex of textures.values()) tex.dispose();
  textures.clear();
  slopes.clear();
  disposeDinoMarks();
}
