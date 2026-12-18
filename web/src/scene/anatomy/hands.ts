import * as T from "three";
import { clip, ellipsoid, mesh, roundBox, roundCone, type Prim, type V3 } from "./sdf";

/**
 * Hands that read as hands at board distance and survive a close-up.
 *
 * Canonical frame (a LEFT hand; `side: -1` mirrors it into a right hand):
 *   +Y  along the held handle, toward the thumb (the blade end of a sword)
 *   +X  along the forearm, from the elbow toward the knuckles; wrist at -X
 *   +Z  out of the palm
 * In a grip pose the handle axis is the Y axis through the origin and every
 * finger is laid on a circle around it, so the fist always wraps the handle
 * whatever its radius. Mount the result with `handMatrix()` from ./mount.
 */

export type HandStyle = "skin" | "glove" | "gauntlet" | "claw" | "mech";
export type HandPose =
  | { kind: "grip"; radius: number }
  | { kind: "relaxed" }
  | { kind: "open" }
  | { kind: "claw"; heavy?: boolean };

/** One mesh of a hand, tagged with what it is made of so the caller can colour it. */
export interface HandPart {
  geometry: T.BufferGeometry;
  role: "skin" | "nail" | "leather" | "plate" | "trim" | "talon" | "joint";
}
export interface Hand {
  parts: HandPart[];
  /** Centre of the wrist, where the forearm or cuff should meet the hand. */
  wrist: T.Vector3;
}

interface Finger {
  y: number;
  lengths: [number, number, number];
  r0: number;
  r1: number;
  /** Knuckle line: little finger sits further back on the palm. */
  dx: number;
  splay: number;
}

// Proportions measured off an adult hand of length 0.115 (model units),
// slightly thickened so the silhouette survives at board distance.
const FINGERS: Finger[] = [
  { y: 0.0235, lengths: [0.027, 0.017, 0.0135], r0: 0.0068, r1: 0.0054, dx: 0.0, splay: 0.1 },
  { y: 0.0082, lengths: [0.0305, 0.0195, 0.0145], r0: 0.0071, r1: 0.0056, dx: 0.0025, splay: 0.02 },
  { y: -0.0072, lengths: [0.0285, 0.018, 0.014], r0: 0.0066, r1: 0.0052, dx: 0.0, splay: -0.07 },
  { y: -0.0215, lengths: [0.022, 0.0142, 0.0122], r0: 0.0058, r1: 0.0047, dx: -0.0055, splay: -0.17 },
];

type Chain = T.Vector3[]; // MCP, PIP, DIP, tip
type Pose = { fingers: Chain[]; radii: number[][]; thumb: Chain; thumbR: number[] };

const deg = T.MathUtils.degToRad;

function gripPose(radius: number, s: number): Pose {
  const fingers: Chain[] = [], radii: number[][] = [];
  for (const f of FINGERS) {
    const rf = f.r0 * s;
    const R = radius + rf * 1.3;
    let phi = deg(34) - f.dx * 9;
    const chain: Chain = [];
    const put = () => chain.push(new T.Vector3(R * Math.sin(phi), f.y * s, -R * Math.cos(phi)));
    put();
    for (const len of f.lengths) {
      const l = Math.min(len * s, 1.9 * R);
      phi += 2 * Math.asin(l / (2 * R));
      put();
    }
    // Keep the knuckles in one line across the back of the hand.
    const mcpX = (0.0115 + f.dx) * s;
    const shift = mcpX - chain[0].x;
    if (shift < 0) chain.forEach((p, i) => (p.x += shift * (1 - i / 3)));
    fingers.push(chain);
    radii.push([f.r0 * s, ((f.r0 + f.r1) / 2) * s, f.r1 * s, f.r1 * 0.92 * s]);
  }
  const R = radius + 0.0075 * s;
  const thumb: Chain = [
    new T.Vector3(-0.041 * s, 0.013 * s, -0.019 * s),
    new T.Vector3(-0.027 * s, 0.03 * s, -0.003 * s),
    new T.Vector3(-0.0105 * s, 0.0335 * s, Math.max(0.016 * s, R * 0.62)),
    new T.Vector3(0.0065 * s, 0.03 * s, Math.max(0.0255 * s, R + 0.004 * s)),
  ];
  return { fingers, radii, thumb, thumbR: [0.0105 * s, 0.0086 * s, 0.0078 * s, 0.0067 * s] };
}

