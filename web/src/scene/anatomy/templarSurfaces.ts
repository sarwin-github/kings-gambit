import * as T from "three";
import { cachedValue } from "../figureCache";

/**
 * The Templars' surface textures: albedo, roughness/metalness and a true
 * tangent-space normal map, generated once at load and shared by every
 * Templar figure (tagged __shared so pieces.ts never disposes them).
 *
 * 1. templarAtlas(): the livery atlas, 2560 x 256, ten 256px columns:
 *
 *      0-1 forged steel   planishing dimples, dents, scratches, rust blooms
 *      2-3 wool / linen   warp and weft slubs, stains
 *      4   riveted mail   interlocking 4-in-1 rings with rivets
 *      5-6 leather        pebbled grain, creases, scuffs
 *      7   wood           raised grain, knots
 *      8   painted face   gesso over linen: craquelure, chips, scuffs, dirt
 *      9   sooty face     the same shield painted black (the dark side's):
 *                         its vertex colours are lifted to a light neutral
 *                         and the paint's darkness lives here, so chips,
 *                         dust and mud can show lighter than the paint
 *
 *    gradeTemplars re-projects each part into its column at DENSITY texels
 *    per world unit on both axes (centred on the part, so it stays inside
 *    its column), from the figure's final, deformed shape. An isotropic
 *    mapping matters for normal maps: three.js builds the tangent frame from
 *    the UV gradients, so a 3:1 stretched mapping (finishPlate's) flattens
 *    relief across the stretch and leaves it only along it.
 *
 * 2. plateSurfaces(): graded albedo, roughness/metalness and a normal map for
 *    the scanned leg and hip harness (portraits "plate.webp"), derived from
 *    its painted texture when the image arrives.
 *
 * 3. woolNormal(): a small tiling homespun normal map for the scanned cape.
 *
 * Detail is sized so it resolves close up and averages out (through the
 * mipmaps) rather than shimmering at board distance: no per-texel noise, and
 * the finest features are 2-3px wide.
 */

const COLUMNS = 10;
const C = 256;
export const ATLAS_W = COLUMNS * C;
export const ATLAS_H = C;
/** Texels per world unit, across and up, for every projected surface. */
export const DENSITY = 400;
/** First column and width (in columns) of each surface. */
export const TEMPLAR_COLUMN = {
  steel: [0, 2],
  cloth: [2, 2],
  mail: [4, 1],
  leather: [5, 2],
  wood: [7, 1],
  paint: [8, 1],
  soot: [9, 1],
} as const;
export type TemplarSurface = keyof typeof TEMPLAR_COLUMN;

/** Atlas u for an offset (0..1 across the surface's columns). */
export function templarU(surface: TemplarSurface, offset: number) {
  const [start, span] = TEMPLAR_COLUMN[surface];
  return (start + span * Math.min(0.998, Math.max(0.002, offset))) / COLUMNS;
}
/**
 * Atlas (u, v) for a point `across` world units from its part's centre line
 * and `up` world units high, at DENSITY on both axes.
 */
export function templarUV(surface: TemplarSurface, across: number, up: number): [number, number] {
  const span = TEMPLAR_COLUMN[surface][1];
  return [templarU(surface, 0.5 + (across * DENSITY) / (span * C)), (up * DENSITY) / C];
}

/**
 * UV sentinels (constant u on a part's mailUV) that tag shield parts in
 * templar.ts / templarArms.ts: painted face and cross, and bare boards.
 * They sit in the old cloth and leather layers, so an untagged reading of
 * the atlas still finds the right kind of surface.
 */
export const PAINT_SENTINEL = 0.2871;
export const BOARD_SENTINEL = 0.8871;

// ---------------------------------------------------------------------------
// Noise. Everything is periodic over the 256px tile height, so the atlas
// repeats seamlessly up the figure (wrapT repeat).

function hash(i: number, j: number, s: number) {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(s + 1, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const wrap = (a: number, p: number) => ((a % p) + p) % p;
const sstep = (t: number) => t * t * (3 - 2 * t);
const smooth = (x: number, a: number, b: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** Periodic value noise in [0,1]; x, y in cells, period px x py cells. */
function vnoise(x: number, y: number, px: number, py: number, s: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = sstep(x - ix), fy = sstep(y - iy);
  const x0 = wrap(ix, px), x1 = wrap(ix + 1, px), y0 = wrap(iy, py), y1 = wrap(iy + 1, py);
  const a = hash(x0, y0, s), b = hash(x1, y0, s), c = hash(x0, y1, s), d = hash(x1, y1, s);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
/** Periodic fBm over a region: u, v in [0,1), fx, fy base cells (integers). */
function fbm(u: number, v: number, fx: number, fy: number, s: number, octaves = 4) {
  let sum = 0, amp = 0.5, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(u * fx, v * fy, fx, fy, s + 17 * o);
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
  }
  return sum / norm;
}
/** Periodic jittered-grid Voronoi; x, y in cells. */
function voronoi(x: number, y: number, px: number, py: number, s: number, jitter = 0.85) {
  const ix = Math.floor(x), iy = Math.floor(y);
  let f1 = 9, f2 = 9, id = 0;
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) {
      const cx = wrap(ix + i, px), cy = wrap(iy + j, py);
      const ox = ix + i + 0.5 + jitter * (hash(cx, cy, s) - 0.5);
      const oy = iy + j + 0.5 + jitter * (hash(cx, cy, s + 9) - 0.5);
      const d = Math.hypot(x - ox, y - oy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = hash(cx, cy, s + 31);
      } else if (d < f2) f2 = d;
    }
  return { f1, f2, id };
}
function rngFrom(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}
/** Distance from p to segment ab. */
function segment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

// ---------------------------------------------------------------------------
// Shared texture plumbing.

type Shared = T.DataTexture & { __shared: true };
function dataTexture(bytes: Uint8Array, w: number, h: number): Shared {
  const t = new T.DataTexture(bytes, w, h);
  t.generateMipmaps = true;
  t.minFilter = T.LinearMipmapLinearFilter;
  t.magFilter = T.LinearFilter;
  t.wrapT = T.RepeatWrapping;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return Object.assign(t, { __shared: true as const });
}
const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));

/**
 * Tangent-space normals from a height field in world units. `kx`, `ky` turn
 * a height step per texel into the map's x and y: three.js builds the
 * tangent frame from the UV gradients (normalised by the larger), so for a
 * map read with |grad v| = K per world unit, n.xy = -K * dh/d(u, v).
 */
