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
 * - raised overlays: the corset (fish-scale panels, gilt rims), an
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
  scene.updateMatrixWorld(true);
  const skeleton = robe.skeleton, bones = skeleton.bones;
  const boneIndex = (name: string) => bones.findIndex((b) => b.name === name);
  const toRoot = new T.Matrix4().copy(scene.matrixWorld).invert();
  const at = (name: string) => new T.Vector3().setFromMatrixPosition(bones[boneIndex(name)].matrixWorld).applyMatrix4(toRoot);
  const yS = (at("ArmL").y + at("ArmR").y) / 2;
  const yHip = (at("BootL").y + at("BootR").y) / 2;
  // The natural waist: a third of the way from the hip joints to the shoulders.
  const yW = yHip + 0.34 * (yS - yHip);
  const L = yS - yW;

  // -- The neck, from the portrait (face-local, measured on the lady scan:
  // the front of the throat at z 0.046 where it meets the chest, the sides
  // at x +-0.066, the nape under her hair).
  const faceToRoot = new T.Matrix4().copy(face.matrixWorld).premultiply(toRoot);
  const fromFace = (x: number, y: number, z: number) => new T.Vector3(x, y, z).applyMatrix4(faceToRoot);
  const base = fromFace(0, 0.006, -0.004);
  const top = base.y;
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
    [yW + 1.04 * L, 0.128, 0.078, -0.072],
    [yW + 0.98 * L, 0.158, 0.082, -0.08],
    [yW + 0.9 * L, 0.168, 0.084, -0.085],
    [yW + 0.8 * L, 0.162, 0.086, -0.088],
    [yW + 0.68 * L, 0.152, 0.086, -0.088],
    [yW + 0.55 * L, 0.138, 0.084, -0.085],
    [yW + 0.4 * L, 0.118, 0.079, -0.079],
    [yW + 0.2 * L, 0.106, 0.075, -0.075],
    [yW, 0.101, 0.073, -0.075],
    [0.9 * yW, 0.132, 0.084, -0.1],
    [0.8 * yW, 0.158, 0.094, -0.122],
    [0.71 * yW, 0.168, 0.1, -0.128],
    [0.58 * yW, 0.162, 0.104, -0.122],
    [0.42 * yW, 0.158, 0.108, -0.122],
    [0.22 * yW, 0.175, 0.124, -0.138],
    [0, 0.205, 0.15, -0.165],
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
    const v = Math.exp(-((dy / (dy > 0 ? 0.055 : 0.034)) ** 2));
    const ax = Math.abs(x);
    const lobe = ax > 0.062 ? Math.exp(-(((ax - 0.062) / 0.038) ** 2)) : 1 - 0.3 * (1 - ax / 0.062) ** 2;
    return 0.046 * v * lobe;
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
    z -= 0.035 * fall(y) ** 3 * Math.max(0, -c);
    const r = (folds ? fold(a, y) : 0) - inset;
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
  const fishScale = (a: number, y: number): RGB => {
    const v = y / 0.0085, row = Math.floor(v);
    const u = (a / TAU) * 64 + 0.5 * (row & 1);
    const fu = frac(u) - 0.5, fv = frac(v);
    const rim = smooth(Math.hypot(fu, (fv - 0.62) * 1.15), 0.36, 0.5);
    return mix(C.corset.map((c) => c * (0.82 + 0.3 * fv)) as RGB, C.scale, 0.65 * rim);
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
    const p = surface(y, a).addScaledVector(outward(y, a), 0.0022);
    const busk = Math.abs(p.x) < 0.0045 && Math.cos(a) > 0;
    return { p, c: busk ? C.thread : fishScale(a, y) };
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
  const envelope = new Map<string, number>();
  const envKey = (y: number, phi: number) => `${Math.round(y / 0.012)},${Math.round(phi / 0.08)}`;
  if (sleeves) {
    const p = sleeves.geometry.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const r = Math.hypot(x, z);
      // Only the heads of the sleeves: in the bind pose the arms reach out
      // and up, and their forearms are not under the cloak.
      if (y < yS - 0.16 || r > 0.2) continue;
      const k = envKey(y, Math.atan2(x, z));
      envelope.set(k, Math.max(envelope.get(k) ?? 0, r));
    }
  }
  const sleeveR = (y: number, phi: number) => {
    let r = 0;
    for (const dy of [-1, 0, 1]) for (const dp of [-1, 0, 1]) r = Math.max(r, envelope.get(envKey(y + dy * 0.012, phi + dp * 0.08)) ?? 0);
    return r;
  };
  const cloakTop = top + 0.003, armpit = yS - 0.085;
  const edgeAngle = (y: number) =>
    y > armpit ? 0.5 + 1.72 * smooth((cloakTop - y) / (cloakTop - armpit), 0.08, 1) : 2.22 + 0.08 * (1 - y / armpit);
  // The cloak is one hanging cloth: weights that vary smoothly across it (the
  // robe's own, copied point by point, tore it into strips). The body above
  // the waist, the hips below, the legs a little toward the hem (each its
  // own side), and the arms a little at the points of the shoulders.
  const armL = boneIndex("ArmL"), armR = boneIndex("ArmR");
  const cloakSkin = (x: number, y: number): [number[], number[]] => {
    const up = smooth(y, yHip + 0.06, yW);
    const leg = 0.45 * smooth(yHip - y, 0, yHip);
    const share = 0.5 + 0.5 * T.MathUtils.clamp(x / 0.1, -1, 1);
    const arm = 0.25 * smooth(Math.abs(x), 0.09, 0.15) * smooth(y, yS - 0.12, yS - 0.04);
    const core = 1 - arm, low = core * (1 - up);
    if (up >= 1) return [[torso, x > 0 ? armL : armR, 0, 0], [core, arm, 0, 0]];
    return [[torso, hips, legL, legR], [core * up, low * (1 - leg), low * leg * share, low * leg * (1 - share)]];
  };
  const CR = 96, CC = 84;
  const cloakHem = (u: number) => 0.07 + 0.012 * Math.max(0, Math.sin(u * 37 + 0.7) * 0.7 + Math.sin(u * 83 + 2.1) * 0.4) + 0.04 * (1 - smooth(Math.abs(u - 0.5), 0.25, 0.5));
  const cloakY = (v: number, u: number) => cloakTop + (cloakHem(u) - cloakTop) * v ** 1.12;
  // The radius the cloth needs at each point (clear of the body, the
  // skirt's folds and the sleeve heads), smoothed across the cloak so it
  // hangs as one cloth: a hollow between two folds of need is bridged.
  const need: number[][] = [], dirs: T.Vector2[][] = [], heights: number[][] = [];
  for (let i = 0; i <= CC; i++) {
    const u = i / CC, nc: number[] = [], dc: T.Vector2[] = [], hc: number[] = [];
    for (let j = 0; j <= CR; j++) {
      const y = cloakY(j / CR, u), e = edgeAngle(y), a = e + u * (TAU - 2 * e);
      const b = surface(y, a, 0, false), phi = Math.atan2(b.x, b.z);
      nc.push(Math.max(Math.hypot(b.x, b.z) + 0.008 + 1.6 * FOLD * smooth(fall(y), 0, 0.3), sleeveR(y, phi) + 0.009));
      dc.push(new T.Vector2(Math.sin(phi), Math.cos(phi)));
      hc.push(y);
    }
    need.push(nc);
    dirs.push(dc);
    heights.push(hc);
  }
  const blur = (grid: number[][], reach: number, maxFirst: boolean) =>
    grid.map((col, i) =>
      col.map((_, j) => {
        let s = 0, m = 0, n = 0;
        for (let k = -reach; k <= reach; k++) {
          const v = grid[T.MathUtils.clamp(i + k, 0, CC)][j];
          s += v;
          m = Math.max(m, v);
          n++;
        }
        return maxFirst ? m : s / n;
      }),
    );
  let R = blur(blur(need, 5, true), 7, false);
  // Hanging cloth falls nearly straight: down each column it may draw in
  // only slowly.
  R = R.map((col, i) => {
    const out: number[] = [];
    col.forEach((r, j) => out.push(j ? Math.max(r, out[j - 1] - 0.36 * (heights[i][j - 1] - heights[i][j])) : r));
    return out;
  });
  R = blur(R, 4, false);
  const cloakPts: T.Vector3[][] = [];
  for (let i = 0; i <= CC; i++) {
    const u = i / CC, column: T.Vector3[] = [];
    // Soft folds, deepening as it falls; a little fuller toward the hem.
    const w = u * 6 + 0.45 * Math.sin(u * 7 + 1.3) + 0.2 * Math.sin(u * 13 + 0.4);
    let f = Math.sin(TAU * w);
    f = f > 0 ? f : -0.7 * (-f) ** 1.3;
    for (let j = 0; j <= CR; j++) {
      const y = heights[i][j], drop = smooth(yS - 0.05 - y, 0, yS);
      const r = R[i][j] + 0.014 * drop * drop + (0.0015 + 0.013 * drop) * (f + 1);
      column.push(new T.Vector3(dirs[i][j].x * r, y, dirs[i][j].y * r));
    }
    cloakPts.push(column);
  }
  const cloakFold = (i: number, j: number) => {
    const u = i / CC, w = u * 6 + 0.45 * Math.sin(u * 7 + 1.3) + 0.2 * Math.sin(u * 13 + 0.4), f = Math.sin(TAU * w);
    return 1 - 0.2 * Math.max(0, -f) * smooth(j / CR, 0.1, 0.6);
  };
  sheet(CR, CC, false, (j, i) => ({ p: cloakPts[i][j], c: C.cloak, s: cloakFold(i, j) }), false, cloakSkin);
  sheet(CR, CC, false, (j, i) => {
    const p = cloakPts[i][j], r = Math.hypot(p.x, p.z);
    return { p: new T.Vector3((p.x / r) * (r - 0.0035), p.y, (p.z / r) * (r - 0.0035)), c: C.lining, s: 0.62 };
  }, true, cloakSkin);
  // Gilt down both front edges, round the collar and along the hem.
  tube(cloakPts[0], 0.003, false, cloakTrims);
  tube(cloakPts[CC], 0.003, false, cloakTrims);
  tube(cloakPts.map((c) => c[CR]), 0.0028, false, cloakTrims);
  tube(cloakPts.map((c) => c[0]), 0.0032, false, cloakTrims);
  // The clasp: a gold ring at the throat, chained to the cloak's corners.
  const claspY = top - 0.016;
  const clasp = surface(claspY, 0).add(new T.Vector3(0, 0, 0.009));
  trims.push(new T.TorusGeometry(0.0105, 0.0028, 8, 28).translate(clasp.x, clasp.y, clasp.z));
  for (const corner of [cloakPts[0][2], cloakPts[CC][2]]) {
    const side = Math.sign(corner.x) || 1;
    const end = clasp.clone().add(new T.Vector3(side * 0.0105, 0, 0));
    const mid = corner.clone().lerp(end, 0.5).add(new T.Vector3(0, -0.006, 0.004));
    tube([corner, mid, end], 0.0017, false);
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
    const cordR = 0.0058, yC = yW + 0.001, cordColor = C.gold;
    const loop = Array.from({ length: 120 }, (_, k) => {
      const a = (k / 120) * TAU;
      return surface(yC, a).addScaledVector(outward(yC, a), cordR * 0.8 + 0.0022).add(new T.Vector3(0, 0.0012 * Math.sin(3 * a), 0));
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
  // -- Her long hair (wizards.ts, laid where the capelet was) lies on the
  // cloak: each lock is moved in or out as a whole, keeping its fall.
  const hair = scene.getObjectByName("Livery") as T.SkinnedMesh | undefined;
  if (hair) {
    const cloakR = new Map<string, number>();
    const key = (y: number, phi: number) => `${Math.round(y / 0.025)},${Math.round(phi / 0.2)}`;
    for (const column of cloakPts)
      for (const q of column) {
        const k = key(q.y, Math.atan2(q.x, q.z));
        cloakR.set(k, Math.max(cloakR.get(k) ?? 0, Math.hypot(q.x, q.z)));
      }
    const outside = (y: number, phi: number) => {
      let r = 0;
      for (const dy of [-1, 0, 1]) for (const dp of [-1, 0, 1]) r = Math.max(r, cloakR.get(key(y + dy * 0.025, phi + dp * 0.2)) ?? 0);
      return r;
    };
    const p = hair.geometry.getAttribute("position");
    // The locks fanned out over the old capelet to the points of the
    // shoulders: gather them in behind her back.
    // Gathered behind: narrower below the nape, and the outer locks, which
    // wrapped forward over the capelet, drawn back off the shoulders.
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const k = 1 - smooth(y, top - 0.06, top + 0.05);
      if (k <= 0) continue;
      const b = Math.min(1, Math.abs(x) / 0.14);
      p.setX(i, x * (1 - 0.42 * k));
      p.setZ(i, z - k * b * b * 0.09);
    }
    const gapAt = new Map<string, number>();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (y > top + 0.03 || y < 0.3) continue;
      const phi = Math.atan2(x, z), r0 = outside(y, phi);
      if (!r0) continue;
      const k = key(y, phi);
      gapAt.set(k, Math.min(gapAt.get(k) ?? Infinity, Math.hypot(x, z) - r0));
    }
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (y > top + 0.03 || y < 0.3) continue;
      const d = gapAt.get(key(y, Math.atan2(x, z)));
      if (d === undefined) continue;
      const k = 1 - smooth(y, top - 0.02, top + 0.03);
      const shift = k * (d - 0.004) * (d > 0 ? 0.85 : 1);
      const rv = Math.hypot(x, z), r = rv - shift;
      p.setXYZ(i, (x / rv) * r, y, (z / rv) * r);
    }
    p.needsUpdate = true;
    hair.geometry.computeVertexNormals();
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
