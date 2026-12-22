import * as T from "three";
import type { PieceKind } from "../core/types";

/**
 * Dinosaur army clips (BRIEF section G): idle, walk, run, attack and death,
 * sampled from asymmetric functions of the gait phase instead of 5-key sines.
 *
 * Conventions of the dinosaur skeleton (dinosaurs.ts):
 * - every bone has an identity rest rotation, so clip values are offsets from
 *   the bind pose; Hips sits at the origin (on the ground) and Spine at the hip
 *   joint, so `Hips.position[y]` is an offset from 0;
 * - the figure faces +z, L = +x. A positive x rotation pitches a forward bone
 *   (neck, head, jaw) down, swings a hanging limb backward, and lifts a tail.
 *
 * The hind legs are solved by inverse kinematics on a digitigrade foot path:
 * the ball of the foot (the Toe joint) slides back at constant speed on the
 * ground through the stance, the metatarsus stays steep and rolls over the
 * toes at toe-off, and the swing is a fast cycloid arc with the foot folded.
 * The rook's arm chain is solved the same way as a front leg.
 */

export type V3 = [number, number, number];

export interface DinoBody {
  rank: PieceKind;        // p n b r q k
  hip: number;            // bind-pose hip height (Hips → ground), figure units
  legLength: number;      // thigh + shin + metatarsus
  armLength: number;
  quadruped: boolean;     // rook
  feathered: boolean;     // p n b
  /**
   * Optional: bind-pose positions (figure space) of ThighL, ShinL, MetaL and
   * ToeL. With them the feet plant exactly; without, the leg is estimated from
   * hip and legLength.
   */
  legJoints?: [V3, V3, V3, V3];
  /** Optional: UpperArmL, ForearmL, HandL and the tip of the hand (the front foot's contact on the rook). */
  armJoints?: [V3, V3, V3, V3];
  /**
   * Optional: the Jaw bone's bind position (local to Head) and the jaw depth.
   * With it, a wide k/q gape also drops the hinge and slides it back toward the
   * throat, so the open mouth reads as a U instead of a V from the side.
   */
  jaw?: { rest: V3; depth: number };
  /**
   * Optional: Tail1..Tail7 bind positions and the tail tip (8 points, model
   * space). With them every clip corrects the tail carriage: no segment rises
   * above the one before it once the tail droops (no upward hook at the tip),
   * and the rook's tail hangs in a gentle curve that flattens to the tip.
   */
  tailJoints?: V3[];
}

const { sin, cos, abs, max, min, atan2, hypot, acos, PI } = Math;
const TAU = 2 * PI;
const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const ss = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const wrap = (u: number) => ((u % 1) + 1) % 1;
/** A smooth hump from a to b, 0 outside. */
const bump = (a: number, b: number, x: number) => (x <= a || x >= b ? 0 : sin((PI * (x - a)) / (b - a)) ** 2);

type Ease = "io" | "in" | "out" | "lin";
type Key = [number, number, Ease?];
const ease = (e: Ease, x: number) =>
  e === "lin" ? x : e === "in" ? x * x * x : e === "out" ? 1 - (1 - x) ** 3 : x * x * (3 - 2 * x);
/** Piecewise curve through keys [time, value, ease into this key]. */
function curve(keys: Key[]) {
  return (t: number) => {
    if (t <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
      const [t1, v1, e = "io"] = keys[i];
      if (t <= t1) {
        const [t0, v0] = keys[i - 1];
        return v0 + (v1 - v0) * ease(e, (t - t0) / (t1 - t0 || 1));
      }
    }
    return keys[keys.length - 1][1];
  };
}

// ------------------------------------------------------------------ the rig
/** A three-segment limb in the sagittal (z, y) plane. Angles are measured from straight down, positive forward. */
interface Limb {
  rz: number; ry: number;           // root joint
  a: number; b: number; c: number;  // segment lengths
  a0: number; b0: number; c0: number; // rest angles of the segments
  tz: number; ty: number;           // rest contact point (end of the third segment)
}
const angle = (p: V3, q: V3) => atan2(q[2] - p[2], p[1] - q[1]);
const span = (p: V3, q: V3) => hypot(q[2] - p[2], q[1] - p[1]);

/** Two-link solve from a root to a target. bend 1: middle joint forward (knee), -1: back (elbow). */
function twoLink(rz: number, ry: number, tz: number, ty: number, a: number, b: number, bend: 1 | -1): [number, number] {
  const dz = tz - rz, dy = ty - ry;
  const d = clamp(hypot(dz, dy), abs(a - b) + 1e-4, (a + b) * 0.9995);
  const th = atan2(dz, -dy);
  const A = acos(clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1));
  const B = acos(clamp((b * b + d * d - a * a) / (2 * b * d), -1, 1));
  return [th + bend * A, th - bend * B];
}

function limbFrom(j: [V3, V3, V3, V3]): Limb {
  return {
    rz: j[0][2], ry: j[0][1],
    a: span(j[0], j[1]), b: span(j[1], j[2]), c: span(j[2], j[3]),
    a0: angle(j[0], j[1]), b0: angle(j[1], j[2]), c0: angle(j[2], j[3]),
    tz: j[3][2], ty: j[3][1],
  };
}

interface Foot { z: number; y: number; ang: number; toe: number }

/**
 * Offsets (x rotations) of the three segments, plus the fourth (toe) given
 * the toe's world pitch. Root shift and parent pitch let the rook's shoulders
 * ride the spine.
 */
function limbPose(L: Limb, f: Foot, bend: 1 | -1, rootDy = 0, rootDz = 0, parent = 0): [number, number, number, number] {
  const ez = L.tz + f.z - L.c * sin(f.ang), ey = L.ty + f.y + L.c * cos(f.ang);
  const [s1, s2] = twoLink(L.rz + rootDz, L.ry + rootDy, ez, ey, L.a, L.b, bend);
  const t1 = L.a0 - s1 - parent;
  const t2 = L.b0 - s2 - parent - t1;
  const t3 = L.c0 - f.ang - parent - t1 - t2;
  const t4 = f.toe - parent - t1 - t2 - t3;
  return [t1, t2, t3, t4];
}

interface RankTune {
  seg: [number, number, number]; // thigh : shin : metatarsus, when the joints are not given
  meta: number;     // rest metatarsus angle when estimated (toe ahead of the ankle)
  walk: number; run: number; // clip seconds (one gait cycle, two steps)
  stride: number;   // stance foot travel, × hip height
  lift: number;     // swing foot clearance, × hip height
  bob: number;      // hip bob, × hip height
  tail: number;     // lateral tail wave per segment at the base
  arm: number;      // arm sway
  roll: number; yaw: number; // pelvis
  breaths: number;  // per idle loop
  neck: number;     // neck length, × hip height (for head stabilisation)
}
const TUNE: Record<PieceKind, RankTune> = {
  p: { seg: [.32, .40, .28], meta: .26, walk: .66, run: .42, stride: 1, lift: .24, bob: .022, tail: .05, arm: .04, roll: .063, yaw: .072, breaths: 2, neck: .55 },
  n: { seg: [.377, .434, .189], meta: .3, walk: .7, run: .44, stride: 1.5, lift: .22, bob: .02, tail: .05, arm: .035, roll: .056, yaw: .072, breaths: 2, neck: .5 },
  b: { seg: [.36, .40, .24], meta: .28, walk: .74, run: .48, stride: .98, lift: .2, bob: .022, tail: .05, arm: .04, roll: .063, yaw: .078, breaths: 2, neck: .7 },
  r: { seg: [.40, .40, .20], meta: .4, walk: .82, run: .54, stride: 1.1, lift: .15, bob: .016, tail: .03, arm: 0, roll: .035, yaw: .046, breaths: 1, neck: .35 },
  q: { seg: [.37, .39, .24], meta: .28, walk: .8, run: .52, stride: 1.05, lift: .17, bob: .024, tail: .045, arm: .012, roll: .070, yaw: .078, breaths: 1, neck: .4 },
  k: { seg: [.37, .40, .23], meta: .28, walk: .8, run: .52, stride: 1.25, lift: .16, bob: .026, tail: .042, arm: .012, roll: .070, yaw: .078, breaths: 1, neck: .45 },
};

function estimateLeg(body: DinoBody, t: RankTune): Limb {
  const H = body.hip, Lg = max(body.legLength, H * 1.02);
  const [a, b, c] = t.seg.map((s) => s * Lg);
  const tz = .05 * Lg, ty = .04 * H;
  const az = tz - c * sin(t.meta), ay = ty + c * cos(t.meta);
  const [a0, b0] = twoLink(0, H, az, ay, a, b, 1);
  return { rz: 0, ry: H, a, b, c, a0, b0, c0: t.meta, tz, ty };
}

function estimateArm(body: DinoBody, leg: Limb): Limb {
  const La = max(body.armLength, 1e-3);
  const a = .46 * La, b = .38 * La, c = .16 * La;
  const a0 = -.3, b0 = .18, c0 = .7;
  const ty = leg.ty, tz = leg.rz + .9 * body.hip;
  // Stack the rest segments up from the contact to find the shoulder.
  const wz = tz - c * sin(c0), wy = ty + c * cos(c0);
  const ez = wz - b * sin(b0), ey = wy + b * cos(b0);
  const rz = ez - a * sin(a0), ry = ey + a * cos(a0);
  return { rz, ry, a, b, c, a0, b0, c0, tz, ty };
}

/** toePitch: how far the toes tip down as the ball lifts at the end of stance (short toes need less, or the tips dig in). */
interface Gait { duty: number; D: number; lift: number; roll: number; c0: number; fold?: number; toePitch?: number }

/** Contact point, third-segment angle and toe pitch through one cycle (φ = 0 at touchdown). */
function footAt(phase: number, g: Gait, H: number): Foot {
  const φ = wrap(phase);
  const heel = .05 * H; // the ball lifts as the foot rolls onto the toes
  if (φ < g.duty) {
    const r = φ / g.duty;
    return {
      z: g.D / 2 - g.D * r,
      y: heel * ss(.7, 1, r),
      ang: g.c0 + .05 * (1 - r) - g.roll * ss(.45, 1, r) ** 1.2,
      toe: (g.toePitch ?? .3) * ss(.7, 1, r),
    };
  }
  const s = (φ - g.duty) / (1 - g.duty);
  const end = g.c0 - g.roll, fold = end - (g.fold ?? .35), reach = g.c0 + .14, land = g.c0 + .05;
  return {
    z: -g.D / 2 + g.D * (s - sin(TAU * s) / TAU),
    y: g.lift * sin(PI * s ** .75) ** 1.3 + heel * (1 - ss(0, .3, s)),
    ang: end + (fold - end) * ss(0, .32, s) + (reach - fold) * ss(.32, .86, s) + (land - reach) * ss(.86, 1, s),
    toe: (g.toePitch ?? .3) * (1 - ss(0, .2, s)) + .55 * sin(PI * s) ** 1.5 * (1 - ss(.78, 1, s)) - .1 * bump(.8, 1, s),
  };
}

/** Shrinks the stride until both ends of the stance are in reach with the hip at its highest. */
function fitStride(L: Limb, g: Gait, hipHigh: number, H: number, rootDz = 0) {
  for (let i = 0; i < 12; i++) {
    let ok = true;
    for (const φ of [0, g.duty * .999]) {
      const f = footAt(φ, g, H);
      const ez = L.tz + f.z - L.c * sin(f.ang), ey = L.ty + f.y + L.c * cos(f.ang);
      if (hypot(ez - L.rz - rootDz, ey - L.ry - hipHigh) > (L.a + L.b) * .985) ok = false;
    }
    if (ok) return;
    g.D *= .92;
  }
}

// --------------------------------------------------------------- sampling
type Pose = Record<string, number>;
const NECKS = ["Neck1", "Neck2", "Neck3"] as const;
/**
 * The rook's tail tip hangs ROOK_TAIL_DROOP × hip height below its bind
 * height, but never lower than ROOK_TAIL_TIP above the ground: the procedural
 * Protoceratops's low tail hangs to that floor, while the Triceratops model's
 * near-level tail (bind tip 0.238) droops gently to about 0.15 instead of
 * bending down into a spike between the legs.
 */
const ROOK_TAIL_TIP = .055, ROOK_TAIL_DROOP = .4;
/** How far (× the paw segment) the rook's forefoot runs on past its contact point. */
const PAW_TOE = 1;
/** Base pitch (rad) of the pawn's raised tail fan. */
const PAWN_TAIL_LIFT = .6;
/** How far (× hip height × sin roll) a fallen biped's hips slide back toward its square centre. */
const DEATH_CENTRE = 1.1;
const TAILS = ["Tail1", "Tail2", "Tail3", "Tail4", "Tail5", "Tail6", "Tail7"] as const;

