/**
 * A procedural skin detail layer for the sculpted dinosaur models (dinoModels.ts).
 *
 * Some downloaded models paint their wrinkles and studs into the colour map
 * and ship an almost flat normal map (the Carnotaurus: mean blue .993), so a
 * close-up reads as airbrushed next to the T. rex's sculpted hide. This adds,
 * per model:
 *   - a tiling micro-detail relief (rounded pebbly scales of mixed sizes,
 *     granules between them, fine folds across them), mapped biplanar in the
 *     mesh's bind space (the two planes the surface faces most), so a scale
 *     is the same size everywhere: the UV unwrap can squeeze, stretch and seam
 *     as it likes (the Carnotaurus is a pelt unwrap, its face squeezed hard);
 *   - a cavity term from the same texels: grooves a little darker, scale tops
 *     a little lighter, each scale its own tone, normalised so the hide's
 *     brightness holds;
 *   - a fade with the detail's screen footprint (texels per pixel, from the
 *     position derivatives), so at board distance it is gone before it can
 *     shimmer;
 *   - a per-vertex strength (faint along the lip line) and keep-out capsules
 *     in UV (smooth parts such as horns stay as painted).
 *
 * Cost: two extra texture samples (RG slope, B cavity), no extra pass. The
 * texture is module-shared (tagged __shared); disposeDinoDetail frees its GPU
 * copy (SceneEngine.dispose) and three uploads it again on the next use.
 *
 * In game every figure material is cloned (pieces.ts) and Material.clone drops
 * onBeforeCompile: the patched material carries userData.chainShader, so the
 * piece's dissolve runs this patch first (and keys its program by ours).
 */
import * as T from "three";

/** A UV capsule the detail stays off: segment ends (u, v) and radius, in base-map UV. */
export type DetailKeepOut = readonly [u0: number, v0: number, u1: number, v1: number, radius: number];

/** How a model's hide is detailed. Plain numbers; see DINO_DETAIL for tuned values. */
export interface DinoDetailLook {
  /** Detail tiles per figure unit (each tile holds DETAIL_CELLS² scales; a figure is about 0.5 tall). */
  tile: number;
  /** Relief strength (slope at the steepest groove walls). */
  strength: number;
  /** Cavity contrast, 0 (none) .. 1 (the full stored contrast). */
  cavity: number;
  /** Up to MAX_KEEP_OUT capsules kept smooth (horns, claws). */
  keepOut?: readonly DetailKeepOut[];
  /**
   * A seam between weight groups (the lip line: where the bone matching
   * `bone` hands over to the head): within `radius` figure units of it the
   * relief and cavity keep `strength` of themselves (needs the mesh; see
   * detailVertexField).
   */
  seam?: { bone: string; radius: number; strength: number };
}

/**
 * The cavity averages this, a touch over 1: the relief tilts normals off the
 * light on average, and the two together measured about 2–3% darker in
 * figure-lab and on the board.
 */
const CAVITY_GAIN = 1.03;

/** Texture size and scales per tile side (32 texels a scale). */
export const DETAIL_SIZE = 512;
export const DETAIL_CELLS = 16;
export const MAX_KEEP_OUT = 4;

/**
 * Tuned looks per sculpted model (ModelLook.detail in dinoModels.ts).
 *
 * Carnotaurus: 28 tiles × 16 cells a figure unit is a scale about .0022
 * across (mixed sizes, ±40%) on a figure about .56 tall, a little finer than
 * the T. rex's own; faint along the lip line (the jaw bone's seam). Its two
 * horns are painted keratin (capsules fitted to the horn pixels).
 */
export const DINO_DETAIL = {
  carnotaurus: {
    tile: 28,
    strength: 1.4,
    cavity: 0.7,
    seam: { bone: "jaw", radius: 0.012, strength: 0.3 },
    keepOut: [
      [0.8404, 0.7087, 0.8798, 0.6665, 0.019],
      [0.8178, 0.8511, 0.8228, 0.7761, 0.019],
    ],
  },
} satisfies Record<string, DinoDetailLook>;

// ---------------------------------------------------------------- the texture