/** Forward kinematics: flex angles curl toward +Z (the palm side). */
function flexPose(flex: number[][], splay: number, thumbOpen: number, s: number): Pose {
  const fingers: Chain[] = [], radii: number[][] = [];
  FINGERS.forEach((f, i) => {
    const p = new T.Vector3((0.0115 + f.dx) * s, f.y * s, -0.0195 * s);
    let dir = new T.Vector3(1, 0, 0).applyAxisAngle(new T.Vector3(0, 0, 1), f.splay * splay);
    const axis = new T.Vector3(0, 1, 0).applyAxisAngle(new T.Vector3(0, 0, 1), f.splay * splay);
    const chain: Chain = [p.clone()];
    f.lengths.forEach((len, j) => {
      dir = dir.applyAxisAngle(axis, -deg(flex[i][j]));
      p.addScaledVector(dir, len * s);
      chain.push(p.clone());
    });
    fingers.push(chain);
    radii.push([f.r0 * s, ((f.r0 + f.r1) / 2) * s, f.r1 * s, f.r1 * 0.92 * s]);
  });
  const o = thumbOpen;
  const thumb: Chain = [
    new T.Vector3(-0.041 * s, 0.013 * s, -0.019 * s),
    new T.Vector3((-0.026 + 0.004 * o) * s, (0.031 + 0.008 * o) * s, (-0.006 + 0.004 * o) * s),
    new T.Vector3((-0.01 + 0.006 * o) * s, (0.041 + 0.01 * o) * s, (0.004 - 0.002 * o) * s),
    new T.Vector3((0.004 + 0.008 * o) * s, (0.048 + 0.01 * o) * s, (0.01 - 0.006 * o) * s),
  ];
  return { fingers, radii, thumb, thumbR: [0.0105 * s, 0.0086 * s, 0.0078 * s, 0.0067 * s] };
}

const v3 = (p: T.Vector3): V3 => [p.x, p.y, p.z];

/** Dorsal (back-of-finger) direction for a segment curling in the XZ plane. */
function dorsal(a: T.Vector3, b: T.Vector3) {
  const d = b.clone().sub(a).normalize();
  return new T.Vector3(d.z, 0, -d.x).normalize();
}

/** Palm, heel and wrist shared by all fleshy styles. */
function palmPrims(s: number, bulk = 1): Prim[] {
  const k = 0.006 * s, z = -0.0205 * s, b = bulk;
  return [
    // Metacarpal mass: broad at the knuckles, narrowing to the heel, arched across the back.
    roundBox([-0.012 * s, 0.001 * s, z], [0.02 * s, 0.03 * s * b, 0.0072 * s * b], 0.0068 * s, 0),
    roundBox([-0.034 * s, 0.002 * s, z + 0.0008 * s], [0.014 * s, 0.0245 * s * b, 0.0076 * s * b], 0.0072 * s, 0.009 * s),
    ellipsoid([-0.02 * s, 0.001 * s, z - 0.0035 * s], [0.03 * s, 0.027 * s * b, 0.0062 * s * b], 0.004 * s),
    // Thenar (thumb ball) and hypothenar pads: soft, low, toward the heel.
    ellipsoid([-0.034 * s, 0.0125 * s, z + 0.0045 * s], [0.016 * s, 0.0115 * s, 0.0062 * s], k),
    ellipsoid([-0.032 * s, -0.0175 * s, z + 0.003 * s], [0.017 * s, 0.0085 * s, 0.0055 * s], k),
    // Wrist: an oval, twice as wide as it is thick, running into the forearm.
    roundCone([-0.044 * s, 0.0082 * s, z], [-0.098 * s, 0.0075 * s, z], 0.0118 * s, 0.0128 * s, 0.008 * s),
    roundCone([-0.044 * s, -0.0082 * s, z], [-0.098 * s, -0.0078 * s, z], 0.0112 * s, 0.0124 * s, 0.008 * s),
  ];
}