function normalsFrom(
  height: Float32Array, w: number, h: number, out: Uint8Array,
  kx: number, ky: number, region: (x: number) => [number, number],
  from = 0, to = w,
) {
  for (let y = 0; y < h; y++) {
    const up = ((y + 1) % h) * w, down = ((y - 1 + h) % h) * w;
    for (let x = from; x < to; x++) {
      const [a, b] = region(x);
      const xl = Math.max(a, x - 1), xr = Math.min(b - 1, x + 1);
      const dx = (height[y * w + xr] - height[y * w + xl]) / Math.max(1, xr - xl);
      const dy = (height[up + x] - height[down + x]) / 2;
      let nx = -kx * dx, ny = -ky * dy, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l;
      ny /= l;
      nz /= l;
      const k = 4 * (y * w + x);
      out[k] = byte(0.5 + 0.5 * nx);
      out[k + 1] = byte(0.5 + 0.5 * ny);
      out[k + 2] = byte(0.5 + 0.5 * nz);
      out[k + 3] = 255;
    }
  }
}

/** Height minus its local mean (box blur, wrapping in y, clamped per region). */
function cavity(height: Float32Array, w: number, h: number, r: number, region: (x: number) => [number, number], from = 0, to = w) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = from; x < to; x++) {
      const [a, b] = region(x);
      let s = 0, n = 0;
      for (let i = Math.max(a, x - r); i <= Math.min(b - 1, x + r); i++, n++) s += height[y * w + i];
      tmp[y * w + x] = s / n;
    }
  for (let y = 0; y < h; y++)
    for (let x = from; x < to; x++) {
      let s = 0;
      for (let j = -r; j <= r; j++) s += tmp[wrap(y + j, h) * w + x];
      out[y * w + x] = height[y * w + x] - s / (2 * r + 1);
    }
  return out;
}

// ---------------------------------------------------------------------------
// 1. The livery atlas.

export type TemplarAtlas = { map: Shared; surface: Shared; normal: Shared };
const atlases: Partial<Record<"plain" | "coif", TemplarAtlas>> = {};

/** The atlas's |grad v| per world unit. */
const K = DENSITY / C;

type Fields = {
  tone: Float32Array; rough: Float32Array; metal: Float32Array; height: Float32Array;
  set: Setter;
};
let fields: Fields | undefined;
let baked: { albedo: Uint8Array; surface: Uint8Array; normal: Uint8Array } | undefined;

const region = (x: number): [number, number] => {
  const col = Math.floor(x / C);
  for (const [start, span] of Object.values(TEMPLAR_COLUMN))
    if (col >= start && col < start + span) return [start * C, (start + span) * C];
  return [col * C, col * C + C];
};

/** Surface fields to texels over columns [from, to): tone, grime, normals. */
function bake(f: Fields, out: NonNullable<typeof baked>, from: number, to: number) {
  const W = ATLAS_W, H = ATLAS_H;
  const { tone, rough, metal, height } = f;
  const { albedo, surface, normal } = out;
  // Cavities darken (grime settles), crests lighten a touch: per surface.
  const cav = cavity(height, W, H, 3, region, from, to);
  for (let y = 0; y < H; y++)
    for (let x = from; x < to; x++) {
      const i = y * W + x, col = Math.floor(x / C);
      // World-unit height to a tonal shift, by how deep each surface's relief is.
      const gain = col < 2 ? 70 : col < 4 ? 120 : col === 4 ? 90 : col < 7 ? 150 : col === 7 ? 110 : 90;
      const ao = Math.max(0.55, Math.min(1.08, 1 + gain * cav[i]));
      const k = 4 * i;
      albedo[k] = byte(tone[3 * i] * ao);
      albedo[k + 1] = byte(tone[3 * i + 1] * ao);
      albedo[k + 2] = byte(tone[3 * i + 2] * ao);
      albedo[k + 3] = 255;
      // Grime in the hollows is rougher too.
      surface[k] = byte(ao);
      surface[k + 1] = byte(Math.min(1, rough[i] + Math.max(0, 1 - ao) * 0.5));
      surface[k + 2] = byte(metal[i]);
      surface[k + 3] = 255;
    }
  normalsFrom(height, W, H, normal, K * W, K * H, region, from, to);
}

export function templarAtlas(coif: boolean): TemplarAtlas {
  const key = coif ? "coif" : "plain";
  const existing = atlases[key];
  if (existing) return existing;
  const W = ATLAS_W, H = ATLAS_H;
  // The same bytes on every launch of a build: kept in the figure cache.
  // (The mail column is rewritten in full, so either variant comes out the
  // same whichever was made first.)
  const out = cachedValue("templar-atlas-" + key, () => {
  if (!fields) {
    const tone = new Float32Array(W * H * 3), rough = new Float32Array(W * H), metal = new Float32Array(W * H);
    const height = new Float32Array(W * H);
    const set: Setter = (x, y, r, g, b, ro, me, hh) => {
      const i = y * W + x;
      tone[3 * i] = r;
      tone[3 * i + 1] = g;
      tone[3 * i + 2] = b;
      rough[i] = ro;
      metal[i] = me;
      height[i] = hh;
    };
    fields = { tone, rough, metal, height, set };
    steel(set);
    cloth(set);
    leather(set);
    wood(set);
    paint(set);
  }
  if (!baked) {
    // Everything but the mail is the same in both variants: bake it once.
    baked = { albedo: new Uint8Array(W * H * 4), surface: new Uint8Array(W * H * 4), normal: new Uint8Array(W * H * 4) };
    const [m0, span] = TEMPLAR_COLUMN.mail;
    bake(fields, baked, 0, m0 * C);
    bake(fields, baked, (m0 + span) * C, W);
  }
  const out = { albedo: baked.albedo.slice(), surface: baked.surface.slice(), normal: baked.normal.slice() };
  mail(fields.set, coif);
  bake(fields, out, TEMPLAR_COLUMN.mail[0] * C, (TEMPLAR_COLUMN.mail[0] + TEMPLAR_COLUMN.mail[1]) * C);
  return out;
  });

  const atlas = {
    map: dataTexture(out.albedo, W, H),
    surface: dataTexture(out.surface, W, H),
    normal: dataTexture(out.normal, W, H),
  };
  atlases[key] = atlas;
  return atlas;
}

type Setter = (x: number, y: number, r: number, g: number, b: number, rough: number, metal: number, height: number) => void;

/**
 * Forged plate (columns 0-1, 512 x 256px = 1.28 x 0.64 world units):
 * overlapping planishing-hammer dimples, a few deep dents, fine scratches
 * in every direction, broad forge-scale mottling and restrained rust blooms.
 * A true metal throughout except where rust has eaten in.
 */