let shared: (T.DataTexture & { __shared: true }) | null = null;
let readyResolve: () => void = () => {};
const ready = new Promise<void>((resolve) => (readyResolve = resolve));

/** Integer hash to 0..1 (deterministic, so every build is the same hide). */
function hash(x: number, y: number, s: number): number {
  let h = (x * 374761393 + y * 668265263 + s * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const smooth = (x: number, a: number, b: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const wrap = (i: number, n: number) => ((i % n) + n) % n;

/** Tileable value noise with period `p` lattice cells over the unit square. */
function periodicNoise(u: number, v: number, p: number, seed: number): number {
  const x = u * p, y = v * p;
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const w = (i: number, j: number) => hash(wrap(xi + i, p), wrap(yi + j, p), seed);
  const a = w(0, 0) + (w(1, 0) - w(0, 0)) * sx;
  const b = w(0, 1) + (w(1, 1) - w(0, 1)) * sx;
  return a + (b - a) * sy;
}

/** A cell field padded by PAD cells on every side, so lookups never wrap. */
interface Cells {
  n: number;
  /** stride of the padded grid */
  w: number;
  /** x, y (absolute cell units), size weight, random per cell */
  seeds: Float32Array;
}
const PAD = 2;

function makeCells(n: number, seed: number, sizeLo: number, sizeHi: number): Cells {
  const w = n + 2 * PAD;
  const seeds = new Float32Array(w * w * 4);
  for (let y = 0; y < w; y++)
    for (let x = 0; x < w; x++) {
      const i = wrap(x - PAD, n), j = wrap(y - PAD, n);
      const k = (x + y * w) * 4;
      seeds[k] = x - PAD + 0.12 + 0.76 * hash(i, j, seed);
      seeds[k + 1] = y - PAD + 0.12 + 0.76 * hash(i, j, seed + 1);
      seeds[k + 2] = 1 / (sizeLo + (sizeHi - sizeLo) * hash(i, j, seed + 2));
      seeds[k + 3] = hash(i, j, seed + 3);
    }
  return { n, w, seeds };
}

/**
 * Nearest two (weighted) cell distances at (u, v) on the torus: [f1, f2,
 * random of the nearest]. Multiplicative weights give bigger and smaller
 * scales with curved borders.
 */
function nearest(c: Cells, u: number, v: number, reach: number, out: Float32Array): Float32Array {
  const px = u * c.n, py = v * c.n;
  const ci = Math.floor(px), cj = Math.floor(py);
  const s = c.seeds, w = c.w;
  let f1 = 1e9, f2 = 1e9, r = 0;
  for (let y = cj - reach + PAD; y <= cj + reach + PAD; y++)
    for (let x = ci - reach + PAD, k = (x + y * w) * 4; x <= ci + reach + PAD; x++, k += 4) {
      const dx = px - s[k], dy = py - s[k + 1];
      const d = Math.sqrt(dx * dx + dy * dy) * s[k + 2];
      if (d < f1) { f2 = f1; f1 = d; r = s[k + 3]; } else if (d < f2) f2 = d;
    }
  out[0] = f1; out[1] = f2; out[2] = r;
  return out;
}

/**
 * The detail fields (tileable, S × S): `height` 0..1 — rounded scales of
 * mixed sizes with a groove between them, small granules where they part,
 * and soft skin folds with sharp creases running across them — and `tone`,
 * each scale's own brightness (about ±1).
 */
export function detailFields(S = DETAIL_SIZE, cells = DETAIL_CELLS): { height: Float32Array; tone: Float32Array } {
  return finish(detailFieldsJob(S, cells));
}

/** A job: yields between slices of work, returns the result. */
type Job<R> = Generator<void, R, void>;

function finish<R>(job: Job<R>): R {
  for (;;) {
    const step = job.next();
    if (step.done) return step.value;
  }
}

function* detailFieldsJob(S: number, cells: number): Job<{ height: Float32Array; tone: Float32Array }> {
  const big = makeCells(cells, 1, 0.6, 1.45);
  const small = makeCells(cells * 3, 21, 0.85, 1.15);
  const height = new Float32Array(S * S), tone = new Float32Array(S * S);
  const a = new Float32Array(3), b = new Float32Array(3);
  // Low-frequency fields, sampled on a coarse grid and interpolated (they are smooth).
  const G = 64, coarse = new Float32Array(G * G * 4);
  for (let y = 0; y < G; y++)
    for (let x = 0; x < G; x++) {
      const u = x / G, v = y / G, k = (x + y * G) * 4;
      coarse[k] = periodicNoise(u, v, 4, 11) * 2 - 1;
      coarse[k + 1] = periodicNoise(u, v, 8, 12) * 2 - 1;
      coarse[k + 2] = smooth(periodicNoise(u, v, 3, 13), 0.3, 0.7);
      coarse[k + 3] = smooth(periodicNoise(u, v, 5, 14), 0.4, 0.75);
    }
  const low = new Float32Array(4);
  /** The four coarse fields at (u, v), bilinear. */
  const lerpCoarse = (u: number, v: number) => {
    const x = u * G - 0.5, y = v * G - 0.5;
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const x0 = wrap(xi, G), x1 = wrap(xi + 1, G), y0 = wrap(yi, G) * G, y1 = wrap(yi + 1, G) * G;
    const k00 = (x0 + y0) * 4, k10 = (x1 + y0) * 4, k01 = (x0 + y1) * 4, k11 = (x1 + y1) * 4;
    const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
    for (let c = 0; c < 4; c++) low[c] = coarse[k00 + c] * w00 + coarse[k10 + c] * w10 + coarse[k01 + c] * w01 + coarse[k11 + c] * w11;
  };
  for (let y = 0; y < S; y++) {
    if ((y & 15) === 15) yield;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S, v = (y + 0.5) / S;
      nearest(big, u, v, 1, a);
      // Distance to the border (roughly, cell units) and to the seed: a
      // pillow, steep at the groove and round over the top.
      const edge = (a[1] - a[0]) * 0.5;
      const inside = smooth(edge, 0.01, 0.07);
      const e = Math.min(1, edge / 0.4);
      const pillow = 1 - (1 - e) * (1 - e);
      const crown = 1 - smooth(a[0], 0, 0.75);
      const scale = inside * (0.55 * pillow + 0.45 * crown) * (0.75 + 0.45 * a[2]);
      // Granules: a finer cell field, showing where the big scales part.
      nearest(small, u, v, 1, b);
      const granule = (1 - smooth(b[0], 0, 0.6)) * smooth((b[1] - b[0]) * 0.5, 0.0, 0.08) * 0.35;
      let h = Math.max(scale, granule * (1 - inside));
      // Folds: two families of wavering bands (integer frequencies, so they
      // tile), rounded ridges with a sharp crease between, faded in patches.
      lerpCoarse(u, v);
      const w1 = low[0], w2 = low[1];
      const fa = Math.sqrt(Math.abs(Math.sin((u * 2 + v * 5 + 0.35 * w1 + 0.12 * w2) * Math.PI)));
      const fb = Math.sqrt(Math.abs(Math.sin((u * 6 - v * 2 + 0.3 * w2 + 0.1 * w1) * Math.PI)));
      const ma = low[2], mb = low[3];
      const fold = 1 - Math.max(ma * (1 - fa), 0.8 * mb * (1 - fb));
      h = h * (0.45 + 0.55 * fold) + 0.25 * fold;
      height[x + y * S] = h;
      tone[x + y * S] = inside > 0.5 ? a[2] * 2 - 1 : b[2] - 0.5;
    }
  }
  let lo = Infinity, hi = -Infinity;
  for (const value of height) { lo = Math.min(lo, value); hi = Math.max(hi, value); }
  for (let i = 0; i < height.length; i++) height[i] = (height[i] - lo) / Math.max(hi - lo, 1e-6);
  return { height, tone };
}

/**
 * Packs the fields: RG the negated slope (-dh/du, -dh/dv, normalised by the
 * 98th-percentile slope so rare groove walls clip and the rest keeps its
 * precision), B the cavity / 2 (average 1 over the tile), A the height.
 */
export function packDetail(h: Float32Array, tone: Float32Array | null, S = DETAIL_SIZE): Uint8Array {
  return finish(packDetailJob(h, tone, S));
}

function* packDetailJob(h: Float32Array, tone: Float32Array | null, S: number): Job<Uint8Array> {
  const gx = new Float32Array(S * S), gy = new Float32Array(S * S);
  const mags = new Float32Array((S * S) >> 3);
  for (let y = 0; y < S; y++) {
    if ((y & 63) === 63) yield;
    const row = y * S, up = ((y + 1) % S) * S, down = ((y + S - 1) % S) * S;
    for (let x = 0; x < S; x++) {
      const i = x + row, right = x + 1 < S ? x + 1 : 0, left = x > 0 ? x - 1 : S - 1;
      gx[i] = (h[right + row] - h[left + row]) * 0.5;
      gy[i] = (h[x + up] - h[x + down]) * 0.5;
      if ((i & 7) === 0) mags[i >> 3] = Math.max(Math.abs(gx[i]), Math.abs(gy[i]));
    }
  }
  yield;
  mags.sort();
  const slope = Math.max(1e-6, mags[Math.floor(mags.length * 0.98)]);
  // Cavity: grooves and creases dark, scale tops a touch light, each scale its own tone.
  const cav = new Float32Array(S * S);
  let mean = 0;
  for (let i = 0; i < S * S; i++) {
    if ((i & 32767) === 32767) yield;
    cav[i] = (0.58 + 0.42 * smooth(h[i], 0.05, 0.75)) * (1 + 0.1 * (tone ? tone[i] : 0));
    mean += cav[i];
  }
  mean /= S * S;
  yield;
  const data = new Uint8Array(S * S * 4);
  const byte = (value: number) => Math.max(0, Math.min(255, Math.round(value * 255)));
  for (let i = 0; i < S * S; i++) {
    if ((i & 32767) === 32767) yield;
    data[i * 4] = byte(0.5 - 0.5 * Math.max(-1, Math.min(1, gx[i] / slope)));
    data[i * 4 + 1] = byte(0.5 - 0.5 * Math.max(-1, Math.min(1, gy[i] / slope)));
    data[i * 4 + 2] = byte((cav[i] / mean) * CAVITY_GAIN * 0.5);
    data[i * 4 + 3] = byte(h[i]);
  }
  return data;
}

/** Milliseconds of generation per frame when the texture is built in the background. */
const SLICE_MS = 6;

/**
 * The shared detail texture. In a browser its pixels are generated in the
 * background (about 150 ms of work, in slices of SLICE_MS between frames),
 * neutral until then (flat, cavity 1: the hide as painted), so building the
 * first figure never stalls a frame. Elsewhere (tests) it is built at once.
 */
export function dinoDetailTexture(): T.DataTexture {
  if (shared) return shared;
  const S = DETAIL_SIZE;
  const data = new Uint8Array(S * S * 4).fill(128);
  const tex = new T.DataTexture(data, S, S, T.RGBAFormat, T.UnsignedByteType);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.magFilter = T.LinearFilter;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = T.NoColorSpace;
  tex.name = "dino-model-detail";
  tex.needsUpdate = true;
  shared = Object.assign(tex, { __shared: true as const });
  const job = (function* (): Job<Uint8Array> {
    const { height, tone } = yield* detailFieldsJob(S, DETAIL_CELLS);
    return yield* packDetailJob(height, tone, S);
  })();
  const done = (pixels: Uint8Array) => {
    data.set(pixels);
    tex.needsUpdate = true;
    readyResolve();
  };
  if (typeof window === "undefined" || typeof requestAnimationFrame === "undefined") done(finish(job));
  else {
    const step = () => {
      const end = performance.now() + SLICE_MS;
      for (;;) {
        const next = job.next();
        if (next.done) return done(next.value);
        if (performance.now() > end) break;
      }
      setTimeout(step, 0);
    };
    setTimeout(step, 0);
  }
  return shared;
}

// Start the background build as soon as the app loads (the GLB models take
// longer to arrive), so the first sculpted figure already has its detail and
// a screenshot right after the board appears is not taken mid-build.
if (typeof window !== "undefined" && typeof requestAnimationFrame !== "undefined") setTimeout(dinoDetailTexture, 0);

/**
 * Resolves once the shared texture holds its pixels (it starts building on
 * first call). For tools that render a single frame (screenshots, figure-lab
 * shots with the loop stopped): a frame drawn earlier shows the painted hide.
 */
export function dinoDetailReady(): Promise<void> {
  dinoDetailTexture();
  return ready;
}

/**
 * Frees the shared texture's GPU copy (SceneEngine.dispose). The pixels stay,
 * so materials that still hold it upload it again on their next render.
 */
export function disposeDinoDetail(): void {
  shared?.dispose();
}


// ---------------------------------------------------------------- per-vertex field

/** The vertex attribute applyDinoDetail adds: the relief strength per vertex. */
export const DETAIL_ATTRIBUTE = "dinoDetail";

/**
 * The per-vertex detail field of a model mesh, from its pose at dress time
 * (figure space): `strength` per vertex (1, or the look's seam strength near
 * the seam) and `scale`, figure units per unit of the mesh's own (bind)
 * space, which turns the look's tiles per figure unit into the shader's.
 */
export function detailVertexField(mesh: T.Mesh, look: DinoDetailLook): { strength: Float32Array; scale: number } {
  const g = mesh.geometry;
  const pos = g.getAttribute("position");
  const n = pos.count;
  const strength = new Float32Array(n).fill(1);
  let top: T.Object3D = mesh;
  while (top.parent) top = top.parent;
  top.updateMatrixWorld(true);
  // Posed positions in figure space (skinned meshes through their bones).
  const P = new Float32Array(n * 3);
  const v = new T.Vector3();
  const skinned = mesh as T.SkinnedMesh;
  for (let i = 0; i < n; i++) {
    if (skinned.isSkinnedMesh) skinned.getVertexPosition(i, v);
    else v.fromBufferAttribute(pos, i);
    v.applyMatrix4(mesh.matrixWorld);
    P[i * 3] = v.x; P[i * 3 + 1] = v.y; P[i * 3 + 2] = v.z;
  }
  const index = g.getIndex();
  const tris = index ? index.count / 3 : n / 3;
  const corner = (t: number, c: number) => (index ? index.getX(t * 3 + c) : t * 3 + c);
  // Scale: the median ratio of posed to bind edge lengths.
  const ratios: number[] = [];
  const edges: [number, number][] = [];
  for (let t = 0; t < tris; t++)
    for (let c = 0; c < 3; c++) {
      const a = corner(t, c), b = corner(t, (c + 1) % 3);
      edges.push([a, b]);
      if ((t & 3) !== 0) continue;
      const bind = Math.hypot(pos.getX(a) - pos.getX(b), pos.getY(a) - pos.getY(b), pos.getZ(a) - pos.getZ(b));
      const posed = Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]);
      if (bind > 1e-9) ratios.push(posed / bind);
    }
  ratios.sort((a, b) => a - b);
  const scale = ratios[Math.floor(ratios.length / 2)] ?? 1;
  // The seam: midpoints of edges where the seam bone's weight crosses one half.
  if (look.seam && skinned.isSkinnedMesh) {
    const pattern = new RegExp(look.seam.bone, "i");
    const bones = new Set(skinned.skeleton.bones.flatMap((bone, i) => (pattern.test(bone.name) ? [i] : [])));
    const si = g.getAttribute("skinIndex"), sw = g.getAttribute("skinWeight");
    const w = new Float32Array(n);
    if (si && sw && bones.size)
      for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) if (bones.has(si.getComponent(i, c))) w[i] += sw.getComponent(i, c);
    const seam: number[] = [];
    for (const [a, b] of edges)
      if ((w[a] - 0.5) * (w[b] - 0.5) < 0) seam.push((P[a * 3] + P[b * 3]) / 2, (P[a * 3 + 1] + P[b * 3 + 1]) / 2, (P[a * 3 + 2] + P[b * 3 + 2]) / 2);
    const r = look.seam.radius, r2 = r * r;
    if (seam.length)
      for (let i = 0; i < n; i++) {
        let best = r2;
        const px = P[i * 3], py = P[i * 3 + 1], pz = P[i * 3 + 2];
        for (let k = 0; k < seam.length; k += 3) {
          const dx = px - seam[k], dy = py - seam[k + 1], dz = pz - seam[k + 2];
          const d = dx * dx + dy * dy + dz * dz;
          if (d < best) best = d;
        }
        const near = 1 - smooth(Math.sqrt(best), r * 0.35, r);
        strength[i] = 1 + (look.seam.strength - 1) * near;
      }
  }
  return { strength, scale };
}