/** Adds to a pose channel. Side bones are authored for L; R mirrors y and z. */
function poser(P: Pose) {
  const add = (bone: string, axis: "x" | "y" | "z", v: number) => {
    const k = `${bone}.rotation[${axis}]`;
    P[k] = (P[k] ?? 0) + v;
  };
  const side = (bone: string, axis: "x" | "y" | "z", vL: number, vR = vL) => {
    add(bone + "L", axis, vL);
    add(bone + "R", axis, axis === "x" ? vR : -vR);
  };
  return { add, side };
}

function uniform(n: number, extra: number[] = []) {
  const u = new Set<number>();
  for (let i = 0; i <= n; i++) u.add(i / n);
  for (const e of extra) if (e > 0 && e < 1) u.add(Math.round(e * 1e5) / 1e5);
  return [...u].sort((a, b) => a - b);
}

function build(name: string, seconds: number, us: number[], pose: (u: number) => Pose, loop: boolean, impact = .55) {
  const frames = us.map(pose);
  if (loop) frames[frames.length - 1] = frames[0];
  const names = new Set<string>();
  for (const f of frames) for (const k of Object.keys(f)) names.add(k);
  const times = us.map((u) => u * seconds);
  const tracks: T.KeyframeTrack[] = [];
  for (const k of names) {
    const rest = k.includes(".scale") ? 1 : 0;
    const v = frames.map((f) => f[k] ?? rest);
    if (v.every((x) => abs(x - rest) < 1e-5)) continue;
    tracks.push(new T.NumberKeyframeTrack(k, times, v, loop ? T.InterpolateSmooth : T.InterpolateLinear));
  }
  const clip = new T.AnimationClip(name, seconds, tracks);
  clip.userData = { seconds, impact };
  return clip;
}

