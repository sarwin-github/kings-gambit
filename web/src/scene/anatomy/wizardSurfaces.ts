import * as T from "three";
import {
  ATLAS_W, DENSITY, TEMPLAR_COLUMN, cavity, dataTexture, fbm, normalsFrom, smoothRange as smooth, templarAtlas, vnoise,
  type TemplarSurface,
} from "./templarSurfaces";

/**
 * Surface textures for the wizards (all ranks but the queen), generated once
 * and shared by every wizard figure (tagged __shared, so pieces.ts never
 * disposes them with a piece's cloned material). The hood, capelet, cloak,
 * trim, cord and shoes use the Templar atlas itself (anatomy/templarSurfaces:
 * wool, leather, wood and hammered metal); these are the extras:
 *
 * 1. homespunNormal(): a tiling, true tangent-space normal map of coarse
 *    homespun wool (uneven warp and weft, slubs, felted nap) for the scanned
 *    robe and its sleeves. Read on uv1 (channel 1): wizardFinish projects a
 *    second UV set at HOMESPUN_DENSITY texels per world unit, so the weave
 *    has one size everywhere, whatever the scan's atlas islands do.
 * 2. strandMaps(): albedo, roughness and normal for the beards, strands
 *    running down v.
 * 3. faceRelief(id): a normal map derived from a portrait scan's painted
 *    light (the scan's highlights sit on ridges, its shadows in creases),
 *    plus a fine pore grain, so skin is not a smooth plastic shell.
 *
 * As with the Templars: no per-texel noise, finest features 2-3px, so detail
 * resolves close up and averages out through the mipmaps at board distance.
 */

/** Texels per world unit of the homespun tile (the Templar atlas's density). */
export const HOMESPUN_DENSITY = 400;
const S = 256;

type Shared = T.DataTexture & { __shared: true };

// ---------------------------------------------------------------------------
// 0. The wizards' atlas: the Templar atlas's hammered metal, leather and wood
//    columns (copied from templarAtlas, so they match the Templars exactly)
//    beside a heavier, rawer homespun wool than the Templars' linen: thick
//    uneven yarn, slubs, a fulled nap, pills, darker stains.
//    Same density and layout rules as templarSurfaces (256px columns at
//    DENSITY texels per world unit, periodic in v).

const C = 256;
export const WIZARD_COLUMN = {
  wool: [0, 2],
  leather: [2, 2],
  steel: [4, 2],
  wood: [6, 1],
} as const;
export type WizardSurface = keyof typeof WIZARD_COLUMN;
const COLUMNS = 7;
const FROM_TEMPLAR: Record<Exclude<WizardSurface, "wool">, TemplarSurface> = { leather: "leather", steel: "steel", wood: "wood" };

/** Atlas (u, v) for a point `across` world units from its part's centre line and `up` high. */
export function wizardUV(surface: WizardSurface, across: number, up: number): [number, number] {
  const [start, span] = WIZARD_COLUMN[surface];
  const offset = Math.min(0.998, Math.max(0.002, 0.5 + (across * DENSITY) / (span * C)));
  return [(start + span * offset) / COLUMNS, (up * DENSITY) / C];
}

