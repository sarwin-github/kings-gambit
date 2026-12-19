import * as T from "three";
import {
  ATLAS_W, DENSITY, TEMPLAR_COLUMN, cavity, dataTexture, fbm, normalsFrom, smoothRange as smooth, templarAtlas, vnoise, voronoi,
  type TemplarSurface,
} from "./templarSurfaces";
import { skinSurface } from "../skinSurface";
import { cachedValue } from "../figureCache";

/**
 * Surface textures for the monsters, generated once and shared by every
 * monster figure (tagged __shared, so pieces.ts never disposes them with a
 * piece's cloned material). The Templars' approach (anatomy/templarSurfaces):
 * one atlas of albedo, roughness and a true tangent-space normal map,
 * 256px columns at DENSITY texels per world unit, periodic in v:
 *
 *      0-1 hide      thick, living skin: meandering fold creases, a loose
 *                    pebbling that comes and goes in patches, clustered warts,
 *                    pores; grime in every crease, an oily sheen on the crests
 *      2   keratin   horn, claw and spine: growth rings, fibres running to
 *                    the tip, dark pigment streaks, a chipped, fresh-broken tip
 *      3   bone      old ivory: porous patches, hairline cracks along the
 *                    grain, stains
 *      4   flesh     tentacles (left half): wet, loosely ringed with wrinkles;
 *                    fin membranes (right half): veined along their length
 *      5   enamel    teeth (faint crazing), and a flat, glossy patch for wet
 *                    mouths and eyes
 *      6 cloth       woven rope; 7 kelp: wet, fibrous blades
 *      8-9 leather   the Templars' leather, copied
 *
 * Swept parts (horn, claw, spine, rib, tentacle, fin) are laid out along
 * their own length, tip at the top of the tile, so the rings and fibres run
 * the right way and every tip lands on the chipped band. Everything else is
 * projected from the figure's final shape (gradeMonsters runs after every
 * bake and deformation). Detail resolves close up and averages out through
 * the mipmaps at board distance: no per-texel noise, finest features 2-3px.
 *
 * The albedo is a multiplier on the graded vertex colours. Each column's mean
 * is divided back out against the old skin texture's mean (MONSTER_TINT), so
 * the army's palette and value range are kept exactly: only the surface
 * changes.
 */

const C = 256;
export const MONSTER_COLUMN = {
  hide: [0, 2],
  keratin: [2, 1],
  bone: [3, 1],
  flesh: [4, 0.5],
  membrane: [4.5, 0.5],
  enamel: [5, 1],
  cloth: [6, 1],
  kelp: [7, 1],
  leather: [8, 2],
} as const;
export type MonsterSurface = keyof typeof MONSTER_COLUMN;
const COLUMNS = 10;
const W = COLUMNS * C, H = C;
const FROM_TEMPLAR: Partial<Record<MonsterSurface, TemplarSurface>> = { cloth: "cloth", leather: "leather" };
/** The enamel column's flat, glossy patch (its right fifth): wet mouths and eyes. */
const GLOSS_FROM = 0.8;
export const GLOSS_UV: [number, number] = [(MONSTER_COLUMN.enamel[0] + 0.9) / COLUMNS, 0.5];
/** |grad v| per world unit, in tiles. */
export const TILE = DENSITY / C;

/** Atlas u for an offset (0..1 across the surface's columns). */
function columnU(surface: MonsterSurface, offset: number) {
  const [start, span] = MONSTER_COLUMN[surface];
  // The enamel's gloss patch is not part of its tile.
  const max = surface === "enamel" ? GLOSS_FROM - 0.02 : 0.996;
  return (start + span * Math.min(max, Math.max(0.004, offset))) / COLUMNS;
}
/** Atlas (u, v) for a point `across` world units from its part's centre and `v` tiles up. */
export function monsterUV(surface: MonsterSurface, across: number, v: number): [number, number] {
  const span = MONSTER_COLUMN[surface][1];
  const centre = surface === "enamel" ? GLOSS_FROM / 2 : 0.5;
  return [columnU(surface, centre + (across * DENSITY) / (span * C)), v];
}

type Shared = T.DataTexture & { __shared: true };
export type MonsterAtlas = {
  map: Shared;
  surface: Shared;
  normal: Shared;
  /** Per surface (and the gloss patch), the old skin mean over this column's mean, per channel. */
  tint: Record<MonsterSurface | "gloss", [number, number, number]>;
};
let atlas: MonsterAtlas | undefined;

