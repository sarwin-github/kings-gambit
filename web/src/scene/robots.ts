import { robotWeapon, twoHanded, GUN_PITCH } from "./robotWeapon";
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
  // Ceramic outer shells, dark frames and replaceable brass trim.
  const plate = white ? 0xc8beb0 : 0x555458,
    bevel = white ? 0xa8815b : 0x996b49,
    steel = white ? 0x465261 : 0x242931;
  const brass = monarch || regent ? 0xb58a57 : 0x896348;
  // Eight-sided pressings. Share normals within a plane only, preserving
  // the breaks between the broad face, corner cuts and bevels after rigging.
  type Section = [y: number, width: number, depth: number, dx?: number, dz?: number, rake?: number];
  function shell(c: number, sections: Section[], x = 0, z = 0) {
    const corners = [[-0.65,1],[0.65,1],[1,0.55],[1,-0.55],[0.65,-1],[-0.65,-1],[-1,-0.55],[-1,0.55]];
    // Cut a narrow bevel along each vertical crease, then break the
    // top and bottom edges. Clamp the cut for small visor details.
    const cut = Math.min(0.0032, ...sections.map(([, w, d]) => Math.min(w, d) * 0.12));
    const rings = sections.map(([y, w, d, dx = 0, dz = 0, rake = 0]) => {
      const outline = corners.map(([u, v]) => new T.Vector3(dx + w*u, y + rake*u, dz + d*v));
      return outline.flatMap((p, i) => [7, 1].map(offset => {
        const q = outline[(i + offset) % 8];
        return p.clone().lerp(q, Math.min(0.2, cut / p.distanceTo(q)));
      }));
    });
    for (const top of [true, false]) {
      const end = top ? rings.length - 1 : 0;
      const centre = rings[end].reduce((sum, p) => sum.add(p), new T.Vector3()).multiplyScalar(1 / 16);
      const lip = rings[end].map((p, i) => {
        const next = rings[end + (top ? -1 : 1)][i];
        const q = p.clone().lerp(next, Math.min(0.22, cut / p.distanceTo(next)));
        p.lerp(centre, cut / p.distanceTo(centre));
        return q;
      });
      rings.splice(top ? end : 1, 0, lip);
    }
    const positions: number[] = [], indices: number[] = [];
    for (let j = 1; j < rings.length; j++) for (let i = 0; i < 16; i++) {
      const next = (i + 1) % 16, p = positions.length / 3;
      for (const point of [rings[j-1][i], rings[j-1][next], rings[j][next], rings[j][i]])
        positions.push(point.x, point.y, point.z);
      indices.push(p, p+1, p+2, p, p+2, p+3);
    }
    for (const end of [0, rings.length - 1]) {
      const p = positions.length / 3;
      for (const point of rings[end]) positions.push(point.x, point.y, point.z);
      for (let i = 1; i < 15; i++) indices.push(p, p+(end ? i : i+1), p+(end ? i+1 : i));
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position",new T.Float32BufferAttribute(positions,3));
    g.setIndex(indices);
    g.computeVertexNormals();
    add(g,c,x,0,z);
  }
  // Size the arm pivots with the cuirass to keep the socket covered.
  const heavy = monarch || rank === "n";
  const chest = bastion ? 0.198 : heavy ? 0.16 : regent ? 0.129 : rank === "b" ? 0.136 : 0.146,
    shoulder = chest + (bastion ? 0.057 : 0.045),
    waist = chest * (regent ? 0.6 : 0.65),
    depth = bastion ? 0.138 : heavy ? 0.117 : 0.106,
    hips = bastion ? 0.17 : heavy ? 0.135 : 0.122,
    limb = bastion ? 1.32 : heavy ? 1.16 : regent ? 0.95 : 1.06;
  const sides = [-1, 1];
  // The chest plate's sections: [y, half-width, half-depth].
  const trunk: [number, number, number][] = [
    [0.615, waist * 1.12, depth * 0.72],
    [0.665, chest * 0.88, depth * 0.9],
    [0.715, chest, depth],
    [0.755, chest * 1.05, depth * 1.035],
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
  function hose(points: number[][], radius = 0.007) {
    const path = new T.CatmullRomCurve3(points.map(([x,y,z]) => new T.Vector3(x,y,z)));
    add(new T.TubeGeometry(path, 10, radius, 6), iron, 0, 0, 0);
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
  // The dark core: a narrow spine and waist under the plating.
  sculpt(iron, [
    [0.38, hips * 0.8, depth * 0.72],
    [0.5, waist * 0.9, depth * 0.6],
    [0.62, chest * 0.78, depth * 0.72],
    [0.806, chest * 0.95, depth * 0.86],
    [0.857, 0.066, 0.06],
  ]);
  // A V-shaped chest plate: broad over the pectorals, tapering to the waist.
  shell(steel, trunk);
  // The breastplate is built in layers, like the lames of plate armour:
  // a gorget lame at the top, a broad pectoral plate over the chest, and two
  // narrower lames stepping down toward the core, each tucked under the edge
  // of the one above (the same overlap as the waist bands below the core).
  // Like the shoulders and joints, each white plate is mounted on dark
  // steel that shows as a band along its lower edge: the layers read by
  // their edges, with no lines painted across them. The band sits wholly
  // inside the plate's outline (a few millimetres in), so no face of it lies
  // on a face of the plate and nothing flickers.
  const front = depth * 0.8;
  // [y, half-width, half-depth, forward offset] of each layer's sections.
  const layers: [number, number, number, number][][] = [
    // The pectoral plate.
    [[0.738, 0.84, 0.36, 1], [0.762, 0.92, 0.42, 1], [0.796, 0.94, 0.43, 0.99],
      [0.828, 0.82, 0.34, 0.92], [0.848, 0.55, 0.22, 0.85]],
    // The upper lame, under the pectoral's lower edge.
    [[0.701, 0.68, 0.3, 0.97], [0.724, 0.79, 0.34, 0.975], [0.752, 0.83, 0.35, 0.95]],
    // The lower lame, cut narrow over the core.
    [[0.668, 0.34, 0.17, 0.95], [0.688, 0.53, 0.26, 0.95], [0.714, 0.66, 0.29, 0.935]],
    // The gorget lame across the top, lapping over the pectoral plate.
    [[0.818, 0.62, 0.32, 0.94], [0.842, 0.6, 0.29, 0.91], [0.862, 0.44, 0.2, 0.87]],
  ];
  layers.forEach((layer, k) => {
    shell(plate, layer.map(([y, w, d, f]) => [y, chest * w, depth * d, 0, front * f] as Section));
    // The gorget tucks under the pectoral: its band would never show.
    if (k < 3) {
      const [y0, w0, d0, f0] = layer[0];
      shell(steel, [y0 - 0.0075, y0 + 0.006].map((y) => [y, chest * w0 * 0.97, depth * d0, 0, front * f0 - 0.0018] as Section));
    }
    // A rivet at each lower corner, fixing the plate to its underplate.
    const [y, w, d, f] = layer[0];
    const face = front * f + depth * d;
    for (const s of sides) axis(s * chest * w * 0.5, y + 0.0085, face + 0.0012, 0.0032, 0.004, bevel, "z");
  });
  // The pectoral plate's flat front faces forward from y 0.762 to 0.796.
  // Each rank wears its own kit there, always off-centre: the plate's upper
  // edge carries a row of bolts where the gorget tucks under it.
  {
    const pec = depth * 1.222;
    for (const s of sides) for (const [x, y] of [[0.22, 0.822], [0.42, 0.815], [0.6, 0.802]]) {
      const z = depth * (1.222 - Math.max(0, y - 0.796) / 0.032 * 0.146);
      axis(s * chest * x, y, z + 0.0008, 0.0028, 0.004, bevel, "z", 0);
    }
    const kit = (g: T.BufferGeometry, c: number, x: number, y: number, z: number, tilt = 0) =>
      add(g, c, chest * x, y, pec + z, tilt);
    if (rank === "p") {
      // Infantry: an ammunition pouch with a buttoned flap, two spare
      // cartridges in loops beside it, and a status lamp.
      kit(new T.BoxGeometry(0.036, 0.026, 0.012), steel, 0.34, 0.776, 0.006);
      kit(new T.BoxGeometry(0.038, 0.011, 0.014), plate, 0.34, 0.786, 0.007);
      kit(new T.CylinderGeometry(0.0035, 0.0035, 0.003, 8).rotateX(Math.PI / 2), brass, 0.34, 0.784, 0.0145);
      for (const d of [0, 1]) {
        kit(new T.BoxGeometry(0.008, 0.005, 0.009), iron, 0.6 + d * 0.07, 0.77, 0.0045);
        kit(new T.CylinderGeometry(0.0032, 0.0032, 0.022, 8), brass, 0.6 + d * 0.07, 0.777, 0.0045);
        kit(new T.ConeGeometry(0.0032, 0.006, 8), bevel, 0.6 + d * 0.07, 0.791, 0.0045);
      }
      kit(new T.CylinderGeometry(0.0028, 0.0028, 0.003, 8).rotateX(Math.PI / 2), light, -0.42, 0.786, 0.0015);
    } else if (rank === "b") {
      // Marksman: a ranging sensor with a lit lens, fed by a cable from the
      // gorget, and a small dial beside it.
      kit(new T.BoxGeometry(0.032, 0.024, 0.014), iron, -0.36, 0.778, 0.007);
      kit(new T.CylinderGeometry(0.0085, 0.0085, 0.006, 12).rotateX(Math.PI / 2), steel, -0.36, 0.778, 0.016);
      kit(new T.CylinderGeometry(0.0055, 0.0055, 0.003, 12).rotateX(Math.PI / 2), light, -0.36, 0.778, 0.0195);
      kit(new T.BoxGeometry(0.006, 0.004, 0.003), light, -0.36 + 0.13, 0.786, 0.0145);
      hose([[-chest * 0.42, 0.79, pec + 0.01], [-chest * 0.47, 0.83, pec - 0.006], [-chest * 0.4, 0.858, depth * 0.95]], 0.0032);
      kit(new T.CylinderGeometry(0.008, 0.008, 0.005, 10).rotateX(Math.PI / 2), brass, 0.42, 0.774, 0.0025);
      kit(new T.CylinderGeometry(0.0055, 0.0055, 0.002, 10).rotateX(Math.PI / 2), hollow, 0.42, 0.774, 0.0055);
    } else if (rank === "n") {
      // The war-horse wears a peytral: one more raised plate over the chest,
      // its sides sunk into the pectoral, on a dark band like the layers
      // below, riveted at its corners, with a brass horseshoe badge.
      const peytral: [number, number, number, number][] = [
        [0.752, 0.62, 0.43, 1], [0.772, 0.72, 0.45, 1], [0.79, 0.68, 0.44, 0.99], [0.8, 0.55, 0.4, 0.98]];
      shell(plate, peytral.map(([y, w, d, f]) => [y, chest * w, depth * d, 0, front * f] as Section));
      shell(steel, [0.7445, 0.758].map((y) => [y, chest * 0.62 * 0.97, depth * 0.43, 0, front - 0.0018] as Section));
      for (const s of sides) axis(s * chest * 0.31, 0.7605, depth * 1.23 + 0.0012, 0.0032, 0.004, bevel, "z");
      const rise = depth * 0.023;
      kit(new T.TorusGeometry(0.0085, 0.0022, 6, 14, Math.PI * 1.35).rotateZ(-Math.PI * 0.175 + Math.PI), brass,
        0.3, 0.778, rise + 0.0012);
      for (const d of [-1, 1]) kit(new T.SphereGeometry(0.0016, 6, 4), bevel, 0.3 + d * 0.0062 / chest, 0.7745, rise + 0.0028);
      // Hex bolts along its dark lower band, rivets along its top edge, and
      // a brass clamp at each side where it sinks into the pectoral.
      const hex = () => new T.CylinderGeometry(0.0034, 0.0034, 0.004, 6).rotateX(Math.PI / 2);
      for (const x of [-0.42, -0.14, 0.14, 0.42]) add(hex(), iron, chest * x, 0.7485, depth * 1.23 - 0.0005);
      for (const x of [-0.36, -0.12, 0.12, 0.36])
        axis(chest * x, 0.795, depth * 1.2 + 0.0012, 0.0024, 0.004, bevel, "z");
      for (const s of sides) {
        add(new T.BoxGeometry(0.012, 0.022, 0.008), brass, s * chest * 0.62, 0.774, depth * 1.207 + 0.0028, s * 0.2);
        add(hex(), iron, s * chest * 0.62, 0.774, depth * 1.207 + 0.0072);
      }
      // A small bolted access hatch on the plate's other side, lit at its seam.
      kit(new T.BoxGeometry(0.03, 0.02, 0.003), steel, -0.32, 0.777, rise + 0.001);
      for (const [u, v] of [[-1, -1], [1, -1], [-1, 1], [1, 1]])
        kit(new T.CylinderGeometry(0.0021, 0.0021, 0.003, 6).rotateX(Math.PI / 2), bevel, -0.32 + u * 0.012 / chest, 0.777 + v * 0.0072, rise + 0.003);
      kit(new T.BoxGeometry(0.016, 0.0022, 0.002), light, -0.32, 0.7705, rise + 0.0028);
    } else if (rank === "r") {
      // Siege engine: a thick armour patch welded over an old breach, its
      // corners bolted, and a bead of weld round it.
      kit(new T.BoxGeometry(0.056, 0.034, 0.006), steel, 0.36, 0.778, 0.003, 0.14);
      kit(new T.BoxGeometry(0.06, 0.038, 0.003), iron, 0.36, 0.778, 0.0012, 0.14);
      for (const [u, v] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const x = u * 0.024, y = v * 0.013, c = Math.cos(0.14), sn = Math.sin(0.14);
        kit(new T.CylinderGeometry(0.0034, 0.0034, 0.004, 6).rotateX(Math.PI / 2), bevel,
          0.36 + (x * c - y * sn) / chest, 0.778 + x * sn + y * c, 0.0065);
      }
      kit(new T.BoxGeometry(0.02, 0.006, 0.004), patina, -0.46, 0.784, 0.002);
    } else if (rank === "q") {
      // Command unit: a brass octagonal insignia with a patina ring and a lit
      // centre, and a short comms aerial clipped beside it.
      kit(new T.CylinderGeometry(0.016, 0.017, 0.005, 8, 1, false, Math.PI / 8).rotateX(Math.PI / 2), brass, 0.34, 0.778, 0.0025);
      kit(new T.TorusGeometry(0.0105, 0.0016, 5, 16), patina, 0.34, 0.778, 0.0055);
      kit(new T.CylinderGeometry(0.004, 0.004, 0.003, 10).rotateX(Math.PI / 2), light, 0.34, 0.778, 0.006);
      kit(new T.BoxGeometry(0.008, 0.012, 0.008), iron, -0.5, 0.774, 0.004);
      kit(new T.CylinderGeometry(0.0016, 0.0016, 0.05, 6), steel, -0.5, 0.803, 0.004);
      kit(new T.SphereGeometry(0.0035, 8, 6), light, -0.5, 0.829, 0.004);
    } else if (rank === "k") {
      // Sovereign: a brass rank bar of three studs under a lit gem, and a
      // chain of office looping from it to the gorget.
      kit(new T.BoxGeometry(0.046, 0.016, 0.005), brass, 0.34, 0.772, 0.0025);
      for (const d of [-1, 0, 1]) kit(new T.SphereGeometry(0.0038, 8, 6), bevel, 0.34 + d * 0.014 / chest, 0.772, 0.005);
      kit(new T.OctahedronGeometry(0.0065), light, 0.34, 0.789, 0.004);
      // A brass clasp of office pinned up by the gorget on the other side.
      kit(new T.CylinderGeometry(0.0095, 0.0095, 0.004, 8, 1, false, Math.PI / 8).rotateX(Math.PI / 2), brass, -0.42, 0.806, -0.003);
      kit(new T.CylinderGeometry(0.0045, 0.0045, 0.003, 8).rotateX(Math.PI / 2), patina, -0.42, 0.806, 0.0);
    }
  }
  // The power core: a burning disc in an octagonal socket, fed by pipes
  // that run up under the plate. Its recess (port 10) carries the fire
  // (anatomy/coreFlame), which fills the whole circle.
  const coreY = 0.622, coreZ = hull(0, coreY) + 0.008;
  add(new T.CylinderGeometry(0.045, 0.051, 0.032, 8, 1, false, Math.PI / 8).rotateX(Math.PI / 2), iron, 0, coreY, coreZ);
  const recess = new T.CylinderGeometry(0.034, 0.034, 0.01, 24).rotateX(Math.PI / 2);
  recess.userData.port = 10;
  add(recess, hollow, 0, coreY, coreZ + 0.012);
  // The housing is layered too: a steel flange behind it, a stepped iron
  // bezel on its face carrying eight hex bolts, and a brass ring framing the
  // fire, with a lit lamp and a pressure dial on the flange.
  add(new T.CylinderGeometry(0.057, 0.057, 0.008, 8, 1, false, Math.PI / 8).rotateX(Math.PI / 2), steel, 0, coreY, coreZ - 0.008);
  add(new T.CylinderGeometry(0.0395, 0.0435, 0.004, 8, 1, false, Math.PI / 8).rotateX(Math.PI / 2), iron, 0, coreY, coreZ + 0.018);
  add(new T.TorusGeometry(0.0355, 0.0028, 6, 32), brass, 0, coreY, coreZ + 0.019);
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    add(new T.CylinderGeometry(0.0032, 0.0032, 0.004, 6).rotateX(Math.PI / 2), bevel,
      Math.cos(a) * 0.0415, coreY + Math.sin(a) * 0.0415, coreZ + 0.0215);
  }
  add(new T.CylinderGeometry(0.0034, 0.0034, 0.003, 8).rotateX(Math.PI / 2), light, 0.044, coreY - 0.041, coreZ - 0.003);
  add(new T.CylinderGeometry(0.0062, 0.0062, 0.004, 10).rotateX(Math.PI / 2), brass, -0.045, coreY - 0.04, coreZ - 0.003);
  add(new T.CylinderGeometry(0.0045, 0.0045, 0.002, 10).rotateX(Math.PI / 2), hollow, -0.045, coreY - 0.04, coreZ - 0.0005);
  for (const d of sides) {
    hose([[d * 0.038, coreY + 0.016, coreZ + 0.004], [d * 0.052, coreY + 0.044, coreZ - 0.002],
      [d * 0.054, 0.69, depth * 0.84]], 0.0055);
    axis(d * 0.04, coreY - 0.006, coreZ + 0.004, 0.0065, 0.022, brass, "z");
  }
  // The waist flexes on a dark bellows (recessed, showing at the flanks and
  // back), armoured in front by three overlapping bands that curve round
  // the sides like a lobster tail, each latched at its ends.
  for (let k = 0; k < 6; k++) {
    const t = k / 5, y = 0.512 + 0.022 * k;
    const rx = (waist * 1.05 + (chest * 0.8 - waist * 1.05) * t ** 1.4) * 0.9,
      rz = depth * (0.66 + 0.12 * t) * 0.88;
    sculpt(iron, [
      [y - 0.008, rx * 0.93, rz * 0.9],
      [y - 0.002, rx, rz],
      [y + 0.006, rx * 0.98, rz * 0.97],
      [y + 0.0095, rx * 0.9, rz * 0.86],
    ]);
  }
  for (let i = 0; i < 3; i++) {
    // Each band rides over the top of the one below it.
    const y = 0.5 + i * 0.041, w = waist * (1.0 + i * 0.09), d = depth * (0.5 + i * 0.03);
    const z = depth * (0.24 + i * 0.03);
    sculpt(plate, [
      [y, w * 0.93, d * 0.9],
      [y + 0.006, w, d],
      [y + 0.04, w * 1.03, d * 1.02],
      [y + 0.047, w * 0.95, d * 0.94],
    ], 0, z);
    // A dark lip under each band's lower edge, and a latch at each end.
    sculpt(hollow, [[y - 0.003, w * 0.9, d * 0.86], [y + 0.003, w * 0.97, d * 0.96]], 0, z);
    for (const d2 of sides) {
      axis(d2 * w * 0.97, y + 0.022, z + d * 0.18, 0.006, 0.018, brass, "x");
      axis(d2 * (w * 0.97 + 0.009), y + 0.022, z + d * 0.18, 0.0035, 0.004, bevel, "x");
    }
  }
  // Flank rams from the pelvis up under the chest plate's sides.
  for (const s of sides) {
    const mount = s * chest * 0.84;
    ram(new T.Vector3(s * waist * 1.0, 0.478, depth * 0.08),
        new T.Vector3(mount, 0.668, hull(mount, 0.668) * 0.5), 0.009 * limb);
  }
  // Trapezius yoke rising from the chest plate to the collar.
  sculpt(steel, [
    [0.8, chest * 0.9, depth * 0.86],
    [0.835, chest * 0.92, depth * 0.82],
    [0.862, chest * 0.5, depth * 0.56],
  ]);
  axis(0, 0.868, 0, 0.06, 0.109, iron);
  axis(0, 0.84, 0, 0.096, 0.018, brass);
  // Keep the pack's mating face inside the back. All external fittings
  // share the same rear datum, beyond the deepest rib of the torso.
  const rear = -depth - 0.054;
  shell(steel, [
    [0.58,chest*0.5,0.026],[0.622,chest*0.83,0.046],
    [0.792,chest*0.83,0.046],[0.826,chest*0.62,0.031],
  ],0,rear+0.046);
  for (const s of sides) {
    const bx = s * chest * 0.57;
    shell(plate, [
      [0.594,0.021,0.019],[0.623,0.033,0.034],
      [0.785,0.033,0.034],[0.816,0.021,0.018],
    ],bx,rear+0.003);
    for (let i=0;i<5;i++)
      add(new T.BoxGeometry(0.041,0.009,0.009),iron,bx,0.65+i*0.024,rear-0.031);
    // Flexible returns run from seated rear sockets to the hip manifold.
    const outlet = s*chest*0.47;
    axis(outlet,0.622,rear-0.016,0.019,0.042,iron,"z");
    axis(s*waist*0.71,0.472,-depth*0.82,0.018,0.05,steel,"z");
    hose([[outlet,0.622,rear-0.031],[outlet,0.59,rear-0.054],
      [s*waist*0.84,0.519,rear-0.034],[s*waist*0.71,0.472,-depth*0.83]],0.011);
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
  dial(0, 0.71, rear, 0.036, true);
  // A compact head on the slim frame (about seven and a half heads tall).
  shrinkHead(0.86, 0.87);
  const oxide = white ? 0x963f32 : 0x883c30;
  const warning = bevel;
  if (bastion) {
    // Low, forward-projecting sensor carriage and separate chin guard.
    shell(steel, [[0.874,0.102,0.113],[0.962,0.15,0.163],[1.03,0.12,0.125]],0,0.026);
    shell(plate, [[0.897,0.105,0.077],[0.932,0.136,0.106],[1.025,0.127,0.101],[1.057,0.089,0.067]],0,0.137);
    shell(plate, [[0.864,0.074,0.04],[0.887,0.106,0.061],[0.918,0.126,0.066]],0,0.185);
    for (const s of sides) {
      axis(s*0.054,0.969,0.24,0.041,0.022,hollow,"z");
      axis(s*0.054,0.969,0.253,0.029,0.01,light,"z");
      axis(s*0.14,0.96,0.071,0.055,0.04,warning,"x");
      hose([[s*0.14,0.95,0.08],[s*0.154,1.044,0.034],[s*0.083,1.09,-0.023],[s*0.077,1,-0.076]],0.012);
    }
  } else if (rank === "b") {
    // Low skull with an exposed ocular gimbal and swept split sensor vanes.
    shell(iron,[[0.871,0.051,0.063],[0.949,0.093,0.086],[1.036,0.096,0.085]]);
    shell(plate,[[0.962,0.103,0.08],[1.048,0.125,0.117],[1.103,0.095,0.094,0,-0.022],[1.123,0.06,0.056,0,-0.048]]);
    axis(0,1.013,0.107,0.062,0.059,hollow,"z");
    axis(0,1.013,0.139,0.052,0.018,bevel,"z");
    axis(0,1.013,0.149,0.041,0.01,iron,"z");
    add(new T.SphereGeometry(1,16,10).scale(0.033,0.033,0.015),0xff9c32,0,1.013,0.153);
    for (const s of sides) {
      shell(plate,[[0.894,0.016,0.021,-s*0.039,0.077],[0.952,0.036,0.052,0,0.054],[1.015,0.031,0.063]],s*0.088);
      shell(steel,[[1.01,0.018,0.055],[1.088,0.021,0.045,s*0.017,-0.044],[1.153,0.011,0.019,s*0.053,-0.118]],s*0.099);
      axis(s*0.119,0.994,0,0.041,0.028,bevel,"x");
      for (let j=0;j<2;j++) hose([[s*(0.017+0.018*j),0.962,0.096],[s*(0.026+0.018*j),0.915,0.114],[s*0.046,0.884,0.034]]);
    }
  } else if (rank === "p") {
    // Compact multi-aperture targeting head on a servo neck.
    axis(0,0.908,0,0.048,0.121,steel);
    shell(plate,[[0.929,0.084,0.098],[0.952,0.11,0.121],[1.077,0.109,0.122],[1.104,0.086,0.098]]);
    shell(iron,[[0.944,0.067,0.024],[0.959,0.093,0.039],[1.073,0.092,0.039],[1.09,0.069,0.022]],0,0.102);
    for (const s of sides) {
      // Antennae rise from the rear edges of the scout's head.
      axis(s*0.099,1.066,-0.069,0.015,0.071,steel);
      axis(s*0.099,1.15,-0.069,0.0045,0.125,iron);
      axis(s*0.099,1.205,-0.069,0.006,0.014,bevel);
      axis(s*0.113,1.012,-0.022,0.059,0.036,steel,"x");
      axis(s*0.134,1.012,-0.022,0.041,0.013,oxide,"x");
      for (const y of [0.986,1.045]) {
        axis(s*0.037,y,0.144,0.029,0.014,bevel,"z");
        axis(s*0.037,y,0.152,0.024,0.009,hollow,"z");
        axis(s*0.037,y,0.158,0.013,0.004,light,"z");
      }
    }
  } else if (monarch || regent) {
    // Armoured command heads. Optical modules sit forward of the neck bearing.
    axis(0,0.904,0,0.073,0.089,steel);
    shell(iron,[[0.884,0.052,0.05],[0.93,0.084,0.081],[1.068,0.105,0.099]],0,0.026);
    shell(plate,[[0.94,0.094,0.084],[1.012,0.119,0.119],[1.092,0.107,0.112],[1.126,0.071,0.079]],0,-0.017);
    for(const s of sides) {
      axis(s*0.111,1.009,-0.009,0.056,0.034,iron,"x");
      axis(s*0.132,1.009,-0.009,0.039,0.016,bevel,"x");
      axis(s*0.143,1.009,-0.009,0.026,0.009,steel,"x");
      hose([[s*0.112,1.02,-0.025],[s*0.104,0.932,-0.087],[s*0.043,0.9,-0.042]],0.011);
      shell(steel,[[0.9,0.018,0.027,-s*0.041,0.087],[0.962,0.033,0.04,0,0.073],[1.016,0.023,0.042,0,0.061]],s*0.082);
      if(monarch) {
        // Paired rangefinders, armored jaw and stepped radar array.
        axis(s*0.048,1.008,0.119,0.04,0.046,hollow,"z");
        axis(s*0.048,1.008,0.144,0.027,0.012,bevel,"z");
        axis(s*0.048,1.008,0.152,0.019,0.008,light,"z");
        shell(plate,[[1.036,0.067,0.046,0,0.089,s*0.013],[1.089,0.054,0.051,0,0.071]],s*0.054);
        shell(steel,[[1.029,0.029,0.045],[1.149,0.023,0.039,s*0.023,-0.034],[1.185,0.017,0.032,s*0.021,-0.042]],s*0.101,-0.046);
        axis(s*0.122,1.214,-0.088,0.006,0.08,brass);
      } else {
        // Swept receiver housings with exposed antenna masts.
        shell(plate,[[0.969,0.021,0.044],[1.072,0.033,0.056,s*0.01,-0.021],[1.147,0.016,0.041,s*0.024,-0.056]],s*0.122,-0.049);
        axis(s*0.146,1.199,-0.105,0.007,0.125,steel);
        axis(s*0.146,1.25,-0.105,0.009,0.014,brass);
      }
    }
    if (monarch) {
      shell(plate,[[0.883,0.05,0.034],[0.917,0.078,0.042],[0.962,0.072,0.038]],0,0.092);
      for(let j=-2;j<=2;j++) add(new T.BoxGeometry(0.009,0.046,0.011),hollow,j*0.018,0.928,0.131);
      shell(steel,[[1.102,0.04,0.074],[1.173,0.034,0.051]],0,-0.018);
      axis(0,1.145,0.036,0.015,0.018,light,"z");
    } else {
      shell(hollow,[[0.944,0.048,0.037],[1.003,0.1,0.052],[1.06,0.087,0.043]],0,0.09);
      axis(0,1.013,0.136,0.059,0.027,steel,"z");
      axis(0,1.013,0.153,0.046,0.014,brass,"z");
      axis(0,1.013,0.164,0.037,0.012,hollow,"z");
      add(new T.SphereGeometry(1,16,10).scale(0.028,0.028,0.014),light,0,1.013,0.17);
      for(const s of sides) hose([[s*0.028,0.969,0.132],[s*0.045,0.921,0.123],[s*0.056,0.896,0.038]],0.01);
    }
  } else if (rank === "n") {
    // A war-horse head of layered armour: a boxy cranium on the neck and a
    // long muzzle reaching forward and a little down, cheek plates, slit
    // eyes with twin light bars, swept vented flaps, a separate jaw, and a
    // neck of rams and cables. The head is modelled along its own axis
    // (local +y from the poll to the nose, local -z its top) and laid
    // forward about the poll.
    shell(steel, [[0.88, 0.054, 0.05, 0, -0.012], [0.97, 0.05, 0.046, 0, -0.03], [1.045, 0.045, 0.04, 0, -0.04]]);
    for (let k = 0; k < 3; k++) axis(0, 0.905 + k * 0.04, -0.025 - k * 0.006, 0.057, 0.008, iron);
    for (const s of sides) {
      ram(new T.Vector3(s * 0.054, 0.872, 0.02), new T.Vector3(s * 0.058, 1.02, 0.03), 0.008);
      hose([[s * 0.05, 0.872, -0.06], [s * 0.066, 0.97, -0.075], [s * 0.052, 1.06, -0.07]], 0.0085);
    }
    const neck = add, lay = 1.74, poll = new T.Vector3(0, 1.06, -0.045);
    add = (g, c, x, y, z, tilt) => {
      g.translate(x, y, z).scale(1.12, 1.12, 1.12).rotateX(lay).translate(poll.x, poll.y, poll.z);
      neck(g, c, 0, 0, 0, tilt);
    };
    // Head breadth: a war horse's broad cheeks and muzzle.
    const W = 1.36;
    // Profile, poll to nose: [along, half-width, half-height, 0, drop].
    const mass: Section[] = [
      [0, 0.046 * W, 0.05, 0, 0], [0.035, 0.066 * W, 0.078, 0, 0], [0.11, 0.069 * W, 0.08, 0, 0.002],
      [0.165, 0.057 * W, 0.062, 0, 0.014], [0.25, 0.047 * W, 0.05, 0, 0.02], [0.3, 0.042 * W, 0.046, 0, 0.022],
    ];
    const at = (u: number, k: 1 | 2 | 4) => {
      let i = 0;
      while (i < mass.length - 2 && u > mass[i + 1][0]) i++;
      const t = T.MathUtils.clamp((u - mass[i][0]) / (mass[i + 1][0] - mass[i][0]), 0, 1);
      return (mass[i][k] ?? 0) + ((mass[i + 1][k] ?? 0) - (mass[i][k] ?? 0)) * t;
    };
    shell(steel, mass);
    // Brow and nasal armour along the top; a nose cap.
    shell(plate, [0.02, 0.08, 0.14, 0.2, 0.27, 0.296].map((u): Section =>
      [u, at(u, 1) * 0.9, 0.011, 0, at(u, 4) - at(u, 2) + 0.004]));
    shell(plate, [[0.293, 0.04 * W, 0.036, 0, 0.02], [0.31, 0.034 * W, 0.03, 0, 0.02]]);
    // Lower jaw under a dark mouth line, with a row of teeth.
    shell(iron, [[0.17, 0.036 * W, 0.018, 0, 0.074], [0.24, 0.036 * W, 0.02, 0, 0.074], [0.292, 0.03 * W, 0.016, 0, 0.068]]);
    add(new T.BoxGeometry(0.074 * W, 0.13, 0.005), hollow, 0, 0.235, 0.058);
    for (let j = -3; j <= 3; j++) add(new T.BoxGeometry(0.007, 0.006, 0.009), bevel, j * 0.011, 0.296, 0.06);
    for (const s of sides) {
      // Cheek plates over the muzzle's flanks, bolted.
      shell(plate, [0.12, 0.17, 0.24, 0.285].map((u, i): Section =>
        [u, 0.0055, [0.05, 0.05, 0.04, 0.03][i], s * (at(u, 1) + 0.002), at(u, 4) + 0.008]));
      for (const u of [0.15, 0.25]) axis(s * (at(u, 1) + 0.009), u, at(u, 4) + 0.01, 0.0065, 0.006, bevel, "x");
      // A recessed slit eye with twin light bars, along the head.
      add(new T.BoxGeometry(0.008, 0.06, 0.024).rotateX(0.18), hollow, s * (at(0.1, 1) + 0.001), 0.1, -0.03);
      for (const d of [-1, 1])
        add(new T.BoxGeometry(0.006, 0.05, 0.0045).rotateX(0.18), light, s * (at(0.1, 1) + 0.004), 0.1 + d * 0.001, -0.03 + d * 0.0058);
      // Swept, vented flap behind the eye, reaching back past the poll.
      shell(plate, [[-0.085, 0.0045, 0.03, s * 0.088 * W, -0.088], [-0.02, 0.005, 0.055, s * 0.08 * W, -0.062], [0.06, 0.005, 0.05, s * 0.073 * W, -0.042]]);
      shell(steel, [[-0.06, 0.003, 0.018, s * (0.088 * W + 0.0035), -0.075], [0.0, 0.003, 0.032, s * (0.082 * W + 0.0035), -0.05], [0.035, 0.003, 0.026, s * (0.0785 * W + 0.0035), -0.04]]);
      for (let i = 0; i < 4; i++)
        add(new T.BoxGeometry(0.004, 0.04, 0.0045), hollow, s * (0.086 * W + 0.0055 - i * 0.0015), -0.035 + i * 0.012, -0.088 + i * 0.011);
      // Nostril vents in the nose cap.
      add(new T.BoxGeometry(0.012, 0.005, 0.007), hollow, s * 0.019 * W, 0.312, 0.03);
    }
    // Hard-surface layering as on the reference: a raised hatch and dial on
    // the crown, a brow panel over each eye, panel seams, chevron vents on
    // the jaw, a hinged nose plate, and bolts.
    shell(plate, [[0.048, 0.038 * W, 0.006, 0, -0.087], [0.13, 0.044 * W, 0.006, 0, -0.089], [0.16, 0.034 * W, 0.005, 0, -0.084]]);
    add(new T.BoxGeometry(0.072 * W, 0.004, 0.004), hollow, 0, 0.09, -0.095);
    for (const d of sides) add(new T.BoxGeometry(0.004, 0.09, 0.004), hollow, d * 0.03 * W, 0.108, -0.0955);
    axis(0.026 * W, 0.065, -0.096, 0.011, 0.01, steel, "z");
    axis(0.026 * W, 0.065, -0.102, 0.0075, 0.006, bevel, "z");
    add(new T.BoxGeometry(0.044 * W, 0.028, 0.014), steel, 0, 0.292, -0.046);
    add(new T.BoxGeometry(0.03 * W, 0.022, 0.005), plate, 0, 0.296, -0.054);
    add(new T.BoxGeometry(0.056 * W, 0.006, 0.05), plate, 0, 0.318, 0.022);
    for (const s of sides) {
      // Brow panel above the eye and a steel panel behind it.
      shell(plate, [0.03, 0.09, 0.15, 0.19].map((u, i): Section =>
        [u, 0.0045, [0.016, 0.02, 0.018, 0.012][i], s * (at(u, 1) + 0.003), -0.058 + u * 0.06]));
      shell(steel, [0.0, 0.03, 0.06].map((u, i): Section =>
        [u, 0.004, [0.03, 0.04, 0.034][i], s * (at(u, 1) + 0.002), -0.01]));
      // Seams: one raking across the muzzle side, one under the brow.
      add(new T.BoxGeometry(0.0035, 0.075, 0.0035).rotateX(-0.75), hollow, s * (at(0.19, 1) + 0.008), 0.19, 0.0);
      add(new T.BoxGeometry(0.0035, 0.12, 0.0035), hollow, s * (at(0.12, 1) + 0.0075), 0.12, -0.044);
      // Chevron vents along the jaw.
      for (const u of [0.2, 0.225, 0.25]) for (const d of sides)
        add(new T.BoxGeometry(0.003, 0.016, 0.003).rotateX(d * 0.7), hollow, s * (0.036 * W + 0.0015), u + d * 0.004, 0.074);
      for (const [u, z] of [[0.02, -0.04], [0.07, 0.03], [0.2, -0.03]])
        axis(s * (at(u, 1) + 0.008), u, z, 0.0055, 0.006, bevel, "x");
    }
    add = neck;
  } else {
  // Narrow recessed optical band under a swept brow.
  shell(hollow, [[0.877,0.061,0.066],[0.964,0.103,0.115],[1.061,0.106,0.111]]);
  shell(plate, [
    [0.935,0.096,0.074,0,-0.04],[1.016,0.121,0.102,0,-0.022],
    [1.077,0.114,0.113,0,-0.005],[1.131,0.076,0.081,0,-0.018],
    [1.14,0.057,0.063,0,-0.018],
  ]);
  shell(steel,[[0.878,0.031,0.033,0,0.093],[0.937,0.062,0.051,0,0.091],[0.972,0.081,0.039,0,0.087]]);
  shell(plate,[[0.891,0.019,0.018,0,0.124],[0.94,0.035,0.022,0,0.127],[0.979,0.018,0.014,0,0.116]]);
  for (const s of sides) {
    shell(plate,[[1.006,0.056,0.042,0,0.091,s*0.016],[1.043,0.061,0.055,0,0.073,s*0.012],[1.071,0.048,0.042,0,0.051]],s*0.054);
    add(new T.BoxGeometry(0.079,0.013,0.012),light,s*0.044,0.993,0.117,s*0.27);
    shell(plate,[[0.884,0.013,0.028,-s*0.03,0.064],[0.941,0.025,0.054,0,0.063],[0.979,0.024,0.052,0,0.056,s*0.012]],s*0.089);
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
    add(new T.BoxGeometry(0.036 - k * 0.006, 0.0045, 0.01), hollow, 0, 0.904 + k * 0.013, 0.145 + k * 0.0015);

  }
  if (bastion) {
    add = (g, ...args) => {
      g.userData.pack = true;
      tools.add(g, ...args);
    };
    for (const s of sides) {
      // Paired launch cassettes bolted to the backpack.
      const cx = s * 0.128, z = rear - 0.063;
      shell(steel, [[0.68,0.058,0.044],[0.721,0.085,0.069],[1.012,0.085,0.069],[1.032,0.076,0.062]],cx,z);
      for (const y of [0.742,0.963]) {
        shell(plate,[[y,0.087,0.072],[y+0.031,0.087,0.072]],cx,z);
        add(new T.BoxGeometry(0.092,0.012,0.008),oxide,cx,y+0.015,z-0.072);
      }
      for (const d of sides) {
        const mx = cx + d*0.038, top = d*s < 0 ? 1.191 : 1.131;
        axis(mx,1.036,z,0.037,0.021,iron);
        axis(mx,(top+1.04)/2,z,0.029,top-1.04,plate);
        axis(mx,top-0.017,z,0.03,0.019,oxide);
        const nose = new T.ConeGeometry(0.029,0.093,12);
        nose.userData.port = 1 + (s > 0 ? 1 : 0) + (d > 0 ? 2 : 0);
        add(nose,oxide,mx,top+0.046,z);
        axis(mx,0.777,z-0.07,0.021,0.014,iron,"z");
      }
    }
  }
  ({ add, sculpt } = tools);
  joint("Torso", 0, 0.45, 0);
  for (const s of sides) {
    const x = s * shoulder,
      foot = s * (bastion ? 0.118 : 0.08);
    // Leg thickness: the bastion's legs are heavier.
    const L = bastion ? 1.25 : heavy ? 1.11 : regent ? 1 : 1.05;
    // Each support terminates inside the hinge. No long rod spans the bend.
    axis(foot, 0.33, 0, 0.038 * L, 0.19, iron);
    axis(foot, 0.161, 0, 0.036 * L, 0.148, iron);
    axis(foot, 0.088, 0, 0.032 * L, 0.079 * L, steel, "x");
    // The knee is a visible hinge: an iron drum between the shin and thigh
    // plates, which stop short of it, so the leg reads as jointed.
    axis(foot, 0.235, -0.004, 0.04 * L, 0.1 * L, iron, "x");
    axis(foot, 0.235, -0.004, 0.043 * L, 0.018, steel, "x");
    for (const d of sides) axis(foot + d * 0.052 * L, 0.235, -0.004, 0.024 * L, 0.01, brass, "x");
    // The calf actuators sit between sockets in the two shin plates.
    for (const d of sides) {
      const ax = foot + d * 0.024 * L;
      axis(ax, 0.148, -0.048 * L, 0.009, 0.086, brass);
      for (const y of [0.109, 0.185]) axis(ax, y, -0.046 * L, 0.014, 0.018, steel);
    }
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
    // Split heel counter, bearing caps and an anchored calf linkage.
    shell(plate,[[0.009,0.058*L,0.038],[0.032,0.061*L,0.041],[0.064,0.049*L,0.029]],foot,-0.066*L);
    for(const d of sides) {
      axis(foot+d*0.043*L,0.083,-0.016,0.025,0.022,iron,"x");
      axis(foot+d*0.057*L,0.083,-0.016,0.015,0.01,bevel,"x");
      hose([[foot+d*0.047*L,0.112,-0.01],[foot+d*0.063*L,0.143,-0.038],
        [foot+d*0.039*L,0.182,-0.038]],0.007);
    }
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
    shell(steel,[[0.263,0.044*L,0.053*L],[0.382,0.059*L,0.063*L],[0.445,0.055*L,0.059*L]],foot);
    shell(plate,[
      [0.28,0.047*L,0.046*L,0,0.016,-s*0.014],
      [0.308,0.058*L,0.061*L,0,0.014,-s*0.012],
      [0.381,0.065*L,0.069*L,0,0.01,s*0.012],
      [0.409,0.057*L,0.061*L,0,0.009,s*0.009],
    ],foot);
    shell(plate,[[0.096,0.034*L,0.029],[0.166,0.056*L,0.048],[0.222,0.049*L,0.041],[0.246,0.032*L,0.023]],foot,0.033*L);
    // Exposed hinge above an inset shin channel.
    axis(foot,0.239,0.04*L,0.031*L,0.023,iron,"z");
    axis(foot,0.239,0.054*L,0.019*L,0.013,steel,"z");
    for (const d of sides) {
      axis(foot+d*0.032*L,0.326,0.073*L,0.005,0.012,iron,"z");
      add(new T.BoxGeometry(0.008,0.071,0.009).rotateX(0.25),
        steel,foot+d*0.019*L,0.154,0.033*L+0.045);
    }
    // Armoured inspection covers and narrow joint seals.
    add(new T.BoxGeometry(0.072*L, 0.013, 0.01), steel, foot, 0.355, 0.078*L, s*0.14);
    add(new T.BoxGeometry(0.029*L, 0.006, 0.012), bevel, foot+s*0.016, 0.357, 0.079*L, s*0.14);
    add(new T.BoxGeometry(0.057*L, 0.012, 0.012), iron, foot, 0.201, 0.033*L+0.043);
    joint(s === 1 ? "BootL" : "BootR", foot, 0.419, 0);

    // Arm thickness by rank.
    const A = limb;
    axis(x, 0.687, 0, 0.034 * A, 0.176, iron);
    // The elbow is a ball centred on the elbow pivot, so the joint stays
    // closed however far the guard folds the forearm.
    add(new T.SphereGeometry(0.039 * A, 18, 14), steel, x, 0.6, 0.026);
    for (const d of sides) axis(x + d * 0.036 * A, 0.6, 0.026, 0.019 * A, 0.012, iron, "x");
    if (bastion) {
      add(new T.SphereGeometry(1,20,14).scale(0.137,0.144,0.147),steel,x,0.766,0);
      sculpt(plate,[[0.721,0.132,0.147],[0.774,0.143,0.156],[0.852,0.124,0.132],[0.9,0.083,0.09],[0.921,0.039,0.046]],x);
      axis(x+s*0.135,0.769,0,0.092,0.046,iron,"x");
      axis(x+s*0.16,0.769,0,0.064,0.021,warning,"x");
      axis(x+s*0.174,0.769,0,0.043,0.014,steel,"x");
      for(const d of sides) hose([[x+s*0.16,0.77,0.022*d],[x+s*0.178,0.676,0.071*d],[x+s*0.098,0.628,0.087*d],[x,0.605,0.036*d]],0.013);
    } else if (monarch || regent || rank === "p") {
      // A rounded deltoid riding on a recessed ball and transverse axle.
      const rx = (regent ? 0.094 : 0.099)*A;
      add(new T.SphereGeometry(1,18,12).scale(rx,0.092*A,0.094*A),steel,x,0.748,0);
      const cap = new T.SphereGeometry(1,24,10,0,Math.PI*2,0,1.78);
      const p = cap.getAttribute("position");
      for (let i=0; i<p.count; i++) {
        const u = p.getX(i), v = p.getY(i), z = p.getZ(i);
        const skirt = Math.max(0,0.44-v);
        p.setXYZ(i,rx*1.07*u,0.111*A*v - skirt*(0.048*s*u+0.042*z*z),0.112*A*z);
      }
      cap.computeVertexNormals();
      add(cap,plate,x,0.775,0);
      axis(x+s*rx,0.759,0,0.052*A,0.035,iron,"x");
      axis(x+s*(rx+0.019),0.759,0,0.041*A,0.018,plate,"x");
      axis(x+s*(rx+0.03),0.759,0,0.027*A,0.012,steel,"x");
      for (const d of sides) {
        axis(x+s*0.039,0.77,d*0.102*A,0.007,0.014,steel,"z");
        hose([[x+s*0.01,0.738,d*0.068],[x+s*0.032,0.691,d*0.078],[x+s*0.023,0.645,d*0.039]],0.009);
      }
      // A load-bearing clevis below the shoulder, open at the elbow.
      for(const d of sides) ram(new T.Vector3(x+d*0.024,0.614,0.043),
        new T.Vector3(x+d*0.028,0.698,0.057),0.008);
    } else {
    // Angled, overlapping shoulder shells protect the axle beneath.
    const span = (bastion ? 0.09 : heavy ? 0.082 : 0.076) * A;
    const rake = s * (bastion ? 0.012 : regent ? 0.045 : 0.029);
    shell(steel,[[0.668,span*0.7,0.062*A],[0.714,span,0.078*A],[0.79,span*0.81,0.07*A]],x);
    shell(plate,[
      [0.706,span,0.081*A,s*0.008,0,-rake*0.5],
      [0.728,span*1.08,0.091*A,s*0.01,0,-rake*0.5],
      [0.83,span,0.09*A,s*0.007,0,rake],
      [0.872,span*0.69,0.057*A,s*0.008,0,rake],
    ],x);
    const hub=x+s*(span+0.012);
    axis(hub,0.77,0,0.041*A,0.025,iron,"x");
    axis(hub+s*0.014,0.77,0,0.029*A,0.012,brass,"x");
    axis(hub+s*0.02,0.77,0,0.021*A,0.009,steel,"x");
    for(const d of [-1,1]) {
      add(new T.BoxGeometry(span*1.19,0.013,0.008),steel,x+s*0.008,0.753,d*0.09*A,-rake*4);
      add(new T.BoxGeometry(span*0.48,0.008,0.009),bevel,x+s*0.031,0.768,d*0.09*A,-rake*4);
    }
    }
    // Recessed pivot and cable bundle link the shoulder to the elbow.
    axis(x,0.706,0.078*A,0.034*A,0.022,iron,"z");
    axis(x,0.706,0.092*A,0.021*A,0.012,bastion ? warning : steel,"z");
    axis(x,0.706,0.1*A,0.009*A,0.006,bevel,"z");
    for(const d of sides) hose([[x+s*0.042,0.72,d*0.041],[x+s*0.065*A,0.653,d*0.041],[x+s*0.029,0.61,0.023+d*0.021]]);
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
    // Seat the receiver in the elbow bearing through the full guard fold.
    axis(x,0.588,0.04,0.039*A,0.074*A,iron,"x");
    axis(x,0.561,0.03,0.03*A,0.061,steel);
    // Forearm guard, angled forward from the elbow to the wrist and flared
    // a little toward the wrist.
    shell(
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

    if (bastion) {
      shell(plate,[[0.369,0.093,0.089,0,0.143],[0.399,0.107,0.109,0,0.126],[0.504,0.099,0.106,0,0.055],[0.553,0.074,0.068,0,0.019]],x);
      axis(x+s*0.102,0.447,0.09,0.043,0.024,iron,"x");
      axis(x+s*0.118,0.447,0.09,0.026,0.012,warning,"x");
      // A riveted strike plate on the gauntlet's face with a status slit,
      // driven by a pair of punch pistons along the forearm.
      const lean = -0.59, up = new T.Vector3(0, Math.cos(lean), Math.sin(lean)), out = new T.Vector3(0, -Math.sin(lean), Math.cos(lean));
      const face = new T.Vector3(x, 0.455, 0.203);
      add(new T.BoxGeometry(0.086, 0.074, 0.012).rotateX(lean), steel, face.x, face.y, face.z);
      add(new T.BoxGeometry(0.07, 0.058, 0.004).rotateX(lean), plate, face.x + out.x * 0.0075, face.y + out.y * 0.0075, face.z + out.z * 0.0075);
      const slit = face.clone().addScaledVector(out, 0.0098).addScaledVector(up, 0.012);
      add(new T.BoxGeometry(0.04, 0.0055, 0.0035).rotateX(lean), hollow, slit.x, slit.y, slit.z);
      add(new T.BoxGeometry(0.034, 0.0032, 0.004).rotateX(lean), light, slit.x, slit.y, slit.z + 0.0006);
      for (const dx of [-0.035, 0.035]) for (const dy of [-0.029, 0.029]) {
        const bolt = face.clone().addScaledVector(up, dy).addScaledVector(out, 0.007);
        add(new T.SphereGeometry(0.0058, 8, 6).scale(1, 1, 0.6), bevel, bolt.x + dx, bolt.y, bolt.z);
      }
      for (const d of sides)
        ram(new T.Vector3(x+d*0.052,0.535,0.07), new T.Vector3(x+d*0.056,0.41,0.2), 0.0075);
    }
    const armed = !bastion && (s < 0 || monarch || rank === "n");
    const pitch = rank === "n" ? (s < 0 ? 1.73 : 1.14) : GUN_PITCH;
    // Two-handed guns: the left fist is modelled on the gun's foregrip
    // (robotWeapon) and the bare left wrist reaches for it in every clip
    // (anatomy/supportGrip). Its wrist ring (port 8) marks where.
    const support = s > 0 && !bastion && twoHanded(rank);
    // Compact armoured fist: short, broad, hinged segments on pins.
    const hand = buildHand("mech", { kind: "grip", radius: 0.012 }, s as 1 | -1, bastion ? 0.155 : 0.125);
    for (const part of hand.parts) part.geometry.scale(1, 1.15, 1.08);
    hand.wrist.y *= 1.15;
    hand.wrist.z *= 1.08;
    const placement = wristMatrix(s as 1 | -1, hand,
      new T.Vector3(x,0.378,0.148),
      armed ? new T.Vector3(0,-Math.sin(pitch),Math.cos(pitch)) : new T.Vector3(0,-0.86,0.5),
      armed ? new T.Vector3(-s,0,0) : new T.Vector3(-s,0.12,0));
    placeHand(hand, placement);
    if (!support) for (const part of hand.parts) {
      if (armed) part.geometry.userData.port = 6;
      add(part.geometry, part.role === "joint" ? iron : steel, 0, 0, 0);
    }
    const ring = new T.CylinderGeometry(0.036 * A, 0.036 * A, 0.03, 10);
    if (support) ring.userData.port = 8;
    add(ring, brass, x, 0.386, 0.143);
    if (armed) robotWeapon(add,rank,s,new T.Vector3().setFromMatrixPosition(placement),pitch,bevel,plate,{ steel, iron });
    // Hydraulics: behind the upper arm, and along the inside of the forearm.
    ram(new T.Vector3(x, 0.705, -0.044 * A), new T.Vector3(x, 0.615, -0.04 * A), 0.007);
    ram(new T.Vector3(x - s * 0.036 * A, 0.54, 0.018), new T.Vector3(x - s * 0.03 * A, 0.425, 0.104), 0.0055);
    joint(s === 1 ? "ArmL" : "ArmR", x, 0.758, 0);
  }
}