function steel(set: Setter) {
  const w = 2 * C, ppx = DENSITY, ppy = DENSITY;
  const rng = rngFrom(4411);
  // Dents: [x, y, radius, depth] in px / world.
  const dents = Array.from({ length: 16 }, () => [rng() * w, rng() * C, 0.016 + rng() * 0.03, 0.0005 + rng() * 0.0013]);
  // Scratches: segments in px (world-uniform directions), drawn along their
  // length into a buffer (wrapping in y).
  const scratchBuf = new Float32Array(w * C);
  for (let k = 0; k < 90; k++) {
    const ax = rng() * w, ay = rng() * C, a = rng() * Math.PI, len = 0.012 + rng() ** 2 * 0.07;
    const bx = ax + Math.cos(a) * len * ppx, by = ay + Math.sin(a) * len * ppy, depth = 0.4 + 0.6 * rng();
    const steps = Math.ceil(Math.hypot(bx - ax, by - ay) * 2) + 1;
    for (let t = 0; t <= steps; t++) {
      const px = ax + ((bx - ax) * t) / steps, py = ay + ((by - ay) * t) / steps;
      for (let j = -2; j <= 2; j++)
        for (let i = -2; i <= 2; i++) {
          const ix = Math.round(px) + i, iy = Math.round(py) + j;
          if (ix < 0 || ix >= w) continue;
          const d = segment(ix, iy, ax, ay, bx, by);
          if (d < 1.2) {
            const at = wrap(iy, C) * w + ix;
            scratchBuf[at] = Math.max(scratchBuf[at], depth * (1 - d / 1.2));
          }
        }
    }
  }
  // Dents drawn over their own bounds (wrapping in y).
  const dentBuf = new Float32Array(w * C);
  for (const [dx, dy, r, depth] of dents) {
    const reach = 2 * r * ppx;
    for (let y = Math.floor(dy - reach); y <= Math.ceil(dy + reach); y++)
      for (let x = Math.max(0, Math.floor(dx - reach)); x <= Math.min(w - 1, Math.ceil(dx + reach)); x++) {
        const ex = (x - dx) / ppx, ey = (y - dy) / ppy;
        const d2 = (ex * ex + ey * ey) / (r * r);
        if (d2 < 4) dentBuf[wrap(y, C) * w + x] += depth * Math.exp(-2.2 * d2);
      }
  }
  // Planishing blows: ~0.014 world cells (5.6px); integer counts for tiling.
  const gx = 91, gy = 46;
  for (let y = 0; y < C; y++)
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / C;
      const cell = voronoi(u * gx, v * gy, gx, gy, 3);
      // Each blow leaves a shallow bowl; ridges where blows meet.
      let hh = 0.00034 * (0.55 + 0.9 * cell.id) * Math.min(1, cell.f1 * cell.f1 * 2.2);
      hh -= dentBuf[y * w + x];
      const scratch = scratchBuf[y * w + x];
      hh -= 0.00025 * scratch;
      // Forge scale and uneven heat: broad mottle, then the polish of use.
      const mottle = fbm(u, v, 8, 4, 11, 4);
      const scale = fbm(u, v, 20, 10, 23, 3);
      const rustField = fbm(u, v, 14, 7, 41, 4);
      const pits = vnoise(u * 160, v * 80, 160, 80, 57);
      const rust = smooth(rustField, 0.64, 0.74) * (0.55 + 0.45 * pits);
      const base = 0.64 + 0.2 * mottle - 0.07 * smooth(scale, 0.55, 0.8) + 0.12 * scratch;
      const t = base * (1 - 0.25 * rust);
      const warm = 0.02 * (mottle - 0.5);
      set(
        x, y,
        t * (1 + warm + 0.12 * rust),
        t * (1 - 0.05 * rust),
        t * (1 - warm - 0.22 * rust),
        // Hammered steel, dulled by weather: 0.36-0.6, rougher in the scale
        // and the rust, burnished on the blows' crests and the scratches.
        Math.min(0.92, 0.42 + 0.2 * mottle + 0.1 * smooth(scale, 0.5, 0.8) - 0.05 * Math.min(1, cell.f1 * 1.6) - 0.14 * scratch + 0.35 * rust),
        1 - 0.7 * rust,
        hh - 0.0006 * rust * pits,
      );
    }
}

/**
 * Wool and linen (columns 2-3): no regular weave (a lattice turns to moire
 * at board distance), but warp threads of uneven thickness running down
 * the cloth, slubbed weft across it, and old faded stains.
 */
function cloth(set: Setter) {
  const x0 = 2 * C, w = 2 * C;
  for (let y = 0; y < C; y++)
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / C;
      // Warp: ~3px threads across, long in v; weft: ~3px rows, long in u.
      const warp = vnoise(u * 170, v * 9, 170, 9, 5) * 0.7 + vnoise(u * 340, v * 18, 340, 18, 6) * 0.3;
      const weft = vnoise(u * 20, v * 86, 20, 86, 7) * 0.7 + vnoise(u * 40, v * 172, 40, 172, 8) * 0.3;
      const slub = smooth(vnoise(u * 34, v * 43, 34, 43, 9), 0.7, 0.95);
      const fade = fbm(u, v, 6, 3, 13, 4);
      const stain = smooth(fbm(u, v, 10, 5, 15, 4), 0.62, 0.72) * 0.6;
      const t = 0.79 + 0.06 * (warp - 0.5) + 0.05 * (weft - 0.5) + 0.04 * slub + 0.08 * (fade - 0.5);
      set(
        x0 + x, y,
        t * (1 - 0.06 * stain),
        t * (1 - 0.1 * stain),
        t * (1 - 0.17 * stain),
        0.88 + 0.06 * warp,
        0,
        0.00022 * (warp + weft) + 0.00025 * slub,
      );
    }
}

/**
 * Riveted 4-in-1 mail (column 4). Rows of tilted rings, every row offset
 * half a ring and leaning the other way, each ring passing through four
 * neighbours: where two rings cross, the tilt decides which is on top, so
 * they interlock rather than lie on one another like scales. Each ring has
 * a flattened rivet where its ends overlap. 8px pitch = 0.02 world units.
 */