function fingerPrims(pose: Pose, s: number, inflate = 0, knobs = 1): Prim[] {
  const out: Prim[] = [];
  pose.fingers.forEach((chain, i) => {
    const r = pose.radii[i].map((x) => x + inflate);
    // Knuckle where the finger leaves the palm, blended broadly.
    const back = dorsal(chain[0], chain[1]).multiplyScalar(0.0025 * s);
    out.push(ellipsoid(v3(chain[0].clone().add(back)), [r[0] * 1.15, r[0] * 1.05, r[0] * 1.05], 0.0065 * s));
    for (let j = 0; j < 3; j++) {
      out.push(roundCone(v3(chain[j]), v3(chain[j + 1]), r[j], r[j + 1], 0.0016 * s));
      if (j < 2 && knobs) {
        const n = dorsal(chain[j], chain[j + 1]).multiplyScalar(0.0012 * s * knobs);
        out.push(ellipsoid(v3(chain[j + 1].clone().add(n)), [r[j + 1] * 1.06, r[j + 1] * 1.04, r[j + 1] * 1.06], 0.002 * s));
      }
    }
  });
  const t = pose.thumb, tr = pose.thumbR.map((x) => x + inflate);
  for (let j = 0; j < 3; j++) out.push(roundCone(v3(t[j]), v3(t[j + 1]), tr[j], tr[j + 1], j ? 0.0018 * s : 0.006 * s));
  return out;
}

function nailPrims(pose: Pose, s: number): Prim[] {
  const out: Prim[] = [];
  const chains = [...pose.fingers, pose.thumb];
  const nf = pose.fingers.length;
  chains.forEach((c, i) => {
    const a = c[2], b = c[3];
    const n = i < nf ? dorsal(a, b) : new T.Vector3(-0.3, 0.5, 0.8).normalize();
    const r = i < nf ? pose.radii[i][3] : pose.thumbR[3];
    const m = a.clone().lerp(b, 0.72).addScaledVector(n, r * 0.62);
    const q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 0, 1), n);
    out.push(ellipsoid(v3(m), [r * 0.72, r * 0.62, r * 0.32], 0, q));
  });
  return out;
}

function gauntletPrims(pose: Pose, s: number): Prim[] {
  const out: Prim[] = [];
  const gap = 0.1;
  pose.fingers.forEach((chain, i) => {
    const r = pose.radii[i];
    for (let j = 0; j < 3; j++) {
      const a = chain[j].clone().lerp(chain[j + 1], j === 2 ? 0.05 : gap);
      const b = chain[j].clone().lerp(chain[j + 1], j === 2 ? 1.08 : 1 - gap * 0.4);
      const n = dorsal(chain[j], chain[j + 1]);
      const m = chain[j].clone().lerp(chain[j + 1], 0.5);
      const lame = roundCone(v3(a), v3(b), r[j] + 0.0031 * s, r[j + 1] + 0.0028 * s, 0);
      // Dorsal half only: the palm side stays leather so the fist can close.
      out.push(clip(lame, v3(n.clone().negate()), -n.dot(m) + r[j] * 0.15));
    }
  });
  // Knuckle guard: one ridged bar across all four knuckles.
  const k0 = pose.fingers[0][0], k3 = pose.fingers[3][0];
  const kn = dorsal(pose.fingers[1][0], pose.fingers[1][1]).multiplyScalar(0.0065 * s);
  out.push(roundCone(v3(k0.clone().add(kn).setY(k0.y + 0.004 * s)), v3(k3.clone().add(kn).setY(k3.y - 0.004 * s)), 0.0072 * s, 0.0064 * s, 0));
  // Domed metacarpal plate over the back of the hand, with a raised medial ridge,
  // and a narrower lame stepping down toward the wrist.
  // Back plate: the palm's own back surface pushed out 2.6 mm, cut to the dorsal side
  // and stopped short of the knuckle guard and the cuff.
  for (const part of palmPrims(s).slice(0, 3)) {
    const lift = 0.0026 * s;
    out.push({
      ...part,
      k: 0.003 * s,
      min: [part.min[0] - lift, part.min[1] - lift, part.min[2] - lift],
      max: [part.max[0] + lift, part.max[1] + lift, part.max[2] + lift],
      d: (x, y, z) => Math.max(part.d(x, y, z) - lift, z + 0.0262 * s, x - 0.004 * s, -x - 0.047 * s),
    });
  }
  // Medial ridge down the plate.
  out.push(roundCone([-0.044 * s, 0.001 * s, -0.0296 * s], [0.0, 0.001 * s, -0.0312 * s], 0.0016 * s, 0.0018 * s, 0.001 * s));
  // Thumb: three sleeved lames with small gaps between them.
  const t = pose.thumb;
  for (let j = 1; j < 3; j++) {
    const a = t[j].clone().lerp(t[j + 1], 0.1), b = t[j].clone().lerp(t[j + 1], j === 2 ? 1.06 : 0.92);
    out.push(roundCone(v3(a), v3(b), pose.thumbR[j] + 0.0026 * s, pose.thumbR[j + 1] + 0.0024 * s, 0));
  }
  // Flared cuff, hollow, open at both ends.
  const cuff = roundCone([-0.05 * s, 0, -0.0205 * s], [-0.102 * s, 0, -0.0205 * s], 0.0235 * s, 0.0305 * s, 0);
  out.push({ ...cuff, d: (x, y, z) => Math.max(Math.abs(cuff.d(x, y, z) + 0.0016 * s) - 0.0016 * s, x + 0.047 * s, -x - 0.104 * s) });
  return out;
}