const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
function rngFrom(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}
const wrap = (a: number, p: number) => ((a % p) + p) % p;
/** Ridged noise: 1 on the zero crossings of a signed field, falling off fast. */
const ridge = (n: number, sharp: number) => Math.pow(1 - Math.min(1, Math.abs(2 * n - 1)), sharp);

export function monsterAtlas(): MonsterAtlas {
  if (atlas) return atlas;
  // The same bytes on every launch of a build: kept in the figure cache.
  const { albedo, surface, normal, tint } = cachedValue("monster-atlas-kelp", bakeMonsterAtlas);
  const made = { map: dataTexture(albedo, W, H), surface: dataTexture(surface, W, H), normal: dataTexture(normal, W, H) };
  for (const t of Object.values(made)) t.name = "monster-atlas";
  atlas = { ...made, tint };
  return atlas;
}

function bakeMonsterAtlas() {
  const albedo = new Uint8Array(W * H * 4), surface = new Uint8Array(W * H * 4), normal = new Uint8Array(W * H * 4);
  // The Templar cloth and leather columns, copied row by row.
  const source = templarAtlas(false);
  for (const [key, from] of Object.entries(FROM_TEMPLAR) as [MonsterSurface, TemplarSurface][]) {
    const [to, span] = MONSTER_COLUMN[key];
    const [start] = TEMPLAR_COLUMN[from];
    for (const [dst, src] of [
      [albedo, source.map.image.data],
      [surface, source.surface.image.data],
      [normal, source.normal.image.data],
    ] as [Uint8Array, Uint8Array][])
      for (let y = 0; y < H; y++)
        dst.set(src.subarray(4 * (y * ATLAS_W + start * C), 4 * (y * ATLAS_W + (start + span) * C)), 4 * (y * W + to * C));
  }

  const tone = new Float32Array(W * H * 3), rough = new Float32Array(W * H), height = new Float32Array(W * H);
  const set: Setter = (x, y, r, g, b, ro, hh) => {
    const i = y * W + x;
    tone[3 * i] = r;
    tone[3 * i + 1] = g;
    tone[3 * i + 2] = b;
    rough[i] = ro;
    height[i] = hh;
  };
  hide(set);
  keratin(set);
  bone(set);
  flesh(set);
  enamel(set);
  // Undulating longitudinal strands with shallow grooves between them.
  for (let y = 0; y < H; y++) for (let x = 0; x < C; x++) {
    const u = x / C, v = y / H;
    const warp = u + 0.032 * fbm(u, v, 5, 3, 613, 2);
    const strand = ridge(vnoise(warp * 37, v * 4, 37, 4, 619), 9);
    const fleck = fbm(u, v, 46, 32, 643, 2);
    const ridgeLine = Math.exp(-((u - 0.5) ** 2) * 1200);
    const pigment = 0.66 + 0.21 * ridgeLine - 0.17 * strand + 0.16 * fleck;
    set(MONSTER_COLUMN.kelp[0] * C + x, y, pigment, pigment * 1.05, pigment * 0.87,
      0.38 + 0.16 * fleck + 0.08 * strand, 0.0006 * ridgeLine - 0.00021 * strand + 0.0001 * fleck);
  }

  // Fields to texels, column group by column group: grime settles in the
  // hollows (darker, rougher), relief exaggerated as a miniature painter
  // would, by how deep each surface reads.
  const groups: [MonsterSurface, number, number][] = [
    ["hide", 260, 4],
    ["keratin", 160, 3.4],
    ["bone", 240, 3.4],
    ["flesh", 140, 2.2],
    ["membrane", 120, 1.6],
    ["enamel", 80, 1.6],
    ["kelp", 200, 2.1],
  ];
  for (const [key, gain, relief] of groups) {
    const [start, span] = MONSTER_COLUMN[key];
    const from = start * C, to = (start + span) * C;
    const region = (): [number, number] => [from, to];
    const cav = cavity(height, W, H, 3, region, from, to);
    for (let y = 0; y < H; y++)
      for (let x = from; x < to; x++) {
        const i = y * W + x, k = 4 * i;
        const ao = Math.max(0.5, Math.min(1.1, 1 + gain * cav[i]));
        albedo[k] = byte(tone[3 * i] * ao);
        albedo[k + 1] = byte(tone[3 * i + 1] * ao);
        albedo[k + 2] = byte(tone[3 * i + 2] * ao);
        albedo[k + 3] = 255;
        surface[k] = byte(ao);
        surface[k + 1] = byte(Math.min(1, rough[i] + Math.max(0, 1 - ao) * 0.45));
        surface[k + 2] = 0;
        surface[k + 3] = 255;
      }
    normalsFrom(height, W, H, normal, relief * DENSITY, relief * DENSITY, region, from, to);
  }

  // Each column's mean albedo against the old skin texture's, so the graded
  // vertex colours come out as they did.
  const old = skinMean();
  const tint = {} as MonsterAtlas["tint"];
  for (const key of Object.keys(MONSTER_COLUMN) as MonsterSurface[]) {
    const [start, span] = MONSTER_COLUMN[key];
    const to = key === "enamel" ? Math.floor((start + GLOSS_FROM) * C) : (start + span) * C;
    tint[key] = meanRatio(albedo, start * C, to, old);
  }
  tint.gloss = meanRatio(albedo, Math.ceil((MONSTER_COLUMN.enamel[0] + GLOSS_FROM) * C) + 2, (MONSTER_COLUMN.enamel[0] + 1) * C, old);

  return { albedo, surface, normal, tint };
}