function mail(set: Setter, coif: boolean) {
  const x0 = 4 * C, pitch = 8, rowH = 4;
  // Each ring is seen tilted: an ellipse whose long axis slants one way in
  // even rows and the other way in odd rows (the "////" "\\\\" of 4-in-1).
  const major = coif ? 4.5 : 4.7, minor = coif ? 3.4 : 3.6, wire = 0.95, slant = 0.45;
  for (let y = 0; y < C; y++)
    for (let x = 0; x < C; x++) {
      const row0 = Math.floor(y / rowH);
      let best = -1, bestH = -0.004, bestTone = 0.05, rivet = 0;
      for (let dr = -2; dr <= 2; dr++) {
        const r = row0 + dr, odd = wrap(r, 2);
        const shift = odd * (pitch / 2);
        const cy = r * rowH + rowH / 2;
        const col = Math.floor((x - shift) / pitch);
        const th = odd ? slant : -slant, cs = Math.cos(th), sn = Math.sin(th);
        for (let dc = -1; dc <= 1; dc++) {
          const cx = (col + dc) * pitch + shift + pitch / 2;
          const dx = x - cx, dy = y - cy;
          const lx = dx * cs + dy * sn, ly = -dx * sn + dy * cs;
          const rho = Math.hypot(lx / major, ly / minor);
          const across = ((rho - 1) * (major + minor)) / 2 / wire;
          if (Math.abs(across) >= 1) continue;
          const profile = Math.sqrt(1 - across * across);
          // The ring's tilt out of the cloth: one end of its long axis lifted.
          const lean = lx / major;
          const hh = 0.0013 * lean + 0.0017 * profile + 0.0003 * dr;
          const id = hash(wrap(r, C / rowH), wrap(col + dc, C / pitch), 77);
          // The rivet, where the ring's ends overlap: near its raised end.
          const ang = Math.atan2(ly / minor, lx / major);
          const rv = Math.max(0, 1 - Math.abs(ang - 0.5) / 0.38) * profile;
          if (hh > bestH) {
            best = id;
            bestH = hh + 0.0007 * rv;
            rivet = rv;
            // Per-ring tarnish; the low end of a tilted ring is in shade.
            bestTone = (0.6 + 0.24 * id) * (0.7 + 0.3 * profile) * (0.8 + 0.2 * (0.5 + 0.5 * lean));
          }
        }
      }
      const hit = best >= 0;
      // Restrained rust on the rivets and in some of the rings.
      const rust = hit ? Math.min(1, 0.6 * rivet * (0.4 + best) + 0.25 * smooth(best, 0.86, 1)) : 0;
      // How high on its wire this texel sits: the polished crest of a ring
      // catches a crisp glint, its flanks dull toward the gaps.
      const crest = hit ? smooth(bestH, 0.0008, 0.0026) : 0;
      const t = hit ? bestTone * (1 - 0.25 * rust) * (0.86 + 0.2 * crest) : 0;
      // The gaps between rings hold oily grime and rust scale, not black.
      const dirt = 0.5 + 0.5 * vnoise(x / 8, y / 8, C / 8, C / 8, 79);
      set(
        x0 + x, y,
        hit ? t * (1 + 0.16 * rust) : 0.05 + 0.025 * dirt,
        hit ? t * (1 - 0.04 * rust) : 0.038 + 0.015 * dirt,
        hit ? t * (1 - 0.2 * rust) : 0.028 + 0.008 * dirt,
        hit ? 0.5 - 0.2 * crest + 0.1 * best + 0.3 * rust : 0.95,
        hit ? 1 - 0.6 * rust : 0,
        hit ? bestH : -0.004,
      );
    }
}

/**
 * Leather (columns 5-6): pebbled grain, crease lines where straps flex, and
 * scuffed, abraded patches that are paler and drier.
 */
function leather(set: Setter) {
  const x0 = 5 * C, w = 2 * C;
  for (let y = 0; y < C; y++)
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / C;
      const cell = voronoi(u * 100, v * 50, 100, 50, 91, 0.9);
      const pebble = smooth(cell.f2 - cell.f1, 0, 0.35);
      const warpN = vnoise(u * 12, v * 6, 12, 6, 93);
      const crease = Math.pow(Math.abs(Math.sin(Math.PI * (v * 22 + 1.6 * warpN))), 16) * smooth(vnoise(u * 18, v * 6, 18, 6, 95), 0.45, 0.8);
      const scuff = smooth(fbm(u, v, 8, 6, 97, 4), 0.55, 0.72);
      const tint = fbm(u, v, 6, 4, 99, 3);
      const t = 0.66 + 0.12 * (tint - 0.5) + 0.07 * pebble - 0.14 * crease;
      set(
        x0 + x, y,
        t * (1 + 0.1 * scuff),
        t * (1 + 0.12 * scuff),
        t * (1 + 0.18 * scuff),
        0.62 + 0.1 * pebble + 0.15 * scuff + 0.08 * crease,
        0,
        0.0005 * pebble - 0.0009 * crease - 0.0002 * scuff,
      );
    }
}

/** Weathered, oiled ash and oak (column 7): raised grain along v, knots. */
function wood(set: Setter) {
  const x0 = 7 * C;
  const rng = rngFrom(8801);
  const knots = Array.from({ length: 5 }, () => [rng() * C, rng() * C, 3 + rng() * 4]);
  for (let y = 0; y < C; y++)
    for (let x = 0; x < C; x++) {
      const u = x / C, v = y / C;
      let warp = 1.8 * fbm(u, v, 4, 3, 61, 3);
      for (const [kx, ky, r] of knots) {
        const dy = wrap(y - ky + C / 2, C) - C / 2, dx = x - kx;
        const d = Math.hypot(dx, dy / 3) / r;
        warp += 1.6 * Math.exp(-d * d) * Math.sign(dx || 1) * 0.4;
      }
      const ring = 0.5 + 0.5 * Math.sin(2 * Math.PI * (u * 44 + warp));
      const late = Math.pow(ring, 6);
      const pores = vnoise(u * 128, v * 24, 128, 24, 63);
      const grey = fbm(u, v, 3, 2, 67, 3);
      const t = 0.74 - 0.2 * late - 0.06 * pores + 0.08 * (grey - 0.5);
      set(
        x0 + x, y,
        t * (1 + 0.04 * grey), t, t * (1 - 0.03 * grey),
        0.78 + 0.1 * pores,
        0,
        0.0005 * late + 0.00015 * pores,
      );
    }
}

/**
 * The shield's painted face (column 8, mapped flat across the shield at
 * DENSITY, v = 0 at its foot): gesso and paint over linen,
 * crazed with fine cracks, chipped back to the boards in places (most at
 * the rim and the foot), scuffed, and caked with dried mud from the foot up.
 */
