import * as T from "three";

import { Ease, type TweenManager } from "./tween";
import type { EffectsSystem } from "./effects";
import type { PoseHook } from "./handSpears";

/**
 * The Templar knight's war-horse. On foot the knight is a spearman like the
 * rest of the order; for the length of a board move it rides. The destrier
 * shimmers up under it in a breath of gold and dust, takes one canter stride,
 * gathers on its hocks and jumps the knight's L, lands forelegs first and
 * dissolves again as the rider steps down onto the square.
 *
 * Everything is built here from lofted sections (a ring of superellipse
 * cross-sections swept along a spline): barrel, neck, head, the four jointed
 * legs, tail, mane, the white caparison with its red cross, saddle, bridle,
 * reins and stirrups. The horse is authored with its withers at 1 and scaled
 * to the rider standing on the board, so the pair always keep the same
 * proportions. The horse's shape follows a real horse (body as long as the
 * withers are high, head about 0.4 of it, belly at about half); its size
 * against the knight was set by eye on the board, a fifth smaller than a
 * life-size destrier under a life-size man:
 *
 *   withers         0.70 x the rider's standing height
 *   top of the ears 0.95 x
 *   nose to rump    1.09 x
 *
 * Geometry and textures are shared module-wide; each side's horse owns its
 * materials (the reveal uniforms are per horse). Nothing is visible unless a
 * ride is running: the horse is added to the scene for the move and taken
 * out again in a finally block, as is the rider's seat (the leg pose is
 * written after the mixer through the engine's pose hooks and the bones put
 * back afterwards).
 */

export type SteedSide = "w" | "b";

/** Withers height against the rider's standing height (0.87, life size, less a fifth). */
export const STEED_WITHERS = 0.87 * 0.8;

// ------------------------------------------------------------------ helpers

const X_AXIS = new T.Vector3(1, 0, 0);
const Y_AXIS = new T.Vector3(0, 1, 0);

/** Deterministic hash, so a review capture of the horse is the same every time. */
function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t2 * t);
}

/** One cross-section of a loft: centre (x, y, z), half width, and the radii above and below. */
interface Section {
  y: number;
  z: number;
  w: number;
  up: number;
  dn: number;
  x?: number;
}

type Key = "x" | "y" | "z" | "w" | "up" | "dn";

function sampleAt(sections: Section[], u: number, key: Key): number {
  const n = sections.length;
  const i = Math.min(n - 2, Math.max(0, Math.floor(u)));
  const t = u - i;
  const v = (k: number) => sections[Math.max(0, Math.min(n - 1, k))][key] ?? 0;
  return catmull(v(i - 1), v(i), v(i + 1), v(i + 2), t);
}

interface Frame {
  c: T.Vector3;
  /** Lateral (always +X: every path lies in a sagittal plane). */
  side: T.Vector3;
  /** Across the path in its plane: the back of the body, the front of a leg. */
  v: T.Vector3;
  w: number;
  up: number;
  dn: number;
}

function frameAt(sections: Section[], u: number): Frame {
  const last = sections.length - 1;
  const centre = (k: number) =>
    new T.Vector3(sampleAt(sections, k, "x"), sampleAt(sections, k, "y"), sampleAt(sections, k, "z"));
  const a = centre(Math.max(0, u - 0.02));
  const b = centre(Math.min(last, u + 0.02));
  const tangent = b.sub(a).normalize();
  return {
    c: centre(u),
    side: X_AXIS.clone(),
    v: new T.Vector3().crossVectors(tangent, X_AXIS).normalize(),
    w: Math.max(0.002, sampleAt(sections, u, "w")),
    up: Math.max(0.002, sampleAt(sections, u, "up")),
    dn: Math.max(0.002, sampleAt(sections, u, "dn")),
  };
}

const se = (c: number, e: number) => Math.sign(c) * Math.pow(Math.abs(c), e);

/** A point on a frame's superellipse ring; `a` runs from the underside (-PI/2). */
function ringPoint(f: Frame, a: number, sq: number, grow = 0): T.Vector3 {
  const e = 2 / sq;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const vr = (s >= 0 ? f.up : f.dn) + grow;
  return f.c
    .clone()
    .addScaledVector(f.side, (f.w + grow) * se(c, e))
    .addScaledVector(f.v, vr * se(s, e));
}

type Tint = (p: T.Vector3) => T.Color;

/**
 * Sweeps superellipse rings along a Catmull-Rom path through the sections.
 * The seam runs along the underside, its normals averaged so it never shows.
 */
function loft(sections: Section[], along: number, around: number, sq: number, tint: Tint): T.BufferGeometry {
  const positions: number[] = [];
  const colours: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const last = sections.length - 1;
  for (let i = 0; i <= along; i++) {
    const f = frameAt(sections, (i / along) * last);
    for (let j = 0; j <= around; j++) {
      const a = -Math.PI / 2 + (j / around) * Math.PI * 2;
      const p = ringPoint(f, a, sq);
      positions.push(p.x, p.y, p.z);
      const c = tint(p);
      colours.push(c.r, c.g, c.b);
      uvs.push(i / along, j / around);
    }
  }
  const row = around + 1;
  for (let i = 0; i < along; i++) {
    for (let j = 0; j < around; j++) {
      const a = i * row + j;
      const b = (i + 1) * row + j;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new T.Float32BufferAttribute(colours, 3));
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const normal = geometry.getAttribute("normal") as T.BufferAttribute;
  const n = new T.Vector3();
  for (let i = 0; i <= along; i++) {
    const a = i * row;
    const b = a + around;
    n.set(normal.getX(a) + normal.getX(b), normal.getY(a) + normal.getY(b), normal.getZ(a) + normal.getZ(b)).normalize();
    normal.setXYZ(a, n.x, n.y, n.z);
    normal.setXYZ(b, n.x, n.y, n.z);
  }
  return geometry;
}

function withX(sections: Section[], x: number): Section[] {
  return sections.map((s) => ({ ...s, x }));
}

function mirrorX(geometry: T.BufferGeometry): T.BufferGeometry {
  const copy = geometry.clone();
  copy.scale(-1, 1, 1);
  // Mirroring flips the winding: swap each triangle back.
  const index = copy.getIndex();
  if (index) {
    for (let i = 0; i < index.count; i += 3) {
      const b = index.getX(i + 1);
      index.setX(i + 1, index.getX(i + 2));
      index.setX(i + 2, b);
    }
  }
  // scale() already mirrored the normals; recomputing them would open the seam again.
  return copy;
}

function strip(points: Array<[T.Vector3, T.Vector3]>): T.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  points.forEach(([root, tip], i) => {
    positions.push(root.x, root.y, root.z, tip.x, tip.y, tip.z);
    const u = i / Math.max(1, points.length - 1);
    uvs.push(u * 3, 1, u * 3, 0);
    if (i > 0) {
      const a = (i - 1) * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  });
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// ------------------------------------------------------------- the anatomy

// Authoring space: withers at 1, +z forward, origin on the ground under the seat.

const BODY: Section[] = [
  { z: -0.575, y: 0.8, w: 0.02, up: 0.02, dn: 0.02 },
  { z: -0.55, y: 0.8, w: 0.1, up: 0.13, dn: 0.14 },
  { z: -0.48, y: 0.8, w: 0.175, up: 0.185, dn: 0.22 },
  { z: -0.37, y: 0.8, w: 0.2, up: 0.19, dn: 0.245 },
  { z: -0.23, y: 0.785, w: 0.2, up: 0.17, dn: 0.2 },
  { z: -0.05, y: 0.765, w: 0.205, up: 0.165, dn: 0.205 },
  { z: 0.12, y: 0.765, w: 0.2, up: 0.225, dn: 0.215 },
  { z: 0.27, y: 0.775, w: 0.175, up: 0.205, dn: 0.215 },
  { z: 0.38, y: 0.765, w: 0.14, up: 0.165, dn: 0.17 },
  { z: 0.44, y: 0.745, w: 0.085, up: 0.09, dn: 0.09 },
  { z: 0.46, y: 0.74, w: 0.02, up: 0.02, dn: 0.02 },
];
const BODY_SQ = 2.3;

const NECK: Section[] = [
  { y: 0.74, z: 0.22, w: 0.02, up: 0.02, dn: 0.02 },
  { y: 0.8, z: 0.27, w: 0.18, up: 0.2, dn: 0.22 },
  { y: 0.93, z: 0.38, w: 0.165, up: 0.175, dn: 0.18 },
  { y: 1.06, z: 0.49, w: 0.13, up: 0.14, dn: 0.125 },
  { y: 1.17, z: 0.58, w: 0.1, up: 0.115, dn: 0.09 },
  { y: 1.25, z: 0.65, w: 0.082, up: 0.095, dn: 0.078 },
  { y: 1.29, z: 0.69, w: 0.06, up: 0.06, dn: 0.06 },
];

const HEAD: Section[] = [
  { y: 1.3, z: 0.62, w: 0.02, up: 0.02, dn: 0.02 },
  { y: 1.3, z: 0.66, w: 0.065, up: 0.06, dn: 0.07 },
  { y: 1.26, z: 0.71, w: 0.08, up: 0.065, dn: 0.1 },
  { y: 1.17, z: 0.78, w: 0.088, up: 0.06, dn: 0.12 },
  { y: 1.07, z: 0.85, w: 0.062, up: 0.052, dn: 0.07 },
  { y: 0.99, z: 0.91, w: 0.058, up: 0.05, dn: 0.058 },
  { y: 0.945, z: 0.945, w: 0.064, up: 0.052, dn: 0.055 },
  { y: 0.925, z: 0.96, w: 0.03, up: 0.03, dn: 0.03 },
];

/** The head as built: a war-horse's broad jowl and deep face. */
const HEAD_SHAPE: Section[] = HEAD.map((s, i) =>
  i === 0 || i === HEAD.length - 1 ? s : { ...s, w: s.w * 1.12, up: s.up * 1.08, dn: s.dn * 1.08 });

const TAIL_DOCK: Section[] = [
  { y: 0.97, z: -0.5, w: 0.02, up: 0.02, dn: 0.02 },
  { y: 0.95, z: -0.53, w: 0.04, up: 0.04, dn: 0.04 },
  { y: 0.88, z: -0.6, w: 0.04, up: 0.035, dn: 0.04 },
  { y: 0.78, z: -0.645, w: 0.048, up: 0.038, dn: 0.04 },
  { y: 0.7, z: -0.66, w: 0.052, up: 0.04, dn: 0.04 },
];
const TAIL_HAIR: Section[] = [
  { y: 0.72, z: -0.658, w: 0.052, up: 0.04, dn: 0.04 },
  { y: 0.58, z: -0.67, w: 0.06, up: 0.045, dn: 0.045 },
  { y: 0.45, z: -0.67, w: 0.055, up: 0.04, dn: 0.04 },
  { y: 0.36, z: -0.665, w: 0.035, up: 0.025, dn: 0.025 },
  { y: 0.32, z: -0.662, w: 0.008, up: 0.008, dn: 0.008 },
];

const S = (y: number, z: number, w: number, up: number, dn: number): Section => ({ y, z, w, up, dn });

/** Pivots and segments of a leg, top to bottom: four joints, four bones. */
interface LegSpec {
  x: number;
  pivots: Array<[number, number]>;
  segments: Section[][];
  hoof: [number, number];
  /** Where the dark points begin (stockings below this height). */
  points: number;
}

const FORE: LegSpec = {
  x: 0.115,
  points: 0.33,
  pivots: [
    [0.8, 0.27],
    [0.56, 0.22],
    [0.31, 0.233],
    [0.1, 0.236],
  ],
  segments: [
    [S(0.86, 0.3, 0.02, 0.02, 0.02), S(0.82, 0.29, 0.075, 0.1, 0.09), S(0.68, 0.25, 0.08, 0.09, 0.09), S(0.57, 0.215, 0.065, 0.07, 0.07), S(0.53, 0.21, 0.02, 0.02, 0.02)],
    [S(0.6, 0.225, 0.02, 0.02, 0.02), S(0.58, 0.225, 0.058, 0.068, 0.075), S(0.47, 0.228, 0.05, 0.055, 0.058), S(0.36, 0.232, 0.037, 0.04, 0.04), S(0.31, 0.233, 0.03, 0.035, 0.035)],
    [S(0.335, 0.233, 0.03, 0.035, 0.035), S(0.3, 0.234, 0.04, 0.044, 0.04), S(0.255, 0.234, 0.031, 0.032, 0.037), S(0.16, 0.234, 0.028, 0.028, 0.036), S(0.115, 0.235, 0.034, 0.038, 0.046), S(0.085, 0.238, 0.03, 0.03, 0.03)],
    [S(0.11, 0.235, 0.03, 0.03, 0.03), S(0.09, 0.24, 0.032, 0.034, 0.036), S(0.065, 0.25, 0.03, 0.03, 0.032), S(0.05, 0.257, 0.031, 0.03, 0.03)],
  ],
  hoof: [0, 0.262],
};

const HIND: LegSpec = {
  x: 0.12,
  points: 0.3,
  pivots: [
    [0.86, -0.33],
    [0.6, -0.245],
    [0.35, -0.39],
    [0.1, -0.39],
  ],
  segments: [
    [S(0.94, -0.36, 0.02, 0.02, 0.02), S(0.9, -0.36, 0.1, 0.12, 0.12), S(0.76, -0.31, 0.115, 0.12, 0.13), S(0.64, -0.255, 0.08, 0.07, 0.09), S(0.58, -0.235, 0.02, 0.02, 0.02)],
    [S(0.64, -0.25, 0.02, 0.02, 0.02), S(0.61, -0.255, 0.075, 0.07, 0.09), S(0.5, -0.31, 0.06, 0.05, 0.075), S(0.4, -0.36, 0.04, 0.035, 0.05), S(0.345, -0.385, 0.03, 0.03, 0.03)],
    [S(0.38, -0.4, 0.03, 0.03, 0.03), S(0.36, -0.405, 0.04, 0.04, 0.065), S(0.31, -0.4, 0.034, 0.035, 0.045), S(0.25, -0.395, 0.029, 0.03, 0.037), S(0.16, -0.392, 0.028, 0.028, 0.036), S(0.115, -0.39, 0.034, 0.038, 0.046), S(0.085, -0.388, 0.03, 0.03, 0.03)],
    [S(0.11, -0.39, 0.03, 0.03, 0.03), S(0.09, -0.386, 0.032, 0.034, 0.036), S(0.065, -0.378, 0.03, 0.03, 0.032), S(0.05, -0.372, 0.031, 0.03, 0.03)],
  ],
  hoof: [0, -0.367],
};

/** The body's pitch pivot (near the centre of mass), in authoring space. */
const BODY_PIVOT = new T.Vector3(0, 0.74, 0);
const NECK_PIVOT = new T.Vector3(0, 0.9, 0.33);
/** The neck's carriage at rest, lowered from the authored line: ears at 1.18 of the rider's height. */
const NECK_CARRIAGE = 0.15;
const HEAD_PIVOT = new T.Vector3(0, 1.28, 0.68);
const TAIL_PIVOT = new T.Vector3(0, 0.94, -0.52);
const TAIL2_PIVOT = new T.Vector3(0, 0.7, -0.66);
/** Cloth stands this far off the coat; the saddle cushion sits on the cloth. */
const CLOTH_OFF = 0.024;
const SEAT_Z = -0.04;

/** The body's cross-section at a given z (linear between fine samples). */
const bodyTable = (() => {
  const rows: Array<{ z: number; y: number; w: number; up: number; dn: number }> = [];
  const last = BODY.length - 1;
  for (let i = 0; i <= 240; i++) {
    const u = (i / 240) * last;
    rows.push({
      z: sampleAt(BODY, u, "z"),
      y: sampleAt(BODY, u, "y"),
      w: sampleAt(BODY, u, "w"),
      up: sampleAt(BODY, u, "up"),
      dn: sampleAt(BODY, u, "dn"),
    });
  }
  return rows;
})();

function bodyAt(z: number) {
  const rows = bodyTable;
  if (z <= rows[0].z) return rows[0];
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].z >= z) {
      const a = rows[i - 1];
      const b = rows[i];
      const t = (z - a.z) / Math.max(1e-6, b.z - a.z);
      return {
        z,
        y: a.y + (b.y - a.y) * t,
        w: a.w + (b.w - a.w) * t,
        up: a.up + (b.up - a.up) * t,
        dn: a.dn + (b.dn - a.dn) * t,
      };
    }
  }
  return rows[rows.length - 1];
}