function meanRatio(albedo: Uint8Array, from: number, to: number, old: [number, number, number]): [number, number, number] {
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = 0; y < H; y++)
    for (let x = from; x < to; x++, n++) for (let c = 0; c < 3; c++) sum[c] += albedo[4 * (y * W + x) + c];
  return [0, 1, 2].map((c) => old[c] / Math.max(1e-3, sum[c] / n / 255)) as [number, number, number];
}

let oldMean: [number, number, number] | undefined;
/** The mean of the old skin texture (skinSurface), whose value the grade was tuned against. */
function skinMean(): [number, number, number] {
  if (oldMean) return oldMean;
  const data = (skinSurface().map as T.DataTexture).image.data as Uint8Array;
  const sum = [0, 0, 0], n = data.length / 4;
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) sum[c] += data[4 * i + c];
  return (oldMean = sum.map((s) => s / n / 255) as [number, number, number]);
}

type Setter = (x: number, y: number, r: number, g: number, b: number, rough: number, height: number) => void;

/**
 * Hide (columns 0-1, 512 x 256 px = 1.28 x 0.64 world units). Thick,
 * lived-in skin rather than a reptile's tiling scales: long, meandering fold
 * creases at two scales, a loose pebbling that comes and goes in patches,
 * clustered warts, pores in the smooth stretches, freckling. The crests
 * carry an oily sheen; dirt fills every crease (the bake's cavity term).
 */
function hide(set: Setter) {
  const w = 2 * C;
  const rng = rngFrom(7121);
  // Warts: clustered round a few seeds, 2-5px across.
  const wartBuf = new Float32Array(w * C);
  const seeds = Array.from({ length: 22 }, () => [rng() * w, rng() * C, 10 + rng() * 26]);
  for (const [sx, sy, spread] of seeds) {
    const many = 6 + Math.floor(rng() * 14);
    for (let k = 0; k < many; k++) {
      const a = rng() * 2 * Math.PI, d = spread * Math.sqrt(rng());
      const cx = sx + Math.cos(a) * d, cy = sy + Math.sin(a) * d, r = 1.6 + rng() * rng() * 3.4, tall = 0.6 + 0.4 * rng();
      for (let y = Math.floor(cy - r - 1); y <= Math.ceil(cy + r + 1); y++)
        for (let x = Math.floor(cx - r - 1); x <= Math.ceil(cx + r + 1); x++) {
          const q = Math.hypot(x - cx, y - cy) / r;
          if (q >= 1) continue;
          const at = wrap(y, C) * w + wrap(x, w);
          wartBuf[at] = Math.max(wartBuf[at], tall * Math.sqrt(1 - q * q));
        }
    }
  }
  for (let y = 0; y < C; y++)
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / C;
      // Warped coordinates, so no crease runs straight.
      const wu = u + 0.02 * (fbm(u, v, 6, 3, 701, 3) - 0.5), wv = v + 0.04 * (fbm(u, v, 6, 3, 703, 3) - 0.5);
      // Folds: long ridged creases (~2-3px), deeper in some regions.
      const fold = ridge(fbm(wu, wv, 10, 5, 705, 3), 30) * (0.45 + 0.9 * fbm(u, v, 4, 2, 707, 2));
      const fine = ridge(fbm(wu, wv, 24, 12, 709, 2), 20) * smooth(fbm(u, v, 6, 3, 711, 2), 0.3, 0.55);
      // Pebbling in patches: soft domes ~9px across between shallow grooves.
      const patch = smooth(fbm(u, v, 5, 3, 713, 3), 0.5, 0.68);
      const cell = voronoi(wu * 84, wv * 42, 84, 42, 715, 1);
      const pebble = smooth(cell.f2 - cell.f1, 0, 0.4) * patch;
      const wart = wartBuf[y * w + x];
      // Pores: small soft pits in the smooth skin.
      const pore = smooth(vnoise(u * 170, v * 85, 170, 85, 717), 0.72, 0.9) * (1 - patch);
      // Pigment: broad blotches, freckles, the pebbles' own tones.
      const blot = fbm(u, v, 8, 4, 719, 4);
      const freckle = smooth(vnoise(u * 90, v * 45, 90, 45, 721), 0.74, 0.88) * smooth(fbm(u, v, 4, 2, 723, 2), 0.4, 0.7);
      // Veins under the thinner skin: soft, purplish, only in places.
      const vein = ridge(fbm(wu + 0.02, wv, 8, 4, 725, 3), 30) * smooth(fbm(u, v, 3, 2, 727, 2), 0.45, 0.65);
      // fBm sits close to its mean: stretch each field to its full range.
      const broad = smooth(blot, 0.32, 0.68);
      const mottle = smooth(fbm(u, v, 20, 10, 729, 3), 0.3, 0.7);
      // Redder where the blood shows through, greyer in the dark blotches.
      const flush = smooth(fbm(u, v, 6, 3, 731, 3), 0.45, 0.7);
      const t = 0.68 + 0.31 * (broad - 0.5) + 0.13 * (mottle - 0.5) - 0.16 * freckle + 0.08 * (cell.id - 0.5) * patch
        + 0.035 * wart - 0.095 * fold - 0.045 * fine;
      set(
        x, y,
        t * (1 + 0.07 * flush - 0.06 * vein),
        t * (1 - 0.03 * flush - 0.13 * vein),
        t * (1 - 0.07 * flush + 0.03 * (1 - broad) - 0.02 * vein),
        // An oily sheen on the crests (warts, pebbles), duller in the folds.
        0.74 - 0.12 * wart - 0.06 * pebble + 0.1 * fold + 0.05 * pore,
        0.00022 * pebble + 0.00051 * wart - 0.00055 * fold - 0.00028 * fine - 0.00025 * pore + 0.00025 * blot,
      );
    }
}

