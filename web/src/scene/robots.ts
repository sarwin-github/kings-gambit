import { buildHand } from "./anatomy/hands";
import { placeHand, wristMatrix } from "./anatomy/mount";
import * as T from "three";
import type { Faction, PieceKind } from "../core/types";

import type { Tools } from "./templar";

// Clockwork reliquaries. Each fitting is baked into the nearest moving part.
export function robots(
  side: Faction,
  rank: PieceKind,
  tools: Tools,
) {
  const { joint } = tools;
  // Rebound while the helm is built, so the whole head (and its crest) is
  // modelled at full size and then scaled down about the neck.
  let { add, sculpt } = tools;
  function shrinkHead(k: number, pivot: number) {
    add = (g, c, x, y, z, tilt) =>
      tools.add(g.scale(k, k, k), c, k * x, pivot + k * (y - pivot), k * z, tilt);
    sculpt = (c, rings, x = 0, z = 0, folds, count) =>
      tools.sculpt(
        c,
        rings.map(([y, rx, rz, dx = 0, dz = 0]) => [pivot + k * (y - pivot), k * rx, k * rz, k * dx, k * dz]),
        k * x,
        k * z,
        folds,
        count,
      );
  }
  const white = side === "w",
    bastion = rank === "r",
    monarch = rank === "k",
    regent = rank === "q";
  const iron = 0x25262b,
    hollow = 0x090e15,
    patina = 0x35655f,
    light = 0x00deff;
  // Polished bronze hulls over dark steel underlayers (white), or dark
  // gunmetal with bronze-worn edges (black); cyan light in the seams.
  const plate = white ? 0xb98243 : 0x34302c,
    bevel = white ? 0xe0b36a : 0x8c6a40,
    steel = white ? 0x45464b : 0x26272b;
  const brass = monarch || regent ? 0xd09d58 : 0xa47847;
  // Proportions of a slim, human-built android: compact shoulders, a broad
  // chest tapering to a narrow ribbed waist, slim limbs. The bastion (rook)
  // stays the heavy frame.
  const shoulder = bastion ? 0.255 : regent ? 0.168 : 0.18,
    chest = bastion ? 0.19 : regent ? 0.122 : 0.135,
    waist = chest * 0.56,
    depth = bastion ? 0.132 : 0.106,
    hips = bastion ? 0.165 : 0.122,
    limb = bastion ? 1.3 : regent ? 0.92 : 1;
  const sides = [-1, 1];
  // The chest plate's sections: [y, half-width, half-depth].
  const trunk: [number, number, number][] = [
    [0.615, waist * 1.12, depth * 0.72],
    [0.665, chest * 0.88, depth * 0.9],
    [0.72, chest, depth],
    [0.79, chest * 1.03, depth * 0.97],
    [0.828, chest * 0.88, depth * 0.84],
    [0.852, chest * 0.62, depth * 0.7],
  ];
  // Depth of the chest plate's front face at (x, y): the plates are
  // superellipses (exponent 3.2, see armyFigures' squircle).
  function hull(x: number, y: number) {
    let i = 0;
    while (i < trunk.length - 2 && y > trunk[i + 1][0]) i++;
    const [y0, rx0, rz0] = trunk[i], [y1, rx1, rz1] = trunk[i + 1];
    const t = T.MathUtils.clamp((y - y0) / (y1 - y0), 0, 1);
    const rx = rx0 + (rx1 - rx0) * t, rz = rz0 + (rz1 - rz0) * t;
    return rz * Math.max(0, 1 - Math.min(1, Math.abs(x) / rx) ** 3.2) ** (1 / 3.2);
  }
  // A hydraulic ram between two points: a brass barrel over a steel rod,
  // with collars at both ends.
  function ram(a: T.Vector3, b: T.Vector3, r: number) {
    const dir = b.clone().sub(a), length = dir.length();
    const turn = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), dir.clone().normalize());
    const piece = (from: number, to: number, radius: number, c: number) => {
      const mid = a.clone().addScaledVector(dir, (from + to) / 2);
      add(new T.CylinderGeometry(radius, radius, length * (to - from), 8).applyQuaternion(turn), c, mid.x, mid.y, mid.z);
    };
    piece(0, 0.55, r * 1.45, brass);
    piece(0.5, 1, r * 0.8, steel);
    piece(0, 0.06, r * 1.9, iron);
    piece(0.94, 1, r * 1.6, iron);
  }
  function axis(
    x: number,
    y: number,
    z: number,
    r: number,
    length: number,
    c: number,
    dir: "x" | "y" | "z" = "y",
    tilt = 0,
  ) {
    const g = new T.CylinderGeometry(r, r, length, 10);
    if (dir === "x") g.rotateZ(Math.PI / 2);
    if (dir === "z") g.rotateX(Math.PI / 2);
    add(g, c, x, y, z, tilt);
  }
  function rimBand(x: number, y: number, rx: number, rz: number, h: number) {
    sculpt(brass, [
      [y - h / 2, rx, rz],
      [y, rx + 0.004, rz + 0.004],
      [y + h / 2, rx, rz],
    ], x);
  }
  function dial(x: number, y: number, z: number, r: number, back = false) {
    const dir = back ? -1 : 1;
    axis(x, y, z, r, 0.032, brass, "z");
    axis(x, y, z + 0.018 * dir, r * 0.83, 0.017, hollow, "z");
    add(
      new T.TorusGeometry(r * 0.56, r * 0.083, 5, 16),
      patina,
      x,
      y,
      z + 0.027 * dir,
    );
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      add(
        new T.BoxGeometry(0.012, r * 0.24, 0.01),
        bevel,
        x + r * 0.7 * Math.sin(a),
        y + r * 0.7 * Math.cos(a),
        z + 0.028 * dir,
        -a,
      );
    }
    axis(x, y, z + 0.032 * dir, r * 0.36, 0.013, light, "z");
  }
  function pinnacle(
    x: number,
    y: number,
    z: number,
    h: number,
    r: number,
    c: number,
    lean = 0,
  ) {
    sculpt(
      c,
      [
        [y, r, r],
        [y + h * 0.24, r * 0.83, r * 0.83, lean * 0.15],
        [y + h * 0.75, r * 0.43, r * 0.43, lean * 0.8],
        [y + h, 0.001, 0.001, lean],
      ],
      x,
      z,
      0,
      6,
    );
  }
  // The dark core: a narrow spine and waist under the plating.
  sculpt(iron, [
    [0.38, hips * 0.8, depth * 0.72],
    [0.5, waist * 0.9, depth * 0.6],
    [0.62, chest * 0.78, depth * 0.72],
    [0.806, chest * 0.95, depth * 0.86],
    [0.857, 0.066, 0.06],
  ]);
  // A V-shaped chest plate: broad over the pectorals, tapering to the waist.
  sculpt(plate, trunk);
  // The sternum ridge, raised in brass down the centre of the plate.
  sculpt(bevel, [0.645, 0.72, 0.8].map((y): [number, number, number] => [y, 0.011, hull(0, y) + 0.005]));
  // The lower edge of the pectoral plate: a raised chevron meeting at the
  // sternum, and a second, shorter one under it.
  for (const [low, high, inset] of [[0.676, 0.748, 0.002], [0.648, 0.69, 0.0]]) {
    const points = Array.from({ length: 13 }, (_, k) => {
      const u = (k - 6) / 6, px = u * chest * (inset ? 0.86 : 0.5);
      const py = low + (high - low) * Math.abs(u) ** 1.2;
      return new T.Vector3(px, py, hull(px, py) + 0.002);
    });
    add(new T.TubeGeometry(new T.CatmullRomCurve3(points), 28, inset ? 0.006 : 0.0045, 6), bevel, 0, 0, 0);
  }
  // The ribbed waist: horizontal slats stacked up from the belt, widening
  // into the chest, over the dark core.
  for (let k = 0; k < 6; k++) {
    const t = k / 5, y = 0.512 + 0.022 * k;
    const rx = waist * 1.05 + (chest * 0.8 - waist * 1.05) * t ** 1.4,
      rz = depth * (0.66 + 0.12 * t);
    sculpt(steel, [
      [y - 0.008, rx * 0.93, rz * 0.9],
      [y - 0.002, rx, rz],
      [y + 0.006, rx * 0.98, rz * 0.97],
      [y + 0.0095, rx * 0.9, rz * 0.86],
    ]);
  }
  // Trapezius yoke rising from the chest plate to the collar.
  sculpt(steel, [
    [0.8, chest * 0.9, depth * 0.86],
    [0.835, chest * 0.92, depth * 0.82],
    [0.862, chest * 0.5, depth * 0.56],
  ]);
  axis(0, 0.868, 0, 0.06, 0.109, iron);
  axis(0, 0.84, 0, 0.096, 0.018, brass);
  for (const s of sides) {
    // Twin coolant cylinders on the back, and vent rods over the shoulder blades.
    const bx = s * chest * 0.48;
    axis(bx, 0.66, -(hull(bx, 0.66) - 0.012), 0.026 * limb, 0.27, steel);
    for (const y of [0.54, 0.78])
      axis(bx, y, -(hull(bx, Math.min(y, 0.76)) - 0.012), 0.031 * limb, 0.018, brass);
    for (let i = 0; i < 3; i++) {
      const vx = s * (chest * 0.62 + 0.018 * i);
      axis(vx, 0.795, -(hull(vx, 0.795) - 0.004), 0.009, 0.08, patina, "y", -s * 0.34);
    }
    // Small hip plates over the top of each thigh.
    sculpt(
      plate,
      [
        [0.385, 0.026, 0.048, s * 0.012],
        [0.42, 0.04, 0.074 * limb, s * 0.006],
        [0.475, 0.036, 0.07 * limb],
      ],
      s * (hips - 0.012),
    );
  }
  // Pelvis plate under a brass belt, with a front guard between the thighs.
  sculpt(plate, [
    [0.395, hips * 0.84, depth * 0.8],
    [0.43, hips, depth * 0.88],
    [0.472, hips * 0.9, depth * 0.82],
    [0.5, waist * 1.04, depth * 0.66],
  ]);
  sculpt(brass, [
    [0.47, hips * 0.88, depth * 0.8],
    [0.481, hips * 0.84 + 0.004, depth * 0.78 + 0.004],
    [0.492, waist * 1.12, depth * 0.7],
  ]);
  sculpt(plate, [
    [0.37, 0.01, 0.008, 0, depth * 0.72],
    [0.392, 0.036 * limb, 0.024, 0, depth * 0.76],
    [0.43, 0.05 * limb, 0.03, 0, depth * 0.76],
    [0.462, 0.046 * limb, 0.026, 0, depth * 0.72],
  ]);
  dial(0, 0.735, hull(0, 0.735) - 0.006, 0.04);
  dial(0, 0.71, -(hull(0, 0.71) - 0.006), 0.046, true);
  // A compact head on the slim frame (about seven and a half heads tall).
  shrinkHead(0.86, 0.87);
  // A sculpted helm: a rounded skull over a narrower, jutting faceplate, one
  // glowing visor slit across the eyes, angled cheek guards, a vented chin
  // and cables running down into the collar.
  sculpt(hollow, [
    [0.872, 0.056, 0.066, 0, 0.022],
    [0.95, 0.09, 0.096],
    [1.04, 0.094, 0.094],
  ]);
  sculpt(plate, [
    [0.962, 0.1, 0.106, 0, -0.01],
    [1.005, 0.116, 0.122, 0, -0.008],
    [1.065, 0.114, 0.118, 0, -0.01],
    [1.115, 0.09, 0.094, 0, -0.016],
    [1.146, 0.048, 0.052, 0, -0.02],
    [1.158, 0.008, 0.008, 0, -0.02],
  ]);
  // Faceplate, brow to chin.
  sculpt(plate, [
    [0.884, 0.044, 0.036, 0, 0.072],
    [0.925, 0.068, 0.052, 0, 0.07],
    [0.972, 0.086, 0.06, 0, 0.066],
    [1.028, 0.09, 0.058, 0, 0.062],
    [1.052, 0.066, 0.036, 0, 0.06],
  ]);
  // A raised brow ridge in brass over the visor.
  sculpt(bevel, [
    [1.012, 0.091, 0.06, 0, 0.066],
    [1.022, 0.094, 0.063, 0, 0.066],
    [1.032, 0.09, 0.059, 0, 0.063],
  ]);
  const front = (t: number, y: number, inset: number, rx = 0.09, rz = 0.061, cz = 0.066) =>
    new T.Vector3((rx - inset) * Math.sin(t), y, cz + (rz - inset) * Math.cos(t));
  const strip = (from: number, to: number, y: number, r: number, inset: number, c: number) =>
    add(new T.TubeGeometry(new T.CatmullRomCurve3(Array.from({ length: 9 }, (_, k) => front(from + ((to - from) * k) / 8, y, inset))), 24, r, 6), c, 0, 0, 0);
  // The visor: a dark recess holding a lit slit, brightest at the eyes.
  strip(-1.05, 1.05, 0.995, 0.0105, -0.001, hollow);
  strip(-0.98, 0.98, 0.995, 0.0058, -0.007, light);
  for (const s of sides) {
    add(new T.SphereGeometry(1, 10, 6).scale(0.016, 0.0065, 0.006), light, front(s * 0.42, 0.995, -0.006).x, 0.995, front(s * 0.42, 0.995, -0.006).z, 0);
    // Cheek guards, angled back from the jaw.
    sculpt(
      plate,
      [
        [0.878, 0.012, 0.03, -s * 0.03, 0.05],
        [0.93, 0.026, 0.05, 0, 0.034],
        [0.975, 0.024, 0.052, 0, 0.022],
      ],
      s * 0.088,
      0.03,
      0,
      7,
    );
    // Audio pods on the temples.
    axis(s * 0.118, 1.0, -0.012, 0.042, 0.03, steel, "x");
    axis(s * 0.134, 1.0, -0.012, 0.028, 0.012, brass, "x");
    axis(s * 0.141, 1.0, -0.012, 0.012, 0.006, light, "x");
    // Neck cables into the collar.
    for (let k = 0; k < 2; k++)
      axis(s * (0.034 + 0.02 * k), 0.866, -0.01 - 0.026 * k, 0.0075, 0.08, iron, "y", s * 0.18);
  }
  // Chin vents.
  for (let k = 0; k < 3; k++)
    add(new T.BoxGeometry(0.036 - k * 0.006, 0.0045, 0.01), hollow, 0, 0.904 + k * 0.013, 0.108 + k * 0.004);

  for (const s of sides) {
    if (regent || monarch)
      for (let i = 0; i < 4; i++)
        pinnacle(
          s * (0.115 + i * 0.014),
          0.974,
          -0.038,
          regent ? 0.229 - i * 0.02 : 0.101,
          0.023,
          brass,
          s * 0.058,
        );
  }
  // Six silhouettes: crown, aureole, organ pipes, mitre, swept crest, sentry.
  if (monarch) {
    axis(0, 1.095, 0, 0.148, 0.051, brass);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      pinnacle(
        0.124 * Math.sin(a),
        1.11,
        0.124 * Math.cos(a),
        i % 2 ? 0.117 : 0.219,
        0.036,
        brass,
        0.049 * Math.sin(a),
      );
      add(
        new T.OctahedronGeometry(0.021),
        light,
        0.15 * Math.sin(a),
        1.092,
        0.15 * Math.cos(a),
      );
    }
  } else if (regent) {
    for (const r of [0.253, 0.294])
      add(new T.TorusGeometry(r, 0.012, 6, 32), brass, 0, 1.025, -0.153);
    for (let i = -5; i <= 5; i++) {
      const a = (i * Math.PI) / 10;
      axis(
        0.29 * Math.sin(a),
        1.025 + 0.29 * Math.cos(a),
        -0.153,
        0.011,
        0.136,
        brass,
        "y",
        -a,
      );
      add(
        new T.OctahedronGeometry(0.022),
        light,
        0.36 * Math.sin(a),
        1.025 + 0.36 * Math.cos(a),
        -0.153,
      );
    }
  } else if (bastion) {
    // Organ pipes stand on the back plate, at body scale.
    ({ add, sculpt } = tools);
    for (const s of sides)
      for (let i = 0; i < 3; i++) {
        const x = s * (0.07 + i * 0.06),
          y = 1.243 - i * 0.077;
        // Seated on the back plate, not hovering behind it.
        const z = -(hull(x, 0.72) + 0.02);
        axis(x, (y + 0.7) / 2, z, 0.036, y - 0.7, steel);
        axis(x, y, z, 0.042, 0.038, brass);
        axis(x, y + 0.02, z, 0.029, 0.007, hollow);
      }
  } else if (rank === "b") {
    // A mitre helm: two smooth plates rising to a blunt peak, banded at the
    // brow, split by a brass ridge, with a light set in the front plate.
    sculpt(plate, [
      [1.06, 0.13, 0.118],
      [1.12, 0.136, 0.1],
      [1.18, 0.118, 0.072],
      [1.235, 0.074, 0.04],
      [1.26, 0.018, 0.012],
    ]);
    rimBand(0, 1.07, 0.133, 0.121, 0.022);
    sculpt(bevel, [
      [1.08, 0.01, 0.123],
      [1.18, 0.009, 0.078],
      [1.255, 0.004, 0.03],
    ]);
    add(new T.OctahedronGeometry(1).scale(0.016, 0.028, 0.008), light, 0, 1.15, 0.096);
    for (const s of sides)
      add(new T.OctahedronGeometry(1).scale(0.006, 0.012, 0.004), light, s * 0.042, 1.115, 0.1, s * 0.2);
  } else if (rank === "n") {
    // A swept fin crest, like a helm's comb drawn back into a blade, with a
    // light strip down its leading edge and small receptor fins at the temples.
    sculpt(plate, [
      [1.08, 0.016, 0.1, 0, 0.01],
      [1.16, 0.014, 0.1, 0, -0.035],
      [1.22, 0.01, 0.078, 0, -0.095],
      [1.255, 0.004, 0.04, 0, -0.16],
    ]);
    sculpt(bevel, [
      [1.06, 0.022, 0.108, 0, 0.012],
      [1.085, 0.02, 0.106, 0, 0.008],
    ]);
    for (let i = 0; i < 5; i++)
      add(new T.SphereGeometry(1, 6, 4).scale(0.005, 0.009, 0.005), light, 0, 1.105 + i * 0.03, 0.1 - i * 0.032);
    for (const s of sides)
      sculpt(bevel, [
        [1.0, 0.008, 0.03, 0, 0.0],
        [1.06, 0.006, 0.026, s * 0.01, -0.03],
        [1.1, 0.002, 0.01, s * 0.018, -0.07],
      ], s * 0.14, 0, 0, 7);
  } else axis(0, 1.08, 0, 0.124, 0.029, brass);
  ({ add, sculpt } = tools);
  joint("Torso", 0, 0.45, 0);
  for (const s of sides) {
    const x = s * shoulder,
      foot = s * (bastion ? 0.118 : 0.08);
    // Leg thickness: the bastion's legs are heavier.
    const L = bastion ? 1.18 : 1;
    axis(foot, 0.255, 0, 0.038 * L, 0.377, iron);
    // The knee is a visible hinge: an iron drum between the shin and thigh
    // plates, which stop short of it, so the leg reads as jointed.
    axis(foot, 0.235, -0.004, 0.04 * L, 0.1 * L, iron, "x");
    axis(foot, 0.235, -0.004, 0.043 * L, 0.018, steel, "x");
    for (const d of sides) axis(foot + d * 0.052 * L, 0.235, -0.004, 0.024 * L, 0.01, brass, "x");
    for (const d of sides)
      axis(foot + d * 0.03 * L, 0.135, -0.036 * L, 0.01, 0.13, brass);
    // A segmented shin: two greave plates with a dark seam between them,
    // swelling at the calf and slim at the ankle.
    sculpt(
      plate,
      [
        [0.06, 0.04 * L, 0.044 * L, 0, 0.004],
        [0.09, 0.045 * L, 0.052 * L],
        [0.132, 0.048 * L, 0.056 * L, 0, -0.004],
        [0.143, 0.043 * L, 0.05 * L, 0, -0.004],
      ],
      foot,
      0.006,
    );
    sculpt(
      plate,
      [
        [0.15, 0.047 * L, 0.054 * L, 0, -0.004],
        [0.178, 0.052 * L, 0.062 * L, 0, -0.008],
        [0.203, 0.049 * L, 0.057 * L, 0, -0.004],
        [0.214, 0.04 * L, 0.046 * L],
      ],
      foot,
      0.006,
    );
    // A rounded knee pad, seated on top of the shin (below the hinge, so it
    // never tears when the knee bends): a dark cushion in a bevelled rim.
    const pad = (c: number, w: number, d: number, z: number) =>
      sculpt(c, [
        [0.181, w * 0.7, d * 0.6],
        [0.188, w * 0.96, d * 0.92],
        [0.216, w, d],
        [0.224, w * 0.74, d * 0.62],
      ], foot, z);
    pad(bevel, 0.042 * L, 0.016, 0.05 * L);
    pad(steel, 0.036 * L, 0.02, 0.052 * L);
    // Angular armoured foot: an octagonal steel instep over a treaded iron
    // sole, three faceted toe lames stepping down to a pointed toe, and a heel.
    const FW = 0.062 * L, FL = 0.13 * L, FZ = 0.04;
    sculpt(
      steel,
      [
        [0, FW, FL],
        [0.035, FW * 1.02, FL],
        [0.065, FW * 0.84, FL * 0.72, 0, -0.012],
        [0.095, 0.042 * L, 0.048 * L, 0, -0.03],
      ],
      foot,
      FZ,
      0,
      8,
    );
    sculpt(
      iron,
      [
        [-0.001, FW * 1.05, FL * 1.04],
        [0.014, FW * 1.06, FL * 1.05],
        [0.015, 0.002, 0.002],
      ],
      foot,
      FZ,
      0,
      8,
    );
    for (let j = 0; j < 5; j++)
      add(new T.BoxGeometry(FW * 1.7, 0.005, 0.009), iron, foot, 0.0005, FZ - FL * 0.8 + j * FL * 0.4);
    for (let j = 0; j < 3; j++) {
      const dz = FL * (0.28 + 0.19 * j),
        top = 0.072 - j * 0.016,
        rx = FW * (0.97 - 0.05 * j),
        rz = FL * (0.6 - 0.12 * j);
      sculpt(
        j === 0 ? bevel : plate,
        [
          [0.014, rx, rz, 0, dz],
          [top - 0.008, rx * 0.96, rz * 0.92, 0, dz - 0.004],
          [top, rx * 0.84, rz * 0.78, 0, dz - 0.008],
          [top + 0.0005, 0.002, 0.002, 0, dz - 0.008],
        ],
        foot,
        FZ,
        0,
        8,
      );
    }
    sculpt(
      steel,
      [
        [0.012, 0.03 * L, 0.022, 0, -FL * 0.82],
        [0.058, 0.026 * L, 0.02, 0, -FL * 0.78],
        [0.0585, 0.002, 0.002, 0, -FL * 0.78],
      ],
      foot,
      FZ,
      0,
      8,
    );
    // Armoured thigh, so the leg is not a bare rod above the knee.
    sculpt(
      plate,
      [
        [0.262, 0.046 * L, 0.05 * L, 0, 0.008],
        [0.32, 0.058 * L, 0.064 * L, 0, 0.01],
        [0.39, 0.064 * L, 0.07 * L, 0, 0.006],
        [0.445, 0.06 * L, 0.066 * L],
      ],
      foot,
    );
    joint(s === 1 ? "BootL" : "BootR", foot, 0.419, 0);

    // Arm thickness by rank.
    const A = limb;
    axis(x, 0.664, 0, 0.034 * A, 0.227, iron);
    // The elbow is a ball centred on the elbow pivot, so the joint stays
    // closed however far the guard folds the forearm.
    add(new T.SphereGeometry(0.039 * A, 18, 14), steel, x, 0.6, 0.026);
    for (const d of sides) axis(x + d * 0.036 * A, 0.6, 0.026, 0.019 * A, 0.012, iron, "x");
    // A fitted pauldron: layered lames over the shoulder, not a ball.
    const span = bastion ? 0.1 : regent ? 0.058 : 0.064;
    sculpt(
      plate,
      [
        [0.7, span * 0.92, 0.07 * A],
        [0.735, span + 0.006, 0.082 * A],
        [0.8, span, 0.08 * A],
        [0.845, span * 0.66, 0.058 * A],
        [0.862, 0.022, 0.032],
      ],
      x,
    );
    sculpt(
      bevel,
      [
        [0.69, span + 0.004, 0.076 * A],
        [0.703, span + 0.009, 0.081 * A],
        [0.716, span + 0.003, 0.076 * A],
      ],
      x,
    );
    // A raised fin along the outside of the pauldron (it replaces the round
    // cap that used to sit there).
    sculpt(bevel, [
      [0.73, 0.006, 0.05 * A],
      [0.79, 0.007, 0.052 * A],
      [0.83, 0.004, 0.032 * A],
    ], x + s * (span - 0.001), 0, 0, 6);
    if (bastion) pinnacle(x, 0.833, 0, 0.208, 0.049, steel, s * 0.063);
    // Upper arm: a bicep plate over the dark core.
    sculpt(
      plate,
      [
        [0.612, 0.038 * A, 0.042 * A],
        [0.645, 0.045 * A, 0.049 * A],
        [0.69, 0.044 * A, 0.048 * A],
        [0.705, 0.038 * A, 0.042 * A],
      ],
      x,
    );
    // Forearm guard, angled forward from the elbow to the wrist and flared
    // a little toward the wrist.
    sculpt(
      plate,
      [
        [0.392, 0.036 * A, 0.04 * A, 0, 0.128],
        [0.43, 0.045 * A, 0.05 * A, 0, 0.106],
        [0.5, 0.044 * A, 0.047 * A, 0, 0.054],
        [0.552, 0.036 * A, 0.04 * A, 0, 0.012],
      ],
      x,
    );
    sculpt(bevel, [
      [0.405, 0.007, 0.008, s * 0.04 * A, 0.12],
      [0.47, 0.008, 0.009, s * 0.044 * A, 0.074],
      [0.535, 0.006, 0.007, s * 0.036 * A, 0.026],
    ], x, 0, 0, 6);

    // Compact armoured fist: short, broad, hinged segments on pins.
    const hand = buildHand("mech", { kind: "grip", radius: 0.012 }, s as 1 | -1, bastion ? 0.155 : 0.125);
    for (const part of hand.parts) part.geometry.scale(1, 1.15, 1.08);
    hand.wrist.y *= 1.15;
    hand.wrist.z *= 1.08;
    placeHand(
      hand,
      wristMatrix(
        s as 1 | -1,
        hand,
        new T.Vector3(x, 0.378, 0.148),
        new T.Vector3(0, -0.86, 0.5),
        new T.Vector3(-s, 0, 0.12),
      ),
    );
    for (const part of hand.parts) add(part.geometry, part.role === "joint" ? iron : steel, 0, 0, 0);
    axis(x, 0.386, 0.143, 0.036 * A, 0.03, brass);
    // Hydraulics: behind the upper arm, and along the inside of the forearm.
    ram(new T.Vector3(x, 0.705, -0.044 * A), new T.Vector3(x, 0.615, -0.04 * A), 0.007);
    ram(new T.Vector3(x - s * 0.036 * A, 0.54, 0.018), new T.Vector3(x - s * 0.03 * A, 0.425, 0.104), 0.0055);
    joint(s === 1 ? "ArmL" : "ArmR", x, 0.758, 0);
  }
}