function paint(set: Setter) {
  const x0 = 8 * C, x1 = 9 * C;
  const rng = rngFrom(2207);
  // The shield fills the column both ways: a texel across is about 0.6 of
  // one up, so shapes are drawn 1/0.6 wider to come out round on it.
  const AX = 0.6;
  const chips = Array.from({ length: 42 }, () => {
    // Most chips at the rim (u near 0/1) and the foot (v near 0).
    const edge = rng() < 0.6;
    const u = edge ? (rng() < 0.5 ? rng() * 0.07 : 1 - rng() * 0.07) : 0.07 + 0.86 * rng();
    const v = rng() < 0.4 ? rng() * 0.3 : rng() * 0.97;
    return [u * C, v * C, 1.8 + rng() * rng() * 8, rng() * 100];
  });
  const scratches = Array.from({ length: 44 }, () => {
    const x = rng() * C, y = rng() * C, a = rng() * Math.PI, len = 5 + rng() * 22;
    return [x, y, x + (Math.cos(a) * len) / AX, y + Math.sin(a) * len, rng() < 0.5 ? 1 : -1];
  });
  // Chips and scratches drawn over their own bounds into buffers.
  const chipBuf = new Float32Array(C * C), rimBuf = new Float32Array(C * C), scratchBuf = new Float32Array(C * C);
  for (const [cx, cy, r, s] of chips) {
    const reach = r * 1.8 + 1.5;
    for (let y = Math.max(0, Math.floor(cy - reach)); y <= Math.min(C - 1, Math.ceil(cy + reach)); y++)
      for (let x = Math.max(0, Math.floor(cx - reach / AX)); x <= Math.min(C - 1, Math.ceil(cx + reach / AX)); x++) {
        const dx = (x - cx) * AX, dy = y - cy;
        const d = Math.hypot(dx, dy);
        if (d > reach) continue;
        // Flaked paint breaks along angular edges, not round blots.
        const ang = Math.atan2(dy, dx);
        const ragged = r * (0.5 + 0.35 * vnoise(ang * 1.6 + s, s, 64, 64, 73) + 0.4 * vnoise(ang * 5 + s, s * 2, 64, 64, 74));
        const i = y * C + x;
        chipBuf[i] = Math.max(chipBuf[i], smooth(ragged - d, -0.5, 0.5));
        rimBuf[i] = Math.max(rimBuf[i], smooth(d - ragged, -1.4, 0) * smooth(ragged + 1.2 - d, 0, 1.2));
      }
  }
  for (const [ax, ay, bx, by, sign] of scratches)
    for (let y = Math.max(0, Math.floor(Math.min(ay, by) - 1)); y <= Math.min(C - 1, Math.ceil(Math.max(ay, by) + 1)); y++)
      for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - 2)); x <= Math.min(C - 1, Math.ceil(Math.max(ax, bx) + 2)); x++) {
        const d = segment(x * AX, y, ax * AX, ay, bx * AX, by);
        const i = y * C + x;
        if (d < 0.9) scratchBuf[i] = sign * Math.max(Math.abs(scratchBuf[i]), 1 - d / 0.9);
      }
  for (let y = 0; y < C; y++)
    for (let x = 0; x < C; x++) {
      const u = x / C, v = y / C;
      const crack = voronoi(u * 14, v * 24, 14, 24, 71, 0.95);
      const craze = (1 - smooth(crack.f2 - crack.f1, 0.0, 0.035)) * smooth(fbm(u, v, 4, 4, 83, 3), 0.5, 0.72);
      const chip = chipBuf[y * C + x], rim = rimBuf[y * C + x], scratch = scratchBuf[y * C + x];
      const brush = vnoise(u * 5, v * 70, 5, 70, 75);
      const canvas = vnoise(u * 90, v * 150, 90, 150, 79);
      const blot = fbm(u, v, 5, 8, 81, 4);
      // Uneven coats: the paint lies thicker and darker in some strokes.
      const coat = fbm(u, v, 3, 14, 85, 3);
      // Mud and grime from the foot: thickest at the point, ragged edge.
      const mud = (1 - smooth(v + 0.18 * (blot - 0.5), 0.08, 0.5)) * (0.65 + 0.35 * blot);
      // Handling grime: broad smudges, and the rim rubbed dark.
      const edge = 1 - smooth(Math.min(u, 1 - u), 0.0, 0.06);
      const grime = 0.13 * smooth(blot, 0.45, 0.8) + 0.16 * edge;
      let r = 0.92 + 0.05 * (brush - 0.5) + 0.02 * (canvas - 0.5) - 0.07 * (coat - 0.5) - grime - 0.09 * craze;
      let g = r * 0.99, b = r * 0.95;
      // Chipped back to dark, weathered boards, the broken edge of the
      // gesso a pale line round each chip.
      r = r * (1 - chip) + 0.3 * chip;
      g = g * (1 - chip) + 0.22 * chip;
      b = b * (1 - chip) + 0.15 * chip;
      const pale = 0.4 * rim * (1 - chip);
      r += (1 - r) * pale * 0.6;
      g += (1 - g) * pale * 0.55;
      b += (1 - b) * pale * 0.45;
      // Scratches: some scored dark with dirt, some rubbed bright.
      const sc = Math.abs(scratch) * (1 - chip);
      const k = scratch > 0 ? 1 + 0.08 * sc : 1 - 0.22 * sc;
      r *= k;
      g *= k;
      b *= k;
      r *= 1 - 0.55 * mud;
      g *= 1 - 0.62 * mud;
      b *= 1 - 0.72 * mud;
      const rough = Math.min(0.95, 0.72 + 0.08 * brush + 0.12 * chip + 0.16 * mud + 0.3 * grime);
      const relief = 0.00012 * canvas + 0.0001 * brush + 0.00008 * coat - 0.0005 * chip - 0.00012 * craze - 0.00012 * sc + 0.00025 * mud * blot;
      set(x0 + x, y, r, g, b, rough, 0, relief);
      {
        // Black paint: dust, scuffs and dried mud lie lighter on it; chips
        // show the same weathered boards.
        let t = 0.032 + 0.006 * (brush - 0.5) - 0.006 * (coat - 0.5) + 0.05 * grime + 0.01 * craze;
        t += 0.07 * Math.max(0, scratch) * (1 - chip);
        r = t * (1 - chip) + 0.24 * chip + 0.08 * rim * (1 - chip);
        g = t * (1 - chip) + 0.18 * chip + 0.075 * rim * (1 - chip);
        b = t * 0.97 * (1 - chip) + 0.12 * chip + 0.07 * rim * (1 - chip);
        r += (0.17 - r) * 0.7 * mud;
        g += (0.135 - g) * 0.7 * mud;
        b += (0.095 - b) * 0.7 * mud;
      }
      set(x1 + x, y, r, g, b, rough, 0, relief);
    }
}