/**
 * Keratin (column 2: horn, claw, spine), u round the part (mirrored), v along
 * it, the tip at the top of the tile. Growth rings, irregularly spaced and
 * strongest at the root; fibres running to the tip; dark pigment streaks;
 * and in the last ~30px (the tip) broken chips, paler and matte.
 */
function keratin(set: Setter) {
  const x0 = MONSTER_COLUMN.keratin[0] * C;
  for (let y = 0; y < C; y++)
    for (let x = 0; x < C; x++) {
      const u = x / C, v = y / C;
      const phase = v * 30 + 1.4 * fbm(u, v, 3, 4, 801, 3);
      // Growth lines: thin grooves between the rings.
      const line = 1 - smooth(Math.abs(Math.sin(Math.PI * phase)), 0, 0.3);
      const fibre = smooth(vnoise(u * 52, v * 4, 52, 4, 803) * 0.65 + vnoise(u * 104, v * 8, 104, 8, 805) * 0.35, 0.3, 0.7);
      const streak = smooth(vnoise(u * 24, v * 2, 24, 2, 807), 0.55, 0.85);
      const tip = smooth(y, 222, 250);
      const chip = tip * smooth(vnoise(u * 14, v * 24, 14, 24, 809), 0.56, 0.68);
      const t = (0.72 + 0.3 * (fibre - 0.5) - 0.12 * line - 0.32 * streak) * (1 + 0.3 * chip);
      set(
        x0 + x, y,
        t, t * 0.99, t * 0.97,
        // Worn smooth and polished, rougher in the growth lines and on the
        // fresh breaks.
        0.44 + 0.16 * line + 0.08 * fibre + 0.3 * chip,
        -0.0004 * line * (1 - 0.5 * smooth(y, 120, 240)) + 0.00028 * fibre - 0.0009 * chip,
      );
    }
}

/**
 * Bone and old ivory (column 3): porous, spongy patches, hairline cracks
 * along the grain (v), faint growth striations, broad stains.
 */
