import * as T from "three";
import type { Tools } from "./templar";
import { mantle, insideMantle, mantleDrop, wizardCapelet } from "./anatomy/drape";
import { surcoatPanel } from "./portraits";
import { wizardCloak } from "./anatomy/cloak";
import { ladyBodiceTop } from "./anatomy/ladyBodice";
type Add = Tools["add"];

// Palm, opposing thumb and four curled fingers around a vertical grip.
// The knuckles follow the curve of the palm, with a shorter little finger.
export function grip(
  add: Add,
  side: number,
  x: number,
  y: number,
  z: number,
  base: number,
  plate: number,
) {
  const palm = new T.SphereGeometry(1, 12, 9).scale(0.044, 0.052, 0.039);
  add(palm, base, x + side * 0.012, y, z - 0.023);
  const link = (a: number[], b: number[], r: number, c: number) => {
    const p = new T.Vector3(...a),
      q = new T.Vector3(...b),
      d = q.clone().sub(p);
    const center = p.lerp(q, 0.5);
    const shape = new T.SphereGeometry(1, 8, 6).scale(
      r,
      d.length() * 0.5 + r * 0.55,
      r * 0.91,
    );
    shape.applyQuaternion(
      new T.Quaternion().setFromUnitVectors(
        new T.Vector3(0, 1, 0),
        d.normalize(),
      ),
    );
    add(shape, c, center.x, center.y, center.z);
  };
  for (let i = 0; i < 4; i++) {
    const h = y + 0.032 - i * 0.021,
      w = 0.046 - Math.abs(i - 1) * 0.004;
    const a = [x + side * w, h, z - 0.018],
      b = [x + side * w, h - 0.005, z + 0.022],
      c = [x + side * 0.009, h - 0.009, z + 0.043 - i * 0.002];
    link(a, b, 0.014, plate);
    link(b, c, 0.012, plate);
    link(
      c,
      [x - side * (i === 3 ? 0.009 : 0.018), h - 0.009, z + 0.023],
      0.011,
      base,
    );
  }
  link(
    [x - side * 0.016, y + 0.019, z - 0.036],
    [x - side * 0.04, y + 0.042, z + 0.007],
    0.019,
    base,
  );
  link(
    [x - side * 0.04, y + 0.042, z + 0.007],
    [x - side * 0.011, y + 0.027, z + 0.04],
    0.016,
    plate,
  );
}
// Form each overlapping plate from a section of an arch, open underneath.
export function arch(
  add: Add,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  depth: number,
  color: number,
  flare = 0,
) {
  const v: number[] = [],
    faces: number[] = [];
  for (let j = 0; j <= 3; j++)
    for (let i = 0; i <= 12; i++) {
      const a = (i / 12 - 0.5) * Math.PI,
        t = j / 3,
        k = 1 + flare * t;
      v.push(
        x + w * k * Math.sin(a),
        y + h * k * Math.cos(a) - t * 0.009,
        z + depth * (t - 0.5),
      );
      const n = v.length / 3 - 1;
      if (i && j) faces.push(n - 14, n - 1, n, n - 14, n, n - 13);
    }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(v, 3));
  g.setIndex(faces);
  g.computeVertexNormals();
  add(g, color, 0, 0, 0);
}
// Offset the outside of layered pauldrons toward the elbow.
export function pauldron(
  add: Add,
  side: number,
  x: number,
  y: number,
  w: number,
  c: number,
  trim: number,
) {
  for (let j = 0; j < 3; j++) {
    const breadth = w * (1.12 - j * 0.104),
      angle = -side * (0.34 + j * 0.095);
    const sx = x + side * (j * 0.014 + 0.018),
      sy = y - j * 0.038;
    for (const [rise, color] of [
      [0, trim],
      [0.009, c],
    ]) {
      const cap = new T.SphereGeometry(1, 24, 9, 0, 2 * Math.PI, 0, 1.63).scale(
        breadth,
        0.084,
        breadth * 1.14,
      );
      add(cap, color, sx, sy + rise, 0, angle);
      if(rise===0){
        const rim=new T.TorusGeometry(breadth,.005,6,24).rotateX(Math.PI/2).scale(1,1,1.14);
        add(rim,trim,sx,sy-.004,0,angle);
      }
    }
    for (let k = 0; k < 3; k++) {
      const a = 0.37 + k * 0.42;
      add(
        new T.SphereGeometry(0.0065, 6, 4),
        trim,
        sx + side * breadth * Math.sin(a) * Math.cos(angle),
        sy + 0.023 - breadth * Math.sin(a) * Math.abs(Math.sin(angle)),
        breadth * 1.13 * Math.cos(a),
      );
    }
  }
}