function talonPrims(pose: Pose, s: number, scale: number): Prim[] {
  const out: Prim[] = [];
  const nf = pose.fingers.length;
  [...pose.fingers, pose.thumb].forEach((c, i) => {
    const a = c[2], b = c[3];
    const d = b.clone().sub(a).normalize();
    const palm = dorsal(a, b).negate();
    const r = (i < nf ? pose.radii[i][3] : pose.thumbR[3]) * 0.95;
    const len = 0.03 * s * scale;
    const p0 = b.clone().addScaledVector(d, -r * 0.4).addScaledVector(palm, -r * 0.25);
    const p1 = p0.clone().addScaledVector(d, len * 0.5).addScaledVector(palm, len * 0.12);
    const p2 = p1.clone().addScaledVector(d, len * 0.32).addScaledVector(palm, len * 0.3);
    const p3 = p2.clone().addScaledVector(d, len * 0.12).addScaledVector(palm, len * 0.3);
    out.push(roundCone(v3(p0), v3(p1), r * 0.95, r * 0.6, 0.0012 * s));
    out.push(roundCone(v3(p1), v3(p2), r * 0.6, r * 0.28, 0.0008 * s));
    out.push(roundCone(v3(p2), v3(p3), r * 0.28, 0.0004, 0.0004 * s));
  });
  return out;
}

function mechPrims(pose: Pose, s: number): { plates: Prim[]; joints: Prim[] } {
  const plates: Prim[] = [], joints: Prim[] = [];
  const q = new T.Quaternion();
  pose.fingers.forEach((chain, i) => {
    const r = pose.radii[i][0] * 1.08;
    for (let j = 0; j < 3; j++) {
      const a = chain[j], b = chain[j + 1];
      const d = b.clone().sub(a);
      const len = d.length();
      q.setFromUnitVectors(new T.Vector3(1, 0, 0), d.normalize());
      const m = a.clone().lerp(b, 0.52);
      plates.push(roundBox(v3(m), [len * 0.36, r * 0.92, r * (1 - j * 0.08)], r * 0.35, 0, q.clone()));
      // Hinge pins run along the flex axis (Y) at each joint.
      joints.push(roundCone(v3(a.clone().setY(a.y - r * 0.78)), v3(a.clone().setY(a.y + r * 0.78)), r * 0.72, r * 0.72, 0));
    }
  });
  const t = pose.thumb;
  for (let j = 0; j < 3; j++) {
    const a = t[j], b = t[j + 1];
    const d = b.clone().sub(a), len = d.length();
    q.setFromUnitVectors(new T.Vector3(1, 0, 0), d.normalize());
    plates.push(roundBox(v3(a.clone().lerp(b, 0.5)), [len * 0.38, 0.0072 * s, 0.0072 * s], 0.0028 * s, 0, q.clone()));
    joints.push(ellipsoid(v3(a), [0.0074 * s, 0.0074 * s, 0.0074 * s], 0));
  }
  plates.push(roundBox([-0.021 * s, 0.001 * s, -0.0205 * s], [0.03 * s, 0.031 * s, 0.0092 * s], 0.0035 * s, 0));
  plates.push(roundBox([-0.019 * s, 0.001 * s, -0.0305 * s], [0.022 * s, 0.024 * s, 0.003 * s], 0.002 * s, 0));
  joints.push(roundCone([-0.05 * s, 0, -0.0205 * s], [-0.088 * s, 0, -0.0205 * s], 0.016 * s, 0.018 * s, 0));
  return { plates, joints };
}

function poseFor(pose: HandPose, s: number): Pose {
  switch (pose.kind) {
    case "grip":
      return gripPose(pose.radius, s);
    case "relaxed":
      return flexPose([[18, 26, 14], [24, 32, 17], [30, 38, 20], [36, 44, 24]], 0.9, 0.2, s);
    case "open":
      return flexPose([[6, 9, 5], [8, 10, 6], [11, 13, 8], [14, 16, 10]], 1.6, 1, s);
    case "claw":
      return flexPose([[28, 38, 34], [24, 36, 32], [28, 40, 36], [34, 44, 38]], 1.8, 0.7, s);
  }
}

