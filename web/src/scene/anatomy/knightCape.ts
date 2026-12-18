import * as T from "three";
import type { Tools } from "../templar";

type Add = Tools["add"];

/**
 * The Templar rook's mantle: a heavy wool cape hung across the back of the
 * shoulders, behind the pauldrons, falling in uneven folds to just above the
 * heels, with a brass-corded hem and the order's red cross between the
 * shoulder blades.
 *
 * The top tucks under the gorget and the pauldrons, so it reads as hung from
 * the armour. The lower folds share a rig with the lining and cord.
 * Fitted to the rook's plate as
 * built in templar.ts: cuirass back at z -0.185 (y 0.74), fauld back at
 * z -0.21 (y 0.4), pauldrons r 0.124 at x +-0.365, y 0.775.
 */
export function knightCape(add: Add, white: boolean, rank: "r" | "p" | "n" = "r") {
  const pawn = rank !== "r";
  const fabric = (g: T.BufferGeometry, color: number) => {
    g.userData.mantle = true;
    add(g, color, 0, 0, 0);
  };
  const cloth = white ? 0xf1e8d2 : 0x23232a,
    lining = white ? 0xb3ac99 : 0x41414a,
    cord = 0x9a7749,
    red = 0x7d1d1d;
  const smooth = T.MathUtils.smoothstep;
  const top = pawn ? 0.84 : 0.935,
    hem = rank === "n" ? 0.178 : pawn ? 0.148 : 0.1;
  // The rook's mantle is pinned at the nape under the gorget and runs down
  // over the shoulders to corners caught under the pauldrons (y 0.805),
  // where a cord across the chest holds them: no straight edge across the back.
  // (The pawn's dips to his shoulder tops too: level, it hung like a towel on a rail.)
  const shoulder = (u: number) => top - (pawn ? 0.08 : 0.13) * u * u;
  // The rook's back plate, centre line (templar.ts breast rings, gorget and
  // fauld), [y, z]: the mantle lies on it down to the waist.
  const plate = [
    [0.1, -0.179], [0.3, -0.197], [0.42, -0.212], [0.5, -0.209], [0.58, -0.198],
    [0.66, -0.18], [0.74, -0.187], [0.8, -0.183], [0.87, -0.178], [0.95, -0.17],
  ];
  const back = (y: number) => {
    let k = 0;
    while (k < plate.length - 2 && plate[k + 1][0] < y) k++;
    const [y0, z0] = plate[k], [y1, z1] = plate[k + 1];
    return z0 + (z1 - z0) * T.MathUtils.clamp((y - y0) / (y1 - y0), 0, 1);
  };
  // t runs 0 (shoulders) to 1 (hem); u runs -1 to 1 across the back.
  // Compression folds under the two fastenings, with shorter creases
  // between them. Each ridge dissolves into a broader fold as it descends.
  const ridge = (distance: number, radius: number) => Math.exp(-((distance / radius) ** 2));
  const wrinkles = (t: number, u: number) => {
    const drop = t + 0.024 * Math.sin(4 * u + 2 * t);
    const shoulderFold = drop + 0.19 * u * u;
    const yoke = 0.011 * ridge(shoulderFold - 0.195, 0.028)
      + 0.007 * ridge(shoulderFold - 0.27 + 0.04 * u, 0.022);
    const side = Math.abs(u);
    const pull = 0.014 * ridge(side - 0.82 + 1.22 * drop, 0.042 + 0.15 * t)
      + 0.009 * ridge(side - 0.95 + 0.66 * drop, 0.045 + 0.09 * t);
    const waist = ridge(drop - 0.48, 0.19) * smooth(side, 0.12, 0.8)
      * (0.011 * ridge(drop - 0.61 + 0.24 * side, 0.036)
        + 0.008 * ridge(drop - 0.7 + 0.29 * side, 0.026));
    return smooth(t, 0, 0.08) * ((yoke + pull) * (1 - smooth(t, 0.22, 0.54)) + waist);
  };
  const point = (t: number, u: number, inset: number) => {
    // Hung from the collar: the top edge runs up under the gorget at the
    // nape and dips at the corners, which tuck in under the pauldrons.
    const yTop = shoulder(u);
    const y = yTop + (hem - yTop) * t;
    const width = (0.3 - 0.03 * smooth(t, 0, 0.15) + 0.085 * smooth(t, 0.05, 1)) * (pawn ? 0.81 : 1);
    // Hugs the back plate, falls straight off the shoulder blades, then
    // away from the legs.
    // The mail shirt is deepest at y=0.71. Start inside the collar, turn
    // over the shirt, then clear the belt and the trailing foot.
    const centre = pawn
      ? -0.176 + 0.101 * (1 - Math.min(1, t / 0.17)) ** 3 + 0.023 * smooth(t, 0.2, 0.39)
        - 0.078 * smooth(t, 0.41, 0.95)
      : (() => {
          // On the plate (tucked under the gorget's lip at the top), then
          // flaring from the waist only enough to clear the fauld and stride.
          const yc = top + (hem - top) * t;
          return back(yc) - 0.004 - 0.008 * smooth(t, 0, 0.06) - 0.095 * smooth(0.52 - yc, 0, 0.42);
        })();
    // The edges wrap forward round the body, most at the shoulders (the
    // rook's top corners come right over the shoulder tops).
    // The pawn's top corners come forward over the shoulders, under the
    // pauldrons: a straight edge across the back read as a board.
    const wrap = pawn
      ? 0.1 - 0.012 * smooth(t, 0, 0.1) - 0.059 * smooth(t, 0.11, 0.68)
      : 0.07 - 0.02 * t + 0.13 * (1 - smooth(t, 0, 0.14));
    // Heavy wool: uneven folds that deepen toward the hem, billowing outward
    // only, so they never dip into the plate beneath.
    // The rook's folds fan out from the nape, drift as they fall and are
    // gathered into small pleats where the cloth is pinned.
    const fan = pawn ? (rank === "n" ? -1.25 : 1.15) * t * Math.sin(2.7 * u + 0.8) : 1.6 * t * (0.6 + 0.4 * Math.sin(2.3 * u + 0.7));
    // Few, broad folds in heavy wool (the rook's broader still).
    const f1 = pawn ? 7.3 : 4.7, f2 = pawn ? 12.1 : 7.9;
    const wave = 0.55 * Math.sin(f1 * u + 0.4 + fan) + 0.3 * Math.sin(f2 * u + 2.1 - 0.7 * fan) + 0.15 * Math.sin(3.1 * u + 1);
    const gather = pawn ? 0 : 0.007 * (1 - smooth(t, 0, 0.28)) * (0.5 + 0.5 * Math.sin(15 * u + 0.8)) ** 2 * (1 - 0.6 * u * u);
    // Long ridges drift independently and split as the wool unfurls.
    const pleats = smooth(t, 0.08, 0.78) * (
      0.82 * ridge(u + 0.72 - 0.19 * t - 0.045 * Math.sin(7 * t), 0.1 + 0.045 * t)
      + ridge(u + 0.27 + 0.14 * t - 0.04 * Math.sin(5 * t), 0.084 + 0.102 * t)
      + 0.74 * ridge(u - 0.08 - 0.08 * Math.sin(4 * t), 0.075 + 0.042 * t)
      + 1.12 * ridge(u - 0.63 + 0.24 * t + 0.09 * Math.sin(6 * t), 0.115 + 0.04 * t)
      + 0.75 * ridge(u - 0.86 + 0.12 * t, 0.084 + 0.04 * t)
    );
    const fold = (0.006 + (pawn ? 0.030 : 0.05) * t ** 1.1) * (0.5 + 0.5 * wave) + gather
      + (pawn ? 0.027 : 0.044) * pleats;
    // An uneven hem: heavy wool never hangs level.
    const sag = 0.01 * t ** 4 * wave + t ** 4 * (0.025 * u * u + 0.014 * Math.sin(5 * u + 1.3) - 0.009 * pleats);
    // Wrinkles: fine creases running down the wool and drifting as they
    // fall, and shallow drag folds fanning from the shoulders. Outward only.
    const crease = (0.5 + 0.5 * Math.sin(31 * u + 6 * t + 1.4 * Math.sin(9 * u + 4 * t))) ** 3;
    const fine = (0.5 + 0.5 * Math.sin(67 * u - 11 * t + 2.1 * Math.sin(5 * u))) ** 4;
    const drag = (0.5 + 0.5 * Math.sin(22 * (u * u) - 18 * t + 1.3)) ** 3 * (1 - smooth(t, 0.1, 0.45));
    // Kept faint: fine ridges at full strength read as brushed fur, or a
    // horse's tail, rather than wool.
    const wrinkle = 0.0014 * crease * (0.3 + 0.7 * smooth(t, 0.05, 0.8)) + 0.0004 * fine + 0.003 * drag
      + 0.78 * wrinkles(t, u) + 0.0025 * smooth(t, 0.28, 0.73) * crease;
    const curl = smooth(Math.abs(u), 0.74, 1) * smooth(t, 0.12, 0.94);
    const edge = curl * (0.018 + 0.014 * Math.sin(7 * t + 2 * u));
    return new T.Vector3(width * u * (1 + 0.04 * fold / 0.036) - u * edge, y + sag, centre + wrap * u * u + edge - fold - wrinkle + inset);
  };
  const rows = 64,
    cols = 96;
  const sheet = (inset: number, flip: boolean, from = 0, to = 1, count = rows) => {
    const pos: number[] = [],
      idx: number[] = [];
    for (let j = 0; j <= count; j++) {
      const t = from + ((to - from) * j) / count;
      for (let i = 0; i <= cols; i++) {
        pos.push(...point(t, -1 + (2 * i) / cols, inset).toArray());
        if (i && j) {
          const p0 = (j - 1) * (cols + 1) + i - 1,
            p1 = p0 + 1,
            p2 = p0 + cols + 1,
            p3 = p2 + 1;
          if (flip !== pawn) idx.push(p0, p1, p2, p1, p3, p2);
          else idx.push(p0, p2, p1, p1, p2, p3);
        }
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  fabric(sheet(0, false), cloth);
  fabric(sheet(0.004, true), lining);

  const tube = (points: T.Vector3[], r: number, c: number) =>
    fabric(new T.TubeGeometry(new T.CatmullRomCurve3(points), points.length * 2, r, 6), c);
  const across = (t: number, inset: number) =>
    Array.from({ length: 41 }, (_, k) => point(t, -1 + k / 20, inset));
  const down = (u: number, inset: number) =>
    Array.from({ length: 31 }, (_, k) => point(k / 30, u, inset));
  // A turned, stitched hem along the foot and front edges, so the cloth
  // shows its thickness, with a thin cord laid along it. (No rolled top
  // edge across the shoulders: it read as a bar the mantle hung from.)
  tube(across(0.994, 0), 0.0058, cloth);
  tube(down(-1, 0), 0.0052, cloth);
  tube(down(1, 0), 0.0052, cloth);
  tube(across(0.994, -0.004), 0.0032, cord);
  tube(down(-1, -0.0035), 0.003, cord);
  tube(down(1, -0.0035), 0.003, cord);
  if (!pawn) {
    // The rook's corners are held by a dark leather cord across the upper
    // chest (a thin brass one graded out pale, like cream string), with brass
    // clasps where it meets the cloth, laid on the breastplate's top ring.
    // Part of the torso, above the waist: it never leaves the chest.
    const chest = (x: number) => 0.011 + 0.198 * Math.sqrt(Math.max(0, 1 - (x / 0.278) ** 2));
    const run = [-0.29, -0.25, -0.2, -0.13, -0.06, 0, 0.06, 0.13, 0.2, 0.25, 0.29].map((x) => {
      const y = 0.802 - 0.03 * (1 - (x / 0.29) ** 2);
      return new T.Vector3(x, y, Math.max(0.012, chest(x) + 0.008));
    });
    tube(run, 0.0046, white ? 0x4a2c1a : 0x2c1d14);
    for (const d of [-1, 1]) {
      const at = run[d < 0 ? 1 : run.length - 2];
      add(new T.SphereGeometry(0.014, 14, 8).scale(1, 1, 0.45).rotateY(d * 0.75), cord, at.x, at.y, at.z);
    }
  }

  // The order's cross between the shoulder blades, facing back.
  const shape = new T.Shape();
  const outline = [
    [0, 1], [0.21, 1], [0.12, 0.36], [0.67, 0.46], [0.67, 0.04], [0.12, 0.14], [0.2, -0.91],
    [0, -1.04], [-0.2, -0.91], [-0.12, 0.14], [-0.67, 0.04], [-0.67, 0.46], [-0.12, 0.36], [-0.21, 1],
  ];
  const size = pawn ? 0.066 : 0.075;
  outline.forEach(([a, b], i) => (i ? shape.lineTo(a * size, b * size) : shape.moveTo(a * size, b * size)));
  shape.closePath();
  const y = 0.68;
  // Sewn on: the cross is cut from the cloth's own surface, finely
  // subdivided so it follows every fold and wrinkle a hair proud of the wool
  // (a flat badge hovered over the folds like a sticker).
  let patch: T.BufferGeometry = new T.ShapeGeometry(shape).toNonIndexed();
  for (let level = 0; level < 4; level++) patch = quarter(patch);
  const vertices = patch.getAttribute("position");
  for (let i = 0; i < vertices.count; i++) {
    // Facing back: mirrored across, so the outward face stays outward.
    const x = -vertices.getX(i), h = y + vertices.getY(i);
    // Invert the sheet's mapping (width depends on t; two passes settle it).
    let u = x / 0.28, tt = 0.3;
    for (let k = 0; k < 3; k++) {
      const anchor = shoulder(u);
      tt = (anchor - h) / (anchor - hem);
      u = x / (point(tt, 1, 0).x || 0.28);
    }
    const surface = point(tt, u, -0.0018);
    vertices.setXYZ(i, x, h, surface.z);
  }
  patch.computeVertexNormals();
  fabric(patch, red);
}

/** Let the hem trail the waist and settle after a strike. The two sides
 * respond out of phase to the alternating stride. All tracks loop at rest. */
export function mantleMotion(clip: T.AnimationClip, heavy: boolean, mode: "idle" | "walk" | "run" | "attack") {
  const moving = mode === "walk" || mode === "run";
  const strength = (heavy ? 0.72 : 1) * (mode === "run" ? 1.4 : moving ? 1 : mode === "attack" ? 1.2 : 0.38);
  const times = Array.from({length: 33}, (_, i) => clip.duration * i / 32);
  const add = (node: string, axis: string, angle: (phase: number) => number) => {
    const values = times.map((_, i) => {
      const phase = 2 * Math.PI * i / 32;
      const envelope = mode === "attack" ? Math.sin(phase / 2) ** 2 : 1;
      return strength * envelope * angle(phase);
    });
    clip.tracks.push(new T.NumberKeyframeTrack(node + ".rotation[" + axis + "]", times, values));
  };
  add("Mantle", "x", w => (moving ? 0.115 : 0.04) + 0.048 * Math.sin(2 * w - 0.7));
  add("Mantle", "z", w => 0.048 * Math.sin(w - 0.9));
  add("Mantle", "y", w => 0.055 * Math.sin(w - 1.32));
  for (const [edge, side] of [["MantleL", 1], ["MantleR", -1]] as const) {
    add(edge, "x", w => 0.055 + 0.14 * side * Math.sin(w - 1.75) + 0.09 * Math.sin(2 * w - 2.1 + side * 0.6));
    add(edge, "z", w => 0.09 * Math.sin(w - 2.1 + side * 0.52));
  }
}

/** Split every triangle of a non-indexed geometry into four. */
function quarter(g: T.BufferGeometry) {
  const p = g.getAttribute("position"), out: number[] = [];
  const v = (i: number) => new T.Vector3().fromBufferAttribute(p, i);
  for (let i = 0; i < p.count; i += 3) {
    const a = v(i), b = v(i + 1), c = v(i + 2);
    const ab = a.clone().lerp(b, 0.5), bc = b.clone().lerp(c, 0.5), ca = c.clone().lerp(a, 0.5);
    for (const tri of [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]) for (const q of tri) out.push(q.x, q.y, q.z);
  }
  const r = new T.BufferGeometry();
  r.setAttribute("position", new T.Float32BufferAttribute(out, 3));
  return r;
}
