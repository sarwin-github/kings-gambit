import * as T from "three";
import type { Faction, PieceKind } from "../core/types";
import {
  dinoFeatherMaterial, dinoFuzz, dinoHideMaterial, dinoKeratin, dinoPalette, dinoShade, finishDinoSkin,
  type DinoPart, type DinoRank, type DinoSide,
} from "./dinoSkin";
import { coat, flankSampler, legFeathers, newFeatherSink, sinkGeometry, tailFeathers, wing } from "./dinoFeathers";
import { dinoClips, type DinoBody } from "./dinoMotion";
import { groundClampClip } from "./dinoGroundClamp";
import { smoothNormals } from "./dinoNormals";

/**
 * Dinosaur army figures: skeleton, body shape and attachments. Materials live
 * in dinoSkin.ts, clips in dinoMotion.ts, feather cards in dinoFeathers.ts.
 *
 * p Microraptor, n Velociraptor, b Oviraptor, r Protoceratops,
 * q young Carnotaurus, k young T. rex. Each figure faces +z, stands on y = 0
 * and is about one unit long.
 *
 * - One hide mesh ("Livery"): a single tube from the tail tip through the
 *   neck into the skull (super-ellipse sections on a smoothed spine curve).
 *   The thigh and shoulder muscles are modelled on the trunk as teardrop
 *   bulges, partly weighted to the limb; limb tubes start inside them and
 *   blend in from the body over their first rings. Attached parts (frill,
 *   horns, spikes, feathers) copy the skin weights of the nearest trunk
 *   vertex (adopt()). Weights run by arc length along each chain.
 * - Feather cards ("Livery-feathers") share the skeleton.
 * - 29 bones, identity rest rotations, Hips at the origin (BRIEF section G):
 *   Hips, Spine (at the hip joint), Torso (chest), Neck1-3, Head, Jaw,
 *   Tail1-7, and per side (L = +x) ThighL, ShinL, MetaL, ToeL and UpperArmL,
 *   ForearmL, HandL (the rook's front leg).
 */

type Vec = T.Vector3;
type Skin = [number[], number[]];
type P3 = [number, number, number];
const V = T.Vector3;
const { sin, cos, PI, abs, max, min, atan2, pow, sign, hypot, floor } = Math;
const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** smoothstep that also takes falling edges (e0 > e1). */
const ss = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const spow = (x: number, p: number) => sign(x) * pow(abs(x), p);
const bell = (x: number) => (abs(x) >= 1 ? 0 : (1 - x * x) ** 2);
const frac = (x: number) => x - floor(x);
const rnd = (k: number) => frac(sin(k * 12.9898 + 4.1) * 43758.5453);
const v3 = (q: Vec): P3 => [q.x, q.y, q.z];

/** Uniform Catmull-Rom through evenly spaced values, at a fractional index. */
function cat(v: number[], param: number) {
  const n = v.length;
  const i = clamp(floor(param), 0, n - 2), f = clamp(param - i, 0, 1);
  const p0 = v[max(0, i - 1)], p1 = v[i], p2 = v[i + 1], p3 = v[min(n - 1, i + 2)];
  return 0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (3 * p1 - p0 - 3 * p2 + p3) * f * f * f);
}
/** Piecewise-linear lookup in a rising list (fractional index for a value). */
function indexOf(list: number[], x: number) {
  if (x <= list[0]) return 0;
  for (let i = 1; i < list.length; i++) if (x <= list[i]) return i - 1 + (x - list[i - 1]) / (list[i] - list[i - 1]);
  return list.length - 1;
}

// ------------------------------------------------------------------ skin weights

function pack(m: Map<number, number>, keep = 4): Skin {
  const e = [...m.entries()].filter(([, w]) => w > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, keep);
  const sum = e.reduce((s, [, w]) => s + w, 0) || 1;
  const ids = [0, 0, 0, 0], ws = [0, 0, 0, 0];
  e.forEach(([i, w], k) => { ids[k] = i; ws[k] = w / sum; });
  if (!e.length) ws[0] = 1;
  return [ids, ws];
}
function addSkin(m: Map<number, number>, s: Skin, k: number) {
  for (let i = 0; i < 4; i++) if (s[1][i] > 0) m.set(s[0][i], (m.get(s[0][i]) ?? 0) + s[1][i] * k);
  return m;
}
const rigid = (b: number): Skin => [[b, 0, 0, 0], [1, 0, 0, 0]];
const blend = (a: Skin, b: Skin, t: number, keep = 4) => pack(addSkin(addSkin(new Map(), a, 1 - t), b, t), keep);

/** A bone's stretch of a chain (arc length a..b) and the blend into each neighbour. */
interface Region { bone: number; a: number; b: number; ba: number; bb: number }
/** Blend width at each joint: `soft` of the shorter neighbouring segment. */
function chain(list: { bone: number; a: number; b: number; soft?: number }[], soft: number): Region[] {
  return list.map((r, i) => {
    const len = r.b - r.a, prev = list[i - 1], next = list[i + 1], k = r.soft ?? soft;
    return { bone: r.bone, a: r.a, b: r.b, ba: prev ? k * min(len, prev.b - prev.a) : -1, bb: next ? k * min(len, next.b - next.a) : -1 };
  });
}
/** Arc-length weights: 1 inside a bone's stretch, smoothstep falloff past its ends. */
function along(s: number, regs: Region[], k = 1, m = new Map<number, number>()) {
  for (const r of regs) {
    let w = 1;
    if (s < r.a) w = r.ba < 0 ? 1 : 1 - ss(0, r.ba, r.a - s);
    else if (s > r.b) w = r.bb < 0 ? 1 : 1 - ss(0, r.bb, s - r.b);
    if (w > 0) m.set(r.bone, (m.get(r.bone) ?? 0) + w * k);
  }
  return m;
}

// ------------------------------------------------------------------ sections

interface Sect { C: Vec; T: Vec; X: Vec; U: Vec; t: number; b: number; w: number; nt: number; nb: number; s: number }

/** A point on a super-ellipse section; th = 0 is the +X side, PI/2 the top. */
function sectPoint(f: Sect, th: number, out: Vec, nrm?: Vec) {
  const c = cos(th), s = sin(th), up = s >= 0;
  const e = 2 / (up ? f.nt : f.nb), h = up ? f.t : f.b;
  const lx = f.w * spow(c, e), lu = h * spow(s, e);
  out.copy(f.C).addScaledVector(f.X, lx).addScaledVector(f.U, lu);
  if (nrm) nrm.copy(f.X).multiplyScalar(c / f.w).addScaledVector(f.U, s / h).normalize();
}

function frameAxes(Tn: Vec, lateral: Vec) {
  const X = lateral.clone().addScaledVector(Tn, -lateral.dot(Tn));
  if (X.lengthSq() < 1e-8) X.set(0, 0, 1).addScaledVector(Tn, -Tn.z);
  X.normalize();
  return { X, U: new V().crossVectors(Tn, X).normalize() };
}

interface St { y: number; z: number; t: number; b: number; w: number; nt: number; nb: number; d: number }
const st = (y: number, z: number, t: number, b: number, w: number, nt = 2, nb = 2, d = 1): St => ({ y, z, t, b, w, nt, nb, d });

/** The trunk's centreline (tail tip to snout) with arc-length lookups. */
function spine(stations: St[]) {
  const n = stations.length, N = 1000;
  const curve = new T.CatmullRomCurve3(stations.map((s) => new V(0, s.y, s.z)), false, "centripetal");
  const P: Vec[] = [], S = new Float64Array(N + 1);
  for (let k = 0; k <= N; k++) {
    P.push(curve.getPoint(k / N));
    if (k) S[k] = S[k - 1] + P[k].distanceTo(P[k - 1]);
  }
  const L = S[N];
  const cols = new Map<keyof St, number[]>();
  const field = (key: keyof St, param: number) => {
    let c = cols.get(key);
    if (!c) cols.set(key, (c = stations.map((s) => s[key])));
    return cat(c, param);
  };
  const kAt = (s: number) => {
    s = clamp(s, 0, L);
    let lo = 0, hi = N;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (S[mid] <= s) lo = mid; else hi = mid;
    }
    const span = S[hi] - S[lo];
    return lo + (span > 0 ? (s - S[lo]) / span : 0);
  };
  const point = (s: number, out = new V()) => {
    const k = kAt(s), i = min(N - 1, floor(k));
    return out.lerpVectors(P[i], P[i + 1], k - i);
  };
  const paramAt = (s: number) => (kAt(s) / N) * (n - 1);
  const sAt = (param: number) => {
    const k = clamp(param / (n - 1), 0, 1) * N, i = min(N - 1, floor(k));
    return lerp(S[i], S[i + 1], k - i);
  };
  const X0 = new V(1, 0, 0);
  function frame(s: number): Sect {
    const param = paramAt(s);
    const t = max(1e-4, field("t", param)), b = max(1e-4, field("b", param)), w = max(1e-4, field("w", param));
    // A tangent averaged over about one radius keeps tight bends from folding.
    const h = clamp(0.9 * max(t, b), 0.006, 0.05);
    const Tn = point(min(L, s + h)).sub(point(max(0, s - h))).normalize();
    const { X, U } = frameAxes(Tn, X0);
    return { C: point(s), T: Tn, X, U, t, b, w, nt: field("nt", param), nb: field("nb", param), s };
  }
  return { L, n, point, paramAt, sAt, frame, field };
}

/** Sections along a smooth path (limbs): [lateral, upper, lower] radii per point. */
function pathSects(pts: Vec[], rad: number[][], rings: number, lateral: Vec, nt = 2, nb = 2) {
  const curve = new T.CatmullRomCurve3(pts, false, "centripetal");
  const N = 240, n = pts.length;
  const P: Vec[] = [], S: number[] = [0];
  for (let k = 0; k <= N; k++) {
    P.push(curve.getPoint(k / N));
    if (k) S.push(S[k - 1] + P[k].distanceTo(P[k - 1]));
  }
  const L = S[N];
  const at = (s: number) => {
    const k = indexOf(S, clamp(s, 0, L)), i = min(N - 1, floor(k));
    return { p: new V().lerpVectors(P[i], P[i + 1], k - i), param: (k / N) * (n - 1) };
  };
  const knots = pts.map((_, i) => {
    const k = (i / (n - 1)) * N, j = min(N - 1, floor(k));
    return lerp(S[j], S[j + 1], k - j);
  });
  const lat = rad.map((r) => r[0]), up = rad.map((r) => r[1]), dn = rad.map((r) => r[2] ?? r[1]);
  const sects: Sect[] = [];
  for (let i = 0; i <= rings; i++) {
    const s = (L * i) / rings;
    const { p, param } = at(s);
    const w = max(1e-4, cat(lat, param)), t = max(1e-4, cat(up, param)), b = max(1e-4, cat(dn, param));
    const h = clamp(0.8 * max(w, t), 0.002, 0.03);
    const Tn = at(min(L, s + h)).p.sub(at(max(0, s - h)).p).normalize();
    const { X, U } = frameAxes(Tn, lateral);
    sects.push({ C: p, T: Tn, X, U, t, b, w, nt, nb, s });
  }
  return { sects, knots, L };
}

/** Sections placed exactly at the given points (small parts: teeth, claws, toes). */
function strandSects(pts: Vec[], rad: (number | number[])[], lateral: Vec): Sect[] {
  let s = 0;
  return pts.map((p, i) => {
    if (i) s += p.distanceTo(pts[i - 1]);
    const Tn = pts[min(i + 1, pts.length - 1)].clone().sub(pts[max(i - 1, 0)]).normalize();
    const { X, U } = frameAxes(Tn, lateral);
    const r = rad[i];
    const [w, t, b] = typeof r === "number" ? [r, r, r] : [r[0], r[1], r[2] ?? r[1]];
    return { C: p.clone(), T: Tn, X, U, w: max(1e-4, w), t: max(1e-4, t), b: max(1e-4, b), nt: 2, nb: 2, s };
  });
}

function distToSegment(q: Vec, a: Vec, b: Vec) {
  const ab = b.clone().sub(a), t = clamp(q.clone().sub(a).dot(ab) / max(1e-9, ab.lengthSq()), 0, 1);
  return a.clone().addScaledVector(ab, t).distanceTo(q);
}

// ------------------------------------------------------------------ species

interface Leg {
  hx: number; hy: number; hz: number; splay: number;
  fem: number; tib: number; met: number; aF: number; aT: number; aM: number;
  /** Radii: thigh top, knee, calf, ankle, metatarsus, ball. */
  r: [number, number, number, number, number, number];
  toe: number; toeR: number;
  /** Optional absolute [lateral, front, back] radii at the 8 leg path points
   *  (hip root, hip, mid-thigh, knee, calf, ankle, mid-metatarsus, ball). */
  prof?: number[][];
}
interface Arm { s: P3; e: P3; w: P3; h: P3; r: [number, number, number, number]; fingers: number; fLen: number; fR: number }
interface Bulge { A: number; back: number; front: number; h: number; w: number }
interface Spec {
  body: St[];
  /** Skull rows: u along the head, dy (raise), half-height above and below, half-width. */
  skull: { y: number; z: number; len: number; pitch: number; nt: number; nb: number; rows: number[][] };
  /** Jaw rows: u, upper and lower half-height, width as a share of the skull's. */
  jaw: { hinge: number; rows: number[][] };
  /** Station indices (fractional) of the joints along the body list. */
  joints: { tail1: number; pelvis: number; torso: number; neck: [number, number, number] };
  tailFr: number[];
  segs: number; rings: number;
  leg: Leg; arm: Arm;
  eye: { u: number; th: number; r: number; fwd: number };
  teeth: [number, number, number] | null;
  /** Optional tooth build: lateral-tooth thickness, front-tooth size, lateral flatness and upper root depth (default 1, 1, .62, 1). */
  fang?: { r: number; front: number; flat: number; root?: number };
  beak: number; beakJaw: number;
  hip: Bulge; shoulder: Bulge;
}