// ---------------------------------------------------------------- the shader patch

/**
 * Fade by footprint: full relief while the detail covers fewer than FADE[0]
 * texels a screen pixel, none past FADE[1]. A scale is 32 texels wide, so the
 * relief is whole while a scale is 3.5 px or more across and gone by about
 * 1.5 px, before its highlights can sparkle (the capture close-ups, a head
 * filling a 400 px frame, are about 3–4 px a scale; the board view is far past
 * the fade). The cavity (colour only, filtered by the mips) lasts a little
 * further, to CAVITY_FADE[1].
 */
const FADE: [number, number] = [9, 22];
const CAVITY_FADE: [number, number] = [12, 30];

// Bind-space position and normal drive the mapping; the axes carry
// bind-space directions into view space after skinning (as dinoSkin does).
const VERTEX_PARS = /* glsl */ `
attribute float ${DETAIL_ATTRIBUTE};
varying float vDinoStrength;
varying vec3 vDinoP;
varying vec3 vDinoN;
varying vec3 vDinoAX;
varying vec3 vDinoAY;
varying vec3 vDinoAZ;`;

const VERTEX_MAIN = /* glsl */ `
vDinoStrength = ${DETAIL_ATTRIBUTE};
vDinoP = position;
vDinoN = normal;
{
  mat3 dinoM = normalMatrix;
  #ifdef USE_SKINNING
    dinoM = normalMatrix * mat3(skinMatrix);
  #endif
  // Directions only: the bind space may be scaled (a centimetre armature), which normalMatrix inverts.
  vDinoAX = normalize(dinoM[0]);
  vDinoAY = normalize(dinoM[1]);
  vDinoAZ = normalize(dinoM[2]);
}`;