// ---------------------------------------------------------------------------
// 2. The scanned harness (portraits/plate.webp): graded maps on its own UVs.

export type PlateSurfaces = { map: Shared; surface: Shared; normal: Shared };
let plate: PlateSurfaces | null | undefined;
const PS = 1024;
// How far each texel's surface faces up (0..1), from the harness mesh.
let plateUp: Float32Array | null = null;

/**
 * Rasterise the harness mesh into its own UV space, recording how far each
 * texel's surface faces up. The scan was painted from the front and sides:
 * on its upward faces (the pauldron lames, the rerebraces' tops) the paint
 * is smeared into pale streaks, which gradePlate must not read as relief.
 */
function facingUp(g: T.BufferGeometry) {
  const p = g.getAttribute("position"), uv = g.getAttribute("uv"), nrm = g.getAttribute("normal");
  if (!uv || !nrm) return null;
  const sum = new Float32Array(PS * PS), cnt = new Float32Array(PS * PS);
  const index = g.index, tris = index ? index.count : p.count;
  const at = (t: number) => (index ? index.getX(t) : t);
  const e1 = new T.Vector3(), e2 = new T.Vector3(), fn = new T.Vector3();
  for (let t = 0; t + 2 < tris; t += 3) {
    const a = at(t), b = at(t + 1), c = at(t + 2);
    e1.set(p.getX(b) - p.getX(a), p.getY(b) - p.getY(a), p.getZ(b) - p.getZ(a));
    e2.set(p.getX(c) - p.getX(a), p.getY(c) - p.getY(a), p.getZ(c) - p.getZ(a));
    fn.crossVectors(e1, e2).normalize();
    // Orient by the shading normals (the scan's winding is not reliable).
    const sy = nrm.getY(a) + nrm.getY(b) + nrm.getY(c), sx = nrm.getX(a) + nrm.getX(b) + nrm.getX(c), sz = nrm.getZ(a) + nrm.getZ(b) + nrm.getZ(c);
    if (fn.x * sx + fn.y * sy + fn.z * sz < 0) fn.negate();
    const up = Math.max(0, fn.y);
    const ax = uv.getX(a) * PS, ay = uv.getY(a) * PS, bx = uv.getX(b) * PS, by = uv.getY(b) * PS;
    const cx = uv.getX(c) * PS, cy = uv.getY(c) * PS;
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(d) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(PS - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(PS - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5;
        const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / d;
        const l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / d;
        if (l1 < -0.02 || l2 < -0.02 || 1 - l1 - l2 < -0.02) continue;
        sum[y * PS + x] += up;
        cnt[y * PS + x]++;
      }
  }
  // Average, then grow into the gutters and soften so no seam shows.
  let out = new Float32Array(PS * PS), has = new Uint8Array(PS * PS);
  for (let i = 0; i < PS * PS; i++) if (cnt[i]) (out[i] = sum[i] / cnt[i]), (has[i] = 1);
  for (let pass = 0; pass < 4; pass++) {
    const next = out.slice(), grown = has.slice();
    for (let y = 1; y < PS - 1; y++)
      for (let x = 1; x < PS - 1; x++) {
        const i = y * PS + x;
        if (has[i]) continue;
        let s = 0, c = 0;
        for (const j of [i - 1, i + 1, i - PS, i + PS]) if (has[j]) (s += out[j]), c++;
        if (c) (next[i] = s / c), (grown[i] = 1);
      }
    out = next;
    has = grown;
  }
  const soft = new Float32Array(PS * PS);
  for (let y = 0; y < PS; y++)
    for (let x = 0; x < PS; x++) {
      let s = 0, c = 0;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= PS || yy >= PS) continue;
          s += out[yy * PS + xx];
          c++;
        }
      soft[y * PS + x] = s / c;
    }
  return soft;
}

/**
 * Albedo, roughness/metalness and normals for the scanned plate harness,
 * filled when the scan's texture loads (the textures exist from the start,
 * so the material's shader is compiled with them). The scan is painted very
 * dark, which at metalness 0.62 read as plastic and at metalness 1 would be
 * near black: steel texels are lifted to forged-iron reflectance, leather
 * and brass are told apart by hue, and the relief comes from the paint's
 * own detail plus planishing dimples. Returns null outside a browser.
 */
export function plateSurfaces(harness?: T.BufferGeometry): PlateSurfaces | null {
  if (plate !== undefined) return plate;
  if (typeof document === "undefined" || typeof Image === "undefined") return (plate = null);
  // The mask is read when the scan loads, after this first call.
  if (harness && !plateUp) plateUp = facingUp(harness);
  const map = new Uint8Array(PS * PS * 4), surface = new Uint8Array(PS * PS * 4), normal = new Uint8Array(PS * PS * 4);
  for (let i = 0; i < PS * PS; i++) {
    normal.set([128, 128, 255, 255], 4 * i);
    surface.set([255, 140, 200, 255], 4 * i);
  }
  const made = {
    map: dataTexture(map, PS, PS),
    surface: dataTexture(surface, PS, PS),
    normal: dataTexture(normal, PS, PS),
  };
  for (const t of Object.values(made)) {
    t.flipY = false;
    t.wrapS = T.ClampToEdgeWrapping;
    t.wrapT = T.ClampToEdgeWrapping;
  }
  made.map.colorSpace = T.SRGBColorSpace;
  plate = made;
  const image = new Image();
  image.decoding = "async";
  image.onload = () => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = PS;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(image, 0, 0, PS, PS);
      gradePlate(ctx.getImageData(0, 0, PS, PS).data, map, surface, normal);
      for (const t of Object.values(made)) t.needsUpdate = true;
    } catch {
      // Leave the neutral maps: the material still renders.
    }
  };
  image.src = import.meta.env.BASE_URL + "portraits/plate.webp";
  return plate;
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSRGB = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