function bone(set: Setter) {
  const x0 = MONSTER_COLUMN.bone[0] * C;
  for (let y = 0; y < C; y++)
    for (let x = 0; x < C; x++) {
      const u = x / C, v = y / C;
      const spongy = smooth(fbm(u, v, 5, 5, 901, 3), 0.48, 0.66);
      const cell = voronoi(u * 64, v * 64, 64, 64, 903, 0.9);
      const pit = (1 - smooth(cell.f1, 0.12, 0.36)) * spongy * smooth(cell.id, 0.45, 0.7);
      const crack = ridge(vnoise(u * 18 + 0.3 * fbm(u, v, 4, 4, 905, 2), v * 2, 18, 2, 907), 10) * smooth(fbm(u, v, 3, 6, 909, 2), 0.45, 0.7);
      const striae = vnoise(u * 80, v * 6, 80, 6, 911);
      const stain = fbm(u, v, 4, 4, 913, 4);
      // Fine pores all over, grime ground into the old stains.
      const pore = smooth(vnoise(u * 110, v * 110, 110, 110, 915), 0.7, 0.9);
      const grime = smooth(fbm(u, v, 6, 6, 917, 3), 0.56, 0.74);
      const aged = smooth(stain, 0.32, 0.68);
      const t = 0.7 + 0.36 * (aged - 0.5) + 0.1 * (striae - 0.5) - 0.16 * pit - 0.26 * crack - 0.08 * pore - 0.22 * grime;
      set(
        x0 + x, y,
        t * (1 + 0.04 * aged + 0.04 * grime), t, t * (1 - 0.08 * aged - 0.06 * grime),
        0.68 + 0.14 * spongy + 0.1 * pit + 0.05 * striae + 0.08 * grime,
        -0.0007 * pit - 0.0005 * crack - 0.00025 * pore + 0.00025 * striae + 0.0004 * stain,
      );
    }
}

/**
 * Flesh (column 4), u round the part, v along it. Its left half for
 * tentacles: wet, loosely ringed with soft, uneven wrinkles. Its right half
 * for fin membranes: thin, veined along their length, the blood showing
 * between the veins.
 */
function flesh(set: Setter) {
  const x0 = MONSTER_COLUMN.flesh[0] * C, half = C / 2;
  for (let y = 0; y < C; y++)
    for (let x = 0; x < half; x++) {
      const u = x / half, v = y / C;
      const phase = v * 30 + 2.4 * fbm(u, v, 2, 4, 1001, 3);
      const ring = Math.pow(Math.abs(Math.sin(Math.PI * phase)), 2) * smooth(fbm(u, v, 2, 8, 1003, 2), 0.3, 0.7);
      const bump = vnoise(u * 40, v * 80, 40, 80, 1009);
      const blot = smooth(fbm(u, v, 3, 6, 1011, 3), 0.32, 0.68);
      const t = 0.72 + 0.26 * (blot - 0.5) - 0.08 * (1 - ring);
      set(
        x0 + x, y,
        t, t * 0.98, t * 0.98,
        0.42 + 0.12 * (1 - ring) + 0.08 * bump,
        0.00022 * ring + 0.00008 * bump,
      );
    }
  for (let y = 0; y < C; y++)
    for (let x = 0; x < half; x++) {
      const u = x / half, v = y / C;
      const vein = ridge(vnoise(u * 10 + 0.5 * fbm(u, v, 2, 4, 1021, 3), v * 2, 10, 2, 1023), 10);
      const fine = ridge(vnoise(u * 24 + 0.4 * fbm(u, v, 3, 6, 1025, 2), v * 4, 24, 4, 1027), 14);
      const blot = smooth(fbm(u, v, 3, 6, 1029, 3), 0.32, 0.68);
      const t = 0.74 + 0.2 * (blot - 0.5) - 0.12 * vein - 0.05 * fine;
      set(
        x0 + half + x, y,
        t * (1 + 0.04 * vein), t * (1 - 0.12 * vein - 0.04 * fine), t * (1 - 0.08 * vein),
        0.46 + 0.06 * blot,
        0.0002 * vein + 0.00008 * fine,
      );
    }
}

/**
 * Enamel (column 5): teeth, faint vertical crazing and mottling, a soft
 * sheen; its right fifth flat and glossy, for mouths and eyes.
 */
function enamel(set: Setter) {
  const x0 = MONSTER_COLUMN.enamel[0] * C;
  for (let y = 0; y < C; y++)
    for (let x = 0; x < C; x++) {
      const u = x / C, v = y / C;
      if (u >= GLOSS_FROM) {
        set(x0 + x, y, 0.8, 0.8, 0.8, 0.12, 0);
        continue;
      }
      const craze = ridge(vnoise(u * 40, v * 3, 40, 3, 1101), 8);
      const mottle = fbm(u, v, 8, 8, 1103, 3);
      const t = 0.8 + 0.08 * (mottle - 0.5) - 0.1 * craze;
      set(x0 + x, y, t, t, t * 0.98, 0.34 + 0.08 * mottle + 0.15 * craze, -0.00015 * craze + 0.0001 * mottle);
    }
}