const PARS = /* glsl */ `
uniform sampler2D uDinoDetail;
uniform vec4 uDinoDetailK;
uniform vec4 uDinoKeepSeg[${MAX_KEEP_OUT}];
uniform float uDinoKeepR[${MAX_KEEP_OUT}];
varying float vDinoStrength;
varying vec3 vDinoP;
varying vec3 vDinoN;
varying vec3 vDinoAX;
varying vec3 vDinoAY;
varying vec3 vDinoAZ;
vec3 dinoDetailGrad = vec3(0.0);
float dinoDetailFade = 0.0;`;

// Biplanar (two samples): the planes across the major and the middle axis of
// the bind normal, with explicit gradients so the derivatives stay continuous
// where the chosen planes switch. RG is the negated height slope along the
// plane's two axes; it is summed into a bind-space gradient.
const SAMPLE = /* glsl */ `
{
  // A mesh without the attribute reads 0: full strength then.
  float ddStrength = vDinoStrength > 0.0 ? vDinoStrength : 1.0;
  vec3 ddP = vDinoP * uDinoDetailK.x;
  vec3 ddN = normalize(vDinoN);
  vec3 ddA = abs(ddN);
  vec3 ddPx = dFdx(ddP), ddPy = dFdy(ddP);
  ivec3 ddMa = (ddA.x > ddA.y && ddA.x > ddA.z) ? ivec3(0, 1, 2) : (ddA.y > ddA.z) ? ivec3(1, 2, 0) : ivec3(2, 0, 1);
  ivec3 ddMi = (ddA.x < ddA.y && ddA.x < ddA.z) ? ivec3(0, 1, 2) : (ddA.y < ddA.z) ? ivec3(1, 2, 0) : ivec3(2, 0, 1);
  ivec3 ddMe = ivec3(3) - ddMi - ddMa;
  vec4 ddX = textureGrad(uDinoDetail, vec2(ddP[ddMa.y], ddP[ddMa.z]), vec2(ddPx[ddMa.y], ddPx[ddMa.z]), vec2(ddPy[ddMa.y], ddPy[ddMa.z]));
  vec4 ddY = textureGrad(uDinoDetail, vec2(ddP[ddMe.y], ddP[ddMe.z]), vec2(ddPx[ddMe.y], ddPx[ddMe.z]), vec2(ddPy[ddMe.y], ddPy[ddMe.z]));
  vec2 ddW = vec2(ddA[ddMa.x], ddA[ddMe.x]);
  ddW = clamp((ddW - 0.5773) / (1.0 - 0.5773), 0.0, 1.0);
  ddW = ddW * ddW;
  ddW /= max(ddW.x + ddW.y, 1e-5);
  // The footprint: texels per pixel, isotropic (geometric mean of the axes).
  float ddTexels = sqrt(length(ddPx) * length(ddPy)) * ${DETAIL_SIZE.toFixed(1)};
  float ddKeep = ddStrength;
  for (int i = 0; i < ${MAX_KEEP_OUT}; i++) {
    vec2 ka = uDinoKeepSeg[i].xy, kb = uDinoKeepSeg[i].zw;
    vec2 kd = kb - ka;
    float kt = clamp(dot(vNormalMapUv - ka, kd) / max(dot(kd, kd), 1e-8), 0.0, 1.0);
    float kr = uDinoKeepR[i];
    ddKeep *= kr > 0.0 ? smoothstep(kr * 0.6, kr, length(vNormalMapUv - ka - kd * kt)) : 1.0;
  }
  dinoDetailFade = ddKeep * (1.0 - smoothstep(${FADE[0].toFixed(2)}, ${FADE[1].toFixed(2)}, ddTexels));
  float ddCavFade = ddKeep * (1.0 - smoothstep(${CAVITY_FADE[0].toFixed(2)}, ${CAVITY_FADE[1].toFixed(2)}, ddTexels));
  vec3 ddG = vec3(0.0);
  vec2 sx = ddX.rg * 2.0 - 1.0, sy = ddY.rg * 2.0 - 1.0;
  ddG[ddMa.y] += sx.x * ddW.x; ddG[ddMa.z] += sx.y * ddW.x;
  ddG[ddMe.y] += sy.x * ddW.y; ddG[ddMe.z] += sy.y * ddW.y;
  dinoDetailGrad = mat3(vDinoAX, vDinoAY, vDinoAZ) * ddG;
  float ddCav = ddX.b * ddW.x + ddY.b * ddW.y;
  diffuseColor.rgb *= mix(1.0, ddCav * 2.0, uDinoDetailK.z * ddCavFade);
}`;