// ------------------------------------------------------------------ clips
export function dinoClips(body: DinoBody): Record<string, T.AnimationClip> {
  const { rank } = body;
  const tune = TUNE[rank];
  const H = body.hip;
  const quad = body.quadruped;
  const leg0 = body.legJoints ? limbFrom(body.legJoints) : estimateLeg(body, tune);
  // Rook: a heavy, slightly sprawling hind gait: the knees bow out a little
  // and the shins angle back in (same projected-IK trick as the elbow splay).
  const sprawlU = body.quadruped ? .12 : 0;
  const sprawlF = body.quadruped ? Math.asin(Math.min(.9, (leg0.a * sin(sprawlU)) / leg0.b)) : 0;
  const leg: Limb = body.quadruped ? { ...leg0, a: leg0.a * cos(sprawlU), b: leg0.b * cos(sprawlF) } : leg0;
  const arm0 = body.armJoints ? limbFrom(body.armJoints) : estimateArm(body, leg);
  // Rook: the elbows bow out (protoceratops front legs are splayed) and the
  // forearms angle back in, so the forefeet still land under the shoulders.
  // The splay is a constant z on the upper arm, forearm and hand in every
  // clip; the sagittal IK then works on the shortened projections of the
  // splayed segments, so the feet stay on the ground.
  //
  // The side-view solve works on those projected lengths, but the bind already
  // carries the elbow out, so with the splay on top the paw missed the ground by
  // up to 14 mm. plantArm runs the real chain (the bind segments, each joint's
  // Rx·Rz as three.js applies an XYZ Euler, under the parent pitch and an
  // optional body roll) and moves the side-view target by the miss until the
  // paw lands where it was asked to. An arm whose bind is nearly straight cannot
  // reach the ground splayed that far, so the splay eases off (in 0.02 steps)
  // until the standing paw plants.
  const splayFor = (u: number) => {
    const f = Math.asin(Math.min(.9, (arm0.a * sin(u)) / arm0.b));
    return { u, f, limb: { ...arm0, a: arm0.a * cos(u), b: arm0.b * cos(f) } as Limb };
  };
  const armSegs = quad && body.armJoints ? [1, 2, 3].map((i) => {
    const [p, q] = [body.armJoints![i - 1], body.armJoints![i]];
    return new T.Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
  }) : null;
  const armReach = (t: number[], zs: number[], dy: number, dz: number, parent: number, roll: number): [number, number] => {
    const v = new T.Vector3(), e = new T.Euler();
    for (let i = 2; i >= 0; i--) v.add(armSegs![i]).applyEuler(e.set(t[i], 0, zs[i]));
    v.applyEuler(e.set(parent, 0, 0)).applyEuler(e.set(0, 0, roll));
    return [arm0.ry + dy + v.y, arm0.rz + dz + v.z];
  };
  /** `roll`: the body's roll as this side sees it (z; mirrored for R); `extraZ`: splay a clip adds. */
  const plantArm = (sp: ReturnType<typeof splayFor>, f: Foot, dy: number, dz: number, parent: number, roll = 0, extraZ = [0, 0, 0]) => {
    let r = limbPose(sp.limb, f, -1, dy, dz, parent), miss = 0;
    if (!armSegs) return { r, miss };
    const zs = [sp.u + extraZ[0], -(sp.u + sp.f) + extraZ[1], sp.f + extraZ[2]];
    const wy = arm0.ty + f.y, wz = arm0.tz + f.z;
    let g = f;
    for (let k = 0; k < 5; k++) {
      const [y, z] = armReach(r, zs, dy, dz, parent, roll);
      miss = hypot(wy - y, wz - z);
      if (k === 4) break;
      g = { ...g, y: g.y + wy - y, z: g.z + wz - z };
      r = limbPose(sp.limb, g, -1, dy, dz, parent);
    }
    return { r, miss };
  };
  let splayed = splayFor(0);
  if (quad) for (let u = .24; u > 0; u -= .02) {
    splayed = splayFor(u);
    if (!armSegs || plantArm(splayed, { z: 0, y: 0, ang: arm0.c0, toe: 0 }, 0, 0, 0).miss < 5e-4) break;
  }
  const splayU = quad ? splayed.u : 0, splayF = quad ? splayed.f : 0;
  const arm: Limb = quad ? splayed.limb : arm0;
  const armPose = (f: Foot, dy: number, dz: number, parent: number, roll = 0, extraZ = [0, 0, 0]) =>
    quad ? plantArm(splayed, f, dy, dz, parent, roll, extraZ).r : limbPose(arm, f, -1, dy, dz, parent);
  // Tail carriage, from the bind: per-bone pitch offsets (rad, + lifts) that
  // turn the bind's segment pitches into the wanted profile.
  const carriageX = new Array<number>(7).fill(0);
  let tailLen = 0;
  if (body.tailJoints && body.tailJoints.length >= 8) {
    const J = body.tailJoints;
    const bind = J.slice(0, 7).map((a, j) => { const c = J[j + 1]; return Math.atan2(c[1] - a[1], Math.hypot(c[0] - a[0], c[2] - a[2])); });
    const want = bind.slice();
    if (quad) {
      // The rook's tail angles down from the hip line (about 15°) and runs on
      // in an even downward arc to the tip height (ROOK_TAIL_TIP, ROOK_TAIL_DROOP):
      // the arc rate is solved from the bind lengths.
      const len = J.slice(0, 7).map((a, j) => Math.hypot(J[j + 1][0] - a[0], J[j + 1][1] - a[1], J[j + 1][2] - a[2]));
      tailLen = len.reduce((a, b) => a + b, 0);
      const pitchAt = (k: number, j: number) => -min(1, .26 + k * j);
      const tip = (k: number) => len.reduce((y, l, j) => y + l * sin(pitchAt(k, j)), J[0][1]);
      let lo = 0, hi = .3;
      const tipWant = max(ROOK_TAIL_TIP, J[7][1] - ROOK_TAIL_DROOP * H);
      for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (tip(m) > tipWant) lo = m; else hi = m; }
      for (let j = 0; j < 7; j++) want[j] = pitchAt(lo, j);
    } else {
      // Never rise above the segment before once the tail droops.
      for (let j = 1; j < 7; j++) want[j] = Math.min(bind[j], Math.max(want[j - 1], 0));
    }
    // The pawn (an oviraptorid) carries its feathered fan raised, as in display:
    // it reads as a fan and keeps the long tail's reach near its own square.
    if (rank === "p") for (let j = 0; j < 7; j++) want[j] = Math.max(want[j], PAWN_TAIL_LIFT * (1 - j / 9));
    let prev = 0;
    for (let j = 0; j < 7; j++) { const c = want[j] - bind[j]; carriageX[j] = c - prev; prev = c; }
  }
  const carriage = carriageX.some((v) => Math.abs(v) > 1e-3);
  // Resting curl: the tail lies curled to one side beside the body (yaw that
  // grows toward the tip, with a little droop), so the long royal, rook and
  // knight tails stay on the board at the 1.3 × 1.5 board size. Every clip
  // carries it, so crossfades never pop; the attack opens it partway.
  // A partial curl for the theropods (k, q, n): enough to pull the tail in off
  // the board edge, small enough that the tip stays within ±0.4 of a square
  // sideways. The 1.7× pawn and the Protoceratops (its tail hangs and tapers
  // toward the ground, per the reference) rest straight back; the bishop curls.
  const CURL: Record<PieceKind, number> = { k: 55, q: 55, r: 0, n: 40, b: 40, p: 0 };
  // And the theropod tail dips from the base then rises toward the tip, a
  // natural carriage that also shortens its reach over the ground.
  const CURL_PITCH = rank === "k" || rank === "q" || rank === "n" ? [-.22, -.1, .05, .18, .22, .2, .12] : null;
  // Sideways tail sway: the pawn's fan would sweep over the neighbouring squares.
  // The curled theropod tails sway less at rest, so the curl can stay within the square.
  const SWAY = rank === "p" ? .35 : 1, IDLE_SWAY = rank === "k" || rank === "q" || rank === "n" ? .55 : 1;
  const CURL_W = [0, 1, 1.4, 1.8, 2.2, 2.6, 3];
  const curlSum = CURL_W.reduce((a, b) => a + b, 0);
  const curlY = CURL_W.map((w) => ((CURL[rank] * Math.PI) / 180) * (w / curlSum));
  const splay = (pose: (u: number) => Pose, open: (u: number) => number = () => 0, steady = false) => (u: number) => {
    const P = pose(u);
    const { add, side } = poser(P);
    if (steady && quad) {
      // The rook carries its head steadier (the frill holds near 72-78°).
      for (const n of ["Neck1", "Neck2", "Neck3", "Head"]) {
        const k = n + ".rotation[x]";
        if (P[k] !== undefined) P[k] *= .6;
      }
    }
    if (carriage) TAILS.forEach((n, i) => add(n, "x", carriageX[i]));
    const curl = 1 - open(u);
    TAILS.forEach((n, i) => {
      add(n, "y", curlY[i] * curl);
      add(n, "x", (CURL_PITCH ? CURL_PITCH[i] : -.02 * (i / 6)) * curl);
    });
    if (!quad) return P;
    side("Thigh", "z", sprawlU);
    side("Shin", "z", -(sprawlU + sprawlF));
    side("Meta", "z", sprawlF);
    side("UpperArm", "z", splayU);
    side("Forearm", "z", -(splayU + splayF));
    side("Hand", "z", splayF);
    return P;
  };
  // Spine pivots at the hip joint: the rook's shoulders ride on it.
  const pivotZ = leg.rz, pivotY = leg.ry;
  const shoulderShift = (pitch: number, dy: number): [number, number] => {
    const z = arm.rz - pivotZ, y = arm.ry - pivotY;
    return [y * cos(pitch) - z * sin(pitch) - y + dy, y * sin(pitch) + z * cos(pitch) - z];
  };
  const stub = rank === "k" || rank === "q";
  const birdy = rank === "p" || rank === "n" || rank === "b";
  const neckLen = tune.neck * H;
  /** Tail gain per segment: Tail7 swings about 3.6× Tail1, so the tip whips. */
  const tailGain = (i: number) => (1 + (2.6 * i) / 6) * tailFlex(i);
  /** The Velociraptor's rod-braced tail bends little past the third caudal; its base still sways. */
  const tailFlex = (i: number) => (rank === "n" && i >= 3 ? .35 : 1);
  /** Phase lag down the chain (rad per segment); the braced part moves more as one piece. */
  const tailLag = (i: number) => (rank === "n" ? .75 * min(i, 3) + .3 * max(0, i - 3) : .75 * i);
  /**
   * The wing-arms (p, n, b) fold in a Z along the flank: x folds them at the
   * shoulder, elbow and wrist, y swings them out. z runs along the forearm and
   * would twist it, so spreading uses y only (upper arm out, forearm and hand
   * back out from the fold).
   */
  type Add = (b: string, a: "x" | "y" | "z", v: number) => void;
  type Side = (b: string, a: "x" | "y" | "z", vL: number, vR?: number) => void;
  /** Only the Microraptor and Oviraptor carry wings; the Velociraptor is scaly. */
  const winged = rank === "p" || rank === "b";
  /**
   * The Velociraptor's carried arms: folding rotations (x), the shoulder tuck
   * and hand counter-roll (z) and a palm-in turn of the hand (y). `tuck` scales
   * the tuck on its own, so a clip can unfold the arms and keep them in.
   */
  const raptorHold = (side: Side, k: number, flex = 0, tuck = k) => {
    if (rank !== "n" || (k === 0 && tuck === 0)) return;
    // Carried the dromaeosaur way (measured on the knight model): the upper arm
    // about 25° back from vertical, the elbow near 90° so the forearm runs
    // forward about 22° below level, and the wrist extended a little (negative
    // x: the bind hand hangs straight down) so the fingers point forward, about
    // 43° below level, ~20° below the forearm's line.
    side("UpperArm", "x", .08 * k);
    side("Forearm", "x", -.55 * k);
    side("Hand", "x", (-.15 + flex) * k, (-.15 + flex * .8) * k);
    // The model binds in an A-pose, its hands twice the hip width apart: the
    // shoulder rolls the arm in (z, adduction about the forward axis) so the
    // elbows lie against the ribs and the wrists come inside the shoulder line,
    // the hand rolls back out (z) so the fingers still point forward, and turns
    // palm-in (y) so the claws curve toward the midline.
    side("UpperArm", "z", -.68 * tuck);
    side("Hand", "z", .4 * tuck);
    side("Hand", "y", -.45 * tuck);
  };
  /** The pawn stands 1.7× larger on the board, so its wings open less to stay off the next squares. */
  const wingOpen = rank === "p" ? .4 : 1;
  const spreadWings = (side: Side, s0: number) => {
    const s = s0 * wingOpen;
    side("UpperArm", "y", -.6 * s);
    side("Forearm", "y", 1 * s);
    side("Hand", "y", -.5 * s);
  };

  /** Jaw drop-and-slide with the opening o (0 shut, 1 full gape); absolute positions, so every frame sets them. */
  const jawSlide = (P: Pose, o: number) => {
    if (!body.jaw || !stub) return;
    const k = clamp(o, 0, 1.1), [, y, z] = body.jaw.rest, d = body.jaw.depth;
    P["Jaw.position[y]"] = y - .2 * d * k;
    P["Jaw.position[z]"] = z - .08 * d * k;
  };

  // ---------------------------------------------------------------- stride
  function stride(run: boolean) {
    // The velociraptor stalks: a crouched, deliberate walk with long stance, a high careful step and little bob.
    const stalk = rank === "n" && !run;
    const duty = quad ? (run ? .45 : .72) : run ? .36 : stalk ? .68 : .62;
    const g: Gait = {
      duty, D: tune.stride * (run ? 1.2 : stalk ? .92 : 1) * H, lift: tune.lift * (run ? 1.35 : stalk ? 1.12 : 1) * H,
      // The rook's hind feet roll less at push-off, so its ankles never straighten past the line.
      // The royals' heavy feet roll less at toe-off, so the toe tips do not dig in.
      roll: run ? (quad ? .6 : stub ? .72 : .9) : quad ? .4 : stub ? .6 : .75, c0: leg.c0, toePitch: rank === "n" ? .3 : .12,
    };
    const bobA = tune.bob * H * (run ? 2.4 : stalk ? .55 : 1);
    // The rook's short, near-straight legs need lower hips to reach a real stride.
    const crouch = quad ? (run ? .12 : .1) * H : run ? .035 * H : stalk ? .1 * H : stub ? .06 * H : .015 * H;
    fitStride(leg, g, bobA - crouch, H);
    // The forefeet roll and fold less than the digitigrade hind feet.
    const front: Gait = { ...g, c0: arm.c0, roll: run ? .5 : .35, fold: .12, lift: g.lift * .8 };
    // Theropods pitch forward at speed; the tail counterbalances and the neck keeps the head steady.
    const lean = quad ? (run ? .05 : .01) : run ? .17 : stalk ? .08 : .03;
    if (quad) {
      // The shoulders drop with the crouched hips too.
      const [dy, dz] = shoulderShift(lean, bobA - crouch);
      fitStride(arm, front, dy, H, dz);
      g.D = front.D = min(g.D, front.D);
    }
    const mid = duty / 2, swingC = (1 + duty) / 2;
    // Hind L touches down at 0, hind R at .5. The rook walks in diagonal
    // couplets (each forefoot lands just after the opposite hind foot) and
    // trots when it runs.
    const frontL = run ? .5 : .58, frontR = run ? 0 : .08;
    const frontMidL = frontL + front.duty / 2;
    const pose = (u: number): Pose => {
      const P: Pose = {};
      const { add, side } = poser(P);
      const w2 = 2 * TAU * (u - mid);
      const bob = (run ? -bobA : bobA) * cos(w2) - crouch;
      P["Hips.position[y]"] = bob;
      // The hanging rook tail lifts at the root as the hips dip, so its tip keeps its height over the ground.
      if (quad && tailLen) add("Tail1", "x", -bob / tailLen);
      const yaw = -tune.yaw * (run ? .8 : 1) * cos(TAU * (u - swingC));
      const roll = -tune.roll * (run ? .7 : 1) * cos(TAU * (u - mid));
      add("Hips", "y", yaw);
      add("Hips", "z", roll);
      // The legs keep their tracks under the pelvis yaw.
      add("ThighL", "y", -yaw);
      add("ThighR", "y", -yaw);
      // The trunk is not a plank: a vertical S (the chest lags the loins on
      // the bounce) and a lateral S-wave travelling from the shoulders back
      // into the tail, on top of a chest that counter-rotates against the
      // pelvis yaw.
      const osc = (quad ? .014 : .03) * sin(w2 - .6) * (run ? 1.5 : 1);
      const oscChest = (quad ? .012 : .022) * sin(w2 - 1.5) * (run ? 1.5 : 1);
      const pitch = lean + osc;
      add("Spine", "x", pitch * .7);
      add("Torso", "x", pitch * .3 + oscChest);
      const sw = (quad ? .04 : .032) * (run ? .8 : 1), sφ = TAU * (u - swingC);
      const shoulderYaw = quad ? .025 * sin(TAU * (u - frontMidL)) : 0;
      const spineY = -.8 * yaw + sw * sin(sφ + .9), torsoY = -.6 * yaw + sw * sin(sφ + 1.6) + shoulderYaw;
      add("Spine", "y", spineY);
      add("Torso", "y", torsoY);
      // Shoulders: on the rook they drop and swing back over the planted
      // forefoot (the shoulder-blade roll); on bipeds the chest rolls a little
      // against the pelvis.
      const torsoZ = quad ? -.03 * cos(TAU * (u - frontMidL)) : .3 * roll;
      add("Spine", "z", -.5 * roll);
      add("Torso", "z", torsoZ);
      // Head stabilised like a bird's: the neck takes up the chest's pitch,
      // yaw and roll so the head barely moves in world space.
      const neck = quad ? -pitch * .5 - oscChest + .02 * sin(w2 - 1) : -(osc + oscChest) * .85 + (bob / neckLen) * .6 - lean * .5;
      NECKS.forEach((n, i) => add(n, "x", neck * [.45, .35, .2][i]));
      const chestYaw = yaw + spineY + torsoY;
      const chestRoll = .5 * roll + torsoZ;
      [.35, .3, .15].forEach((k, i) => add(NECKS[i], "y", -.9 * chestYaw * k));
      [.35, .25, .15].forEach((k, i) => add(NECKS[i], "z", -.85 * chestRoll * k));
      add("Head", "x", -(pitch + oscChest + neck) + lean * .3);
      if (quad) {
        // The heavy head nods on each forefoot strike and sways with the shoulders.
        add("Neck1", "x", .025 * sin(w2 - .1));
        add("Head", "x", .05 * sin(w2 - .5));
        add("Head", "y", .045 * sin(TAU * (u - frontMidL) - .6));
        add("Head", "z", .025 * sin(TAU * (u - frontMidL)));
      }
      if (winged) {
        // Microraptor and oviraptor carry the neck raised in an S, head level.
        [-.26, .05, .12, .09].forEach((v, i) => add(i < 3 ? NECKS[i] : "Head", "x", v * (run ? .8 : 1)));
      }
      add("Head", "y", -.9 * chestYaw * .2);
      add("Head", "z", -.85 * chestRoll * .25);
      add("Jaw", "x", quad ? 0 : .012 + .008 * sin(w2 - 1.4));
      // Tail: counter-swings against the pelvis yaw at the base, and the wave
      // travels to a lagging, whipping tip; a smaller pitch wave rides the bob.
      TAILS.forEach((n, i) => {
        const A = tune.tail * .9 * (run ? .75 : 1) * tailGain(i) * SWAY;
        add(n, "y", A * cos(TAU * (u - swingC) - tailLag(i)));
        // Vertical: rises and falls with the hips, the tip lagging behind.
        // Tapered toward the tip so the travelling pitch wave never curls it up into a hook.
        const B = (run ? .036 : .028) * tailGain(i) * (1 - .55 * i / 6);
        add(n, "x", B * (run ? -1 : 1) * cos(w2 - .35 - tailLag(i) * .9) + (i === 0 ? lean * .35 : 0));
        // The spine's lateral wave carries on down the tail.
        add(n, "y", .2 * sw * tailGain(i) * sin(sφ + .2 - tailLag(i)));
      });
      // Hind legs.
      // The pelvis roll pivots at the ground under the hips, lifting one hip
      // joint and dropping the other: the side-view IK takes that into its root
      // height, so the planted foot stays on the ground (bipeds; the rook's roll is tiny).
      const hx = quad ? 0 : body.legJoints ? abs(body.legJoints[0][0]) : .12 * H;
      for (const [s, off] of [["L", 0], ["R", .5]] as const) {
        const rollDy = (s === "L" ? 1 : -1) * hx * sin(roll);
        const [t1, t2, t3, t4] = limbPose(leg, footAt(u - off, g, H), 1, bob + rollDy);
        add("Thigh" + s, "x", t1);
        add("Shin" + s, "x", t2);
        add("Meta" + s, "x", t3);
        add("Toe" + s, "x", t4);
      }
      if (quad) {
        const [dy, dz] = shoulderShift(pitch, bob);
        for (const [s, off] of [["L", frontL], ["R", frontR]] as const) {
          // The paw rolls onto its toes about its contact point, but its front
          // runs on past that point: lift it by the roll so the toes do not dig in.
          const ff = footAt(u - off, front, H);
          ff.y += PAW_TOE * arm.c * sin(max(0, front.c0 - ff.ang));
          const [t1, t2, t3] = armPose(ff, dy, dz, pitch);
          add("UpperArm" + s, "x", t1);
          add("Forearm" + s, "x", t2);
          add("Hand" + s, "x", t3);
        }
      } else {
        // The arms barely swing: a small lag on the bob, and a lagged sway.
        const A = tune.arm * (run ? 1.4 : 1);
        side("UpperArm", "x", A * sin(w2 - 1.3) + .5 * A * sin(TAU * u - .9), A * sin(w2 - 1.3) - .5 * A * sin(TAU * u - .9));
        side("Forearm", "x", .7 * A * sin(w2 - 2));
        if (!stub) side("Hand", "x", .5 * A * sin(w2 - 2.6) + (winged ? .02 * sin(4 * TAU * u + 1) : 0));
        // The short arms flex a little on each footfall.
        if (stub) side("Forearm", "x", -.03 * max(0, sin(w2 - .4)) ** 2, -.03 * max(0, sin(w2 + .9)) ** 2);
        raptorHold(side, 1, .03 * sin(w2 - 2.2));
        // Wings half open for balance at a run, the feathers showing.
        if (run && winged) spreadWings(side, .42 + .06 * sin(w2 - 1));
        else if (run && !stub) side("UpperArm", "x", -.06);
      }
      return P;
    };
    const clip = build(run ? "run" : "walk", run ? tune.run : tune.walk, uniform(24), splay(pose, undefined, true), true);
    // The rook's short column legs cannot reach the board's default step, so its
    // walk declares its own (one cycle = two steps; units of the Hips' parent):
    // the board march takes more, shorter steps instead of sliding the feet.
    if (quad && !run) clip.userData.stepLength = g.D / duty / 2;
    return clip;
  }

  // ------------------------------------------------------------------ idle
  function idle() {
    // The king and queen breathe slower, so their loop is longer. (The game
    // plays royal idles at about .55×, so this one lasts about 8 s on the board.)
    // Their roar is its own clip (roar()), fired by the piece at random times.
    const seconds = stub ? 4.4 : 3.6;
    const quick = birdy;
    const width = quick ? .035 : .05;
    // Head looks: hold, snap quickly, hold. Each list returns to its start.
    const looks: [number, number, number, number][] = quick
      ? [[.1, .22, -.04, .12], [.3, .06, .03, -.04], [.5, -.2, -.02, -.1], [.66, -.07, .04, .05], [.85, 0, 0, 0]]
        : [[.15, .16, -.03, .03], [.45, -.12, .02, -.02], [.8, 0, 0, 0]];
    const hold = (u: number, axis: 1 | 2 | 3) => {
      let v = 0, prev = 0;
      for (const l of looks) {
        v += (l[axis] - prev) * ss(l[0], l[0] + width, u);
        prev = l[axis];
      }
      return v;
    };
    const hissEnv = curve([[.2, 0], [.225, 1, "out"], [.29, .85], [.31, 0, "in"]]);
    const hisses = rank === "n" || rank === "p";
    const ruffleAt = .6, ruffleLen = .1;
    const extra: number[] = [];
    for (const l of looks) for (let k = 0; k <= 4; k++) extra.push(l[0] + (k * width) / 4);
    if (winged) for (let k = 0; k <= 20; k++) extra.push(ruffleAt + (k * ruffleLen) / 20);
    if (hisses) for (let x = .2; x <= .315; x += .005) extra.push(x);
    for (let k = 0; k <= 6; k++) extra.push(.36 + k * .01);
    for (const [a, b] of [[.15, .26], [.4, .51]]) for (let x = a; x <= b; x += .006) extra.push(x);
    const cyc = birdy ? 2 : 1; // tail sways per loop
    const pose = (u: number): Pose => {
      const P: Pose = {};
      const { add, side } = poser(P);
      const w = TAU * tune.breaths * u;
      // One breath with a longer exhale than inhale; the roar's big inhale on top.
      const B = sin(w - .45 * sin(w)) + .12 * sin(2 * w);
      const sx = 1 + .016 * B, sy = 1 + .012 * B;
      P["Torso.scale[x]"] = sx;
      P["Torso.scale[y]"] = sy;
      // Children keep their size while the chest swells.
      for (const n of ["Neck1", "UpperArmL", "UpperArmR"]) {
        P[n + ".scale[x]"] = 1 / sx;
        P[n + ".scale[y]"] = 1 / sy;
      }
      add("Torso", "x", -.014 * B);
      add("Spine", "x", -.006 * B);
      // The neck lifts a little on each inhale.
      add("Neck1", "x", -.012 * B + .015 * sin(TAU * u + 1));
      add("Neck3", "x", .006 * B);
      add("Neck2", "x", .012 * sin(2 * TAU * u + 1));
      // A slow weight shift; the hips pivot on the ground so the feet stay put.
      add("Hips", "z", .012 * sin(TAU * u + .4));
      add("Spine", "z", -.008 * sin(TAU * u + .4));
      // The rook's sprawl and elbow splay lift its feet unless the legs are solved for them.
      if (quad) { legs(add, 0); frontLegs(add, 0, 0); }
      const yaw = hold(u, 1), pitch = hold(u, 2), cock = birdy ? hold(u, 3) : hold(u, 3) * .4;
      add("Neck1", "y", .03 * sin(TAU * u + .5));
      add("Neck3", "y", .3 * yaw);
      add("Head", "y", .7 * yaw);
      add("Neck3", "x", .3 * pitch);
      add("Head", "x", .7 * pitch - .3 * .01 * B);
      add("Head", "z", cock);
      // A slow pant (k, q); the others keep the jaws nearly shut.
      add("Jaw", "x", rank === "k" ? .015 + .035 * max(0, sin(3 * TAU * u + .3)) ** 3
        : rank === "q" ? .01 + .022 * max(0, sin(3 * TAU * u + 2.2)) ** 3
          : .004 + .004 * max(0, sin(TAU * u)) ** 2);
      if (hisses) {
        // A brief hiss: jaws part, the head dips forward, a quick buzz.
        const e = hissEnv(u);
        add("Jaw", "x", .26 * e + .02 * e * sin(TAU * 14 * seconds * u));
        add("Neck1", "x", .05 * e);
        add("Head", "x", .06 * e);
        add("Spine", "x", .02 * e);
      }
      // Tail: a lazy S-curve sway with a little lift and drop, never still.
      TAILS.forEach((n, i) => {
        add(n, "y", (quad ? .016 : .028) * SWAY * IDLE_SWAY * tailGain(i) * sin(TAU * cyc * u - tailLag(i) * .9));
        add(n, "x", .007 * tailGain(i) * sin(TAU * u + 1.1 - .6 * i) + .006 * sin(w - .4 * i - .8));
      });
      // A tail-tip twitch, out of phase with everything else.
      if (rank !== "n") add("Tail7", "y", (.06 * bump(.36, .42, u) - .02 * bump(.4, .46, u)) * SWAY);
      if (!quad) {
        side("UpperArm", "x", .012 * sin(w - 1.1));
        side("Forearm", "x", -.01 * sin(w - 1.6));
        if (stub) {
          // The little arms twitch now and then, each in its own time.
          side("UpperArm", "x", -.1 * bump(.16, .2, u) + .04 * bump(.2, .25, u), -.08 * bump(.41, .45, u));
          side("Forearm", "x", -.14 * bump(.165, .21, u), -.12 * bump(.415, .46, u) + .05 * bump(.46, .5, u));
        } else if (winged) {
          // Folded wings settle with a small flutter.
          const fl = bump(.42, .5, u) * sin((TAU * 5 * (u - .42)) / .08);
          side("Hand", "x", .05 * fl, .045 * fl);
          side("Forearm", "x", -.025 * fl);
        }
        // The raptor's fingers flex in the hold, a little out of step.
        raptorHold(side, 1, .05 * bump(.15, .26, u) + .03 * sin(TAU * 2 * u));
      }
      if (winged) {
        // One quick ruffle per loop: a shake down the body and a wing flick.
        const x = (u - ruffleAt) / ruffleLen;
        const env = bump(0, 1, x);
        const shake = env * sin(TAU * 3 * x);
        add("Torso", "z", .045 * shake);
        add("Spine", "z", -.02 * shake);
        add("Neck2", "z", -.05 * shake);
        add("Head", "z", .06 * shake);
        add("Tail2", "y", .03 * shake);
        spreadWings(side, .12 * env);
      }
      return P;
    };
    return build("idle", seconds, uniform(32, extra), splay(pose, undefined, true), true);
  }

  // ------------------------------------------------------------------ roar
  /**
   * The king and queen roar (one-shot, played by the piece at random times
   * over its idle, at rate 1): a slow rear-up and inhale, a thrust forward
   * with the jaws wide, a long held gape that trembles and shakes the head,
   * a slower close, then a settle with a tail whip. It starts and ends in a
   * quiet stance, so the .3 s crossfades with the idle never pop.
   */
  function roar() {
    const S = 5.2;
    const J = .69;
    // One 2-second roar, in seconds: a wind-up (head drops and draws back,
    // chest fills), the jaw thrown wide at about 1 s with the head up about 30°,
    // held wide with a tremble and shake for 2 s, then the jaw closes over
    // .3 s and stays shut while the head settles and the tail whips.
    const W0 = .25, W1 = .85, UP = 1.05, H1 = 3.0, SHUT = 3.3;
    type K = [number, number, ("io" | "in" | "out" | "lin")?];
    const c = (keys: K[]) => curve(keys.map(([t, v, e]) => (e ? [t / S, v, e] : [t / S, v]) as [number, number]));
    const rSpine = c([[W0, 0], [W1, .04], [UP, -.08, "out"], [H1, -.06], [SHUT + .5, 0]]);
    const rNeck1 = c([[W0, 0], [W1, .1], [UP, -.18, "out"], [H1, -.14], [SHUT + .5, 0]]);
    const rNeck2 = c([[W0, 0], [W1, .04], [UP, -.1, "out"], [H1, -.08], [SHUT + .5, 0]]);
    const rNeck3 = c([[W0, 0], [W1, .02], [UP, -.07, "out"], [H1, -.06], [SHUT + .5, 0]]);
    const rHead = c([[W0, 0], [W1, .1], [UP, -.09, "out"], [H1, -.07], [SHUT, .02], [SHUT + .5, 0]]);
    const rJaw = c([[W0, 0], [W1, .06], [UP, J, "out"], [H1, J * .96], [SHUT, 0, "in"], [S, 0]]);
    const rChest = c([[W0, 0], [W1, 1], [UP, .85], [H1, -.35], [SHUT + .8, 0]]);
    const rTail = c([[W0, 0], [W1, .06], [UP + .2, .16], [H1, .12], [SHUT + 1, 0]]);
    const h0 = UP / S, h1 = H1 / S, shut = SHUT;
    const pant = rank === "k" ? .015 : .01;
    const extra: number[] = [];
    for (let x = W1 / S; x <= 1; x += .004) extra.push(x);
    const pose = (u: number): Pose => {
      const P: Pose = {};
      const { add, side } = poser(P);
      const t = u * S;
      const chest = rChest(u);
      const sx = 1 + .035 * chest, sy = 1 + .025 * chest;
      P["Torso.scale[x]"] = sx;
      P["Torso.scale[y]"] = sy;
      for (const n of ["Neck1", "UpperArmL", "UpperArmR"]) {
        P[n + ".scale[x]"] = 1 / sx;
        P[n + ".scale[y]"] = 1 / sy;
      }
      const held = bump(h0, h1, u);
      const trem = held * sin(TAU * 5 * t);
      add("Spine", "x", rSpine(u) * .7);
      add("Torso", "x", rSpine(u) * .3);
      add("Neck1", "x", rNeck1(u));
      add("Neck2", "x", rNeck2(u));
      add("Neck3", "x", rNeck3(u));
      add("Head", "x", rHead(u) + .012 * trem);
      add("Head", "y", .05 * held * sin(TAU * 2.5 * t));
      add("Head", "z", .03 * held * sin(TAU * 1.6 * t + 1));
      add("Jaw", "x", pant + rJaw(u) + .035 * trem);
      jawSlide(P, rJaw(u) / J);
      side("UpperArm", "x", -.12 * held);
      side("Forearm", "x", -.1 * held);
      add("Hips", "z", .01 * held * sin(TAU * 1.3 * t));
      // The tail rises with the rear-up, lags through the hold and whips after the snap.
      TAILS.forEach((n, i) => {
        const d = t - shut - .1 * i;
        const whip = d > 0 ? Math.exp(-d * 2.2) * sin((TAU * d) / .5) * (1 - ss(4.85, 5.15, t)) : 0;
        add(n, "x", rTail(u - (.08 * i) / S) * (.5 + .1 * i));
        add(n, "y", .05 * tailGain(i) * whip);
      });
      return P;
    };
    return build("roar", S, uniform(48, extra), splay(pose), false, .5);
  }

  // ---------------------------------------------------------------- attack
  const restFoot: Foot = { z: 0, y: 0, ang: leg.c0, toe: 0 };
  const restHand: Foot = { z: 0, y: 0, ang: arm.c0, toe: 0 };
  function legs(add: (b: string, a: "x" | "y" | "z", v: number) => void, dy: number, fl: Foot = restFoot, fr: Foot = restFoot) {
    for (const [s, f] of [["L", fl], ["R", fr]] as const) {
      const [t1, t2, t3, t4] = limbPose(leg, f, 1, dy);
      add("Thigh" + s, "x", t1);
      add("Shin" + s, "x", t2);
      add("Meta" + s, "x", t3);
      add("Toe" + s, "x", t4);
    }
  }
  function frontLegs(add: (b: string, a: "x" | "y" | "z", v: number) => void, dy: number, pitch: number, fl = restHand, fr = restHand) {
    const [sy, sz] = shoulderShift(pitch, dy);
    for (const [s, f] of [["L", fl], ["R", fr]] as const) {
      const [t1, t2, t3] = armPose(f, sy, sz, pitch);
      add("UpperArm" + s, "x", t1);
      add("Forearm" + s, "x", t2);
      add("Hand" + s, "x", t3);
    }
  }
  /**
   * The tail as a counterweight: one curve per axis, lagged and growing down
   * the chain, then a whip that overshoots and settles after the blow.
   */
  function tailFollow(add: Add, t: number, fx: (t: number) => number, fy: (t: number) => number, lag = .045, whipAt = .56) {
    TAILS.forEach((n, i) => {
      // The lag closes up over the last fifth, so every segment is home at the end (no pop into the idle).
      const k = .5 * tailGain(i), d = (rank === "n" ? min(i, 3) + .3 * max(0, i - 3) : i) * lag * (1 - ss(.8, 1, t));
      add(n, "x", fx(t - d) * k);
      add(n, "y", fy(t - d) * k);
      const w = t - whipAt - d;
      if (w > 0) add(n, "y", .045 * tailGain(i) * Math.exp(-w * 9) * sin((TAU * w) / .16) * (1 - ss(.86, 1, t)));
    });
  }

  function attack() {
    const seconds = rank === "r" ? .94 : .86;
    const I = .55;
    let pose: (t: number) => Pose;
    if (rank === "k" || rank === "q") {
      // Coil back with the jaws opening, lunge, slam shut on the impact,
      // then a head-shake. One foot steps into the lunge.
      const J = rank === "k" ? .7 : .45;
      const hipY = curve([[0, 0], [.34, -.06 * H], [.5, .02 * H, "in"], [.6, -.015 * H, "out"], [1, 0]]);
      const spine = curve([[0, 0], [.34, -.15], [.5, .16, "in"], [.6, .2, "out"], [.78, .08], [1, 0]]);
      const n1 = curve([[0, 0], [.34, -.25], [.5, .14, "in"], [.62, .12], [1, 0]]);
      const n2 = curve([[0, 0], [.34, .14], [.5, -.04, "in"], [1, 0]]);
      const n3 = curve([[0, 0], [.34, .08], [.5, .02, "in"], [1, 0]]);
      const head = curve([[0, 0], [.34, -.22], [.5, .14, "in"], [.56, .1], [.72, .14], [1, 0]]);
      // A roar through the coil: the jaws gape wide well before the bite.
      const jaw = curve([[0, .02], [.16, .25 * J], [.28, .85 * J, "out"], [.42, .9 * J], [.5, J], [I, 0, "in"], [.6, .04, "out"], [.8, .08], [1, .02]]);
      const roll = curve([[0, 0], [.36, -.05], [.52, rank === "k" ? .24 : .12, "in"], [.75, .16], [1, 0]]);
      const tx = curve([[0, 0], [.34, -.1], [.56, .16], [.78, .04], [1, 0]]);
      const ty = curve([[0, 0], [.3, .1], [.55, -.12], [.8, .05], [1, 0]]);
      // The short arms clutch forward through the lunge.
      const arms = curve([[0, 0], [.28, .12], [.42, -.2], [.55, -.3], [.8, -.1], [1, 0]]);
      const step = .2 * H, lift = .08 * H;
      pose = (t) => {
        const P: Pose = {};
        const { add, side } = poser(P);
        const dy = hipY(t);
        P["Hips.position[y]"] = dy;
        add("Spine", "x", spine(t) * .7);
        add("Torso", "x", spine(t) * .3);
        add("Neck1", "x", n1(t));
        add("Neck2", "x", n2(t));
        add("Neck3", "x", n3(t));
        add("Head", "x", head(t));
        add("Head", "z", roll(t));
        const shakeX = (t - .57) / .28, shake = bump(0, 1, shakeX) * sin(TAU * 3 * shakeX);
        add("Head", "y", .14 * shake);
        add("Neck2", "y", .06 * shake);
        add("Spine", "y", -.03 * shake);
        add("Jaw", "x", jaw(t) + .035 * J * bump(.26, .5, t) * sin(TAU * 9 * seconds * t));
        jawSlide(P, (jaw(t) - .02) / J);
        tailFollow(add, t, tx, ty);
        side("UpperArm", "x", arms(t) * (stub ? .7 : 1));
        side("Forearm", "x", arms(t - .04) * (stub ? .5 : 1));
        const z = step * (ss(.36, .52, t) - ss(.8, .95, t));
        const y = lift * (bump(.36, .52, t) + bump(.8, .95, t));
        legs(add, dy, { z, y, ang: leg.c0 + .1 * bump(.36, .52, t), toe: .3 * (bump(.36, .52, t) + bump(.8, .95, t)) });
        return P;
      };
    } else if (rank === "b") {
      // A feint peck, then the real one; the beak snaps shut on each and the
      // long arms reach in to grab.
      const hipY = curve([[0, 0], [.22, -.04 * H], [.36, -.01 * H], [.45, -.03 * H], [I, 0], [.7, -.02 * H], [1, 0]]);
      const spine = curve([[0, 0], [.22, -.08], [.36, .06, "in"], [.45, -.03], [I, .12, "in"], [.68, .08], [1, 0]]);
      const n1 = curve([[0, 0], [.22, -.22], [.36, .18, "in"], [.45, -.15, "out"], [I, .3, "in"], [.68, .22], [1, 0]]);
      const n2 = curve([[0, 0], [.22, .25], [.36, -.08, "in"], [.45, .2, "out"], [I, -.06, "in"], [1, 0]]);
      const n3 = curve([[0, 0], [.22, .1], [.36, -.05, "in"], [.45, .08], [I, 0, "in"], [1, 0]]);
      const head = curve([[0, 0], [.22, -.1], [.36, .25, "in"], [.45, -.05], [I, .35, "in"], [.68, .3], [1, 0]]);
      const cock = curve([[0, 0], [.2, .14], [.4, -.08], [.6, 0], [1, 0]]);
      const jaw = curve([[0, .01], [.28, .3], [.36, 0, "in"], [.42, .3, "out"], [.5, .38], [I, 0, "in"], [.62, .04], [1, .01]]);
      const ua = curve([[0, 0], [.3, .15], [I, -.55], [.7, -.45], [1, 0]]);
      const fa = curve([[0, 0], [.3, .2], [I, -.4, "in"], [.7, -.3], [1, 0]]);
      const hand = curve([[0, 0], [.3, .2], [I, -.3, "in"], [.6, .35], [.75, .3], [1, 0]]);
      // The wings open into a display on the wind-up and stay half open through the lunge.
      const open = curve([[0, 0], [.3, .55], [.45, .7], [I, .5], [.75, .35], [1, 0]]);
      const tx = curve([[0, 0], [.22, -.06], [.36, .05], [.45, -.04], [.58, .1], [1, 0]]);
      const ty = curve([[0, 0], [.3, .06], [.58, -.08], [1, 0]]);
      pose = (t) => {
        const P: Pose = {};
        const { add, side } = poser(P);
        const dy = hipY(t);
        P["Hips.position[y]"] = dy;
        add("Spine", "x", spine(t) * .7);
        add("Torso", "x", spine(t) * .3);
        add("Neck1", "x", n1(t));
        add("Neck2", "x", n2(t));
        add("Neck3", "x", n3(t));
        add("Head", "x", head(t));
        add("Head", "z", cock(t));
        add("Jaw", "x", jaw(t));
        side("UpperArm", "x", ua(t));
        side("Forearm", "x", fa(t));
        side("Hand", "x", hand(t));
        spreadWings(side, open(t));
        tailFollow(add, t, tx, ty, .04);
        legs(add, dy);
        return P;
      };
    } else if (rank === "r") {
      // Rock back on the haunches, then drive the frill into the enemy with
      // the head tucked; the beak snaps on the blow.
      const hipY = curve([[0, 0], [.34, -.05 * H], [.5, .03 * H, "in"], [.58, 0, "out"], [1, 0]]);
      const spine = curve([[0, 0], [.34, -.08], [.52, .1, "in"], [.62, .07], [1, 0]]);
      const n1 = curve([[0, 0], [.3, -.1], [.5, .08, "in"], [.65, .06], [1, 0]]);
      // Tucked enough to present the frill, not so far that the beak digs in
      // (the Triceratops model's long face reaches the ground past about .2).
      const head = curve([[0, 0], [.34, -.12], [.52, .18, "in"], [.6, .14], [.8, .06], [1, 0]]);
      const jolt = curve([[0, 0], [.5, 0], [.56, .12, "out"], [.66, -.06], [.8, 0], [1, 0]]);
      // The beak's long jaw hinges far back: past .2 rad it gapes unnaturally.
      const jaw = curve([[0, 0], [.3, .1], [.5, .2], [I, 0, "in"], [.65, .04], [1, 0]]);
      const tx = curve([[0, 0], [.34, -.06], [.56, .1], [.8, .02], [1, 0]]);
      const ty = curve([[0, 0], [.34, .05], [.58, -.06], [1, 0]]);
      pose = (t) => {
        const P: Pose = {};
        const { add } = poser(P);
        const dy = hipY(t), pitch = spine(t);
        P["Hips.position[y]"] = dy;
        add("Spine", "x", pitch * .7);
        add("Torso", "x", pitch * .3);
        add("Neck1", "x", n1(t));
        add("Neck2", "x", n1(t) * .5);
        add("Head", "x", head(t));
        add("Head", "y", jolt(t));
        add("Jaw", "x", jaw(t));
        tailFollow(add, t, tx, ty);
        legs(add, dy);
        // A charging step: the left forefoot lifts, curls and plants ahead.
        const up = bump(.28, .54, t), z = .14 * H * (ss(.28, .5, t) - ss(.72, .92, t));
        const back = bump(.72, .92, t);
        frontLegs(add, dy, pitch, { z, y: .12 * H * up + .06 * H * back, ang: arm.c0 - .6 * up - .3 * back, toe: 0 });
        // The shoulder reaches well forward while the foot is up (off the ground, so it does not
        // slide), bracing for the butt.
        add("UpperArmL", "x", -.34 * up);
        add("ForearmL", "x", .08 * up);
        return P;
      };
    } else {
      // Pawn and knight: crouch, leap, kick with both sickle claws while the
      // jaws snap, land and absorb.
      const pawn = rank === "p";
      // Crouch and coil (0-.3), spring up (.3-.42), tuck the legs (.42-.5),
      // drive both feet forward with the sickle claws slashing down (.5-.56),
      // drop and land in a deep crouch (.62-.78), settle. The whole body,
      // tail included, pitches back to present the claws.
      const air = pawn ? .7 : .62;
      const hipY = curve([[0, 0], [.28, -.15 * H], [.33, -.1 * H, "in"], [.46, air * H, "out"], [.56, (air - .06) * H], [.7, 0, "in"], [.78, -.13 * H, "out"], [.9, .01 * H], [1, 0]]);
      const spine = curve([[0, 0], [.28, .12], [.42, -.1], [I, -.38], [.62, -.25], [.74, .12], [.84, .06], [1, 0]]);
      const n1 = curve([[0, 0], [.28, -.14], [.44, .05], [I, .3, "in"], [.68, .1], [1, 0]]);
      const n2 = curve([[0, 0], [.28, .12], [I, -.06, "in"], [1, 0]]);
      const head = curve([[0, 0], [.28, .08], [.45, -.12], [I, .26, "in"], [.7, .05], [1, 0]]);
      const jaw = curve([[0, .02], [.22, .3], [.3, .2], [.48, .5], [I, 0, "in"], [.62, .05], [1, .02]]);
      // Feet: on the ground they are relative to their rest; in the air they
      // ride with the hips (airborne mask), tucking up and then driving forward.
      const fz = curve([[0, 0], [.34, 0], [.42, -.05 * H], [.5, .2 * H], [I, 1 * H, "in"], [.62, .62 * H], [.7, .06 * H, "out"], [.76, 0], [1, 0]]);
      const fy = curve([[0, 0], [.34, 0], [.44, .4 * H], [.5, .5 * H], [I, .32 * H], [.62, .18 * H], [.7, 0, "in"], [1, 0]]);
      const airborne = (t: number) => ss(.33, .42, t) * (1 - ss(.6, .7, t));
      const fa = curve([[0, 0], [.28, 0], [.36, -.5], [.46, -.6], [.5, .1], [I, .95, "in"], [.64, .4], [.72, 0], [1, 0]]);
      const ft = curve([[0, 0], [.33, .04], [.44, .5], [.5, -.6], [I, .95, "in"], [.64, .3], [.72, 0], [1, 0]]);
      // The tail rises on the coil and drops as the body pitches back.
      const tx = curve([[0, 0], [.28, .12], [.42, .05], [I, pawn ? -.16 : -.3], [.66, pawn ? -.02 : -.15], [.76, .12], [1, 0]]);
      const ty = curve([[0, 0], [.4, .04], [.6, -.05], [1, 0]]);
      const spread = curve([[0, 0], [.3, .2], [.42, 1], [.6, .9], [.72, .3], [1, 0]]);
      const grab = curve([[0, 0], [.3, .1], [.5, -.7], [.6, -.6], [1, 0]]);
      pose = (t) => {
        const P: Pose = {};
        const { add, side } = poser(P);
        const dy = hipY(t);
        P["Hips.position[y]"] = dy;
        add("Spine", "x", spine(t) * .7);
        add("Torso", "x", spine(t) * .3);
        add("Neck1", "x", n1(t));
        add("Neck2", "x", n2(t));
        add("Head", "x", head(t));
        add("Jaw", "x", jaw(t));
        tailFollow(add, t, tx, ty, pawn ? .045 : .035, .62);
        // The pelvis pitches with the trunk, so the tail base follows the lean.
        add("Tail1", "x", .6 * spine(t));
        const foot = (d: number, k: number): Foot => ({ z: fz(t - d) * k, y: fy(t - d) + dy * airborne(t - d), ang: leg.c0 + fa(t - d), toe: ft(t - d) });
        legs(add, dy, foot(0, 1), foot(.02, .85));
        if (pawn) {
          // Four wings beat through the leap.
          const s = spread(t), flap = .25 * bump(.36, .75, t) * sin((TAU * 2.5 * (t - .38)) / .35);
          spreadWings(side, s);
          side("UpperArm", "x", (-.35 * s - flap) * wingOpen);
          side("Forearm", "x", -.4 * flap * wingOpen);
        } else {
          // The arms unfold, swing forward and out to grab, then fold back.
          // The grab unfolds the arms but keeps most of the tuck: the claws reach in front of the chest.
          raptorHold(side, 1 - bump(.28, .74, t) * .92, 0, 1 - bump(.28, .74, t) * .4);
          side("UpperArm", "x", grab(t));
          side("UpperArm", "y", -.15 * spread(t));
          side("Forearm", "x", .3 * grab(t - .03));
        }
        return P;
      };
    }
    // Follow-through: after the blow the spine, neck and head overshoot and
    // settle in a damped wobble, each a beat behind the one before.
    const strike = pose;
    const settle = (t: number, lag = 0) => {
      const d = t - lag - I - .04;
      return d > 0 ? Math.exp(-d * 7) * sin((TAU * d) / .22) * (1 - ss(.9, 1, t)) : 0;
    };
    pose = (t) => {
      const P = strike(t);
      const { add } = poser(P);
      add("Spine", "x", .035 * settle(t));
      add("Torso", "x", .025 * settle(t, .02));
      add("Neck1", "x", -.05 * settle(t, .035));
      add("Head", "x", .045 * settle(t, .06));
      return P;
    };
    const extra = [I - .04, I - .03, I - .02, I - .01, I + .01, I + .02, I + .035];
    if (stub) for (let x = .26; x <= .5; x += .012) extra.push(x); // the roar tremble
    for (let x = .56; x <= .9; x += .016) extra.push(x); // the tail whip
    return build("attack", seconds, uniform(30, extra), splay(pose, (u) => .45 * bump(.25, .9, u)), false, I);
  }

  // ----------------------------------------------------------------- death
  function death() {
    const seconds = .68;
    // Struck, rears with a cry, legs give way and it rolls onto its side; the
    // neck and tail go limp a beat later and droop toward the ground.
    // Lying on its side: the body rolls about the ground under the hips, so
    // the drop brings the flank (half-width w at hip height) to the ground,
    // not through it. w comes from the hip joints, else a typical trunk.
    const w = body.legJoints ? 1.35 * abs(body.legJoints[0][0]) : .3 * H;
    // The heavy rook slumps partway onto its side; the bipeds roll right over.
    const R = quad ? .3 : 1;
    // The rook flops onto its belly (legs folding out, a slight lean): it sinks
    // by its belly clearance. The slim bipeds roll onto their side and drop.
    const drop = quad ? -.22 * H : -min(max(.54 * H - .9 * w, .06 * H, .055), .32 * H);
    const hipY = curve([[0, 0], [.24, .01 * H], [.66, drop * .6], [.86, drop * 1.02, "in"], [.93, drop * .94, "out"], [1, drop]]);
    const roll = curve([[0, 0], [.24, .06], [.66, -.55 * R], [.86, -1.02 * R, "in"], [.93, -.97 * R, "out"], [1, -R]]);
    const rear = curve([[0, 0], [.2, -.28, "out"], [.5, .05], [1, .1]]);
    const jaw = curve([[0, 0], [.2, .55, "out"], [.6, .2], [.85, .1], [1, stub ? .03 : .08]]);
    const fold = (t: number) => ss(.22, .8, t);
    const PAW_LEVEL = .5;
    const ARCH_N = quad ? 0 : rank === "p" ? 1.3 : stub ? 1.7 : 1.4, ARCH_T = quad ? 0 : rank === "p" ? 1.4 : stub ? 2.3 : 2;
    const limp = (t: number) => ss(.45, 1, t);
    // Gravity in the rolled body frame pulls mostly toward +x and a little down.
    const pose = (t: number): Pose => {
      const P: Pose = {};
      const { add, side } = poser(P);
      const dy = hipY(t);
      P["Hips.position[y]"] = dy;
      // The rook's hanging tail lifts at the root as it flops, so it lies on the ground, not in it.
      if (quad && tailLen) add("Tail1", "x", -1.2 * dy / tailLen);
      // Rolling about the ground under the hips swings the trunk out to the side:
      // slide the hips back so the body comes to rest over its own square.
      if (!quad) P["Hips.position[x]"] = sin(roll(t)) * DEATH_CENTRE * H;
      add("Hips", "z", roll(t));
      // Barely any forward pitch as it falls: on a long body that would sweep the head into the ground.
      add("Spine", "x", (quad ? -.06 : .07) * fold(t) + rear(t) * .4);
      add("Spine", "z", -.1 * fold(t));
      NECKS.forEach((n, i) => {
        add(n, "x", rear(t) * [.5, .3, .2][i] + .03 * limp(t - .03 * i) - (quad ? .1 : .06) * fold(t) * [.5, .3, .2][i]);
        // In the rolled body +x is down: the head lolls toward the ground and rests on it, not through it.
        add(n, "y", (quad ? -.03 : .06) * limp(t - .03 * i));
      });
      // The death pose: the neck arches back over the shoulders and the tail
      // curls up over the back (dorsal), so the long body lies within its square.
      const arch = ss(.45, 1, t);
      NECKS.forEach((n, i) => add(n, "x", -ARCH_N * [.36, .34, .3][i] * arch));
      // The rook curls into a gentle C instead: the head turns toward its tail.
      // The total yaw stays under 0.5 rad, or the frill's hollow back shows.
      if (quad) { NECKS.forEach((n) => add(n, "y", -.08 * arch)); add("Head", "y", -.06 * arch); }
      add("Head", "x", .04 * limp(t - .1) - .1 * bump(.1, .4, t) - .15 * ARCH_N * arch);
      add("Head", "y", (quad ? -.05 : .08) * limp(t - .1));
      // The rook's long beak hinges far back: its cry opens to 0.2 rad at most.
      add("Jaw", "x", jaw(t) * (quad ? .2 / .55 : 1));
      // The tail flicks up on the blow, then goes limp and settles with a
      // small bounce as the body hits the ground. Lying rolled by R, the body's
      // ground plane is not its dorsal plane: the death curl turns about the
      // gravity axis (x by sin R, y by -cos R), so the tail sweeps round flat on
      // the ground instead of standing up off it, and it droops toward the
      // ground (x by -cos R, y by -sin R) from the base. (The resting side curl
      // unwinds as it falls; see the splay below.)
      // (The curl plane tilts a little above the ground plane, so a long tail's tip stays off the board.)
      const sR = sin(1.32 * R), cR = cos(1.32 * R);
      TAILS.forEach((n, i) => {
        const l = limp(t - .02 * i) - .18 * bump(.86, .98, t - .012 * i);
        const curl = ARCH_T * (i + 1) / 28 * ss(.45, 1, t - .02 * i);
        const droop = quad ? 0 : .035 * (1 - i / 7) * limp(t - .02 * i);
        add(n, "x", .03 * bump(.05, .35, t - .015 * i) * tailGain(i) - .025 * tailGain(i) * l + curl * sR - droop * cR);
        add(n, "y", -.02 * tailGain(i) * l + .02 * tailGain(i) * bump(.2, .5, t - .02 * i) - curl * cR - droop * sR);
      });
      // Legs: planted while it rears, then folding as it falls.
      const f = fold(t);
      for (const [s, folded] of [["L", [-.85, 1.55, -.95, .3]], ["R", [-.7, 1.35, -.85, .25]]] as const) {
        const planted = limbPose(leg, restFoot, 1, dy * (1 - f));
        ["Thigh", "Shin", "Meta", "Toe"].forEach((b, i) => add(b + s, "x", planted[i] * (1 - f) + folded[i] * f));
      }
      // The lower (left) legs fold up against the belly instead of into the ground; the upper ones lie on them.
      add("ThighL", "z", -.35 * f);
      // The lower arm (or foreleg) tucks up against the chest, out of the ground.
      if (quad) {
        // The forelegs splay out under the belly flop, the paws kept flat.
        side("UpperArm", "z", .45 * f);
        side("Hand", "z", -.45 * f);
      }
      else {
        add("UpperArmL", "z", (stub ? -.8 : -.5) * f);
        if (stub) add("ForearmL", "x", -.5 * f); // the little arm folds up against the chest
      }
      if (quad) {
        // The forefeet stay on the ground (IK against the dropping shoulders),
        // the paws easing a little forward as the elbows give way.
        // The slump rolls the body onto its left side about the ground under the
        // hips (and the spine leans a little more), lowering the left shoulder
        // and both a little: the IK takes that into its root height and solves
        // the legs in the rolled, pitched frame.
        const p = -.06 * f + rear(t) * .4, r = roll(t), lean = r - .1 * f;
        const [sy, sz] = shoulderShift(p, dy);
        const ax = body.armJoints ? abs(body.armJoints[0][0]) : .15 * H;
        for (const s of ["L", "R"] as const) {
          const k = s === "L" ? 1 : -1;
          const rootDy = sy + k * ax * sin(lean) + (arm.ry + sy) * (cos(r) - 1);
          // The paws counter the roll, so they lie flat instead of digging in an edge.
          const planted = armPose({ ...restHand, z: .05 * H * f }, rootDy, sz, p, k * lean, [.45 * f, 0, -.45 * f - PAW_LEVEL * k * lean]);
          ["UpperArm", "Forearm", "Hand"].forEach((b, i) => add(b + s, "x", planted[i]));
          add("Hand" + s, "z", -PAW_LEVEL * lean);
        }
      } else {
        side("UpperArm", "x", .3 * f - .15 * bump(.05, .4, t));
        // Flop toward the ground (+x in the rolled body) by swinging out, not twisting.
        side("UpperArm", "y", -.04 * limp(t), .1 * limp(t));
        side("Forearm", "x", .35 * limp(t - .05));
        // The arms unfold as it falls and stay half tucked: fully tucked, the rolled
        // body crosses the hands over each other.
        raptorHold(side, 1 - fold(t), 0, 1 - .5 * fold(t));
      }
      return P;
    };
    // The bipeds' resting side curl unwinds as they fall (it would lift the tail off the ground).
    return build("death", seconds, uniform(24), splay(pose, quad ? undefined : (u) => ss(.3, .9, u)), false, .55);
  }

  // ------------------------------------------------------------------ kill
  /**
   * The capture finisher (one-shot, played by the capture staging in
   * dinoKills.ts; the short `attack` stays for fighting back and the finale).
   * Each rank fights its own way, and every clip starts and ends in the rest
   * stance with the resting tail curl, so it crossfades from and to the idle.
   * The clip stays on its square (no root travel): `reach` is how far ahead
   * of the hips the victim's centre should stand (units of the Hips' parent,
   * like walk.userData.stepLength), and a leaping kill names in `travel` the
   * forward slide the staging gives the piece while it is in the air.
   * userData times are in clip seconds (the clip plays at 1×): impact, hits,
   * beats, lift and pin.
   */
  function kill() {
    type KK = [number, number, Ease?];
    type Beat = { t: number; kind: "tail" | "bite" | "horn" | "toss" | "claw" | "kick" | "peck" | "land" | "pin" };
    let S = 2;
    let pose: (u: number) => Pose = () => ({});
    let open: (u: number) => number = () => 0;
    let impact = 1;
    const beats: Beat[] = [];
    const data: Record<string, unknown> = {};
    const keys = (keys: KK[]) => curve(keys.map(([t, v, e]) => [t / S, v, e] as Key));
    const extra: number[] = [];
    const dense = (a: number, b: number, step = .02) => { for (let x = a; x <= b; x += step) extra.push(x / S); };
    if (stub) {
      // T. rex and Carnotaurus: coil, pivot so the stiffened tail sweeps hard
      // through the victim (the neck counter-swings to keep an eye on it),
      // turn back, then lunge and bite, the jaws wide on the lunge and snapping
      // shut on the impact, and shake the head. The Carnotaurus is quicker and
      // whippier; its jaw opens only as far as its mouth was built for.
      const k = rank === "k", s = k ? 1 : .85;
      S = (k ? 2.6 : 2.6 * s);
      const at = (x: number) => x * s;
      const J = k ? .69 : .6, TH = k ? 2.36 : 2.36, WHIP = k ? 1.45 : 1.25;
      const BITE = at(1.98);
      const yaw = keys([[0, 0], [at(.5), -.18], [at(.98), TH], [at(1.1), TH + .02, "out"], [at(1.55), .04], [at(1.7), 0]]);
      // The tail drags behind the turn, then whips through ahead of it.
      const bend = keys([[0, 0], [at(.5), -.12], [at(.74), -.3], [at(.94), .75 * WHIP, "out"], [at(1.14), .1], [at(1.45), -.12], [at(1.85), 0]]);
      const lift = keys([[0, 0], [at(.5), .12], [at(.9), .06], [at(1.4), .04], [at(1.85), 0]]);
      // The tail stiffens out of most of its resting curl, so it reaches the victim.
      open = keys([[0, 0], [at(.5), .6], [at(1.3), .6], [at(1.85), 0]]);
      const neckY = keys([[0, 0], [at(.5), .08], [at(.98), -.3], [at(1.12), -.3], [at(1.55), 0]]);
      // The head rolls into the bite (the hips stay level, so the feet stay planted).
      const roll = keys([[0, 0], [at(1.6), 0], [at(1.85), -.05], [BITE, k ? .24 : .14, "in"], [at(2.3), .14], [S, 0]]);
      const hipY = keys([[0, 0], [at(.5), -.07 * H], [at(.98), -.03 * H], [at(1.4), -.02 * H], [at(1.75), -.06 * H], [BITE, .015 * H, "in"], [at(2.1), -.02 * H, "out"], [S, 0]]);
      const spine = keys([[0, 0], [at(.5), .06], [at(.98), -.03], [at(1.55), 0], [at(1.75), -.13], [BITE, .17, "in"], [at(2.1), .2, "out"], [at(2.4), .06], [S, 0]]);
      const n1 = keys([[0, 0], [at(.5), .12], [at(.98), 0], [at(1.55), 0], [at(1.75), -.24], [BITE, .15, "in"], [at(2.15), .12], [S, 0]]);
      const n2 = keys([[0, 0], [at(1.55), 0], [at(1.75), .14], [BITE, -.04, "in"], [S, 0]]);
      const n3 = keys([[0, 0], [at(1.55), 0], [at(1.75), .08], [BITE, .02, "in"], [S, 0]]);
      const head = keys([[0, 0], [at(.5), .08], [at(.98), -.06], [at(1.55), 0], [at(1.75), -.22], [BITE, .14, "in"], [at(2.1), .1], [at(2.3), .13], [S, 0]]);
      // A growl through the spin, then the roar-wide gape on the lunge.
      const jaw = keys([[0, .02], [at(.45), .12], [at(.95), .22], [at(1.4), .1], [at(1.62), .5 * J], [at(1.86), J, "out"], [at(1.93), J], [BITE, 0, "in"], [at(2.05), .05, "out"], [at(2.35), .08], [S, .02]]);
      const arms = keys([[0, 0], [at(1.6), .12], [at(1.8), -.2], [BITE, -.3], [at(2.3), -.1], [S, 0]]);
      // Shuffling steps carry the feet round with the turn, then one foot steps into the lunge.
      const stepL = (t: number) => bump(at(.52), at(.78), t) + bump(at(1.12), at(1.34), t);
      const stepR = (t: number) => bump(at(.72), at(.98), t) + bump(at(1.3), at(1.52), t);
      // The tail meets a victim standing at `reach`: the moment its tail passes
      // closest to the victim's centre (measured on the models).
      const TAIL = at(k ? .99 : 1.01);
      impact = BITE;
      beats.push({ t: TAIL, kind: "tail" }, { t: BITE, kind: "bite" });
      // Measured on the T. rex and Carnotaurus models: at this stand-off the tail passes within
      // about 0.1 of the victim's centre and the snout bites about 0.08 into it.
      data.reach = 1.75 * H;
      dense(at(.5), at(1.6));
      dense(at(1.8), at(2.45), .015);
      pose = (u) => {
        const P: Pose = {};
        const { add, side } = poser(P);
        const t = u * S;
        const dy = hipY(u);
        P["Hips.position[y]"] = dy;
        add("Hips", "y", yaw(u));
        add("Head", "z", roll(u));
        add("Spine", "x", spine(u) * .7);
        add("Torso", "x", spine(u) * .3);
        add("Neck1", "x", n1(u));
        add("Neck2", "x", n2(u));
        add("Neck3", "x", n3(u));
        add("Head", "x", head(u));
        NECKS.forEach((n) => add(n, "y", neckY(u)));
        add("Head", "y", 1.2 * neckY(u));
        const shakeX = (t - at(2.0)) / at(.38), shake = bump(0, 1, shakeX) * sin(TAU * 3 * shakeX);
        add("Head", "y", .14 * shake);
        add("Neck2", "y", .06 * shake);
        add("Spine", "y", -.03 * shake);
        add("Jaw", "x", jaw(u) + .03 * J * bump(at(1.7), BITE, t) * sin(TAU * 9 * t));
        jawSlide(P, (jaw(u) - .02) / J);
        // The stiffened tail: level, each segment a beat behind the one before.
        TAILS.forEach((n, i) => {
          const d = at(.025) * i * (1 - ss(at(1.9), S, t));
          add(n, "y", bend((t - d) / S) * .35 * ((i + 1) / 7) * 1.4);
          add(n, "x", lift((t - d) / S) * (1 - .4 * i / 6));
          // The whip's recoil settles down the chain.
          const w = t - TAIL - d;
          if (w > 0) add(n, "y", .04 * tailGain(i) * Math.exp(-w * 7) * sin((TAU * w) / .22) * (1 - ss(at(1.6), at(1.9), t)));
        });
        side("UpperArm", "x", arms(u) * .7);
        side("Forearm", "x", arms(u - .04 / S) * .5);
        const z = .26 * H * (ss(at(1.72), at(1.92), t) - ss(at(2.3), at(2.52), t));
        const lunge = bump(at(1.72), at(1.92), t) + bump(at(2.3), at(2.52), t);
        legs(add, dy,
          { z, y: .07 * H * (stepL(t) + lunge), ang: leg.c0 + .1 * lunge, toe: .3 * (stepL(t) + lunge) },
          { z: 0, y: .07 * H * stepR(t), ang: leg.c0, toe: .3 * stepR(t) });
        return P;
      };
    } else if (rank === "r") {
      // Triceratops: the head drops until the brow horns run level, a short
      // charging step, the horns drive in, the head heaves up and twists to
      // lift the victim on the horns, then flings it aside. The forefeet stay
      // planted but for the charging step; the beak never gapes past 0.2 rad.
      S = 2.2;
      const HORN = .85, TOSS = 1.42;
      const hipY = keys([[0, 0], [.5, -.05 * H], [.8, -.02 * H], [HORN, .02 * H, "in"], [1.2, 0], [TOSS, .01 * H], [1.7, -.02 * H], [S, 0]]);
      const spine = keys([[0, 0], [.5, .06], [.78, .04], [HORN, .1, "in"], [1.2, -.06], [TOSS, -.09, "out"], [1.75, .02], [S, 0]]);
      const n1 = keys([[0, 0], [.5, .12], [.78, .08], [HORN, .2, "in"], [1.2, -.12], [TOSS, -.2, "out"], [1.8, .02], [S, 0]]);
      const n2 = keys([[0, 0], [.5, .06], [HORN, .08], [1.2, -.06], [TOSS, -.1], [S, 0]]);
      const head = keys([[0, 0], [.5, .24], [.78, .2], [HORN, .24, "in"], [1.2, -.12], [TOSS, -.26, "out"], [1.8, .04], [S, 0]]);
      // The heave twists the head to the lifting side, then the fling snaps it back across.
      const twist = keys([[0, 0], [HORN, 0], [1.25, .3], [TOSS - .04, .32], [TOSS + .12, -.2, "out"], [1.75, -.05], [S, 0]]);
      const turn = keys([[0, 0], [HORN, 0], [1.25, .16], [TOSS - .04, .2], [TOSS + .12, -.24, "out"], [1.8, -.04], [S, 0]]);
      const jaw = keys([[0, 0], [.5, .06], [.8, .14], [HORN, 0, "in"], [1.3, .1], [TOSS, .18], [1.6, .04], [S, 0]]);
      const tx = keys([[0, 0], [.5, -.05], [HORN, .08], [TOSS, -.04], [1.7, .05], [S, 0]]);
      const ty = keys([[0, 0], [HORN, .02], [TOSS, .06], [1.7, -.04], [S, 0]]);
      impact = HORN;
      beats.push({ t: HORN, kind: "horn" }, { t: TOSS, kind: "toss" });
      // The victim rides the Head bone at the brow horns' tips: `offset` is the midpoint of the
      // two tips in the Head's local frame, measured on the Triceratops model (the procedural
      // Protoceratops has no brow horns; the same point lies just above its beak).
      data.lift = { from: HORN, to: TOSS, release: TOSS, bone: "Head", offset: [0, .076, .201] };
      // The horn tips at the horn beat, driven a little into the victim (measured on the Triceratops model).
      data.reach = 2.3 * H;
      dense(.7, 1.7);
      pose = (u) => {
        const P: Pose = {};
        const { add } = poser(P);
        const t = u * S, dy = hipY(u), pitch = spine(u);
        P["Hips.position[y]"] = dy;
        add("Spine", "x", pitch * .7);
        add("Torso", "x", pitch * .3);
        add("Neck1", "x", n1(u));
        add("Neck2", "x", n2(u));
        add("Head", "x", head(u));
        add("Head", "z", twist(u));
        add("Head", "y", turn(u));
        add("Neck1", "y", .5 * turn(u));
        add("Neck2", "z", .3 * twist(u));
        add("Jaw", "x", jaw(u));
        tailFollow(add, u, tx, ty, .045, TOSS / S);
        legs(add, dy);
        // The charging step: the left forefoot lifts, reaches and plants ahead,
        // then steps back once the victim is thrown.
        const up = bump(.45, .8, t), back = bump(1.7, 2.05, t);
        const z = .12 * H * (ss(.45, .75, t) - ss(1.7, 2.0, t));
        frontLegs(add, dy, pitch, { z, y: .1 * H * up + .05 * H * back, ang: arm.c0 - .5 * up - .25 * back, toe: 0 });
        add("UpperArmL", "x", -.25 * up);
        return P;
      };
    } else if (rank === "n") {
      // Velociraptor: crouch, a leaping pounce onto the victim, pinned under the
      // feet with the arms grabbing, two slashing kicks of the sickle claw, then a
      // biting finish and a hop back off.
      S = 2;
      const LAND = .72, K1 = 1.02, K2 = 1.28, BITE = 1.56;
      const air = .5;
      const hipY = keys([[0, 0], [.32, -.15 * H], [.38, -.1 * H, "in"], [.55, air * H, "out"], [LAND, .08 * H, "in"], [.8, .02 * H, "out"], [K1, .06 * H], [K2, .06 * H], [BITE, .02 * H], [1.78, .05 * H], [1.9, -.04 * H], [S, 0]]);
      const spine = keys([[0, 0], [.32, .14], [.55, -.1], [LAND, .3, "in"], [.9, .34], [K1, .26], [K2, .26], [1.45, .3], [BITE, .44, "in"], [1.7, .3], [S, 0]]);
      const n1 = keys([[0, 0], [.32, -.16], [.55, .02], [LAND, .12], [K1, 0], [K2, 0], [1.45, -.16], [BITE, .38, "in"], [1.72, .2], [S, 0]]);
      const n2 = keys([[0, 0], [.32, .12], [K2, .06], [1.45, .14], [BITE, -.06, "in"], [S, 0]]);
      const head = keys([[0, 0], [.32, .08], [.55, -.12], [LAND, .1], [1.45, -.15], [BITE, .3, "in"], [1.72, .12], [S, 0]]);
      const jaw = keys([[0, .02], [.25, .28], [.4, .18], [.6, .4], [LAND, .2], [1.0, .15], [1.4, .55, "out"], [BITE, 0, "in"], [1.62, .05], [S, .02]]);
      // Feet: tucked in the air, then reaching forward onto the victim, pinning it down.
      const airborne = (t: number) => ss(.38, .48, t) * (1 - ss(.62, LAND, t));
      const fz = keys([[0, 0], [.38, 0], [.48, -.05 * H], [.62, .5 * H], [LAND, .55 * H, "out"], [1.7, .55 * H], [1.88, 0], [S, 0]]);
      const fy = keys([[0, 0], [.38, 0], [.5, .4 * H], [.62, .3 * H], [LAND, .14 * H, "in"], [1.7, .14 * H], [1.8, .1 * H], [1.88, 0, "in"], [S, 0]]);
      const fa = keys([[0, 0], [.36, -.5], [.5, -.4], [LAND, .25, "in"], [1.7, .25], [1.88, 0], [S, 0]]);
      // The kicking (right) foot draws up, then slashes down and back, the sickle claw flicking through.
      const kick = (t: number) => bump(K1 - .18, K1 + .06, t) + bump(K2 - .18, K2 + .06, t);
      const slash = (t: number) => bump(K1 - .05, K1 + .1, t) + bump(K2 - .05, K2 + .1, t);
      const tx = keys([[0, 0], [.32, .12], [.55, .04], [LAND, -.2], [1.2, -.1], [BITE, -.16], [1.8, .08], [S, 0]]);
      const ty = keys([[0, 0], [K1, .06], [K2, -.06], [BITE, .04], [S, 0]]);
      const grab = keys([[0, 0], [.4, .2], [LAND, 1], [BITE, 1], [1.8, 0], [S, 0]]);
      impact = BITE;
      beats.push({ t: LAND, kind: "land" }, { t: LAND + .04, kind: "pin" }, { t: K1, kind: "claw" }, { t: K2, kind: "claw" }, { t: BITE, kind: "bite" });
      data.pin = { from: LAND, to: 1.72, bone: "ToeL" };
      data.reach = 2 * H;
      data.travel = { from: .38, to: LAND, dist: 1.45 * H };
      dense(.3, .8);
      dense(.84, 1.7, .015);
      pose = (u) => {
        const P: Pose = {};
        const { add, side } = poser(P);
        const t = u * S, dy = hipY(u);
        P["Hips.position[y]"] = dy;
        add("Spine", "x", spine(u) * .7);
        add("Torso", "x", spine(u) * .3);
        add("Neck1", "x", n1(u));
        add("Neck2", "x", n2(u));
        add("Head", "x", head(u));
        add("Jaw", "x", jaw(u));
        tailFollow(add, u, tx, ty, .035, BITE / S);
        add("Tail1", "x", .5 * spine(u));
        const base = (d: number): Foot => {
          const v = (t - d) / S;
          return { z: fz(v), y: fy(v) + dy * airborne(t - d), ang: leg.c0 + fa(v), toe: 0 };
        };
        const l = base(0), r = base(.02);
        const kk = kick(t), sl = slash(t);
        r.y += .42 * H * kk - .16 * H * sl;
        r.z += -.12 * H * kk + .2 * H * sl;
        r.ang += -.4 * kk + .5 * sl;
        r.toe = -.5 * kk + .9 * sl;
        legs(add, dy, l, r);
        // The arms reach forward and down to grab the pinned victim, still tucked in.
        const g = grab(u);
        raptorHold(side, 1 - .85 * g, 0, 1 - .35 * g);
        side("UpperArm", "x", -.75 * g);
        side("Forearm", "x", .25 * g);
        side("Hand", "x", .2 * g);
        return P;
      };
    } else if (rank === "b") {
      // Oviraptor: a threat display (wings and arms thrown wide, crest up, head
      // bobbing, tail fan raised), two rapid pecks of the beak, then a kick.
      S = 1.9;
      const P1 = .86, P2 = 1.06, KICK = 1.38;
      const disp = keys([[0, 0], [.3, 1], [.75, 1], [P1, .6], [KICK, .45], [1.7, 0]]);
      const hipY = keys([[0, 0], [.3, .03 * H], [.75, .03 * H], [P1, -.02 * H], [P2, -.02 * H], [1.25, .02 * H], [KICK, -.01 * H], [1.6, -.02 * H], [S, 0]]);
      const spine = keys([[0, 0], [.3, -.12], [.75, -.1], [P1, .1, "in"], [.96, -.02], [P2, .12, "in"], [1.24, -.04], [KICK, -.16, "out"], [1.62, .03], [S, 0]]);
      const n1 = keys([[0, 0], [.3, -.22], [.75, -.2], [P1, .3, "in"], [.96, -.1], [P2, .34, "in"], [1.24, -.05], [KICK, -.1], [S, 0]]);
      const head = keys([[0, 0], [.3, -.2], [.75, -.18], [P1, .3, "in"], [.96, -.08], [P2, .32, "in"], [1.24, 0], [KICK, -.08], [S, 0]]);
      const jaw = keys([[0, .01], [.2, .25], [.5, .1], [.8, .35], [P1, 0, "in"], [1.0, .35, "out"], [P2, 0, "in"], [1.3, .15], [KICK, .3], [1.6, .02], [S, .01]]);
      const up = keys([[0, 0], [1.18, 0], [1.3, 1], [KICK, .8], [1.55, 0], [S, 0]]);
      const out = keys([[0, 0], [1.25, 0], [KICK, 1, "in"], [1.5, .2], [1.62, 0], [S, 0]]);
      const tx = keys([[0, 0], [.3, .12], [.75, .1], [P2, .02], [KICK, -.1], [1.6, .03], [S, 0]]);
      const ty = keys([[0, 0], [.4, .04], [.7, -.04], [KICK, .06], [S, 0]]);
      impact = KICK;
      beats.push({ t: P1, kind: "peck" }, { t: P2, kind: "peck" }, { t: KICK, kind: "kick" });
      // Where the kicking foot and the pecking beak both land.
      data.reach = 1.15 * H;
      dense(.7, 1.6, .015);
      pose = (u) => {
        const P: Pose = {};
        const { add, side } = poser(P);
        const t = u * S, dy = hipY(u), d = disp(u);
        P["Hips.position[y]"] = dy;
        add("Spine", "x", spine(u) * .7);
        add("Torso", "x", spine(u) * .3);
        // The head bobs in the display.
        const bob = d * bump(.25, .8, t) * sin(TAU * 4 * (t - .25));
        add("Neck1", "x", n1(u) + .06 * bob);
        add("Neck2", "x", -.1 * d);
        add("Head", "x", head(u) - .1 * bob);
        add("Head", "z", .08 * d * sin(TAU * 1.5 * t));
        add("Jaw", "x", jaw(u));
        // Wings thrown wide and high: further than the attack's half-open display.
        spreadWings(side, 1.5 * d);
        side("UpperArm", "x", -.6 * d);
        tailFollow(add, u, tx, ty, .04, KICK / S);
        // The kick: the right foot draws up and lashes forward.
        const k = up(u), o = out(u);
        legs(add, dy, restFoot, { z: (.2 * k + .6 * o) * H, y: (.35 * k + .1 * o) * H, ang: leg.c0 - .3 * k + .5 * o, toe: -.3 * k + .4 * o });
        return P;
      };
    } else {
      // Microraptor: a hop into a gliding dive on all four wings (arms and the
      // feathered legs spread), landing on the victim, then two raking claws.
      S = 1.9;
      const LAND = .82, R1 = 1.12, R2 = 1.44;
      const air = .6;
      const glide = keys([[0, 0], [.3, 0], [.42, 1], [.72, 1], [LAND, .3], [1.6, 0], [S, 0]]);
      const hipY = keys([[0, 0], [.28, -.14 * H], [.34, -.08 * H, "in"], [.5, air * H, "out"], [.7, .25 * H], [LAND, .08 * H, "in"], [.9, .02 * H], [R1, .05 * H], [R2, .03 * H], [1.7, .04 * H], [1.8, -.03 * H], [S, 0]]);
      const spine = keys([[0, 0], [.28, .12], [.5, .2], [.72, .28], [LAND, .1], [R1, .22], [R2, .3, "in"], [1.6, .12], [S, 0]]);
      const n1 = keys([[0, 0], [.28, -.12], [.6, -.2], [LAND, 0], [R1, .15], [R2, .28, "in"], [1.62, .08], [S, 0]]);
      const head = keys([[0, 0], [.28, .08], [.6, -.05], [LAND, .1], [R1, .2], [R2, .26, "in"], [1.62, .06], [S, 0]]);
      const jaw = keys([[0, .02], [.25, .25], [.6, .1], [LAND, .3], [R1, 0, "in"], [1.3, .4], [R2, 0, "in"], [1.55, .05], [S, .02]]);
      const airborne = (t: number) => ss(.34, .44, t) * (1 - ss(.7, LAND, t));
      // In the glide the legs trail back and spread their feathers; then reach forward onto the victim.
      const fz = keys([[0, 0], [.34, 0], [.45, -.45 * H], [.66, -.4 * H], [LAND, .45 * H, "out"], [1.66, .45 * H], [1.82, 0], [S, 0]]);
      const fy = keys([[0, 0], [.34, 0], [.45, .3 * H], [.66, .3 * H], [LAND, .12 * H, "in"], [1.66, .12 * H], [1.74, .08 * H], [1.82, 0, "in"], [S, 0]]);
      const fa = keys([[0, 0], [.4, -.6], [.66, -.6], [LAND, .2, "in"], [1.66, .2], [1.82, 0], [S, 0]]);
      const rake = (t: number, at: number) => bump(at - .14, at + .08, t);
      const tx = keys([[0, 0], [.28, .1], [.5, -.06], [LAND, -.12], [R2, -.1], [1.7, .05], [S, 0]]);
      const ty = keys([[0, 0], [R1, .05], [R2, -.05], [S, 0]]);
      impact = R2;
      beats.push({ t: LAND, kind: "land" }, { t: LAND + .04, kind: "pin" }, { t: R1, kind: "claw" }, { t: R2, kind: "claw" });
      data.pin = { from: LAND, to: 1.66, bone: "ToeL" };
      data.reach = 2 * H;
      data.travel = { from: .34, to: LAND, dist: 1.5 * H };
      dense(.28, .9);
      dense(1, 1.6, .015);
      pose = (u) => {
        const P: Pose = {};
        const { add, side } = poser(P);
        const t = u * S, dy = hipY(u), g = glide(u);
        P["Hips.position[y]"] = dy;
        add("Spine", "x", spine(u) * .7);
        add("Torso", "x", spine(u) * .3);
        add("Neck1", "x", n1(u));
        add("Head", "x", head(u));
        add("Jaw", "x", jaw(u));
        tailFollow(add, u, tx, ty, .04, R2 / S);
        add("Tail1", "x", .3 * spine(u));
        // Four wings: the arms spread, the feathered legs swing out to the sides.
        spreadWings(side, g);
        side("UpperArm", "x", -.3 * g * wingOpen);
        side("Thigh", "z", .28 * g);
        const base = (d: number): Foot => {
          const v = (t - d) / S;
          return { z: fz(v), y: fy(v) + dy * airborne(t - d), ang: leg.c0 + fa(v), toe: 0 };
        };
        const l = base(0), r = base(.02);
        // Raking: each foot in turn draws up and tears down and back.
        for (const [f, at] of [[r, R1], [l, R2]] as const) {
          const k = rake(t, at), back = bump(at - .02, at + .12, t);
          f.y += .22 * H * k;
          f.z += -.18 * H * back;
          f.ang += .5 * back - .3 * k;
          f.toe = .8 * back;
        }
        legs(add, dy, l, r);
        return P;
      };
    }
    const clip = build("kill", S, uniform(Math.round(S * 24), extra), splay(pose, open), false, impact / S);
    beats.sort((a, b) => a.t - b.t);
    clip.userData = {
      seconds: S, impact,
      hits: beats.filter((b) => b.t < impact && b.kind !== "pin").map((b) => b.t),
      beats, ...data,
    };
    return clip;
  }

  const clips: Record<string, T.AnimationClip> = { idle: idle(), walk: stride(false), run: stride(true), attack: attack(), death: death(), kill: kill() };
  if (stub) clips.roar = roar();
  return clips;
}
