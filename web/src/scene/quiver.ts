import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * One segment [t0, t1] of a narrow shield-cut fletching vane between heights
 * y0 and y1, standing radially out of the shaft at angle `turn`, faced on
 * both sides. Its UVs all sit at u 0.3125 so gradeTemplars keeps it matte
 * feather rather than reading a pale vane as steel.
 */
function vane(y0: number, y1: number, t0: number, t1: number, turn: number) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [], rows = 3;
  const reach = (t: number) => 0.0026 + 0.0072 * Math.min(1, t / 0.18) * (t > 0.82 ? 1 - (t - 0.82) / 0.3 : 1);
  for (const side of [-1, 1]) {
    const o = pos.length / 3;
    for (let r = 0; r <= rows; r++) {
      const t = t0 + ((t1 - t0) * r) / rows, y = y0 + (y1 - y0) * t;
      pos.push(0.002, y, side * 0.0002, reach(t), y + 0.004 * t, side * 0.0002);
      uv.push(0.3125, t, 0.3125, t);
      if (r) {
        const q = o + 2 * (r - 1);
        if (side > 0) idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2);
        else idx.push(q, q + 2, q + 1, q + 1, q + 2, q + 3);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g.rotateY(turn);
}

// Model space is Y up. Build on the fitted figure, then bind the finished
// leatherwork to a single bone so the shafts stay rigid throughout a stride.
export function equipQuiver(scene: T.Group, rank: "n" | "b") {
  const thigh = rank === "n",
    parts: T.BufferGeometry[] = [];
  const length = thigh ? 0.298 : 0.442,
    width = thigh ? 0.046 : 0.065;
  // The knight's quiver rides the outside of his left thigh, forward and
  // nearly upright: further back and leaning back, the idle spear's butt
  // sat in its mouth among the nocks. (The right thigh is the shield's:
  // it swept through a quiver there in the walk and the thrust.)
  const base = thigh
    ? new T.Vector3(0.191, 0.239, 0.03)
    // The foot sits on the cloak; the axis leans back so the mouth stays put.
    : new T.Vector3(-0.115, 0.565, -0.151);
  const axis = thigh
    ? new T.Vector3(0.06, 1, -0.1)
    : new T.Vector3(0.62, 1, -0.05);
  const orientation = new T.Quaternion().setFromUnitVectors(
    new T.Vector3(0, 1, 0),
    axis.normalize(),
  );
  function add(
    g: T.BufferGeometry,
    tint: number,
    x: number,
    y: number,
    z: number,
  ) {
    g.translate(x, y, z)
      .applyQuaternion(orientation)
      .translate(base.x, base.y, base.z);
    const c = new T.Color(tint),
      rgb = new T.BufferAttribute(
        new Float32Array(g.attributes.position.count * 3),
        3,
      );
    for (let i = 0; i < rgb.count; i++) rgb.setXYZ(i, c.r, c.g, c.b);
    g.setAttribute("color", rgb);
    parts.push(g);
  }
  const brass = 0xb28b50,
    leather = 0x593520;
  const body = new T.LatheGeometry(
    [
      [0, 0],
      [width * 0.66, 0],
      [width * 0.76, 0.012],
      [width * 0.96, length * 0.84],
      [width, length],
      [width * 0.86, length],
      [width * 0.84, length - 0.045],
      [0, length - 0.045],
    ].map(([x, y]) => new T.Vector2(x, y)),
    20,
  );
  add(body, leather, 0, 0, 0);
  add(
    new T.CylinderGeometry(width * 0.86, width * 0.86, 0.004, 20),
    0x1d1210,
    0,
    length - 0.015,
    0,
  );
  for (const f of [0.06, 0.22, 0.76, 0.97]) {
    const r = width * (0.77 + f * 0.25);
    add(
      new T.CylinderGeometry(r + 0.002, r + 0.002, 0.019, 20),
      f === 0.97 || f === 0.06 ? brass : 0x281b16,
      0,
      f * length,
      0,
    );
  }
  // Arrows, nock up: thin dark shafts at staggered heights, splayed a little
  // in the mouth, each with a red cresting band, three narrow barred vanes
  // and a horn nock.
  const count = thigh ? 4 : 5;
  for (let i = 0; i < count; i++) {
    const a = i * 2.4 + 0.4,
      radius = width * (i === 0 ? 0.1 : 0.52);
    const x = radius * Math.sin(a),
      z = radius * Math.cos(a);
    const h = (thigh ? 0.085 : 0.118) + (thigh ? 0.022 : 0.032) * ((i * 0.618) % 1);
    const sink = 0.045, L = h + sink;
    // Lean each arrow out from the middle of the mouth.
    const lean = new T.Quaternion().setFromAxisAngle(
      new T.Vector3(Math.cos(a), 0, -Math.sin(a)),
      i === 0 ? 0.02 : 0.09,
    );
    const arrow = (g: T.BufferGeometry, tint: number) =>
      add(g.applyQuaternion(lean), tint, x, length - sink, z);
    const wood = [0x6a4a2c, 0x5f4228, 0x71502f][i % 3];
    arrow(new T.CylinderGeometry(0.0024, 0.0026, L, 6).translate(0, L / 2, 0), wood);
    arrow(new T.CylinderGeometry(0.0028, 0.0028, 0.007, 6).translate(0, L - 0.064, 0), 0x7a2216);
    arrow(new T.CylinderGeometry(0.0029, 0.0026, 0.009, 6).translate(0, L + 0.003, 0), 0x3b2a1e);
    for (let j = 0; j < 3; j++) {
      // The cock feather is pale; the other two grey-brown. Barred in three.
      const bars = j === 0 ? [0xd6cfbf, 0x8a7d6c, 0xd6cfbf] : [0x7e7466, 0x4f4134, 0x7e7466];
      for (let k = 0; k < 3; k++)
        arrow(vane(L - 0.056, L - 0.008, k / 3, (k + 1) / 3, a + (j * 2 * Math.PI) / 3), bars[(k + i) % 3]);
    }
  }
  // Bridge the case to the thigh harness or the rear of the cuirass.
  for (const f of [0.42, 0.78]) {
    if (thigh) {
      // A flat leather strap round the case, and a short flat tab from it
      // into the thigh harness, with a buckle on the tab. (Thin loops of
      // tube had stood out as rods between case and thigh.)
      // Clear of the brass-and-leather bands at 0.76.
      const at = f > 0.5 ? 0.6 : f;
      const r = width * (0.77 + at * 0.25) + 0.003;
      add(new T.CylinderGeometry(r, r, 0.017, 20, 1, true), 0x38261e, 0, length * at, 0);
      const toward = Math.atan2(-0.766, 0.644);
      add(
        new T.BoxGeometry(0.006, 0.017, 0.07).translate(0, 0, r + 0.025).rotateY(toward),
        0x38261e,
        0,
        length * at,
        0,
      );
      add(
        new T.BoxGeometry(0.012, 0.021, 0.016).translate(0, 0, r + 0.008).rotateY(toward),
        brass,
        0,
        length * at,
        0,
      );
    } else {
      add(
        new T.BoxGeometry(0.074, 0.036, 0.08),
        0x493028,
        0,
        length * f,
        0.062,
      );
    }
  }
  const parent = scene.getObjectByName(thigh ? "BootL" : "Torso")!;
  parent.updateWorldMatrix(true, false);
  const geo = mergeGeometries(parts).applyMatrix4(
    parent.matrixWorld.clone().invert(),
  );
  const equipment = new T.Mesh(
    geo,
    new T.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.71,
      metalness: 0.16,
    }),
  );
  equipment.name = thigh ? "ThighQuiver" : "BackQuiver";
  parent.add(equipment);
}
