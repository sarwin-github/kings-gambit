import { knightCape } from "./anatomy/knightCape";
import { arch, pauldron } from "./figureDetails";
import { templarHand } from "./templarArms";
import { ladyArm } from "./anatomy/ladySleeve";
import { LADY_SKIN } from "./anatomy/ladyBodice";
import { PAINT_SENTINEL } from "./anatomy/templarSurfaces";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import * as T from "three";
import type { Faction, PieceKind } from "../core/types";

type Ring = [number, number, number, number?, number?];
export interface Tools {
  add: (
    shape: T.BufferGeometry,
    color: number,
    x: number,
    y: number,
    z: number,
    tilt?: number,
  ) => void;
  sculpt: (
    color: number,
    rings: Ring[],
    x?: number,
    z?: number,
    folds?: number,
    count?: number,
  ) => void;
  handProps: (enabled: boolean) => void;
  joint: (name: string, x?: number, y?: number, z?: number) => void;
}

// Model space is Y-up, facing +Z. Bake the fittings into the five moving
// parts so a riveted suit costs the same number of draws as a plain one.
// Drape the mail mantle from the throat onto the shoulders. U runs along
// the cloth and V wraps around the neck, with the seam hidden at the nape.
function mailCollar(add: Tools["add"], light: boolean, binding: number) {
  // Height, half width, depth, forward offset and drop at the breastbone.
  const profile = [
    [0.818, 0.17, 0.14, 0.039, 0.034],
    [0.824, 0.163, 0.136, 0.039, 0.032],
    [0.837, 0.148, 0.124, 0.036, 0.025],
    [0.846, 0.125, 0.106, 0.031, 0.014],
    [0.855, 0.098, 0.084, 0.021, 0.006],
    [0.863, 0.084, 0.076, 0.016, 0.002],
    [0.881, 0.082, 0.071, 0.006, 0],
    [0.907, 0.078, 0.068, 0.006, 0],
    [0.943, 0.077, 0.062, 0.008, 0],
  ];
  const cols = 64, pos: number[] = [], uv: number[] = [], tri: number[] = [];
  const hem: T.Vector3[] = [];
  const distance = new Float32Array(cols + 1);
  for (const [j, [y, width, depth, z, drop]] of profile.entries()) {
    for (let i = 0; i <= cols; i++) {
      const a = Math.PI * (2 * i / cols - 1), c = Math.cos(a), s = Math.sin(a);
      const gather = 0.0024 * Math.sin(11 * a + 0.4 * j) + 0.0014 * Math.sin(7 * a - 0.8 * j);
      const v = new T.Vector3((width + gather) * s,
        y - drop * Math.max(0, c) ** 3 + 0.0015 * Math.cos(6 * a + j * 0.5),
        z + (depth + gather) * c);
      if (!j && i < cols) hem.push(v);
      if (j) {
        const k = (j - 1) * (cols + 1) + i;
        distance[i] += Math.hypot(v.x - pos[3*k], v.y - pos[3*k+1], v.z - pos[3*k+2]);
        if (i) tri.push(k - 1, k, k + cols, k, k + cols + 1, k + cols);
      }
      pos.push(v.x, v.y, v.z);
      // v + 64: a tag (the atlas repeats in v) that keeps these surface-
      // following UVs through the final grade (anatomy/gradeTemplars).
      uv.push(0.511 + Math.min(0.225, distance[i] * 0.98), 64 + 3 * i / cols);
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  g.setAttribute("mailUV", new T.Float32BufferAttribute(uv, 2));
  g.setIndex(tri);
  g.computeVertexNormals();
  add(g, light ? 0x979894 : 0x65666a, 0, 0, 0);
  const seam = new T.CatmullRomCurve3(hem, true);
  add(new T.TubeGeometry(seam, 96, 0.0055, 8, true), binding, 0, 0, 0);
}

// The archer's quiver strap (the case itself is quiver.ts, on his back): a
// flat leather band from the left shoulder, between the mail collar and the
// pauldron, down across the breastplate to the right hip and up the back,
// laid on the breastplate's own ring profile (templar.ts, rank "b").
function baldric(add: Tools["add"], leather: number, buckle: number) {
  // [y, half width, depth, forward offset] of the archer's breastplate.
  const rings = [
    [0.534, 0.137, 0.094, 0.028], [0.58, 0.158, 0.114, 0.036], [0.642, 0.177, 0.125, 0.036],
    [0.717, 0.193, 0.133, 0.037], [0.765, 0.187, 0.132, 0.038], [0.802, 0.166, 0.12, 0.034],
    [0.829, 0.142, 0.115, 0.029], [0.846, 0.125, 0.106, 0.031],
  ];
  const ring = (y: number) => {
    let k = 0;
    while (k < rings.length - 2 && rings[k + 1][0] < y) k++;
    const [y0, ...a] = rings[k], [y1, ...b] = rings[k + 1];
    const t = T.MathUtils.clamp((y - y0) / (y1 - y0), 0, 1);
    return a.map((v, i) => v + (b[i] - v) * t);
  };
  // On the surface at (x, y), front or back, standing just proud of it.
  const lay = (x: number, y: number, side: 1 | -1, lift = 0.006) => {
    const [rx, rz, dz] = ring(y);
    const k = Math.sqrt(Math.max(0, 1 - Math.min(1, Math.abs(x) / (rx + lift)) ** 2));
    return new T.Vector3(x, y, dz + side * ((rz + lift) * k));
  };
  // Shoulder (x 0.1, y 0.84) to hip (x -0.17, y 0.56), round the side, and back up.
  const path: T.Vector3[] = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    path.push(lay(0.1 - 0.26 * t, 0.84 - 0.27 * t, 1));
  }
  path.push(lay(-0.178, 0.565, 1, 0.012).setZ(0.036));
  for (let i = 12; i >= 0; i--) {
    const t = i / 12;
    path.push(lay(0.1 - 0.26 * t, 0.84 - 0.27 * t, -1));
  }
  // Over the top of the shoulder, just inside the pauldron.
  path.push(new T.Vector3(0.104, 0.862, 0.03));
  const curve = new T.CatmullRomCurve3(path, true, "centripetal");
  // A flat band: a tube squashed toward the body at each point.
  const n = 160, sides = 8, w = 0.016, h = 0.0035;
  const pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const p = curve.getPointAt((i / n) % 1), tan = curve.getTangentAt((i / n) % 1);
    // Outward from the body's axis, square to the band.
    const out = new T.Vector3(p.x, 0, p.z - 0.034).normalize();
    out.addScaledVector(tan, -out.dot(tan)).normalize();
    const across = new T.Vector3().crossVectors(tan, out).normalize();
    for (let j = 0; j < sides; j++) {
      const a = (2 * Math.PI * j) / sides;
      const q = p.clone().addScaledVector(across, w * Math.cos(a)).addScaledVector(out, h * Math.sin(a));
      pos.push(q.x, q.y, q.z);
      if (i) {
        const k = (i - 1) * sides;
        idx.push(k + j, k + ((j + 1) % sides), k + sides + j, k + ((j + 1) % sides), k + sides + ((j + 1) % sides), k + sides + j);
      }
    }
  }
  const band = new T.BufferGeometry();
  band.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  band.setIndex(idx);
  band.computeVertexNormals();
  add(band, leather, 0, 0, 0);
  // A buckle on the breast, where the strap can be let out.
  const at = lay(0.012, 0.73, 1, 0.011);
  const face = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 0, 1), new T.Vector3(at.x, 0, at.z - 0.034).normalize());
  add(new T.TorusGeometry(0.016, 0.0028, 6, 4).rotateZ(Math.PI / 4).scale(0.9, 1.2, 1).rotateZ(0.8).applyQuaternion(face), buckle, at.x, at.y, at.z);
}

