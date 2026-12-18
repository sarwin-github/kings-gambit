import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { rope, tasselAt } from "./robeHem";

/**
 * The wizard queen, dressed as a sorceress queen: a laced corset over a
 * high-necked chemise, a long full skirt, and a cloak clasped at the throat
 * that falls from her shoulders down her back, girdled at the natural waist
 * by a gilt cord. Her figure is an athletic hourglass: shoulders about two
 * head-widths, a cinched waist (about 60% of the shoulders), full hips and a
 * defined bust.
 *
 * She used to wear the casters' scanned toga (portraits.ts dress()) under a
 * wide capelet. The toga hangs in deep diagonal folds painted into its
 * texture, so it could not be fitted: her waist was as deep as her chest, the
 * bust a lump in the drape, the capelet a shelf with the head on a collar.
 *
 * Built in the bind pose after the wizard proportion passes (every number
 * here is in the figure's final frame), before the bakes:
 *
 * - one lofted sheet of horizontal sections, from a jewel neckline hugging
 *   the base of her neck to a hem that pools a little on the floor, folds
 *   deepening down the skirt; corset, chemise and skirt are its regions;
 * - raised overlays: the corset (shaped panels, gilt rims), an
 *   embroidered band down the front of the skirt and round the hem;
 * - the cloak: an offset of the body over the shoulders, clearing the
 *   sleeves, then hanging free behind, widening to a ragged hem at the ankle;
 * - all skinned by copying the scan robe's own weights from the cloth nearest
 *   each point (so it moves in every clip as the robe did), with the legs
 *   kept off the bodice and the arms only at the points of the shoulders;
 * - the scan's cloth and the toga's arm drape are hidden (arms, hands, staff
 *   and shoes stay), the sleeves are recoloured to the gown's cloth with a
 *   gilt cuff and trimmed where they lie inside the bodice, and the toga's
 *   cord is replaced by one round the new waist;
 * - her neck is lengthened down into the neckline, so it runs into the gown
 *   from every side even as the head turns; her hair lies on the cloak.
 *
 * Flowers (anatomy/queenFlowers) are added after the colour grade.
 */

const smooth = T.MathUtils.smoothstep;
const TAU = 2 * Math.PI;
type RGB = [number, number, number];
const lin = (hex: number): RGB => {
  const c = new T.Color(hex);
  return [c.r, c.g, c.b];
};
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
// Follow the direction of the combed locks. Mipmaps soften the fine
// strands at board distance. Both queens share this linear texture.
let strands: T.DataTexture | undefined;
function hairTexture() {
  if (strands) return strands;
  const w = 512, h = 128, data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const t = y / h;
    for (let x = 0; x < w; x++) {
      const u = x + 2 * Math.sin(t * 13 + x * 0.043) + 0.8 * Math.sin(t * 24 + x * 0.1);
      const tone = 166 + 35 * Math.sin(u * 1.45) + 24 * Math.sin(u * 2.68 + t * 4)
        + 29 * Math.sin(u * 0.53 + t * 6);
      data.set([tone, tone, tone, 255], 4 * (y * w + x));
    }
  }
  strands = new T.DataTexture(data, w, h);
  strands.generateMipmaps = true;
  strands.minFilter = T.LinearMipmapLinearFilter;
  strands.magFilter = T.LinearFilter;
  strands.needsUpdate = true;
  return Object.assign(strands, { __shared: true });
}

const frac = (x: number) => x - Math.floor(x);

/** Monotone cubic through (xs ascending, ys): no overshoot between knots. */
function pchip(xs: number[], ys: number[]) {
  const n = xs.length;
  const h = xs.slice(1).map((x, i) => x - xs[i]);
  const d = h.map((hh, i) => (ys[i + 1] - ys[i]) / hh);
  const m = new Array<number>(n).fill(0);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) continue;
    const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1];
    m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
  }
  return (x: number) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const t = (x - xs[i]) / h[i], t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1];
  };
}