export type WizardAtlas = { map: Shared; surface: Shared; normal: Shared };
let wizard: WizardAtlas | undefined;
export function wizardAtlas(): WizardAtlas {
  if (wizard) return wizard;
  const W = COLUMNS * C, H = C;
  const albedo = new Uint8Array(W * H * 4), surface = new Uint8Array(W * H * 4), normal = new Uint8Array(W * H * 4);
  // Copy the Templar columns, row by row.
  const source = templarAtlas(false);
  const TW = ATLAS_W;
  for (const [key, from] of Object.entries(FROM_TEMPLAR) as [Exclude<WizardSurface, "wool">, TemplarSurface][]) {
    const [to, span] = WIZARD_COLUMN[key];
    const [start] = TEMPLAR_COLUMN[from];
    for (const [dst, src] of [
      [albedo, source.map.image.data],
      [surface, source.surface.image.data],
      [normal, source.normal.image.data],
    ] as [Uint8Array, Uint8Array][])
      for (let y = 0; y < H; y++)
        dst.set(src.subarray(4 * (y * TW + start * C), 4 * (y * TW + (start + span) * C)), 4 * (y * W + to * C));
  }
  // The wool, columns 0-1 (512 x 256 px = 1.28 x 0.64 world units).
  const w = 2 * C;
  const tone = new Float32Array(W * H * 3), rough = new Float32Array(W * H), height = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / H;
      // Yarn: warp ~5px down, weft ~5px across, each of uneven thickness.
      const warp = vnoise(u * 100, v * 7, 100, 7, 405) * 0.7 + vnoise(u * 200, v * 15, 200, 15, 406) * 0.3;
      const weft = vnoise(u * 14, v * 52, 14, 52, 407) * 0.7 + vnoise(u * 28, v * 104, 28, 104, 408) * 0.3;
      const slub = smooth(vnoise(u * 30, v * 26, 30, 26, 409), 0.66, 0.95);
      const nap = fbm(u, v, 40, 20, 413, 3);
      const pill = smooth(vnoise(u * 60, v * 30, 60, 30, 415), 0.8, 0.97);
      const fade = fbm(u, v, 6, 3, 417, 4);
      const stain = smooth(fbm(u, v, 8, 4, 419, 4), 0.56, 0.74);
      // Fulled felt: soft, cloudy patches a few threads across.
      const felt = fbm(u, v, 16, 8, 421, 3);
      // Kept faint in tone (the relief carries the yarn): crossing streaks
      // of any strength read as plaid at board distance. The single yarns
      // (2-5px, gone in the mipmaps by board distance) may be bolder.
      const yarn = vnoise(u * 200, v * 100, 200, 100, 423);
      const warpFine = vnoise(u * 200, v * 15, 200, 15, 406), weftFine = vnoise(u * 28, v * 104, 28, 104, 408);
      // Fibre clumps a centimetre or two across: what makes wool read as
      // wool at arm's length, where single yarns are too fine to see.
      const clump = fbm(u, v, 60, 30, 427, 2);
      const t = 0.78 + 0.02 * (warp - 0.5) + 0.04 * (warpFine - 0.5) + 0.015 * (weft - 0.5) + 0.034 * (weftFine - 0.5)
        + 0.06 * slub + 0.12 * (yarn - 0.5) + 0.1 * (nap - 0.5) + 0.05 * pill + 0.08 * (felt - 0.5)
        + 0.06 * (clump - 0.5) + 0.075 * (fade - 0.5);
      // Mends: a couple of patches of another dye lot, their edges turned
      // under and held by a running stitch, so no garment is new-made.
      const m = mend(u, v);
      const i = y * W + x;
      const lot = 1 + m.patch * (m.which ? -0.07 : 0.05);
      tone[3 * i] = t * lot * (1 - 0.1 * stain) * (1 - 0.18 * m.stitch) * (1 - 0.1 * m.seam);
      tone[3 * i + 1] = t * lot * (1 - 0.14 * stain) * (1 - 0.2 * m.stitch) * (1 - 0.1 * m.seam);
      tone[3 * i + 2] = t * lot * (m.which ? 0.97 : 1) * (1 - 0.21 * stain) * (1 - 0.24 * m.stitch) * (1 - 0.1 * m.seam);
      // Sheen is uneven: greasy, handled patches lie flatter and shinier,
      // fresh nap stays matte.
      const handled = fbm(u, v, 4, 2, 425, 3);
      rough[i] = 0.9 + 0.06 * nap - 0.03 * slub - 0.12 * smooth(handled, 0.5, 0.8) - 0.04 * m.patch;
      // Relief: fuzzy, matted fibre over a soft, uneven yarn, not ridges
      // (regular ridges light up as corduroy).
      const fuzz = fbm(u, v, 110, 55, 429, 2);
      height[i] = 0.00022 * (warpFine + weftFine) + 0.00012 * (warp + weft) + 0.0004 * fuzz + 0.00022 * clump
        + 0.0002 * slub + 0.00012 * nap + 0.00008 * pill + 0.0001 * felt
        + 0.00035 * m.seam + 0.00025 * m.stitch + 0.00015 * m.patch;
    }
  const region = (): [number, number] => [0, w];
  const cav = cavity(height, W, H, 3, region, 0, w);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < w; x++) {
      const i = y * W + x, k = 4 * i;
      // Grime settles in the weave's hollows.
      const ao = Math.max(0.6, Math.min(1.08, 1 + 95 * cav[i]));
      albedo[k] = byteOf(tone[3 * i] * ao);
      albedo[k + 1] = byteOf(tone[3 * i + 1] * ao);
      albedo[k + 2] = byteOf(tone[3 * i + 2] * ao);
      albedo[k + 3] = 255;
      surface[k] = byteOf(ao);
      surface[k + 1] = byteOf(Math.min(1, rough[i] + Math.max(0, 1 - ao) * 0.4));
      surface[k + 2] = 0;
      surface[k + 3] = 255;
    }
  // Relief exaggerated ~4.5x over true scale, as a miniature painter would.
  normalsFrom(height, W, H, normal, 4.5 * DENSITY, 4.5 * DENSITY, region, 0, w);
  wizard = { map: dataTexture(albedo, W, H), surface: dataTexture(surface, W, H), normal: dataTexture(normal, W, H) };
  for (const t of Object.values(wizard)) t.name = "wizard-atlas";
  return wizard;
}
const byteOf = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));