// After the base normal map: tilt the view-space normal by the detail
// gradient's part across the surface.
const NORMAL = /* glsl */ `
{
  vec3 ddG = dinoDetailGrad * (uDinoDetailK.y * dinoDetailFade);
  normal = normalize(normal + (ddG - normal * dot(normal, ddG)));
}`;

const MAP_ANCHOR = "#include <map_fragment>";
const NORMAL_ANCHOR = "#include <normal_fragment_maps>";
const VERTEX_ANCHOR = "#include <begin_vertex>";
const COMMON = "#include <common>";

/** The program cache key: one program for every detailed material (looks are uniforms). */
export const DETAIL_KEY = "dino-model-detail-v3";

type Shader = Parameters<T.Material["onBeforeCompile"]>[0];
export interface DetailUniforms {
  uDinoDetail: T.IUniform<T.Texture>;
  /** tiles per bind-space unit, strength, cavity, (unused) */
  uDinoDetailK: T.IUniform<T.Vector4>;
  uDinoKeepSeg: T.IUniform<T.Vector4[]>;
  uDinoKeepR: T.IUniform<number[]>;
}

/** Each detailed material's uniforms (not userData: Material.clone JSON-copies that). */
const detailUniforms = new WeakMap<T.Material, DetailUniforms>();