const bodyTop = (z: number) => {
  const r = bodyAt(z);
  return r.y + r.up;
};

/** Top of the saddle seat, where the rider's seat bones rest. */
const SEAT_Y = bodyTop(SEAT_Z) + CLOTH_OFF + 0.075;

// --------------------------------------------------------------- sculpting

/**
 * An anatomical mass: a soft ellipsoid that pushes the skin out along its
 * normal (`h` > 0: muscle, bone) or in (`h` < 0: a groove), and darkens it
 * (`ao`: a crease the light does not reach). `x` is measured as |x|, so one
 * mass serves both sides. `face` weights it by the way the skin faces, with
 * the normal's x also taken as |x| (either flank).
 */
interface Mass {
  x?: number;
  rx?: number;
  y: number;
  z: number;
  ry: number;
  rz: number;
  h?: number;
  ao?: number;
  face?: readonly [number, number, number];
}

const LATERAL = [1, 0, 0] as const;
const TOP = [0, 1, 0] as const;
const BOTTOM = [0, -1, 0] as const;
const FRONT = [0, 0, 1] as const;
const BACK = [0, 0, -1] as const;
const BACK_OUT = [0.6, 0, -0.8] as const;
const FRONT_OUT = [0.6, 0, 0.8] as const;
/** The neck's crest and throat, square to its line up and forward. */
const CREST = [0, 0.66, -0.75] as const;
const THROAT = [0, -0.66, 0.75] as const;
/** The front of the face, square to the head's line down and forward. */
const FACE = [0, 0.67, 0.74] as const;

const M = (y: number, z: number, ry: number, rz: number, h: number, face?: Mass["face"], more?: Partial<Mass>): Mass =>
  ({ y, z, ry, rz, h, face, ...more });

const BODY_MASSES: Mass[] = [
  // The chest: two pectoral masses with the groove between them.
  { x: 0.075, rx: 0.06, y: 0.66, z: 0.43, ry: 0.07, rz: 0.06, h: 0.018 },
  { x: 0, rx: 0.025, y: 0.64, z: 0.44, ry: 0.1, rz: 0.08, h: -0.012, ao: 0.25 },
  // Point of the shoulder, and the spine of the scapula up to the withers.
  M(0.74, 0.39, 0.05, 0.05, 0.02, LATERAL),
  M(0.93, 0.25, 0.05, 0.03, 0.012, LATERAL),
  M(0.86, 0.3, 0.05, 0.03, 0.012, LATERAL),
  M(0.8, 0.35, 0.05, 0.03, 0.012, LATERAL),
  // The groove behind the shoulder, and the elbow's crease below it.
  M(0.68, 0.27, 0.1, 0.03, -0.01, LATERAL, { ao: 0.2 }),
  M(0.58, 0.28, 0.05, 0.06, 0, undefined, { ao: 0.35 }),
  // The ribs, faintly.
  ...[-0.17, -0.1, -0.03, 0.04, 0.11].map((z) => M(0.68, z, 0.08, 0.012, -0.004, LATERAL)),
  // The flank's hollow, and the stifle's crease.
  M(0.76, -0.2, 0.07, 0.06, -0.012, LATERAL, { ao: 0.25 }),
  M(0.62, -0.25, 0.06, 0.05, 0, undefined, { ao: 0.3 }),
  // The quarters: gluteals and croup, the point of the buttock, the hamstring groove.
  M(0.86, -0.34, 0.1, 0.11, 0.02, LATERAL),
  M(0.97, -0.3, 0.05, 0.14, 0.01, TOP),
  M(0.8, -0.54, 0.06, 0.04, 0.016, BACK_OUT),
  { x: 0.06, rx: 0.025, y: 0.72, z: -0.54, ry: 0.1, rz: 0.06, h: -0.01, ao: 0.25 },
  // Between the forelegs and under the belly, out of the light.
  { x: 0, rx: 0.08, y: 0.56, z: 0.3, ry: 0.06, rz: 0.12, ao: 0.4 },
  M(0.56, -0.05, 0.05, 0.3, 0, BOTTOM, { ao: 0.25 }),
];

const NECK_MASSES: Mass[] = [
  // A war-horse's heavy crest.
  M(0.95, 0.36, 0.12, 0.12, 0.014, CREST),
  M(1.08, 0.47, 0.1, 0.1, 0.012, CREST),
  M(1.19, 0.57, 0.08, 0.08, 0.008, CREST),
  // The jugular groove along the lower third, the muscle standing above it.
  M(0.86, 0.47, 0.04, 0.04, -0.008, LATERAL, { ao: 0.12 }),
  M(0.99, 0.54, 0.04, 0.04, -0.008, LATERAL, { ao: 0.12 }),
  M(1.12, 0.61, 0.04, 0.04, -0.007, LATERAL, { ao: 0.1 }),
  M(0.94, 0.41, 0.05, 0.05, 0.008, LATERAL),
  M(1.06, 0.5, 0.05, 0.05, 0.007, LATERAL),
  // Under the throat, and where the neck runs into the chest.
  M(0.8, 0.42, 0.08, 0.06, 0, THROAT, { ao: 0.3 }),
  M(1.2, 0.68, 0.05, 0.05, 0, THROAT, { ao: 0.25 }),
];

/** Where the eye sits (head space as authored), for the hollow and the grey around it. */
const EYE_AT = (() => {
  const f = frameAt(HEAD_SHAPE, 2.35);
  const p = f.c.clone().addScaledVector(f.v, f.up * 0.45);
  return { y: p.y, z: p.z };
})();

const HEAD_MASSES: Mass[] = [
  // The broad jowl, the throat's crease behind it.
  M(1.13, 0.73, 0.06, 0.05, 0.018, [1, -0.3, -0.3]),
  M(1.2, 0.67, 0.04, 0.04, 0, undefined, { ao: 0.3 }),
  // The facial crest, a bony ridge from below the eye towards the nostril.
  M(1.13, 0.81, 0.03, 0.03, 0.006, [1, 0.3, 0.3]),
  M(1.07, 0.85, 0.03, 0.03, 0.006, [1, 0.3, 0.3]),
  M(1.01, 0.89, 0.03, 0.03, 0.005, [1, 0.3, 0.3]),
  // The flat bone of the face.
  M(1.06, 0.87, 0.1, 0.1, 0.004, FACE),
  // The hollow above the eye.
  M(EYE_AT.y + 0.04, EYE_AT.z - 0.015, 0.025, 0.025, -0.008, LATERAL, { ao: 0.25 }),
  // The flared nostril, the soft groove behind it.
  M(0.95, 0.945, 0.025, 0.025, 0.008, LATERAL),
  M(0.98, 0.915, 0.02, 0.02, -0.004, LATERAL, { ao: 0.15 }),
];

const FORE_MASSES: Mass[] = [
  // The arm's triceps behind the shoulder, the point of the elbow.
  M(0.72, 0.25, 0.07, 0.05, 0.016, BACK_OUT),
  M(0.62, 0.2, 0.03, 0.03, 0.01, BACK),
  // The forearm's muscle, front and outside.
  M(0.52, 0.24, 0.07, 0.04, 0.01, FRONT_OUT),
  // The knee: knobbed in front, the accessory carpal bone behind.
  M(0.3, 0.265, 0.03, 0.025, 0.008, FRONT),
  M(0.31, 0.205, 0.025, 0.02, 0.009, BACK),
  // The cannon: flat bone, the tendons standing out behind with a groove beside them.
  M(0.2, 0.2, 0.08, 0.02, 0.006, BACK),
  M(0.2, 0.215, 0.07, 0.015, -0.004, LATERAL),
  // The ergot behind the fetlock.
  M(0.1, 0.215, 0.02, 0.02, 0.006, BACK),
  // The inside of the leg, in the body's shadow.
  { x: 0.07, rx: 0.03, y: 0.65, z: 0.25, ry: 0.15, rz: 0.08, ao: 0.3 },
];

const HIND_MASSES: Mass[] = [
  // The back of the thigh, and the stifle in front with its crease above.
  M(0.76, -0.4, 0.1, 0.05, 0.014, BACK_OUT),
  M(0.64, -0.22, 0.04, 0.04, 0.008, FRONT),
  M(0.7, -0.22, 0.05, 0.05, 0, undefined, { ao: 0.2 }),
  // The gaskin.
  M(0.52, -0.31, 0.07, 0.05, 0.016, BACK_OUT),
  // The hollow in front of the hamstring tendon, above the hock.
  M(0.42, -0.375, 0.04, 0.02, -0.006, LATERAL, { ao: 0.15 }),
  // The hock: its point behind, the joint's knob at the side.
  M(0.37, -0.44, 0.03, 0.025, 0.012, BACK),
  M(0.35, -0.4, 0.03, 0.03, 0.005, LATERAL),
  // The cannon's tendons and the groove beside them, and the ergot.
  M(0.21, -0.42, 0.08, 0.02, 0.006, BACK),
  M(0.21, -0.405, 0.07, 0.015, -0.004, LATERAL),
  M(0.1, -0.41, 0.02, 0.02, 0.006, BACK),
  // The inside of the leg, in the body's shadow.
  { x: 0.07, rx: 0.035, y: 0.7, z: -0.32, ry: 0.15, rz: 0.1, ao: 0.3 },
];

/**
 * Pushes the skin out and in by the masses along its normal, then relights
 * it. The baked `shade` attribute (1 = as painted) lifts the tops of the
 * muscles and darkens the grooves and creases; {@link tint} multiplies it in.
 */
/** How far the masses stand out; the cloth's clearance over the barrel allows about this much. */
const SCULPT_DEPTH = 1.6;