/** Brass furniture on a gauntlet: knuckle rivets, wrist rivets and a rolled cuff rim. */
function gauntletTrim(pose: Pose, s: number): Prim[] {
  const out: Prim[] = [];
  const rivet = (c: T.Vector3, r: number) => out.push(ellipsoid(v3(c), [r, r, r * 0.75], 0));
  // One rivet on the knuckle guard over each finger.
  pose.fingers.forEach((chain) => {
    const n = dorsal(chain[0], chain[1]);
    rivet(chain[0].clone().addScaledVector(n, 0.0128 * s), 0.0019 * s);
  });
  // A pair holding the back plate where it meets the wrist lame.
  for (const y of [-0.011, 0.011]) rivet(new T.Vector3(-0.04 * s, y * s, -0.0298 * s), 0.0017 * s);
  // Rolled edge on the cuff's mouth, studded all round.
  const cz = -0.0205 * s;
  const rim = roundCone([-0.0985 * s, 0, cz], [-0.1035 * s, 0, cz], 0.0302 * s, 0.0309 * s, 0);
  out.push({ ...rim, d: (x, y, z) => Math.abs(rim.d(x, y, z) + 0.0016 * s) - 0.0018 * s });
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + 0.2;
    rivet(new T.Vector3(-0.091 * s, Math.cos(a) * 0.0296 * s, cz + Math.sin(a) * 0.0296 * s), 0.0016 * s);
  }
  return out;
}

function mirror(g: T.BufferGeometry, side: number) {
  if (side > 0) return g;
  g.scale(-1, 1, 1);
  const idx = g.index!;
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i);
    idx.setX(i, idx.getX(i + 1));
    idx.setX(i + 1, a);
  }
  return g;
}

/**
 * Build a hand. `length` is wrist-crease to middle fingertip in model units;
 * the figures in this game use roughly 0.11-0.13.
 */
export function buildHand(style: HandStyle, pose: HandPose, side: 1 | -1, length = 0.115): Hand {
  const s = length / 0.115;
  const claw = style === "claw";
  const body = claw ? 1.32 : 1;
  const p = poseFor(pose, s * body);
  const key = `${style}|${JSON.stringify(pose)}|${length.toFixed(4)}`;
  const parts: HandPart[] = [];
  const put = (name: string, role: HandPart["role"], prims: Prim[], cell?: number) =>
    parts.push({ role, geometry: mirror(mesh(key + "|" + name, prims, cell), side) });

  if (style === "mech") {
    const { plates, joints } = mechPrims(p, s);
    put("plates", "plate", plates, 0.0015 * s);
    put("joints", "joint", joints, 0.0015 * s);
  } else if (style === "gauntlet") {
    put("glove", "leather", [...palmPrims(s), ...fingerPrims(p, s, 0.0009 * s, 0)], 0.0016 * s);
    put("plates", "plate", gauntletPrims(p, s), 0.0012 * s);
    put("trim", "trim", gauntletTrim(p, s), 0.0007 * s);
  } else if (claw) {
    // Three long fingers and a thumb: drop the ring finger and spread the rest.
    const heavy = pose.kind === "claw" && pose.heavy;
    const girth = (r: number[]) => r.map((x, j) => x * (heavy ? 1.24 - 0.03 * j : 1));
    const lean: Pose = {
      ...p,
      fingers: [p.fingers[0], p.fingers[1], p.fingers[3]],
      radii: [p.radii[0], p.radii[1], p.radii[3]].map((r) => girth(r).map((x) => x * 1.15)),
      thumbR: girth(p.thumbR),
    };
    put("flesh", "skin", [...palmPrims(s * body, 1.08), ...fingerPrims(lean, s * body, 0, 2.2)], 0.0019 * s * body);
    put("talons", "talon", talonPrims(lean, s, 1.15), 0.0012 * s);
  } else {
    const inflate = style === "glove" ? 0.0012 * s : 0;
    put("flesh", style === "glove" ? "leather" : "skin", [...palmPrims(s), ...fingerPrims(p, s, inflate)], 0.0015 * s);
    if (style === "skin") put("nails", "nail", nailPrims(p, s), 0.0009 * s);
  }
  const wrist = new T.Vector3(-0.07 * s * body * side, 0, -0.0205 * s * body);
  return { parts, wrist };
}