const SPECS: Record<DinoRank, Spec> = {
  // Young T. rex: level spine, long low skull with brow ridges, a massive
  // neck, a deep tail base, slender long legs and short arms.
  k: {
    // A heavy animal: a deep chest and belly, the back rising over the hips,
    // a thick oval tail base (caudofemoralis) and a massive S-curved neck.
    body: [
      // Seen from above: a long straight tail wedge, the hips widest, a waist
      // behind the ribs, the chest flaring at the shoulders, a neck narrower
      // than the back of the skull. A low ridge runs along the spine (nt < 2).
      st(0.422, -0.545, 0.003, 0.003, 0.003), st(0.382, -0.5, 0.015, 0.015, 0.007),
      // Laterally compressed: over the belly and hips about half as wide as
      // tall; from above the hips and thighs are the widest point.
      st(0.352, -0.42, 0.03, 0.031, 0.017, 1.9, 2), st(0.341, -0.335, 0.046, 0.048, 0.028, 1.85, 2),
      st(0.347, -0.25, 0.061, 0.068, 0.038, 1.8, 2), st(0.354, -0.17, 0.074, 0.09, 0.045, 1.8, 2),
      st(0.362, -0.1, 0.084, 0.1, 0.051, 1.8, 2), st(0.366, -0.035, 0.088, 0.112, 0.053, 1.8, 2),
      st(0.364, 0.03, 0.08, 0.12, 0.053, 1.85, 2), st(0.364, 0.09, 0.074, 0.124, 0.052, 1.85, 2),
      st(0.372, 0.145, 0.07, 0.114, 0.05, 1.9, 2), st(0.398, 0.195, 0.066, 0.098, 0.051, 1.95, 2),
      st(0.431, 0.234, 0.062, 0.078, 0.053), st(0.45, 0.268, 0.06, 0.066, 0.059),
    ],
    // Deep and broad at the back (jaw muscles), brow bosses over the eyes,
    // a narrower but still deep snout.
    skull: {
      // A tall box from the side (the cranium high over the eye, the snout
      // tapering in height); a keyhole from above (wide jaw muscles at the
      // back, a much narrower snout); the lip line rising toward the back.
      // The top a smooth convex arc, highest over the eye, the snout sloping
      // down to a narrow, rounded-wedge tip; rounded upper edges (nt 2).
      y: 0.462, z: 0.292, len: 0.205, pitch: 0.12, nt: 2, nb: 2.8,
      rows: [[0, 0.004, 0.064, 0.027, 0.082], [0.12, 0.004, 0.07, 0.028, 0.086], [0.26, 0.003, 0.074, 0.031, 0.081],
        [0.42, 0, 0.066, 0.033, 0.068], [0.58, -0.002, 0.062, 0.033, 0.047], [0.74, -0.003, 0.055, 0.031, 0.037],
        [0.87, -0.003, 0.047, 0.029, 0.032], [0.95, -0.003, 0.038, 0.025, 0.026], [0.99, -0.003, 0.027, 0.017, 0.015],
        [1, -0.003, 0.012, 0.006, 0.006]],
    },
    // The lower jaw: deepest at the back (under the jaw muscles), tapering
    // forward, and tucked inside the upper jaw.
    jaw: { hinge: 0.1, rows: [[0.02, 0.006, 0.044, 0.78], [0.12, 0.006, 0.046, 0.8], [0.3, 0.006, 0.04, 0.8], [0.5, 0.005, 0.034, 0.8],
      [0.7, 0.005, 0.029, 0.79], [0.84, 0.004, 0.025, 0.78], [0.92, 0.004, 0.02, 0.74], [0.955, 0.003, 0.014, 0.66], [0.97, 0.002, 0.006, 0.45]] },
    joints: { tail1: 6.4, pelvis: 7.1, torso: 10, neck: [11, 12, 13] },
    tailFr: [0.09, 0.2, 0.33, 0.48, 0.64, 0.81],
    segs: 26, rings: 80,
    // Huge drumstick thighs blending into the flank, a thick shin with the
    // calf behind, a long sturdy metatarsus and big three-toed feet.
    // Digitigrade zig-zag: the thigh forward and down to a knee under the belly,
    // the shin back, a long metatarsus raising the ankle ~30% of hip height.
    leg: { hx: 0.044, hy: 0.348, hz: -0.035, splay: 0.012, fem: 0.16, tib: 0.165, met: 0.095, aF: 0.6, aT: 0.85, aM: 0.4,
      r: [0.072, 0.032, 0.04, 0.02, 0.017, 0.02], toe: 0.066, toeR: 0.016,
      prof: [[0.032, 0.046, 0.056], [0.04, 0.054, 0.076], [0.04, 0.055, 0.08], [0.04, 0.046, 0.05],
        [0.048, 0.046, 0.066], [0.027, 0.027, 0.029], [0.022, 0.016, 0.017], [0.023, 0.02, 0.018]] },
    arm: { s: [0.07, 0.33, 0.15], e: [0.086, 0.292, 0.128], w: [0.088, 0.285, 0.168], h: [0.085, 0.275, 0.185],
      r: [0.016, 0.011, 0.008, 0.006], fingers: 2, fLen: 0.024, fR: 0.005 },
    eye: { u: 0.26, th: 0.55, r: 0.011, fwd: 0.45 },
    // Thick, banana-shaped teeth; the front ones D-shaped and long.
    teeth: [12, 10.03, 0.021], beak: 2, beakJaw: 2, fang: { r: 1.15, front: 0.8, flat: 0.8, root: 0.85 },
    hip: { A: 0.026, back: 0.22, front: 0.17, h: 0.17, w: 0.5 },
    shoulder: { A: 0.012, back: 0.05, front: 0.045, h: 0.05, w: 0.3 },
  },
  // Young Carnotaurus: long, low and horizontal, a short deep boxy skull
  // with outward horns, slim legs and stub arms.
  q: {
    // Long and low: strong hips, a slim waist, a deep chest, a thick, fairly
    // straight neck and a thick-based tail about half the body length.
    body: [
      // From above: tail wedge, wide hips, slim waist, chest flaring at the
      // shoulders, a neck narrower than the skull's back; a low spine ridge.
      st(0.376, -0.6, 0.003, 0.003, 0.003), st(0.371, -0.53, 0.012, 0.012, 0.006),
      // Laterally compressed: slimmer still than the king.
      st(0.372, -0.45, 0.023, 0.024, 0.013, 1.9, 2), st(0.377, -0.365, 0.037, 0.039, 0.022, 1.85, 2),
      st(0.384, -0.28, 0.053, 0.058, 0.03, 1.8, 2), st(0.392, -0.185, 0.068, 0.078, 0.037, 1.8, 2),
      st(0.398, -0.115, 0.076, 0.09, 0.042, 1.8, 2), st(0.402, -0.045, 0.078, 0.103, 0.044, 1.8, 2),
      // A deeper chest and belly (~10% from the side, no wider from above).
      st(0.4, 0.025, 0.068, 0.104, 0.04, 1.85, 2), st(0.4, 0.09, 0.066, 0.128, 0.042, 1.85, 2),
      st(0.408, 0.15, 0.062, 0.118, 0.04, 1.9, 2), st(0.426, 0.205, 0.054, 0.091, 0.038, 1.95, 2),
      st(0.45, 0.255, 0.047, 0.062, 0.034), st(0.474, 0.3, 0.041, 0.05, 0.03),
    ],
    // Short and deep, small for the body.
    skull: {
      y: 0.492, z: 0.318, len: 0.128, pitch: 0.08, nt: 2.7, nb: 2.9,
      // About an eighth of the body length. A keyhole from above and from the
      // front (the snout ~60% of the skull's back), flat sides, a nearly
      // straight top line from the snout up to the brow and horns.
      rows: [[0, 0, 0.0414, 0.0296, 0.0459], [0.15, 0.0015, 0.0459, 0.0289, 0.0488], [0.32, 0.0015, 0.0466, 0.0281, 0.0422],
        [0.5, -0.0015, 0.0412, 0.0268, 0.034], [0.68, -0.0044, 0.0365, 0.026, 0.0262], [0.84, -0.0074, 0.032, 0.0242, 0.0238],
        [0.91, -0.0089, 0.0292, 0.023, 0.0232], [0.955, -0.0096, 0.0258, 0.0215, 0.0222], [0.982, -0.0104, 0.0215, 0.018, 0.0196],
        [0.996, -0.0104, 0.0135, 0.0118, 0.0135], [1, -0.0104, 0.005, 0.004, 0.0055]],
    },
    // Carnotaurus' famously shallow, slender lower jaw (about a third of the
    // skull's depth), with a small chin that stops short of the snout tip.
    jaw: { hinge: 0.1, rows: [[0.02, 0.0037, 0.0222, 0.76], [0.12, 0.0037, 0.0222, 0.78], [0.3, 0.0037, 0.02, 0.79], [0.5, 0.003, 0.0178, 0.79],
      [0.7, 0.003, 0.0155, 0.79], [0.84, 0.003, 0.0141, 0.78], [0.9, 0.0022, 0.0118, 0.75], [0.935, 0.0022, 0.0089, 0.66], [0.95, 0.0015, 0.0044, 0.45]] },
    joints: { tail1: 6.4, pelvis: 7.1, torso: 10, neck: [11, 12, 13] },
    tailFr: [0.09, 0.2, 0.33, 0.48, 0.64, 0.81],
    segs: 26, rings: 80,
    // Long muscular legs: a strong thigh blending into the hip, a slender but
    // muscled shin and a long metatarsus.
    // Digitigrade zig-zag, femur about the tibia, a long metatarsus.
    leg: { hx: 0.038, hy: 0.382, hz: -0.045, splay: 0.01, fem: 0.18, tib: 0.19, met: 0.115, aF: 0.55, aT: 0.82, aM: 0.38,
      r: [0.06, 0.026, 0.032, 0.016, 0.013, 0.016], toe: 0.054, toeR: 0.0125,
      // Heavy, muscular thighs (~30% thicker) and a ~15% thicker shin.
      prof: [[0.034, 0.062, 0.07], [0.039, 0.075, 0.096], [0.042, 0.065, 0.083], [0.038, 0.042, 0.047],
        [0.042, 0.038, 0.06], [0.019, 0.019, 0.02], [0.017, 0.012, 0.012], [0.019, 0.017, 0.015]] },
    // Tiny but visible arms: a stubby upper arm and forearm standing out and
    // down from the lower chest, small fingers.
    arm: { s: [0.05, 0.352, 0.158], e: [0.068, 0.336, 0.152], w: [0.073, 0.324, 0.161], h: [0.073, 0.318, 0.168],
      r: [0.0085, 0.0065, 0.005, 0.0036], fingers: 4, fLen: 0.0052, fR: 0.002 },
    eye: { u: 0.4, th: 0.4, r: 0.008, fwd: 0.25 },
    // Smaller, flattened blade teeth.
    teeth: [11, 10.04, 0.0092], beak: 2, beakJaw: 2, fang: { r: 1.1, front: 0.9, flat: 0.55 },
    // The thigh's outer bulge is carried by the trunk (no tube rim showing).
    hip: { A: 0.028, back: 0.2, front: 0.15, h: 0.17, w: 0.5 },
    shoulder: { A: 0.008, back: 0.045, front: 0.04, h: 0.045, w: 0.28 },
  },
  // Protoceratops: quadruped, hips higher than shoulders, a deep flat tail
  // curling up, a big low head with a hooked beak and a scalloped frill.
  r: {
    body: [
      // The tail (~0.36 TL): it hangs from the hips and tapers down toward
      // the ground; tall neural spines make a sail-like ridge (nt < 2), ~2x
      // taller than wide and flattened side to side.
      st(0.11, -0.49, 0.003, 0.003, 0.003, 1.8), st(0.128, -0.472, 0.016, 0.015, 0.008, 1.8),
      st(0.158, -0.44, 0.034, 0.03, 0.014, 1.8), st(0.197, -0.392, 0.055, 0.047, 0.022, 1.8),
      st(0.25, -0.345, 0.076, 0.066, 0.032, 1.85), st(0.31, -0.248, 0.095, 0.085, 0.054, 1.9),
      // A gentle arch, highest over the hips; the chest is deep and the belly
      // hangs between the legs, well clear of the ground.
      // A deep barrel (depth ~1.3x width). From above a pear: widest over
      // the belly and hips, narrowing to the shoulders; a deep, rounded chest.
      st(0.345, -0.15, 0.102, 0.11, 0.094), st(0.338, -0.08, 0.104, 0.136, 0.112),
      st(0.32, -0.005, 0.098, 0.148, 0.112), st(0.298, 0.065, 0.09, 0.142, 0.1, 2, 2.15),
      st(0.272, 0.125, 0.08, 0.115, 0.084, 2, 2.3), st(0.264, 0.17, 0.072, 0.088, 0.074, 2, 2.1, 1.6),
      // The neck carries the head out at about shoulder height.
      st(0.262, 0.203, 0.066, 0.074, 0.069, 2, 2, 1.8),
    ],
    skull: {
      // Long and boxy (eye to beak tip ~1.1x the head's height at the eye),
      // a tall, deep snout with a convex "Roman nose" bulge curving down to a
      // short beak whose tip projects a little below the lower jaw; the face
      // broad and blunt in front. The snout is carried at about elbow height,
      // the skull top near the shoulder line.
      y: 0.27, z: 0.226, len: 0.25, pitch: 0.17, nt: 2.3, nb: 2.2,
      rows: [[0, 0, 0.062, 0.056, 0.066], [0.14, 0.002, 0.068, 0.06, 0.074], [0.3, 0.003, 0.068, 0.058, 0.066],
        [0.46, 0.001, 0.064, 0.053, 0.058], [0.62, -0.003, 0.062, 0.048, 0.053], [0.74, -0.008, 0.062, 0.044, 0.05],
        [0.84, -0.015, 0.053, 0.041, 0.045], [0.92, -0.026, 0.038, 0.04, 0.037], [0.97, -0.042, 0.022, 0.032, 0.024],
        [1, -0.064, 0.006, 0.008, 0.005]],
    },
    // A deep, heavy lower jaw; the long mouth line runs back and up to a deep
    // corner under the eye.
    jaw: { hinge: 0.12, rows: [[0.04, 0.006, 0.016, 0.6], [0.12, 0.006, 0.032, 0.7], [0.3, 0.006, 0.042, 0.74], [0.5, 0.006, 0.041, 0.72],
      [0.66, 0.005, 0.035, 0.7], [0.78, 0.004, 0.027, 0.66], [0.87, 0.003, 0.017, 0.56], [0.92, 0.002, 0.008, 0.44]] },
    joints: { tail1: 5.4, pelvis: 6.1, torso: 9.6, neck: [10.5, 11.3, 12] },
    tailFr: [0.12, 0.25, 0.39, 0.54, 0.7, 0.85],
    // Dense enough for the skin folds on the neck, armpits and flanks.
    segs: 40, rings: 160,
    // Columnar hind legs, the knee only slightly bent (femur ~13° forward,
    // tibia ~15° back, a short metatarsus ~29° forward): the hips stand
    // high, the legs come straight down under the body.
    leg: { hx: 0.054, hy: 0.31, hz: -0.15, splay: 0.004, fem: 0.11, tib: 0.118, met: 0.05, aF: 0.22, aT: 0.26, aM: 0.5,
      r: [0.062, 0.042, 0.044, 0.033, 0.031, 0.033], toe: 0.05, toeR: 0.0115,
      // [side, front, back] radii: a heavy thigh (the mass behind the femur)
      // blending into the flank, a sturdy shin with a calf, a thick ankle.
      prof: [[0.052, 0.052, 0.064], [0.067, 0.069, 0.083], [0.061, 0.061, 0.064], [0.054, 0.054, 0.053],
        [0.05, 0.046, 0.052], [0.041, 0.038, 0.037], [0.036, 0.033, 0.03], [0.029, 0.026, 0.022]] },
    // Sturdy, semi-erect forelimbs: the elbows a little out, the forearms
    // down, the hands under the shoulders.
    // The elbow turned a little outward, the forearm angled forward.
    arm: { s: [0.072, 0.215, 0.105], e: [0.108, 0.132, 0.084], w: [0.094, 0.05, 0.112], h: [0.09, 0.017, 0.128],
      r: [0.052, 0.039, 0.033, 0.029], fingers: 4, fLen: 0.036, fR: 0.0092 },
    // Set high under a heavy brow, a gap of skull between it and the frill.
    eye: { u: 0.36, th: 0.72, r: 0.014, fwd: 0.12 },
    teeth: null, beak: 0.89, beakJaw: 0.86,
    // Centred a little below the hip joint, so the flank drapes over the top
    // of the thigh instead of the thigh poking out under the belly.
    hip: { A: 0.042, back: 0.17, front: 0.09, h: 0.17, w: 0.6 },
    shoulder: { A: 0.022, back: 0.08, front: 0.055, h: 0.1, w: 0.45 },
  },
  // Velociraptor: a straight stiff tail, long low narrow skull with a
  // slightly concave snout, folded feathered arms and a raised sickle claw.
  n: {
    body: [
      // A very long, stiff tail (~0.52 of the length).
      // The base is ~0.5 of the trunk depth, tapering fast over the first
      // quarter into a thin, straight rod.
      st(0.236, -0.624, 0.002, 0.002, 0.002, 1.8), st(0.242, -0.555, 0.0072, 0.0068, 0.0064, 1.8),
      st(0.25, -0.462, 0.0105, 0.0098, 0.0092, 1.8), st(0.257, -0.359, 0.0145, 0.0138, 0.013, 1.85),
      st(0.263, -0.255, 0.0195, 0.019, 0.017, 1.85), st(0.27, -0.16, 0.027, 0.027, 0.025, 1.9),
      // A narrow, deep ribcage (width ~0.7 of depth).
      st(0.272, -0.09, 0.038, 0.048, 0.036), st(0.272, -0.025, 0.04, 0.064, 0.038),
      st(0.272, 0.04, 0.038, 0.072, 0.038), st(0.276, 0.095, 0.036, 0.062, 0.035),
      // A slender neck (~1.1 skull lengths) in an S: forward, then rising
      // steeply, the head held level.
      st(0.29, 0.132, 0.03, 0.04, 0.033), st(0.315, 0.152, 0.025, 0.029, 0.026),
      // As deep as the back of the skull where it joins the head.
      st(0.346, 0.158, 0.021, 0.031, 0.021), st(0.376, 0.168, 0.02, 0.034, 0.02),
    ],
    skull: {
      // Laterally compressed snout: taller than wide (inverted-U section,
      // flat sides), a slight dish ahead of the eyes, a narrow rounded tip.
      // A raptor wedge: wide cheeks and temples behind, a shorter snout
      // tapering to a narrow nose (eye ~60% of the way to the tip).
      // Short, deep head (velociraptor-head-34.jpg): L (tip to jaw joint) to
      // total height ~2 at the back; a blunt, deep snout with a broad U tip;
      // a gently convex top line; the cranium lower, the lower jaw deep.
      y: 0.396, z: 0.192, len: 0.102, pitch: 0.08, nt: 1.9, nb: 2.8,
      rows: [[0, 0.001, 0.024, 0.029, 0.024], [0.14, 0.002, 0.027, 0.019, 0.026], [0.3, 0.002, 0.026, 0.016, 0.026],
        [0.45, 0, 0.0225, 0.014, 0.021], [0.6, -0.001, 0.017, 0.011, 0.015], [0.74, -0.002, 0.015, 0.0098, 0.0132],
        [0.87, -0.003, 0.0135, 0.0088, 0.0115], [0.95, -0.0036, 0.0112, 0.0074, 0.0088], [0.99, -0.004, 0.0072, 0.0048, 0.0058],
        [1, -0.004, 0.0026, 0.0018, 0.0022]],
    },
    // A deep lower jaw (~0.45 of the head height at the back, ~0.4 mid-row),
    // nearly as long as the upper jaw.
    jaw: { hinge: 0.1, rows: [[0.02, 0.003, 0.004, 0.66], [0.12, 0.003, 0.0135, 0.8], [0.2, 0.003, 0.0158, 0.83], [0.3, 0.003, 0.0155, 0.84], [0.5, 0.003, 0.0135, 0.84],
      [0.7, 0.003, 0.012, 0.84], [0.88, 0.0025, 0.0098, 0.82], [0.96, 0.002, 0.0075, 0.76], [0.99, 0.0015, 0.0045, 0.6]] },
    joints: { tail1: 5.5, pelvis: 6.1, torso: 9, neck: [10.2, 11.4, 12.7] },
    tailFr: [0.07, 0.15, 0.24, 0.35, 0.5, 0.72],
    segs: 22, rings: 76,
    leg: { hx: 0.03, hy: 0.255, hz: -0.07, splay: 0.008, fem: 0.12, tib: 0.144, met: 0.07, aF: 0.5, aT: 0.68, aM: 0.38,
      r: [0.036, 0.013, 0.016, 0.009, 0.008, 0.009], toe: 0.036, toeR: 0.0065 },
    // Long arms (~0.62 of the hind limb with the hand; radius ~0.8 humerus).
    arm: { s: [0.032, 0.258, 0.092], e: [0.048, 0.202, 0.053], w: [0.05, 0.171, 0.102], h: [0.05, 0.158, 0.124],
      r: [0.013, 0.0095, 0.0068, 0.0052], fingers: 3, fLen: 0.024, fR: 0.0032 },
    eye: { u: 0.32, th: 0.5, r: 0.0078, fwd: 0.3 },
    teeth: [13, 12, 0.0068], beak: 2, beakJaw: 2,
    hip: { A: 0.018, back: 0.11, front: 0.045, h: 0.05, w: 0.55 },
    shoulder: { A: 0.006, back: 0.03, front: 0.03, h: 0.025, w: 0.25 },
  },
  // Microraptor (M. gui): small and light. Proportions from the research
  // sheet: skull ~0.8 femur, a short trunk (~1.5 skull), neck ~1.3 skull,
  // tail ~0.6 of the total, femur : tibia : metatarsus 1 : 1.3 : 0.7, and
  // very long arms (~(femur + tibia)) folded along the flank. Four wings
  // (long feathers down the metatarsus), a fan on the tail's last third.
  p: {
    body: [
      // Proportions measured off the sculpted Velociraptor (knight.glb), in
      // hip heights H (H = 0.13): trunk ~0.7 H deep and ~0.6 H wide, the
      // shoulders ~0.55 H ahead of the hip, a short strong S-neck with the
      // head ~0.6 H above the hip. The level tail is shortened for the board
      // (the 1.7x pawn stays within ~1.5 squares).
      st(0.142, -0.243, 0.002, 0.002, 0.002), st(0.142, -0.229, 0.005, 0.005, 0.0045),
      st(0.141, -0.207, 0.0085, 0.0085, 0.007), st(0.14, -0.18, 0.013, 0.0135, 0.0105),
      st(0.139, -0.15, 0.019, 0.022, 0.016), st(0.138, -0.112, 0.025, 0.033, 0.023),
      st(0.138, -0.072, 0.03, 0.048, 0.031), st(0.139, -0.03, 0.032, 0.06, 0.036),
      st(0.141, 0.01, 0.031, 0.062, 0.037), st(0.146, 0.042, 0.028, 0.052, 0.034),
      st(0.158, 0.066, 0.022, 0.032, 0.023), st(0.174, 0.082, 0.018, 0.022, 0.018),
      st(0.19, 0.094, 0.0155, 0.017, 0.015), st(0.203, 0.104, 0.0145, 0.015, 0.0135),
    ],
    skull: {
      // A small dromaeosaur skull, shorter-snouted than the Velociraptor's:
      // as tall as wide at the back, taller than wide all along the snout
      // (no flat wedge), a straight-to-convex top line, a big high eye.
      y: 0.212, z: 0.12, len: 0.062, pitch: 0.1, nt: 1.9, nb: 2.8,
      rows: [[0, 0, 0.0143, 0.00968, 0.01166], [0.18, 0.00055, 0.01452, 0.00935, 0.01188], [0.4, 0, 0.01342, 0.00814, 0.01023],
        [0.55, -0.0011, 0.01298, 0.00748, 0.00748], [0.68, -0.00198, 0.01166, 0.0066, 0.0055], [0.81, -0.00264, 0.01001, 0.0055, 0.00451],
        [0.91, -0.0033, 0.00792, 0.00429, 0.00363], [0.97, -0.0033, 0.0055, 0.00308, 0.00275], [1, -0.0033, 0.0011, 0.00088, 0.00088]],
    },
    jaw: { hinge: 0.1, rows: [[0.02, 0.00187, 0.00704, 0.7], [0.12, 0.00187, 0.00847, 0.74], [0.3, 0.00187, 0.00836, 0.74], [0.5, 0.00187, 0.0066, 0.74],
      [0.7, 0.00187, 0.00517, 0.74], [0.88, 0.00187, 0.00429, 0.72], [0.96, 0.00099, 0.00286, 0.64], [0.99, 0.00099, 0.0011, 0.46]] },
    // Tail1 a little further back: a longer hips segment, so the tail base blends wider.
    joints: { tail1: 5.0, pelvis: 6.5, torso: 8.85, neck: [9.9, 11, 12.1] },
    // Even segments on the short tail: a short first one bends the base sharply.
    tailFr: [0.16, 0.31, 0.46, 0.6, 0.74, 0.87],
    segs: 20, rings: 70,
    // Digitigrade zig-zag: femur ~26° forward of vertical, tibia ~34° back,
    // metatarsus ~26° from vertical. A slim drumstick thigh (the feather coat
    // adds the bulk), a slim shin with the calf behind, a thin metatarsus.
    // As knight.glb: femur : tibia : metatarsus ~1 : 1.18 : 0.97, a deep
    // crouch (knee forward and out, tibia ~40° back, a sloping metatarsus).
    // The thigh is a heavy drumstick ~0.4 H wide and ~0.7 H deep blending
    // into the flank; only the shin and metatarsus are slim.
    leg: { hx: 0.02, hy: 0.13, hz: -0.035, splay: 0.01, fem: 0.085, tib: 0.1, met: 0.082, aF: 0.35, aT: 0.75, aM: 0.6,
      r: [0.022, 0.009, 0.01, 0.006, 0.005, 0.006], toe: 0.032, toeR: 0.0055,
      prof: [[0.022, 0.028, 0.036], [0.026, 0.032, 0.045], [0.024, 0.026, 0.034], [0.013, 0.013, 0.016],
        [0.012, 0.011, 0.018], [0.0085, 0.0085, 0.0085], [0.0065, 0.0055, 0.006], [0.0075, 0.007, 0.0065]] },
    // Folded like a bird's wing: the humerus back and down along the flank,
    // the forearm forward, the hand folded back along it.
    // Tucked against the flank (elbow and wrist just outside the trunk), so the fold does not splay.
    arm: { s: [0.026, 0.142, 0.05], e: [0.043, 0.115, 0.012], w: [0.043, 0.112, 0.062], h: [0.045, 0.1, 0.036],
      r: [0.009, 0.0065, 0.005, 0.004], fingers: 3, fLen: 0.03, fR: 0.0019 },
    eye: { u: 0.4, th: 0.5, r: 0.0068, fwd: 0.2 },
    teeth: [12, 11, 0.0042], beak: 2, beakJaw: 2,
    // The thigh carries only the flank, not the top of the tail base.
    hip: { A: 0.008, back: 0.05, front: 0.03, h: 0.026, w: 0.25 },
    // Pectoral mass where the arm meets the chest.
    shoulder: { A: 0.006, back: 0.02, front: 0.024, h: 0.02, w: 0.25 },
  },
  // Oviraptorid (Citipati look): a long gently S-curved neck (~2.7 skull
  // lengths), a short deep toothless head with a tall thin casque crest and
  // a down-turned beak, long folded feathered arms, a short tail ending in a
  // feather fan, femur : tibia : metatarsus 1 : 1.2 : 0.55.
  b: {
    body: [
      // The trunk deeper than wide (depth : width ~1.3).
      st(0.362, -0.39, 0.002, 0.002, 0.002), st(0.36, -0.355, 0.007, 0.007, 0.007),
      st(0.358, -0.31, 0.012, 0.012, 0.011), st(0.356, -0.26, 0.017, 0.018, 0.015),
      st(0.353, -0.205, 0.026, 0.033, 0.025), st(0.35, -0.15, 0.036, 0.048, 0.038),
      st(0.342, -0.085, 0.041, 0.068, 0.046), st(0.338, -0.025, 0.047, 0.098, 0.06),
      st(0.34, 0.035, 0.047, 0.106, 0.062), st(0.353, 0.08, 0.043, 0.086, 0.053),
      // The neck: thick and muscular where it leaves the deep, round
      // (cassowary-like) chest, rising forward, then bending forward again
      // under the head; shorter than before (~0.55 H).
      st(0.373, 0.116, 0.037, 0.056, 0.04), st(0.405, 0.146, 0.031, 0.041, 0.032),
      st(0.438, 0.168, 0.028, 0.034, 0.028), st(0.469, 0.186, 0.026, 0.03, 0.025),
      st(0.496, 0.202, 0.025, 0.027, 0.024), st(0.518, 0.218, 0.024, 0.026, 0.023),
    ],
    skull: {
      // Short and deep (length : height with the jaw ~1 : 0.8), widest at
      // the back (~0.5 L), narrowing to a deep parrot beak whose tip hooks
      // down. The crest is sculpted on top (sculpt, R === "b").
      y: 0.535, z: 0.238, len: 0.093, pitch: 0.04, nt: 2.1, nb: 2.2,
      rows: [[0, 0.002, 0.023, 0.017, 0.022], [0.15, 0.003, 0.025, 0.016, 0.0225], [0.32, 0.004, 0.026, 0.015, 0.0205],
        [0.5, 0.003, 0.026, 0.015, 0.0175], [0.66, 0.001, 0.025, 0.016, 0.0132], [0.8, -0.004, 0.021, 0.015, 0.0098],
        [0.9, -0.008, 0.0145, 0.011, 0.0072], [0.97, -0.013, 0.0075, 0.006, 0.0045], [1, -0.017, 0.0015, 0.0015, 0.0015]],
    },
    // A deep, robust lower jaw (about as deep as the upper beak), running out
    // under the beak to its tip, the front turned down.
    jaw: { hinge: 0.14, rows: [[0.04, 0.006, 0.022, 0.84], [0.2, 0.006, 0.031, 0.86], [0.4, 0.006, 0.035, 0.86], [0.6, 0.006, 0.034, 0.84],
      [0.76, 0.005, 0.03, 0.8], [0.88, 0.004, 0.025, 0.74], [0.96, 0.003, 0.017, 0.62], [1, 0.002, 0.008, 0.46]] },
    joints: { tail1: 5.5, pelvis: 6.1, torso: 8.8, neck: [10.3, 12, 14] },
    tailFr: [0.1, 0.21, 0.34, 0.48, 0.64, 0.82],
    // 28 segments put a ring vertex on the top midline for the thin crest;
    // 90 rings, denser over the beak (skullSt), so the beak is not faceted.
    segs: 28, rings: 90,
    // Zig-zag: femur ~26° forward, tibia ~34° back, metatarsus ~23° from
    // vertical. A lean drumstick thigh blending into the flank (not a fat
    // tube), a calf behind the upper shin, a long slim metatarsus.
    leg: { hx: 0.042, hy: 0.322, hz: -0.07, splay: 0.024, fem: 0.15, tib: 0.18, met: 0.0825, aF: 0.56, aT: 0.72, aM: 0.36,
      r: [0.026, 0.013, 0.014, 0.0085, 0.0075, 0.011], toe: 0.072, toeR: 0.009,
      // A drumstick thigh, the mass behind the femur (the hamstring and
      // caudofemoral sweep), over a slim shin and metatarsus.
      prof: [[0.034, 0.036, 0.046], [0.042, 0.04, 0.06], [0.038, 0.034, 0.056], [0.019, 0.019, 0.021],
        [0.019, 0.018, 0.028], [0.014, 0.014, 0.014], [0.012, 0.0105, 0.0105], [0.0135, 0.012, 0.011]] },
    // Long arms, folded against the lower flank: the humerus back and a
    // little down, the forearm forward along the flank, the hand (~0.9 of the
    // forearm) held down in front of the wing, palm toward the chest.
    arm: { s: [0.046, 0.322, 0.094], e: [0.066, 0.282, 0.022], w: [0.072, 0.27, 0.09], h: [0.07, 0.249, 0.059],
      r: [0.011, 0.008, 0.0065, 0.0052], fingers: 3, fLen: 0.036, fR: 0.0036 },
    eye: { u: 0.45, th: 0.38, r: 0.0095, fwd: 0.15 },
    teeth: null, beak: 0.8, beakJaw: 0.74,
    // The thigh carries only the flank, not the top of the tail base.
    hip: { A: 0.002, back: 0.06, front: 0.05, h: 0.05, w: 0.25 },
    shoulder: { A: 0.007, back: 0.03, front: 0.036, h: 0.032, w: 0.25 },
  },
};