function sculpt(geometry: T.BufferGeometry, masses: Mass[], limit?: (z: number, d: number) => number): void {
  const position = geometry.getAttribute("position") as T.BufferAttribute;
  const normal = geometry.getAttribute("normal") as T.BufferAttribute;
  const shade = new Float32Array(position.count);
  const faces = masses.map((m) => (m.face ? new T.Vector3(...m.face).normalize() : null));
  for (let i = 0; i < position.count; i++) {
    const px = position.getX(i);
    const py = position.getY(i);
    const pz = position.getZ(i);
    const nx = normal.getX(i);
    const ny = normal.getY(i);
    const nz = normal.getZ(i);
    let d = 0;
    let ao = 0;
    masses.forEach((m, k) => {
      let q = ((py - m.y) / m.ry) ** 2 + ((pz - m.z) / m.rz) ** 2;
      if (m.x !== undefined) q += ((Math.abs(px) - m.x) / (m.rx ?? 0.05)) ** 2;
      if (q > 9) return;
      let w = Math.exp(-q);
      const f = faces[k];
      if (f) w *= T.MathUtils.smoothstep(Math.abs(nx) * f.x + ny * f.y + nz * f.z, 0.15, 0.75);
      d += (m.h ?? 0) * w * SCULPT_DEPTH;
      ao += (m.ao ?? 0) * w;
    });
    if (limit) d = limit(pz, d);
    position.setXYZ(i, px + nx * d, py + ny * d, pz + nz * d);
    shade[i] = T.MathUtils.clamp((1 + 5 * Math.max(0, d) + 9 * Math.min(0, d)) * (1 - Math.min(0.6, ao)), 0.4, 1.2);
  }
  geometry.setAttribute("shade", new T.BufferAttribute(shade, 1));
  relight(geometry);
}

/** Recomputes normals, averaging them where vertices coincide (loft seams), so no seam shows. */
function relight(geometry: T.BufferGeometry): void {
  geometry.computeVertexNormals();
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal") as T.BufferAttribute;
  const groups = new Map<string, number[]>();
  for (let i = 0; i < position.count; i++) {
    const key = `${Math.round(position.getX(i) * 1e4)},${Math.round(position.getY(i) * 1e4)},${Math.round(position.getZ(i) * 1e4)}`;
    const list = groups.get(key);
    if (list) list.push(i);
    else groups.set(key, [i]);
  }
  const n = new T.Vector3();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    n.set(0, 0, 0);
    for (const i of list) {
      n.x += normal.getX(i);
      n.y += normal.getY(i);
      n.z += normal.getZ(i);
    }
    n.normalize();
    for (const i of list) normal.setXYZ(i, n.x, n.y, n.z);
  }
}

// ---------------------------------------------------------------- colouring

interface Coat {
  /** Mid coat on the barrel; `top` darkens the top line, `flank` lightens flanks and belly. */
  body: number;
  top: number;
  flank: number;
  points: number;
  muzzle: number;
  hair: number;
  cloth: string;
  trim: string;
  cross: string;
  edge: string | null;
}

/** Dark bay: deep red-brown shading to near black along the top line, black mane, tail and legs. */
const DARK_BAY = { body: 0x34170b, top: 0x140905, flank: 0x4c2311, points: 0x0a0806, muzzle: 0x2a2521, hair: 0x090706 };

const COATS: Record<SteedSide, Coat> = {
  // White linen and the red cross.
  w: { ...DARK_BAY, cloth: "#efe9dc", trim: "#9b1c1c", cross: "#b01e1e", edge: null },
  // The order's black, the cross edged in white.
  b: { ...DARK_BAY, cloth: "#1d1c20", trim: "#d9cfb8", cross: "#a51b1b", edge: "#e9e2d2" },
};

const HOOF_HORN = new T.Color(0x141210);

// -------------------------------------------------------------- textures

let coatMap: T.CanvasTexture | null = null;
let hairMap: T.CanvasTexture | null = null;
let tailMap: T.CanvasTexture | null = null;
let shadowMap: T.CanvasTexture | null = null;
let hairNormalMap: T.CanvasTexture | null = null;
let sheenMap: T.CanvasTexture | null = null;
const clothMaps = new Map<SteedSide, T.CanvasTexture>();

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!];
}

/** Short combed hair strokes over a pale ground: the coat's grain and sheen. */
/** Short hair lying along the body: a faint streak of lighter and darker hairs. */
function coatTexture(): T.CanvasTexture {
  if (coatMap) return coatMap;
  const size = 256;
  const [c, g] = canvas(size, size);
  g.fillStyle = "#e2e2e2";
  g.fillRect(0, 0, size, size);
  strokes(g, size, 2400, 0.45, 180, 255);
  coatMap = new T.CanvasTexture(c);
  coatMap.wrapS = coatMap.wrapT = T.RepeatWrapping;
  coatMap.repeat.set(4, 6);
  coatMap.colorSpace = T.SRGBColorSpace;
  return coatMap;
}

/** Short hair strokes along x (the lofts' length), wrapped so the tile repeats. */
function strokes(g: CanvasRenderingContext2D, size: number, count: number, alpha: number, lo: number, hi: number): void {
  g.lineCap = "round";
  for (let i = 0; i < count; i++) {
    const x = hash(i * 1.7) * size;
    const y = hash(i * 9.3) * size;
    const length = 5 + hash(i * 2.3) * 9;
    const tilt = (hash(i * 4.9) - 0.5) * 0.5;
    const v = Math.floor(lo + hash(i * 6.1) * (hi - lo));
    g.strokeStyle = `rgba(${v},${v},${v},${alpha})`;
    g.lineWidth = 1 + hash(i * 8.8) * 0.8;
    for (const ox of [-size, 0, size]) {
      if (x + ox + length < 0 || x + ox > size) continue;
      for (const oy of [-size, 0, size]) {
        if (y + oy + 8 < 0 || y + oy - 8 > size) continue;
        g.beginPath();
        g.moveTo(x + ox, y + oy);
        g.lineTo(x + ox + length, y + oy + length * tilt);
        g.stroke();
      }
    }
  }
}

/**
 * The hair coat's normal map: a height field of short strokes lying along the
 * body, turned into normals, so the light catches the hair flow.
 */
function hairNormalTexture(): T.CanvasTexture {
  if (hairNormalMap) return hairNormalMap;
  const size = 256;
  const [c, g] = canvas(size, size);
  g.fillStyle = "#808080";
  g.fillRect(0, 0, size, size);
  strokes(g, size, 5200, 0.7, 60, 200);
  const height = g.getImageData(0, 0, size, size).data;
  const out = g.createImageData(size, size);
  const h = (x: number, y: number) => height[(((y + size) % size) * size + ((x + size) % size)) * 4] / 255;
  const n = new T.Vector3();
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      n.set((h(x - 1, y) - h(x + 1, y)) * 2.2, (h(x, y - 1) - h(x, y + 1)) * 2.2, 1).normalize();
      const at = (y * size + x) * 4;
      out.data[at] = (n.x * 0.5 + 0.5) * 255;
      out.data[at + 1] = (n.y * 0.5 + 0.5) * 255;
      out.data[at + 2] = (n.z * 0.5 + 0.5) * 255;
      out.data[at + 3] = 255;
    }
  }
  g.putImageData(out, 0, 0);
  hairNormalMap = new T.CanvasTexture(c);
  hairNormalMap.wrapS = hairNormalMap.wrapT = T.RepeatWrapping;
  hairNormalMap.repeat.set(5, 7);
  hairNormalMap.colorSpace = T.NoColorSpace;
  return hairNormalMap;
}

/** Roughness: a groomed coat's dappled sheen, the shine broken up in patches. */
function sheenTexture(): T.CanvasTexture {
  if (sheenMap) return sheenMap;
  const size = 128;
  const [c, g] = canvas(size, size);
  g.fillStyle = "rgb(160,160,160)";
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 36; i++) {
    const x = hash(i * 11.1) * size;
    const y = hash(i * 13.7) * size;
    const r = 7 + hash(i * 2.9) * 10;
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const grad = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        grad.addColorStop(0, "rgba(70,70,70,0.85)");
        grad.addColorStop(1, "rgba(70,70,70,0)");
        g.fillStyle = grad;
        g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
    }
  }
  sheenMap = new T.CanvasTexture(c);
  sheenMap.wrapS = sheenMap.wrapT = T.RepeatWrapping;
  sheenMap.repeat.set(2, 3);
  sheenMap.colorSpace = T.NoColorSpace;
  return sheenMap;
}

/** Strands, rooted along the top edge, tips ragged and alpha-cut. */
function hairTexture(): T.CanvasTexture {
  if (hairMap) return hairMap;
  const [c, g] = canvas(256, 256);
  g.clearRect(0, 0, 256, 256);
  for (let i = 0; i < 520; i++) {
    const x = hash(i * 4.7) * 256;
    const length = 150 + hash(i * 9.1) * 106;
    const shade = 150 + Math.floor(hash(i * 2.2) * 105);
    const grad = g.createLinearGradient(0, 0, 0, length);
    grad.addColorStop(0, `rgba(${shade},${shade},${shade},1)`);
    grad.addColorStop(0.82, `rgba(${shade},${shade},${shade},1)`);
    grad.addColorStop(1, `rgba(${shade},${shade},${shade},0)`);
    g.strokeStyle = grad;
    g.lineWidth = 1.5 + hash(i * 3.3) * 2;
    g.beginPath();
    g.moveTo(x, 0);
    g.quadraticCurveTo(x + (hash(i) - 0.5) * 14, length * 0.5, x + (hash(i * 6.1) - 0.5) * 18, length);
    g.stroke();
  }
  hairMap = new T.CanvasTexture(c);
  hairMap.wrapS = T.RepeatWrapping;
  hairMap.colorSpace = T.SRGBColorSpace;
  return hairMap;
}

/** The same strands laid along the tail's length (u), opaque. */
function tailTexture(): T.CanvasTexture {
  if (tailMap) return tailMap;
  const [c, g] = canvas(128, 128);
  g.fillStyle = "#9a9a9a";
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 260; i++) {
    const y = hash(i * 5.9) * 128;
    const shade = 120 + Math.floor(hash(i * 1.7) * 135);
    g.strokeStyle = `rgba(${shade},${shade},${shade},0.8)`;
    g.lineWidth = 1 + hash(i * 2.4) * 1.5;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(128, y + (hash(i * 8.8) - 0.5) * 10);
    g.stroke();
  }
  tailMap = new T.CanvasTexture(c);
  tailMap.wrapS = tailMap.wrapT = T.RepeatWrapping;
  tailMap.repeat.set(1, 3);
  tailMap.colorSpace = T.SRGBColorSpace;
  return tailMap;
}

function blobTexture(): T.CanvasTexture {
  if (shadowMap) return shadowMap;
  const [c, g] = canvas(64, 64);
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(0,0,0,0.85)");
  grad.addColorStop(0.55, "rgba(0,0,0,0.45)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  shadowMap = new T.CanvasTexture(c);
  return shadowMap;
}

/** Where the caparison's flank crosses fall, in its uv space (set by the cloth geometry). */
const clothLayout = { crossV: 0.2, crossU: 0.48, crossW: 0.3, crossH: 0.2 };

/** Cross pattee: four arms flaring from a narrow centre. */
function crossPattee(g: CanvasRenderingContext2D, cx: number, cy: number, sx: number, sy: number) {
  g.beginPath();
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const pts: Array<[number, number]> = [
      [0.09, -0.09],
      [0.5, -0.3],
      [0.5, 0.3],
      [0.09, 0.09],
    ];
    pts.forEach(([px, py], i) => {
      const x = cx + (px * ca - py * sa) * sx;
      const y = cy + (px * sa + py * ca) * sy;
      if (i === 0 && k === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
  }
  g.closePath();
}

function clothTexture(side: SteedSide): T.CanvasTexture {
  const cached = clothMaps.get(side);
  if (cached) return cached;
  const coat = COATS[side];
  const W = 1024;
  const H = 512;
  const [c, g] = canvas(W, H);
  g.fillStyle = coat.cloth;
  g.fillRect(0, 0, W, H);
  // Linen weave: fine crossing threads, a little uneven.
  for (let i = 0; i < 1400; i++) {
    const y = hash(i * 2.7) * H;
    const light = hash(i * 1.9) > 0.5;
    g.strokeStyle = light ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.05)";
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y + (hash(i) - 0.5) * 6);
    g.stroke();
  }
  for (let i = 0; i < 900; i++) {
    const x = hash(i * 3.9) * W;
    g.strokeStyle = hash(i * 4.1) > 0.5 ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.04)";
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x + (hash(i * 5.5) - 0.5) * 6, H);
    g.stroke();
  }
  // Hem band along both hems (v = 0 and 1) and the front and rear edges.
  const band = 14;
  g.fillStyle = coat.trim;
  g.fillRect(0, 0, W, band);
  g.fillRect(0, H - band, W, band);
  g.fillRect(0, 0, band * 0.6, H);
  g.fillRect(W - band * 0.6, 0, band * 0.6, H);
  // The crosses on both flanks (canvas y runs opposite to v).
  const { crossU, crossV, crossW, crossH } = clothLayout;
  for (const v of [crossV, 1 - crossV]) {
    const cx = crossU * W;
    const cy = (1 - v) * H;
    if (coat.edge) {
      g.fillStyle = coat.edge;
      crossPattee(g, cx, cy, crossW * W * 1.16, crossH * H * 1.16);
      g.fill();
    }
    g.fillStyle = coat.cross;
    crossPattee(g, cx, cy, crossW * W, crossH * H);
    g.fill();
  }
  const texture = new T.CanvasTexture(c);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  clothMaps.set(side, texture);
  return texture;
}

// ---------------------------------------------------------------- geometry

interface Parts {
  body: T.BufferGeometry;
  neck: T.BufferGeometry;
  mane: T.BufferGeometry;
  head: T.BufferGeometry;
  forelock: T.BufferGeometry;
  ear: T.BufferGeometry;
  eye: T.BufferGeometry;
  nostril: T.BufferGeometry;
  tailDock: T.BufferGeometry;
  tailHair: T.BufferGeometry;
  fore: T.BufferGeometry[][];
  hind: T.BufferGeometry[][];
  hoof: T.BufferGeometry;
  cloth: T.BufferGeometry;
  seat: T.BufferGeometry;
  cantle: T.BufferGeometry;
  pommel: T.BufferGeometry;
  bridle: T.BufferGeometry;
  bit: T.BufferGeometry;
  rod: T.BufferGeometry;
  strap: T.BufferGeometry;
  stirrup: T.BufferGeometry;
  blob: T.BufferGeometry;
}

