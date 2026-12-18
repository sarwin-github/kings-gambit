import * as T from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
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
  // One closed, lathed shell about a single tilted axis: a dome over the
  // shoulder and two lames below it, each tucked up under the lip of the one
  // above, so they overlap downward and never lie on one another. (Three
  // separate domes, each over a brass twin raised 0.009, z-fought along
  // their edges; their wire rims stood off the domes at their own tilts.)
  // Profile (radius, height) at w 0.084: inner surface from the crown down,
  // the rolled hem, then the outer surface from the hem back up to the crown.
  const k = w / 0.084;
  const dome = (r: number, h: number, from: number, to: number, n: number) =>
    Array.from({ length: n + 1 }, (_, i) => {
      const a = from + ((to - from) * i) / n;
      return [r * Math.sin(a), h * Math.cos(a)];
    });
  const profile = [
    ...dome(0.09, 0.062, 0, 1.45, 10),
    [0.083, -0.003], [0.082, -0.04], [0.085, -0.073],
    // The hem, rolled under.
    [0.0915, -0.078], [0.0935, -0.075],
    // Lowest lame, up under the middle lame's lip.
    [0.091, -0.06], [0.0875, -0.044], [0.086, -0.04],
    [0.093, -0.04], [0.0955, -0.0375], [0.096, -0.035],
    // Middle lame, up under the dome's lip.
    [0.093, -0.02], [0.0895, -0.006], [0.088, -0.003],
    [0.095, -0.003], [0.0975, -0.0005], [0.0975, 0.003],
    ...dome(0.096, 0.068, 1.42, 0, 12),
  ].map(([r, h]) => new T.Vector2(r * k, h * k));
  // Brass on the dome's lip and the hem only: a bead on every lip stacked
  // into a coil round the arm.
  const lips = [[0.0975, 0.001], [0.0935, -0.076]].map(([r, h]) => [r * k, h * k]);
  // Lower lames lean out toward the elbow, centred over the upper arm, so
  // the hem clears the rerebrace below it.
  const shear = (h: number) => side * 0.6 * Math.max(0, -h);
  const tilt = -side * 0.38, depth = 1.1;
  const cx = x + side * 0.018, cy = y - 0.005;
  const shell = new T.LatheGeometry(profile, 40);
  const p = shell.getAttribute("position");
  for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + shear(p.getY(i)));
  shell.scale(1, 1, depth);
  // Weld the lathe's seam and its crown (threejs-geometry: mergeVertices,
  // then computeVertexNormals), or the crown shades as a fan of facets.
  shell.deleteAttribute("uv");
  shell.deleteAttribute("normal");
  const welded = mergeVertices(shell, 1e-6);
  welded.computeVertexNormals();
  add(welded, c, cx, cy, 0, tilt);
  // A brass bead turned over each lip, on the same axis, so it wraps the
  // edge rather than floating beside it.
  for (const [r, h] of lips) {
    const bead = new T.TorusGeometry(r - 0.001 * k, 0.004 * k, 6, 40)
      .rotateX(Math.PI / 2)
      .translate(shear(h), h, 0)
      .scale(1, 1, depth);
    add(bead, trim, cx, cy, 0, tilt);
  }
  // Rivets on the dome, from the front round to the outside.
  for (let j = 0; j < 3; j++) {
    const a = 0.37 + j * 0.42, t = 1.18;
    const r = 0.096 * k * Math.sin(t) + 0.001, h = 0.068 * k * Math.cos(t);
    add(
      new T.SphereGeometry(0.0065, 8, 5).translate(side * r * Math.sin(a), h, r * Math.cos(a) * depth),
      trim, cx, cy, 0, tilt,
    );
  }
}

// The folds hang lower at the sternum and turn up under the jaw.
export function cowl(add: Add, mage: boolean, royal: boolean, white: boolean, queen = false, cloaked = false) {
  const y = mage ? 0.927 : royal ? 0.994 : 0.978;
  if (queen && !mage) return ladyNeckline(add, white);
  // The wizard queen wears a fitted bodice with a jewel neckline instead of
  // collar and capelet (anatomy/queenGown, built after the proportion passes).
  if (queen && mage) return;
  // (Not the Templar king's: his linen neckcloth (portraits) is his one
  // stand-up collar, rising from the mantle's single rolled collar below;
  // this band between them read as a third, grey collar.)
  if (royal && mage) {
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
    // Piping follows the same folds as the outer cloth. Cast all fittings
    // into the torso mesh so they inherit its skin weights and shading.
    const brass = royal ? 0xd4aa5c : 0xb18b54;
    const piping = cape.hem.map((_, i) => cape.surface(i * 2 * Math.PI / cape.hem.length, 0.913, -0.001));
    add(new T.TubeGeometry(new T.CatmullRomCurve3(piping, true), 192, 0.0019, 5, true), brass, 0, 0, 0);
    const pin = (a: number, t: number, size: number, stone: number) => {
      const p = cape.surface(a, t, -0.002);
      const across = cape.surface(a + 0.02, t, 0).sub(cape.surface(a - 0.02, t, 0));
      const down = cape.surface(a, t + 0.02, 0).sub(cape.surface(a, t - 0.02, 0));
      const normal = down.cross(across).normalize();
      const axis = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 0, 1), normal);
      const set = (geo: T.BufferGeometry, color: number, offset: number) => {
        const q = p.clone().addScaledVector(normal, offset);
        add(geo.applyQuaternion(axis), color, q.x, q.y, q.z);
      };
      set(new T.SphereGeometry(size, 16, 8).scale(1, 1, 0.42), 0x695138, 0);
      set(new T.TorusGeometry(size * 0.82, 0.0024, 6, 20), brass, 0.004);
      set(new T.OctahedronGeometry(size * 0.67, 0).scale(1, 1, 0.65), stone, 0.006);
    };
    const stone = white ? 0x7bc5d3 : 0xdf8267;
    if (royal) {
      const points = Array.from({ length: 41 }, (_, i) => {
        const u = i / 20 - 1;
        return cape.surface(0.76 * u, 0.79 - 0.27 * u * u, -0.005);
      });
      add(new T.TubeGeometry(new T.CatmullRomCurve3(points), 48, 0.0024, 5), brass, 0, 0, 0);
      pin(0, 0.79, 0.021, stone);
      for (const s of [-1, 1]) pin(0.76 * s, 0.52, 0.014, brass);
    } else {
      pin(-0.66, 0.58, 0.019, stone);
    }
    // The king and the rook wear an open travelling cloak over the robe; the
    // other ranks' hoods and capelets already layer enough.
    if (cloaked) wizardCloak(add, white, royal, false, wizardCapelet(y + 0.012, true));
    return;
  }

  // One continuously stitched neckline, with a turned-in hem: a single
  // rolled collar rising evenly from the hem to the neck (its old steps at
  // 0.13 and 0.11 read as a two-tier ruff under the neckcloth).
  const profile = [
    [0.143, -0.085],
    [0.15, -0.086],
    [0.152, -0.082],
    [0.148, -0.079],
    [0.14, -0.068],
    [0.131, -0.056],
    [0.121, -0.044],
    [0.111, -0.032],
    [0.1, -0.02],
    [0.089, -0.009],
    [0.079, 0.001],
    [0.069, 0.009],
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