/** The detail uniforms of a material applyDinoDetail patched (tests, console tuning). */
export function dinoDetailUniforms(material: T.Material): DetailUniforms | undefined {
  return detailUniforms.get(material);
}

/** Rewrites a standard/physical shader pair; null when an anchor is missing. */
export function patchDetailShader(vertex: string, fragment: string): { vertex: string; fragment: string } | null {
  if (!fragment.includes(MAP_ANCHOR) || !fragment.includes(NORMAL_ANCHOR) || !fragment.includes(COMMON)) return null;
  if (!vertex.includes(COMMON) || !vertex.includes(VERTEX_ANCHOR)) return null;
  return {
    vertex: vertex.replace(COMMON, `${COMMON}\n${VERTEX_PARS}`).replace(VERTEX_ANCHOR, `${VERTEX_ANCHOR}\n${VERTEX_MAIN}`),
    fragment: fragment
      .replace(COMMON, `${COMMON}\n${PARS}`)
      .replace(MAP_ANCHOR, `${MAP_ANCHOR}\n${SAMPLE}`)
      .replace(NORMAL_ANCHOR, `${NORMAL_ANCHOR}\n${NORMAL}`),
  };
}

/** Bind-space scale per geometry (figure units per bind unit), from detailVertexField. */
const geometryScale = new WeakMap<T.BufferGeometry, number>();