let parts: Parts | null = null;

/**
 * Coat colours are painted per vertex as weights (r = coat, g = black points,
 * b = muzzle) and turned into each horse's shades by {@link tint}. Geometry
 * painted in literal colours (eyes, nostrils, horn) is flagged and left alone.
 */
const PAINT = { body: new T.Color(1, 0, 0), points: new T.Color(0, 1, 0), muzzle: new T.Color(0, 0, 1) };

function buildParts(): Parts {
  if (parts) return parts;
  const bodyTint: Tint = () => PAINT.body;
  // Dense enough rings for the muscles to read; each is sculpted once and cached.
  const body = loft(BODY, 64, 36, BODY_SQ, bodyTint);
  // Under the caparison the muscles stay within the cloth's clearance (and its fullness over the quarters).
  sculpt(body, BODY_MASSES, (z, d) =>
    z > -0.53 && z < 0.28 ? Math.min(d, 0.5 * CLOTH_OFF + 0.035 * Math.exp(-(((z + 0.33) / 0.13) ** 2))) : d);
  const neck = loft(NECK, 32, 24, 2.2, bodyTint);
  sculpt(neck, NECK_MASSES);
  const head = loft(HEAD_SHAPE, 36, 26, 2.2, (p) => {
    // The muzzle darkens over its last third, and greys a little round the eye.
    const t = T.MathUtils.smoothstep(p.z, 0.86, 0.93);
    const eye = 0.6 * Math.exp(-(((p.y - EYE_AT.y) / 0.04) ** 2 + ((p.z - EYE_AT.z) / 0.04) ** 2))
      * T.MathUtils.smoothstep(Math.abs(p.x), 0.035, 0.07);
    return new T.Color().lerpColors(PAINT.body, PAINT.muzzle, Math.min(1, t + eye));
  });
  sculpt(head, HEAD_MASSES);

  // Mane: a double row of strands off the crest, falling to the off side.
  const maneRows: T.BufferGeometry[] = [];
  for (const layer of [0, 1]) {
    const rows: Array<[T.Vector3, T.Vector3]> = [];
    const last = NECK.length - 1;
    for (let i = 0; i <= 26; i++) {
      const u = 0.7 + (i / 26) * (last - 0.9);
      const f = frameAt(NECK, u);
      const root = f.c.clone().addScaledVector(f.v, f.up * (0.96 - layer * 0.05)).addScaledVector(X_AXIS, 0.008 + layer * 0.012);
      const length = (0.09 + 0.06 * hash(i * 3.7 + layer)) * (1 - 0.25 * (i / 26)) + layer * 0.02;
      const fall = new T.Vector3().addScaledVector(X_AXIS, 0.62).addScaledVector(f.v, -0.78).normalize();
      rows.push([root, root.clone().addScaledVector(fall, length)]);
    }
    maneRows.push(strip(rows));
  }
  const mane = mergeAll(maneRows);

  // Forelock over the forehead, between the ears.
  const lock: Array<[T.Vector3, T.Vector3]> = [];
  for (let i = 0; i <= 6; i++) {
    const f = frameAt(HEAD_SHAPE, 1.15);
    const root = f.c.clone().addScaledVector(f.v, f.up * 0.98).addScaledVector(X_AXIS, (i / 6 - 0.5) * 0.06);
    const down = frameAt(HEAD_SHAPE, 2.6);
    const tip = down.c.clone().addScaledVector(down.v, down.up * 1.15).addScaledVector(X_AXIS, (i / 6 - 0.5) * 0.08);
    lock.push([root, tip]);
  }
  const forelock = strip(lock);

  // Ear: a pointed, cupped lathe, flattened front to back.
  const ear = new T.LatheGeometry(
    [new T.Vector2(0.001, 0), new T.Vector2(0.028, 0.012), new T.Vector2(0.031, 0.045), new T.Vector2(0.019, 0.07), new T.Vector2(0.001, 0.095)],
    8,
  );
  ear.scale(1, 1, 0.55);
  paint(ear, PAINT.body);

  const eye = new T.SphereGeometry(0.02, 10, 8);
  paint(eye, new T.Color(0.02, 0.02, 0.02), true);
  const nostril = new T.SphereGeometry(0.017, 8, 6);
  nostril.scale(0.7, 1.2, 0.7);
  paint(nostril, new T.Color(0.03, 0.02, 0.02), true);

  const tailDock = loft(TAIL_DOCK, 12, 12, 2, () => PAINT.body);
  const tailHair = loft(TAIL_HAIR, 14, 12, 2, () => PAINT.body);

  const leg = (spec: LegSpec, masses: Mass[]) =>
    spec.segments.map((sections, k) => {
      const [py, pz] = spec.pivots[k];
      // A destrier's legs: heavy bone below the elbow and stifle.
      const heavy = k ? sections.map((s) => ({ ...s, w: s.w * 1.18, up: s.up * 1.15, dn: s.dn * 1.15 })) : sections;
      const geometry = loft(withX(heavy, spec.x), 22, 16, 2.1, (p) => {
        // Black points from just above the knee or hock down.
        const t = 1 - T.MathUtils.smoothstep(p.y, spec.points - 0.05, spec.points + 0.04);
        return new T.Color().lerpColors(PAINT.body, PAINT.points, t);
      });
      sculpt(geometry, masses);
      geometry.translate(-spec.x, -py, -pz);
      return [geometry, mirrorX(geometry)];
    });
  const fore = leg(FORE, FORE_MASSES);
  const hind = leg(HIND, HIND_MASSES);

  // Hoof: a horn cone, the toe sloping forward.
  const hoof = new T.LatheGeometry(
    [new T.Vector2(0.001, 0), new T.Vector2(0.047, 0), new T.Vector2(0.048, 0.012), new T.Vector2(0.039, 0.05), new T.Vector2(0.032, 0.064), new T.Vector2(0.001, 0.066)],
    12,
  );
  {
    const p = hoof.getAttribute("position") as T.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const z = p.getZ(i);
      // Toe forward at the ground, heel shorter.
      p.setZ(i, z * (z > 0 ? 1.12 : 0.92) + (0.066 - y) * 0.3);
    }
    hoof.computeVertexNormals();
  }
  hoof.scale(1.12, 1, 1.12);
  paint(hoof, HOOF_HORN, true);

  const cloth = caparison();

  // Saddle: a cushioned seat on the cloth with a high war cantle and pommel.
  const seatSections: Section[] = [-0.2, -0.17, -0.1, -0.02, 0.06, 0.12, 0.145].map((z, i, all) => {
    const end = i === 0 || i === all.length - 1;
    return {
      z,
      y: bodyTop(z) + CLOTH_OFF + 0.03,
      w: end ? 0.02 : 0.125 - Math.abs(z + 0.03) * 0.12,
      up: end ? 0.012 : 0.045,
      dn: end ? 0.012 : 0.03,
    };
  });
  const seat = loft(seatSections, 16, 18, 3, () => PAINT.body);
  const cantle = new T.TorusGeometry(0.105, 0.024, 6, 16, Math.PI);
  cantle.scale(1, 0.95, 1.4);
  cantle.rotateX(-0.3);
  cantle.translate(0, bodyTop(-0.18) + CLOTH_OFF + 0.045, -0.18);
  const pommel = new T.TorusGeometry(0.075, 0.022, 6, 12, Math.PI);
  pommel.scale(1, 0.9, 1.3);
  pommel.rotateX(0.25);
  pommel.translate(0, bodyTop(0.13) + CLOTH_OFF + 0.04, 0.13);

  // Bridle, in head space: crownpiece behind the ears, noseband, throatlatch
  // and the cheekpieces joining them.
  const ring = (u: number, grow: number, from = 0, to = Math.PI * 2) => {
    const f = frameAt(HEAD_SHAPE, u);
    const points: T.Vector3[] = [];
    for (let k = 0; k <= 20; k++) points.push(ringPoint(f, from + ((to - from) * k) / 20, 2.2, grow));
    return points;
  };
  const tube = (points: T.Vector3[], closed: boolean, radius: number) =>
    new T.TubeGeometry(new T.CatmullRomCurve3(points, closed), closed ? 28 : 10, radius, 5, closed);
  const straps: T.BufferGeometry[] = [
    tube(ring(1.35, 0.012).slice(0, 20), true, 0.009),
    tube(ring(5.3, 0.01).slice(0, 20), true, 0.009),
    tube(ring(2.2, 0.01, -Math.PI * 1.1, Math.PI * 0.1), false, 0.007),
  ];
  for (const side of [-1, 1]) {
    const a = ringPoint(frameAt(HEAD_SHAPE, 1.35), side > 0 ? 0 : Math.PI, 2.2, 0.012);
    const b = ringPoint(frameAt(HEAD_SHAPE, 5.3), side > 0 ? 0.25 : Math.PI - 0.25, 2.2, 0.01);
    straps.push(tube([a, a.clone().lerp(b, 0.5).addScaledVector(X_AXIS, side * 0.006), b], false, 0.008));
  }
  const bridle = mergeAll(straps.map((g) => stripTo(g)));
  const bit = new T.TorusGeometry(0.022, 0.005, 5, 14);
  bit.rotateY(Math.PI / 2);

  // Unit pieces posed every frame: reins (rod) and stirrup leathers (strap).
  const rod = new T.CylinderGeometry(1, 1, 1, 5, 1, true);
  rod.translate(0, 0.5, 0);
  const strap = new T.BoxGeometry(1, 1, 1);
  strap.translate(0, 0.5, 0);
  // Stirrup: an iron arch over a flat tread (at y 0), the foot passing along z.
  const iron = new T.TorusGeometry(0.045, 0.008, 5, 14, Math.PI);
  iron.scale(1, 1.3, 1);
  const tread = new T.BoxGeometry(0.1, 0.012, 0.05);
  const stirrup = mergeAll([stripTo(iron), stripTo(tread)]);

  const blob = new T.PlaneGeometry(1, 1);
  blob.rotateX(-Math.PI / 2);

  parts = {
    body, neck, mane, head, forelock, ear, eye, nostril, tailDock, tailHair, fore, hind, hoof,
    cloth, seat, cantle, pommel, bridle, bit, rod, strap, stirrup, blob,
  };
  return parts;
}

function paint(geometry: T.BufferGeometry, colour: T.Color, literal = false): void {
  geometry.userData.literal = literal;
  const count = geometry.getAttribute("position").count;
  const values = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) values.set([colour.r, colour.g, colour.b], i * 3);
  geometry.setAttribute("color", new T.BufferAttribute(values, 3));
}

/** Keeps only position, normal and uv, so differing sources can be merged. */
function stripTo(geometry: T.BufferGeometry): T.BufferGeometry {
  const out = geometry.index ? geometry.toNonIndexed() : geometry;
  for (const name of Object.keys(out.attributes)) {
    if (name !== "position" && name !== "normal" && name !== "uv") out.deleteAttribute(name);
  }
  if (out !== geometry) geometry.dispose();
  return out;
}

function mergeAll(list: T.BufferGeometry[]): T.BufferGeometry {
  const flat = list.map((g) => (g.index ? stripTo(g) : g));
  let count = 0;
  for (const g of flat) count += g.getAttribute("position").count;
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  let at = 0;
  for (const g of flat) {
    const p = g.getAttribute("position");
    const n = g.getAttribute("normal");
    const t = g.getAttribute("uv");
    for (let i = 0; i < p.count; i++) {
      position.set([p.getX(i), p.getY(i), p.getZ(i)], (at + i) * 3);
      if (n) normal.set([n.getX(i), n.getY(i), n.getZ(i)], (at + i) * 3);
      if (t) uv.set([t.getX(i), t.getY(i)], (at + i) * 2);
    }
    at += p.count;
    g.dispose();
  }
  const merged = new T.BufferGeometry();
  merged.setAttribute("position", new T.BufferAttribute(position, 3));
  merged.setAttribute("normal", new T.BufferAttribute(normal, 3));
  merged.setAttribute("uv", new T.BufferAttribute(uv, 2));
  return merged;
}

/**
 * The caparison: one sheet laid over the back from the neck to the croup,
 * dropping straight down both flanks to a hem at knee height, flared a
 * little at the bottom. uv runs u = front to back, v = across from the near
 * hem over the spine to the off hem, both in true lengths so the crosses are
 * not stretched. `hang` (0 on the back, 1 at the hem) lets the shader swing
 * the skirt.
 */
