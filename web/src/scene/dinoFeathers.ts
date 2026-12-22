import * as T from "three";

/**
 * Dinosaur feather geometry: feather cards, wings (open and Z-folded), tail
 * fans and fronds, and Microraptor leg feathers. Everything appends into a
 * FeatherSink; the shape builder (dinosaurs.ts) turns the sink into one
 * skinned BufferGeometry with sinkGeometry() and renders it with
 * dinoFeatherMaterial (dinoSkin.ts).
 *
 * Attributes written (see the contract at the top of dinoSkin.ts):
 *   uv       u across the vane 0..1 with the rachis at .5 (u < .5 is the
 *            narrow leading vane of the sprite), v from base 0 to tip 1.
 *            The card outline follows the sprite's vane envelope, so the
 *            transparent margin is cropped and the silhouette is tapered and
 *            asymmetric even before the alpha test.
 *   color    one linear tint per card (the shader darkens the tip toward
 *            palette.featherTip and adds the ±6% value jitter from the phase,
 *            so the card itself never ramps toward `tip`).
 *   flutter  (t along the feather 0..1, phase in radians, unique per feather).
 *   skinIndex/skinWeight  two bones per card: `bones[0]` at the base fading
 *            to `bones[1]` toward the tip by `blend`.
 *
 * Space: bind-pose figure space, +y up, +z toward the head, -z toward the
 * tail, +x = the left side (suffix L).
 */
export type V3 = [number, number, number];

export interface FeatherSink {
  pos: number[];
  uv: number[];
  color: number[];
  flutter: number[];
  skinIndex: number[];
  skinWeight: number[];
  index: number[];
}

export function newFeatherSink(): FeatherSink {
  return { pos: [], uv: [], color: [], flutter: [], skinIndex: [], skinWeight: [], index: [] };
}