/**
 * Two mends in the wool column (u, v in 0..1 of its 512 x 256 px): `patch`
 * inside each, `seam` the turned-under edge round it, `stitch` the dashes of
 * the running stitch along it; `which` tells the darker patch from the paler.
 */
function mend(u: number, v: number) {
  const patches: [number, number, number, number, boolean][] = [
    // centre u, centre v, half width, half height (in u, v), darker?
    [0.31, 0.3, 0.038, 0.085, true],
    [0.74, 0.74, 0.03, 0.06, false],
  ];
  let patch = 0, seam = 0, stitch = 0, which = false;
  for (const [cu, cv, hu, hv, dark] of patches) {
    // Hand-cut: the edges wander a little.
    const du = Math.abs(u - cu) - hu * (1 + 0.08 * (vnoise(v * 40, 0.5, 40, 1, 431) - 0.5));
    const dv = Math.abs(v - cv) - hv * (1 + 0.08 * (vnoise(u * 40, 0.5, 40, 1, 433) - 0.5));
    // Distance outside the patch, in px of the 512 x 256 column.
    const out = Math.max(du * 512, dv * 256);
    if (out > 4) continue;
    const inside = out < 0 ? 1 : 0;
    patch = Math.max(patch, smooth(-out, 0, 1.5));
    seam = Math.max(seam, 1 - smooth(Math.abs(out + 1), 0, 2));
    // Stitches ~3px long with ~3px gaps, 2.5px inside the edge.
    const along = du * 512 > dv * 256 ? v * 256 : u * 512;
    const dash = smooth(Math.sin(along * 1.05 + cu * 40), 0.1, 0.5);
    stitch = Math.max(stitch, dash * (1 - smooth(Math.abs(out + 2.5), 0.4, 1.2)));
    if (inside || seam > 0) which = dark;
  }
  return { patch, seam, stitch, which };
}