function caparison(): T.BufferGeometry {
  const front = 0.25;
  const back = -0.5;
  const along = 40;
  const over = 18;
  const drop = 10;
  const positions: number[] = [];
  const uvs: number[] = [];
  const hangs: number[] = [];
  const indices: number[] = [];
  const e = 2 / BODY_SQ;
  const length = front - back;
  let totalArc = 0;
  let sideArc = 0;
  for (let i = 0; i <= along; i++) {
    const s = i / along;
    const z = front + (back - front) * s;
    const r = bodyAt(z);
    // Hem: knee height along the flank, rising towards the open ends.
    const edge = Math.max(0, Math.abs(s - 0.5) * 2 - 0.55) / 0.45;
    // A soft, uneven hem rather than a ruled edge.
    const hem = 0.34 + 0.16 * edge * edge + 0.014 * Math.sin(z * 31 + 0.6);
    // Full over the quarters, where the thigh muscle stands out of the barrel.
    const quarters = 0.04 * Math.exp(-(((z + 0.33) / 0.13) ** 2));
    const w = r.w + CLOTH_OFF + quarters;
    const up = r.up + CLOTH_OFF;
    // The linen falls in loose vertical folds that open out towards the
    // hem, and the skirt flares away from the legs as it drops.
    const fold = (t: number) => 0.017 * Math.sin(z * 44 + 1.3) * (1 - t) ** 1.3 + 0.075 * (1 - t) ** 1.6;
    const ring: Array<[T.Vector3, number]> = [];
    // Near side: hem up to the widest point.
    for (let k = 0; k <= drop; k++) {
      const t = k / drop;
      const y = hem + (r.y - hem) * t;
      ring.push([new T.Vector3(-(w + fold(t)), y, z), 1 - t]);
    }
    // Over the back.
    for (let k = 1; k < over; k++) {
      const a = Math.PI - (k / over) * Math.PI;
      ring.push([new T.Vector3(w * se(Math.cos(a), e), r.y + up * se(Math.sin(a), e), z), 0]);
    }
    // Off side: back down to the hem.
    for (let k = 0; k <= drop; k++) {
      const t = k / drop;
      const y = r.y + (hem - r.y) * t;
      ring.push([new T.Vector3(w + fold(1 - t), y, z), t]);
    }
    let arc = 0;
    const arcs = ring.map(([p], k) => {
      if (k > 0) arc += p.distanceTo(ring[k - 1][0]);
      return arc;
    });
    if (i === Math.round(along / 2)) {
      totalArc = arc;
      sideArc = arcs[drop];
    }
    ring.forEach(([p, hang], k) => {
      positions.push(p.x, p.y, p.z);
      // v in true length about the spine, so both flanks match.
      uvs.push(s, 0.5 + (arcs[k] - arc / 2) / 1.6);
      hangs.push(hang);
    });
  }
  const row = drop * 2 + over + 1;
  for (let i = 0; i < along; i++) {
    for (let k = 0; k < row - 1; k++) {
      const a = i * row + k;
      const b = (i + 1) * row + k;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  // Crosses centred on each flank, sized in true lengths (v spans 1.6, u the length).
  const mid = 0.5 + (sideArc * 0.55 - totalArc / 2) / 1.6;
  clothLayout.crossV = mid;
  clothLayout.crossU = 0.47;
  clothLayout.crossH = 0.27 / 1.6;
  clothLayout.crossW = 0.27 / length;
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("hang", new T.Float32BufferAttribute(hangs, 1));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// ---------------------------------------------------------------- materials

interface RevealUniforms {
  [name: string]: T.IUniform;
  uReveal: T.IUniform<number>;
  uFloor: T.IUniform<number>;
  uSpan: T.IUniform<number>;
  uGlow: T.IUniform<T.Color>;
  uFlow: T.IUniform<number>;
  uTime: T.IUniform<number>;
  uPitch: T.IUniform<number>;
}

const REVEAL_NOISE = /* glsl */ `
float steedHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float steedNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = mix(steedHash(i), steedHash(i + vec3(1, 0, 0)), f.x);
  float b = mix(steedHash(i + vec3(0, 1, 0)), steedHash(i + vec3(1, 1, 0)), f.x);
  float c = mix(steedHash(i + vec3(0, 0, 1)), steedHash(i + vec3(1, 0, 1)), f.x);
  float d = mix(steedHash(i + vec3(0, 1, 1)), steedHash(i + vec3(1, 1, 1)), f.x);
  return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
}`;

/**
 * The horse comes and goes through a burn front that climbs from the hooves
 * (reveal 0 → 1) and falls back (1 → 0), its rim lit gold. The cloth variant
 * also swings its skirt: back with the speed (uFlow), plumb against the
 * body's pitch (uPitch), and a ripple that never quite stops.
 */
function installReveal(material: T.MeshStandardMaterial, uniforms: RevealUniforms, cloth: boolean): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
varying float vSteedH;
varying vec3 vSteedP;
uniform float uFloor;
uniform float uSpan;
${cloth ? "attribute float hang;\nuniform float uFlow;\nuniform float uTime;\nuniform float uPitch;" : ""}`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
${
  cloth
    ? `float steedHang = hang * hang;
transformed.z += uPitch * hang * 0.34;
transformed.z -= uFlow * steedHang * 0.17;
transformed.y += abs(uFlow) * steedHang * 0.05;
transformed.x += sign(transformed.x) * (0.04 * abs(uFlow) + 0.012 * sin(uTime * 8.0 + transformed.z * 12.0)) * steedHang;
transformed.z += 0.018 * sin(uTime * 10.0 + transformed.y * 9.0 + transformed.x * 3.0) * steedHang * (0.35 + abs(uFlow));`
    : ""
}
vSteedP = position * 9.0;`,
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
vSteedH = ((modelMatrix * vec4(transformed, 1.0)).y - uFloor) / uSpan;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying float vSteedH;
varying vec3 vSteedP;
uniform float uReveal;
uniform vec3 uGlow;
${REVEAL_NOISE}`,
      )
      .replace(
        "#include <clipping_planes_fragment>",
        `#include <clipping_planes_fragment>
float steedField = clamp(vSteedH, 0.0, 1.0) * 0.72 + steedNoise(vSteedP) * 0.28;
float steedCut = uReveal * 1.1 - steedField;
if (steedCut < 0.0) discard;
float steedRim = (1.0 - smoothstep(0.0, 0.08, steedCut)) * step(uReveal, 0.999);`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
totalEmissiveRadiance += uGlow * steedRim * 3.0;`,
      );
  };
  material.customProgramCacheKey = () => (cloth ? "templar-steed-cloth" : "templar-steed");
}

// --------------------------------------------------------------- the poses

const JOINTS = [
  "neck", "head", "tail1", "tail2",
  "flS", "flE", "flK", "flF", "frS", "frE", "frK", "frF",
  "hlH", "hlS", "hlK", "hlF", "hrH", "hrS", "hrK", "hrF",
] as const;
type Joint = (typeof JOINTS)[number];

/** Joint angles (rotation about the lateral axis; + swings the lower end back), plus body pitch (+ nose up). */
export type SteedPose = Partial<Record<Joint | "pitch", number>>;

const fore = (side: "l" | "r", s: number, e: number, k: number, f: number): SteedPose => ({
  [`f${side}S`]: s, [`f${side}E`]: e, [`f${side}K`]: k, [`f${side}F`]: f,
});
const hind = (side: "l" | "r", h: number, s: number, k: number, f: number): SteedPose => ({
  [`h${side}H`]: h, [`h${side}S`]: s, [`h${side}K`]: k, [`h${side}F`]: f,
});
const pair = (build: (side: "l" | "r") => SteedPose): SteedPose => ({ ...build("l"), ...build("r") });

/**
 * Key poses of the jump, in the order a horse jumps: the last stride props
 * the forelegs and steps the hinds deep under; the forehand lifts and folds
 * first; the hind legs compress, release and leave the ground last, trailing
 * out behind while the body stretches and the neck reaches forward; over the
 * top the forelegs stay tucked; then nose down, forelegs reaching, the
 * trailing fore lands before the lead and the hinds come through after.
 * The canter stride is generated by {@link canter}.
 */
export const STEED_POSES: Record<"stand" | "gather" | "lift" | "push" | "flight" | "reach" | "land", SteedPose> = {
  stand: {},
  // Last stride: forelegs propped out braking, neck reaching down, hinds deep under.
  gather: {
    pitch: -0.04, neck: 0.22, head: 0.06, tail1: 0.25,
    ...fore("l", -0.38, 0, 0.05, -0.25), ...fore("r", -0.22, 0, 0.1, -0.2),
    ...pair((s) => hind(s, -0.6, 0.4, -0.8, -0.1)),
  },
  // The forehand rises and folds; the hinds, still planted, coil under it.
  lift: {
    pitch: 0.38, neck: -0.08, head: 0.05, tail1: 0.35,
    ...pair((s) => fore(s, -1.1, 0, 2.2, 1.0)),
    ...pair((s) => hind(s, -0.3, 0.45, -0.75, -0.25)),
  },
  // Release: the hind legs spring straight out behind, the last to leave the ground.
  push: {
    pitch: 0.26, neck: 0.25, head: 0.1, tail1: 0.55, tail2: 0.25,
    ...pair((s) => fore(s, -1.1, 0, 2.3, 1.05)),
    ...pair((s) => hind(s, 0.62, 0.05, 0.7, -0.35)),
  },
  // Over the top: body level and stretched, neck reaching forward and down,
  // forelegs tucked tight under the chest, hind legs still trailing.
  flight: {
    pitch: 0.0, neck: 0.42, head: 0.14, tail1: 0.9, tail2: 0.4,
    ...pair((s) => fore(s, -1.0, 0, 2.45, 1.1)),
    ...pair((s) => hind(s, 0.45, 0.25, 0.3, 0.1)),
  },
  // Coming down: nose low, forelegs reaching for the ground, hinds tucked under.
  reach: {
    pitch: -0.26, neck: 0.05, head: -0.08, tail1: 0.7, tail2: 0.3,
    ...fore("l", -0.42, 0, 0.05, -0.2), ...fore("r", -0.25, 0, 0.35, 0.1),
    ...pair((s) => hind(s, -0.25, 0.55, -1.25, 0.9)),
  },
  // Forefeet down and taking the weight, hinds swinging in to land.
  land: {
    pitch: -0.12, neck: -0.05, head: 0, tail1: 0.35, tail2: 0.1,
    ...pair((s) => fore(s, 0.12, 0, 0, -0.3)),
    ...pair((s) => hind(s, -0.5, 0.3, -0.7, 0.35)),
  },
};

const POSE_KEYS = ["pitch", ...JOINTS] as const;

/** a → b by t, into `out` (which may be a or b; a fresh pose if omitted). */
export function mixPose(a: SteedPose, b: SteedPose, t: number, out: SteedPose = {}): SteedPose {
  for (const key of POSE_KEYS) {
    const va = a[key] ?? 0;
    const vb = b[key] ?? 0;
    out[key] = va + (vb - va) * t;
  }
  return out;
}

/**
 * One canter stride, phase 0..1: the outside hind, then the diagonal pair,
 * then the leading fore, then a moment of suspension. Each leg sweeps back
 * under load and folds as it swings forward again.
 */
const CANTER_LEGS = ([["hr", 0, false], ["hl", 0.18, false], ["fr", 0.22, true], ["fl", 0.4, true]] as const).map(
  ([name, offset, front]) => ({
    offset,
    front,
    keys: (front ? ["S", "E", "K", "F"] : ["H", "S", "K", "F"]).map((k) => `${name}${k}` as Joint),
  }),
);

export function canter(phase: number, out: SteedPose = {}): SteedPose {
  for (const key of POSE_KEYS) out[key] = 0;
  out.pitch = 0.05 * Math.sin(2 * Math.PI * (phase + 0.15));
  out.neck = 0.08 * Math.sin(2 * Math.PI * phase);
  for (const { offset, front, keys } of CANTER_LEGS) {
    const p = (((phase - offset) % 1) + 1) % 1;
    const stance = p < 0.42;
    const sweep = stance ? -0.45 + (p / 0.42) * 0.9 : 0.45 - ((p - 0.42) / 0.58) * 0.9;
    const fold = stance ? 0 : Math.sin(Math.PI * ((p - 0.42) / 0.58));
    if (front) {
      out[keys[0]] = sweep * 0.9;
      out[keys[1]] = 0;
      out[keys[2]] = fold * 1.5;
      out[keys[3]] = fold * 0.7 - (stance ? 0.2 * Math.sin(Math.PI * p / 0.42) : 0);
    } else {
      out[keys[0]] = sweep * 0.7;
      out[keys[1]] = fold * 0.3;
      out[keys[2]] = -fold * 0.8;
      out[keys[3]] = fold * 0.7;
    }
  }
  out.tail1 = 0.3;
  return out;
}

// ------------------------------------------------------------------ a horse

/** Plain-object view of the rider this module needs (a PieceView fits). */
export interface SteedRider {
  readonly container: T.Object3D;
  readonly visual: T.Object3D;
  readonly displayedHeight: number;
  readonly color: SteedSide;
  /** The figure's own origin under the board anchor (lifted while selected). */
  readonly runtime?: T.Object3D;
  setAirborne(airborne: boolean): void;
  turnTowards(point: T.Vector3, tweens: TweenManager, duration?: number): Promise<void>;
}

export class Steed {
  /** On the ground under the seat; carries the heading and the scale. */
  readonly root = new T.Group();
  /** World-space parts re-posed every frame: reins, stirrups and the ground shadow. */
  readonly loose = new T.Group();
  readonly body = new T.Group();
  private readonly joints = new Map<Joint, T.Object3D>();
  private readonly soles: T.Object3D[] = [];
  private readonly bits: T.Object3D[] = [];
  private readonly reins: T.Mesh[] = [];
  private readonly leathers: T.Mesh[] = [];
  private readonly irons: T.Mesh[] = [];
  private readonly blob: T.Mesh;
  private readonly solid: T.Mesh[] = [];
  readonly materials: T.Material[] = [];
  readonly uniforms: RevealUniforms = {
    uReveal: { value: 0 },
    uFloor: { value: 0 },
    uSpan: { value: 1.5 },
    uGlow: { value: new T.Color(1.0, 0.78, 0.38) },
    uFlow: { value: 0 },
    uTime: { value: 0 },
    uPitch: { value: 0 },
  };
  /** The pitch currently posed, + nose up. */
  pitch = 0;
  /** Clock and speed (0 standing, about 1 in flight) the tail and cloth swing on. */
  readonly sway = { time: 0, flow: 0 };