export function templar(
  side: Faction,
  rank: PieceKind,
  { add, sculpt, joint, handProps }: Tools,
) {
  const rook = rank === "r",
    pawn = rank === "p",
    royal = rank === "k" || rank === "q",
    light = side === "w";
  const iron = light ? 0xaaa9a3 : 0x53545a,
    edge = light ? 0xe4deca : 0x929393,
    shade = light ? 0x565759 : 0x27272e;
  const fabric = light ? 0xf1e8d2 : 0x23232a,
    lining = light ? 0xb3ac99 : 0x41414a;
  const mark = light ? 0x29272b : 0xe2dace,
    brass = royal ? 0xc49852 : 0x9a7749;
  const voidColor = 0x0d0d10,
    mail = 0x3e3c39,
    hide = 0x473328;
  const shoulder = rook ? 0.365 : rank === "q" ? 0.212 : 0.245;
  function rim(
    y: number,
    w: number,
    d: number,
    c = edge,
    x = 0,
    z = 0,
    h = 0.009,
  ) {
    sculpt(
      c,
      [
        [y - h, w * 0.98, d * 0.98],
        [y, w, d],
        [y + h, w * 0.98, d * 0.98],
      ],
      x,
      z,
      0,
      20,
    );
  }
  function studs(y: number, w: number, d: number, x = 0, n = 12) {
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      add(
        new T.IcosahedronGeometry(0.009, 0),
        brass,
        x + w * Math.sin(a),
        y,
        d * Math.cos(a),
      );
    }
  }
  function cross(x: number, y: number, z: number, size: number, color = mark) {
    const shape = new T.Shape();
    const outline = [
      [0, 1],
      [0.21, 1],
      [0.12, 0.36],
      [0.67, 0.46],
      [0.67, 0.04],
      [0.12, 0.14],
      [0.2, -0.91],
      [0, -1.04],
      [-0.2, -0.91],
      [-0.12, 0.14],
      [-0.67, 0.04],
      [-0.67, 0.46],
      [-0.12, 0.36],
      [-0.21, 1],
    ];
    outline.forEach(([a, b], i) =>
      i ? shape.lineTo(a * size, b * size) : shape.moveTo(a * size, b * size),
    );
    shape.closePath();
    const badge = new T.ExtrudeGeometry(shape, { depth: 0.005, bevelEnabled: false });
    if (rank === "b" || rank === "n") {
      // Wrap the cross over the breastplate, including the taper at the waist.
      const v = badge.getAttribute("position");
      for (let i = 0; i < v.count; i++) {
        const h = y + v.getY(i);
        const inset = 1.8 * v.getX(i) ** 2 + 0.12 * Math.max(0, 0.717 - h) + 0.4 * Math.max(0, h - 0.765);
        v.setZ(i, v.getZ(i) - inset);
      }
      badge.computeVertexNormals();
    }
    add(badge, color, x, y, z);
  }
  if (rook) {
    sculpt(
      mail,
      [
        [0.308, 0.184, 0.133],
        [0.405, 0.172, 0.12],
        [0.52, 0.135, 0.103],
      ],
      0,
      0,
      0.045,
      32,
    );
    for (const s of [-1, 1])
      for (let j = 0; j < 2; j++) {
        const w = 0.13 - j * 0.006,
          y = 0.332 + j * 0.04;
        sculpt(
          iron,
          [
            [y, w, 0.171],
            [y + 0.055, w - 0.014, 0.156],
          ],
          s * 0.112,
        );
        rim(y, w, 0.172, edge, s * 0.112);
      }
    // A fitted cuirass: narrow at the waist, swelling to a broad,
    // pigeon-breasted chest.
    const breast: [number, number, number, number, number][] = [
      [0.44, 0.198, 0.158, 0, 0],
      [0.5, 0.204, 0.164, 0, 0.004],
      [0.58, 0.236, 0.184, 0, 0.012],
      [0.66, 0.266, 0.198, 0, 0.02],
      [0.74, 0.279, 0.204, 0, 0.019],
      // Broad, sloping shoulders for the pauldrons to sit on.
      [0.8, 0.272, 0.192, 0, 0.011],
      [0.845, 0.25, 0.172, 0, 0.002],
      [0.872, 0.19, 0.142, 0, -0.004],
    ];
    sculpt(iron, breast, 0, 0, 0, 48);
    // No separate ridge tube down the centre: any thin tube is caught by the
    // edge-wear bake and read as a white wire, whatever its colour.
    // Rolled edge at the neck, and a red cross on the breast.
    rim(0.873, 0.192, 0.144, edge, 0, -0.004, 0.006);
    cross(0, 0.69, 0.222, 0.08, 0x7d1d1d);
    // A flared fauld at the hips, which the leg tassets hang beneath.
    sculpt(
      iron,
      [
        [0.474, 0.214, 0.171],
        [0.44, 0.238, 0.188],
        [0.402, 0.268, 0.21],
      ],
      0,
      0,
      0,
      48,
    );
    rim(0.402, 0.268, 0.21, edge, 0, 0, 0.006);
    rim(0.478, 0.218, 0.176, hide, 0, 0, 0.014);
    studs(0.478, 0.22, 0.178);
    // An iron gorget of two lames closes the neck.
    rim(0.877, 0.17, 0.14, iron, 0, 0, 0.018);
    rim(0.898, 0.152, 0.126, edge, 0, 0, 0.01);
    // Keep the fluted back plate exposed.
    // The helm, narrower than the shoulders: a pointed bascinet.
    const hr = 0.82;
    sculpt(
      iron,
      [
        [0.902, 0.126, 0.121],
        [0.94, 0.169 * hr, 0.16 * hr],
        [1.019, 0.206 * hr, 0.198 * hr],
        [1.049, 0.209 * hr, 0.2 * hr],
      ],
      0,
      0,
      0.021,
      64,
    );
    rim(1.046, 0.216 * hr, 0.207 * hr, voidColor, 0, 0, 0.016);
    sculpt(
      iron,
      [
        [1.056, 0.221 * hr, 0.216 * hr],
        [1.098, 0.215 * hr, 0.21 * hr],
        [1.154, 0.18 * hr, 0.173 * hr],
        [1.205, 0.122 * hr, 0.12 * hr],
        [1.25, 0.05 * hr, 0.05 * hr],
        [1.3, 0.006, 0.006],
      ],
      0,
      0,
      0.026,
      64,
    );
    rim(1.06, 0.227 * hr, 0.219 * hr);
    studs(1.081, 0.22 * hr, 0.216 * hr, 0, 16);
    for (let i = -4; i <= 4; i++) {
      const a = i * 0.23;
      for (let j = 0; j < 2; j++)
        add(
          new T.SphereGeometry(0.008, 6, 4),
          voidColor,
          (0.2 - j * 0.011) * hr * Math.sin(a),
          1.012 - j * 0.029,
          (0.197 - j * 0.013) * hr * Math.cos(a),
        );
    }
    // Carry the team color over the shoulder plates and under the collar.
    sculpt(fabric, [
      [0.306, 0.079, 0.015, 0, 0.175],
      [0.446, 0.099, 0.016, 0, 0.196],
    ]);
    cross(0, 0.388, 0.218, 0.064);
    // Like the rest of the order, the rook wears the white mantle.
    knightCape(add, light);
  } else {
    // The period cuirass includes the belt, faulds, pauldrons and cape.

    if (pawn) {
      sculpt(
        light ? 0xb7b8b7 : 0x646771,
        [
          [0.539, 0.161, 0.134, 0, 0.027],
          [0.567, 0.168, 0.146, 0, 0.028],
          [0.61, 0.192, 0.168, 0, 0.026],
          [0.71, 0.204, 0.191, 0, 0.022],
          [0.774, 0.204, 0.17, 0, 0.023],
          [0.803, 0.168, 0.15, 0, 0.023],
        ],
        0,
        0,
        0.006,
        36,
      );
    } else if (rank === "n" || rank === "b") {
      // A shallow back clears the cloak. The breast swells above the belt.
      const plate = light ? 0x777873 : 0x47484b;
      sculpt(plate, [
        [0.534, 0.137, 0.094, 0, 0.028],
        [0.58, 0.158, 0.114, 0, 0.036],
        [0.642, 0.177, 0.125, 0, 0.036],
        [0.717, 0.193, 0.133, 0, 0.037],
        [0.765, 0.187, 0.132, 0, 0.038],
        [0.802, 0.166, 0.12, 0, 0.034],
        [0.829, 0.119, 0.095, 0, 0.023],
      ], 0, 0, 0, 40);
      if (rank === "n") {
        // Three articulated waist plates overlap upward into the breast.
        for (let i = 0; i < 3; i++) {
          const y = 0.567 + i * 0.036, w = 0.165 + i * 0.01, d = 0.12 + i * 0.006;
          sculpt(plate, [
            [y, w, d, 0, 0.036],
            [y + 0.008, w + 0.001, d + 0.002, 0, 0.036],
            [y + 0.04, w + 0.003, d + 0.001, 0, 0.036],
          ], 0, 0, 0, 36);
          rim(y, w + 0.002, d + 0.002, brass, 0, 0.036, 0.003);
        }
        cross(0, 0.727, 0.17, 0.051, brass);
      } else {
        cross(0, 0.713, 0.17, 0.066, light ? 0x812d22 : 0xc9b98f);
        rim(0.574, 0.16, 0.116, brass, 0, 0.036, 0.005);
        // Leather belt and frog. All fittings are built with the torso so
        // the blade stays seated while the archer draws or strides.
        rim(0.518, 0.163, 0.131, hide, 0, 0.021, 0.028);
        const mount = new T.Vector3(0.183, 0.5, 0.063);
        const hang = new T.Quaternion().setFromUnitVectors(
          new T.Vector3(0, 1, 0), new T.Vector3(-0.34, 0.82, 0.55).normalize(),
        );
        const fitting = (g: T.BufferGeometry, color: number, h: number) => {
          g.translate(0, h, 0).applyQuaternion(hang);
          add(g, color, mount.x, mount.y, mount.z);
        };
        const sleeve = (top: number, bottom: number, length: number, h: number, color: number) =>
          fitting(new T.CylinderGeometry(top, bottom, length, 12).scale(0.72, 1, 1), color, h);
        sleeve(0.032, 0.017, 0.322, -0.119, 0x492c21);
        sleeve(0.018, 0.004, 0.044, -0.299, brass);
        sleeve(0.034, 0.034, 0.017, 0.038, brass);
        sleeve(0.036, 0.034, 0.045, 0, hide);
        add(new T.BoxGeometry(0.059, 0.065, 0.035).rotateX(0.32), hide, 0.151, 0.504, 0.057);
        add(new T.SphereGeometry(0.009, 10, 6), brass, 0.207, 0.5, 0.063);
        fitting(new T.SphereGeometry(1, 16, 10).scale(0.018, 0.012, 0.078), brass, 0.056);
        sleeve(0.015, 0.016, 0.098, 0.11, hide);
        for (let j = 0; j < 6; j++) sleeve(0.017, 0.017, 0.004, 0.073 + j * 0.015, shade);
        fitting(new T.SphereGeometry(0.024, 14, 10).scale(0.72, 1, 1), brass, 0.171);
        baldric(add, hide, brass);
      }
      mailCollar(add, light, plate);
    }
    if (pawn) cross(0, 0.695, 0.218, 0.074);
    if (pawn) knightCape(add, light, "p");
    // The pawn's aventail: the same bright riveted mail as his hauberk (the
    // dark rook mail read as a black, empty neck under the great helm).
    if (pawn)
      sculpt(light ? 0xb7b8b7 : 0x646771, [
        [0.788, 0.11, 0.087, 0, 0.022],
        [0.851, 0.094, 0.078, 0, 0.021],
        [0.923, 0.085, 0.079, 0, 0.019],
      ]);

    // The textured helm sits in a raised gorget. Royal heads have open faces.

    if (pawn) {
      // Taper the cheek plates into a central ridge and roll the two rims.
      const shell = (rows: [number, number, number][], color: number) => {
        const points: number[] = [],
          tri: number[] = [];
        for (const [j, [h, w, d]] of rows.entries())
          for (let i = 0; i < 40; i++) {
            const a = (i * Math.PI) / 20,
              c = Math.cos(a),
              x = Math.sin(a),
              front = Math.max(c, 0);
            points.push(
              w * x,
              h - 0.026 * front ** 5 * Math.max(0, 1 - (h - 0.9) * 5),
              0.017 + d * c + 0.024 * front ** 8,
            );
            if (j) {
              const l = (j - 1) * 40 + i,
                k = (j - 1) * 40 + ((i + 1) % 40);
              tri.push(l, k, l + 40, k, k + 40, l + 40);
            }
          }
        const g = new T.BufferGeometry();
        g.setAttribute("position", new T.Float32BufferAttribute(points, 3));
        g.setIndex(tri);
        g.computeVertexNormals();
        add(g, color, 0, 0, 0);
      };
      shell(
        [
          [0.881, 0.116, 0.112],
          [0.902, 0.124, 0.116],
          [0.954, 0.121, 0.116],
          [0.996, 0.113, 0.111],
        ],
        iron,
      );
      shell(
        [
          [0.892, 0.118, 0.113],
          [0.898, 0.122, 0.116],
          [0.903, 0.119, 0.115],
        ],
        edge,
      );
      shell(
        [
          [0.988, 0.112, 0.109],
          [1.021, 0.111, 0.108],
        ],
        voidColor,
      );
      shell(
        [
          [1.013, 0.115, 0.113],
          [1.037, 0.114, 0.112],
          [1.08, 0.111, 0.109],
          [1.107, 0.105, 0.105],
          [1.112, 0.104, 0.104],
          [1.119, 0.096, 0.096],
          [1.127, 0.066, 0.065],
          [1.13, 0.001, 0.001],
        ],
        iron,
      );
      shell(
        [
          [1.103, 0.106, 0.106],
          [1.109, 0.108, 0.108],
          [1.115, 0.103, 0.103],
        ],
        edge,
      );
      // Visor supports and rivets flank the eye slots.
      for (const d of [-1, 1]) {
        for (let i = 0; i < 5; i++) {
          const angle = d * (0.81 + 0.54 * i);
          add(
            new T.SphereGeometry(0.0057, 8, 5),
            brass,
            0.114 * Math.sin(angle),
            1.028,
            0.017 + 0.113 * Math.cos(angle),
          );
        }
        add(
          new RoundedBoxGeometry(0.014, 0.053, 0.014, 2, 0.003),
          edge,
          d * 0.092,
          1.006,
          0.087,
        );
      }
      sculpt(edge, [
        [0.868, 0.005, 0.005, 0, 0.155],
        [1.019, 0.008, 0.006, 0, 0.154],
        [1.128, 0.006, 0.004, 0, 0.144],
      ]);
      for (const d of [-1, 1])
        for (let i = 0; i < 4; i++)
          add(
            new T.SphereGeometry(0.005, 8, 5),
            voidColor,
            d * 0.041,
            0.916 + i * 0.018,
            0.136,
          );
    } else if (!royal) {
      if (rank === "b") {
        // Tapered great helm. The two eye openings are cut from the front
        // panels only. The cheeks and back remain a continuous shell.
        const steel = light ? 0x93938d : 0x585b5f;
        const n = 64;
        const point = (a: number, y: number, radius = 1) => {
          const c = Math.cos(a), s = Math.sin(a);
          const taper = 1 - 0.105 * (y - 0.91) / 0.23;
          const front = Math.max(0, c);
          return new T.Vector3(
            radius * taper * 0.114 * s,
            y - 0.024 * front ** 3 * (1 - T.MathUtils.smoothstep(y, 0.9, 1.015)),
            0.017 + radius * taper * (0.107 * c + 0.032 * front ** 5),
          );
        };
        const sheet = (rows: number[][], color: number, slots = false) => {
          const pos: number[] = [], tri: number[] = [];
          rows.forEach(([y, radius], j) => {
            for (let i = 0; i < n; i++) {
              pos.push(...point(i * 2 * Math.PI / n, y, radius).toArray());
              if (!j) continue;
              const col = Math.min(i, n - i - 1);
              if (slots && j === 3 && col > 0 && col < 9) continue;
              const l = (j - 1) * n + i, k = (j - 1) * n + (i + 1) % n;
              tri.push(l, k, l + n, k, k + n, l + n);
            }
          });
          const g = new T.BufferGeometry();
          g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
          g.setIndex(tri);
          g.computeVertexNormals();
          add(g, color, 0, 0, 0);
        };
        sheet([[0.91, 0], [0.91, 1], [1.024, 1], [1.043, 1],
          [1.128, 1], [1.135, 0.98], [1.145, 0.64], [1.15, 0]], steel, true);
        sheet([[1.012, 0.96], [1.056, 0.96]], voidColor);
        sheet([[0.91, 1], [0.914, 1.025], [0.919, 1]], edge);
        sheet([[1.126, 1], [1.13, 1.018], [1.134, 0.998]], edge);
        const ridge = [0.911, 0.94, 0.97, 1.01, 1.04, 1.13].map((y) => point(0, y));
        add(new T.TubeGeometry(new T.CatmullRomCurve3(ridge), 16, 0.005, 8), edge, 0, 0, 0);
        for (const s of [-1, 1]) {
          for (let j = 0; j < 4; j++) {
            const v = point(s * (0.32 + j * 0.034), 0.936 + j * 0.021);
            add(new T.SphereGeometry(0.0035, 10, 6), voidColor, v.x, v.y, v.z);
          }
          for (const a of [0.92, 1.38, 2.08, 2.8]) {
            const v = point(s * a, 1.032);
            add(new T.SphereGeometry(0.0045, 8, 5), edge, v.x, v.y, v.z);
          }
        }
      } else {
        // Build the open helm around the portrait in its final coordinates,
        // then undo fitPlate so the shell shares the rigid head weights.
        const steel = light ? 0x85847c : 0x4b4b50;
        const fit = (x: number, y: number, z: number) =>
          new T.Vector3(x / (0.795 * 0.9), 0.864 + (y - 0.9945) / 0.82, (z / 0.9 - 0.024) / 0.85);
        const helm = (rows: number[][], color: number) => {
          const pos: number[] = [], tri: number[] = [], n = 48;
          rows.forEach(([y, width, depth, cut], j) => {
            for (let i = 0; i <= n; i++) {
              const a = cut + (2 * Math.PI - 2 * cut) * i / n;
              const c = Math.cos(a);
              const brow = 0.008 * Math.max(0, c) ** 8 * (1 - T.MathUtils.smoothstep(y, 1.13, 1.18));
              const nape = Math.max(0, -c) ** 2 * (1 - T.MathUtils.smoothstep(y, 1.016, 1.095));
              pos.push(...fit(width * Math.sin(a), y + brow - 0.015 * nape, 0.025 + depth * c - 0.014 * nape).toArray());
              if (j && i) {
                const k = (j - 1) * (n + 1) + i - 1;
                tri.push(k, k + 1, k + n + 1, k + 1, k + n + 2, k + n + 1);
              }
            }
          });
          const g = new T.BufferGeometry();
          g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
          g.setIndex(tri);
          g.computeVertexNormals();
          add(g, color, 0, 0, 0);
        };
        helm([[1.118, 0.084, 0.095, 0], [1.122, 0.094, 0.11, 0],
          [1.148, 0.092, 0.104, 0], [1.179, 0.079, 0.089, 0],
          [1.2, 0.06, 0.072, 0], [1.216, 0.033, 0.046, 0],
          [1.222, 0, 0, 0]], steel);
        helm([[1.121, 0.095, 0.111, 0], [1.129, 0.095, 0.11, 0]], brass);
        const cheeks = [[1.016, 0.071, 0.098, 0.67], [1.038, 0.078, 0.097, 0.65],
          [1.074, 0.087, 0.098, 0.81], [1.098, 0.09, 0.098, 0.86],
          [1.126, 0.091, 0.102, 0.74]];
        helm(cheeks, steel);
        helm([[1.016, 0.072, 0.099, 0.67], [1.022, 0.075, 0.1, 0.668]], brass);
        for (const s of [-1, 1]) {
          const cheek = cheeks.map(([y,w,d,a]) =>
              fit(s * w * Math.sin(a), y, 0.025 + d * Math.cos(a)));
          add(new T.TubeGeometry(new T.CatmullRomCurve3(cheek), 16, 0.0045, 6), brass, 0, 0, 0);
          const pin = fit(0.09 * s, 1.107, 0.028);
          add(new T.SphereGeometry(0.012, 12, 8), brass, pin.x, pin.y, pin.z);
        }
        rim(1.14, 0.047, 0.056, brass, 0, 0.001, 0.01);
        // Sweep the crest back from its socket and taper the separate strands.
        for (let j = -3; j <= 3; j++) {
          const u = j / 3;
          const curve = new T.CatmullRomCurve3([
            new T.Vector3(0.009 * j, 1.135, -0.004),
            new T.Vector3(0.012 * j, 1.235 - 0.02 * u * u, -0.046),
            new T.Vector3(0.014 * j, 1.249 - 0.024 * u * u, -0.149),
            new T.Vector3(0.011 * j, 1.184 - 0.026 * u * u, -0.224),
            new T.Vector3(0.015 * j, 1.013 + 0.048 * u * u, -0.276),
          ]);
          const strand = new T.TubeGeometry(curve, 16, 0.013, 6, false);
          const v = strand.getAttribute("position");
          for (let i = 0; i < v.count; i++) {
            const t = Math.floor(i / 7) / 16;
            const q = new T.Vector3()
              .fromBufferAttribute(v, i)
              .lerp(curve.getPointAt(t), t ** 5 * 0.98);
            v.setXYZ(i, q.x, q.y, q.z);
          }
          add(strand, j % 2 ? fabric : lining, 0, 0, 0);
        }
      }
    } else {
      if (rank === "q") {
        // Veil is anchored behind the hair.

        // Long veil and a winged diadem frame the queen's hair.
        sculpt(
          fabric,
          [
            // Down to the waist and close against her back, not standing off it.
            [0.5, 0.02, 0.012, 0, -0.118],
            [0.535, 0.08, 0.026, 0, -0.118],
            [0.62, 0.1, 0.032, 0, -0.115],
            [0.75, 0.114, 0.037, 0, -0.112],
            [0.874, 0.128, 0.05, 0, -0.104],
            // Above the neck the veil grows with the queen's larger head (portraits addPortrait).
            [1.083, 0.112, 0.084, 0, -0.078],
            [1.127, 0.088, 0.064, 0, -0.071],
            [1.163, 0.064, 0.051, 0, -0.057],
            [1.18, 0.013, 0.016, 0, -0.037],
          ],
          0,
          0,
          0.083,
          32,
        );
      }
    }
  }
  joint("Torso", 0, 0.45, 0);
  for (const s of [-1, 1]) {
    const foot = s * (rook ? 0.144 : 0.101);
    if (rook) {
      sculpt(
        mail,
        [
          [0.193, 0.057, 0.066],
          [0.38, 0.082, 0.093],
          [0.454, 0.077, 0.086],
        ],
        foot,
      );
      sculpt(
        iron,
        [
          [0.061, 0.052, 0.061],
          [0.14, 0.063, 0.068],
          [0.237, 0.074, 0.079],
        ],
        foot,
      );
      rim(0.089, 0.061, 0.071, shade, foot);
      sculpt(
        iron,
        [
          [0.003, 0.071, 0.137, 0, 0.054],
          [0.04, 0.069, 0.132, 0, 0.056],
          [0.104, 0.056, 0.077, 0, 0.011],
        ],
        foot,
      );
      for (let j = 0; j < 5; j++) {
        const z = 0.058 + j * 0.029;
        arch(
          add,
          foot,
          0.025,
          z,
          0.074 - 0.002 * j,
          0.081 - j * 0.01,
          0.041,
          j % 2 ? iron : edge,
        );
      }
      rim(0.141, 0.066, 0.075, hide, foot, 0, 0.011);
      rim(0.155, 0.067, 0.076, brass, foot, 0, 0.004);
      rim(0.018, 0.074, 0.14, hide, foot, 0.053);
      sculpt(
        iron,
        [
          [0.209, 0.055, 0.036],
          [0.251, 0.078, 0.057],
          [0.299, 0.058, 0.038],
        ],
        foot,
        0.057,
      );
      rim(0.242, 0.074, 0.082, edge, foot);
    }
    joint(s === 1 ? "BootL" : "BootR", foot, 0.419, 0);

    const x = s * shoulder;
    const elbow = new T.Vector3(x + s * 0.026, 0.578, 0.041);
    const wrist = new T.Vector3(
      x + s * 0.048,
      rook ? 0.436 : 0.476,
      s > 0 ? 0.213 : 0.231,
    );
    const delta = wrist.clone().sub(elbow);
    const bend = new T.Quaternion().setFromUnitVectors(
      new T.Vector3(0, 1, 0),
      delta.clone().normalize(),
    );
    // The arm harness matches the scanned leg harness (portraits): dark,
    // blued steel edged in gilt, not the bright brushed iron of the cuirass.
    // The rook's legs are built here in iron, so its arms stay iron too.
    const armIron = rook ? iron : light ? 0x70706c : 0x47474b,
      armEdge = rook ? edge : brass;
    // The queen's arms are slimmer throughout: sleeve, elbow cop and vambrace.
    const slim = rank === "q" ? 0.78 : 1;
    // Each cuff is perpendicular to the forearm, including in the raised guard.
    function cuff(
      t: number,
      len: number,
      r1: number,
      r2: number,
      color: number,
    ) {
      const p = elbow.clone().lerp(wrist, t);
      add(
        new T.CylinderGeometry(r2 * slim, r1 * slim, len, 16).applyQuaternion(bend),
        color,
        p.x,
        p.y,
        p.z,
      );
    }
    // The queen's arms are bare, with flared leather bracers (anatomy/ladySleeve);
    // the gown's band crosses their tops (anatomy/ladyBodice). No plate.
    const lady = rank === "q";
    if (lady) ladyArm(add, s as 1 | -1, x, elbow, wrist, { skin: LADY_SKIN, bracer: hide, trim: brass });
    else sculpt(
      mail,
      [
        [0.554, 0.049 * slim, 0.049 * slim, s * 0.027, 0.044],
        [0.665, 0.061 * slim, 0.058 * slim, s * 0.01, 0.022],
        [0.746, 0.051 * slim, 0.051 * slim, 0, 0.014],
        [0.77, 0.023, 0.025],
      ],
      x,
    );
    if (rank === "b" || rank === "n") {
      // A single stepped profile keeps the three rolled edges concentric
      // with the shoulder as the arm lifts.
      const profile = [
        [0.075, -0.084], [0.09, -0.084], [0.092, -0.079],
        [0.089, -0.075], [0.087, -0.047], [0.101, -0.047],
        [0.101, -0.042], [0.098, -0.039], [0.096, -0.01],
        [0.111, -0.01], [0.112, -0.005], [0.109, 0],
        [0.105, 0.023], [0.092, 0.047], [0.069, 0.066],
        [0.044, 0.077], [0, 0.083],
      ];
      const cap = new T.LatheGeometry(profile.map(([r, h]) => new T.Vector2(r, h)), 32);
      const tilt = -s * 0.31, px = x - s * 0.014;
      // Bring lower lames outward to follow the biceps under the tilted cap.
      const offset = (h: number) => s * 0.58 * Math.max(0, -h);
      const v = cap.getAttribute("position");
      for (let i = 0; i < v.count; i++) v.setX(i, v.getX(i) + offset(v.getY(i)));
      add(cap.scale(1, 1, 1.09), armIron, px, 0.777, 0.014, tilt);
      for (const [r, h] of [profile[2], profile[6], profile[10]]) {
        const welt = new T.TorusGeometry(r, 0.003, 6, 32).rotateX(Math.PI / 2)
          .scale(1, 1, 1.09).translate(offset(h), h, 0);
        add(welt, light ? 0x99968a : 0x686766, px, 0.777, 0.014, tilt);
      }
    }
    if (rook) {
      // Seated on the cuirass's shoulder rather than hovering beside it.
      const px = x - s * 0.035,
        py = 0.79;
      pauldron(add, s, px, py, 0.124, armIron, brass);
      // Spikes along the crown of the left pauldron (the hammer arm).
      if (s === 1) {
        const tilt = -s * 0.34,
          cx = px + s * 0.018,
          cy = py + 0.009;
        for (const [lz, h] of [
          [-0.07, 0.068],
          [0, 0.095],
          [0.07, 0.068],
        ]) {
          // A point on the top lame's crown, and its outward-leaning normal,
          // turned with the lame.
          const ly = 0.084 * Math.sqrt(1 - (lz / 0.159) ** 2) + 0.004,
            lx = s * 0.02;
          const base = new T.Vector3(lx, ly, lz).applyAxisAngle(new T.Vector3(0, 0, 1), tilt);
          const dir = new T.Vector3(s * 0.25, 1, lz * 1.6).normalize().applyAxisAngle(new T.Vector3(0, 0, 1), tilt);
          const spike = new T.ConeGeometry(0.019, h, 10)
            .translate(0, h / 2, 0)
            .applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), dir));
          add(spike, armEdge, cx + base.x, cy + base.y, base.z);
          add(new T.CylinderGeometry(0.02, 0.022, 0.008, 12).applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), dir)), brass, cx + base.x, cy + base.y, base.z);
        }
      }
    }
    if (!lady) {
    add(new T.SphereGeometry(0.062 * slim, 16, 10), shade, elbow.x, elbow.y, elbow.z);
    // Three overlapping lames taper into the wrist cuff.
    cuff(0.49, delta.length(), 0.056, 0.038, hide);
    cuff(0.27, delta.length() * 0.44, 0.067, 0.061, armIron);
    cuff(0.56, delta.length() * 0.35, 0.062, 0.052, armIron);
    cuff(0.755, delta.length() * 0.23, 0.053, 0.045, armIron);
    cuff(0.43, 0.009, 0.063, 0.062, armEdge);
    cuff(0.66, 0.008, 0.056, 0.055, armEdge);
    cuff(0.11, 0.019, 0.067, 0.066, brass);
    cuff(0.21, 0.009, 0.063, 0.063, shade);
    cuff(0.81, 0.015, 0.05, 0.051, armEdge);
    cuff(0.88, 0.012, 0.049, 0.049, hide);
    cuff(1, 0.045, 0.044, 0.041, mail);
    // Articulated arm harness after period plate (anatomy reference): lames
    // down the upper arm, a couter cupping the elbow with a round fan on its
    // outside, and a flared gauntlet cuff, so the arm reads as jointed steel
    // rather than one straight tube.
    {
      const top = new T.Vector3(x, 0.742, 0.014);
      const upper = elbow.clone().sub(top);
      const along = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), upper.clone().normalize());
      // Three lames, each overlapping the one below it, flaring at its lower
      // armEdge, with a turned rim; the lowest is the widest, over the biceps.
      for (let j = 0; j < 3; j++) {
        const t0 = 0.08 + j * 0.2, t1 = t0 + 0.26;
        const r0 = (0.06 + j * 0.002) * slim, r1 = (0.066 + j * 0.002) * slim;
        const mid = top.clone().addScaledVector(upper, (t0 + t1) / 2);
        const len = upper.length() * (t1 - t0);
        add(new T.CylinderGeometry(r0, r1, len, 18, 1, true).rotateX(Math.PI).applyQuaternion(along), armIron, mid.x, mid.y, mid.z);
        const lip = top.clone().addScaledVector(upper, t1);
        add(new T.TorusGeometry(r1, 0.0032, 5, 20).rotateX(Math.PI / 2).applyQuaternion(along), j === 2 ? brass : armEdge, lip.x, lip.y, lip.z);
      }
      // The couter: a steel cup over the point of the elbow...
      const out = new T.Vector3(s, 0, -0.35).normalize();
      const cup = new T.SphereGeometry(0.069 * slim, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55)
        .scale(1, 1, 0.92)
        .applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(s * 0.45, -0.15, -1).normalize()));
      add(cup, armIron, elbow.x, elbow.y, elbow.z);
      // ...and a dished round fan guarding the inside of the joint's outer face.
      const fanAt = elbow.clone().addScaledVector(out, 0.064 * slim);
      const face = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), out);
      const fan = new T.LatheGeometry(
        [[0.004, -0.004], [0.022, 0.0], [0.04, 0.006], [0.05, 0.013], [0.052, 0.016], [0.049, 0.011], [0.004, 0.002]].map(
          ([r, y]) => new T.Vector2(r * slim, y),
        ),
        24,
      ).applyQuaternion(face);
      add(fan, armIron, fanAt.x, fanAt.y, fanAt.z);
      add(new T.TorusGeometry(0.051 * slim, 0.0026, 5, 24).rotateX(Math.PI / 2).translate(0, 0.0145, 0).applyQuaternion(face), brass, fanAt.x, fanAt.y, fanAt.z);
      add(new T.SphereGeometry(0.0075, 8, 6).scale(1, 0.6, 1).translate(0, 0.004, 0).applyQuaternion(face), brass, fanAt.x, fanAt.y, fanAt.z);
      // The gauntlet's cuff flares out over the wrist.
      cuff(0.93, 0.036, 0.047, 0.061, armIron);
      cuff(0.955, 0.004, 0.061, 0.062, armEdge);
    }
    }
    // The knight carries a tall curved scutum in place of the kite shield.
    const scutum = rank === "n" && s === -1;
    const shield = s === -1 && !rook && rank !== "q" && rank !== "b" && !scutum;
    handProps(true);
    // Gauntlet and weapon are posed together so the fist closes on the handle.
    // The queen's hands are bare: her slim "glove" hand takes her skin colour
    // (templarArms colours a glove by `lining`).
    const glove = lady ? LADY_SKIN : lining;
    templarHand({ add }, s as 1 | -1, rank, { iron: armIron, edge: armEdge, shade, brass, hide, lining: shield ? fabric : glove }, elbow, wrist, shield || scutum);
    if (scutum) {
      // A tall curved scutum: a section of a cylinder round the body, with a
      // brass rim and boss, and the order's cross in strips that follow the
      // curve.
      // Built in place: marked posed so add() does not swing it about a
      // hand pivot chosen from each part's own x (the panels sit at x 0).
      const put = (g: T.BufferGeometry, c: number, px = 0, py = 0, pz = 0) => {
        g.userData.posed = true;
        add(g, c, px, py, pz);
      };
      // Centre the shield on the grip and the boss on the painted cross.
      const cx = wrist.x,
        grip = wrist.y - 0.02,
        R = 0.38,
        front = wrist.z + 0.125,
        bottom = grip - 0.33,
        top = grip + 0.24,
        half = 0.19;
      const panel = (a0: number, a1: number, y0: number, y1: number, lift: number, color: number, flip = false) => {
        const cols = 24,
          rows = 2,
          pos: number[] = [],
          idx: number[] = [];
        for (let j = 0; j <= rows; j++)
          for (let i = 0; i <= cols; i++) {
            const a = a0 + ((a1 - a0) * i) / cols,
              y = y0 + ((y1 - y0) * j) / rows;
            pos.push(cx + (R + lift) * Math.sin(a), y, front - R + (R + lift) * Math.cos(a));
            if (i && j) {
              const p0 = (j - 1) * (cols + 1) + i - 1,
                p1 = p0 + 1,
                p2 = p0 + cols + 1,
                p3 = p2 + 1;
              if (flip) idx.push(p0, p1, p2, p1, p3, p2);
              else idx.push(p0, p2, p1, p1, p2, p3);
            }
          }
        const g = new T.BufferGeometry();
        g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
        g.setIndex(idx);
        g.computeVertexNormals();
        // Material tag only: the painted face and cross (templarArms tagShield).
        if (color === fabric || color === 0x7a2e1a)
          g.setAttribute("mailUV", new T.Float32BufferAttribute(Array.from({ length: 2 * (pos.length / 3) }, (_, k) => (k % 2 ? 0 : PAINT_SENTINEL)), 2));
        put(g, color);
      };
      const span = half / R;
      panel(-span, span, bottom, top, 0, fabric, true);
      panel(-span, span, bottom, top, -0.008, hide);
      // The cross: a vertical strip and a crossbar, just proud of the face.
      const bar = 0.03 / R, crossY = grip + 0.09;
      panel(-bar, bar, bottom + 0.035, top - 0.035, 0.0025, 0x7a2e1a, true);
      panel(-span + 0.03 / R, span - 0.03 / R, crossY - 0.03, crossY + 0.03, 0.0028, 0x7a2e1a, true);
      // Brass rim round the edge.
      const at = (a: number, y: number) =>
        new T.Vector3(cx + (R - 0.004) * Math.sin(a), y, front - R + (R - 0.004) * Math.cos(a));
      const outline = [
        ...Array.from({ length: 13 }, (_, k) => at(-span + (2 * span * k) / 12, top)),
        ...Array.from({ length: 13 }, (_, k) => at(span, top - ((top - bottom) * k) / 12)).slice(1),
        ...Array.from({ length: 13 }, (_, k) => at(span - (2 * span * k) / 12, bottom)).slice(1),
        ...Array.from({ length: 13 }, (_, k) => at(-span, bottom + ((top - bottom) * k) / 12)).slice(1, -1),
      ];
      put(new T.TubeGeometry(new T.CatmullRomCurve3(outline, true, "catmullrom", 0.1), 160, 0.009, 6, true), brass, 0, 0, 0);
      // Undo the arm's horizontal fit so the brass stays circular in front view.
      put(new T.SphereGeometry(0.043, 24, 12, 0, 2 * Math.PI, 0, Math.PI / 2)
        .rotateX(Math.PI / 2).scale(1 / 0.795, 1, 0.74), brass, cx, crossY, front + 0.003);
      put(new T.TorusGeometry(0.044, 0.004, 8, 32).scale(1 / 0.795, 1, 1), edge, cx, crossY, front + 0.002);
    }
    // The pawn's kite shield and the king's heater shield are built in the
    // fist's frame with the hand (templarArms), so the grip stays in it.
    handProps(false);
    joint(s === 1 ? "ArmL" : "ArmR", x, 0.758, 0);
  }
}