let homespun: Shared | undefined;
export function homespunNormal(): Shared {
  if (homespun) return homespun;
  const height = new Float32Array(S * S), out = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      // Warp ~4px threads (1 cm on a 1.8 m man) of uneven thickness down the
      // cloth, weft across it, thick slubs, and a felted, fulled nap.
      const warp = vnoise(u * 64, v * 5, 64, 5, 105) * 0.7 + vnoise(u * 128, v * 11, 128, 11, 106) * 0.3;
      const weft = vnoise(u * 6, v * 64, 6, 64, 107) * 0.7 + vnoise(u * 13, v * 128, 13, 128, 108) * 0.3;
      const slub = smooth(vnoise(u * 18, v * 26, 18, 26, 109), 0.68, 0.95);
      const nap = fbm(u, v, 24, 24, 113, 3);
      // Pills and worn patches: broad, soft swellings.
      const pill = smooth(fbm(u, v, 6, 6, 117, 3), 0.55, 0.8);
      height[y * S + x] = 0.0003 * (warp + weft) + 0.00045 * slub + 0.00028 * nap + 0.0004 * pill;
    }
  normalsFrom(height, S, S, out, 4 * HOMESPUN_DENSITY, 4 * HOMESPUN_DENSITY, () => [0, S]);
  homespun = dataTexture(out, S, S);
  homespun.wrapS = T.RepeatWrapping;
  homespun.wrapT = T.RepeatWrapping;
  homespun.channel = 1;
  homespun.name = "wizard-homespun";
  return homespun;
}

export type StrandMaps = { map: Shared; surface: Shared; normal: Shared };
let strands: StrandMaps | undefined;
/**
 * Beard and moustache hair: clumped strands down v (128 across, 256 along).
 * Albedo is a neutral multiplier on the vertex colours; roughness (G) is
 * lower along the strands' crowns, so the hair takes a soft, broken sheen.
 */
export function strandMaps(): StrandMaps {
  if (strands) return strands;
  const W = 128, H = 256;
  const height = new Float32Array(W * H);
  const map = new Uint8Array(W * H * 4), surface = new Uint8Array(W * H * 4), normal = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const u = x / W, v = y / H;
      // Locks (8 across), the strands in them (~3px), stray fine hairs.
      const lock = vnoise(u * 8 + 0.6 * vnoise(u * 4, v * 2, 4, 2, 201), v * 2, 8, 2, 203);
      const strand = vnoise(u * 42, v * 3, 42, 3, 205);
      const fine = vnoise(u * 64, v * 6, 64, 6, 207);
      const h = 0.45 * lock + 0.4 * strand + 0.15 * fine;
      height[y * W + x] = h;
      const k = 4 * (y * W + x);
      // Deep partings between the locks and shadow between the strands,
      // so the beard reads as hair, not a carved shell; a few pale hairs.
      const pale = smooth(fine, 0.78, 0.92);
      const parting = 1 - smooth(lock, 0.12, 0.42);
      const t = Math.min(1, (0.5 + 0.5 * h + 0.2 * pale) * (1 - 0.45 * parting) * (0.86 + 0.14 * strand));
      map[k] = map[k + 1] = map[k + 2] = Math.round(255 * t);
      map[k + 3] = 255;
      surface[k] = 255;
      surface[k + 1] = Math.round(255 * (0.78 - 0.24 * strand * lock));
      surface[k + 2] = 0;
      surface[k + 3] = 255;
    }
  // Strong across the strands, gentle along them.
  normalsFrom(height, W, H, normal, 3.6, 0.45, () => [0, W]);
  const make = (bytes: Uint8Array) => {
    const t = dataTexture(bytes, W, H);
    t.wrapS = T.RepeatWrapping;
    t.wrapT = T.RepeatWrapping;
    return t;
  };
  strands = { map: make(map), surface: make(surface), normal: make(normal) };
  strands.map.colorSpace = T.SRGBColorSpace;
  return strands;
}

const faces = new Map<string, Shared>();
/**
 * Relief for a portrait scan (public/portraits/<id>.webp), filled when the
 * image loads (the texture exists from the start, flat, so the shader is
 * compiled with it). Returns null outside a browser.
 */