  constructor(readonly side: SteedSide) {
    const p = buildParts();
    const coat = COATS[side];
    const made = (m: T.MeshStandardMaterial, cloth = false) => {
      installReveal(m, this.uniforms, cloth);
      this.materials.push(m);
      return m;
    };
    // The coat is painted white / black / muzzle in vertex colours; the
    // per-horse shades go in by recolouring a copy of that attribute.
    const coatMat = made(new T.MeshStandardMaterial({
      // A groomed coat: hair flow in the normals, a dappled sheen in the roughness.
      vertexColors: true, map: coatTexture(), normalMap: hairNormalTexture(), normalScale: new T.Vector2(0.75, 0.75),
      roughnessMap: sheenTexture(), roughness: 0.92, metalness: 0, envMapIntensity: 1.3,
    }));
    const maneMat = made(new T.MeshStandardMaterial({
      color: coat.hair, map: hairTexture(), alphaTest: 0.45, side: T.DoubleSide, roughness: 0.62,
    }));
    const tailMat = made(new T.MeshStandardMaterial({ color: coat.hair, map: tailTexture(), roughness: 0.6 }));
    const clothMat = made(new T.MeshStandardMaterial({ map: clothTexture(side), side: T.DoubleSide, roughness: 0.86 }), true);
    const leatherMat = made(new T.MeshStandardMaterial({ color: 0x3d2414, roughness: 0.55 }));
    const metalMat = made(new T.MeshStandardMaterial({ color: 0xc2b9a4, metalness: 1, roughness: 0.32 }));

    const tinted = (geometry: T.BufferGeometry) => tint(geometry, coat, side);
    const mesh = (geometry: T.BufferGeometry, material: T.Material, parent: T.Object3D, at?: T.Vector3) => {
      const m = new T.Mesh(geometry, material);
      if (at) m.position.copy(at).negate();
      m.castShadow = false;
      m.receiveShadow = true;
      parent.add(m);
      if (material !== maneMat) this.solid.push(m);
      return m;
    };

    this.root.name = `templarSteed_${side}`;
    this.root.add(this.body);
    this.body.position.copy(BODY_PIVOT);
    const bodyGeo = tinted(p.body);
    mesh(bodyGeo, coatMat, this.body, BODY_PIVOT);
    mesh(p.cloth, clothMat, this.body, BODY_PIVOT);
    mesh(p.seat, leatherMat, this.body, BODY_PIVOT);
    mesh(p.cantle, leatherMat, this.body, BODY_PIVOT);
    mesh(p.pommel, leatherMat, this.body, BODY_PIVOT);

    const pivot = (name: Joint, parent: T.Object3D, at: T.Vector3, parentAt: T.Vector3) => {
      const g = new T.Group();
      g.name = name;
      g.position.copy(at).sub(parentAt);
      parent.add(g);
      this.joints.set(name, g);
      return g;
    };

    const neck = pivot("neck", this.body, NECK_PIVOT, BODY_PIVOT);
    mesh(tinted(p.neck), coatMat, neck, NECK_PIVOT);
    mesh(p.mane, maneMat, neck, NECK_PIVOT);
    const head = pivot("head", neck, HEAD_PIVOT, NECK_PIVOT);
    mesh(tinted(p.head), coatMat, head, HEAD_PIVOT);
    mesh(p.forelock, maneMat, head, HEAD_PIVOT);
    mesh(p.bridle, leatherMat, head, HEAD_PIVOT);
    for (const s of [-1, 1]) {
      // Ears on the poll, pricked forward and a little out.
      const ff = frameAt(HEAD_SHAPE, 1.2);
      const base = ff.c.clone().addScaledVector(ff.v, ff.up * 0.75).addScaledVector(X_AXIS, s * 0.042);
      const ear = mesh(tinted(p.ear), coatMat, head);
      ear.position.copy(base).sub(HEAD_PIVOT);
      ear.rotation.set(-0.35, 0, -s * 0.28);
      const fe = frameAt(HEAD_SHAPE, 2.35);
      const eye = mesh(p.eye, coatMat, head);
      eye.position.copy(fe.c).addScaledVector(X_AXIS, s * fe.w * 0.86).addScaledVector(fe.v, fe.up * 0.45).sub(HEAD_PIVOT);
      const fn = frameAt(HEAD_SHAPE, 6.2);
      const nostril = mesh(p.nostril, coatMat, head);
      nostril.position.copy(fn.c).addScaledVector(X_AXIS, s * fn.w * 0.62).addScaledVector(fn.v, fn.up * 0.35).sub(HEAD_PIVOT);
      nostril.rotation.x = 0.7;
      const fm = frameAt(HEAD_SHAPE, 5.9);
      const bit = mesh(p.bit, metalMat, head);
      bit.position.copy(fm.c).addScaledVector(X_AXIS, s * (fm.w + 0.012)).addScaledVector(fm.v, -fm.dn * 0.55).sub(HEAD_PIVOT);
      this.bits.push(bit);
    }

    const tail1 = pivot("tail1", this.body, TAIL_PIVOT, BODY_PIVOT);
    mesh(tint(p.tailDock, { ...coat, body: coat.hair }, side), coatMat, tail1, TAIL_PIVOT);
    const tail2 = pivot("tail2", tail1, TAIL2_PIVOT, TAIL_PIVOT);
    mesh(p.tailHair, tailMat, tail2, TAIL2_PIVOT);

    const buildLeg = (spec: LegSpec, geos: T.BufferGeometry[][], names: [Joint, Joint, Joint, Joint], side: number) => {
      let parent: T.Object3D = this.body;
      let parentAt = BODY_PIVOT;
      spec.pivots.forEach(([y, z], k) => {
        const at = new T.Vector3(side * spec.x, y, z);
        const joint = pivot(names[k], parent, at, parentAt);
        const g = geos[k][side > 0 ? 0 : 1];
        const m = mesh(tinted(g), coatMat, joint);
        m.position.set(0, 0, 0);
        parent = joint;
        parentAt = at;
      });
      const hoof = mesh(p.hoof, coatMat, parent);
      hoof.position.set(side * spec.x, spec.hoof[0], spec.hoof[1]).sub(parentAt);
      const sole = new T.Object3D();
      sole.position.copy(hoof.position);
      parent.add(sole);
      this.soles.push(sole);
    };
    buildLeg(FORE, p.fore, ["flS", "flE", "flK", "flF"], -1);
    buildLeg(FORE, p.fore, ["frS", "frE", "frK", "frF"], 1);
    buildLeg(HIND, p.hind, ["hlH", "hlS", "hlK", "hlF"], -1);
    buildLeg(HIND, p.hind, ["hrH", "hrS", "hrK", "hrF"], 1);

    for (let i = 0; i < 2; i++) {
      const rein = new T.Mesh(p.rod, leatherMat);
      const leather = new T.Mesh(p.strap, leatherMat);
      const iron = new T.Mesh(p.stirrup, metalMat);
      this.reins.push(rein);
      this.leathers.push(leather);
      this.irons.push(iron);
      this.loose.add(rein, leather, iron);
    }
    // A second rein segment each side, so the leather sags between bit and hand.
    for (let i = 0; i < 2; i++) {
      const rein = new T.Mesh(p.rod, leatherMat);
      this.reins.push(rein);
      this.loose.add(rein);
    }
    const blobMat = new T.MeshBasicMaterial({ map: blobTexture(), color: 0x000000, transparent: true, opacity: 0, depthWrite: false });
    this.materials.push(blobMat);
    this.blob = new T.Mesh(p.blob, blobMat);
    this.blob.renderOrder = 1;
    this.loose.add(this.blob);
    this.root.visible = false;
    this.loose.visible = false;
  }

  /** Withers height in world units: the horse is authored with its withers at 1. */
  scaleTo(withers: number): void {
    this.root.scale.setScalar(withers);
  }

  get scale(): number {
    return this.root.scale.x;
  }

  setPose(pose: SteedPose): void {
    for (const name of JOINTS) {
      const joint = this.joints.get(name);
      if (joint) joint.rotation.x = (pose[name] ?? 0) + (name === 'neck' ? NECK_CARRIAGE : 0);
    }
    this.pitch = pose.pitch ?? 0;
    this.body.rotation.x = -this.pitch;
    this.uniforms.uPitch.value = this.pitch;
    // The tail is never still: it streams out behind with the speed and
    // swings side to side, the hair a beat behind the dock.
    const { time, flow } = this.sway;
    const dock = this.joints.get("tail1");
    const hair = this.joints.get("tail2");
    if (dock && hair) {
      const swing = 0.5 + flow;
      dock.rotation.x += 0.35 * flow + 0.05 * Math.sin(time * 7);
      hair.rotation.x += 0.3 * flow + 0.12 * Math.sin(time * 7 - 1.1) * swing;
      dock.rotation.z = 0.1 * Math.sin(time * 5.3) * swing;
      hair.rotation.z = 0.2 * Math.sin(time * 5.3 - 1.0) * swing;
    }
  }

  /**
   * Stands the posed horse on the floor: the lowest hoof is put `clearance`
   * above it (0 on the ground, the jump's arc in the air).
   */
  ground(floor: number, clearance: number): void {
    this.root.updateMatrixWorld(true);
    let low = Infinity;
    for (const sole of this.soles) low = Math.min(low, sole.getWorldPosition(scratchA).y);
    this.root.position.y += floor + clearance - low;
    this.root.updateMatrixWorld(true);
  }

  soleWorld(index: number, out: T.Vector3): T.Vector3 {
    return this.soles[index].getWorldPosition(out);
  }

  /** The seat of the saddle, in world space. */
  seatWorld(out: T.Vector3): T.Vector3 {
    return this.body.localToWorld(out.set(0, SEAT_Y, SEAT_Z).sub(BODY_PIVOT));
  }

  /** Where the stirrup would hang on a long medieval leather (side -1 near, +1 off). */
  stirrupWorld(side: number, out: T.Vector3): T.Vector3 {
    const r = bodyAt(SEAT_Z + 0.06);
    return this.body.localToWorld(out.set(side * (r.w + 0.11), 0.6, SEAT_Z + 0.08).sub(BODY_PIVOT));
  }

  /** Where the stirrup leather leaves the saddle. */
  private hangerWorld(side: number, out: T.Vector3): T.Vector3 {
    const r = bodyAt(SEAT_Z + 0.04);
    return this.body.localToWorld(out.set(side * (r.w * 0.72 + 0.03), r.y + r.up * 0.75 + CLOTH_OFF + 0.02, SEAT_Z + 0.06).sub(BODY_PIVOT));
  }

  bitWorld(side: number, out: T.Vector3): T.Vector3 {
    return this.bits[side < 0 ? 0 : 1].getWorldPosition(out);
  }

  /**
   * Reins from both bit rings to the rider's hand, sagging a little, and the
   * stirrup leathers down to the irons under the rider's feet.
   */
  dress(hand: T.Vector3 | null, feet: Array<T.Vector3 | null>): void {
    const s = this.scale;
    const a = scratchA;
    const b = scratchB;
    const mid = scratchC;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const r1 = this.reins[i];
      const r2 = this.reins[i + 2];
      r1.visible = r2.visible = !!hand;
      if (hand) {
        this.bitWorld(side, a);
        mid.lerpVectors(a, hand, 0.5);
        mid.y -= 0.05 * s;
        place(r1, a, mid, 0.0065 * s, 0.0065 * s);
        place(r2, mid, hand, 0.0065 * s, 0.0065 * s);
      }
      const foot = feet[i];
      const leather = this.leathers[i];
      const iron = this.irons[i];
      leather.visible = iron.visible = !!foot;
      if (!foot) continue;
      this.hangerWorld(side, a);
      // The iron's tread sits under the ball of the foot.
      iron.position.copy(foot);
      iron.quaternion.setFromAxisAngle(Y_AXIS, this.root.rotation.y);
      iron.scale.setScalar(s);
      b.copy(iron.position).addScaledVector(Y_AXIS, 0.058 * s);
      // The strap lies flat against the flank: its width runs fore and aft.
      place(leather, a, b, 0.026 * s, 0.006 * s, mid.set(Math.sin(this.root.rotation.y), 0, Math.cos(this.root.rotation.y)));
    }
  }

  /** Reveal (0 gone → 1 whole), with the ground shadow and cast shadows following it. */
  setReveal(value: number, floor: number): void {
    this.uniforms.uReveal.value = value;
    this.uniforms.uFloor.value = floor;
    this.uniforms.uSpan.value = 1.45 * this.scale;
    const solid = value >= 0.999;
    for (const m of this.solid) m.castShadow = solid;
    const shown = value > 0.001;
    this.root.visible = shown;
    this.loose.visible = shown;
  }

  /** The soft ground shadow under the barrel, fading as the horse climbs. */
  shade(floor: number): void {
    const s = this.scale;
    const height = Math.max(0, this.root.position.y - floor) / s;
    const mat = this.blob.material as T.MeshBasicMaterial;
    mat.opacity = 0.55 * this.uniforms.uReveal.value * Math.max(0, 1 - height * 1.4);
    this.blob.position.set(this.root.position.x, floor + 0.012, this.root.position.z);
    this.blob.rotation.set(0, this.root.rotation.y, 0);
    this.blob.scale.set(0.62 * s * (1 + height * 0.4), 1, 1.35 * s * (1 + height * 0.4));
  }

  dispose(): void {
    this.root.removeFromParent();
    this.loose.removeFromParent();
    // Geometry, shared and tinted, belongs to the module (disposeSteedAssets).
    for (const m of this.materials) m.dispose();
  }
}