// Vertex tags: what a hide vertex is made of.
const HIDE = 0, FACE = 1, FOOT = 2, KERATIN = 3, TEETH = 4, MOUTH = 5, TONGUE = 6, EYE = 7, FRILL = 8, CASQUE = 9;
const PARTS: DinoPart[] = ["body", "neck", "head", "tail", "arm", "leg", "foot", "frill", "casque"];
const BODY = 0, NECK = 1, HEAD = 2, TAIL = 3, ARM = 4, LEG = 5, FOOTP = 6, FRILLP = 7, CASQUEP = 8;
// Per tag:            hide  face  foot  keratin teeth mouth tongue eye  frill casque
// The casque tag is .762, next to the face's .74: the tag is read per pixel,
// and a triangle from face skin to a casque at .4 crossed the foot (.72) and
// keratin (.52) tags, drawing stripes along the crest's base (dinoMarkings
// also keeps the feather rows off the pixels between .74 and .762).
const ROUGH = /* gloss */ [0.8, 0.74, 0.72, 0.52, 0.35, 0.25, 0.25, 0.05, 0.78, 0.762];
const DETAIL = [1, 0.9, 1, 0, 0, 0, 0, 0, 1, 0.25];

/** How much larger the dinosaurs stand on the board than a one-square fit. */
export const BOARD_GROWTH = 1.3;
/** Every rank grows a further 50% on top of that, at the user's request, so the king and queen stay the tallest. */
export const RANK_GROWTH = 1.5;
/** The pawn grows a further 70% on top of that, at the user's request. */
export const PAWN_GROWTH = 1.7;