/**
 * Adds the detail layer to one dressed model material (in place) and returns
 * it. A material without a tangent-space normal map (eyes, teeth) or without
 * a look is returned untouched. Any own onBeforeCompile already on the
 * material runs first and stays part of the program key.
 *
 * `mesh`, the mesh the material is dressed for, gets the per-vertex field
 * (detailVertexField) on its geometry, once per geometry, and sets the
 * bind-space scale; without it the look's tile is taken per bind unit.
 */
export function applyDinoDetail<M extends T.Material>(material: M, look: DinoDetailLook | undefined, mesh?: T.Mesh): M {
  const m = material as unknown as T.MeshStandardMaterial;
  if (!look || !m.isMeshStandardMaterial || !m.normalMap || m.normalMapType === T.ObjectSpaceNormalMap) return material;
  let scale = 1;
  if (mesh?.isMesh) {
    const g = mesh.geometry;
    if (!g.getAttribute(DETAIL_ATTRIBUTE) || !geometryScale.has(g)) {
      const field = detailVertexField(mesh, look);
      g.setAttribute(DETAIL_ATTRIBUTE, new T.BufferAttribute(field.strength, 1));
      geometryScale.set(g, field.scale);
    }
    scale = geometryScale.get(g)!;
  }
  const keep = (look.keepOut ?? []).slice(0, MAX_KEEP_OUT);
  const uniforms: DetailUniforms = {
    uDinoDetail: { value: dinoDetailTexture() },
    uDinoDetailK: { value: new T.Vector4(look.tile * scale, look.strength, look.cavity, 0) },
    uDinoKeepSeg: { value: Array.from({ length: MAX_KEEP_OUT }, (_, i) => new T.Vector4(...(keep[i]?.slice(0, 4) ?? [0, 0, 0, 0]))) },
    uDinoKeepR: { value: Array.from({ length: MAX_KEEP_OUT }, (_, i) => keep[i]?.[4] ?? 0) },
  };
  const own = Object.prototype.hasOwnProperty.call(m, "onBeforeCompile");
  const prior = own ? m.onBeforeCompile.bind(m) : null;
  const priorKey = own ? m.customProgramCacheKey() + "|" : "";
  m.onBeforeCompile = (shader: Shader, renderer: T.WebGLRenderer) => {
    prior?.(shader, renderer);
    const patched = patchDetailShader(shader.vertexShader, shader.fragmentShader);
    if (!patched) {
      console.warn("[dinoDetail] shader anchors missing; the model keeps its own hide");
      return;
    }
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = patched.vertex;
    shader.fragmentShader = patched.fragment;
  };
  m.customProgramCacheKey = () => priorKey + DETAIL_KEY;
  m.userData.chainShader = true;
  detailUniforms.set(m, uniforms);
  return material;
}