const basis = new T.Matrix4();
const bx = new T.Vector3();
const bz = new T.Vector3();
const bd = new T.Vector3();
/** Per-frame scratch for the horse's own methods (never held across calls). */
const scratchA = new T.Vector3();
const scratchB = new T.Vector3();
const scratchC = new T.Vector3();

/**
 * Positions a unit rod/strap (along +y, length 1) between two points. With
 * `across`, the strap's width (local x) is turned to lie along it.
 */
function place(mesh: T.Mesh, from: T.Vector3, to: T.Vector3, width: number, depth: number, across?: T.Vector3): void {
  const d = bd.subVectors(to, from);
  const length = d.length();
  d.divideScalar(Math.max(1e-6, length));
  mesh.position.copy(from);
  if (across) {
    bx.copy(across).addScaledVector(d, -across.dot(d)).normalize();
    bz.crossVectors(bx, d);
    mesh.quaternion.setFromRotationMatrix(basis.makeBasis(bx, d, bz));
  } else {
    mesh.quaternion.setFromUnitVectors(Y_AXIS, d);
  }
  mesh.scale.set(width, length, depth);
}

const tintCache = new Map<string, T.BufferGeometry>();

/** A per-side copy of a painted geometry with the coat's shades put in. */
function tint(geometry: T.BufferGeometry, coat: Coat, side: SteedSide): T.BufferGeometry {
  if (geometry.userData.literal) return geometry;
  const key = `${geometry.uuid}:${side}:${coat.body}`;
  const hit = tintCache.get(key);
  if (hit) return hit;
  const copy = geometry.clone();
  const colour = copy.getAttribute("color") as T.BufferAttribute | undefined;
  const normal = copy.getAttribute("normal") as T.BufferAttribute | undefined;
  const baked = copy.getAttribute("shade") as T.BufferAttribute | undefined;
  if (colour) {
    const mid = new T.Color(coat.body);
    const top = new T.Color(coat.top);
    const flank = new T.Color(coat.flank);
    const points = new T.Color(coat.points);
    const muzzle = new T.Color(coat.muzzle);
    const body = new T.Color();
    for (let i = 0; i < colour.count; i++) {
      const r = colour.getX(i);
      const g = colour.getY(i);
      const b = colour.getZ(i);
      // Countershading: the top line near black, the flanks and belly
      // warmer and lighter, so the barrel reads round under any light.
      const up = normal ? normal.getY(i) : 0;
      body.copy(mid);
      if (up > 0) body.lerp(top, T.MathUtils.smoothstep(up, 0.3, 0.95));
      else body.lerp(flank, 0.75 * T.MathUtils.smoothstep(-up, 0.05, 0.7));
      if (up > -0.05 && up <= 0.3) body.lerp(flank, 0.45 * (1 - Math.abs(up - 0.12) / 0.18));
      // The sculpt's bake: muscle tops lifted, grooves and creases darkened.
      const k = baked ? baked.getX(i) : 1;
      colour.setXYZ(
        i,
        k * (body.r * r + points.r * g + muzzle.r * b),
        k * (body.g * r + points.g * g + muzzle.g * b),
        k * (body.b * r + points.b * g + muzzle.b * b),
      );
    }
  }
  tintCache.set(key, copy);
  return copy;
}

/** Frees the shared geometry and textures (engine teardown). */
export function disposeSteedAssets(): void {
  if (parts) {
    for (const value of Object.values(parts)) {
      if (Array.isArray(value)) for (const row of value) for (const g of row as T.BufferGeometry[]) g.dispose();
      else (value as T.BufferGeometry).dispose();
    }
    parts = null;
  }
  for (const g of tintCache.values()) g.dispose();
  tintCache.clear();
  for (const t of [coatMap, hairMap, tailMap, shadowMap, hairNormalMap, sheenMap]) t?.dispose();
  coatMap = hairMap = tailMap = shadowMap = hairNormalMap = sheenMap = null;
  for (const t of clothMaps.values()) t.dispose();
  clothMaps.clear();
}

// ---------------------------------------------------------------- the rider

interface Saved {
  bone: T.Object3D;
  quaternion: T.Quaternion;
  position: T.Vector3;
}

interface Seat {
  hips: T.Bone;
  torso: T.Bone | null;
  cape: T.Bone | null;
  arm: T.Bone | null;
  elbow: T.Bone | null;
  legs: Array<{ side: number; boot: T.Bone; knee: T.Bone; foot: T.Bone; rest: T.Quaternion[] }>;
  saved: Saved[];
}

/**
 * Adds an angle about a bone's x on top of whatever posed it this frame. If
 * nothing re-keyed the bone since the last write (a track the clips do not
 * carry), the previous offset is taken off first, so it never accumulates.
 */
class Nudger {
  private readonly last = new Map<T.Object3D, { base: number; wrote: number }>();

  add(bone: T.Object3D | null, offset: number): void {
    if (!bone) return;
    const record = this.last.get(bone);
    const base = record && bone.rotation.x === record.wrote ? record.base : bone.rotation.x;
    bone.rotation.x = base + offset;
    this.last.set(bone, { base, wrote: bone.rotation.x });
  }
}

const seats = new WeakMap<T.Object3D, Seat | null>();

/** The figure's riding bones, looked up once per figure. */
function seatOf(figure: T.Object3D): Seat | null {
  if (seats.has(figure)) return seats.get(figure) ?? null;
  const seat = findSeat(figure);
  seats.set(figure, seat);
  return seat;
}

/** Takes the standing pose the ride starts from: what the legs blend from and what is put back. */
function capture(seat: Seat): void {
  for (const leg of seat.legs) {
    leg.rest[0].copy(leg.boot.quaternion);
    leg.rest[1].copy(leg.knee.quaternion);
    leg.rest[2].copy(leg.foot.quaternion);
  }
  for (const saved of seat.saved) {
    saved.quaternion.copy(saved.bone.quaternion);
    saved.position.copy(saved.bone.position);
  }
}

function findSeat(figure: T.Object3D): Seat | null {
  const find = (name: string) => {
    const node = figure.getObjectByName(name) as T.Bone | undefined;
    return node && node.isBone ? node : null;
  };
  const hips = find("Hips");
  const legs: Seat["legs"] = [];
  // The rig's L leg is on the figure's +X side, R on -X; `side` follows X.
  for (const [name, side] of [["L", 1], ["R", -1]] as const) {
    const boot = find(`Boot${name}`);
    const knee = find(`Knee${name}`);
    const foot = find(`Foot${name}`);
    if (!boot || !knee || !foot || knee.parent !== boot || foot.parent !== knee) return null;
    legs.push({ side, boot, knee, foot, rest: [boot.quaternion.clone(), knee.quaternion.clone(), foot.quaternion.clone()] });
  }
  if (!hips) return null;
  const seat: Seat = {
    hips,
    torso: find("Torso"),
    cape: find("Mantle"),
    arm: find("ArmR"),
    elbow: find("ElbowR"),
    legs,
    saved: [],
  };
  const keep = [hips, seat.torso, seat.cape, seat.arm, seat.elbow, ...legs.flatMap((l) => [l.boot, l.knee, l.foot])];
  for (const bone of keep) {
    if (bone) seat.saved.push({ bone, quaternion: bone.quaternion.clone(), position: bone.position.clone() });
  }
  return seat;
}

/** Can this figure sit a horse? (A rigged Templar-style skeleton with hips, thighs, knees and feet.) */
export function canRide(figure: T.Object3D): boolean {
  const seat = seatOf(figure);
  return seat !== null;
}

const tmpQ = new T.Quaternion();
const tmpQ2 = new T.Quaternion();
const tmpV = new T.Vector3();
const ik = {
  local: new T.Vector3(), toTarget: new T.Vector3(), pole: new T.Vector3(), knee: new T.Vector3(),
  thigh: new T.Vector3(), shin: new T.Vector3(), bone: new T.Vector3(),
  q1: new T.Quaternion(), q2: new T.Quaternion(),
  heel: new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -0.15),
};

/**
 * Two-bone leg IK in the hips' frame: the foot to `target` (world), the knee
 * bending forward and a little out, the foot kept level with the pelvis,
 * heel down. Blended from the leg's standing pose (taken when the ride
 * began) by `weight`, and written whole every frame, so nothing the mixer
 * leaves in other components builds up. Returns the ankle's world position.
 */