export function dinosaurFigure(side: Faction, rank: PieceKind) {
  const R = rank as DinoRank, sideKey: DinoSide = side === "b" ? "b" : "w";
  const S = SPECS[R];
  const pal = dinoPalette(R, sideKey);
  // The Velociraptor (n) is scaly; Microraptor (p) and Oviraptor (b) keep feathers.
  const quad = R === "r", feathered = R === "p" || R === "b";
  const scene = new T.Group();
  scene.userData.integratedEquipment = true;

  // ---------------------------------------------------------------- bones
  const bones: T.Bone[] = [], bindAt: Vec[] = [];
  const joint = (name: string, parent: number, at: Vec) => {
    const b = new T.Bone();
    b.name = name;
    b.position.copy(at);
    if (parent >= 0) {
      b.position.sub(bindAt[parent]);
      bones[parent].add(b);
    }
    bindAt.push(at.clone());
    return bones.push(b) - 1;
  };

  // ---------------------------------------------------------------- trunk curve
  const sk = S.skull;
  const fwd = new V(0, -sin(sk.pitch), cos(sk.pitch)), raise = new V(0, cos(sk.pitch), sin(sk.pitch));
  const skullSt = sk.rows.map(([u, dy, t, b, w]) => {
    const c = new V(0, sk.y, sk.z).addScaledVector(fwd, sk.len * u).addScaledVector(raise, dy);
    // The bishop's beak: rings about twice as dense (its flat facets showed).
    return st(c.y, c.z, t, b, w, sk.nt, sk.nb, R === "b" ? lerp(2.2, 4.4, ss(0.55, 0.85, u)) : 2.2);
  });
  const sp = spine([...S.body, ...skullSt]);
  const head0 = S.body.length;
  const rowU = sk.rows.map((r) => r[0]);
  const sOcc = sp.sAt(head0);
  const uOfParam = (param: number) => (param < head0 ? -1 : cat(rowU, param - head0));
  const paramOfU = (u: number) => head0 + indexOf(rowU, clamp(u, 0, 1));
  const skullAt = (u: number) => sp.frame(sp.sAt(paramOfU(u)));

  const J = S.joints;
  const sT1 = sp.sAt(J.tail1), sP = sp.sAt(J.pelvis), sTo = sp.sAt(J.torso);
  const sN = J.neck.map((q) => sp.sAt(q));
  const hips = joint("Hips", -1, new V());
  const spineB = joint("Spine", hips, sp.point(sP));
  const torso = joint("Torso", spineB, sp.point(sTo));
  const neck1 = joint("Neck1", torso, sp.point(sN[0]));
  const neck2 = joint("Neck2", neck1, sp.point(sN[1]));
  const neck3 = joint("Neck3", neck2, sp.point(sN[2]));
  const head = joint("Head", neck3, sp.point(sOcc));
  const hingeF = skullAt(S.jaw.hinge);
  const jaw = joint("Jaw", head, hingeF.C.clone().addScaledVector(hingeF.U, -hingeF.b * 0.7));
  const sTail = [sT1, ...S.tailFr.map((f) => sT1 * (1 - f))];
  const tails: number[] = [];
  sTail.forEach((s, i) => tails.push(joint("Tail" + (i + 1), i ? tails[i - 1] : hips, sp.point(s))));
  // The hips carry the pelvis between the tail and the hip joint; Spine the
  // belly up to the chest.
  const trunkRegs = chain([
    // The tail blends over a whole neighbouring segment, so every vertex
    // follows two or three bones and the tail bends as one smooth curve.
    ...tails.map((bone, i) => ({ bone, a: i === 6 ? 0 : sTail[i + 1], b: sTail[i], soft: 1 })).reverse(),
    { bone: hips, a: sT1, b: sP }, { bone: spineB, a: sP, b: sTo }, { bone: torso, a: sTo, b: sN[0] },
    { bone: neck1, a: sN[0], b: sN[1] }, { bone: neck2, a: sN[1], b: sN[2] }, { bone: neck3, a: sN[2], b: sOcc },
    { bone: head, a: sOcc, b: sp.L },
    // Pawn and bishop: wider joint blends (tail base, hips, neck) against stretch.
  ], feathered ? 0.95 : 0.6);

  // Hind legs: lengths scaled so the ball of the foot rests on the ground.
  const legs = [1, -1].map((σ) => {
    const L = S.leg, suffix = σ > 0 ? "L" : "R";
    const k = (L.hy - L.r[5]) / (L.fem * cos(L.aF) + L.tib * cos(L.aT) + L.met * cos(L.aM));
    const H = new V(σ * L.hx, L.hy, L.hz);
    const K = H.clone().add(new V(σ * L.splay, -L.fem * k * cos(L.aF), L.fem * k * sin(L.aF)));
    const A = K.clone().add(new V(-σ * L.splay * 0.3, -L.tib * k * cos(L.aT), -L.tib * k * sin(L.aT)));
    const B = A.clone().add(new V(-σ * L.splay * 0.2, -L.met * k * cos(L.aM), L.met * k * sin(L.aM)));
    const thigh = joint("Thigh" + suffix, hips, H);
    const knee = joint("Shin" + suffix, thigh, K);
    const foot = joint("Meta" + suffix, knee, A);
    const toe = joint("Toe" + suffix, foot, B);
    return { σ, suffix, H, K, A, B, thigh, knee, foot, toe };
  });
  const arms = [1, -1].map((σ) => {
    const D = S.arm, suffix = σ > 0 ? "L" : "R";
    const m = (q: P3) => new V(σ * q[0], q[1], q[2]);
    const Sh = m(D.s), E = m(D.e), W = m(D.w), Hn = m(D.h);
    const arm = joint("UpperArm" + suffix, torso, Sh);
    const elbow = joint("Forearm" + suffix, arm, E);
    const wrist = joint("Hand" + suffix, elbow, W);
    return { σ, suffix, Sh, E, W, Hn, arm, elbow, wrist };
  });

  // ---------------------------------------------------------------- hide store
  const pos: number[] = [], ids: number[] = [], wts: number[] = [], tag: number[] = [], part: number[] = [];
  const aux: number[] = [], km: number[] = [], fm: number[] = [], ao: number[] = [], crease: number[] = [], fuzz: number[] = [], index: number[] = [];
  const add = (q: Vec, skin: Skin, t: number, pt: number, o: { aux?: number; ao?: number; crease?: number; fuzz?: number; km?: number; fm?: number } = {}) => {
    pos.push(q.x, q.y, q.z);
    ids.push(...skin[0]);
    wts.push(...skin[1]);
    tag.push(t);
    part.push(pt);
    aux.push(o.aux ?? 0);
    km.push(o.km ?? 1);
    fm.push(o.fm ?? 0);
    ao.push(o.ao ?? 1);
    crease.push(o.crease ?? 0);
    fuzz.push(o.fuzz ?? 0);
    return pos.length / 3 - 1;
  };
  /** Stitch rows of vertex indices into quads (rings close on themselves). */
  const grid = (rows: number[][], closed: boolean, flip = false) => {
    for (let i = 0; i + 1 < rows.length; i++) {
      const a = rows[i], b = rows[i + 1], n = a.length;
      for (let j = 0; j < (closed ? n : n - 1); j++) {
        const j1 = (j + 1) % n;
        if (flip) index.push(a[j], b[j], a[j1], a[j1], b[j], b[j1]);
        else index.push(a[j], a[j1], b[j], a[j1], b[j1], b[j]);
      }
    }
  };
  const p = new V(), n = new V();
  const tube = (sects: Sect[], segs: number, vert: (i: number, j: number, q: Vec, nrm: Vec, th: number) => number) => {
    const rows = sects.map((f, i) => {
      const row: number[] = [];
      for (let j = 0; j < segs; j++) {
        const th = (2 * PI * j) / segs;
        sectPoint(f, th, p, n);
        row.push(vert(i, j, p, n, th));
      }
      return row;
    });
    grid(rows, true);
    return rows;
  };

  /** Close an open end ring with a fan to a tip vertex (copying the ring's first vertex). */
  const capEnd = (row: number[], tip: Vec, start: boolean) => {
    const v0 = row[0];
    const skin: Skin = [ids.slice(v0 * 4, v0 * 4 + 4), wts.slice(v0 * 4, v0 * 4 + 4)];
    const c = add(tip, skin, tag[v0], part[v0], { aux: aux[v0], ao: ao[v0], km: km[v0], fm: fm[v0], fuzz: fuzz[v0] });
    for (let j = 0; j < row.length; j++) {
      const a = row[j], b = row[(j + 1) % row.length];
      if (start) index.push(b, a, c); else index.push(a, b, c);
    }
  };

  // ---------------------------------------------------------------- trunk
  const bulges = [
    ...legs.map((l) => ({ ...S.hip, c: l.H.clone().setY(l.H.y + S.hip.h * (quad ? -0.15 : 0.3)), σ: l.σ, bone: l.thigh })),
    ...arms.map((a) => ({ ...S.shoulder, c: a.Sh.clone().setY(a.Sh.y + S.shoulder.h * 0.2), σ: a.σ, bone: a.arm })),
  ];
  const lateral = new V();
  const LIP = 0.32;
  const lipAt = (u: number) => ss(S.jaw.hinge + 0.02, S.jaw.hinge + 0.16, u) * (1 - 0.3 * ss(0.94, 1, u));
  /** Bishop: the casque crest's height profile along the skull (0..1). */
  const crestB = (u: number) => ss(0.2, 0.5, u) * ss(0.87, 0.6, u);
  const sculpt = (q: Vec, nrm: Vec, u: number, th: number, f: Sect) => {
    if (u < 0) return;
    const s = sin(th), c = abs(cos(th));
    // Lips: the lower edge of the upper jaw folds down over the tooth roots
    // and the top of the lower jaw.
    {
      // Round the snout tip the lip runs across the front as well.
      const lipBand = lerp(bell((s + 0.62) / 0.36), max(bell((s + 0.62) / 0.36), ss(-0.4, -0.85, s)), ss(0.72, 0.88, u));
      const lip = lipAt(u) * lipBand * (S.teeth ? 1 : 0.6);
      // King: a thinner lip mid-row (the middle tooth tips show with the mouth
      // shut) and less of a pad across the snout tip.
      const lipK = R === "n" || R === "p" ? 1.45 : R === "k" ? 1 - 0.16 * ss(0.36, 0.48, u) * ss(0.86, 0.76, u) - 0.45 * ss(0.84, 0.97, u) : 1, tipK = lipK > 1 ? 1 - 0.75 * ss(0.8, 0.97, u) : 1;
      q.addScaledVector(f.U, -f.b * LIP * lipK * lip * tipK).addScaledVector(f.X, sign(cos(th)) * f.w * 0.05 * lip);
      // Raptors: a bead of larger lip scales along the edge of the lip.
      if (lipK > 1) q.addScaledVector(nrm, f.w * 0.07 * lipAt(u) * bell((s + 0.66) / 0.14));
    }
    if (R === "k") {
      // Brow ridges over the eyes, a rough nasal ridge, broad jaw muscles.
      const brow = bell((u - 0.31) / 0.11) * bell((s - 0.7) / 0.24);
      q.addScaledVector(nrm, 0.008 * brow).addScaledVector(f.U, 0.007 * brow);
      // The postorbital boss behind the eye and the jugal cheek under it.
      q.addScaledVector(nrm, 0.008 * bell((u - 0.19) / 0.08) * bell((s - 0.74) / 0.2));
      q.addScaledVector(nrm, 0.015 * bell((u - 0.15) / 0.12) * bell((s - 0.05) / 0.45) * c);
      // The lacrimal boss in front of and above the eye, a hollow on the snout side ahead of it.
      q.addScaledVector(nrm, 0.006 * bell((u - 0.35) / 0.06) * bell((s - 0.86) / 0.12));
      q.addScaledVector(nrm, -0.006 * bell((u - 0.47) / 0.09) * bell((s - 0.25) / 0.3) * c);
      q.addScaledVector(nrm, 0.0018 * ss(0.75, 0.95, s) * ss(0.35, 0.5, u) * (1 + sin(u * 70)));
      // A low nasal ridge down the snout; the nostrils as separate hollows at the sides of the tip.
      q.addScaledVector(f.U, 0.0022 * bell(c / 0.12) * ss(0.9, 1, s) * ss(0.38, 0.55, u) * ss(1, 0.9, u));
      q.addScaledVector(nrm, -0.0035 * bell((u - 0.93) / 0.03) * bell((s - 0.45) / 0.2) * c);
      // Flat, slightly concave snout sides under the rounded top.
      q.addScaledVector(nrm, -0.0055 * bell((s - 0.1) / 0.4) * c * ss(0.45, 0.62, u) * ss(1, 0.9, u));
      q.addScaledVector(nrm, 0.009 * bell((u - 0.05) / 0.1) * bell(s / 0.7) * c);
    } else if (R === "q") {
      // A heavy brow over the small eye, bosses the horns grow from, broad
      // jaw muscles behind the eye.
      q.addScaledVector(nrm, 0.008 * bell((u - 0.42) / 0.12) * bell((s - 0.62) / 0.14));
      q.addScaledVector(nrm, 0.004 * bell((u - 0.34) / 0.12) * bell((s - 0.8) / 0.2));
      // A defined jaw muscle at the back, a hollow between it and the eye.
      q.addScaledVector(nrm, 0.007 * bell((u - 0.07) / 0.08) * bell((s + 0.05) / 0.5) * c);
      q.addScaledVector(nrm, -0.005 * bell((u - 0.21) / 0.08) * bell((s - 0.2) / 0.3) * c);
      // A blunt, rounded box of a snout tip, not a bulb: flat sides (pulled in
      // most at mid-height) under a slightly crisper upper edge.
      const tipBox = ss(0.6, 0.8, u);
      q.addScaledVector(f.X, -sign(cos(th)) * f.w * 0.11 * tipBox * bell(s / 0.6) * c);
      q.addScaledVector(f.U, 0.0015 * tipBox * bell((s - 0.72) / 0.14) * c);
    } else if (R === "r") {
      // Jugal "cheek horns" flaring out and down, a brow over the high eye,
      // and a low bump on the nose.
      // (The pointed cheek horns themselves are separate cones; this is the
      // broad flare they grow from, which makes the head a triangle from above.)
      const jugal = bell((u - 0.24) / 0.1) * bell((s + 0.45) / 0.4) * c;
      q.addScaledVector(nrm, 0.026 * jugal).addScaledVector(f.U, -0.01 * jugal);
      // A heavy brow ridge hooding the high eye.
      q.addScaledVector(nrm, 0.012 * bell((u - S.eye.u + 0.01) / 0.08) * bell((s - 0.9) / 0.14));
      // The rounded nasal bulge (the Roman nose) over the snout; the front of
      // the face stays broad and blunt.
      q.addScaledVector(f.U, 0.012 * bell((u - 0.72) / 0.16) * ss(0.5, 1, s));
      q.addScaledVector(f.X, -sign(cos(th)) * f.w * 0.07 * bell((u - 0.7) / 0.2) * ss(0.5, 0.95, s));
      // The beak: pinched to a sharp-edged blade along its cutting edge.
      q.addScaledVector(f.X, -sign(cos(th)) * f.w * 0.3 * ss(0.86, 0.95, u) * ss(-0.2, -0.85, s));
      // The eye set in a socket: a bony orbital rim, heaviest above and
      // behind, with the skin dipping inside it.
      const de = Math.hypot((u - S.eye.u) / 0.075, (s - 0.52) / 0.3);
      q.addScaledVector(nrm, (0.0065 * bell((de - 1.15) / 0.3) * (0.5 + 0.5 * ss(0.3, 0.8, s)) - 0.005 * bell(de / 0.75)) * c);
      // A defined cheek boss running back and down to the jugal horn, and a
      // shallow hollow on the snout side between the nostril and the eye.
      q.addScaledVector(nrm, (0.006 * bell((u - 0.2) / 0.06) * bell((s + 0.4) / 0.18) - 0.003 * bell((u - 0.56) / 0.1) * bell((s - 0.1) / 0.3)) * c);
      // The nostril: an oval hollow with a raised rim, high on the snout side
      // just behind the beak.
      const dn = Math.hypot((u - 0.8) / 0.03, (s - 0.4) / 0.14);
      q.addScaledVector(nrm, (-0.004 * bell(dn / 0.6) + 0.0018 * bell((dn - 1) / 0.3)) * c);
      // The horny sheath's edge: a raised lip where the beak starts, the
      // keratin standing a little proud of the face.
      const uBk = S.beak + 0.035 * s;
      q.addScaledVector(nrm, (0.0024 * bell((u - uBk + 0.004) / 0.007) + 0.0012 * ss(uBk, uBk + 0.02, u) * ss(0.99, 0.93, u)) * ss(-0.85, -0.5, s));
      // The jaw muscle bulging out under the front of the frill.
      q.addScaledVector(nrm, 0.008 * bell((u - 0.08) / 0.07) * bell((s - 0.12) / 0.35) * c);
    } else if (R === "b") {
      // Citipati's casque: a tall, thin, flat-sided plate (~0.37 L high,
      // ~0.06 L thick) rising over the snout and forehead, highest over the
      // nostrils, its front edge dropping steeply into the beak's top line,
      // its back sloping down to the skull top over the eye.
      const hc = crestB(u), lat = q.clone().sub(f.C).dot(f.X);
      q.addScaledVector(f.X, -lat * 0.88 * hc * ss(0.6, 0.9, s)).addScaledVector(f.U, 0.032 * hc * ss(0.62, 0.97, s));
      // A brow hooding the eye, the jaw muscle behind it, a nostril hollow
      // under the casque's front, and the beak's sharp edge over the jaw.
      q.addScaledVector(nrm, f.w * 0.16 * bell((u - S.eye.u + 0.01) / 0.1) * bell((s - 0.56) / 0.16));
      q.addScaledVector(nrm, f.w * 0.12 * bell((u - 0.12) / 0.1) * bell((s + 0.1) / 0.4) * c);
      q.addScaledVector(nrm, -f.w * 0.14 * bell((u - 0.72) / 0.045) * bell((s - 0.42) / 0.14));
      q.addScaledVector(nrm, f.w * 0.07 * ss(0.66, 0.8, u) * bell((s + 0.6) / 0.12));
    } else if (R === "n" || R === "p") {
      // A heavy bony brow hooding the eye, a ridge running down the snout,
      // a raised nostril boss near the tip, the jaw muscle behind the eye.
      q.addScaledVector(nrm, f.w * 0.24 * bell((u - S.eye.u - 0.01) / 0.11) * bell((s - 0.74) / 0.26));
      q.addScaledVector(f.U, f.t * 0.06 * bell((u - 0.55) / 0.3) * ss(0.8, 1, s));
      q.addScaledVector(nrm, f.w * 0.1 * bell((u - 0.86) / 0.045) * bell((s - 0.4) / 0.25));
      q.addScaledVector(nrm, f.w * 0.12 * bell((u - 0.12) / 0.1) * bell((s + 0.15) / 0.4));
      // Knight: a heavier brow ridge over the eye.
      if (R === "n") q.addScaledVector(nrm, f.w * 0.12 * bell((u - S.eye.u + 0.01) / 0.09) * bell((s - 0.8) / 0.2));
    }
  };
  const trunkStart = pos.length / 3;
  {
    // Rings evenly spaced in arc length, denser over the head.
    const M: number[] = [0], steps = 600;
    for (let i = 1; i <= steps; i++) {
      const s = (sp.L * (i - 0.5)) / steps;
      M.push(M[i - 1] + (sp.L / steps) * sp.field("d", sp.paramAt(s)));
    }
    const sects: Sect[] = [];
    for (let i = 0; i <= S.rings; i++) sects.push(sp.frame((sp.L * indexOf(M, (M[steps] * i) / S.rings)) / steps));
    const sBody = sTo + 0.4 * (sN[0] - sTo);
    // King and queen: the bottom of the lower jaw just behind the hinge, so the
    // throat skin can fill the notch between the jaw's back end and the neck.
    const kqJaw = R === "k" || R === "q", hfr = skullAt(S.jaw.hinge), jawFillEnd = sp.sAt(paramOfU(S.jaw.hinge + 0.1)), jawFillFade = sp.sAt(paramOfU(S.jaw.hinge + 0.02));
    const jawBot = (() => {
      const r = S.jaw.rows, hu = S.jaw.hinge, j0 = max(0, hu - 0.09);
      let i = 0;
      while (i < r.length - 2 && r[i + 1][0] < hu) i++;
      const tt = clamp((hu - r[i][0]) / (r[i + 1][0] - r[i][0]), 0, 1), jt = lerp(r[i][1], r[i + 1][1], tt), jb = lerp(r[i][2], r[i + 1][2], tt);
      const cap = lerp(0.25, 1, ss(j0, j0 + 0.15, hu) ** 0.7);
      return hfr.C.clone().addScaledVector(hfr.U, -(0.8 * hfr.b + jt + jb * cap) - 0.0015);
    })();
    const jawFillD = new V();
    // Rook: loose skin and muscle on the trunk (the sculpted T. rex is the
    // standard): transverse folds where the neck meets the frill, folds
    // behind the shoulder and in front of the thigh, a fold along the lower
    // flank over a sagging belly, and the caudofemoral muscle along the tail
    // base. Returns how deep a fold groove is there (for the crease shading).
    const foldWave = (ph: number) => { const w = abs(sin(PI * ph)); return [Math.sqrt(w) - 0.62, 1 - ss(0, 0.35, w)]; };
    const rookSkin = (q: Vec, nrm: Vec, th: number, s: number) => {
      const sv = sin(th), cv = cos(th), side = abs(cv);
      let crease = 0;
      // A raised band of big transverse scutes along the spine, from behind
      // the frill down the tail, flat-topped with grooves between the plates.
      const spineRun = ss(sT1 * 0.3, sT1 * 0.55, s) * ss(sOcc - 0.005, sOcc - 0.045, s);
      if (spineRun > 0 && sv > 0.75) {
        const across = ss(0.26, 0.14, side) * ss(0.75, 0.9, sv), seg = (s / 0.019) % 1, plate = ss(0, 0.22, seg) * ss(1, 0.74, seg);
        q.addScaledVector(nrm, spineRun * across * (0.0055 + 0.0065 * plate));
        crease = max(crease, 0.85 * spineRun * across * (1 - plate), 0.6 * spineRun * bell((side - 0.24) / 0.05) * ss(0.75, 0.9, sv));
      }
      const neckW = ss(sBody - 0.01, sBody + 0.04, s) * ss(sOcc - 0.012, sOcc - 0.04, s) * ss(0.7, 0.05, sv);
      if (neckW > 0) {
        const [h, g] = foldWave((sOcc - s) / 0.019 + 0.35 * cv * cv);
        q.addScaledVector(nrm, 0.0065 * neckW * h);
        crease = max(crease, 0.9 * neckW * g);
      }
      for (const A of arms) {
        if (A.σ * cv < 0.2) continue;
        const dz = q.z - A.Sh.z, lat = ss(0.35, 0.8, side);
        // Behind the shoulder, down the flank to the armpit.
        const pit = bell((dz + 0.045) / 0.035) * ss(0.35, -0.25, sv) * ss(-0.92, -0.65, sv) * lat;
        if (pit > 0.01) {
          const [h, g] = foldWave((dz + 0.03) / 0.017 - 0.6 * (q.y - A.Sh.y) / 0.05);
          q.addScaledVector(nrm, 0.0055 * pit * h);
          crease = max(crease, 0.8 * pit * g);
        }
      }
      for (const L of legs) {
        if (L.σ * cv < 0.2) continue;
        const dz = q.z - L.H.z, lat = ss(0.35, 0.8, side);
        // The groin: a few folds in front of the thigh.
        const groin = bell((dz - 0.085) / 0.03) * ss(0.25, -0.35, sv) * ss(-0.95, -0.7, sv) * lat;
        if (groin > 0.01) {
          const [h, g] = foldWave((dz - 0.07) / 0.016 + 0.5 * (q.y - L.H.y) / 0.05);
          q.addScaledVector(nrm, 0.0035 * groin * h);
          crease = max(crease, 0.75 * groin * g);
        }
        // The caudofemoralis: a long muscle from the back of the thigh along
        // the lower side of the tail base, with a groove above it.
        const cf = ss(0.04, 0.0, dz + 0.02) * ss(-0.22, -0.12, dz) * lat;
        if (cf > 0) {
          q.addScaledVector(nrm, cf * (0.009 * bell((sv + 0.2) / 0.38) - 0.003 * bell((sv - 0.32) / 0.1)));
          crease = max(crease, 0.5 * cf * bell((sv - 0.32) / 0.1));
        }
      }
      // A skin fold along the lower flank from the armpit to the groin, the
      // belly sagging below it.
      const zA = arms[0].Sh.z - 0.03, zL = legs[0].H.z + 0.06;
      const flank = q.z < zA && q.z > zL ? ss(zL, zL + 0.05, q.z) * ss(zA, zA - 0.05, q.z) * ss(0.3, 0.7, side) : 0;
      if (flank > 0) {
        q.addScaledVector(nrm, flank * (-0.0045 * bell((sv + 0.36) / 0.06) + 0.003 * bell((sv + 0.62) / 0.16)));
        crease = max(crease, 0.7 * flank * bell((sv + 0.36) / 0.06));
      }
      return crease;
    };
    // Knight: the fill target sits just under the jaw's deep part in front of the hinge.
    const jawFillN = sp.sAt(paramOfU(S.jaw.hinge + 0.11)), jawFillHinge = sp.sAt(paramOfU(S.jaw.hinge + 0.06));
    const jawBotN = R === "n" ? jawBot.clone().addScaledVector(hfr.U, -0.002) : jawBot;
    const trunkRows = tube(sects, S.segs, (i, j, q, nrm, th) => {
      const f = sects[i], s = f.s, u = uOfParam(sp.paramAt(s));
      sculpt(q, nrm, u, th, f);
      // Thigh and shoulder muscles: teardrops on the flank, stretched back
      // over the tail base, carried partly by the limb.
      const m = along(s, trunkRegs);
      let rookFold = 0;
      let carried = 0;
      const limb = new Map<number, number>();
      for (const B of bulges) {
        // Pawn and bishop: the limbs carry the flank and belly, never the back.
        const sd = ss(0.05, 0.55, B.σ * nrm.x) * (feathered ? ss(0.5, 0, nrm.y) : 1);
        if (sd <= 0) continue;
        const dz = q.z - B.c.z, dy = q.y - B.c.y;
        const az = dz < 0 ? dz / B.back : dz / B.front;
        const fall = (1 - ss(0, 1, az * az + (dy / B.h) ** 2)) * sd;
        if (fall <= 0) continue;
        lateral.set(B.σ, 0, 0).lerp(nrm, 0.5).normalize();
        q.addScaledVector(lateral, B.A * fall);
        limb.set(B.bone, (limb.get(B.bone) ?? 0) + B.w * fall);
        carried += B.w * fall;
      }
      if ((R === "k" || R === "q") && u < 0) {
        // The iliac ridge along the midline over the hips with the hip muscles
        // bulging each side of it, and a groove where the thigh's back edge
        // meets the tail base (the caudofemoralis line). The queen is leaner.
        const lean = R === "q" ? 0.75 : 1, top = ss(0.4, 0.9, sin(th)), hipRun = bell((s - sP) / 0.07), ac = abs(cos(th));
        q.addScaledVector(nrm, lean * hipRun * top * (0.005 * bell(cos(th) / 0.14) + 0.004 * bell((ac - 0.42) / 0.16) - 0.002 * bell((ac - 0.22) / 0.07)));
        q.addScaledVector(nrm, -lean * 0.004 * bell((s - sP + 0.075) / 0.025) * bell((sin(th) + 0.15) / 0.35));
      }
      if (R === "r" && u < 0) {
        // A low ridge along the spine (taller over the hips and tail base, where
        // the neural spines are), with a shallow groove each side of it.
        const run = ss(sT1 * 0.25, sT1 * 0.75, s) * (1 - ss(sTo, sBody, s)), mag = lerp(0.016, 0.009, ss(sP, sTo, s));
        const ridge = bell(cos(th) / 0.16) * ss(0.5, 0.95, sin(th)), groove = bell((abs(cos(th)) - 0.42) / 0.14) * ss(0.2, 0.7, sin(th));
        q.addScaledVector(nrm, mag * (0.35 * ridge - 0.4 * groove) * run);
        rookFold = rookSkin(q, nrm, th, s);
      }
      const total = [...m.values()].reduce((a, b) => a + b, 0) || 1, keep = min(0.8, carried);
      const mix = new Map<number, number>();
      for (const [b, w] of m) mix.set(b, (w / total) * (1 - keep));
      for (const [b, w] of limb) mix.set(b, (mix.get(b) ?? 0) + (w * keep) / max(carried, 1e-6));
      const sn = sin(th);
      let t = HIDE, pt = s < sT1 ? TAIL : s < sBody ? BODY : NECK, a = 0, fz = feathered ? 1 : 0, cr = 0;
      const o: { ao?: number; km?: number } = {};
      if (u >= 0) {
        t = FACE; pt = HEAD;
        fz = feathered ? max(1 - ss(0, 0.22, u), 0.32 * ss(S.eye.u - 0.12, S.eye.u - 0.2, u)) : 0;
        // Oviraptor: the casque is only a crest on the top midline, from above
        // the nostril to over the eye; the rest of the head is skin. km fades
        // the casque colour into the face at its edge.
        if (R === "b" && u > 0.05) {
          const crestM = ss(0.72, 0.95, sn) * crestB(u);
          fz = 0;
          if (crestM > 0.25) { t = CASQUE; pt = CASQUEP; a = crestM; o.km = ss(0.25, 0.6, crestM); }
        }
        const uEnd = S.teeth ? 0.87 : min(0.99, S.beak + 0.02);
        if (u > S.jaw.hinge + 0.02 && u < uEnd && sn < -0.8) {
          // The palate: a vault between the gum rims, darker toward the throat.
          // King and queen: a rounded arch rather than a flat-topped box, and lighter.
          const kq = R === "k" || R === "q";
          const across = kq ? max(0, 1 - (cos(th) / 0.6) ** 2) ** 0.5 : ss(-0.8, -0.96, sn);
          const vault = across * ss(S.jaw.hinge + 0.02, S.jaw.hinge + 0.12, u) * ss(uEnd, uEnd - 0.3, u);
          q.addScaledVector(f.U, f.b * (S.teeth ? 0.55 : 0.3) * vault);
          t = u > uEnd - 0.14 ? FACE : MOUTH; fz = 0; a = 1 - ss(-0.84, -0.92, sn); o.ao = lerp(kq ? 0.55 : 0.3, 1, ss(S.jaw.hinge, S.jaw.hinge + 0.22, u));
        }
        // The keratin mix fades in over a few rings (wider on the rook's
        // slanted edge), so the face-to-beak line is not stepped.
        const uB = S.beak + (quad ? 0.035 * sn : 0), kw = quad ? 0.1 : 0.05;
        if (u > uB - (t === MOUTH ? 0.05 : kw)) {
          t = KERATIN; a = clamp((u - uB) / (1 - uB), 0, 1); fz = 0;
          o.km = ss(uB - kw, uB + (quad ? 0.06 : 0.03), u);
        }
        // The mouth corner: the cheek behind the hinge stretches with the jaw.
        // King and queen: a wider, fleshier corner, so the gape is a curve, not a V.
        const cornerU = R === "k" || R === "q" ? 0.3 : 0.16, cornerK = R === "k" || R === "q" ? 0.75 : 0.45;
        if (u < S.jaw.hinge + cornerU && sn < -0.2) {
          const k = cornerK * ss(-0.2, -0.75, sn) * ss(S.jaw.hinge + cornerU, S.jaw.hinge, u);
          for (const [b, w] of mix) mix.set(b, w * (1 - k));
          mix.set(jaw, (mix.get(jaw) ?? 0) + k);
        }
      } else if (pt === NECK) {
        // Folds on the throat and the sides of the neck.
        cr = 0.85 * ss(0.3, -0.7, sn);
        if (feathered) fz = lerp(0.6, 1, ss(-0.6, 0.4, sn));
        // Knight: the throat just behind the head stretches with the deep
        // lower jaw, so no gap opens under the hinge when the mouth opens.
        if (R === "n" && sn < -0.3) {
          const k = 0.3 * ss(-0.3, -0.85, sn) * ss(sOcc - 0.045, sOcc, s);
          for (const [b, w] of mix) mix.set(b, w * (1 - k));
          mix.set(jaw, (mix.get(jaw) ?? 0) + k);
        }
      }
      if (s > sOcc - 0.03 && u < 0.25 && sn < -0.2) cr = max(cr, 0.6 * ss(-0.2, -0.8, sn));
      if (rookFold > 0) cr = max(cr, rookFold);
      // King and queen: no see-through notch between the back of the lower jaw
      // and the throat. The skin there drops to the jaw's underside and follows
      // the jaw part-way as it opens.
      if (kqJaw && sn < -0.2 && s > sOcc - 0.07 && s < jawFillEnd) {
        const win = ss(sOcc - 0.07, sOcc - 0.03, s) * ss(jawFillEnd, jawFillFade, s) * ss(-0.2, -0.7, sn);
        const d = jawFillD.subVectors(q, jawBot).dot(hfr.U);
        if (d > 0) q.addScaledVector(hfr.U, -d * win);
        const k = 0.75 * win * (u < 0 ? 1 : 0);
        if (k > 0) {
          for (const [b, w] of mix) mix.set(b, w * (1 - k));
          mix.set(jaw, (mix.get(jaw) ?? 0) + k);
        }
      }
      // Knight: the same fill under the hinge, out to just past the mouth
      // corner, so the throat line runs straight into the jaw's underside.
      if (R === "n" && sn < -0.2 && s > sOcc - 0.05 && s < jawFillN) {
        const win = ss(sOcc - 0.05, sOcc - 0.02, s) * ss(jawFillN, jawFillHinge, s) * ss(-0.2, -0.7, sn);
        const d = jawFillD.subVectors(q, jawBotN).dot(hfr.U);
        if (d > 0) q.addScaledVector(hfr.U, -d * win);
        cr *= 1 - 0.75 * win;
        // Palate rings pulled down under the jaw edge show as skin, not mouth.
        if (t === MOUTH && win > 0.15) { t = FACE; a = 0; o.ao = undefined; }
        const k = 0.6 * win;
        if (k > 0) {
          for (const [b, w] of mix) mix.set(b, w * (1 - k));
          mix.set(jaw, (mix.get(jaw) ?? 0) + k);
        }
      }
      // Queen: rough, bumpy skin on the snout and around the eye.
      if (R === "q" && u >= 0 && sn > -0.6) {
        const rough = max(ss(0.55, 0.75, u) * ss(-0.6, -0.2, sn), bell((u - S.eye.u) / 0.1) * bell((sn - 0.45) / 0.3));
        cr = max(cr, rough * (0.35 + 0.4 * max(0, sin(u * 95 + th * 3) * sin(th * 9 - u * 40))));
      }
      return add(q, pack(mix), t, pt, { aux: a, fuzz: fz, crease: cr, ...o });
    });
    // Close the tail tip and the snout tip.
    capEnd(trunkRows[0], sects[0].C.clone().addScaledVector(sects[0].T, -0.002), true);
    const last = sects[sects.length - 1];
    capEnd(trunkRows[trunkRows.length - 1], last.C.clone().addScaledVector(last.T, 0.002), false);
  }
  const trunkEnd = pos.length / 3;

  // Trunk lookups for attachments and contact shading.
  const adopt = (q: Vec, keep = 4): Skin => {
    let best = trunkStart, bd = Infinity;
    for (let i = trunkStart; i < trunkEnd; i++) {
      const d = (pos[i * 3] - q.x) ** 2 + (pos[i * 3 + 1] - q.y) ** 2 + (pos[i * 3 + 2] - q.z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    const m = new Map<number, number>();
    for (let k = 0; k < 4; k++) if (wts[best * 4 + k] > 0) m.set(ids[best * 4 + k], wts[best * 4 + k]);
    return pack(m, keep);
  };
  const probes = Array.from({ length: 161 }, (_, i) => sp.frame((sp.L * i) / 160));
  const tmp = new V();
  /** 1 on the trunk's surface (before the bulges), below 1 inside it. */
  const trunkRho = (q: Vec) => {
    let best = probes[0], bd = Infinity;
    for (const f of probes) {
      const d = f.C.distanceToSquared(q);
      if (d < bd) { bd = d; best = f; }
    }
    tmp.subVectors(q, best.C);
    const lx = tmp.dot(best.X), lu = tmp.dot(best.U);
    return hypot(lx / best.w, lu / (lu > 0 ? best.t : best.b));
  };
  const contact = (q: Vec) => lerp(0.55, 1, ss(0.97, 1.32, trunkRho(q)));

  // ---------------------------------------------------------------- jaw
  const jr = S.jaw.rows, ju = jr.map((r) => r[0]);
  const jawU0 = max(0, S.jaw.hinge - 0.09);
  const jawCol = (k: number, u: number) => cat(jr.map((r) => r[k]), indexOf(ju, u));
  const jawCentre = (u: number) => {
    const f = skullAt(u);
    // The jaw's top edges tuck up inside the curve of the skull's underside.
    return f.C.clone().addScaledVector(f.U, -f.b * 0.8 - jawCol(1, u));
  };
  const jawSect = (u: number): Sect => {
    const f = skullAt(u), C = jawCentre(u);
    const Tn = jawCentre(min(1, u + 0.02)).sub(jawCentre(max(0, u - 0.02))).normalize();
    const { X, U } = frameAxes(Tn, new V(1, 0, 0));
    // The back end closes up instead of leaving an open ring.
    // King and queen: a longer, rounded back corner instead of a square cut.
    const cap = R === "k" || R === "q" ? lerp(0.25, 1, ss(jawU0, jawU0 + 0.15, u) ** 0.7) : lerp(0.2, 1, ss(jawU0, jawU0 + 0.05, u));
    return { C, T: Tn, X, U, t: jawCol(1, u) * cap, b: jawCol(2, u) * cap, w: f.w * jawCol(3, u) * cap, nt: 4, nb: R === "r" ? 2 : 2.3, s: u };
  };
  {
    const u0 = jawU0, rings = R === "b" ? 36 : 26;
    const sects = Array.from({ length: rings + 1 }, (_, i) => jawSect(lerp(u0, ju[ju.length - 1], i / rings)));
    const jawRows = tube(sects, max(12, S.segs - 4), (i, j, q, nrm, th) => {
      const f = sects[i], u = f.s, sn = sin(th), c = cos(th);
      let t = FACE, a = 0, ao = u < S.jaw.hinge + 0.05 ? 0.75 : 1, kmix = 1;
      const uEnd = S.teeth ? 0.9 : min(0.985, S.beakJaw + 0.02);
      if (sn > 0.2 && u > S.jaw.hinge + 0.02 && u < uEnd) {
        // A U-shaped jaw: a trough between the gum rims holds the tongue.
        const along = ss(S.jaw.hinge + 0.02, S.jaw.hinge + 0.1, u) * ss(uEnd, uEnd - 0.3, u);
        q.addScaledVector(f.U, -bell(c / 0.62) * along * (f.t + f.b) * 0.55);
        const tongue = bell(c / 0.32) * bell((u - 0.48) / 0.4) * along;
        q.addScaledVector(f.U, tongue * (f.t + f.b) * 0.3);
        if (abs(c) < 0.72) {
          t = tongue > 0.25 ? TONGUE : MOUTH;
          a = ss(0.45, 0.62, abs(c));
          ao = lerp(0.3, 1, ss(S.jaw.hinge, S.jaw.hinge + 0.22, u));
        } else if (abs(c) < 0.92) ao *= 0.5; // the dark seam under the lip
      }
      if (u > S.beakJaw - 0.05) {
        t = KERATIN; a = clamp((u - S.beakJaw) / (1 - S.beakJaw), 0, 1);
        kmix = ss(S.beakJaw - 0.05, S.beakJaw + 0.03, u);
      }
      // King: the jaw muscle bulges at the back of the lower jaw.
      if (R === "k") q.addScaledVector(nrm, 0.006 * bell((u - 0.1) / 0.14) * ss(0.2, -0.5, sn));
      const cr = sn < 0 && u < 0.4 ? 0.5 * ss(0, -0.8, sn) : 0;
      return add(q, rigid(jaw), t, HEAD, { aux: a, crease: cr, ao, km: kmix });
    });
    capEnd(jawRows[0], sects[0].C.clone().addScaledVector(sects[0].T, -0.002), true);
    const last = sects[sects.length - 1];
    capEnd(jawRows[jawRows.length - 1], last.C.clone().addScaledVector(last.T, 0.002), false);
  }

  // ---------------------------------------------------------------- small parts
  /** A tapered tube through points: teeth, claws, horns, spikes, toes. */
  const strand = (pts: Vec[], rad: (number | number[])[], segs: number, latv: Vec,
    vert: (i: number, q: Vec, nrm: Vec, th: number, t: number) => number) => {
    const sects = strandSects(pts, rad, latv);
    return tube(sects, segs, (i, j, q, nrm, th) => vert(i, q, nrm, th, i / (sects.length - 1)));
  };
  /**
   * A theropod tooth: a root from `base` to where it leaves the gum (a gum
   * collar there), then a thick crown: broad and oval at the base (`flat` is
   * the side-to-side over front-to-back ratio; 1 for the D-shaped front
   * teeth), full-bodied most of its height, recurved ~12-18° toward `back`
   * and ending in a blunt, rounded tip.
   */
  // 6 sides x 7 rings: the teeth are small on the board, so they stay cheap.
  // The gum collar sits just inside the gum line, so with the lips shut no
  // pink shows; the crown is tooth-coloured from the gum line up.
  const CROWN: [number, number][] = [[0.4, 0.88], [0.72, 0.62], [0.92, 0.3], [1, 0.03]];
  const tooth = (base: Vec, dirv: Vec, root: number, crown: number, r: number, skin: Skin, back: Vec, flat: number) => {
    const d = dirv.clone().normalize(), exit = base.clone().addScaledVector(d, root);
    const pts = [base.clone(), base.clone().addScaledVector(d, root * 0.82), exit.clone()];
    const rad: number[][] = [[r * flat, r], [r * flat * 1.18, r * 1.18], [r * flat, r]];
    for (const [c, k] of CROWN) {
      pts.push(exit.clone().addScaledVector(d, crown * c).addScaledVector(back, crown * 0.24 * c * c));
      rad.push([max(0.0002, r * flat * k), max(0.0002, r * k)]);
    }
    strand(pts, rad, 6, new V(1, 0, 0), (i, q) =>
      i <= 1 ? add(q, skin, MOUTH, HEAD, { aux: 1, ao: i ? 0.72 : 0.6 }) : add(q, skin, TEETH, HEAD, { aux: (i - 2) / CROWN.length, ao: i === 2 ? 0.8 : 1 }));
  };
  // Tooth size along the jaw: biggest a little ahead of the middle, smaller
  // at the back; each tooth varies, and now and then one is still erupting.
  const toothSize = (u: number, seed: number) => {
    const along = 0.5 + 0.5 * sin(PI * clamp((u - 0.22) / 0.82, 0, 1));
    const v = 0.82 + 0.36 * rnd(seed);
    return along * v * (rnd(seed * 1.7 + 3.1) < 0.12 ? 0.55 : 1);
  };
  // Slight scatter in spacing and angle, so the rows are never comb-like.
  const jitter = (seed: number) => new V(0.12 * (rnd(seed + 0.3) - 0.5), 0, 0.16 * (rnd(seed + 0.7) - 0.5));

  // Teeth: rooted inside the jaws; at rest the lip covers all but the crown
  // tips. Lateral teeth are thick blades, the front ones short, thick and
  // D-shaped. All recurve back toward the throat.
  if (S.teeth) {
    const [up, low, len] = S.teeth;
    for (const σ of [-1, 1]) {
      // Front (premaxillary) teeth round the snout tip; the T. rex's are thick.
      const front = R === "k" ? 3 : 2;
      for (let k = 0; k < front; k++) {
        const tt = (k + 0.5) / front, u = lerp(0.87, 0.93, tt), f = skullAt(u);
        const base = f.C.clone().addScaledVector(f.X, σ * f.w * lerp(0.66, 0.36, tt)).addScaledVector(f.U, -f.b * 0.45);
        const l = len * 0.6 * (0.85 + 0.3 * rnd(k * 3 + σ * 11));
        const root = f.b * (0.4 + 0.6 * LIP * lipAt(u)) * (S.fang?.root ?? 1);
        tooth(base, f.U.clone().negate().addScaledVector(f.T, 0.12), root, 0.72 * l * (S.fang?.front ?? 1), l * (R === "k" ? 0.36 : 0.3) * (S.fang?.front ?? 1), rigid(head), f.T.clone().negate(), 1);
      }
      for (let k = 0; k < low; k++) {
        const seed = k * 5 - σ, u = lerp(0.32, 0.86, (k + 0.5 + 0.35 * (rnd(seed + 9) - 0.5)) / low), f = jawSect(u);
        const base = f.C.clone().addScaledVector(f.X, σ * f.w * 0.8).addScaledVector(f.U, -f.t * 0.6);
        const l = len * 0.72 * toothSize(u, seed), j = jitter(seed);
        const dir = f.U.clone().addScaledVector(f.T, 0.06 + j.z).addScaledVector(f.X, -σ * (0.06 + abs(j.x) * 0.5));
        tooth(base, dir, f.t * 1.4, 0.88 * l, l * 0.29 * (S.fang?.r ?? 1), rigid(jaw), f.T.clone().negate(), S.fang?.flat ?? 0.6);
      }
      for (let k = 0; k < 2; k++) {
        const tt = (k + 0.5) / 2, u = lerp(0.88, 0.93, tt), f = jawSect(u);
        const base = f.C.clone().addScaledVector(f.X, σ * f.w * lerp(0.62, 0.25, tt)).addScaledVector(f.U, -f.t * 0.6);
        const l = len * 0.48 * (0.85 + 0.3 * rnd(k * 13 + σ));
        tooth(base, f.U.clone().addScaledVector(f.T, 0.14), f.t * 1.4, 0.72 * l * (S.fang?.front ?? 1), l * (R === "k" ? 0.36 : 0.3) * (S.fang?.front ?? 1), rigid(jaw), f.T.clone().negate(), 1);
      }
      for (let k = 0; k < up; k++) {
        const seed = k * 7 + σ, u = lerp(0.3, 0.86, (k + 0.5 + 0.35 * (rnd(seed + 5) - 0.5)) / up), f = skullAt(u);
        // King: the middle teeth sit a little further out, so shut they close outside the lower jaw.
        const out = R === "k" ? lerp(0.66, 0.73, ss(0.34, 0.46, u) * ss(0.84, 0.74, u)) : 0.66;
        const base = f.C.clone().addScaledVector(f.X, σ * f.w * out).addScaledVector(f.U, -f.b * 0.5);
        const l = len * toothSize(u, seed), j = jitter(seed);
        const root = f.b * (0.4 + 0.6 * LIP * lipAt(u)) * (S.fang?.root ?? 1);
        const dir = f.U.clone().negate().addScaledVector(f.T, 0.1 + j.z).addScaledVector(f.X, -σ * (0.06 + abs(j.x) * 0.5));
        tooth(base, dir, root, 0.8 * l, l * 0.29 * (S.fang?.r ?? 1), rigid(head), f.T.clone().negate(), S.fang?.flat ?? 0.6);
      }
    }
  }

  // Eyes: a reptile eye set in a socket, not a ball on the skin. Thick
  // scaly lids (the upper one heavier, under the brow) leave an almond slit;
  // the iris fills it, with a slit pupil (k, q) or a round one. The lids
  // rise out of the skin, so the eyeball sits deep between them.
  const eyes: Vec[] = [], spots: { c: Vec; r: number }[] = [];
  // A point on the sculpted head surface under q (and its normal).
  const surf = (q: Vec, f0: Sect, p0: Vec, out: Vec, nrm: Vec) => {
    const fr = sp.frame(f0.s + q.clone().sub(p0).dot(f0.T)), d = q.clone().sub(fr.C);
    const lx = d.dot(fr.X) / fr.w, lu = d.dot(fr.U), up = lu >= 0, e = 2 / (up ? fr.nt : fr.nb);
    const th = atan2(spow(lu / (up ? fr.t : fr.b), 1 / e), spow(lx, 1 / e));
    sectPoint(fr, th, out, nrm);
    sculpt(out, nrm, uOfParam(sp.paramAt(fr.s)), th, fr);
  };
  const big = R === "k" || R === "q", slit = big;
  for (const σ of [-1, 1]) {
    const E = S.eye, f = skullAt(E.u);
    sectPoint(f, σ > 0 ? E.th : PI - E.th, p, n);
    const skin0 = p.clone();
    sculpt(skin0, n.clone(), E.u, σ > 0 ? E.th : PI - E.th, f);
    const look = n.clone().lerp(f.T, E.fwd * 0.5).normalize();
    const r = E.r * (big || quad ? 0.8 : 0.9), O = skin0.clone().addScaledVector(look, -r * 0.62);
    const a = f.T.clone().addScaledVector(look, -f.T.dot(look)).normalize(), b = new V().crossVectors(look, a);
    const upS = sign(b.dot(f.U)) || 1;
    eyes.push(skin0.clone());
    // The almond opening, in eye units: front corner a little lower, the
    // upper lid arched more than the lower.
    const A = 0.8, Bu = big ? 0.4 : 0.5, Bl = big ? 0.34 : 0.42;
    const almond = (φ: number): [number, number] => {
      const c = cos(φ), sn = sin(φ) * upS, k = pow(abs(sn), 1.15);
      return [A * c, (sn >= 0 ? Bu : -Bl) * k - 0.06 * c];
    };
    const N = 24, rows: number[][] = [];
    const ring = (pt: (x: number, y: number) => Vec, t: number, o: (x: number, y: number) => { aux?: number; ao?: number; crease?: number }) => {
      const row: number[] = [];
      for (let j = 0; j < N; j++) {
        const [x, y] = almond((2 * PI * j) / N);
        row.push(add(pt(x, y), rigid(head), t, HEAD, o(x, y)));
      }
      rows.push(row);
    };
    // The eyeball inside the opening: iris, pupil, the dark lid line.
    const ball = (x: number, y: number) => {
      const z = Math.sqrt(max(0, 1 - x * x - y * y));
      return O.clone().addScaledVector(a, r * x).addScaledVector(b, r * y * upS).addScaledVector(look, r * z);
    };
    for (const t of [0, 0.1, 0.2, 0.32, 0.45, 0.6, 0.75, 0.88, 1]) {
      ring((x, y) => ball(x * t, y * t), EYE, (x, y) => {
        if (t === 1) return { aux: 1 };
        const px = x * t, py = y * t;
        const pupil = slit ? (px / 0.09) ** 2 + (py / 0.4) ** 2 : (px / 0.24) ** 2 + (py / 0.24) ** 2;
        return { aux: pupil < 1 ? 0 : 0.15 + 0.7 * t };
      });
    }
    // Lids: the wet margin, the thick rolled lid, its outer fold, then down
    // into the skin around the socket. Heights are over the head surface.
    const brow = big ? 0.3 : quad ? 0.18 : 0.1;
    const lid = (sx: number, syU: number, syL: number, hU: number, hL: number) => (x: number, y: number) => {
      const w = ss(-0.15, 0.25, y);
      const q = skin0.clone().addScaledVector(a, r * x * sx).addScaledVector(b, r * y * (y >= 0 ? syU : syL) * upS);
      surf(q, f, skin0, p, n);
      return p.clone().addScaledVector(n, r * lerp(hL, hU, w));
    };
    ring((x, y) => ball(x, y).sub(O).multiplyScalar(1.07).add(O), FACE, () => ({ ao: 0.4 }));
    ring(lid(1.14, 1.2, 1.18, 0.34 + 0.5 * brow, 0.2), FACE, () => ({ ao: 0.72, crease: 0.4 }));
    ring(lid(1.45, 1.6, 1.45, 0.3 + brow, 0.1), FACE, () => ({ ao: 0.85, crease: 0.5 }));
    ring(lid(1.9, 2.3, 1.9, 0.12 + 0.6 * brow, 0.02), FACE, () => ({ ao: 0.95, crease: 0.3 }));
    ring(lid(2.4, 2.9, 2.3, -0.05, -0.05), FACE, () => ({ ao: 1 }));
    grid(rows, true, true);
    // Nostril, painted on the snout.
    const nf = skullAt(quad || R === "b" ? 0.74 : 0.88);
    sectPoint(nf, σ > 0 ? 0.5 : PI - 0.5, p);
    spots.push({ c: p.clone(), r: nf.w * 0.32 });
  }

  // Species parts that grow out of the skull and hide.
  if (R === "q") {
    // Thick conical horns sweeping outward over the eyes.
    for (const σ of [-1, 1]) {
      // Thick bony cones on the brow right above each eye: the base about as
      // wide as the eye socket, about twice as long as it is wide, pointing up
      // and out at ~45°, with lengthwise grooves, a slightly gnarly section and
      // a keratin tip. A collar of skin runs up onto the base.
      const f = skullAt(0.4);
      sectPoint(f, σ > 0 ? 0.95 : PI - 0.95, p, n);
      const base = p.clone(), D = new V(σ * 0.7, 0.7, 0.08).normalize();
      const A = new V(0, 0, 1).addScaledVector(D, -D.z).normalize(), B = new V().crossVectors(D, A);
      const skin = rigid(head), segsH = 27, seed = σ > 0 ? 1.3 : 4.1;
      // [distance along D (negative: down into the skull), front-back and
      //  up-down half-widths, tag, keratin mix]
      const rings: [number, number, number, number, number][] = [
        // Stocky: a thick base and a blunt, rounded point.
        [-0.01, 0.0162, 0.0144, FACE, 0], [-0.004, 0.0146, 0.013, FACE, 0], [0.001, 0.0132, 0.0116, FACE, 0],
        [0.006, 0.0122, 0.0108, KERATIN, 0], [0.012, 0.011, 0.0097, KERATIN, 0.12], [0.018, 0.0097, 0.0085, KERATIN, 0.45],
        [0.024, 0.0083, 0.0073, KERATIN, 0.85], [0.03, 0.0068, 0.006, KERATIN, 1], [0.036, 0.0053, 0.0047, KERATIN, 1],
        [0.041, 0.0037, 0.0033, KERATIN, 1], [0.0445, 0.0022, 0.002, KERATIN, 1], [0.0465, 0.001, 0.0009, KERATIN, 1],
      ];
      const hornRows = rings.map(([d, ra, rb, tg, kmix], i) => {
        const k = clamp(d / 0.045, 0, 1);
        // The axis curves a little further out toward the tip.
        const O = base.clone().addScaledVector(d < 0 ? n : D, d).add(new V(σ * 0.1 * max(0, d) * k, 0, 0));
        const row: number[] = [];
        for (let j = 0; j < segsH; j++) {
          const φ = (2 * PI * j) / segsH;
          // Irregular lobes plus lengthwise grooves.
          const gnarl = i < 3 ? 1 : 1 + 0.13 * cos(3 * φ + seed + d * 60) + 0.07 * cos(5 * φ + seed * 2) - 0.16 * max(0, cos(9 * φ + seed)) ** 2;
          const q = O.clone().addScaledVector(A, ra * gnarl * cos(φ)).addScaledVector(B, rb * gnarl * sin(φ));
          row.push(add(q, skin, tg, HEAD, { aux: k, km: kmix, ao: i === 1 ? 0.8 : 1 }));
        }
        return row;
      });
      grid(hornRows, true);
      capEnd(hornRows[hornRows.length - 1], base.clone().addScaledVector(D, 0.0478).add(new V(σ * 0.0048, 0, 0)), false);
    }
  }
  if (R === "k" || R === "q") {
    // Osteoderms: small rounded knobs, not spikes. A dense row down the
    // spine from the neck to the tail tip; the queen also has paired rows
    // beside it and loose rows on the flanks.
    const knob = (s: number, θ: number, size: number) => {
      const f = sp.frame(s);
      sectPoint(f, θ, p, n);
      const skin = adopt(p);
      const pts = [p.clone().addScaledVector(n, -size * 0.5), p.clone(), p.clone().addScaledVector(n, size * 0.3),
        p.clone().addScaledVector(n, size * 0.5), p.clone().addScaledVector(n, size * 0.58)];
      strand(pts, [size * 0.5, size * 0.5, size * 0.42, size * 0.26, 0.0003], 5, new V(1, 0, 0),
        (i, q) => add(q, skin, HIDE, s < sT1 ? TAIL : s < sBody ? BODY : NECK, { ao: i ? 0.9 : 0.8 }));
    };
    const s0 = sp.sAt(1.2), queen = R === "q", sBody = sTo + 0.4 * (sN[0] - sTo);
    const taper = (s: number) => 0.45 + 0.55 * ss(s0, s0 + 0.25, s);
    for (let s = s0; s < sN[2]; s += queen ? 0.016 : 0.018)
      knob(s, PI / 2, (queen ? 0.0066 : 0.0078) * (0.8 + 0.4 * rnd(s * 311)) * taper(s));
    if (queen) {
      for (let s = s0 + 0.08; s < sN[2]; s += 0.027)
        for (const σ of [-1, 1]) knob(s + σ * 0.006, PI / 2 - σ * 0.4, 0.0056 * (0.8 + 0.4 * rnd(s * 97 + σ)) * taper(s));
      for (let s = sT1 - 0.08; s < sBody + 0.02; s += 0.04)
        for (const σ of [-1, 1]) knob(s + σ * 0.01, PI / 2 - σ * (0.85 + 0.25 * rnd(s * 53 + σ)), 0.005 * (0.8 + 0.4 * rnd(s * 71 + σ)));
    }
    // Inside the mouth: transverse ridges (rugae) across the palate, and a
    // real tongue lying in the jaw's trough, flat-topped with a midline
    // furrow and a rounded tip.
    const uEnd = 0.87, hinge = S.jaw.hinge;
    const palate = (u: number, dth: number) => {
      const f = skullAt(u), th = 1.5 * PI + dth, q = new V();
      sectPoint(f, th, q);
      const vault = max(0, 1 - (cos(th) / 0.6) ** 2) ** 0.5 * ss(hinge + 0.02, hinge + 0.12, u) * ss(uEnd, uEnd - 0.3, u);
      return q.addScaledVector(f.U, f.b * 0.55 * vault - 0.0005);
    };
    const headSkin = rigid(head), ridgeR = R === "k" ? 0.0019 : 0.0016;
    for (let u = hinge + 0.17; u < uEnd - 0.1; u += 0.065) {
      const pts = [palate(u, -0.3), palate(u + 0.012, -0.15), palate(u + 0.02, 0), palate(u + 0.012, 0.15), palate(u, 0.3)];
      const rows = strand(pts, [ridgeR * 0.5, ridgeR, ridgeR, ridgeR, ridgeR * 0.5], 5, new V(0, 1, 0),
        (_i, q) => add(q, headSkin, MOUTH, HEAD, { aux: 0.35, ao: 0.85 }));
      capEnd(rows[0], pts[0], true);
      capEnd(rows[rows.length - 1], pts[pts.length - 1], false);
    }
    {
      const jawSkin = rigid(jaw), u0 = hinge + 0.05, u1 = 0.8, n0 = 12;
      const sects: Sect[] = [];
      for (let i = 0; i <= n0; i++) {
        const u = lerp(u0, u1, i / n0), J = jawSect(u);
        const along = ss(hinge + 0.02, hinge + 0.1, u) * ss(0.9, 0.6, u);
        const h = J.t + J.b, floor = J.t - 0.55 * along * h + 0.3 * h * bell((u - 0.48) / 0.4) * along * 0.6;
        const tipK = 1 - ss(0.6, u1, u) ** 1.6 * 0.82;
        const C = J.C.clone().addScaledVector(J.U, floor);
        sects.push({ C, T: J.T, X: J.X, U: J.U, w: J.w * 0.44 * tipK, t: h * 0.13 * (0.5 + 0.5 * tipK), b: h * 0.1 * tipK, nt: 2.6, nb: 2, s: u });
      }
      const rows = tube(sects, 14, (i, _j, q, _n, th) => {
        const f = sects[i];
        q.addScaledVector(f.U, -0.4 * f.t * bell(cos(th) / 0.22) * ss(0.3, 0.9, sin(th)) * ss(u1, u1 - 0.1, f.s));
        return add(q, jawSkin, TONGUE, HEAD, { ao: lerp(0.45, 1, ss(u0, u0 + 0.2, f.s)) });
      });
      capEnd(rows[0], sects[0].C, true);
      capEnd(rows[rows.length - 1], sects[n0].C.clone().addScaledVector(sects[n0].T, 0.004), false);
    }
  }
  if (R === "r") {
    // The frill: one bony shield growing out of the back of the skull along
    // its whole rim (top and both sides down to the cheek horns). It sweeps
    // up and back over the neck, is dished like a bowl (its sides curve
    // forward so it reads as a fan from the side), thick at the root and
    // edged with scallops and small bony knobs (epoccipitals). It stands
    // nearly upright: the root-to-rim chord is ~75-80° from horizontal (the skull
    // pitches down, so the shield plane leans a little forward of the skull), a bony shield
    // with ribs radiating to the scallops, a thick rim, a shallow dip in the
    // middle and a pair of low bosses.
    const tilt = 0.17, W = 0.15, Hh = 0.235, span = 1.7, cols = 81;
    const top = skullAt(0.08);
    const C = top.C.clone().addScaledVector(top.U, top.t * 0.2);
    const Nf = new V(0, sin(tilt), cos(tilt)), Vf = new V(0, cos(tilt), -sin(tilt)), Xf = new V(1, 0, 0);
    // The frill is the back of the skull itself. Each column starts on the
    // skull surface (the top midline at the middle, the cheek/jugal at the
    // ends) and leaves it along the skull, then curves up into the shield, so
    // the skull's top line flows into the frill. Its back face starts on the
    // neck behind the head: a skin web under the shield (it closes in at the
    // corners, where front and back meet at the cheek).
    const ang = (φ: number) => PI / 2 - (clamp(φ / span, -1, 1)) * (PI / 2 + 0.3);
    const onHead = (u: number, φ: number, lift: number) => {
      const fr = skullAt(u), th = ang(φ);
      sectPoint(fr, th, p, n);
      sculpt(p, n, u, th, fr);
      return p.clone().addScaledVector(n, lift);
    };
    const sNeckW = sOcc - 0.05;
    const neckF = sp.frame(sNeckW);
    const onNeck = (φ: number) => {
      sectPoint(neckF, ang(φ), p, n);
      return p.clone().addScaledVector(n, -0.003);
    };
    const neckSkin = pack(along(sNeckW, trunkRegs));
    // A smooth rounded rim (no scallops): a spade or heart shape about as wide
    // as it is tall, rounded side lobes flaring out past the cheeks, narrow at
    // the base on the skull, the top centre slightly dipped.
    const scallop = (_φ: number) => 1;
    // Bone relief (out of the front face): ribs to every scallop, a dip in
    // the middle, two bosses. rib() is also the groove mask for the shading.
    const rib = (φ: number, r: number) => pow(0.5 + 0.5 * cos(φ * 9), 2) * ss(0.08, 0.45, r) * (1 - 0.8 * ss(0.8, 0.95, r));
    const bone = (φ: number, r: number) => 0 * rib(φ, r)
      - 0.0045 * bell((r - 0.5) / 0.22) * bell(φ / 0.7)
      + 0.004 * bell((r - 0.32) / 0.12) * (bell((φ - 0.55) / 0.2) + bell((φ + 0.55) / 0.2));
    const rimAt = (φ: number) => {
      const k = scallop(φ);
      const sφ = sin(φ), cφ = cos(φ);
      const lobe = lerp(0.62, 1, ss(-0.45, 0.35, cφ)), dip = 1 - 0.07 * bell(φ / 0.3);
      const q = C.clone().addScaledVector(Xf, W * k * lobe * sign(sφ) * pow(abs(sφ), 0.7)).addScaledVector(Vf, Hh * k * dip * sign(cφ) * pow(abs(cφ), 0.8));
      // The lower corners sweep down and forward into the cheek horns.
      // The lower edges sweep down and forward into the cheeks (the jugal flare).
      return q.lerp(onHead(0.17, φ, 0.024), 0.7 * ss(span - 0.8, span, abs(φ)));
    };
    const bez = (a: Vec, c: Vec, b: Vec, t: number) => a.clone().multiplyScalar((1 - t) * (1 - t)).addScaledVector(c, 2 * t * (1 - t)).addScaledVector(b, t * t);
    type FrCol = { f0: Vec; fc: Vec; b0: Vec; bc: Vec; rim: Vec };
    const colCache = new Map<number, FrCol>();
    const col = (φ: number): FrCol => {
      let c = colCache.get(φ);
      if (c) return c;
      const e2 = (φ / span) ** 2, close = ss(span - 0.6, span, abs(φ));
      const rim = rimAt(φ);
      const f0 = onHead(lerp(0.13, 0.17, e2), φ, -0.002);
      // The control point sits back along the skull and lifted off it: the
      // root is a concave arc continuing the skull's top (and cheek) line.
      const fc = onHead(lerp(0, 0.08, e2), φ, lerp(0.014, 0.012, e2));
      const b0 = onNeck(φ).lerp(onHead(0.11, φ, -0.006), close);
      const bc = b0.clone().lerp(rim, 0.5).addScaledVector(Nf, 0.017 * (1 - close)).lerp(fc, close);
      c = { f0, fc, b0, bc, rim };
      colCache.set(φ, c);
      return c;
    };
    const at = (φ: number, r: number, side: number) => {
      const c = col(φ);
      const q = side < 0 ? bez(c.b0, c.bc, c.rim, r) : bez(c.f0, c.fc, c.rim, r);
      const edge = ss(span, span - 0.3, abs(φ));
      // A shallow hood, like a cupped hand behind the head: the front face is
      // concave (the sides come a little forward), the blade bows back in the
      // middle of its rise and the upper rim curls forward again.
      q.addScaledVector(Nf, 0.012 * r * (1 - cos(φ)) * ss(span, span - 0.5, abs(φ)) - 0.016 * bell((r - 0.5) / 0.28) + 0.014 * ss(0.75, 1, r) * ss(1.3, 0.4, abs(φ)));
      // Thick at the root (the front and back faces start apart), thin at the rim.
      // A rounded bony bead along the rim.
      const th = (0.006 * ss(0.3, 0.9, r) + 0.007 * ss(0.84, 0.97, r)) * edge;
      // A thicker bony wedge at the root.
      const wedge = side > 0 ? 0.005 * bell((r - 0.25) / 0.16) * edge : 0;
      return q.addScaledVector(Nf, side * th + wedge + (side > 0 ? 1 : 0.35) * bone(φ, r));
    };
    const rows: number[][] = [];
    const row = (r: number, side: number) => {
      const out: number[] = [];
      for (let j = 0; j < cols; j++) {
        const φ = lerp(-span, span, j / (cols - 1));
        const q = at(φ, r, side);
        const groove = ss(0.08, 0.45, r) * (1 - rib(φ, r) / max(1e-3, ss(0.08, 0.45, r)));
        if (side < 0) {
          // The web on the neck: neck skin low down, bone higher up.
          const web = r < 0.3;
          out.push(add(q, blend(neckSkin, rigid(head), ss(0.15, 0.55, r)), web ? HIDE : FRILL, web ? NECK : FRILLP,
            { aux: r, ao: lerp(0.95, 1, ss(0, 0.4, r)), crease: 0.1 * ss(0.4, 0.1, r) }));
        } else {
          const skin = r < 0.18;
          out.push(add(q, rigid(head), skin ? FACE : FRILL, skin ? HEAD : FRILLP,
            { aux: r, ao: lerp(0.97, 1, ss(0, 0.3, r)), crease: 0.12 * ss(0.85, 0.97, r) }));
        }
      }
      rows.push(out);
    };
    for (const r of [0, 0.06, 0.12, 0.2, 0.3, 0.42, 0.55, 0.67, 0.79, 0.89, 0.96]) row(r, 1);
    row(1.0, 0);
    for (const r of [0.96, 0.88, 0.74, 0.55, 0.38, 0.22, 0.1, 0]) row(r, -1);
    // Jugal "cheek horns": a pointed bony flare below and behind each eye,
    // pointing down and out, skin-covered (FACE), creased at the root.
    for (const σ of [-1, 1]) {
      const fj = skullAt(0.24), th = σ > 0 ? -0.35 : PI + 0.35;
      sectPoint(fj, th, p, n);
      sculpt(p, n, 0.24, th, fj);
      const D = fj.X.clone().multiplyScalar(σ * 0.5).addScaledVector(fj.U, -0.85).addScaledVector(fj.T, -0.12).normalize();
      const b0 = p.clone().addScaledVector(n, -0.012), L = 0.044;
      const pts = [b0, ...[0.3, 0.55, 0.78, 0.93, 1].map((k) => p.clone().addScaledVector(D, L * k).addScaledVector(fj.T, -0.006 * k * k))];
      const rr = [0.024, 0.019, 0.0135, 0.008, 0.004, 0.0005];
      strand(pts, rr.map((r) => [r, r * 0.7]), 12, fj.T, (i, q, _n, _th, k) =>
        add(q, rigid(head), FACE, HEAD, { ao: i ? 1 : 0.85, crease: i < 2 ? 0.5 : 0.15, aux: k }));
    }
    // No epoccipital knobs: the rim stays smooth.
    for (let k = -6; k <= -7; k++) {
      const φ = (k * 2 * PI) / 13;
      if (abs(φ) > span - 0.12) continue;
      const q0 = at(φ, 0.985, 0), q1 = at(φ, 0.9, 0), out = q0.clone().sub(q1).normalize();
      const r0 = 0.0062 * (0.78 + 0.44 * rnd(k * 3.7 + 1)), dome = [0, 0.45, 0.75, 0.92, 1];
      strand([q0.clone().addScaledVector(out, -r0), ...dome.map((k) => q0.clone().addScaledVector(out, r0 * 0.45 * sin(k * PI / 2)))],
        [r0, ...dome.map((k) => max(0.0003, r0 * cos(k * PI / 2)))], 12, Nf, (i, q) => add(q, rigid(head), FRILL, FRILLP, { aux: 1 }));
    }
    grid(rows, false);
  }

  // ---------------------------------------------------------------- legs
  // King and queen: the upper thigh takes the body colour, fading into the leg's.
  const bodyMix = new Map<number, number>();
  // Rounder limbs on r, b, n, p; k and q keep their counts.
  const limbSegs = R === "k" || R === "q" ? max(10, Math.round(S.segs * 0.62)) : max(12, Math.round(S.segs * 0.7));
  for (const l of legs) {
    const L = S.leg, r = L.r, σ = l.σ;
    const H0 = l.H.clone().add(new V(-σ * r[0] * 0.9, r[0] * 0.45, 0));
    const Mth = l.H.clone().lerp(l.K, 0.5).add(new V(0, 0, quad ? 0 : r[0] * 0.15));
    const Msh = l.K.clone().lerp(l.A, 0.42).add(new V(0, 0, quad ? 0 : -r[2] * 0.3));
    const Mmt = l.A.clone().lerp(l.B, 0.5);
    const Bend = l.B.clone().add(new V(0, 0, r[5] * 0.3));
    const pts = [H0, l.H, Mth, l.K, Msh, l.A, Mmt, Bend];
    const rad = L.prof ? L.prof : quad
      // One smooth tapered column: strong thigh, straight thick shin, a defined ankle.
      ? [[r[0] * 0.66, r[0] * 0.7], [r[0] * 0.9, r[0] * 0.92], [r[0] * 0.84, r[0] * 0.88], [r[0] * 0.74, r[0] * 0.76],
        [r[0] * 0.66, r[0] * 0.68], [r[0] * 0.54, r[0] * 0.56], [r[0] * 0.52, r[0] * 0.52], [r[0] * 0.56, r[0] * 0.48]]
      : [[r[0] * 0.7, r[0] * 0.8], [r[0], r[0] * 1.2], [r[0] * 0.72, r[0] * 0.95], [r[1], r[1] * 1.2],
        [r[2] * 0.95, r[2] * 1.3], [r[3], r[3] * 1.15], [r[4], r[4] * 1.05], [r[5], r[5] * 0.85]];
    // More rings on r, n, b, p: the metatarsus scutes and the knee folds need them.
    const path = pathSects(pts, rad, R === "k" || R === "q" ? 30 : quad ? 48 : 72, new V(1, 0, 0));
    const [s0, sH, , sK, , sA, , sB] = path.knots;
    // Pawn and bishop: wider knee and ankle blends (the death fold, the run).
    const regs = chain([{ bone: l.thigh, a: s0, b: sK }, { bone: l.knee, a: sK, b: sA }, { bone: l.foot, a: sA, b: sB }], feathered ? 0.55 : 0.45);
    tube(path.sects, limbSegs, (i, j, q, nrm) => {
      const s = path.sects[i].s;
      // Blend in from the hips over the first rings.
      // Pawn and bishop: a longer, smoother hip-to-thigh blend, and the ball of
      // the foot shares the toe bone like the pad and toe roots there.
      const pw = feathered ? 0.8 * (1 - ss(s0, sH + 0.2 * (sK - sH), s)) : 0.75 * (1 - ss(s0, sH + 0.12 * (sK - sH), s));
      const toeK = feathered ? 0.5 * ss(sA + 0.6 * (sB - sA), sB, s) : 0;
      const skin0 = pack(addSkin(along(s, regs, 1 - pw), rigid(hips), pw)), skin = toeK > 0 ? blend(skin0, rigid(l.toe), toeK) : skin0;
      const fmix = ss(sA - 0.1 * (sA - sK), sA + 0.45 * (sB - sA), s), low = fmix > 0.5;
      const kneeBack = bell((s - sK) / (2.4 * r[1])) * ss(0.1, 0.7, -nrm.z);
      const ankle = bell((s - sA) / (2 * r[3])) * ss(0.1, 0.7, nrm.z);
      // King and queen: a bony knee cap, an ankle knob, and scutes down the
      // front of the metatarsus.
      let scute = 0;
      if (R === "k" || R === "q") {
        const sc = R === "k" ? 1 : 0.8;
        q.addScaledVector(nrm, sc * 0.0045 * bell((s - sK) / (1.6 * r[1])) * ss(0.2, 0.8, nrm.z));
        q.addScaledVector(nrm, sc * 0.003 * bell((s - sA) / (1.3 * r[3])) * (0.6 + 0.4 * abs(nrm.x)));
        const mt = clamp((s - sA) / max(1e-4, sB - sA), 0, 1);
        if (mt > 0.08 && mt < 0.92) scute = ss(0.2, 0.7, nrm.z) * (0.35 + 0.65 * max(0, sin(mt * PI * 10)));
      } else if (R === "n" || R === "b" || R === "p") {
        // Raptors: a knee cap, a calf mass behind the upper shin tapering to a
        // slim lower shin, an ankle knob, and raised scutes down the front of
        // the metatarsus (grooves between them).
        q.addScaledVector(nrm, r[1] * 0.22 * bell((s - sK) / (1.5 * r[1])) * ss(0.2, 0.8, nrm.z));
        const calfS = sK + 0.32 * (sA - sK);
        q.addScaledVector(nrm, r[2] * 0.2 * bell((s - calfS) / (0.26 * (sA - sK))) * ss(-0.1, 0.7, -nrm.z));
        q.addScaledVector(nrm, r[3] * 0.22 * bell((s - sA) / (1.2 * r[3])) * (0.5 + 0.5 * abs(nrm.x)));
        const mt = clamp((s - sA) / max(1e-4, sB - sA), 0, 1);
        if (mt > 0.1 && mt < 0.9) {
          const band = (mt * 7) % 1, plate = ss(0, 0.18, band) * ss(1, 0.78, band), front = ss(0.25, 0.75, nrm.z);
          q.addScaledVector(nrm, r[4] * 0.35 * plate * front);
          scute = front * (1 - plate);
        }
      } else if (R === "r") {
        // Rook: skin folds across the front of the knee and round the ankle.
        const fold = 0.5 + 0.5 * sin(((s - sK) / r[1]) * 9);
        scute = max(bell((s - sK) / (1.6 * r[1])) * ss(0, 0.6, nrm.z), 0.7 * bell((s - sA) / (1.4 * r[3]))) * fold;
      }
      const v = add(q, skin, low ? FOOT : HIDE, LEG, {
        ao: quad ? 0.6 + 0.4 * contact(q) : contact(q), crease: max((quad ? 0.15 : 0.85) * kneeBack, 0.6 * ankle, 0.7 * scute), fm: fmix,
        fuzz: feathered ? 1 - ss(sH + 0.3 * (sK - sH), sK + 0.15 * (sA - sK), s) : 0,
      });
      if (R === "k" || R === "q") bodyMix.set(v, 1 - ss(sH, sH + 0.85 * (sK - sH), s));
      return v;
    });
  }

  /** A digit from base along dir, ending in a claw (or a blunt nail). */
  const digit = (base: Vec, dir: Vec, len: number, r: number, root: Skin, tip: Skin, o: { raised?: number; claw?: number; blunt?: boolean; pt?: number; knuckle?: number; ramp?: boolean }) => {
    const d = dir.clone().normalize(), upv = new V(0, 1, 0);
    const pts: Vec[] = [], rad: number[][] = [];
    for (let k = 0; k <= 5; k++) {
      const t = k / 5;
      const q = base.clone().addScaledVector(d, len * t);
      q.y = lerp(base.y, r * 0.85, t) + (o.raised ?? 0) * len * t * t;
      pts.push(q);
      const rr = r * (1.12 - 0.32 * t) * (1 + (o.knuckle ?? 0.07) * cos(2 * PI * 2.5 * t));
      rad.push([rr, rr, rr * 0.82]);
    }
    const lat = new V().crossVectors(upv, d).normalize();
    const pt = o.pt ?? FOOTP;
    // ramp: the root-to-tip weights fade over the first half of the digit instead of stepping.
    strand(pts, rad, 7, lat, (i, q, _n, _th, t) => add(q, o.ramp ? blend(root, tip, ss(0, 0.6, t)) : t < 0.21 ? root : tip, FOOT, pt));
    const end = pts[5], c = (o.claw ?? 1.6) * r;
    const nail = (cp: Vec[], rr: (number | number[])[], segs: number) =>
      strand(cp, rr, segs, lat, (i, q, _n, _th, t) => add(q, tip, KERATIN, pt, { aux: t }));
    if (o.blunt) {
      // A long, blunt hoof-claw (about a third of the digit's length) growing
      // out of the toe end and curving down to the ground.
      const cp = [end.clone().addScaledVector(d, -r * 0.6).add(new V(0, r * 0.05, 0)), end.clone().addScaledVector(d, r * 0.55).add(new V(0, r * 0.04, 0)),
        end.clone().addScaledVector(d, r * 1.5).add(new V(0, -r * 0.18, 0)), end.clone().addScaledVector(d, r * 2.2).add(new V(0, -r * 0.6, 0))];
      cp.forEach((q) => (q.y = max(q.y, 0.0005)));
      nail(cp, [[r * 0.98, r * 0.86, r * 0.72], [r * 0.88, r * 0.72, r * 0.56], [r * 0.62, r * 0.42], [r * 0.24, r * 0.12]], 10);
    } else if (o.raised) {
      // The sickle: a tall, strongly hooked claw.
      nail([end.clone().addScaledVector(d, -r * 0.3), end.clone().addScaledVector(d, c * 0.3).addScaledVector(upv, c * 0.62),
        end.clone().addScaledVector(d, c * 0.85).addScaledVector(upv, c * 0.82), end.clone().addScaledVector(d, c * 1.3).addScaledVector(upv, c * 0.5),
        end.clone().addScaledVector(d, c * 1.45).addScaledVector(upv, c * 0.08)],
      [r * 1.05, r * 0.82, r * 0.55, r * 0.28, 0.0002], 8);
    } else {
      const cp = [end.clone().addScaledVector(d, -r * 0.3), end.clone().addScaledVector(d, c * 0.45).addScaledVector(upv, c * 0.12),
        end.clone().addScaledVector(d, c * 0.85).addScaledVector(upv, -c * 0.15), end.clone().addScaledVector(d, c * 1.05).addScaledVector(upv, -c * 0.6)];
      cp.forEach((q) => (q.y = max(q.y, 0.0004)));
      nail(cp, [r * 0.8, r * 0.6, r * 0.32, 0.0002], 6);
    }
  };
  /** A soft pad: an ellipsoid of revolution along dir. */
  const pad = (c: Vec, dir: Vec, len: number, w: number, h: number, skin: Skin, skinAt?: (k: number) => Skin) => {
    const d = dir.clone().normalize();
    const ks = [-1, -0.7, -0.3, 0.2, 0.65, 1], pts = ks.map((k) => c.clone().addScaledVector(d, len * k));
    const prof = [0.05, 0.72, 0.98, 0.96, 0.7, 0.05];
    strand(pts, prof.map((k) => [w * k, h * k, h * k * 0.8]), 8, new V().crossVectors(new V(0, 1, 0), d).normalize(),
      (i, q) => add(q, skinAt ? skinAt(ks[i]) : skin, FOOT, FOOTP));
  };

  for (const l of legs) {
    const L = S.leg, σ = l.σ, rb = L.r[5];
    const root = blend(rigid(l.foot), rigid(l.toe), 0.5), toe = rigid(l.toe);
    pad(l.B.clone().add(new V(0, -rb * 0.05, rb * (quad ? 0.15 : 0.35))), new V(0, 0, 1), rb * (quad ? 0.95 : 1.35), rb * (quad ? 1.0 : 1.35), rb * (quad ? 0.62 : 0.95), root,
      // Pawn and bishop: the pad follows the metatarsus at its heel, the toes at its front.
      feathered ? (k) => blend(rigid(l.foot), toe, lerp(0.4, 0.85, ss(-1, 1, k))) : undefined);
    if (quad) {
      // Four long, separate toes fanning out like a big lizard's, each with a
      // long blunt hoof-claw; the inner and outer toes a little shorter.
      for (const ψ of [-0.72, -0.24, 0.24, 0.72]) {
        const d = new V(σ * sin(ψ), 0, cos(ψ));
        digit(l.B.clone().addScaledVector(d, rb * 0.4), d, L.toe * (1 - 0.25 * abs(ψ)), L.toeR, root, toe, { blunt: true, knuckle: 0.14 });
      }
      continue;
    }
    const raptor = R === "n" || R === "p";
    // Toe II is medial (toward the midline), IV lateral; the raptors hold II up.
    const toes: [number, number, boolean][] = R === "b" ? [[-0.46, 0.78, false], [0, 1, false], [0.42, 0.86, false]] : [[-0.36, 0.8, raptor], [0, 1, false], [0.34, 0.86, false]];
    for (const [ψ, k, raised] of toes) {
      const d = new V(σ * sin(ψ), 0, cos(ψ));
      digit(l.B.clone().addScaledVector(d, rb * 0.2), d, L.toe * k * (raised ? 0.55 : 1), L.toeR * (raised ? 1.05 : 1), root, toe,
        { raised: raised ? 0.75 : 0, claw: raised ? 3.4 : R === "k" || R === "q" ? 1.5 : 1.7, ...(R === "k" || R === "q" ? {} : { knuckle: 0.14 }), ...(feathered ? { ramp: true } : {}) });
    }
    // The dewclaw on the inside of the metatarsus.
    // Bishop: a small hallux (toe I) high on the back of the metatarsus, pointing back, off the ground.
    const hb = R === "b" ? l.B.clone().lerp(l.A, 0.34).add(new V(-σ * L.r[4] * 0.5, 0, -L.r[4] * 1.1)) : l.B.clone().lerp(l.A, 0.24).add(new V(-σ * L.r[4] * 0.8, 0, -L.r[4] * 0.4));
    if (R === "b") {
      // (digit() always runs its tip down to the ground, so the hallux is built here.)
      const hd = new V(-σ * 0.3, -0.12, -0.95).normalize(), hl = L.toe * 0.26, hr = L.toeR * 0.6, lat = new V().crossVectors(new V(0, 1, 0), hd).normalize();
      const hp = [0, 0.35, 0.7, 1].map((t) => hb.clone().addScaledVector(hd, hl * t));
      strand(hp, [hr * 1.1, hr, hr * 0.9, hr * 0.75], 7, lat, (_i, q) => add(q, rigid(l.foot), FOOT, FOOTP));
      const e = hp[3], cl = hr * 2;
      strand([e.clone().addScaledVector(hd, -hr * 0.3), e.clone().addScaledVector(hd, cl * 0.5).add(new V(0, -cl * 0.1, 0)), e.clone().addScaledVector(hd, cl * 0.85).add(new V(0, -cl * 0.45, 0))],
        [hr * 0.75, hr * 0.45, 0.0002], 6, lat, (_i, q, _n, _th, t) => add(q, rigid(l.foot), KERATIN, FOOTP, { aux: t }));
    } else digit(hb, new V(-σ * 0.35, -0.5, -0.8), L.toe * 0.3, L.toeR * 0.6, rigid(l.foot), rigid(l.foot), { claw: 1.4 });
  }

  // ---------------------------------------------------------------- arms
  for (const a of arms) {
    const D = S.arm, r = D.r, σ = a.σ;
    const S0 = a.Sh.clone().add(new V(-σ * r[0] * 0.7, r[0] * 0.4, 0));
    const pts = [S0, a.Sh, a.Sh.clone().lerp(a.E, 0.5), a.E, a.E.clone().lerp(a.W, 0.5), a.W, a.Hn];
    const rad = quad
      // Thick upper arm, a forearm tapering to a broad wrist.
      ? [[r[0] * 1.05, r[0]], [r[0], r[0]], [r[0] * 0.95, r[0] * 0.96], [r[0] * 0.88, r[0] * 0.88], [r[0] * 0.74, r[0] * 0.72],
        [r[0] * 0.6, r[0] * 0.52], [r[0] * 0.58, r[0] * 0.44]]
      : [[r[0] * 1.1, r[0]], [r[0], r[0]], [r[0] * 0.85, r[0] * 0.9], [r[1], r[1]], [r[2] * 0.95, r[2]], [r[2], r[2]], [r[3], r[3] * 0.8]];
    const path = pathSects(pts, rad, quad ? 26 : 20, new V(1, 0, 0));
    const [s0, sS, , sE, , sW, sH] = path.knots;
    const regs = chain([{ bone: a.arm, a: s0, b: sE }, { bone: a.elbow, a: sE, b: sW }, { bone: a.wrist, a: sW, b: sH }], feathered ? 0.55 : 0.45);
    tube(path.sects, quad ? limbSegs : max(8, limbSegs - 2), (i, j, q, nrm) => {
      const s = path.sects[i].s;
      // Pawn and bishop: a longer torso-to-arm blend at the shoulder.
      const tw = feathered ? 0.8 * (1 - ss(s0, sS + 0.5 * (sE - sS), s)) : 0.7 * (1 - ss(s0, sS + 0.2 * (sE - sS), s));
      const skin = pack(addSkin(along(s, regs, 1 - tw), rigid(torso), tw));
      const fmix = quad ? ss(sW - 0.15 * (sW - sE), sW + 0.5 * (sH - sW), s) : 0, low = fmix > 0.5;
      // The elbow pit; the rook also gets skin folds round the elbow and wrist.
      const pit = bell((s - sE) / (2.4 * r[1])) * ss(0.1, 0.7, quad ? nrm.z : -nrm.z) * (quad ? 0.6 + 0.4 * sin(((s - sE) / r[1]) * 9) : 1);
      // Rook: a triceps mass on the back of the upper arm.
      if (quad) q.addScaledVector(nrm, r[0] * 0.2 * bell((s - (sS + sE) / 2) / (0.6 * (sE - sS))) * ss(0, 0.7, -nrm.z));
      return add(q, skin, low ? FOOT : HIDE, ARM, { fm: fmix,
        ao: contact(q), crease: 0.7 * pit,
        fuzz: feathered ? 1 - 0.6 * ss(sW, sH, s) : 0,
      });
    });
    const wrist = rigid(a.wrist);
    if (quad) {
      // The hand: a small palm pad and five separate digits splayed forward
      // and outward, each with a long blunt hoof-claw (IV and V smaller).
      pad(a.Hn.clone().add(new V(0, -0.004, 0)), new V(0, 0, 1), r[3] * 0.8, r[3] * 1.0, r[3] * 0.6, wrist);
      for (const [ψ, k] of [[-0.95, 0.7], [-0.45, 0.95], [0.02, 1], [0.48, 0.9], [0.95, 0.7]]) {
        const d = new V(σ * sin(ψ), 0, cos(ψ));
        digit(a.Hn.clone().addScaledVector(d, r[3] * 0.4).setY(D.fR * 1.1), d, D.fLen * k, D.fR * (0.8 + 0.2 * k), wrist, wrist, { blunt: true, knuckle: 0.14 });
      }
      continue;
    }
    // Theropod hands: palms face inward, so the fingers fan out in the
    // body's vertical plane and curl toward the midline, claws hooked.
    const hd = a.Hn.clone().sub(a.W).normalize();
    if (R === "b") {
      // Oviraptorid hand (2-3-4 phalanges): the palm faces the chest, the
      // three fingers sit fore-aft (I short and stout, II longest, III
      // slender), each flexed a little at every joint toward the palm, and
      // each ends in a big, deep, side-to-side flattened, strongly hooked claw.
      // (Turned a little back as well, so the claws read in side view.)
      const palm = new V(-σ, -0.3, -0.2).normalize();
      const fore = new V().crossVectors(palm, hd).normalize();
      if (fore.z < 0) fore.negate();
      // [offset along fore, length share, radius share, phalanges]
      const digits: [number, number, number, number][] = [[1.3, 0.6, 1.2, 2], [0, 1, 1, 3], [-1.15, 0.88, 0.8, 4]];
      for (const [off, ls, rs, nPh] of digits) {
        const fl = D.fLen * ls, fr = D.fR * rs, seg = fl / nPh;
        let q = a.Hn.clone().addScaledVector(fore, off * D.fR * 1.2).addScaledVector(hd, -fr * 0.6);
        let dir = hd.clone().addScaledVector(fore, off * 0.1).normalize();
        const pts = [q.clone()], rad: number[] = [fr * 1.05];
        for (let j = 0; j < nPh; j++) {
          dir = dir.multiplyScalar(cos(0.24)).addScaledVector(palm, sin(0.24)).normalize();
          pts.push(q.clone().addScaledVector(dir, seg * 0.5));
          q = q.clone().addScaledVector(dir, seg);
          pts.push(q.clone());
          rad.push(fr * (0.9 - 0.16 * (j + 0.5) / nPh), fr * (1.02 - 0.16 * (j + 1) / nPh));
        }
        strand(pts, rad, 7, fore, (_i, qq) => add(qq, wrist, HIDE, ARM));
        // The claw: an arc curling on toward the palm, deep at the root.
        const c = fr * (ls < 0.7 ? 4.6 : 4.2), cp = [q.clone().addScaledVector(dir, -fr * 0.5)], cr: number[][] = [[fr * 0.62, fr, fr]];
        let cq = q.clone();
        for (let m = 1; m <= 5; m++) {
          const ang = 0.15 + 1.25 * (m - 0.5) / 5, k = 1 - m / 5.4;
          cq = cq.clone().addScaledVector(dir.clone().multiplyScalar(cos(ang)).addScaledVector(palm, sin(ang)), c / 5);
          cp.push(cq);
          cr.push([max(0.0002, fr * 0.5 * k), max(0.0002, fr * 1.05 * k), max(0.0002, fr * 0.9 * k)]);
        }
        strand(cp, cr, 7, fore, (_i, qq, _n, _th, tt) => add(qq, wrist, KERATIN, ARM, { aux: tt }));
      }
      continue;
    }
    const side = new V().crossVectors(hd, new V(σ, 0, 0)).normalize();
    const curl = new V(-σ * 0.6, -0.8, 0).normalize();
    for (let k = 0; k < D.fingers; k++) {
      const t = k - (D.fingers - 1) / 2;
      const d = hd.clone().addScaledVector(side, t * 0.35).addScaledVector(curl, 0.2).normalize();
      const fl = D.fLen * (1 - 0.15 * abs(t)), fr = D.fR;
      const base = a.Hn.clone().addScaledVector(d, -fr * 0.5).addScaledVector(side, t * fr * 1.1);
      const fp = [base, base.clone().addScaledVector(d, fl * 0.45), base.clone().addScaledVector(d, fl * 0.8).addScaledVector(curl, fl * 0.18),
        base.clone().addScaledVector(d, fl).addScaledVector(curl, fl * 0.4)];
      strand(fp, [fr, fr * 0.88, fr * 0.74, fr * 0.6], 6, side, (i, q) => add(q, wrist, HIDE, ARM));
      if (R === "q") continue;
      // Knight: bigger (x1.4), more hooked hand claws.
      const kn = R === "n", hk = kn ? 1.45 : 1;
      const e = fp[3], cd = e.clone().sub(fp[2]).normalize(), c = fr * 2.1 * (kn ? 1.4 : 1);
      const cp = [e.clone().addScaledVector(cd, -fr * 0.3), e.clone().addScaledVector(cd, c * 0.45),
        e.clone().addScaledVector(cd, c * 0.8).addScaledVector(curl, c * 0.3 * hk), e.clone().addScaledVector(cd, c * (kn ? 0.9 : 1)).addScaledVector(curl, c * 0.75 * hk)];
      strand(cp, [fr * 0.75 * (kn ? 1.15 : 1), fr * 0.55 * (kn ? 1.1 : 1), fr * 0.28, 0.0002], 5, side, (i, q, _n, _th, tt) => add(q, wrist, KERATIN, ARM, { aux: tt }));
    }
  }

  // ---------------------------------------------------------------- feathers (dinoFeathers.ts)
  const sink = newFeatherSink();
  if (feathered) {
    const tip = pal.featherTip, color = pal.feather;
    // Tail points from the base of the tail to its tip, with the bone at each.
    const tailPts = (from: number, count: number) => Array.from({ length: count }, (_, i) => sp.point(lerp(from, 0.004, i / (count - 1))));
    // The strongest spine bone (Tail*, Hips) at each point: near the tail base
    // the trunk vertices also carry the thigh, which must not drag the feathers.
    const legBones = new Set(legs.flatMap((l) => [l.thigh, l.knee, l.foot, l.toe]));
    const tailBones = (q: Vec[]) => q.map((x) => {
      const [bi, bw] = adopt(x);
      let best = hips, w = -1;
      bi.forEach((b, k) => { if (!legBones.has(b) && bw[k] > w) { w = bw[k]; best = b; } });
      return best;
    });
    // Folded wings lie on the flank: the trunk plus the upper thighs (vertices
    // near hip→mid-thigh), so the primaries ride over the hip, not through it.
    const flankPts: number[] = Array.from(pos.slice(trunkStart * 3, trunkEnd * 3));
    const fq = new V();
    for (let i = trunkEnd; i < pos.length / 3; i++) {
      fq.fromArray(pos, i * 3);
      if (legs.some((l) => distToSegment(fq, l.H, l.H.clone().lerp(l.K, 0.6)) < S.leg.r[0] * 1.8)) flankPts.push(fq.x, fq.y, fq.z);
    }
    const flank = flankSampler(flankPts);
    // Back line over the hips: the folded primaries aim at the upper flank,
    // about halfway from the hip joint to the spine, so the board camera sees them.
    const backY = (z: number) => {
      let top = -Infinity;
      for (let i = 0; i + 2 < flankPts.length; i += 3)
        if (Math.abs(flankPts[i]) < 0.02 && Math.abs(flankPts[i + 2] - z) < 0.03) top = max(top, flankPts[i + 1]);
      return top;
    };
    arms.forEach((a, i) => {
      const l = legs.find((g) => g.σ === a.σ) ?? legs[0];
      wing(sink, {
        // Bishop: the flight feathers root along the forearm and wrist and lie
        // back along the arm, so the wing takes a folded-back hand line, not the
        // real hand (which hangs in front of the fan).
        shoulder: v3(a.Sh), elbow: v3(a.E), wrist: v3(a.W), side: a.σ > 0 ? 1 : -1,
        fingerTip: R === "b" ? v3(a.W.clone().add(new V(0, -0.004, -0.026))) : v3(a.Hn),
        bones: { upper: a.arm, fore: a.elbow, hand: a.wrist },
        primaries: R === "b" ? 9 : 10, secondaries: R === "b" ? 10 : 12, length: R === "p" ? 0.1 : 0.15,
        folded: true, color, tip, seed: 11 + i,
        // Pawn: tips high on the back flank, above the thigh, so the fold lies flat to the body.
        foldTarget: [l.H.x * (R === "p" ? 1.1 : 1.5), Number.isFinite(backY(l.H.z)) ? lerp(l.H.y, backY(l.H.z), R === "p" ? 0.9 : 0.7) : l.H.y + 0.01, l.H.z - 0.06], flank,
      });
    });
    if (R === "p") legs.forEach((l, i) => legFeathers(sink, {
      knee: v3(l.K), ankle: v3(l.A), toe: v3(l.B), side: l.σ > 0 ? 1 : -1, bones: { shin: l.knee, meta: l.foot },
      count: 7, length: 0.045, color, tip, seed: 31 + i,
    }));
    // Microraptor: a narrow frond lying flat on the back half, two short streamers;
    // Oviraptor: a short fan at the tip. (The Velociraptor is scaly.)
    const pts = tailPts(R === "p" ? sT1 * 0.5 : 0.07, R === "b" ? 4 : 8);
    tailFeathers(sink, {
      points: pts.map(v3), bones: tailBones(pts), style: R === "b" ? "fan-tip" : "frond",
      length: R === "p" ? 0.034 : 0.085, ...(R === "p" ? { baseLength: 0.01, spacing: 0.009 } : {}), color, tip, seed: 51,
    });
    if (R === "p") tailFeathers(sink, { points: pts.map(v3), bones: tailBones(pts), style: "streamers", length: 0.03, color, tip, seed: 52 });
    if (R === "b") { const bt = tailPts(sT1 * 0.9, 8); tailFeathers(sink, { points: bt.map(v3), bones: tailBones(bt), style: "frond", length: 0.05, baseLength: 0.03, spacing: 0.03, segments: [2, 3], color, tip, seed: 53 }); }
    {
      // Coat: head (not the snout tip), neck, back, thighs to the knee, the whole tail.
      const featherC = new T.Color(color);
      let hz0 = Infinity, hz1 = -Infinity;
      for (let i = 0; i < part.length; i++) if (PARTS[part[i]] === "head") { hz0 = Math.min(hz0, pos[i * 3 + 2]); hz1 = Math.max(hz1, pos[i * 3 + 2]); }
      const coatD = Array.from(fuzz, (x, i) => {
        const pt = PARTS[part[i]];
        if (pt === "arm" || pt === "foot" || pt === "casque" || pt === "frill") return 0;
        // Head: not the snout, not below the mouth line (jaw-weighted); the
        // bishop's bare face only takes the coat at the back of the skull.
        if (pt === "head") {
          let jw = 0;
          for (let k = 0; k < 4; k++) if (ids[i * 4 + k] === jaw) jw += wts[i * 4 + k];
          return (tag[i] === HIDE || tag[i] === FACE) && jw < 0.3 && pos[i * 3 + 2] < hz0 + (R === "b" ? 0.16 : 0.34) * (hz1 - hz0) ? max(x, 0.5) : 0;
        }
        return R === "b" && x > 0.1 ? max(x, 0.55) : x;
      });
      coat(sink, {
        pos, index, skinIndex: ids, skinWeight: wts, density: coatD,
        spacing: R === "p" ? 0.0082 : 0.014, length: R === "p" ? 0.03 : 0.042, width: R === "p" ? 0.95 : 0.75, max: R === "p" ? 900 : 410,
        lift: R === "p" ? 0.09 : 0.14, color, seed: 61,
        tint: (i, p, n) => { const c = dinoShade(R, sideKey, n, p, PARTS[part[i]], 0, new T.Color()); if (R === "b") c.lerp(featherC, 0.2); return [c.r, c.g, c.b]; },
        thin: { fuzz, keep: 0.35 },
        scaleAt: (i) => (PARTS[part[i]] === "leg" ? 0.6 : 1),
        // Pawn: no contour cards over the top of the body (head, neck, back,
        // flanks); feathers stay on the wings, tail, thighs and belly.
        keep: R === "p" ? (i, cn) => !(PARTS[part[i]] === "head" || PARTS[part[i]] === "neck" || PARTS[part[i]] === "body") || cn.y < -0.35
          // Bishop: none on the top of the skull, where they lay over the casque.
          : R === "b" ? (i, cn) => !(PARTS[part[i]] === "head" && cn.y > 0.1) : undefined,
      });
    }
  }

  // ---------------------------------------------------------------- contact shading on the trunk
  for (let i = trunkStart; i < trunkEnd; i++) {
    p.fromArray(pos, i * 3);
    let k = 1;
    for (const l of legs) {
      if (p.y > l.H.y) continue;
      const rr = S.leg.r[0];
      k *= lerp(quad ? 0.86 : 0.62, 1, ss(rr * 0.95, rr * 1.9, distToSegment(p, l.H, l.K)));
    }
    for (const a of arms) {
      if (p.y > a.Sh.y) continue;
      const rr = S.arm.r[0];
      k *= lerp(0.65, 1, ss(rr * 0.95, rr * 1.9, distToSegment(p, a.Sh, a.E)));
    }
    ao[i] *= k;
  }

  // ---------------------------------------------------------------- geometry
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  // Bishop: softer shading over the beak's facets and the toe knuckles (a
  // ring of highlight); positions unchanged (dinoNormals.ts).
  if (R === "b") smoothNormals(g, (i) => (tag[i] === KERATIN && part[i] === HEAD) || part[i] === FOOTP, 3);
  const normals = g.getAttribute("normal");
  const count = pos.length / 3;
  const color = new Float32Array(count * 3), gloss = new Float32Array(count), detail = new Float32Array(count);
  const c = new T.Color(), dark = new T.Color(0x1c1612);
  const pupil = new T.Color(0x050403), rim = new T.Color(0x22180f), iris = new T.Color(pal.eye);
  const keratin = new T.Color(pal.keratin), keratinTip = new T.Color(0x9a9284), gums = new T.Color(pal.gums);
  // Face skin. The bishop: the body (neck) palette, a shade darker (bare skin,
  // like the reference); the others use the head colour.
  const faceAt = (out: T.Color) => (R === "b" ? dinoShade(R, sideKey, n, p, "neck", 0, out).multiplyScalar(0.8) : dinoShade(R, sideKey, n, p, "head", 0, out));
  for (let i = 0; i < count; i++) {
    p.fromArray(pos, i * 3);
    n.fromBufferAttribute(normals, i);
    const t = tag[i], a = aux[i];
    switch (t) {
      case KERATIN:
        // Queen: one even horn and claw colour, a short soft blend into the skin at the horn base.
        if (R === "q") {
          dinoKeratin(R, sideKey, a, km[i], km[i] < 1 ? dinoShade(R, sideKey, n, p, "head", 0, new T.Color()) : null, c);
          break;
        }
        c.copy(keratin).lerp(keratinTip, 0.3 * a * a);
        // The beak's edge ramps into the face skin.
        if (km[i] < 1) c.lerp(faceAt(new T.Color()), 1 - km[i]);
        break;
      case TEETH: c.set(pal.teeth).multiplyScalar(0.78 + 0.22 * a); break;
      case MOUTH: c.set(pal.mouth).lerp(gums, a); break;
      case TONGUE: c.set(pal.tongue); break;
      // Pupil, the dark lid line, and an iris darkening toward its rim.
      case EYE: if (a === 0) c.copy(pupil); else if (a === 1) c.copy(rim); else c.copy(iris).multiplyScalar((1.12 - 0.5 * a) * (0.88 + 0.24 * rnd(i))); break;
      case CASQUE:
        dinoShade(R, sideKey, n, p, "casque", a, c);
        if (km[i] < 1) c.lerp(faceAt(new T.Color()), 1 - km[i]);
        break;
      case FRILL: dinoShade(R, sideKey, n, p, "frill", a, c); break;
      default: {
        if (R === "b" && part[i] === HEAD) faceAt(c);
        else dinoShade(R, sideKey, n, p, PARTS[part[i]], 0, c);
        if (fm[i] > 0) c.lerp(dinoShade(R, sideKey, n, p, "foot", 0, new T.Color()), fm[i]);
        const bw = bodyMix.get(i);
        if (bw) c.lerp(dinoShade(R, sideKey, n, p, "body", 0, new T.Color()), bw);
      }
    }
    if (t === FACE) {
      for (const sp2 of spots) {
        const d = p.distanceTo(sp2.c);
        if (d < sp2.r) c.lerp(dark, 0.85 * (1 - ss(sp2.r * 0.4, sp2.r, d)));
      }
      for (const e of eyes) ao[i] *= lerp(0.6, 1, ss(S.eye.r * 1.15, S.eye.r * 2.2, p.distanceTo(e)));
    }
    c.multiplyScalar(ao[i]);
    color[i * 3] = c.r; color[i * 3 + 1] = c.g; color[i * 3 + 2] = c.b;
    gloss[i] = t === HIDE && quad ? 0.85 : ROUGH[t];
    detail[i] = DETAIL[t];
    // Where keratin ramps into skin, its roughness and scale detail ramp too.
    if ((t === KERATIN || t === CASQUE) && km[i] < 1) { gloss[i] = lerp(ROUGH[FACE], ROUGH[t], km[i]); detail[i] = lerp(DETAIL[FACE], DETAIL[t], km[i]); }
    // The casque's gloss tag steps at mid-blend (between the face and casque
    // tags a ramp would read as plain hide); the colour still blends.
    if (t === CASQUE && km[i] < 1) gloss[i] = km[i] < 0.5 ? ROUGH[FACE] : ROUGH[CASQUE];
  }
  g.setAttribute("color", new T.BufferAttribute(color, 3));
  g.setAttribute("skinIndex", new T.Uint16BufferAttribute(ids, 4));
  g.setAttribute("skinWeight", new T.Float32BufferAttribute(wts, 4));
  g.setAttribute("gloss", new T.BufferAttribute(gloss, 1));
  g.setAttribute("detail", new T.BufferAttribute(detail, 1));
  g.setAttribute("crease", new T.Float32BufferAttribute(crease, 1));
  g.setAttribute("fuzz", new T.Float32BufferAttribute(fuzz, 1));
  const fg = sink.pos.length ? sinkGeometry(sink) : null;

  // Stand on the ground: shift the shapes and the spine (Hips stays at 0).
  let minY = Infinity;
  for (const geo of [g, fg]) {
    if (!geo) continue;
    const at = geo.getAttribute("position");
    for (let i = 0; i < at.count; i++) minY = min(minY, at.getY(i));
  }
  for (const geo of [g, fg]) {
    if (!geo) continue;
    const at = geo.getAttribute("position") as T.BufferAttribute;
    for (let i = 0; i < at.count; i++) at.setY(i, at.getY(i) - minY);
    at.needsUpdate = true;
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  }
  for (const b of bones[hips].children) (b as T.Bone).position.y -= minY;
  bindAt.forEach((v, i) => { if (i !== hips) v.y -= minY; });

  const body = new T.SkinnedMesh(g, dinoHideMaterial(R, sideKey));
  body.material.userData.naturalHide = true;
  body.name = "Livery";
  body.add(bones[hips]);
  body.bind(new T.Skeleton(bones));
  scene.add(body);
  if (fg) {
    const plume = new T.SkinnedMesh(fg, dinoFeatherMaterial(R, sideKey));
    plume.material.userData.naturalHide = true;
    plume.name = "Livery-feathers";
    plume.bind(body.skeleton, body.bindMatrix);
    scene.add(plume);
  }
  if (feathered) for (const shell of dinoFuzz(body, R, sideKey)) scene.add(shell);
  finishDinoSkin(scene, R);

  const box = new T.Box3();
  for (const geo of [g, fg]) if (geo) box.union(geo.boundingBox!);
  // Larger on the board than a one-square fit, at the user's request (1.3 × 1.5, the pawn × 1.7 more).
  const growth = BOARD_GROWTH * RANK_GROWTH * (R === "p" ? PAWN_GROWTH : 1);
  scene.userData.boardHeight = growth * (box.max.y - box.min.y) * min(1, 0.989 / (box.max.z - box.min.z));

  const at = (b: number) => bindAt[b];
  const len2 = (a: number, b: number) => at(a).distanceTo(at(b));
  const L0 = legs[0], A0 = arms[0];
  const dino: DinoBody = {
    rank,
    hip: at(L0.thigh).y,
    legLength: len2(L0.thigh, L0.knee) + len2(L0.knee, L0.foot) + len2(L0.foot, L0.toe),
    armLength: len2(A0.arm, A0.elbow) + len2(A0.elbow, A0.wrist) + A0.W.distanceTo(A0.Hn),
    quadruped: quad,
    feathered,
    // Bind-pose joints so dinoMotion plants the feet exactly (A0.Hn was not shifted by minY).
    legJoints: [L0.thigh, L0.knee, L0.foot, L0.toe].map((b) => at(b).toArray()) as [P3, P3, P3, P3],
    armJoints: [...[A0.arm, A0.elbow, A0.wrist].map((b) => at(b).toArray()), [A0.Hn.x, A0.Hn.y - minY, A0.Hn.z]] as [P3, P3, P3, P3],
    // Jaw bind position (local to Head) and skull half-depth at the hinge: the k/q gape drops and slides the hinge.
    jaw: { rest: bones[jaw].position.toArray() as P3, depth: hingeF.b },
    // Tail1..Tail7 and the tip, so dinoMotion can correct the tail carriage (no up-hook).
    tailJoints: [...tails.map((b) => at(b).toArray() as P3), [sp.point(0).x, sp.point(0).y - minY, sp.point(0).z] as P3],
  };
  const clips = dinoClips(dino);
  // The fallen body rests on its flank, not under the board.
  groundClampClip(scene, clips.death);
  return { scene, clips };
}