export function faceRelief(id: string): Shared | null {
  if (typeof document === "undefined" || typeof Image === "undefined") return null;
  const existing = faces.get(id);
  if (existing) return existing;
  const N = 768;
  const bytes = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) bytes.set([128, 128, 255, 255], 4 * i);
  const tex = dataTexture(bytes, N, N);
  tex.flipY = false;
  tex.wrapS = T.ClampToEdgeWrapping;
  tex.wrapT = T.ClampToEdgeWrapping;
  tex.name = "wizard-face-" + id;
  faces.set(id, tex);
  const image = new Image();
  image.decoding = "async";
  image.onload = () => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = N;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(image, 0, 0, N, N);
      reliefFrom(ctx.getImageData(0, 0, N, N).data, N, bytes);
      tex.needsUpdate = true;
    } catch {
      // Leave it flat: the face still renders.
    }
  };
  image.src = import.meta.env.BASE_URL + "portraits/" + id + ".webp";
  return tex;
}

function reliefFrom(src: Uint8ClampedArray, N: number, out: Uint8Array) {
  const n = N * N;
  const lum = new Float32Array(n), inside = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (src[4 * i + 3] < 128) continue;
    inside[i] = 1;
    lum[i] = (0.2126 * src[4 * i] + 0.7152 * src[4 * i + 1] + 0.0722 * src[4 * i + 2]) / 255;
  }
  // Local mean (box blur, islands only), so only the painted creases, brows
  // and wrinkles stand out, not the broad shading of the head.
  const r = 5, tmp = new Float32Array(n), cnt = new Float32Array(n), mean = new Float32Array(n);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      let s = 0, c = 0;
      for (let i = Math.max(0, x - r); i <= Math.min(N - 1, x + r); i++)
        if (inside[y * N + i]) (s += lum[y * N + i]), c++;
      tmp[y * N + x] = s;
      cnt[y * N + x] = c;
    }
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      let s = 0, c = 0;
      for (let j = Math.max(0, y - r); j <= Math.min(N - 1, y + r); j++) (s += tmp[j * N + x]), (c += cnt[j * N + x]);
      mean[y * N + x] = c ? s / c : 0;
    }
  const height = new Float32Array(n);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      if (!inside[i]) continue;
      const u = x / N, v = y / N;
      // Pores and fine grain: soft 2-3px pits.
      const pore = vnoise(u * 300, v * 300, 300, 300, 301);
      height[i] = 0.55 * (lum[i] - mean[i]) - 0.025 * smooth(pore, 0.62, 0.9);
    }
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = y * N + x, k = 4 * i;
      if (!inside[i]) continue;
      const at = (xx: number, yy: number) => {
        const j = Math.min(N - 1, Math.max(0, yy)) * N + Math.min(N - 1, Math.max(0, xx));
        return inside[j] ? height[j] : height[i];
      };
      const dx = (at(x + 1, y) - at(x - 1, y)) / 2, dy = (at(x, y + 1) - at(x, y - 1)) / 2;
      let nx = -dx * 7, ny = -dy * 7, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l; nz /= l;
      out[k] = Math.round(255 * (0.5 + 0.5 * nx));
      out[k + 1] = Math.round(255 * (0.5 + 0.5 * ny));
      out[k + 2] = Math.round(255 * (0.5 + 0.5 * nz));
    }
}

const glows = new Map<number, Shared>();
/**
 * A matcap for self-lit glows (the bishop's fireball): brightest where a
 * surface faces the eye, falling to black at its silhouette as
 * facing^power. Drawn additively, a shell of it is a soft ball of light with
 * no hard rim (an unlit shell of one colour shows as a flat disc with an
 * edge), and it needs no custom shader, so it survives pieces.ts's cloning
 * and dissolve like any material.
 */
export function glowMatcap(power: number): Shared {
  const existing = glows.get(power);
  if (existing) return existing;
  const N = 64, bytes = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const dx = ((x + 0.5) / N) * 2 - 1, dy = ((y + 0.5) / N) * 2 - 1;
      const facing = Math.sqrt(Math.max(0, 1 - dx * dx - dy * dy));
      const v = Math.round(255 * Math.pow(facing, power));
      bytes.set([v, v, v, 255], 4 * (y * N + x));
    }
  const t = dataTexture(bytes, N, N);
  t.wrapT = T.ClampToEdgeWrapping;
  t.name = "wizard-glow";
  glows.set(power, t);
  return t;
}