export function queenGown(scene: T.Object3D, white: boolean) {
  const robe = scene.getObjectByName("robes") as T.SkinnedMesh | undefined;
  const face = scene.getObjectByName("Portrait-lady") as T.Mesh | undefined;
  const tag = robe?.geometry.userData.wizard as { part: Uint8Array } | undefined;
  if (!robe?.isSkinnedMesh || !face || !tag) return;
  // Her head, crown and hair flowers (children of the portrait) a size up,
  // about the base of the neck, which stays seated in the collar: the scan
  // head made her nearly nine heads tall on her athletic frame; this makes
  // her about seven and a half, shoulders about two head-widths.
  face.scale.multiplyScalar(1.14);
  scene.updateMatrixWorld(true);
  const skeleton = robe.skeleton, bones = skeleton.bones;
  const boneIndex = (name: string) => bones.findIndex((b) => b.name === name);
  const toRoot = new T.Matrix4().copy(scene.matrixWorld).invert();
  const at = (name: string) => new T.Vector3().setFromMatrixPosition(bones[boneIndex(name)].matrixWorld).applyMatrix4(toRoot);
  const yS = (at("ArmL").y + at("ArmR").y) / 2;
  const yHip = (at("BootL").y + at("BootR").y) / 2;
  // The natural waist, two-fifths of the way from the hip joints to the
  // shoulders (about 0.61 of her height): a short-waisted, long-legged line.
  const yW = yHip + 0.42 * (yS - yHip);
  const L = yS - yW;

  // -- The neck, from the portrait (face-local, measured on the lady scan:
  // the front of the throat at z 0.046 where it meets the chest, the sides
  // at x +-0.066, the nape under her hair).
  // Seat the portrait lower, keeping the gown's neckline at its original
  // height. Hair is fitted below using the lowered scalp coordinates.
  const seat = 0.018;
  face.position.y -= seat;
  face.updateMatrixWorld(true);
  const faceToRoot = new T.Matrix4().copy(face.matrixWorld).premultiply(toRoot);
  const fromFace = (x: number, y: number, z: number) => new T.Vector3(x, y, z).applyMatrix4(faceToRoot);
  const base = fromFace(0, 0.006, -0.004);
  const top = base.y + seat;
  const neckX = Math.abs(fromFace(0.066, 0.006, -0.004).x - base.x) + 0.003;
  const neckF = fromFace(0, 0.006, 0.05).z + 0.003;
  const neckB = fromFace(0, 0.006, -0.06).z;

  // -- The figure, section by section: half-width, front and back (z) at
  // each height. Shoulders about two head-widths, sloping; a high bust; the
  // waist about 60% of the shoulders; hips nearly as wide as the shoulders,
  // with a seat; then the skirt, full to the floor.
  const knots: [number, number, number, number][] = [
    [top, neckX, neckF, neckB],
    [top - 0.009, neckX + 0.026, neckF + 0.009, neckB - 0.012],
    [yW + 1.04 * L, 0.11, 0.078, -0.072],
    [yW + 0.98 * L, 0.148, 0.082, -0.08],
    [yW + 0.9 * L, 0.168, 0.084, -0.085],
    [yW + 0.8 * L, 0.162, 0.086, -0.088],
    [yW + 0.68 * L, 0.152, 0.086, -0.088],
    [yW + 0.55 * L, 0.132, 0.083, -0.084],
    [yW + 0.4 * L, 0.114, 0.078, -0.078],
    [yW + 0.2 * L, 0.102, 0.074, -0.074],
    [yW, 0.097, 0.072, -0.074],
    [0.9 * yW, 0.132, 0.084, -0.1],
    [0.8 * yW, 0.158, 0.094, -0.122],
    [0.71 * yW, 0.168, 0.1, -0.128],
    [0.58 * yW, 0.162, 0.104, -0.122],
    [0.42 * yW, 0.158, 0.108, -0.122],
    [0.22 * yW, 0.177, 0.124, -0.145],
    [0, 0.212, 0.15, -0.185],
  ];
  knots.sort((a, b) => a[0] - b[0]);
  const ys = knots.map((k) => k[0]);
  const fX = pchip(ys, knots.map((k) => k[1])),
    fF = pchip(ys, knots.map((k) => k[2])),
    fB = pchip(ys, knots.map((k) => k[3]));

  // The bust: two rounded forms either side of the breastbone, fullest a
  // little below their middle, the cloth bridging the valley between them.
  const yBust = yW + 0.64 * L;
  const bust = (y: number, x: number) => {
    const dy = y - yBust;
    const v = Math.exp(-((dy / (dy > 0 ? 0.064 : 0.046)) ** 2));
    const ax = Math.abs(x);
    const lobe = ax > 0.062 ? Math.exp(-(((ax - 0.062) / 0.038) ** 2)) : 1 - 0.3 * (1 - ax / 0.062) ** 2;
    return 0.032 * v * lobe;
  };
  // Folds grow from the hips to the hem: a few broad, deep ones with rounded
  // crests and tighter valleys, their spacing wandering.
  const foldTop = yHip + 0.03;
  const fall = (y: number) => T.MathUtils.clamp((foldTop - y) / foldTop, 0, 1);
  const FOLD = 0.021;
  const fold = (a: number, y: number) => {
    const d = fall(y);
    if (d <= 0) return 0;
    const w = a + 0.3 * Math.sin(2 * a + 0.8) + 0.17 * Math.sin(3 * a + 2.1);
    let f = 0.72 * Math.sin(8 * w + 1.3 + 0.8 * d) + 0.28 * Math.sin(13 * w + 0.4 - 1.8 * d);
    f = f > 0 ? f : -0.7 * (-f) ** 1.35;
    return (0.0012 + FOLD * smooth(d, 0.04, 0.95)) * f * smooth(d, 0, 0.12);
  };
  const exponent = (y: number) => 2.5 - 0.4 * (1 - smooth(y, yW - 0.07, yW + 0.03));
  const surface = (y: number, a: number, inset = 0, folds = true) => {
    const X = fX(y), Zf = fF(y), Zb = fB(y), e = exponent(y);
    const s = Math.sin(a), c = Math.cos(a);
    const ux = Math.sign(s) * Math.abs(s) ** (2 / e), uz = Math.sign(c) * Math.abs(c) ** (2 / e);
    const x = X * ux;
    let z = uz * (uz >= 0 ? Zf : -Zb);
    z += bust(y, x) * smooth(c, 0.1, 0.55);
    // A short train: the back of the skirt reaches further.
    z -= 0.045 * fall(y) ** 3 * Math.max(0, -c) ** 0.6;
    const gather = smooth(y, yBust + 0.023, yBust + 0.07) * (1 - smooth(y, top - 0.024, top));
    const pleat = Math.sin(24 * a + 12 * (top - y) * Math.sin(3 * a)) + 0.4 * Math.sin(41 * a);
    const r = (folds ? fold(a, y) : 0) + 0.0023 * gather * pleat - inset;
    return new T.Vector3(x + s * r, y, z + c * r);
  };
  const outward = (y: number, a: number) => {
    const p1 = surface(y, a + 1e-3), p0 = surface(y, a - 1e-3);
    return new T.Vector3(-(p1.z - p0.z), 0, p1.x - p0.x).normalize();
  };
  /** The angle on the front at which the surface reaches x, at height y. */
  const frontAngle = (x: number, y: number) => {
    let lo = -Math.PI / 2, hi = Math.PI / 2;
    for (let k = 0; k < 22; k++) {
      const mid = (lo + hi) / 2;
      if (surface(y, mid).x < x) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  /** Is (x, y, z) inside the bodice (folds and train ignored)? */
  const inside = (x: number, y: number, z: number, margin: number) => {
    if (y > top + 0.004 || y < yHip) return false;
    const X = fX(y) - margin, e = exponent(y);
    const Z = (z >= 0 ? fF(y) + bust(y, x) : -fB(y)) - margin;
    return (Math.abs(x) / X) ** e + (Math.abs(z) / Z) ** e < 1;
  };

  // -- Skin weights: copied from the robe's cloth nearest each point.
  const rp = robe.geometry.getAttribute("position"),
    rsi = robe.geometry.getAttribute("skinIndex"),
    rsw = robe.geometry.getAttribute("skinWeight");
  const cell = 0.03;
  const grid = new Map<string, number[]>();
  for (let i = 0; i < rp.count; i += 2) {
    if (tag.part[i] !== 0) continue;
    const key = `${Math.floor(rp.getX(i) / cell)},${Math.floor(rp.getY(i) / cell)},${Math.floor(rp.getZ(i) / cell)}`;
    let list = grid.get(key);
    if (!list) grid.set(key, (list = []));
    list.push(i);
  }
  const kind = bones.map((b) =>
    /^(Boot|Knee|Foot)/.test(b.name) ? "leg" : /^Arm/.test(b.name) ? "arm" : /^(Elbow|Wrist)/.test(b.name) ? "fore" : b.name === "Head" ? "head" : "core",
  );
  const torso = boneIndex("Torso"), hips = boneIndex("Hips");
  const skinAt = (x: number, y: number, z: number, armCap = 0.75): [number[], number[]] => {
    const gx = Math.floor(x / cell), gy = Math.floor(y / cell), gz = Math.floor(z / cell);
    let near: { i: number; d: number }[] = [];
    for (let reach = 1; reach <= 4 && near.length < 8; reach++) {
      near = [];
      for (let a = -reach; a <= reach; a++)
        for (let b = -reach; b <= reach; b++)
          for (let c = -reach; c <= reach; c++)
            for (const i of grid.get(`${gx + a},${gy + b},${gz + c}`) ?? [])
              near.push({ i, d: Math.hypot(rp.getX(i) - x, rp.getY(i) - y, rp.getZ(i) - z) });
    }
    near.sort((p, q) => p.d - q.d);
    const acc = new Map<number, number>();
    for (const { i, d } of near.slice(0, 8)) {
      const f = 1 / (d + 0.006) ** 2;
      for (let j = 0; j < 4; j++) {
        const w = rsw.getComponent(i, j);
        if (w) acc.set(rsi.getComponent(i, j), (acc.get(rsi.getComponent(i, j)) ?? 0) + w * f);
      }
    }
    let total = 0;
    for (const w of acc.values()) total += w;
    if (!total) return [[y > yHip ? torso : hips, 0, 0, 0], [1, 0, 0, 0]];
    // No legs in the bodice, no forearms or head anywhere, and the arms only
    // at the points of the shoulders.
    const legs = 1 - smooth(y, yHip - 0.02, yHip + 0.08);
    const arms = armCap * smooth(Math.abs(x), 0.08, 0.14) * smooth(y, yS - 0.14, yS - 0.05);
    let armW = 0;
    for (const [b, w] of acc) if (kind[b] === "arm") armW += w / total;
    const armScale = armW > arms ? arms / armW : 1;
    let lost = 0;
    for (const [b, w] of acc) {
      const k = kind[b] === "leg" ? legs : kind[b] === "arm" ? armScale : kind[b] === "core" ? 1 : 0;
      if (k < 1) {
        lost += w * (1 - k);
        acc.set(b, w * k);
      }
    }
    const keep = y > yHip + 0.03 ? torso : hips;
    acc.set(keep, (acc.get(keep) ?? 0) + lost);
    const best = [...acc.entries()].filter((e) => e[1] > 0).sort((p, q) => q[1] - p[1]).slice(0, 4);
    const sum = best.reduce((s, e) => s + e[1], 0);
    const idx = [0, 0, 0, 0], wt = [0, 0, 0, 0];
    best.forEach(([b, w], j) => {
      idx[j] = b;
      wt[j] = w / sum;
    });
    return [idx, wt];
  };

  // -- Palette (sRGB): the white queen in ivory and pale gold, the black in
  // charcoal and old gold; gilt trim on both.
  const P = white
    ? { skirt: 0xece3cc, chemise: 0xf3ecdc, corset: 0xb98f4c, scale: 0xe2c47e, cloak: 0xc9a865, lining: 0xe9dcb4, gold: 0xd9b765, thread: 0xc9a253 }
    : { skirt: 0x2b2b32, chemise: 0x3d3c43, corset: 0x241f1b, scale: 0x7a6034, cloak: 0x4f3f25, lining: 0x2a241d, gold: 0xb8954c, thread: 0xa98744 };
  const C = Object.fromEntries(Object.entries(P).map(([k, v]) => [k, lin(v)])) as Record<keyof typeof P, RGB>;

  // The skirt: weights that vary smoothly round it (the toga's, copied
  // point by point, mixed its overlapping layers and tore the cloth). The
  // hips at the top, each leg increasingly toward the hem on its own side,
  // part of it from the shin below the knee (as the Templar queen's skirt).
  const legL = boneIndex("BootL"), legR = boneIndex("BootR"), kneeL = boneIndex("KneeL"), kneeR = boneIndex("KneeR");
  const skirtSkin = (x: number, y: number): [number[], number[]] => {
    const t = T.MathUtils.clamp((yHip + 0.06 - y) / (yHip + 0.06), 0, 1);
    const up = smooth(y, yHip + 0.06, yW + 0.01);
    const leg = 0.94 * smooth(t, 0.08, 0.7) * (1 - up);
    const shin = 0.5 * smooth(t, 0.55, 0.85);
    const share = 0.5 + 0.5 * T.MathUtils.clamp(x / 0.09, -1, 1);
    const l = leg * share, r = leg * (1 - share), body = 1 - leg;
    if (up > 0) return [[torso, hips, legL, legR], [body * up, body * (1 - up), l, r]];
    return share >= 0.5
      ? [[hips, legL, legR, kneeL], [body, l * (1 - shin), r, l * shin]]
      : [[hips, legL, legR, kneeR], [body, l, r * (1 - shin), r * shin]];
  };
  const gownSkin = (x: number, y: number, z: number) => (y > yW + 0.03 ? skinAt(x, y, z) : skirtSkin(x, y));
  /** A sheet of quads: rows x cols points, closed round or open at the sides. */
  const cloth: T.BufferGeometry[] = [];
  const sheet = (
    rows: number,
    cols: number,
    closed: boolean,
    at: (j: number, i: number) => { p: T.Vector3; c: RGB; s?: number },
    inward = false,
    armCap: number | ((x: number, y: number, z: number) => [number[], number[]]) = 0.75,
  ) => {
    const pos: number[] = [], tint: number[] = [], shade: number[] = [], idx: number[] = [];
    const W = closed ? cols : cols + 1;
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i < W; i++) {
        const { p, c, s = 1 } = at(j, i);
        pos.push(p.x, p.y, p.z);
        tint.push(...c);
        shade.push(s);
        if (j && (closed || i < cols)) {
          const a0 = (j - 1) * W + i, b0 = (j - 1) * W + ((i + 1) % W);
          if (inward) idx.push(a0, b0, a0 + W, b0, b0 + W, a0 + W);
          else idx.push(a0, a0 + W, b0, b0, a0 + W, b0 + W);
        }
      }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const n = g.getAttribute("normal"), col = new Float32Array(pos.length);
    for (let k = 0; k < pos.length / 3; k++) {
      const lit = (0.84 + 0.16 * n.getY(k)) * shade[k];
      for (let c = 0; c < 3; c++) col[3 * k + c] = tint[3 * k + c] * lit;
    }
    g.setAttribute("color", new T.BufferAttribute(col, 3));
    skinLike(g, typeof armCap === "function" ? armCap : armCap === 0.75 ? gownSkin : (x, y, z) => skinAt(x, y, z, armCap));
    cloth.push(g);
    return g;
  };
  const trims: T.BufferGeometry[] = [];
  const cloakTrims: T.BufferGeometry[] = [];
  const tube = (points: T.Vector3[], r: number, closed: boolean, list = trims) =>
    list.push(new T.TubeGeometry(new T.CatmullRomCurve3(points, closed), Math.max(8, points.length * 2), r, 6, closed));

  // -- Where the corset is: from just under the cord up to a sweetheart line
  // in front (dipping between the breasts, rising over them, falling under
  // the arms) and straight across the back.
  const sweet = (x: number) => yBust + 0.02 + 0.026 * smooth(Math.abs(x), 0, 0.062) - 0.014 * smooth(Math.abs(x), 0.08, 0.15);
  const corsetTop = (a: number) => {
    const fw = smooth(Math.cos(a), -0.25, 0.25);
    let y = yBust + 0.03;
    for (let k = 0; k < 3; k++) y = fw * sweet(surface(y, a).x) + (1 - fw) * (yBust + 0.03);
    return y;
  };
  const corsetBottom = yW - 0.008;
  // Fitted panels with narrow channels at the seams.
  const panel = (a: number, y: number) => {
    const seam = (0.5 + 0.5 * Math.cos(12 * a)) ** 8;
    const satin = 0.09 + 0.09 * Math.cos(12 * a + 0.9) + 0.06 * smooth(y, yW, yBust);
    return { seam, color: mix(C.corset, C.scale, satin + 0.23 * seam) };
  };

  // -- The gown: one sheet from the neckline to the hem.
  const ROWS = 130, COLS = 120;
  const hemAt = (a: number) => 0.003 + 0.012 * Math.max(0, Math.cos(a)) ** 2 + 0.003 * Math.sin(5 * a + 1.1);
  // The neckline rises a little behind, under the hair.
  const topAt = (a: number) => top + 0.006 * smooth(-Math.cos(a), 0, 1);
  const heightAt = (t: number, a: number) => topAt(a) + (hemAt(a) - topAt(a)) * t ** 1.25;
  const regionColor = (a: number, y: number, x: number): RGB => {
    if (y < yW - 0.004) return C.skirt;
    if (y < corsetTop(a)) return Math.abs(x) < 0.004 && Math.cos(a) > 0 ? C.thread : C.corset;
    return C.chemise;
  };
  const gown = sheet(ROWS, COLS, true, (j, i) => {
    const a = (i / COLS) * TAU, y = heightAt(j / ROWS, a), p = surface(y, a);
    const f = fold(a, y) / FOLD;
    // The chemise gathers in fine pleats under the neckline.
    const pleat = y > corsetTop(a) ? 1 - 0.06 * (0.5 + 0.5 * Math.sin(a * 70)) * smooth(y, top - 0.06, top) : 1;
    return { p, c: regionColor(a, y, p.x), s: (1 - 0.22 * Math.max(0, -f) + 0.05 * Math.max(0, f)) * pleat };
  });
  // A lining under the hem (seen from low down) and a facing inside the
  // neckline (seen from above, round the neck).
  sheet(8, COLS, true, (j, i) => {
    const a = (i / COLS) * TAU;
    return { p: surface(heightAt(j / ROWS, a), a, 0.003), c: C.chemise, s: 0.5 };
  }, true);
  const liningFrom = 0.62;
  sheet(36, COLS, true, (j, i) => {
    const a = (i / COLS) * TAU, t = liningFrom + ((1 - liningFrom) * j) / 36;
    return { p: surface(heightAt(t, a), a, 0.0045), c: C.skirt, s: 0.5 };
  }, true);

  // -- The corset, raised a little over the gown: fish-scale panels with a
  // gilt busk down the front.
  sheet(64, 168, true, (j, i) => {
    const a = (i / 168) * TAU, y0 = corsetTop(a), y = corsetBottom + ((y0 - corsetBottom) * j) / 64;
    const { seam, color } = panel(a, y);
    const p = surface(y, a).addScaledVector(outward(y, a), 0.0036 - 0.0017 * seam);
    const busk = Math.abs(p.x) < 0.0045 && Math.cos(a) > 0;
    return { p, c: busk ? C.thread : color };
  }, true); // lofted upward: flip the winding to face out
  // Its gilt edges: the sweetheart line, and the lower edge under the cord.
  tube(Array.from({ length: 192 }, (_, i) => {
    const a = (i / 192) * TAU, y = corsetTop(a);
    return surface(y, a).addScaledVector(outward(y, a), 0.0032);
  }), 0.0026, true);

  // -- Embroidered bands: down the front of the skirt and round the hem, a
  // chain of gold lozenges between gilt rules.
  const lozenge = (along: number, across: number): RGB => {
    // across: -1..1; along: in motif units.
    const rule = smooth(Math.abs(across), 0.68, 0.8);
    const fu = Math.abs(frac(along) - 0.5) * 2, fv = Math.abs(across) / 0.62;
    const diamond = 1 - smooth(fu + fv, 0.7, 0.9);
    const dot = 1 - smooth(Math.hypot(fu, fv), 0.18, 0.28);
    const ground = mix(C.skirt, C.thread, 0.25);
    return mix(mix(ground, C.thread, diamond * (1 - dot * 0.6)), C.gold, Math.max(rule, 0));
  };
  const bandW = 0.017, bandTop = yW - 0.012, hemBand = 0.034;
  sheet(110, 8, false, (j, i) => {
    const y = bandTop - ((bandTop - 0.02 - hemBand) * j) / 110, across = (i / 8) * 2 - 1;
    const a = frontAngle(across * bandW, y);
    return { p: surface(y, a).addScaledVector(outward(y, a), 0.0016), c: lozenge(y / 0.022, across) };
  });
  sheet(8, 216, true, (j, i) => {
    const a = (i / 216) * TAU, y = hemAt(a) + 0.004 + (hemBand * j) / 8;
    return { p: surface(y, a).addScaledVector(outward(y, a), 0.0016), c: lozenge((a / TAU) * 72, (j / 8) * 2 - 1) };
  }, true);
  // Gilt at the neckline and the hem.
  const ringAt = (y: (a: number) => number, push: number, n = 160) =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * TAU, h = y(a);
      return surface(h, a).addScaledVector(outward(h, a), push);
    });
  tube(ringAt((a) => topAt(a) - 0.002, 0.0015), 0.0042, true);
  tube(ringAt((a) => hemAt(a) + 0.003, 0.0015, 220), 0.0032, true);

  // -- The cloak, clasped at the throat. Over the shoulders it lies on the
  // body, clearing the heads of the sleeves; from the shoulder blades it
  // hangs free, widening to a ragged hem just above the ankles. Its front
  // edges run from the clasp over the tops of the shoulders to behind the
  // arms, so the corset and skirt show in front.
  const sleeves = scene.getObjectByName("Sleeves") as T.SkinnedMesh | undefined;
  // Fuller arms: each ring of the sleeves (anatomy/sleeves: per arm an outer
  // shell then its lining, 61 rings of 41 points from the shoulder to the
  // bell) widened about its centre, most round the deltoid and upper arm.
  if (sleeves) {
    const p = sleeves.geometry.getAttribute("position");
    const RING = 41, RINGS = 61;
    if (p.count % (RING * RINGS) === 0)
      for (let r = 0; r < p.count / RING; r++) {
        const i0 = r * RING, ring = r % RINGS;
        const c = new T.Vector3();
        for (let k = 0; k < RING; k++) c.add(new T.Vector3().fromBufferAttribute(p, i0 + k));
        c.divideScalar(RING);
        const f = 1.06 + 0.18 * (1 - smooth(ring, 4, 34)) * smooth(ring, 0, 3) + 0.04 * smooth(ring, 0, 3);
        for (let k = 0; k < RING; k++) {
          const q = new T.Vector3().fromBufferAttribute(p, i0 + k).sub(c).multiplyScalar(f).add(c);
          p.setXYZ(i0 + k, q.x, q.y, q.z);
        }
      }
    p.needsUpdate = true;
    sleeves.geometry.computeVertexNormals();
    sleeves.geometry.computeBoundingSphere();
  }
  // Where the sleeves' heads stand behind the shoulders (in the bind pose
  // the arms reach out and up; their forearms are not near the cloak): the
  // depth behind her of the sleeve cloth, by height and x.
  const sleeveBack = new Map<string, number>();
  const sbKey = (y: number, x: number) => `${Math.round(y / 0.012)},${Math.round(x / 0.012)}`;
  if (sleeves) {
    const p = sleeves.geometry.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (y < yS - 0.16 || Math.hypot(x, z) > 0.22) continue;
      const k = sbKey(y, x);
      sleeveBack.set(k, Math.max(sleeveBack.get(k) ?? -1, -z));
    }
  }
  const sleeveDepth = (x: number, y: number) => {
    let d = -1;
    for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) d = Math.max(d, sleeveBack.get(sbKey(y + dy * 0.012, x + dx * 0.012)) ?? -1);
    return d;
  };
  /** How far behind her (-z) her back is at (x, y); 0 beside her. */
  const backDepth = (x: number, y: number) => {
    const X = fX(y);
    if (Math.abs(x) >= X) return 0;
    const e = exponent(y);
    return -fB(y) * (1 - (Math.abs(x) / X) ** e) ** (1 / e) + 0.045 * fall(y) ** 3;
  };

  // -- The cloak: a cape pinned along the tops of her shoulders and round
  // the nape, chained to a clasp at her throat. It hangs straight down
  // behind her as a panel narrower than her shoulders and hips, so her
  // shoulders, the taper of her back and the swell of her hips show either
  // side of it. In depth it falls as cloth does: over the shoulder blades,
  // straight across the hollow of her waist to her seat, then down over the
  // skirt to a ragged hem above the ankles, in soft folds that deepen as it
  // falls.
  const cloakTop = top + 0.004;
  /** The ridge of the shoulder at |x|: where her section is just that wide. */
  const ridge = (x: number) => {
    if (x <= fX(top) + 0.004) return cloakTop;
    let lo = yS - 0.1, hi = top;
    for (let k = 0; k < 24; k++) {
      const mid = (lo + hi) / 2;
      if (fX(mid) > x + 0.004) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  const CR = 96, CC = 72;
  // Wide across the shoulder blades, gathered in to the small of her back
  // under the girdle (narrower than her waist, so its curve shows either
  // side), flaring again over her seat and down to the hem.
  const capeW = (y: number) =>
    y >= yW
      ? 0.07 + 0.074 * smooth(y, yW + 0.01, yS - 0.04)
      : 0.07 + 0.07 * smooth(yW - y, 0, yW - yHip + 0.06) + 0.06 * smooth(yHip - y, 0, yHip);
  const cloakHem = (u: number) => 0.075 + 0.01 * Math.max(0, Math.sin(u * 37 + 0.7) * 0.7 + Math.sin(u * 83 + 2.1) * 0.4) - 0.03 * smooth(Math.abs(u - 0.5), 0.3, 0.5);
  const armL = boneIndex("ArmL"), armR = boneIndex("ArmR");
  const cloakSkin = (x: number, y: number): [number[], number[]] => {
    // Below the girdle it moves with the skirt it lies on, so a striding
    // leg never pushes the skirt out through it.
    if (y < yW) return skirtSkin(x, y);
    // A little of the arm only at the pinned corners on the shoulders.
    const arm = 0.2 * smooth(Math.abs(x), 0.09, 0.125) * smooth(y, yS - 0.04, yS + 0.01);
    return [[torso, x > 0 ? armL : armR, 0, 0], [1 - arm, arm, 0, 0]];
  };
  // Each column hangs at a fixed x (from the shoulder seam down), u = 0 on
  // her left (+x), u = 1 on her right.
  const colX = (u: number, y: number) => (1 - 2 * u) * capeW(y);
  const heights: number[][] = [], depth: number[][] = [];
  for (let i = 0; i <= CC; i++) {
    const u = i / CC, x0 = colX(u, yS - 0.02), yTop = ridge(Math.abs(x0)), yHem = cloakHem(u);
    const hc: number[] = [], need: number[] = [];
    for (let j = 0; j <= CR; j++) {
      const y = yTop + (yHem - yTop) * (j / CR) ** 1.08, x = colX(u, y);
      hc.push(y);
      // Clear the body, the skirt's deepest folds and the sleeve heads.
      let d = backDepth(x, y) + 0.007 + 1.6 * FOLD * smooth(fall(y), 0, 0.3);
      const sd = sleeveDepth(x, y);
      if (sd > 0) d = Math.max(d, sd + 0.006);
      need.push(j ? d : Math.max(0, d - 0.01));
    }
    // Down her back the girdle holds it to her, so it follows the curve of
    // her back into the waist; below, hanging cloth draws in toward her only
    // slowly, and above anything that stands out below (the seat, the skirt)
    // it leans out to meet it, bridging the hollow between.
    const dc = need.slice();
    const held = (y: number) => (y > yW - 0.03 ? 1.2 : 0.18);
    for (let j = 1; j <= CR; j++) dc[j] = Math.max(dc[j], dc[j - 1] - held(hc[j]) * (hc[j - 1] - hc[j]));
    for (let j = CR - 1; j > 0; j--) dc[j] = Math.max(dc[j], dc[j + 1] - (hc[j] > yW - 0.01 ? 1.4 : 0.4) * (hc[j] - hc[j + 1]));
    heights.push(hc);
    depth.push(dc);
  }
  // Smooth across the panel, so it hangs as one cloth.
  const smoothed = depth.map((col, i) =>
    col.map((_, j) => {
      let s = 0, n = 0;
      for (let k = -3; k <= 3; k++) {
        s += depth[T.MathUtils.clamp(i + k, 0, CC)][j];
        n++;
      }
      return Math.max(s / n, depth[i][j] - 0.002);
    }),
  );
  // Its folds: few and shallow over her back, gathered at the waist, then
  // fanning out below it, uneven in spacing and depth, wandering a little as
  // they fall, with soft rounded crests.
  const foldAt = (u: number, y: number) => {
    const d = smooth(yW - y, 0, yW);
    const w = u * 3.3 + 0.32 * Math.sin(u * 6.3 + 1.3) + 0.14 * Math.sin(u * 11.7 + 0.4) + (0.1 + 0.12 * d) * Math.sin(y * 6.5 + u * 4.1) + 0.05 * Math.sin(y * 17 + u * 9);
    const f = Math.sin(TAU * w) * (0.55 + 0.45 * Math.sin(u * 8.3 + 2.2 + y * 2.5) ** 2) + 0.18 * Math.sin(TAU * 2.3 * w + 0.7 + y * 3);
    return f > 0 ? f : -0.8 * (-f) ** 1.15;
  };
  const cloakPts: T.Vector3[][] = [];
  for (let i = 0; i <= CC; i++) {
    const u = i / CC, column: T.Vector3[] = [];
    for (let j = 0; j <= CR; j++) {
      const y = heights[i][j], f = foldAt(u, y);
      // A few soft ones over her back, none where the girdle gathers it,
      // then deepening toward the hem.
      const drop = y > yW ? 0.3 * smooth(yS - 0.08 - y, 0, 0.12) * smooth(y - yW, 0, 0.1) : 0.15 + 0.85 * smooth(yW - y, 0, 0.7 * yW);
      const amp = 0.012 * drop + 0.003 * smooth(y, yW, yW + 0.09) * smooth(yS - y, 0, 0.06);
      // The edges turn in a little toward her, as a hanging edge does.
      const edge = Math.abs(1 - 2 * u), curl = 0.006 * smooth(edge, 0.8, 1) * smooth(yS - y, 0, 0.15);
      const x = colX(u, y) * (1 + 0.04 * drop * f);
      column.push(new T.Vector3(x, y, -(smoothed[i][j] + amp * (f + 1) - curl)));
    }
    cloakPts.push(column);
  }
  // How far behind her (-z) the cape lies, by height and x.
  const bk = (y: number, x: number) => Math.round(y / 0.01) * 1000 + Math.round(x / 0.01);
  const capeMap = new Map<number, number>();
  for (const column of cloakPts)
    for (const q of column) {
      const k = bk(q.y, q.x);
      capeMap.set(k, Math.max(capeMap.get(k) ?? -1, -q.z));
    }
  const cloakFold = (i: number, j: number) => {
    const y = heights[i][j], f = foldAt(i / CC, y);
    return 1 - 0.22 * Math.max(0, -f) * smooth(yW + 0.1 - y, 0, 0.4) + 0.04 * Math.max(0, f);
  };
  sheet(CR, CC, false, (j, i) => ({ p: cloakPts[i][j], c: C.cloak, s: cloakFold(i, j) }), false, cloakSkin);
  sheet(CR, CC, false, (j, i) => {
    const p = cloakPts[i][j];
    return { p: new T.Vector3(p.x, p.y, p.z + 0.0035), c: C.lining, s: 0.62 };
  }, true, cloakSkin);
  // Gilt down both edges, along the shoulders and the hem.
  tube(cloakPts[0], 0.003, false, cloakTrims);
  tube(cloakPts[CC], 0.003, false, cloakTrims);
  tube(cloakPts.map((c) => c[CR]), 0.0028, false, cloakTrims);
  tube(cloakPts.map((c) => c[0]), 0.0032, false, cloakTrims);
  // The clasp: a gold ring at the throat, chained over her collarbones to
  // the cape's pinned corners.
  const claspY = top - 0.016;
  const clasp = surface(claspY, 0).add(new T.Vector3(0, 0, 0.009));
  trims.push(new T.TorusGeometry(0.0105, 0.0028, 8, 28).translate(clasp.x, clasp.y, clasp.z));
  for (const corner of [cloakPts[0][0], cloakPts[CC][0]]) {
    const side = Math.sign(corner.x) || 1, pts: T.Vector3[] = [corner.clone()];
    const a0 = side * (Math.PI / 2 - 0.25);
    for (let k = 1; k <= 6; k++) {
      const t = k / 7, y = corner.y + (claspY - corner.y) * t - 0.012 * Math.sin(Math.PI * t), a = a0 + (side * 0.16 - a0) * t;
      pts.push(surface(y, a).addScaledVector(outward(y, a), 0.004));
    }
    pts.push(clasp.clone().add(new T.Vector3(side * 0.0105, 0, 0)));
    tube(pts, 0.0017, false);
  }

  // -- One cloth mesh and one gilt mesh.
  const merged = mergeGeometries(cloth);
  if (!merged) return;
  const clothMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  clothMat.userData.portrait = true;
  const gownMesh = new T.SkinnedMesh(merged, clothMat);
  gownMesh.name = "QueenGown";
  // Its cloak hangs close over the skirt: bake a softer shadow under it.
  gownMesh.userData.occlusion = 0.55;
  scene.add(gownMesh);
  gownMesh.bind(skeleton, robe.bindMatrix);
  void gown;
  const prep = (list: T.BufferGeometry[], skin: (x: number, y: number, z: number) => [number[], number[]]) =>
    list.map((g) => {
      g.deleteAttribute("uv");
      const out = g.index ? g : g.toNonIndexed();
      skinLike(out, skin);
      return out;
    });
  const trimGeo = mergeGeometries([...prep(trims, (x, y, z) => (y > yW + 0.03 ? skinAt(x, y, z, 0.3) : skirtSkin(x, y))), ...prep(cloakTrims, cloakSkin)]);
  if (trimGeo) {
    const gold = new T.MeshStandardMaterial({ color: P.gold, metalness: 0.75, roughness: 0.4 });
    gold.userData.portrait = true;
    const trim = new T.SkinnedMesh(trimGeo, gold);
    // "Regalia*": the edge bake leaves thin gilt as cast.
    trim.name = "RegaliaGownTrim";
    scene.add(trim);
    trim.bind(skeleton, robe.bindMatrix);
  }

  // -- Hide the scan's cloth, and the toga's drape that hung from her staff
  // arm (marked as arm, below the shoulders in the bind pose): her arms,
  // hands, staff and feet stay.
  {
    const raw = robe.geometry.index!.array, keep: number[] = [];
    const drape = (i: number) => tag.part[i] === 1 && rp.getY(i) > 0.4 && rp.getY(i) < 0.9 && Math.abs(rp.getX(i)) > 0.12;
    // Her legs and bare feet, which would show through the fitted skirt
    // (the shoes, in RegaliaCord, stay).
    const shin = (i: number) => tag.part[i] === 1 && rp.getY(i) < yHip + 0.05 && Math.abs(rp.getX(i)) < 0.2;
    for (let j = 0; j < raw.length; j += 3) {
      const ids = [raw[j], raw[j + 1], raw[j + 2]];
      const clothN = ids.filter((i) => tag.part[i] === 0).length;
      if (clothN < 2 && !ids.some(drape) && !ids.every((i) => tag.part[i] === 0 || shin(i))) keep.push(...ids);
    }
    robe.geometry.setIndex(keep);
  }
  // The sleeves: the gown's cloth, lined in the cloak's gold, with an
  // embroidered cuff; trimmed where their heads lie inside the bodice.
  if (sleeves) {
    const g = sleeves.geometry, p = g.getAttribute("position"), raw = g.index!.array, keep: number[] = [];
    const hidden = Uint8Array.from({ length: p.count }, (_, i) => (inside(p.getX(i), p.getY(i), p.getZ(i), 0.0015) ? 1 : 0));
    for (let j = 0; j < raw.length; j += 3)
      if (!(hidden[raw[j]] && hidden[raw[j + 1]] && hidden[raw[j + 2]])) keep.push(raw[j], raw[j + 1], raw[j + 2]);
    g.setIndex(keep);
    // Layout (anatomy/sleeves): per arm an outer shell then its lining, each
    // 61 rings of 41 points from the shoulder to the bell.
    const RING = 41, SHELL = 61 * RING;
    const col = g.getAttribute("color");
    if (p.count % SHELL === 0) {
      for (let i = 0; i < p.count; i++) {
        const shell = Math.floor(i / SHELL), ring = Math.floor((i % SHELL) / RING);
        const lit = col.getX(i) / (shell % 2 ? 0.62 : 1.1);
        const c = shell % 2 ? C.lining : ring >= 56 ? lozenge(((i % RING) / (RING - 1)) * 12, ((ring - 56) / 4) * 2 - 1) : C.skirt;
        col.setXYZ(i, c[0] * lit, c[1] * lit, c[2] * lit);
      }
      col.needsUpdate = true;
    }
    g.deleteAttribute("uv");
    const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, side: T.DoubleSide });
    mat.userData.portrait = true;
    sleeves.material = mat;
    sleeves.name = "QueenSleeves";
  }

  // -- The girdle: the toga's cord (anatomy/robeHem) is replaced by a gilt
  // cord tied round the new waist, knotted front left, its tasselled ends
  // hanging down the skirt. The shoes it shares a mesh with stay.
  const kit = scene.getObjectByName("RegaliaCord") as T.SkinnedMesh | undefined;
  let knot = new T.Vector3();
  if (kit) {
    const old = kit.geometry, op = old.getAttribute("position"), raw = old.index!.array, keep: number[] = [];
    for (let j = 0; j < raw.length; j += 3)
      if (Math.max(op.getY(raw[j]), op.getY(raw[j + 1]), op.getY(raw[j + 2])) < 0.1) keep.push(raw[j], raw[j + 1], raw[j + 2]);
    old.setIndex(keep);
    // Her shoes, tucked under the hem: narrower, and short in the heel so a
    // trailing foot does not show behind the skirt.
    {
      const shoe = (side: number) => {
        const c = new T.Vector3(), n = { k: 0 };
        for (let i = 0; i < op.count; i++)
          if (op.getY(i) < 0.1 && Math.sign(op.getX(i)) === side) {
            c.x += op.getX(i);
            c.z += op.getZ(i);
            n.k++;
          }
        return n.k ? c.divideScalar(n.k) : c;
      };
      const centres = { [1]: shoe(1), [-1]: shoe(-1) } as Record<number, T.Vector3>;
      for (let i = 0; i < op.count; i++) {
        if (op.getY(i) >= 0.1) continue;
        const c = centres[Math.sign(op.getX(i)) || 1];
        const dz = op.getZ(i) - c.z;
        op.setX(i, c.x + (op.getX(i) - c.x) * 0.85);
        op.setZ(i, c.z + dz * (dz < 0 ? 0.6 : 0.92));
      }
      op.needsUpdate = true;
      old.computeVertexNormals();
    }
    const cordR = 0.0058, yC = yW + 0.001, cordColor = C.gold;
    const loop = Array.from({ length: 120 }, (_, k) => {
      const a = (k / 120) * TAU;
      const p = surface(yC, a).addScaledVector(outward(yC, a), cordR * 0.8 + 0.0022).add(new T.Vector3(0, 0.0012 * Math.sin(3 * a), 0));
      // Behind, it girdles the cape too, holding it in to her back.
      let cape = -1;
      for (const dx of [-0.01, 0, 0.01]) cape = Math.max(cape, capeMap.get(bk(yC, p.x + dx)) ?? -1);
      if (cape > 0 && p.z < 0) p.z = Math.min(p.z, -(cape + cordR * 0.9 + 0.001));
      return p;
    });
    const parts: T.BufferGeometry[] = [rope(new T.CatmullRomCurve3(loop, true), 240, cordR, true, cordColor, 70)];
    const ka = 0.42;
    knot = surface(yC - 0.002, ka).addScaledVector(outward(yC, ka), cordR * 1.7 + 0.0022);
    const lump = new T.SphereGeometry(0.011, 14, 10).scale(1.15, 0.95, 0.75).rotateY(ka).translate(knot.x, knot.y, knot.z);
    parts.push(paint(lump, cordColor, 0.92));
    const bow = new T.TorusGeometry(0.0095, 0.0039, 6, 20).rotateY(ka + 0.4).rotateZ(0.5).translate(knot.x - 0.004, knot.y + 0.006, knot.z + 0.002);
    parts.push(paint(bow, cordColor, 0.85));
    for (const [drift, length, tassel] of [[-0.01, 0.25, 0.044], [0.016, 0.22, 0.04]] as const) {
      const pts: T.Vector3[] = [];
      const steps = 28;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const x = knot.x + drift * smooth(t, 0, 0.6) + 0.004 * Math.sin(5 * t);
        const y = knot.y - 0.008 - length * t;
        // Bridge the folds: a cord hangs over hollows, not into them.
        let z = -Infinity;
        for (let d = -0.02; d <= 0.02; d += 0.005) z = Math.max(z, surface(y, frontAngle(x + d, y)).z);
        pts.push(new T.Vector3(x, y, Math.max(z + 0.0062 + 0.003 * (1 - t), k === 0 ? knot.z : -Infinity)));
      }
      pts[0].copy(knot).add(new T.Vector3(0, -0.004, 0.002));
      parts.push(rope(new T.CatmullRomCurve3(pts), 80, 0.0044, false, cordColor, 60));
      parts.push(tasselAt(pts[pts.length - 1], tassel, cordColor));
    }
    const cordGeo = mergeGeometries(parts.map((g) => {
      if (!g.getAttribute("normal")) g.computeVertexNormals();
      return g;
    }));
    if (cordGeo) {
      skinLike(cordGeo, gownSkin);
      const joined = mergeGeometries([old, keepAttributes(cordGeo, old)]);
      if (joined) {
        old.dispose();
        kit.geometry = joined;
      }
    }
  }

  // -- Her neck runs down into the neckline: the portrait's throat is cut
  // just below the jaw, so stretch it down inside the gown, enough that a
  // turn or tilt of the head never opens a gap at the collar.
  {
    const g = face.geometry, p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const neck = (1 - smooth(Math.abs(x), 0.06, 0.085)) * smooth(z, -0.09, -0.06);
      if (neck <= 0 || y > 0.03) continue;
      p.setY(i, y - 0.04 * neck * (1 - smooth(y, -0.005, 0.03)));
    }
    p.needsUpdate = true;
    g.computeBoundingBox();
    g.computeBoundingSphere();
  }
  // -- Her long hair: wizards.ts sculpts it as thin flat locks from the crown.
  // In their place one continuous mass that grows from her scalp: it covers
  // the back of her head from the crown (under the circlet) round to behind
  // her ears, falls from the fullest curve of the skull past the nape, and
  // lies over her shoulder blades and down her back in a few broad, rounded
  // sections that merge above and part below, swaying in shallow S-curves,
  // each ending in a soft rounded tip of its own length.
  const hair = scene.getObjectByName("Livery") as T.SkinnedMesh | undefined;
  if (hair) {
    const v = new T.Vector3();
    // The head as the scan has it (face, scan hair and all), as a radius
    // about its centre by direction: theta down from the top, alpha round
    // from straight behind her (+ toward her left, +x).
    const fp = face.geometry.getAttribute("position");
    const hb = new T.Box3();
    for (let i = 0; i < fp.count; i++) {
      v.fromBufferAttribute(fp, i).applyMatrix4(faceToRoot);
      if (v.y > top + 0.07) hb.expandByPoint(v);
    }
    const C = hb.getCenter(new T.Vector3());
    C.y = hb.max.y - 0.5 * (hb.max.x - hb.min.x);
    // Tuck the short scan hair under the longer locks below the ears.
    // The portrait geometry is shared with other armies.
    face.geometry = face.geometry.clone();
    const baseHair = face.geometry.getAttribute("position");
    const toFace = faceToRoot.clone().invert();
    for (let i = 0; i < baseHair.count; i++) {
      v.fromBufferAttribute(baseHair, i).applyMatrix4(faceToRoot);
      const lower = smooth(C.y - v.y, 0.008, 0.085);
      const rear = smooth(C.z - v.z, -0.006, 0.028);
      const tuck = lower * rear;
      v.x = C.x + (v.x - C.x) * (1 - 0.34 * tuck);
      v.z += (C.z - v.z) * 0.32 * tuck;
      v.applyMatrix4(toFace);
      baseHair.setXYZ(i, v.x, v.y, v.z);
    }
    const NT = 48, NA = 72;
    const rad = new Float32Array(NT * NA).fill(-1);
    const binT = (th: number) => T.MathUtils.clamp(Math.floor((th / Math.PI) * NT), 0, NT - 1);
    const binA = (al: number) => ((Math.floor(((al + Math.PI) / TAU) * NA) % NA) + NA) % NA;
    for (let i = 0; i < fp.count; i++) {
      v.fromBufferAttribute(fp, i).applyMatrix4(faceToRoot).sub(C);
      const r = v.length();
      const k = binT(Math.acos(T.MathUtils.clamp(v.y / r, -1, 1))) * NA + binA(Math.atan2(v.x, -v.z));
      rad[k] = Math.max(rad[k], r);
    }
    // Fill the gaps, then soften: a scalp, not a scan's every lump.
    for (let pass = 0; pass < 6; pass++) {
      const next = rad.slice();
      for (let a = 0; a < NT; a++)
        for (let b = 0; b < NA; b++) {
          let s = 0, n = 0, m = -1;
          for (let da = -1; da <= 1; da++)
            for (let db = -1; db <= 1; db++) {
              const aa = a + da;
              if (aa < 0 || aa >= NT) continue;
              const r = rad[aa * NA + ((b + db + NA) % NA)];
              if (r > 0) {
                s += r;
                n++;
                m = Math.max(m, r);
              }
            }
          if (n) next[a * NA + b] = pass < 3 && rad[a * NA + b] < 0 ? s / n : 0.5 * m + 0.5 * (s / n);
        }
      rad.set(next);
    }
    const headR = (th: number, al: number) => {
      // Bilinear over the bins.
      const ft = T.MathUtils.clamp((th / Math.PI) * NT - 0.5, 0, NT - 1.001), fa = ((al + Math.PI) / TAU) * NA - 0.5;
      const t0 = Math.floor(ft), a0 = Math.floor(fa), wt = ft - t0, wa = fa - a0;
      const g = (t: number, a: number) => Math.max(0, rad[Math.min(NT - 1, t) * NA + (((a % NA) + NA) % NA)]);
      return (g(t0, a0) * (1 - wa) + g(t0, a0 + 1) * wa) * (1 - wt) + (g(t0 + 1, a0) * (1 - wa) + g(t0 + 1, a0 + 1) * wa) * wt;
    };
    const dirOf = (th: number, al: number) => new T.Vector3(Math.sin(th) * Math.sin(al), Math.cos(th), -Math.sin(th) * Math.cos(al));
    // What the falling hair lies on: her head, the cape and her body.
    const capeBehind = (x: number, y: number) => {
      let d = -1;
      for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) d = Math.max(d, capeMap.get(bk(y + dy * 0.01, x + dx * 0.01)) ?? -1);
      return d;
    };
    const solid = (p: T.Vector3) => {
      if (p.y > top) {
        const q = p.clone().sub(C), r = q.length();
        if (r < headR(Math.acos(T.MathUtils.clamp(q.y / r, -1, 1)), Math.atan2(q.x, -q.z)) + 0.002) return true;
      }
      if (inside(p.x, p.y, p.z, -0.006)) return true;
      // (Not the sleeves: it falls behind her shoulders, inside their puff.)
      const cb = capeBehind(p.x, p.y);
      return cb > 0 && -p.z < cb + 0.005;
    };
    const K = 8, aHead = 1.24, aLow = 0.68;
    const sec = (u: number) => ((u + 1) / 2) * K;
    const hash = (n: number) => {
      const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
      return s - Math.floor(s);
    };
    /** How far a point at u lies between sections (1 on a parting). */
    const parting = (u: number) => {
      const f = sec(u) % 1;
      return Math.exp(-((Math.min(f, 1 - f) / 0.17) ** 2));
    };
    const tipY = (u: number) => {
      const s = sec(u), f = s % 1, n = Math.min(K - 1, Math.floor(s));
      const lobe = Math.sin(Math.PI * f) ** 0.4;
      return 0.922 + 0.095 * u * u + 0.009 * Math.sin(11 * u) - (0.009 + 0.021 * hash(n + 3)) * lobe - 0.006 * lobe * Math.sin(TAU * 2 * f + 6 * hash(n));
    };
    const NC = 104, NR = 84;
    type Row = { p: T.Vector3; out: T.Vector3; hang: number };
    const columns: Row[][] = [];
    for (let i = 0; i <= NC; i++) {
      const u = (i / NC) * 2 - 1, al = u * aHead;
      const path: Row[] = [];
      // Over the skull, from the crown down to its fullest curve.
      const th0 = 1.05 + 0.17 * u * u;
      let best = -1;
      for (let k = 0; k <= 60; k++) {
        const th = th0 + (2.3 - th0) * (k / 60), d = dirOf(th, al);
        // Bury the roots and temple edges in the scanned hairline.
        const tuck = Math.max(1 - smooth(th - th0, 0, 0.38), smooth(Math.abs(u), 0.8, 1));
        const p = C.clone().addScaledVector(d, headR(th, al) + 0.0025 - 0.019 * tuck);
        const rho = Math.hypot(p.x - C.x, p.z - C.z);
        if (th > 1.25 && rho < best - 0.002) break;
        best = Math.max(best, rho);
        path.push({ p, out: d, hang: 0 });
      }
      // Then it falls: past the nape, over the shoulders and down her back,
      // its sides drawn round behind her.
      const start = path[path.length - 1].p, yTip = tipY(u);
      const ys: number[] = [], als: number[] = [], need: number[] = [];
      for (let y = start.y - 0.004; y > yTip; y -= 0.004) {
        const hang = start.y - y;
        const a = al + (u * aLow - al) * smooth(hang, 0, 0.092) + 0.06 * Math.sin(hang / 0.075 + 2.1 * sec(u)) * smooth(hang, 0, 0.08);
        const d = new T.Vector3(Math.sin(a), 0, -Math.cos(a));
        const o = new T.Vector3(C.x, y, C.z);
        let r = 0.26;
        while (r > 0.01 && !solid(o.clone().addScaledVector(d, r))) r -= 0.008;
        r += 0.008;
        while (r > 0.01 && !solid(o.clone().addScaledVector(d, r))) r -= 0.001;
        ys.push(y);
        als.push(a);
        // Blend the outer locks into the portrait's existing temple hair
        // until they clear the neck and fan out over the cloak.
        const temple = smooth(Math.abs(u), 0.65, 1) * smooth(y, top, top + 0.075);
        need.push(r + 0.004 - 0.023 * temple);
      }
      const rho0 = Math.hypot(start.x - C.x, start.z - C.z), rawNeed = need.slice();
      // Hanging hair: below the skull it curves in toward her nape and back
      // as it falls, and leans out a little above what stands out below it
      // (the shoulder blades), bridging the hollow between.
      for (let j = 0; j < need.length; j++) need[j] = Math.max(need[j], (j ? need[j - 1] : rho0) - 0.45 * 0.004);
      for (let j = need.length - 2; j >= 0; j--) need[j] = Math.max(need[j], need[j + 1] - 0.55 * 0.004);
      // And never juts out from the head as a brim.
      for (let j = 0; j < need.length; j++) need[j] = Math.min(need[j], Math.max(rawNeed[j], rho0 + 0.5 * (start.y - ys[j])));
      const dHead = path[path.length - 1].out.clone();
      for (let j = 0; j < need.length; j++) {
        const d = new T.Vector3(Math.sin(als[j]), 0, -Math.cos(als[j])), hang = start.y - ys[j];
        const out = dHead.clone().lerp(d, smooth(hang, 0, 0.07)).normalize();
        path.push({ p: new T.Vector3(C.x, ys[j], C.z).addScaledVector(d, need[j]), out, hang });
      }
      // Even rows along its length.
      const len = [0];
      for (let k = 1; k < path.length; k++) len.push(len[k - 1] + path[k].p.distanceTo(path[k - 1].p));
      const total = len[len.length - 1], col: Row[] = [];
      let k = 0;
      for (let j = 0; j <= NR; j++) {
        const s = (j / NR) * total;
        while (k < path.length - 2 && len[k + 1] < s) k++;
        const w = T.MathUtils.clamp((s - len[k]) / Math.max(1e-6, len[k + 1] - len[k]), 0, 1);
        const a = path[k], b = path[k + 1];
        col.push({ p: a.p.clone().lerp(b.p, w), out: a.out.clone().lerp(b.out, w).normalize(), hang: a.hang + (b.hang - a.hang) * w });
      }
      columns.push(col);
    }
    // Across the columns, soften any kinks the obstacles left.
    for (let pass = 0; pass < 2; pass++)
      for (let j = 0; j <= NR; j++) {
        const row = columns.map((c) => c[j].p.clone());
        for (let i = 1; i < NC; i++) columns[i][j].p.copy(row[i - 1]).add(row[i + 1]).multiplyScalar(0.25).addScaledVector(row[i], 0.5);
      }

    const thick = (u: number, t: number, hang: number) => {
      const crown = smooth(t, 0, 0.06);
      // On her head it thins away to nothing at its sides, into the scan's
      // own hair round her temples, leaving no edge.
      const edge = 1 - (1 - 0.35 * smooth(hang, 0, 0.12)) * smooth(Math.abs(u), 0.55, 1);
      const tip = t < 0.8 ? 1 : Math.sqrt(Math.max(0, 1 - ((t - 0.8) / 0.2) ** 2));
      const body = 0.0075 + 0.0065 * smooth(hang, 0, 0.1) - 0.003 * smooth(hang, 0.15, 0.3);
      // Each section rounded across, the partings between them deepening
      // as they fall.
      const f = sec(u) % 1, deep = 0.22 + 0.42 * smooth(hang, 0.02, 0.16);
      const part = 1 - deep * Math.cos(Math.PI * f) ** 4;
      return body * crown * edge * (0.12 + 0.88 * tip) * part;
    };
    const root = lin(0x4a3023), mid = lin(0x633d29), ends = lin(0x815338), gloss = lin(0xb08463);
    const headI = boneIndex("Head");
    const pos: number[] = [], col: number[] = [], si: number[] = [], sw: number[] = [], idx: number[] = [];
    const put = (p: T.Vector3, c: RGB, y: number) => {
      pos.push(p.x, p.y, p.z);
      col.push(c[0], c[1], c[2]);
      const wH = smooth(y, top + 0.02, top + 0.08);
      si.push(headI, torso, 0, 0);
      sw.push(wH, 1 - wH, 0, 0);
      return pos.length / 3 - 1;
    };
    const shade = (u: number, t: number, hang: number, outer: boolean): RGB => {
      const tone = t < 0.3 ? root.map((r, n) => r + (mid[n] - r) * smooth(t, 0, 0.3)) : mid.map((m, n) => m + (ends[n] - m) * smooth(t, 0.3, 1));
      // Strands along its length, a little wavy.
      const strand = 0.94 + 0.2 * Math.sin(u * 157 + 3.1 * t + 0.6 * Math.sin(t * 9)) + 0.06 * Math.sin(u * 61 + 1.3 + 7 * t) + 0.04 * Math.sin(u * 389 + 11 * t);
      // Shadow down the partings, deepening as they part.
      const shadow = 1 - (0.15 + 0.4 * smooth(hang, 0.02, 0.18)) * parting(u);
      // The sheen: a soft band across the crown of the head and one where
      // each section rolls over her shoulders, broken by the strands.
      const broken = 0.55 + 0.45 * Math.sin(u * 113 + 2.3 * Math.sin(u * 17));
      const band =
        0.3 * Math.exp(-(((t - 0.13 - 0.02 * Math.sin(u * 5)) / 0.045) ** 2)) +
        0.18 * Math.exp(-(((hang - 0.085 - 0.02 * Math.sin(sec(u) * 2.7)) / 0.035) ** 2)) * (1 - parting(u));
      const lift = outer ? band * broken : 0;
      const k = (outer ? 1 : 0.55) * strand * shadow;
      return [tone[0] * k + gloss[0] * lift * 0.4, tone[1] * k + gloss[1] * lift * 0.4, tone[2] * k + gloss[2] * lift * 0.4];
    };
    const H = NR + 1;
    const hairUV: number[] = [];
    const outerId: number[] = [], innerId: number[] = [];
    for (const outer of [true, false])
      for (let i = 0; i <= NC; i++) {
        const u = (i / NC) * 2 - 1;
        for (let j = 0; j <= NR; j++) {
          const r = columns[i][j], t = j / NR;
          // (The underside sits a little in, so the two never touch.)
          const p = r.p.clone().addScaledVector(r.out, outer ? thick(u, t, r.hang) : -0.0012);
          // Pull in the sides at the nape, then let the locks drift
          // across the cape. Move both surfaces together to preserve volume.
          const drop = C.y - p.y;
          const flow = smooth(drop, 0.008, 0.104);
          const taper = 1 - 0.09 * flow * (1 - smooth(drop, 0.14, 0.23));
          // The scan includes flared hair at the jaw. Follow the skull
          // instead of treating those flared tips as part of the head.
          const radial = Math.hypot(p.x - C.x, p.z - C.z);
          const bound = 0.105 + 0.019 * smooth(drop, 0.09, 0.215);
          const excess = Math.max(0, radial - bound) * (1 - smooth(drop, 0.145, 0.225));
          p.x -= r.out.x * excess;
          p.z -= r.out.z * excess;
          p.x = C.x + (p.x - C.x) * taper + flow * (0.006 * Math.sin(36 * r.hang + u * 4) + 0.003 * Math.sin(11 * u + t * 14));
          hairUV.push(i / NC, t);
          (outer ? outerId : innerId).push(put(p, shade(u, t, r.hang, outer), p.y));
        }
      }
    const at = (ids: number[], i: number, j: number) => ids[i * H + j];
    for (let i = 0; i < NC; i++)
      for (let j = 0; j < NR; j++) {
        // Outer faces away from her; inner toward her.
        const a = at(outerId, i, j), b = at(outerId, i + 1, j), c = at(outerId, i, j + 1), d = at(outerId, i + 1, j + 1);
        idx.push(a, c, b, b, c, d);
        const e = at(innerId, i, j), f = at(innerId, i + 1, j), g = at(innerId, i, j + 1), h = at(innerId, i + 1, j + 1);
        idx.push(e, f, g, f, h, g);
      }
    // Close its tips.
    for (let i = 0; i < NC; i++) {
      const a = at(outerId, i, NR), b = at(outerId, i + 1, NR), e = at(innerId, i, NR), f = at(innerId, i + 1, NR);
      idx.push(a, b, e, b, f, e);
    }
    // Close its two side edges where it hangs free (on her head they thin
    // away into her hair).
    for (const i of [0, NC])
      for (let j = 0; j < NR; j++) {
        if (columns[i][j].hang < 0.03) continue;
        const a = at(outerId, i, j), c = at(outerId, i, j + 1), e = at(innerId, i, j), g = at(innerId, i, j + 1);
        if (i === 0) idx.push(a, e, c, c, e, g);
        else idx.push(a, c, e, c, g, e);
      }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new T.Float32BufferAttribute(col, 3));
    g.setAttribute("skinIndex", new T.Uint16BufferAttribute(si, 4));
    g.setAttribute("skinWeight", new T.Float32BufferAttribute(sw, 4));
    g.setIndex(idx);
    g.computeVertexNormals();
    // Its colours as cast, for queenFlowers to undo the edge bake's rims.
    // Install UVs after the cloth grading pass, which uses U as a fabric ID.
    g.userData.hairUV = Float32Array.from(hairUV);
    g.userData.queenHair = Float32Array.from(col);
    hair.geometry.dispose();
    hair.geometry = g;
    const mat = new T.MeshStandardMaterial({ vertexColors: true, map: hairTexture(), bumpMap: hairTexture(), bumpScale: 0.00045, roughness: 0.68, metalness: 0 });
    mat.userData.portrait = true;
    hair.material = mat;
  }
  gownMesh.userData.queen = { knot: knot.toArray(), clasp: clasp.toArray() };
  scene.updateMatrixWorld(true);
}