/** One indexed, skinned geometry from the sink; normals are computed. */
export function sinkGeometry(s: FeatherSink): T.BufferGeometry {
  const g = new T.BufferGeometry();
  const count = s.pos.length / 3;
  g.setAttribute("position", new T.Float32BufferAttribute(s.pos, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(s.uv, 2));
  g.setAttribute("color", new T.Float32BufferAttribute(s.color, 3));
  g.setAttribute("flutter", new T.Float32BufferAttribute(s.flutter, 2));
  g.setAttribute("skinIndex", new T.Uint16BufferAttribute(s.skinIndex, 4));
  g.setAttribute("skinWeight", new T.Float32BufferAttribute(s.skinWeight, 4));
  g.setIndex(count > 65535 ? new T.Uint32BufferAttribute(s.index, 1) : new T.Uint16BufferAttribute(s.index, 1));
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

// ---------------------------------------------------------------- vectors

type Vec = T.Vector3;
const vec = (p: V3 | Vec): Vec => (p instanceof T.Vector3 ? p.clone() : new T.Vector3(p[0], p[1], p[2]));
const Y = new T.Vector3(0, 1, 0);
const BACK = new T.Vector3(0, 0, -1);

/** `a` with its component along unit `n` removed, normalised; `fallback` if degenerate. */
function reject(a: Vec, n: Vec, fallback: Vec): Vec {
  const r = a.clone().addScaledVector(n, -a.dot(n));
  if (r.lengthSq() < 1e-10) return fallback.clone().addScaledVector(n, -fallback.dot(n)).normalize();
  return r.normalize();
}

/** Rotate `v` about unit `axis` by `angle` (radians). */
function spin(v: Vec, axis: Vec, angle: number): Vec {
  return v.clone().applyAxisAngle(axis, angle);
}

/** Seeded PRNG (mulberry32), 0..1. */
function rng(seed: number) {
  let a = (Math.floor(seed * 9973) ^ 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** ±amount around 1 (or 0 with `centered`). */
const jit = (r: () => number, amount: number) => 1 + amount * (2 * r() - 1);
const sjit = (r: () => number, amount: number) => amount * (2 * r() - 1);
/** Length jitter for flight feathers: ±6%, and one in seven noticeably shorter, so edges are not a comb. */
const ragged = (r: () => number) => jit(r, 0.06) * (r() < 0.14 ? 0.86 + 0.06 * r() : 1);

// ---------------------------------------------------------------- one card

/**
 * Half-width of the sprite's vane in uv units at v (mirrors featherTexture in
 * dinoSkin.ts: 0.47·s^.35·(1-s)^.5, peak normalised to .47, s = (v-.07)/.93).
 */
const SA = 0.35, SB = 0.5;
const SNORM = Math.pow(SA / (SA + SB), SA) * Math.pow(SB / (SA + SB), SB);
/** The widest sprite vane half-width over v in [v0, v1]. */
function vaneSpan(v0: number, v1: number) {
  let m = 0;
  for (let q = 0; q <= 8; q++) m = Math.max(m, vaneHalf(v0 + ((v1 - v0) * q) / 8));
  return m;
}

function vaneHalf(v: number) {
  const s = Math.max(0, Math.min(1, (v - 0.07) / 0.93));
  return (0.47 * Math.pow(s, SA) * Math.pow(1 - s, SB)) / SNORM;
}

export interface FeatherCardOptions {
  /** Where the calamus enters the skin. */
  root: V3;
  /** Shaft direction at the root (need not be unit). */
  dir: V3;
  /** The feather's dorsal side (the card normal before camber/twist). */
  up: V3;
  length: number;
  /** Full card width (u 0..1). The sprite is drawn for about length/4. */
  width: number;
  /** Vane edges drop toward -up by camber·width (default .1). */
  camber?: number;
  /** Shaft curves toward -up by bend·length at the tip, and toward the trailing vane by half that (default .12). */
  bend?: number;
  /** Twist about the shaft at the tip, radians (default .18). */
  twist?: number;
  color: number;
  /** Kept for the API; ignored (the material shades the tip). */
  tip?: number;
  /** [base bone, tip bone]. */
  bones: [number, number];
  /** Weight on bones[1] at the tip (default .5 if the bones differ). */
  blend?: number;
  /** Flutter phase, radians; also seeds the shader's value jitter. Default: from the root. */
  phase?: number;
  /** Put the narrow (leading) vane on +side instead of -side. side = dir × up. */
  flip?: boolean;
  /**
   * [across, along] segments; default [4, 6] = 48 triangles. An odd `across`
   * gives the narrow leading vane one segment fewer than the trailing vane
   * (3 = one + two: the wide vane still curls, for 2·3·along triangles).
   */
  segments?: [number, number];
  /**
   * 0..1: how far this card's outline departs from the sprite's: a blunter or
   * sharper tip and unequal vanes, seeded from the phase (default 0).
   */
  outline?: number;
  /**
   * Expected number of splits in the vane edges (e.g. .6: a split on 60% of
   * cards, 1.3: one, sometimes two). A split is a narrow wedge cut from the
   * margin inward, slanted with the barbs; 3 triangles each. Default 0.
   */
  splits?: number;
  /** Value multiplier on the tint (default 1). */
  shade?: number;
  /** Linear RGB tint, overriding `color` (e.g. the hide colour under a contour feather). */
  rgb?: [number, number, number];
  /** Four-bone skin copied to every vertex, overriding `bones`/`blend` (contour feathers adopt the hide weights). */
  skin?: { index: [number, number, number, number]; weight: [number, number, number, number] };
  /** Scales flutter.x (the shader moves a vertex by flutter.x squared times its amplitude); default 1. */
  flutterScale?: number;
  /** Map the whole sprite (u 0..1 on every row) instead of cropping to the vane outline: for 1-row cards. */
  fullCard?: boolean;
}

const tint = new T.Color();

export function featherCard(s: FeatherSink, o: FeatherCardOptions): void {
  const across = Math.max(2, Math.round(o.segments?.[0] ?? 4));
  const along = Math.max(1, Math.round(o.segments?.[1] ?? 6));
  // Columns: nl on the leading vane, the rachis, nt on the trailing vane.
  const nl = Math.max(1, Math.floor(across / 2)), nt = across - nl;
  const L = o.length, W = o.width;
  if (!(L > 0) || !(W > 0)) return;
  const camber = o.camber ?? 0.1, bend = o.bend ?? 0.12, twist = o.twist ?? 0.18;
  const D = vec(o.dir).normalize();
  const U = reject(vec(o.up), D, Math.abs(D.y) < 0.9 ? Y : BACK);
  const S = new T.Vector3().crossVectors(D, U).normalize(); // trailing (wide) vane side
  if (o.flip) S.negate();
  const root = vec(o.root);
  const [a, b] = o.bones;
  const blend = a === b ? 0 : (o.blend ?? 0.5);
  const phase = o.phase ?? ((root.x * 91.7 + root.y * 47.3 + root.z * 73.1 + L * 13.7) % (Math.PI * 2));
  if (o.rgb) tint.setRGB(o.rgb[0], o.rgb[1], o.rgb[2]);
  else tint.set(o.color);
  tint.multiplyScalar(o.shade ?? 1);
  const fsc = o.flutterScale ?? 1;
  const base = s.pos.length / 3;
  // Per-card outline: tip bluntness and the two vanes' widths, from the phase.
  const vr = rng(phase * 977 + L * 7919 + 3);
  const ol = Math.max(0, Math.min(1, o.outline ?? 0));
  const blunt = ol * sjit(vr, 0.38), gLead = 1 + ol * sjit(vr, 0.16), gTrail = 1 + ol * sjit(vr, 0.12);
  const p = new T.Vector3(), Sx = new T.Vector3(), Ux = new T.Vector3();
  for (let i = 0; i <= along; i++) {
    const t = i / along;
    const env = vaneSpan(Math.max(0, (i - 1) / along), Math.min(1, (i + 1) / along));
    const lead = o.fullCard ? 0.5 : Math.min(0.5, Math.max(0.05, env * 0.72 + 0.03));
    const trail = o.fullCard ? 0.5 : Math.min(0.5, Math.max(0.05, env + 0.03));
    // Geometric width scale per vane (the uv stays put, so the sprite's outline
    // stretches with it): a rounder or sharper tip, unequal vanes.
    const gt = 1 + blunt * T.MathUtils.smoothstep(t, 0.5, 1);
    // Shaft: straight out along D, sagging toward -U and sweeping toward the trailing vane.
    const sag = bend * L * t * t;
    const sx = root.x + D.x * L * t - U.x * sag + S.x * sag * 0.5;
    const sy = root.y + D.y * L * t - U.y * sag + S.y * sag * 0.5;
    const sz = root.z + D.z * L * t - U.z * sag + S.z * sag * 0.5;
    // Twist grows toward the tip.
    const tw = twist * Math.pow(t, 1.5);
    const c = Math.cos(tw), sn = Math.sin(tw);
    Sx.copy(S).multiplyScalar(c).addScaledVector(U, sn);
    Ux.copy(U).multiplyScalar(c).addScaledVector(S, -sn);
    // Camber relaxes a little toward the tip, where the vane flattens.
    const cam = camber * W * (0.65 + 0.35 * Math.sin(Math.PI * Math.min(1, t * 1.4)));
    const wb = blend * (t * t * (3 - 2 * t));
    for (let j = 0; j <= across; j++) {
      const k = j < nl ? (j - nl) / nl : (j - nl) / nt; // -1 leading edge .. +1 trailing edge
      const xu = k < 0 ? k * lead : k * trail; // uv units from the rachis
      const x = xu * W * gt * (k < 0 ? gLead : gTrail);
      // The vane cups around the shaft: a parabola, the narrow leading vane flatter.
      const drop = cam * (xu / 0.47) * (xu / 0.47) * (k < 0 ? 0.75 : 1);
      p.set(sx, sy, sz).addScaledVector(Sx, x).addScaledVector(Ux, -drop);
      s.pos.push(p.x, p.y, p.z);
      s.uv.push(0.5 + xu, t);
      s.color.push(tint.r, tint.g, tint.b);
      s.flutter.push(t * fsc, phase);
      if (o.skin) {
        s.skinIndex.push(...o.skin.index);
        s.skinWeight.push(...o.skin.weight);
      } else if (blend > 0) {
        s.skinIndex.push(a, b, 0, 0);
        s.skinWeight.push(1 - wb, wb, 0, 0);
      } else {
        s.skinIndex.push(a, 0, 0, 0);
        s.skinWeight.push(1, 0, 0, 0);
      }
    }
  }
  const row = across + 1;
  // Splits: pick margin quads (row interval, vane) to cut a wedge into.
  const cuts = new Map<number, { lead: boolean; v: number }>();
  if (!o.fullCard && o.splits && o.splits > 0) {
    const want = Math.floor(o.splits) + (vr() < o.splits % 1 ? 1 : 0);
    for (let tries = 0; cuts.size < want && tries < want * 4; tries++) {
      const lead = vr() < 0.3;
      const v = 0.3 + 0.56 * vr();
      const i = Math.min(along - 1, Math.floor(v * along));
      const t0 = i / along, t1 = (i + 1) / along;
      if (t1 - t0 < 0.12) continue;
      const key = i * 2 + (lead ? 1 : 0);
      if (cuts.has(key)) continue;
      cuts.set(key, { lead, v: Math.min(t1 - 0.045, Math.max(t0 + 0.07, v)) });
    }
  }
  for (let i = 0; i < along; i++)
    for (let j = 0; j < across; j++) {
      const n = base + i * row + j;
      const cut = j === 0 ? cuts.get(i * 2 + 1) : j === across - 1 ? cuts.get(i * 2) : undefined;
      if (cut && cut.lead === (j === 0)) {
        splitQuad(s, n, row, i / along, (i + 1) / along, cut.lead, cut.v, 0.35 + 0.25 * vr(), 0.016 + 0.012 * vr());
        continue;
      }
      // Wound so the face normal points along +U (the dorsal side).
      s.index.push(n, n + 1, n + row, n + 1, n + row + 1, n + row);
    }
}

/** Append a vertex interpolating the sink's vertices a and b (all attributes; skin indices are shared within a card). */
function mixVertex(s: FeatherSink, a: number, b: number, f: number): number {
  const lerpInto = (arr: number[], w: number) => {
    for (let c = 0; c < w; c++) arr.push(arr[a * w + c] + (arr[b * w + c] - arr[a * w + c]) * f);
  };
  lerpInto(s.pos, 3);
  lerpInto(s.uv, 2);
  lerpInto(s.color, 3);
  s.flutter.push(s.flutter[a * 2] + (s.flutter[b * 2] - s.flutter[a * 2]) * f, s.flutter[a * 2 + 1]);
  for (let c = 0; c < 4; c++) s.skinIndex.push(s.skinIndex[a * 4 + c]);
  lerpInto(s.skinWeight, 4);
  return s.pos.length / 3 - 1;
}

/** Move vertex `a` (all attributes) toward vertex `b` by f, in place. */
function mixInto(s: FeatherSink, a: number, b: number, f: number) {
  const mix = (arr: number[], w: number) => {
    for (let c = 0; c < w; c++) arr[a * w + c] += (arr[b * w + c] - arr[a * w + c]) * f;
  };
  mix(s.pos, 3);
  mix(s.uv, 2);
  mix(s.skinWeight, 4);
  s.flutter[a * 2] += (s.flutter[b * 2] - s.flutter[a * 2]) * f;
}

/** Remove the sink's last vertex (it must not be indexed). */
function dropLast(s: FeatherSink) {
  s.pos.length -= 3;
  s.uv.length -= 2;
  s.color.length -= 3;
  s.flutter.length -= 2;
  s.skinIndex.length -= 4;
  s.skinWeight.length -= 4;
}

/**
 * Index one margin quad of a card with a split: a narrow wedge from the
 * outer edge (around v) in to `depth` of the sprite's vane, its point slanted
 * toward the base like the barbs. The quad's corners: c00 = n (row t0), +1
 * along the columns, +row along the shaft. 5 triangles instead of 2.
 */
function splitQuad(s: FeatherSink, n: number, row: number, t0: number, t1: number, lead: boolean, v: number, depth: number, mouth: number) {
  const c00 = n, c10 = n + 1, c01 = n + row, c11 = n + row + 1;
  // Inner (toward the rachis) and outer corners at the two rows.
  const [I0, O0, I1, O1] = lead ? [c10, c00, c11, c01] : [c00, c10, c01, c11];
  const dt = t1 - t0;
  const bA = Math.max(0.04, (v - mouth - t0) / dt), bB = Math.min(0.96, (v + mouth - t0) / dt);
  // The split's point: `depth` in from the sprite's vane edge, back along the barbs (~30° off the shaft).
  const edge = vaneHalf(v) * (lead ? 0.72 : 1) * 0.97;
  const vN = v - 0.43 * depth * edge;
  let bN = (vN - t0) / dt;
  const du = (k: number) => Math.abs(s.uv[k * 2] - 0.5);
  const uIn = du(I0) + (du(I1) - du(I0)) * bN, uOut = du(O0) + (du(O1) - du(O0)) * bN;
  const aN = Math.min(0.85, Math.max(0.12, ((1 - depth) * edge - uIn) / Math.max(1e-4, uOut - uIn)));
  // Keep the five triangles wound one way: the point stays between the rays to the mouth.
  bN = Math.min(1 - aN * (1 - bB) - 0.05, Math.max(bA * aN + 0.05, bN));
  // The mouth on the outer edge, the point inside the quad (bilinear).
  const A = mixVertex(s, O0, O1, bA), B = mixVertex(s, O0, O1, bB);
  const N = mixVertex(s, I0, I1, bN);
  const far = mixVertex(s, O0, O1, bN);
  mixInto(s, N, far, aN);
  dropLast(s); // `far` was only a helper
  const tris = [[I0, O0, A], [I0, A, N], [I0, N, I1], [I1, N, B], [I1, B, O1]];
  for (const [x, y, z] of tris) {
    if (lead) s.index.push(x, z, y);
    else s.index.push(x, y, z);
  }
}

// ---------------------------------------------------------------- wings

export interface WingOptions {
  shoulder: V3;
  elbow: V3;
  wrist: V3;
  fingerTip: V3;
  side: 1 | -1;
  bones: { upper: number; fore: number; hand: number };
  primaries: number;
  secondaries: number;
  /** Longest primary. */
  length: number;
  folded: boolean;
  color: number;
  tip: number;
  seed: number;
  /**
   * Folded only: where the primary tips should lie (over the hip, on the
   * flank). Default: behind the shoulder by 1.4·length, at shoulder height
   * less .05·length, and .12·length outside the shoulder.
   */
  foldTarget?: V3;
  /**
   * Folded only: the body half-width |x| at (y, z) in bind pose, e.g.
   * flankSampler(bodyPositions). Every folded card is then bent row by row
   * to lie just outside the flank (and the thigh bulge), keeping its layer.
   */
  flank?: (y: number, z: number) => number;
}

interface Flight {
  root: Vec;
  dir: Vec;
  up: Vec;
  len: number;
  width: number;
  bones: [number, number];
  blend: number;
  flip: boolean;
}

/** flip so the narrow vane faces `lead`. featherCard puts the wide vane on dir × up. */
function flipFor(dir: Vec, up: Vec, lead: Vec) {
  return new T.Vector3().crossVectors(dir, up).dot(lead) > 0;
}

export function wing(s: FeatherSink, o: WingOptions): void {
  const r = rng(o.seed + o.side * 0.5 + 17);
  const sh = vec(o.shoulder), el = vec(o.elbow), wr = vec(o.wrist), ft = vec(o.fingerTip);
  const out = new T.Vector3(o.side, 0, 0);
  const handV = ft.clone().sub(wr), foreV = wr.clone().sub(el);
  const Hn = handV.lengthSq() > 1e-12 ? handV.clone().normalize() : out.clone();
  const Fn = foreV.lengthSq() > 1e-12 ? foreV.clone().normalize() : out.clone();
  const nP = Math.max(0, Math.round(o.primaries)), nS = Math.max(0, Math.round(o.secondaries));
  const L = o.length;
  const flights: Flight[] = [];
  const prim: Flight[] = [], sec: Flight[] = [];

  if (!o.folded) {
    // ---- open: a spread wing, dorsal surface up.
    const Th = reject(BACK, Hn, Y.clone().negate());
    const Tf = reject(BACK, Fn, Y.clone().negate());
    const upOf = (a: Vec, b: Vec) => {
      const n = new T.Vector3().crossVectors(a, b).normalize();
      return n.y < 0 ? n.negate() : n;
    };
    const fanSpan = (80 - 12) * (Math.PI / 180);
    const spacingMid = nP > 1 ? (0.5 * L * fanSpan) / (nP - 1) : L * 0.2;
    const wP = Math.min(L * 0.3, Math.max(L * 0.17, 2.2 * spacingMid));
    for (let k = 0; k < nP; k++) {
      const f = nP > 1 ? k / (nP - 1) : 0.5; // 0 = outermost
      const rootP = ft.clone().lerp(wr, f * 0.92);
      const phi = (12 + 68 * f) * (Math.PI / 180) + sjit(r, 0.14);
      const dir = Hn.clone().multiplyScalar(Math.cos(phi)).addScaledVector(Th, Math.sin(phi)).normalize();
      const up = upOf(Hn, Th);
      const lenF = 0.86 + 0.14 * Math.sin(Math.PI * Math.min(1, Math.max(0, (f + 0.25) / 0.75)));
      // Stack: each inner primary sits a hair above the next outer one.
      rootP.addScaledVector(up, 0.004 * L * k);
      prim.push({ root: rootP, dir, up, len: L * lenF * ragged(r), width: wP * (0.72 + 0.28 * f), bones: [o.bones.hand, o.bones.fore], blend: 0.15, flip: flipFor(dir, up, Hn) });
    }
    const lenS = L * 0.72;
    const foreLen = foreV.length();
    const wS = Math.min(lenS * 0.34, Math.max(lenS * 0.2, nS > 0 ? (2 * foreLen) / nS : lenS * 0.25));
    for (let j = 0; j < nS; j++) {
      const g = nS > 1 ? j / (nS - 1) : 0.5; // 0 = at the wrist
      const rootS = wr.clone().lerp(el, (j + 0.5) / Math.max(1, nS));
      const psi = (25 - 20 * g) * (Math.PI / 180) + sjit(r, 0.14);
      const dir = Tf.clone().multiplyScalar(Math.cos(psi)).addScaledVector(Fn, Math.sin(psi)).normalize();
      const up = upOf(Fn, Tf);
      rootS.addScaledVector(up, 0.004 * L * (nP + j));
      sec.push({ root: rootS, dir, up, len: lenS * (1 - 0.18 * g) * ragged(r), width: wS, bones: [o.bones.fore, j > nS * 0.7 ? o.bones.upper : o.bones.fore], blend: 0.25, flip: flipFor(dir, up, Fn) });
    }
  } else {
    // ---- folded (rest pose): a Z against the flank, primaries back over the hip.
    const target = o.foldTarget
      ? vec(o.foldTarget)
      : new T.Vector3(sh.x + o.side * 0.12 * L, sh.y - 0.05 * L, sh.z - 1.4 * L);
    const foldDir = (from: Vec, len: number, aim: Vec, pitch: number) => {
      const d = aim.clone().sub(from);
      // Never forward of straight back, never more than ~25° off the horizontal.
      d.z = Math.min(d.z, -Math.abs(d.z) * 0.2 - len * 0.6);
      d.normalize();
      d.y = Math.max(-0.42, Math.min(0.42, d.y));
      // Lie against the flank: only a slight outward splay.
      d.x = o.side * Math.min(0.22, Math.max(0.02, o.side * d.x));
      d.normalize();
      const flat = new T.Vector3(o.side, 0, 0);
      return spin(d, flat, -pitch * o.side).normalize();
    };
    // The folded vanes face out and a little up, so the board camera (above,
    // three-quarter) sees them instead of grazing them edge-on.
    const faceOut = out.clone().addScaledVector(Y, 0.6).normalize();
    const upFold = (dir: Vec) => reject(faceOut, dir, Y);
    // Broad enough that the stacked primaries read as one closed blade, not rods.
    const wP = L * 0.25;
    for (let k = 0; k < nP; k++) {
      const f = nP > 1 ? k / (nP - 1) : 0.5; // 0 = outermost (lies innermost when folded)
      // The hand points forward in the Z, so the bundle roots near the wrist.
      const rootP = wr.clone().lerp(ft, 0.4 * (1 - f));
      const lenF = 0.86 + 0.14 * Math.sin(Math.PI * Math.min(1, Math.max(0, (f + 0.25) / 0.75)));
      const len = L * lenF * ragged(r);
      // A tight bundle: a fan of a few degrees, outer feathers lowest, barely jittered.
      const pitch = (0.5 - f) * 0.1 + sjit(r, 0.035);
      const dir = foldDir(rootP, len, target, pitch);
      const up = upFold(dir);
      rootP.addScaledVector(out, 0.0035 * L * k);
      prim.push({ root: rootP, dir, up, len, width: wP * (0.8 + 0.2 * f), bones: [o.bones.hand, o.bones.fore], blend: 0.35, flip: flipFor(dir, up, Y) });
    }
    const lenS = L * 0.62;
    const wS = lenS * 0.26;
    const outerOff = 0.0035 * L * nP + 0.006 * L;
    for (let j = 0; j < nS; j++) {
      const g = nS > 1 ? j / (nS - 1) : 0.5;
      const rootS = wr.clone().lerp(el, (j + 0.5) / Math.max(1, nS));
      const len = lenS * (1 - 0.2 * g) * ragged(r);
      // Secondaries aim a little higher than the primaries: they cover them.
      const aim = target.clone().add(new T.Vector3(0, 0.03 * L, 0.25 * L));
      const pitch = (g - 0.5) * 0.18 + sjit(r, 0.04);
      const dir = foldDir(rootS, len, aim, pitch);
      const up = upFold(dir);
      rootS.addScaledVector(out, outerOff + 0.003 * L * j);
      sec.push({ root: rootS, dir, up, len, width: wS, bones: [o.bones.fore, o.bones.upper], blend: 0.2, flip: flipFor(dir, up, Y) });
    }
  }
  flights.push(...prim, ...sec);

  // Folded cards follow the flank: each card is pushed out to the body
  // surface plus a gap that grows with its layer (primaries innermost).
  let layer = 0;
  const conformed = (seg: [number, number], build: () => void) => {
    const start = s.pos.length / 3;
    build();
    if (o.folded && o.flank) conform(s, start, seg[0], seg[1], o.side, o.flank, L * (0.02 + 0.0015 * layer));
    layer++;
  };

  // Flight feathers: cupped (one leading + two trailing segments across), with
  // their own outline and the odd split. The camber barely varies, so a
  // stacked feather nests in the cup of the one under it instead of cutting
  // through it.
  const card = (f: Flight, seg: [number, number], camber: number, bend: number, twist: number, splits: number) =>
    featherCard(s, {
      root: f.root.toArray() as V3, dir: f.dir.toArray() as V3, up: f.up.toArray() as V3,
      length: f.len, width: f.width * jit(r, 0.14), camber: camber * jit(r, 0.08), bend: bend * jit(r, 0.3), twist: twist + sjit(r, 0.06), color: o.color,
      bones: f.bones, blend: f.blend, phase: r() * Math.PI * 2, flip: f.flip,
      segments: seg, shade: jit(r, 0.03), outline: 0.5, splits,
    });
  for (const f of prim) conformed([3, 4], () => card(f, [3, 4], 0.28, 0.12, o.folded ? 0.06 : 0.2, 0.25));
  for (const f of sec) conformed([3, 3], () => card(f, [3, 3], 0.28, 0.1, 0.08, 0.25));

  // ---- coverts: rows over the flight-feather bases, along hand and forearm,
  // in order from the finger tip to the elbow, so no join shows.
  const chain = [...prim, ...sec];
  if (chain.length === 0) return;
  const at = (q: number): Flight => {
    const i = Math.max(0, Math.min(chain.length - 1, Math.floor(q)));
    const j = Math.min(chain.length - 1, i + 1);
    const f = Math.min(1, Math.max(0, q - i));
    const A = chain[i], B = chain[j];
    return {
      root: A.root.clone().lerp(B.root, f),
      dir: A.dir.clone().lerp(B.dir, f).normalize(),
      up: A.up.clone().lerp(B.up, f).normalize(),
      len: A.len + (B.len - A.len) * f,
      width: A.width + (B.width - A.width) * f,
      bones: f < 0.5 ? A.bones : B.bones,
      blend: 0,
      flip: f < 0.5 ? A.flip : B.flip,
    };
  };
  const rows = [
    { n: Math.ceil(chain.length / 2), len: 0.46, lift: 0.014, back: 0.04, seg: [3, 2] as [number, number], splits: 0 },
    { n: Math.ceil(chain.length / 3), len: 0.3, lift: 0.024, back: 0.07, seg: [3, 2] as [number, number], splits: 0 },
    { n: Math.ceil(chain.length / 4), len: 0.18, lift: 0.032, back: 0.1, seg: [2, 2] as [number, number], splits: 0 },
  ];
  const lift = o.folded ? out : null;
  for (const row of rows)
    for (let c = 0; c < row.n; c++) {
      const q = ((c + 0.5) / row.n) * (chain.length - 1);
      const f = at(q);
      const len = f.len * row.len * jit(r, 0.16);
      const n = lift ?? f.up;
      // Shingled within the row too: each covert a hair over the next one toward
      // the hand (as the flight feathers stack), so neighbours never cut through.
      const stack = row.lift + (o.folded ? 0.0035 * nP + 0.003 * nS : 0) + 0.0016 * c;
      const root = f.root.clone().addScaledVector(f.dir, -row.back * f.len * jit(r, 0.25)).addScaledVector(n, stack * L);
      conformed(row.seg, () => featherCard(s, {
        root: root.toArray() as V3, dir: spin(f.dir, f.up, sjit(r, 0.06)).toArray() as V3, up: f.up.toArray() as V3,
        length: len, width: Math.max(f.width * 0.5, len * 0.36) * jit(r, 0.12), camber: 0.3 * jit(r, 0.1), bend: 0.12 * jit(r, 0.3), twist: sjit(r, 0.1),
        color: o.color, bones: [f.bones[0], f.bones[0]], phase: r() * Math.PI * 2, flip: f.flip,
        segments: row.seg, shade: jit(r, 0.03) * 0.97, outline: 0.5, splits: row.splits,
      }));
    }

  // ---- a few short feathers off the upper arm (scapular/marginal) to hide the shoulder joint.
  const upperV = el.clone().sub(sh);
  const nU = o.folded ? Math.max(3, Math.round((nP + nS) / 5)) : Math.max(2, Math.round((nP + nS) / 8));
  const Un = upperV.lengthSq() > 1e-12 ? upperV.clone().normalize() : Y.clone().negate();
  for (let u = 0; u < nU; u++) {
    const root = sh.clone().lerp(el, (u + 0.5) / nU);
    const dir = o.folded
      ? reject(BACK.clone().add(new T.Vector3(0, -0.25, 0)), Un, BACK)
      : reject(BACK, Un, BACK);
    // Never up over the back line: they lie back and a little down.
    if (o.folded && dir.y > -0.12) { dir.y = -0.12; dir.normalize(); }
    // ...and never in toward the spine: they follow the flank, a little outward.
    if (o.folded && dir.x * o.side < 0.08) { dir.x = 0.08 * o.side; dir.normalize(); }
    const up = o.folded ? reject(out, dir, Y) : reject(Y, dir, out);
    root.addScaledVector(up, 0.01 * L);
    const len = L * (o.folded ? 0.4 : 0.28) * jit(r, 0.12);
    conformed([3, 2], () => featherCard(s, {
      root: root.toArray() as V3, dir: dir.toArray() as V3, up: up.toArray() as V3,
      length: len, width: len * 0.34 * jit(r, 0.14), camber: 0.28 * jit(r, 0.12), bend: 0.15 * jit(r, 0.4), twist: 0, color: o.color,
      bones: [o.bones.upper, o.bones.upper], phase: r() * Math.PI * 2, flip: flipFor(dir, up, Y),
      segments: [3, 2], shade: jit(r, 0.03) * 0.97, outline: 0.9,
    }));
  }
}

/**
 * Bend one card (vertices from `start`, laid out as featherCard writes them)
 * so every row clears the flank by `gap`: each row moves outward by its
 * largest deficit, limited so the shaft never kinks (slope ≤ .6).
 */
function conform(s: FeatherSink, start: number, across: number, along: number, side: 1 | -1, flank: (y: number, z: number) => number, gap: number) {
  const row = across + 1;
  const shift: number[] = [];
  for (let i = 0; i <= along; i++) {
    let need = 0;
    for (let j = 0; j <= across; j++) {
      const v = (start + i * row + j) * 3;
      const w = flank(s.pos[v + 1], s.pos[v + 2]);
      if (w > 0) need = Math.max(need, w + gap - side * s.pos[v]);
    }
    shift.push(need);
  }
  // Rows are roughly evenly spaced along the shaft: estimate the step.
  const a = start * 3, b = (start + along * row) * 3;
  const step = Math.hypot(s.pos[b] - s.pos[a], s.pos[b + 1] - s.pos[a + 1], s.pos[b + 2] - s.pos[a + 2]) / along;
  for (let i = 1; i <= along; i++) shift[i] = Math.max(shift[i], shift[i - 1] - 0.6 * step);
  for (let i = along - 1; i >= 0; i--) shift[i] = Math.max(shift[i], shift[i + 1] - 0.6 * step);
  for (let i = 0; i <= along; i++)
    if (shift[i] > 0) for (let j = 0; j <= across; j++) s.pos[(start + i * row + j) * 3] += side * shift[i];
  // Split vertices (appended after the grid) follow their rows, by v.
  for (let k = start + (along + 1) * row; k < s.pos.length / 3; k++) {
    const q = Math.max(0, Math.min(along, s.uv[k * 2 + 1] * along));
    const i = Math.min(along - 1, Math.floor(q));
    s.pos[k * 3] += side * (shift[i] + (shift[i + 1] - shift[i]) * (q - i));
  }
}

/**
 * The body half-width |x| over a (y, z) grid, from bind-pose positions
 * (x, y, z triples), for WingOptions.flank. Cells hold the widest vertex in
 * them and their neighbours; empty cells read 0 (no push).
 */
export function flankSampler(pos: ArrayLike<number>, cell = 0.008): (y: number, z: number) => number {
  const grid = new Map<number, number>();
  const key = (iy: number, iz: number) => iy * 100003 + iz;
  for (let i = 0; i + 2 < pos.length; i += 3) {
    const x = Math.abs(pos[i]);
    const iy = Math.floor(pos[i + 1] / cell), iz = Math.floor(pos[i + 2] / cell);
    const k = key(iy, iz);
    if (!(x <= (grid.get(k) ?? -1))) grid.set(k, x);
  }
  return (y: number, z: number) => {
    const iy = Math.floor(y / cell), iz = Math.floor(z / cell);
    let m = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) m = Math.max(m, grid.get(key(iy + dy, iz + dz)) ?? 0);
    return m;
  };
}

// ---------------------------------------------------------------- tails

export interface TailFeatherOptions {
  /** Tail centreline, base to tip. */
  points: V3[];
  /** One bone per point. */
  bones: number[];
  /** fan-tip: a short fan at the tip (Oviraptor). frond: vaned pairs at about
   *  45° along the given points (Velociraptor: whole tail; Microraptor: pass
   *  the last third). streamers: two long central feathers (Microraptor). */
  style: "fan-tip" | "frond" | "streamers";
  /** Longest feather. */
  length: number;
  color: number;
  tip: number;
  seed: number;
  /** frond: feather length at the first point (default length/2), growing to `length` near the tip. */
  baseLength?: number;
  /** frond: distance along the tail between feathers on one side (default from the width, at most 14 a side). */
  spacing?: number;
  /** Frond card segments [across, along]; default [3, 4], or [3, 3] when dense. */
  segments?: [number, number];
  /** Frond: expected vane splits per card (default .35 on cards with 3+ rows). */
  splits?: number;
  /** Frond: per-card outline variation 0..1 (default .8). */
  outline?: number;
  /** Frond: vane width as a share of length (default .3). */
  width?: number;
}

export function tailFeathers(s: FeatherSink, o: TailFeatherOptions): void {
  const pts = o.points.map((p) => vec(p));
  if (pts.length < 2 || !(o.length > 0)) return;
  const r = rng(o.seed + 101);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const total = cum[cum.length - 1];
  if (!(total > 0)) return;
  const last = pts.length - 1;
  const boneAt = (i: number) => o.bones[Math.max(0, Math.min(o.bones.length - 1, i))] ?? 0;
  /** Point, unit tangent and segment at arc fraction a (0 base .. 1 tip). */
  const sample = (a: number) => {
    const d = Math.max(0, Math.min(1, a)) * total;
    let i = 0;
    while (i < last - 1 && cum[i + 1] < d) i++;
    const seg = cum[i + 1] - cum[i];
    const f = seg > 0 ? (d - cum[i]) / seg : 0;
    const p = pts[i].clone().lerp(pts[i + 1], f);
    const tan = pts[i + 1].clone().sub(pts[i]).normalize();
    return { p, tan, i, f };
  };
  const L = o.length;
  const lateralOf = (tan: Vec) => reject(new T.Vector3().crossVectors(tan, Y), tan, new T.Vector3(1, 0, 0));
  const card = (root: Vec, dir: Vec, up: Vec, len: number, width: number, bones: [number, number], blend: number, extra: Partial<FeatherCardOptions> = {}) =>
    featherCard(s, {
      root: root.toArray() as V3, dir: dir.toArray() as V3, up: up.toArray() as V3, length: len, width,
      color: o.color, bones, blend, phase: r() * Math.PI * 2, shade: jit(r, 0.03), ...extra,
    });

  if (o.style === "streamers") {
    const { p, tan } = sample(1);
    const lat = lateralOf(tan);
    for (const side of [-1, 1]) {
      const dir = spin(tan, Y, side * (0.07 + sjit(r, 0.02))).addScaledVector(Y, 0.04).normalize();
      const root = p.clone().addScaledVector(tan, -0.06 * L).addScaledVector(lat, side * 0.01 * L);
      card(root, dir, reject(Y, dir, lat), L * jit(r, 0.06), L / 8, [boneAt(last), boneAt(last)], 0, {
        camber: 0.22, bend: 0.06, twist: side * 0.12, flip: side > 0 ? false : true, segments: [3, 6], outline: 0.4, splits: 0.3,
      });
    }
    return;
  }

  if (o.style === "fan-tip") {
    const n = 10;
    for (let k = 0; k < n; k++) {
      const e = n > 1 ? (k / (n - 1)) * 2 - 1 : 0; // -1 .. 1 across the fan
      const { p, tan, i } = sample(1 - 0.1 * (1 - Math.abs(e)) - 0.04);
      const lat = lateralOf(tan);
      const ang = e * (32 * Math.PI / 180) + sjit(r, 0.05);
      // Fan in the tail's horizontal plane, slightly raised, outer feathers lower.
      const dir = spin(tan, Y, ang).addScaledVector(Y, 0.18 - 0.12 * Math.abs(e)).normalize();
      const up = reject(Y, dir, lat);
      const len = L * (1 - 0.28 * Math.abs(e)) * ragged(r);
      const root = p.clone().addScaledVector(up, 0.004 * L * (n - Math.abs(k - (n - 1) / 2)));
      card(root, dir, spin(up, dir, -Math.sign(e) * 0.2), len, len * 0.4 * jit(r, 0.1), [boneAt(i), boneAt(last)], 0.4, {
        camber: 0.26 * jit(r, 0.1), bend: 0.1 * jit(r, 0.4), twist: -e * 0.15 + sjit(r, 0.08), flip: e > 0, segments: [3, 4], outline: 0.8, splits: 0.6,
      });
    }
    // Tail coverts: a shorter row shingled over the fan base.
    const nc = 7;
    for (let k = 0; k < nc; k++) {
      const e = (k / (nc - 1)) * 2 - 1;
      const { p, tan, i } = sample(0.84 - 0.05 * (1 - Math.abs(e)));
      const lat = lateralOf(tan);
      const dir = spin(tan, Y, e * 0.5 + sjit(r, 0.08)).addScaledVector(Y, 0.2).normalize();
      const up = reject(Y, dir, lat);
      const len = L * 0.5 * jit(r, 0.12);
      card(p.clone().addScaledVector(up, 0.06 * L), dir, up, len, len * 0.36, [boneAt(i), boneAt(last)], 0.3, {
        camber: 0.3 * jit(r, 0.1), bend: 0.1 * jit(r, 0.4), twist: sjit(r, 0.1), flip: e > 0, segments: [3, 2], outline: 0.9,
      });
    }
    return;
  }

  // frond: pairs at ~45°, lengths growing toward the tip, closed with a terminal tuft.
  const w = o.width ?? 0.3;
  const spacing = o.spacing ?? ((w * L * 0.5) / Math.sin(Math.PI / 4)) * 0.7;
  const perSide = Math.max(2, Math.min(o.spacing ? 48 : 14, Math.round(total / spacing)));
  const base = Math.min(1, Math.max(0.1, (o.baseLength ?? L * 0.5) / L));
  // Cupped cards (one leading + two trailing segments); dense fronds lighter (18 triangles).
  const fseg: [number, number] = o.segments ?? (perSide > 14 ? [3, 3] : [3, 4]);
  for (let k = 0; k < perSide; k++) {
    const a = perSide > 1 ? (k + 0.5) / perSide : 0.5;
    const { p, tan, i } = sample(a);
    const lat = lateralOf(tan);
    const rise = Math.min(1, a / 0.78);
    const lenF = a <= 0.78 ? base + (1 - base) * rise * rise * (3 - 2 * rise) : 1 - 0.32 * ((a - 0.78) / 0.22);
    for (const side of [1, -1]) {
      const ang = (45 - 8 * a) * (Math.PI / 180) * jit(r, 0.06);
      const dir = tan.clone().multiplyScalar(Math.cos(ang)).addScaledVector(lat, side * Math.sin(ang)).addScaledVector(Y, -0.03).normalize();
      // A slight dihedral: the outer vane droops.
      const up = spin(reject(Y, dir, lat), dir, side * 0.08);
      const len = L * lenF * ragged(r);
      // Shingled tipward: each pair lies over the base of the next one.
      const root = p.clone().addScaledVector(Y, 0.002 * L * (perSide - k));
      card(root, dir, up, len, len * w * jit(r, 0.1), [boneAt(i), boneAt(i + 1)], 0.6, {
        camber: 0.16 * jit(r, 0.1), bend: 0.06 * jit(r, 0.4), twist: side * 0.05 + sjit(r, 0.05), flip: flipFor(dir, up, tan.clone().negate()), segments: fseg,
        outline: o.outline ?? 0.8, splits: o.splits ?? (fseg[1] >= 3 ? 0.35 : 0),
      });
    }
  }
  const { p, tan } = sample(1);
  const lat = lateralOf(tan);
  for (let k = -1; k <= 1; k++) {
    const dir = spin(tan, Y, k * 0.22 + sjit(r, 0.04)).addScaledVector(Y, -0.04).normalize();
    const len = L * (k === 0 ? 1 : 0.92) * jit(r, 0.06);
    card(p.clone().addScaledVector(tan, -0.12 * L).addScaledVector(Y, 0.003 * L * (2 - Math.abs(k))), dir, reject(Y, dir, lat), len, len * w, [boneAt(last), boneAt(last)], 0, {
      camber: 0.24, bend: 0.1, twist: k * 0.1, flip: k > 0, segments: [3, 4], outline: Math.min(0.6, o.outline ?? 0.6), splits: o.splits ?? 0.7,
    });
  }
}

// ---------------------------------------------------------------- legs

export interface LegFeatherOptions {
  knee: V3;
  ankle: V3;
  toe: V3;
  side: 1 | -1;
  bones: { shin: number; meta: number };
  /** Total feathers on one leg (about 60% on the metatarsus). */
  count: number;
  /** Longest (metatarsal) feather. */
  length: number;
  color: number;
  tip: number;
  seed: number;
}

/** Microraptor hind wings: long feathers off the metatarsus and shorter ones off the shin, angled back. */
export function legFeathers(s: FeatherSink, o: LegFeatherOptions): void {
  const n = Math.max(0, Math.round(o.count));
  if (n === 0 || !(o.length > 0)) return;
  const r = rng(o.seed + o.side * 0.5 + 211);
  const kn = vec(o.knee), an = vec(o.ankle), to = vec(o.toe);
  const out = new T.Vector3(o.side, 0, 0);
  const L = o.length;
  const nMeta = Math.max(1, Math.ceil(n * 0.6));
  const nShin = n - nMeta;
  const groundY = Math.min(to.y, an.y, kn.y);
  const lay = (a: Vec, b: Vec, count: number, bone: number, lenOf: (f: number) => number, droop: number, stack0: number, f0: number, f1: number) => {
    const bn = b.clone().sub(a);
    const Bn = bn.lengthSq() > 1e-12 ? bn.clone().normalize() : Y.clone().negate();
    for (let k = 0; k < count; k++) {
      const f = count > 1 ? f0 + ((f1 - f0) * k) / (count - 1) : (f0 + f1) / 2;
      const root = a.clone().lerp(b, f);
      const len = lenOf(f) * ragged(r);
      // Back, splayed a little outward, drooping by `droop` (radians, + = down).
      let dir = new T.Vector3(o.side * (0.26 + sjit(r, 0.1)), 0, -1).normalize();
      dir = spin(dir, new T.Vector3(1, 0, 0), -(droop + sjit(r, 0.1)));
      // Keep the tip off the ground.
      const minY = groundY + 0.35 * (root.y - groundY);
      if (root.y + dir.y * len < minY) dir.y = (minY - root.y) / len;
      dir.normalize();
      const up = reject(out, dir, Y);
      root.addScaledVector(out, 0.003 * L * (stack0 + k));
      featherCard(s, {
        root: root.toArray() as V3, dir: dir.toArray() as V3, up: up.toArray() as V3,
        length: len, width: len * 0.26 * jit(r, 0.16), camber: 0.26 * jit(r, 0.1), bend: 0.2 * jit(r, 0.4), twist: 0.14 + sjit(r, 0.1), color: o.color,
        bones: [bone, bone], phase: r() * Math.PI * 2, flip: flipFor(dir, up, Bn.clone().negate()),
        segments: [3, 4], shade: jit(r, 0.03), outline: 0.8, splits: 0.5,
      });
    }
  };
  // Metatarsus: the long ones, from the ankle down (clear of the toes), near horizontal.
  // Swept back and a little up (droop < 0), shortest at the ankle and toe ends,
  // so the tips stay off the ground when the metatarsus tilts in the walk.
  lay(an, to, nMeta, o.bones.meta, (f) => L * (1 - 0.45 * ((f - 0.04) / 0.6)), -0.36, nShin, 0.04, 0.64);
  // Shin: shorter, from the knee down toward the ankle.
  lay(kn, an, nShin, o.bones.shin, (f) => L * (0.42 + 0.22 * f), 0.22, 0, 0.2, 0.9);
}

// ---------------------------------------------------------------- body coat

export interface CoatOptions {
  /** The body's bind-pose positions (x, y, z triples) and triangle index. */
  pos: ArrayLike<number>;
  index: ArrayLike<number>;
  /** The body's skin (4 per vertex); every contour feather copies the weights of the vertex it grows from. */
  skinIndex: ArrayLike<number>;
  skinWeight: ArrayLike<number>;
  /** 0..1 per vertex: where plumage grows and how long (the body's `fuzz`). Below .08 nothing grows. */
  density: ArrayLike<number>;
  /** Only vertices in [start, end) (default: all). */
  range?: [number, number];
  /** About one feather per cell of this size (figure units). */
  spacing: number;
  /** Feather length at density 1. */
  length: number;
  /** Width as a share of length (default .55: contour feathers are broad). */
  width?: number;
  /** Card segments [across, along] (default [2, 1]: 4 triangles, cupped across). */
  segments?: [number, number];
  /** Cap on the number of feathers (default 220). */
  max?: number;
  /**
   * Thin the fuzz shells under the coat: every vertex in range with density
   * at least .08 whose normal does not face down (y > -.35) gets
   * `fuzz[i] *= keep`, so down stays only underneath. Runs after placement.
   */
  thin?: { fuzz: number[]; keep: number };
  /** How many of the anchor vertex's bone influences a card keeps (1..4, default 1: rigid on its main bone). */
  skinBones?: number;
  /** Per-vertex length factor (e.g. shorter on the thighs, where the surface curves away fast); default 1. */
  scaleAt?: (vertex: number) => number;
  /** Angle the feather rises off the skin, radians (default .16). */
  lift?: number;
  /** The way the plumage lies (projected onto the skin); default back and a little down. */
  flow?: V3;
  color: number;
  /**
   * Where cards may grow, given the vertex and its outward unit normal
   * (default: wherever `density` allows). Vertices it rejects also keep
   * their full fuzz under `thin`.
   */
  keep?: (vertex: number, n: T.Vector3) => boolean;
  /** Per-vertex linear tint (e.g. dinoShade of the hide there); overrides `color`. */
  tint?: (vertex: number, p: T.Vector3, n: T.Vector3) => [number, number, number];
  seed: number;
}

/**
 * Contour feathers shingled over the body like roof tiles: small, broad,
 * cupped cards rooted just under the skin, lying back along `flow`, one per
 * `spacing` cell where `density` says plumage grows. Each card takes the
 * hide's own skin weights, so it moves with the skin and never opens a gap.
 * 4 triangles per feather by default.
 */
export function coat(s: FeatherSink, o: CoatOptions): void {
  const r = rng(o.seed + 307);
  const n = Math.floor(o.pos.length / 3);
  const [start, end] = o.range ?? [0, n];
  // Vertex normals from the triangles.
  const nrm = new Float32Array(n * 3);
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), e1 = new T.Vector3(), e2 = new T.Vector3();
  for (let k = 0; k + 2 < o.index.length; k += 3) {
    const i0 = o.index[k], i1 = o.index[k + 1], i2 = o.index[k + 2];
    if (i0 >= n || i1 >= n || i2 >= n) continue;
    a.fromArray(o.pos as number[], i0 * 3); b.fromArray(o.pos as number[], i1 * 3); c.fromArray(o.pos as number[], i2 * 3);
    e1.subVectors(b, a); e2.subVectors(c, a); e1.cross(e2);
    for (const i of [i0, i1, i2]) { nrm[i * 3] += e1.x; nrm[i * 3 + 1] += e1.y; nrm[i * 3 + 2] += e1.z; }
  }
  // Winding may differ from piece to piece (trunk, legs...): per connected
  // piece, flip the normals if most of them point toward its middle.
  {
    const root = new Int32Array(n);
    for (let i = 0; i < n; i++) root[i] = i;
    const find = (i: number): number => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
    for (let k = 0; k + 2 < o.index.length; k += 3) {
      const i0 = o.index[k], i1 = o.index[k + 1], i2 = o.index[k + 2];
      if (i0 >= n || i1 >= n || i2 >= n) continue;
      const r0 = find(i0); root[find(i1)] = r0; root[find(i2)] = r0;
    }
    const mids = new Map<number, number[]>(); // root -> [x, y, z, count, vote]
    for (let i = Math.max(0, start); i < Math.min(n, end); i++) {
      const g = find(i);
      let m = mids.get(g);
      if (!m) mids.set(g, (m = [0, 0, 0, 0, 0]));
      m[0] += o.pos[i * 3]; m[1] += o.pos[i * 3 + 1]; m[2] += o.pos[i * 3 + 2]; m[3]++;
    }
    for (let i = Math.max(0, start); i < Math.min(n, end); i++) {
      const m = mids.get(find(i))!;
      m[4] += Math.sign(nrm[i * 3] * (o.pos[i * 3] - m[0] / m[3]) + nrm[i * 3 + 1] * (o.pos[i * 3 + 1] - m[1] / m[3]) + nrm[i * 3 + 2] * (o.pos[i * 3 + 2] - m[2] / m[3]));
    }
    for (let i = Math.max(0, start); i < Math.min(n, end); i++)
      if (mids.get(find(i))![4] < 0) { nrm[i * 3] = -nrm[i * 3]; nrm[i * 3 + 1] = -nrm[i * 3 + 1]; nrm[i * 3 + 2] = -nrm[i * 3 + 2]; }
  }
  // Candidates in random order, then one per grid cell: an even, irregular scatter.
  const kept = (i: number) => {
    if (!o.keep) return true;
    const l = Math.hypot(nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]);
    return o.keep(i, l > 0 ? new T.Vector3(nrm[i * 3] / l, nrm[i * 3 + 1] / l, nrm[i * 3 + 2] / l) : new T.Vector3());
  };
  const cand: number[] = [];
  for (let i = Math.max(0, start); i < Math.min(n, end); i++) if (o.density[i] >= 0.08 && kept(i)) cand.push(i);
  for (let i = cand.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [cand[i], cand[j]] = [cand[j], cand[i]];
  }
  const cell = o.spacing, taken = new Set<string>(), chosen: number[] = [];
  const max = o.max ?? 220;
  for (const i of cand) {
    const key = `${Math.floor(o.pos[i * 3] / cell)},${Math.floor(o.pos[i * 3 + 1] / cell)},${Math.floor(o.pos[i * 3 + 2] / cell)}`;
    if (taken.has(key)) continue;
    taken.add(key);
    chosen.push(i);
    if (chosen.length >= max) break;
  }
  const flow = o.flow ? vec(o.flow).normalize() : new T.Vector3(0, -0.3, -1).normalize();
  const lift = o.lift ?? 0.16, wr = o.width ?? 0.55;
  const p = new T.Vector3(), nv = new T.Vector3();
  for (const i of chosen) {
    p.fromArray(o.pos as number[], i * 3);
    nv.set(nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]);
    if (nv.lengthSq() < 1e-14) continue;
    nv.normalize();
    // Lie along the flow on the skin, with a little random rotation.
    let along = reject(flow, nv, BACK);
    along = spin(along, nv, sjit(r, 0.08));
    const dir = along.clone().multiplyScalar(Math.cos(lift)).addScaledVector(nv, Math.sin(lift)).normalize();
    const len = o.length * (0.55 + 0.45 * Math.min(1, o.density[i])) * (o.scaleAt ? o.scaleAt(i) : 1) * jit(r, 0.15);
    if (!(len > 0)) continue;
    // Rooted a little under the skin and up-flow, so the base never shows.
    const root = p.clone().addScaledVector(nv, -0.06 * len).addScaledVector(along, -0.2 * len);
    // A card is a small rigid plate: blending many bones over it squashes it
    // where joints bend hard (hip in an attack), so keep only the strongest
    // `skinBones` influences of its anchor vertex, renormalised.
    const si = o.skinIndex, sw = o.skinWeight;
    const inf = [0, 1, 2, 3].map((c) => [si[i * 4 + c], sw[i * 4 + c]] as [number, number]).sort((x, y) => y[1] - x[1]);
    const keepN = Math.max(1, Math.min(4, o.skinBones ?? 1));
    let sum = 0;
    for (let c = 0; c < 4; c++) { if (c >= keepN) inf[c][1] = 0; sum += inf[c][1]; }
    if (!(sum > 0)) { inf[0][1] = 1; sum = 1; }
    const skinIdx = inf.map((x) => x[0]) as [number, number, number, number];
    const skinW = inf.map((x) => x[1] / sum) as [number, number, number, number];
    featherCard(s, {
      root: root.toArray() as V3, dir: dir.toArray() as V3, up: nv.toArray() as V3,
      length: len, width: len * wr * jit(r, 0.12), camber: 0.12 * jit(r, 0.3), bend: 0.08 * jit(r, 0.4), twist: sjit(r, 0.04),
      color: o.color, rgb: o.tint ? o.tint(i, p.clone(), nv.clone()) : undefined, shade: jit(r, 0.04),
      bones: [skinIdx[0], skinIdx[0]], skin: { index: skinIdx, weight: skinW },
      phase: r() * Math.PI * 2, flip: r() < 0.5, segments: o.segments ?? [2, 1], fullCard: (o.segments?.[1] ?? 1) < 2, flutterScale: 0.35,
    });
  }
  if (o.thin)
    for (let i = Math.max(0, start); i < Math.min(n, end); i++) {
      if (o.density[i] < 0.08 || !kept(i)) continue;
      const l = Math.hypot(nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]);
      if (l > 0 && nrm[i * 3 + 1] / l > -0.35) o.thin.fuzz[i] *= o.thin.keep;
    }
}

/** Triangle count of a sink (for budgets and tests). */
export function sinkTriangles(s: FeatherSink): number {
  return s.index.length / 3;
}