// The folds hang lower at the sternum and turn up under the jaw.
export function cowl(add: Add, mage: boolean, royal: boolean, white: boolean, queen = false, cloaked = false) {
  const y = mage ? 0.927 : royal ? 0.994 : 0.978;
  if (queen && !mage) return ladyNeckline(add, white);
  // The wizard queen wears a fitted bodice with a jewel neckline instead of
  // collar and capelet (anatomy/queenGown, built after the proportion passes).
  if (queen && mage) return;
  if (royal) {
    // Bridge the back of the jaw down into the mantle, leaving the throat visible.
    const collar = new T.LatheGeometry([
      new T.Vector2(.065,-.04),new T.Vector2(.079,-.014),
      new T.Vector2(.077,.017),new T.Vector2(.072,.023),new T.Vector2(.051,.017),
      new T.Vector2(.047,-.025)
    ],40);
    const v=collar.attributes.position;
    for(let i=0;i<v.count;i++){
      const x=v.getX(i),z=v.getZ(i);
      v.setXYZ(i,x,v.getY(i)-.026*Math.max(0,z/.079)**2,.019+z*.94);
    }
    collar.computeVertexNormals();
    add(collar,white?0xb3ac99:0x41414a,0,y,0);
  }

  if (mage) {
    // Draped capelet: rolls over the shoulders and hangs in folds (anatomy/drape).
    // Sloped shoulders and a little more drop, so it falls over the shoulder
    // instead of standing out from it like a pad.
    const cape = mantle({ ...wizardCapelet(y + 0.012, cloaked, queen), seed: royal ? 2.3 : 1 });
    // The wizard queen's capelet is a soft, pale gold (yellowish, not yellow),
    // so she reads apart from the other casters.
    add(cape.outer, queen ? (white ? 0xece0b2 : 0x56452a) : white ? 0xe2dace : 0x23232a, 0, 0, 0);
    add(cape.lining, queen ? (white ? 0xbca974 : 0x6c5834) : white ? 0xb3ac99 : 0x41414a, 0, 0, 0);
    // Seen from below, the neck ended in a hollow under the capelet, so the
    // head looked unattached, and the capelet stood over a dark void. An
    // inner layer of robe cloth runs from the neckline down over the chest,
    // back and shoulders to just below the capelet's hem at every angle,
    // kept inside the capelet, so from below the cape rests on a body.
    {
      const opts = wizardCapelet(y + 0.012, cloaked, queen);
      const U = 72, V = 14;
      const pos: number[] = [], idx: number[] = [];
      for (let j = 0; j <= V; j++) {
        const t = j / V;
        for (let i = 0; i <= U; i++) {
          const a = (i / U) * Math.PI * 2;
          const sa = Math.sin(a), ca = Math.cos(a);
          // The body under it: chest, shoulders (to the sleeve tops), back.
          const bx = queen ? 0.135 : 0.145, bz = ca > 0 ? (queen ? 0.128 : 0.124) : 0.12;
          const body = 1 / Math.sqrt((sa * sa) / (bx * bx) + (ca * ca) / (bz * bz));
          const neck = 0.051;
          let r = neck + (body - neck) * Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.5) ** 0.8;
          // Down past the hem over the chest; at the sides and back it stops
          // inside the capelet (above the sleeve tops, and inside a cloak
          // gathered in under it), so no edge shows.
          const front = Math.max(0, ca);
          const py = y + 0.01 - (mantleDrop(opts, a) + 0.03 * front * front - 0.014 * (1 - front * front)) * t;
          const px = r * sa, pz = 0.012 + r * ca;
          const room = insideMantle(opts, px, py, pz, 0.004);
          if (room !== null && room < r) r = Math.max(neck, room);
          pos.push(r * sa, py, 0.012 + r * ca);
          if (i && j) {
            const k = j * (U + 1) + i;
            idx.push(k - U - 2, k - 1, k - U - 1, k - U - 1, k - 1, k);
          }
        }
      }
      const inner = new T.BufferGeometry();
      inner.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
      inner.setIndex(idx);
      inner.computeVertexNormals();
      add(inner, queen ? (white ? 0xbca974 : 0x6c5834) : white ? 0xb3ac99 : 0x41414a, 0, 0, 0);
    }
    add(new T.TubeGeometry(new T.CatmullRomCurve3(cape.hem, true), 192, 0.0042, 6, true), royal ? 0xc49852 : 0x9a7749, 0, 0, 0);
    add(new T.TubeGeometry(new T.CatmullRomCurve3(cape.neckline, true), 96, 0.0055, 6, true), royal ? 0xc49852 : 0x9a7749, 0, 0, 0);
    add(new T.SphereGeometry(1, 16, 10).scale(0.021, 0.027, 0.009), 0xad8852, cape.clasp.x, cape.clasp.y, cape.clasp.z + 0.004);
    // The king and the rook wear an open travelling cloak over the robe; the
    // other ranks' hoods and capelets already layer enough.
    if (cloaked) wizardCloak(add, white, royal, false, wizardCapelet(y + 0.012, true));
    return;
  }

  // One continuously stitched neckline, with a turned-in hem.
  const profile = [
    [0.143, -0.085],
    [0.15, -0.086],
    [0.152, -0.082],
    [0.148, -0.079],
    [0.129, -0.062],
    [0.132, -0.052],
    [0.109, -0.034],
    [0.108, -0.027],
    [0.113, -0.022],
    [0.104, -0.014],
    [0.082, 0.003],
    [0.073, 0.012],
    [0.057, 0.014],
    [0.043, 0.003],
    [0.039, -0.037],
  ];
  const positions: number[] = [],
    indices: number[] = [];
  const n = 48;
  for (const [j, [radius, height]] of profile.entries()) {
    for (let i = 0; i < n; i++) {
      const a = (i * 2 * Math.PI) / n,
        c = Math.cos(a),
        s = Math.sin(a);
      const fold = 0.004 * Math.cos(5 * a + j * 0.21) * (radius / 0.15);
      const hem = Math.max(0, 1 - Math.max(0, j - 2) / 6);
      const mantle = mage ? hem : 0.22 * hem;
      const pleat = 0.005 * Math.sin(11 * a + height * 14) * hem;
      positions.push(
        (radius + fold + 0.06 * mantle + pleat) * s,
        y +
          height -
          (0.027 + mantle * 0.045) * Math.max(c, 0) ** 3 +
          0.008 * s -
          mantle * (0.05 * Math.max(-c, 0) ** 2 + 0.034 * s * s) +
          pleat,
        0.012 + (radius + fold + pleat + 0.028 * mantle) * c * 0.88,
      );
      if (j) {
        const l = (j - 1) * n + i,
          k = (j - 1) * n + ((i + 1) % n);
        indices.push(l, k, l + n, k, k + n, l + n);
      }
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  if (mage) {
    // Fitted braid follows the same lowered front and waved shoulder seam.
    const border = Array.from({ length: n }, (_, i) =>
      new T.Vector3().fromArray(positions, (2 * n + i) * 3),
    );
    add(
      new T.TubeGeometry(
        new T.CatmullRomCurve3(border, true),
        64,
        0.004,
        6,
        true,
      ),
      royal ? 0xc49852 : 0x9a7749,
      0,
      0,
      0,
    );
    add(
      new T.SphereGeometry(1, 12, 8).scale(0.023, 0.029, 0.008),
      0xad8852,
      0,
      0.855,
      0.127,
    );
  }
  add(geo, white ? 0xe2dace : 0x23232a, 0, 0, 0);
}

// The queen's off-the-shoulder gown (anatomy/ladyBodice): bare shoulders,
// a folded band across the chest and arms, and a pendant at the throat, over
// a fitted bodice laced across with straps of the skirt's red.
function ladyNeckline(add: Add, white: boolean) {
  ladyBodiceTop(add, white);
  const gold = 0xc49852;
  const coat = surcoatPanel();
  // A red bodice, a shade deeper than the skirt, laced across in cream cord.
  add(coat.cloth, white ? 0x8c2f24 : 0x4a1b16, 0, 0, 0);
  for (const g of coat.trims) add(g, gold, 0, 0, 0);
  for (const g of coat.mark) add(g, white ? 0xe8dcc0 : 0xc49852, 0, 0, 0);
  for (const g of coat.laces) add(g, white ? 0xe8dcc0 : 0xb89a6a, 0, 0, 0);
}