/** Give a plain geometry a flat vertex colour, dropping its UVs. */
function paint(g: T.BufferGeometry, color: RGB, shade = 1) {
  g.deleteAttribute("uv");
  const n = g.getAttribute("position").count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set([color[0] * shade, color[1] * shade, color[2] * shade], 3 * i);
  g.setAttribute("color", new T.BufferAttribute(c, 3));
  return g;
}

function skinLike(g: T.BufferGeometry, skinAt: (x: number, y: number, z: number) => [number[], number[]]) {
  const p = g.getAttribute("position");
  const si = new Uint16Array(p.count * 4), sw = new Float32Array(p.count * 4);
  for (let i = 0; i < p.count; i++) {
    const [idx, wt] = skinAt(p.getX(i), p.getY(i), p.getZ(i));
    si.set(idx, 4 * i);
    sw.set(wt, 4 * i);
  }
  g.setAttribute("skinIndex", new T.BufferAttribute(si, 4));
  g.setAttribute("skinWeight", new T.BufferAttribute(sw, 4));
}

/** Keep only (and match the array types of) the attributes `like` has. */
function keepAttributes(g: T.BufferGeometry, like: T.BufferGeometry) {
  for (const name of Object.keys(g.attributes)) if (!like.getAttribute(name)) g.deleteAttribute(name);
  for (const [name, attr] of Object.entries(like.attributes)) {
    const mine = g.getAttribute(name);
    if (!mine) continue;
    const Ctor = (attr.array as unknown as { constructor: new (n: number) => Float32Array }).constructor;
    const out = new Ctor(mine.count * attr.itemSize);
    for (let i = 0; i < mine.count; i++) for (let c = 0; c < attr.itemSize; c++) out[i * attr.itemSize + c] = mine.getComponent(i, c);
    g.setAttribute(name, new T.BufferAttribute(out, attr.itemSize, attr.normalized));
  }
  return g;
}