function gradePlate(src: Uint8ClampedArray, map: Uint8Array, surface: Uint8Array, normal: Uint8Array) {
  const n = PS * PS;
  const inside = new Uint8Array(n), lum = new Float32Array(n), kind = new Uint8Array(n);
  const STEEL = 1, LEATHER = 2, BRASS = 3;
  for (let i = 0; i < n; i++) {
    const r = src[4 * i] / 255, g = src[4 * i + 1] / 255, b = src[4 * i + 2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (src[4 * i + 3] < 128 || mx < 0.02) continue;
    inside[i] = 1;
    lum[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const sat = (mx - mn) / mx;
    if (sat > 0.25 && r > b) kind[i] = g / r > 0.74 && mx > 0.36 ? BRASS : LEATHER;
    else kind[i] = STEEL;
  }
  // Local mean of the paint's value inside the islands (gutters excluded).
  const blur = (data: Float32Array, r: number) => {
    const tmp = new Float32Array(n), cnt = new Float32Array(n), out = new Float32Array(n), c2 = new Float32Array(n);
    for (let y = 0; y < PS; y++) {
      let s = 0, c = 0;
      for (let x = -r; x < PS + r; x++) {
        const xa = x + r, xr = x - r - 1;
        if (xa < PS && xa >= 0 && inside[y * PS + xa]) { s += data[y * PS + xa]; c++; }
        if (xr >= 0 && xr < PS && inside[y * PS + xr]) { s -= data[y * PS + xr]; c--; }
        if (x >= 0 && x < PS) { tmp[y * PS + x] = s; cnt[y * PS + x] = c; }
      }
    }
    for (let x = 0; x < PS; x++) {
      let s = 0, c = 0;
      for (let y = -r; y < PS + r; y++) {
        const ya = y + r, yr = y - r - 1;
        if (ya < PS && ya >= 0) { s += tmp[ya * PS + x]; c += cnt[ya * PS + x]; }
        if (yr >= 0 && yr < PS) { s -= tmp[yr * PS + x]; c -= cnt[yr * PS + x]; }
        if (y >= 0 && y < PS) { out[y * PS + x] = s; c2[y * PS + x] = c; }
      }
    }
    for (let i = 0; i < n; i++) out[i] = c2[i] ? out[i] / c2[i] : 0;
    return out;
  };
  const mean = blur(lum, 5), broad = blur(lum, 24);
  const height = new Float32Array(n);
  for (let y = 0; y < PS; y++)
    for (let x = 0; x < PS; x++) {
      const i = y * PS + x;
      if (!inside[i]) continue;
      const u = x / PS, v = y / PS;
      // Painted relief: the scan's highlights sit on raised edges and its
      // shadows in grooves, so a high-passed value reads as shape. Not on
      // its upward faces, where that paint is smeared streaks (crushed foil).
      const flat = plateUp ? smooth(plateUp[i], 0.35, 0.8) : 0;
      let hh = (lum[i] - mean[i]) * 0.5 * (1 - 0.65 * flat);
      if (kind[i] === STEEL) {
        const cell = voronoi(u * 220, v * 220, 220, 220, 5);
        hh += 0.02 * (0.5 + cell.id) * Math.min(1, cell.f1 * cell.f1 * 2.2);
        hh -= 0.03 * Math.exp(-((fbm(u, v, 18, 18, 7, 2) - 0.75) ** 2) * 200);
      } else if (kind[i] === LEATHER) {
        const cell = voronoi(u * 300, v * 300, 300, 300, 9);
        hh += 0.025 * smooth(cell.f2 - cell.f1, 0, 0.35);
      }
      height[i] = hh;
    }
  for (let y = 0; y < PS; y++)
    for (let x = 0; x < PS; x++) {
      const i = y * PS + x, k = 4 * i;
      if (!inside[i]) {
        map.set([src[k], src[k + 1], src[k + 2], 255], k);
        normal.set([128, 128, 255, 255], k);
        surface.set([255, 150, 200, 255], k);
        continue;
      }
      const at = (xx: number, yy: number) => {
        const j = Math.min(PS - 1, Math.max(0, yy)) * PS + Math.min(PS - 1, Math.max(0, xx));
        return inside[j] ? height[j] : height[i];
      };
      const dx = (at(x + 1, y) - at(x - 1, y)) / 2, dy = (at(x, y + 1) - at(x, y - 1)) / 2;
      // flipY is off: rows run with v, so the y slope keeps its sign.
      let nx = -dx * 6, ny = -dy * 6, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l; nz /= l;
      normal.set([byte(0.5 + 0.5 * nx), byte(0.5 + 0.5 * ny), byte(0.5 + 0.5 * nz), 255], k);

      let r = toLinear(src[k] / 255), g = toLinear(src[k + 1] / 255), b = toLinear(src[k + 2] / 255);
      const u = x / PS, v = y / PS;
      // Upward faces: the paint's local mean instead of its smeared streaks.
      const flat = plateUp ? smooth(plateUp[i], 0.35, 0.8) : 0;
      if (flat > 0 && kind[i] === STEEL && lum[i] > 0) {
        const k2 = 1 + flat * (toLinear(broad[i]) / Math.max(1e-4, toLinear(lum[i])) - 1);
        r *= k2; g *= k2; b *= k2;
      }
      const mottle = fbm(u, v, 12, 12, 21, 3);
      const grime = Math.max(0, broad[i] - lum[i]) * 3; // darker than its surroundings
      let R = r, G = g, B = b, rough = 0.7, metal = 0;
      if (kind[i] === STEEL) {
        // Forged iron's reflectance (linear ~0.2-0.5), keeping the paint's
        // variation: dark seams and grime stay dark, edges come up bright.
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        // Forged iron, not chrome: a soft knee keeps the paint's brightest
        // strokes from lifting past polished steel's reflectance.
        const raw = 0.045 + 1.5 * l;
        const lifted = raw < 0.42 ? raw : 0.42 + (raw - 0.42) * 0.3;
        const s = lifted / Math.max(l, 1e-4);
        const grey = lifted;
        // Mostly neutral: blued scan tint kept faintly.
        R = (r * s * 0.35 + grey * 0.65) * (0.97 + 0.04 * mottle);
        G = (g * s * 0.35 + grey * 0.65) * (0.97 + 0.04 * mottle);
        B = (b * s * 0.35 + grey * 0.65) * (0.97 + 0.03 * mottle);
        rough = 0.5 + 0.2 * mottle + 0.25 * Math.min(1, grime) + 0.12 * flat;
        metal = 1 - 0.5 * Math.min(1, grime);
      } else if (kind[i] === BRASS) {
        R = r * 1.4; G = g * 1.3; B = b * 1.1;
        rough = 0.5 + 0.15 * mottle;
        metal = 0.95;
      } else {
        rough = 0.72 + 0.12 * mottle;
        metal = 0;
      }
      map.set([byte(toSRGB(Math.min(1, R))), byte(toSRGB(Math.min(1, G))), byte(toSRGB(Math.min(1, B))), 255], k);
      surface.set([255, byte(Math.min(0.95, rough)), byte(metal), 255], k);
    }
}

// ---------------------------------------------------------------------------
// 3. Homespun wool for the scanned cape: a tiling normal map.

let woolTex: Shared | undefined;
export function woolNormal(): Shared {
  if (woolTex) return woolTex;
  const S = 256;
  const height = new Float32Array(S * S), out = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      const warp = vnoise(u * 64, v * 6, 64, 6, 5) * 0.7 + vnoise(u * 128, v * 12, 128, 12, 6) * 0.3;
      const weft = vnoise(u * 6, v * 64, 6, 64, 7) * 0.7 + vnoise(u * 12, v * 128, 12, 128, 8) * 0.3;
      const slub = smooth(vnoise(u * 16, v * 16, 16, 16, 9), 0.7, 0.95);
      height[y * S + x] = warp + weft + slub;
    }
  normalsFrom(height, S, S, out, 0.9, 0.9, () => [0, S]);
  woolTex = dataTexture(out, S, S);
  woolTex.wrapS = T.RepeatWrapping;
  woolTex.repeat.set(5, 5);
  return woolTex;
}

// ---------------------------------------------------------------------------
// 4. Heavy fulled wool for the order's capes (gradeTemplars capeWool).

/** World units covered by one capeWool() tile, both ways. */
export const CAPE_TILE = 0.24;
export type CapeWool = { map: Shared; surface: Shared; normal: Shared };
let capeTex: CapeWool | undefined;
/**
 * A tiling patch of heavy cape wool: a 2/2 twill of threads of uneven
 * thickness, its floats rounded and their ends tucked; a raised nap that
 * blurs the weave in fulled patches; slubbed weft and a few pills; and
 * broad, uneven dye. Albedo is a near-neutral multiplier (about 0.9): the
 * side's colour, the folds' shading, grime and wear ride in the vertex
 * colours. `surface` carries roughness in G (soft and varied, so the nap
 * takes a dull sheen where it lies flat) and 0 metalness in B.
 * Independent of everything above: the atlas and woolNormal() are unchanged.
 */
export function capeWool(): CapeWool {
  if (capeTex) return capeTex;
  const S = 512, N = 112;
  const height = new Float32Array(S * S), tone = new Float32Array(S * S * 3), rough = new Float32Array(S * S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      const tu = u * N, tv = v * N;
      const iu = Math.floor(tu), iv = Math.floor(tv), fu = tu - iu, fv = tv - iv;
      // Each thread's thickness wanders along its length.
      const warpW = 0.7 + 0.6 * vnoise(iu, v * 7, N, 7, 41);
      const weftW = 0.7 + 0.6 * vnoise(u * 7, iv, 7, N, 43);
      const step = (iu + iv) & 3;
      let weave: number;
      if (step < 2) {
        // Warp float over two picks: rounded across, tapering at its ends.
        const s = (step + fv) / 2;
        weave = warpW * Math.sin(Math.PI * fu) ** 0.6 * Math.sin(Math.PI * s) ** 0.5;
      } else {
        const s = (step - 2 + fu) / 2;
        weave = weftW * Math.sin(Math.PI * fv) ** 0.6 * Math.sin(Math.PI * s) ** 0.5;
      }
      // Fulled patches: the nap stands up and hides the weave.
      const nap = smooth(fbm(u, v, 5, 5, 45, 4), 0.38, 0.72);
      const fuzz = 0.65 * vnoise(u * 256, v * 256, 256, 256, 47) + 0.35 * vnoise(u * 512, v * 512, 512, 512, 49);
      // Slubs: short, thick lengths of weft.
      const slub = smooth(vnoise(u * 9, tv, 9, N, 51), 0.8, 0.96);
      // Pills: little balls of matted fibre.
      const cell = voronoi(u * 36, v * 36, 36, 36, 53);
      const pill = cell.id > 0.82 ? 1 - smooth(cell.f1, 0.05, 0.16) : 0;
      const dye = fbm(u, v, 3, 3, 55, 4), hue = fbm(u, v, 2, 2, 57, 3);
      const relief = weave * (1 - 0.55 * nap);
      height[y * S + x] = 0.6 * relief + 0.22 * fuzz * (0.4 + 0.6 * nap) + 0.4 * slub + 0.5 * pill;
      const t = 0.9 + 0.06 * (relief - 0.45) + 0.035 * (fuzz - 0.5) + 0.04 * slub + 0.03 * pill + 0.1 * (dye - 0.5);
      const k = 3 * (y * S + x);
      tone[k] = t * (1 + 0.03 * (hue - 0.5));
      tone[k + 1] = t;
      tone[k + 2] = t * (1 - 0.05 * (hue - 0.5));
      // Floats on top lie flat and catch a little light; the nap is dull.
      rough[y * S + x] = 0.8 + 0.12 * nap + 0.05 * fuzz - 0.07 * relief;
    }
  const map = new Uint8Array(S * S * 4), surface = new Uint8Array(S * S * 4), normal = new Uint8Array(S * S * 4);
  const strength = 1.7;
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const i = y * S + x, k = 4 * i;
      // Seamless both ways (normalsFrom clamps x at a region's edge).
      const dx = (height[y * S + ((x + 1) % S)] - height[y * S + ((x - 1 + S) % S)]) / 2;
      const dy = (height[((y + 1) % S) * S + x] - height[((y - 1 + S) % S) * S + x]) / 2;
      let nx = -strength * dx, ny = -strength * dy, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l; nz /= l;
      normal.set([byte(0.5 + 0.5 * nx), byte(0.5 + 0.5 * ny), byte(0.5 + 0.5 * nz), 255], k);
      map.set([byte(tone[3 * i]), byte(tone[3 * i + 1]), byte(tone[3 * i + 2]), 255], k);
      surface.set([255, byte(Math.min(0.97, rough[i])), 0, 255], k);
    }
  const make = (bytes: Uint8Array) => {
    const t = dataTexture(bytes, S, S);
    t.wrapS = T.RepeatWrapping;
    return t;
  };
  capeTex = { map: make(map), surface: make(surface), normal: make(normal) };
  return capeTex;
}

// ---------------------------------------------------------------------------
// The noise and texture plumbing, shared with the wizards' surfaces
// (anatomy/wizardSurfaces). Exports only: nothing above changes.
export { vnoise, fbm, voronoi, normalsFrom, cavity, dataTexture, rngFrom, smooth as smoothRange };