function seatLeg(
  hips: T.Object3D,
  leg: Seat["legs"][number],
  target: T.Vector3,
  weight: number,
  out: T.Vector3,
): T.Vector3 {
  const { boot, knee, foot, side, rest } = leg;
  const local = hips.worldToLocal(ik.local.copy(target));
  const hip = boot.position;
  const a = knee.position.length();
  const b = foot.position.length();
  const toTarget = ik.toTarget.subVectors(local, hip);
  // Never a locked-out leg: short of the iron, the knee still keeps a bend.
  const reach = T.MathUtils.clamp(toTarget.length(), Math.abs(a - b) + 1e-4, (a + b) * 0.95);
  const dir = toTarget.normalize();
  const cosA = T.MathUtils.clamp((a * a + reach * reach - b * b) / (2 * a * reach), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  const pole = ik.pole.set(side * 0.35, 0, 1);
  pole.addScaledVector(dir, -pole.dot(dir)).normalize();
  const kneeAt = ik.knee.copy(hip).addScaledVector(dir, cosA * a).addScaledVector(pole, sinA * a);
  const thigh = ik.thigh.subVectors(kneeAt, hip).normalize();
  const shin = ik.shin.copy(hip).addScaledVector(dir, reach).sub(kneeAt).normalize();
  const q1 = ik.q1.setFromUnitVectors(ik.bone.copy(knee.position).normalize(), thigh);
  const shinLocal = shin.applyQuaternion(tmpQ.copy(q1).invert());
  const q2 = ik.q2.setFromUnitVectors(ik.bone.copy(foot.position).normalize(), shinLocal);
  // Level with the pelvis, the heel pressed down a touch.
  const q3 = tmpQ2.copy(q1).multiply(q2).invert().multiply(ik.heel);
  boot.quaternion.slerpQuaternions(rest[0], q1, weight);
  knee.quaternion.slerpQuaternions(rest[1], q2, weight);
  foot.quaternion.slerpQuaternions(rest[2], q3, weight);
  foot.updateWorldMatrix(true, false);
  return foot.getWorldPosition(out);
}

// ------------------------------------------------------------------- riding

export interface RideOptions {
  scene: T.Object3D;
  tweens: TweenManager;
  fx: EffectsSystem;
  hooks: Set<PoseHook>;
  rider: SteedRider;
  from: T.Vector3;
  to: T.Vector3;
  /** Board surface height. */
  floor: number;
  /** Full dust and sparkle (the high presets); a few puffs otherwise. */
  dust: boolean;
  /** A hoof striking the board (for the hoofbeat sound). */
  hoof?: (at: T.Vector3, volume: number) => void;
  /** The horse starts to burn in under the knight, or to burn away (for their sounds). */
  shimmer?: (at: T.Vector3, phase: "in" | "out") => void;
  /** True once the board was rebuilt under the move: the ride stops at once. */
  stale?: () => boolean;
}

/** Seconds of each beat at normal speed: 1.11 s to the landing, 0.2 s to step down. */
export const RIDE_TIMING = { mount: 0.2, stride: 0.16, takeoff: 0.14, flight: 0.48, land: 0.13, dismount: 0.2 };

class Stale extends Error {}

/**
 * The stable: one horse per side, built the first time that side's knight
 * moves and kept until the engine is torn down.
 */
export class TemplarStable {
  private readonly steeds = new Map<SteedSide, Steed>();

  steed(side: SteedSide): Steed {
    let steed = this.steeds.get(side);
    if (!steed) {
      steed = new Steed(side);
      this.steeds.set(side, steed);
    }
    return steed;
  }

  canRide(rider: SteedRider): boolean {
    return canRide(rider.visual);
  }

  /** The knight's board move on horseback. Resolves once it stands on `to` again. */
  async ride(o: RideOptions): Promise<void> {
    const { tweens, rider, from, to, floor, fx } = o;
    const seat = seatOf(rider.visual);
    if (!seat) return;
    capture(seat);
    const steed = this.steed(rider.color);
    const H = rider.displayedHeight;
    steed.scaleTo(H * STEED_WITHERS);
    const s = steed.scale;
    const course = to.clone().sub(from).setY(0);
    const distance = course.length();
    const heading = Math.atan2(course.x, course.z);
    const yaw = new T.Quaternion().setFromAxisAngle(Y_AXIS, heading);
    const yawInv = yaw.clone().invert();
    steed.root.position.copy(from).setY(floor);
    steed.root.rotation.set(0, heading, 0);
    steed.setPose(STEED_POSES.stand);
    steed.setReveal(0, floor);
    o.scene.add(steed.root, steed.loose);

    // Where the rider's hip joints are, standing, against the figure's own
    // origin: measured from the runtime group, not the board anchor, so a
    // selection lift (easing back to 0 as the move starts) is not baked in.
    rider.container.updateMatrixWorld(true);
    const hips = new T.Vector3();
    for (const leg of seat.legs) hips.add(leg.boot.getWorldPosition(tmpV));
    hips.multiplyScalar(0.5).sub((rider.runtime ?? rider.container).getWorldPosition(tmpV));
    // Kept in the figure's own facing, so it follows the turn onto the course.
    const hipsFacing = hips.clone().applyQuaternion(rider.visual.quaternion.clone().invert());
    // Hip joints ride this far above the saddle's seat (the pelvis below them).
    const hipLift = 0.07 * H;
    const rideLean = new T.Vector3();

    const state = { mount: 0, lean: 0, cape: 0.15, hand: false, time: 0 };
    const ground = new T.Vector3();
    const seatPoint = new T.Vector3();
    const bodyQ = new T.Quaternion();

    /** Rider onto the horse: blended from standing on `ground` (0) to the saddle (1). */
    const sit = () => {
      steed.root.updateMatrixWorld(true);
      bodyQ.copy(yaw).multiply(steed.body.quaternion).multiply(yawInv);
      steed.seatWorld(seatPoint);
      hips.copy(hipsFacing).applyQuaternion(rider.visual.quaternion);
      rideLean.set(0, hipLift, 0).sub(hips).applyQuaternion(bodyQ);
      const ride = seatPoint.add(rideLean);
      const m = state.mount;
      const e = Ease.inOutCubic(m);
      rider.container.position.lerpVectors(ground, ride, e);
      // A little vault up and over the cantle, either way.
      rider.container.position.y += Math.sin(Math.PI * m) * 0.12 * H * (1 - e * 0.5);
      rider.container.quaternion.identity().slerp(bodyQ, e);
      steed.shade(floor);
    };

    const hand = new T.Vector3();
    const shoulder = new T.Vector3();
    const target = new T.Vector3();
    const feet: Array<T.Vector3 | null> = [null, null];
    const soles = [new T.Vector3(), new T.Vector3()];
    const irons: Array<T.Vector3 | null> = [null, null];
    const none: Array<T.Vector3 | null> = [null, null];
    const pose: SteedPose = {};
    const nudge = new Nudger();
    let dead = false;
    const hook: PoseHook = (delta) => {
      state.time += delta;
      steed.uniforms.uTime.value = state.time;
      steed.sway.time = state.time;
      steed.sway.flow = steed.uniforms.uFlow.value;
      const w = state.mount;
      if (w <= 0 || dead) {
        steed.dress(null, none);
        return;
      }
      rider.container.updateMatrixWorld(true);
      steed.root.updateMatrixWorld(true);
      // Seat: the legs round the barrel and down to the irons.
      for (let i = 0; i < seat.legs.length; i++) {
        const leg = seat.legs[i];
        steed.stirrupWorld(leg.side, target);
        feet[i] = seatLeg(seat.hips, leg, target, w, soles[i]);
      }
      nudge.add(seat.torso, state.lean * w);
      // The cape lifts off the croup and streams behind.
      nudge.add(seat.cape, state.cape * w);
      // The shield hand carries the reins down to the withers.
      nudge.add(seat.arm, -0.12 * w);
      nudge.add(seat.elbow, -0.35 * w);
      rider.container.updateMatrixWorld(true);
      if (seat.elbow && seat.arm) {
        seat.elbow.getWorldPosition(hand);
        seat.arm.getWorldPosition(shoulder);
        hand.addScaledVector(shoulder.subVectors(hand, shoulder).normalize(), 0.12 * H);
      }
      for (let i = 0; i < 2; i++) irons[i] = feet[i] && feet[i]!.addScaledVector(Y_AXIS, -0.055 * H);
      steed.dress(state.hand && w > 0.6 ? hand : null, w > 0.5 ? irons : none);
    };
    o.hooks.add(hook);

    // A new game under the ride: the horse goes that frame, not at the end of the beat.
    const beat = async (duration: number, step: (t: number) => void) => {
      await tweens.to({
        duration,
        easing: Ease.linear,
        onUpdate: (t) => {
          if (!dead && o.stale?.()) {
            dead = true;
            steed.setReveal(0, floor);
            steed.dress(null, none);
          }
          if (!dead) step(t);
        },
      });
      if (dead || o.stale?.()) throw new Stale();
    };
    const along = (f: number) => {
      steed.root.position.lerpVectors(from, to, f);
    };
    const dustAt = (at: T.Vector3, strength: number) => {
      fx.spawnSmoke(at.clone().setY(floor + 0.06), {
        count: o.dust ? Math.round(4 * strength) : 2,
        radius: 0.3 * s,
        scale: 0.36 * s,
        growth: 2.4,
        life: 0.6,
        speed: 0.45 * strength,
        rise: 0.12,
        color: 0xa2947c,
        opacity: 0.26,
      });
    };
    const hoofAt = (index: number, volume: number) => {
      const at = steed.soleWorld(index, new T.Vector3());
      o.hoof?.(at, volume);
      if (o.dust) dustAt(at, 0.5);
    };
    const holy = (at: T.Vector3) => {
      fx.spawnBurst(at.clone().setY(floor + 0.5 * s), 0xffe2a0, o.dust ? 16 : 6, { speed: 1.1, life: 0.55 });
    };

    try {
      // 1. Mount: the horse climbs out of a gold-rimmed shimmer under the
      // knight, who swings up into the saddle as it does.
      ground.copy(rider.container.position);
      rider.setAirborne(true);
      void rider.turnTowards(to, tweens, 0.16);
      dustAt(from, 1);
      holy(from);
      o.shimmer?.(from, "in");
      state.hand = true;
      await beat(RIDE_TIMING.mount, (t) => {
        state.mount = Ease.outCubic(t);
        steed.setReveal(Ease.outCubic(Math.min(1, t * 1.25)), floor);
        // A toss of the head as it takes the rider's weight.
        mixPose(STEED_POSES.stand, STEED_POSES.stand, 0, pose);
        pose.neck = -0.15 * Math.sin(Math.PI * t);
        pose.head = 0.1 * Math.sin(Math.PI * t);
        steed.setPose(pose);
        steed.root.position.copy(from);
        steed.ground(floor, 0);
        sit();
      });
      state.mount = 1;
      steed.setReveal(1, floor);

      // 2. One canter stride into the jump, gathering at the end of it.
      const f1 = 0.15;
      const f2 = 0.25;
      const f3 = 0.9;
      let struck = 0;
      await beat(RIDE_TIMING.stride, (t) => {
        along(f1 * (t * (0.6 + 0.4 * t)));
        canter(0.15 + t * 0.85, pose);
        mixPose(STEED_POSES.stand, pose, Math.min(1, t * 3), pose);
        mixPose(pose, STEED_POSES.gather, T.MathUtils.smoothstep(t, 0.65, 1), pose);
        steed.setPose(pose);
        steed.ground(floor, 0);
        steed.uniforms.uFlow.value = 0.5 * t;
        state.lean = 0.12 * t;
        state.cape = 0.15 + 0.35 * t;
        sit();
        // Three beats of the canter.
        while (struck < 3 && t >= [0.12, 0.38, 0.62][struck]) hoofAt([3, 2, 1][struck++], 0.8);
      });

      // 3. Take-off: the forehand lifts and folds first while the hinds,
      // still on the ground, coil under the body.
      await beat(RIDE_TIMING.takeoff, (t) => {
        along(f1 + (f2 - f1) * t);
        steed.setPose(mixPose(STEED_POSES.gather, STEED_POSES.lift, Ease.inOutCubic(t), pose));
        steed.ground(floor, 0);
        steed.uniforms.uFlow.value = 0.5 + 0.4 * t;
        state.lean = 0.12 + 0.33 * t;
        state.cape = 0.5 + 0.3 * t;
        sit();
      });
      // 4. Flight: a true arc, the lowest hoof clearing the board by 0.68 of
      // the withers at the top (over the pieces in the way). The hinds
      // spring out behind and leave last, the body stretches with the neck
      // reaching, the forelegs stay tucked; then nose down and reaching.
      const clear = 0.68 * s;
      let pushed = false;
      await beat(RIDE_TIMING.flight, (t) => {
        along(f2 + (f3 - f2) * t);
        if (t < 0.2) mixPose(STEED_POSES.lift, STEED_POSES.push, Ease.outCubic(t / 0.2), pose);
        else if (t < 0.5) mixPose(STEED_POSES.push, STEED_POSES.flight, Ease.inOutCubic((t - 0.2) / 0.3), pose);
        else mixPose(STEED_POSES.flight, STEED_POSES.reach, Ease.inOutCubic((t - 0.5) / 0.5), pose);
        if (!pushed && t >= 0.12) {
          // The hind feet leave the board: a scrape of grit behind them.
          pushed = true;
          hoofAt(2, 1);
          hoofAt(3, 1);
          const pushAt = steed.soleWorld(3, new T.Vector3());
          fx.spawnBurst(pushAt.setY(floor + 0.05), 0xc7ac82, o.dust ? 12 : 5, { speed: 1.5, life: 0.45 });
        }
        steed.setPose(pose);
        steed.ground(floor, 4 * t * (1 - t) * clear);
        steed.uniforms.uFlow.value = 0.9 + 0.2 * Math.sin(Math.PI * t);
        // Forward over the neck going up, back in the saddle coming down.
        state.lean = 0.45 * (1 - T.MathUtils.smoothstep(t, 0.3, 0.9)) - 0.08 * T.MathUtils.smoothstep(t, 0.6, 1);
        state.cape = 0.8 + 0.3 * Math.sin(Math.PI * t);
        sit();
      });

      // 5. Landing: forefeet a beat apart, then the hinds come through.
      let fell = 0;
      await beat(RIDE_TIMING.land, (t) => {
        along(f3 + (1 - f3) * Ease.outCubic(t));
        if (t < 0.5) mixPose(STEED_POSES.reach, STEED_POSES.land, t / 0.5, pose);
        else mixPose(STEED_POSES.land, STEED_POSES.stand, Ease.inOutCubic((t - 0.5) / 0.5), pose);
        steed.setPose(pose);
        steed.ground(floor, 0);
        steed.uniforms.uFlow.value = 1 - t;
        state.lean = -0.06 + 0.1 * Math.sin(Math.PI * t);
        state.cape = 0.8 - 0.4 * t;
        sit();
        while (fell < 3 && t >= [0, 0.18, 0.6][fell]) {
          if (fell === 2) {
            hoofAt(2, 0.9);
            hoofAt(3, 0.9);
          } else hoofAt(fell, 1.1);
          fell++;
        }
      });
      dustAt(to, 1.4);
      fx.spawnBurst(to.clone().setY(floor + 0.05), 0xd9bd8e, o.dust ? 14 : 6, { speed: 1.4, life: 0.45 });

      // 6. Dismount: the knight steps down onto the square as the horse
      // burns away from the ears down into a last puff of dust and gold.
      ground.copy(to);
      holy(to);
      o.shimmer?.(to, "out");
      await beat(RIDE_TIMING.dismount, (t) => {
        state.mount = 1 - Ease.inOutCubic(t);
        state.lean = 0;
        state.cape = 0.4 * (1 - t);
        steed.setReveal(1 - Ease.inCubic(Math.min(1, t * 1.15)), floor);
        steed.uniforms.uFlow.value = 0;
        steed.setPose(STEED_POSES.stand);
        steed.root.position.copy(to);
        steed.ground(floor, 0);
        sit();
      });
      dustAt(to, 0.8);
    } catch (error) {
      if (!(error instanceof Stale)) throw error;
    } finally {
      o.hooks.delete(hook);
      state.mount = 0;
      steed.setReveal(0, floor);
      steed.dress(null, none);
      steed.root.removeFromParent();
      steed.loose.removeFromParent();
      steed.uniforms.uFlow.value = 0;
      // Put back exactly what the seat wrote; the mixer re-keys the rest.
      for (const saved of seat.saved) {
        saved.bone.quaternion.copy(saved.quaternion);
        saved.bone.position.copy(saved.position);
      }
      rider.container.quaternion.identity();
      rider.setAirborne(false);
    }
  }

  dispose(): void {
    for (const steed of this.steeds.values()) steed.dispose();
    this.steeds.clear();
    disposeSteedAssets();
  }
}

/**
 * Off-screen run of the horse for the effect rehearsal: builds one, reveals
 * it through its rim and swings its cloth, so the coat, hair, cloth, leather
 * and metal programs are compiled before the first knight rides.
 */
export async function rehearseSteed(scene: T.Object3D, tweens: TweenManager): Promise<void> {
  const steed = new Steed("w");
  // Both sides' cloth painted ahead, so neither first ride draws a canvas.
  clothTexture("b");
  steed.scaleTo(1);
  scene.add(steed.root, steed.loose);
  steed.setPose(STEED_POSES.push);
  steed.setReveal(0.5, 0);
  steed.dress(new T.Vector3(0, 1.1, 0.1), [new T.Vector3(-0.3, 0.6, 0), new T.Vector3(0.3, 0.6, 0)]);
  steed.shade(0);
  try {
    await tweens.to({ duration: 0.4, onUpdate: (t) => steed.setReveal(0.5 + 0.5 * t, 0) });
    await tweens.to({ duration: 0.2, onUpdate: () => undefined });
  } finally {
    steed.dispose();
  }
}
