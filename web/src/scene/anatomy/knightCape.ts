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
 * the armour rather than floating behind it. It is part of the Torso, so it
 * moves rigidly with the body; below the
 * waist it falls well clear of the legs (hem about 0.3 behind the hips) so a
 * walking stride never swings a leg through it. Fitted to the rook's plate as
 * built in templar.ts: cuirass back at z -0.185 (y 0.74), fauld back at
 * z -0.21 (y 0.4), pauldrons r 0.124 at x +-0.365, y 0.775.
 */
export function knightCape(add: Add, white: boolean, rank: "r" | "p" = "r") {
  const pawn = rank === "p";
  const cloth = white ? 0xf1e8d2 : 0x23232a,
    lining = white ? 0xb3ac99 : 0x41414a,
    cord = 0x9a7749,
    red = 0x7d1d1d;
  const smooth = T.MathUtils.smoothstep;
  const top = pawn ? 0.84 : 0.905,
    hem = pawn ? 0.148 : 0.1;
  const shoulder = (u: number) => top - (pawn ? 0.049 : 0.085) * u * u;
  // t runs 0 (shoulders) to 1 (hem); u runs -1 to 1 across the back.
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
      : -0.155 - 0.045 * smooth(t, 0, 0.18) - 0.1 * smooth(t, 0.25, 0.9);
    // The edges wrap forward round the body, most at the shoulders.
    const wrap = pawn ? 0.049 + 0.039 * smooth(t, 0, 0.10) - 0.059 * smooth(t, 0.11, 0.68) : 0.105 - 0.035 * smooth(t, 0, 0.18) - 0.02 * t;
    // Heavy wool: uneven folds that deepen toward the hem, billowing outward
    // only, so they never dip into the plate beneath.
    const wave = 0.55 * Math.sin(7.3 * u + 0.4) + 0.3 * Math.sin(12.1 * u + 2.1) + 0.15 * Math.sin(3.1 * u + 1);
    const fold = (0.006 + (pawn ? 0.030 : 0.044) * t ** 1.1) * (0.5 + 0.5 * wave);
    const sag = 0.01 * t ** 4 * wave;
    // Wrinkles: fine creases running down the wool and drifting as they
    // fall, and shallow drag folds fanning from the shoulders. Outward only.
    const crease = (0.5 + 0.5 * Math.sin(31 * u + 6 * t + 1.4 * Math.sin(9 * u + 4 * t))) ** 3;
    const fine = (0.5 + 0.5 * Math.sin(67 * u - 11 * t + 2.1 * Math.sin(5 * u))) ** 4;
    const drag = (0.5 + 0.5 * Math.sin(22 * (u * u) - 18 * t + 1.3)) ** 3 * (1 - smooth(t, 0.1, 0.45));
    const wrinkle = 0.0045 * crease * (0.3 + 0.7 * smooth(t, 0.05, 0.8)) + 0.002 * fine + 0.003 * drag;
    return new T.Vector3(width * u * (1 + 0.04 * fold / 0.036), y + sag, centre + wrap * u * u - fold - wrinkle + inset);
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
  add(sheet(0, false), cloth, 0, 0, 0);
  add(sheet(0.004, true), lining, 0, 0, 0);

  const tube = (points: T.Vector3[], r: number, c: number) =>
    add(new T.TubeGeometry(new T.CatmullRomCurve3(points), points.length * 2, r, 6), c, 0, 0, 0);
  const across = (t: number, inset: number) =>
    Array.from({ length: 41 }, (_, k) => point(t, -1 + k / 20, inset));
  const down = (u: number, inset: number) =>
    Array.from({ length: 31 }, (_, k) => point(k / 30, u, inset));
  // A rolled top edge across the shoulders, and corded hem and front edges.
  if (!pawn) tube(across(0, 0.002), 0.011, cloth);
  tube(across(0.994, -0.002), 0.0032, cord);
  tube(down(-1, 0.002), 0.003, cord);
  tube(down(1, 0.002), 0.003, cord);

  // The order's cross between the shoulder blades, facing back.
  const shape = new T.Shape();
  const outline = [
    [0, 1], [0.21, 1], [0.12, 0.36], [0.67, 0.46], [0.67, 0.04], [0.12, 0.14], [0.2, -0.91],
    [0, -1.04], [-0.2, -0.91], [-0.12, 0.14], [-0.67, 0.04], [-0.67, 0.46], [-0.12, 0.36], [-0.21, 1],
  ];
  const size = pawn ? 0.066 : 0.075;
  outline.forEach(([a, b], i) => (i ? shape.lineTo(a * size, b * size) : shape.moveTo(a * size, b * size)));
  shape.closePath();
  const y = 0.68,
    t = (top - y) / (top - hem);
  if (pawn) {
    // Stitch the cross to the sloping fabric instead of placing it on a flat plane.
    const patch = new T.ShapeGeometry(shape);
    const vertices = patch.getAttribute("position");
    for (let i = 0; i < vertices.count; i++) {
      const x = -vertices.getX(i), h = y + vertices.getY(i);
      const u = x / 0.221;
      const anchor = shoulder(u);
      const surface = point((anchor - h) / (anchor - hem), u, -0.008);
      vertices.setXYZ(i, x, h, surface.z);
    }
    patch.computeVertexNormals();
    add(patch, red, 0, 0, 0);
    return;
  }
  // (At the centre line the top is at its full height, so t is exact.)
  let back = 0;
  for (let k = -12; k <= 12; k++) for (const dt of [-0.07, 0, 0.07]) back = Math.min(back, point(t + dt, (k / 12) * 0.2, 0).z);
  // Proud of the deepest wrinkle under it, so no fold cuts into the cross.
  add(new T.ExtrudeGeometry(shape, { depth: 0.003, bevelEnabled: false }).rotateY(Math.PI), red, 0, y, back - 0.004);
}
