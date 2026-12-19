import { surface } from "./surface";
import { buildFoot, monsterPawLength } from "./anatomy/feet";
import { buildHand } from "./anatomy/hands";
import { placeHand, wristMatrix } from "./anatomy/mount";
import * as T from "three";
import type { Faction, PieceKind } from "../core/types";
import { TONE } from "./anatomy/gradeMonsters";
import { kingHorn, queenHorns, unicornHorn, type Swept } from "./anatomy/monsterHorns";
import { queenWing } from "./anatomy/monsterWings";

import type { Tools } from "./templar";
type Point = [number, number, number];

/** The ossuary court. Each moving part bakes into the same five joints as the other armies. */
export function monsters(
  side: Faction,
  rank: PieceKind,
  { add: put, joint }: Tools,
) {
  // Every part is tagged with what it is made of (anatomy/gradeMonsters
  // grades hide, bone, horn, cloth and rope differently) and, for swept
  // parts, where each vertex sits along and around the sweep (root to tip).
  let tone: number = TONE.skin;
  // Signed travel in sculpt space. Each tooth moves as a unit with its socket.
  let toothTravel = 0;
  let lane: ((i: number) => [number, number]) | null = null;
  // Parts pinned to the chest whatever their height (armyRig): 1 rigidly,
  // above 1 a wing flexing on its own bone by the excess.
  let pin: ((v: T.Vector3) => number) | null = null;
  const add = (g: T.BufferGeometry, c: number, x: number, y: number, z: number, tilt = 0) => {
    const n = g.getAttribute("position").count;
    const run = new Float32Array(n * 2);
    if (lane) for (let i = 0; i < n; i++) run.set(lane(i), 2 * i);
    g.setAttribute("tone", new T.BufferAttribute(new Float32Array(n).fill(tone), 1));
    g.setAttribute("lane", new T.BufferAttribute(run, 2));
    const pinned = new Float32Array(n);
    if (pin) {
      const p = g.getAttribute("position"), v = new T.Vector3();
      for (let i = 0; i < n; i++) pinned[i] = pin(v.fromBufferAttribute(p, i));
    }
    g.setAttribute("pin", new T.BufferAttribute(pinned, 1));
    // Skin the chest and upper arm through the same shoulder envelope.
    // Sample in sculpt coordinates before the rank-specific hunch and lean.
    const shoulderBlend = new Float32Array(n);
    if (g.userData.shoulderSkin) {
      const p = g.getAttribute("position"), smooth = T.MathUtils.smoothstep;
      const index = g.index!;
      // Weight along the skin, not across the narrow air gap between
      // flank and arm. Seed the forearms and trunk in the spread pose.
      const free = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const px = Math.abs(p.getX(i)), py = p.getY(i);
        const away = px - shoulder;
        const elbow = smooth(away, 0.025, 0.049);
        const cap = smooth(away, -0.036, 0.099) * (1 - smooth(py, 0.69, 0.846));
        shoulderBlend[i] = T.MathUtils.lerp(elbow, cap, smooth(py, 0.59, 0.744));
        if (py > 0.566 && py < 0.837 && away > -0.061) free[i] = 1;
      }
      const sum = new Float32Array(n), degree = new Uint16Array(n);
      const edges: number[] = [];
      for (let k = 0; k < index.count; k += 3) {
        for (let j = 0; j < 3; j++) {
          const i = index.getX(k + j);
          if (!free[i]) continue;
          degree[i]++;
          edges.push(i, index.getX(k + (j + 1) % 3));
        }
      }
      for (let pass = 0; pass < 36; pass++) {
        sum.fill(0);
        for (let e = 0; e < edges.length; e += 2) sum[edges[e]] += shoulderBlend[edges[e + 1]];
        for (let i = 0; i < n; i++) if (degree[i]) shoulderBlend[i] = sum[i] / degree[i];
      }
      for (let i = 0; i < n; i++) {
        const px = p.getX(i), w = smooth(shoulderBlend[i], 0.08, 0.92);
        shoulderBlend[i] = w;
        p.setX(i, px - Math.sign(px) * armSpread(p.getY(i)) * w);
      }
    }
    g.setAttribute("shoulderBlend", new T.BufferAttribute(shoulderBlend, 1));
    if (rook && !g.hasAttribute("bite"))
      g.setAttribute("bite", new T.BufferAttribute(new Float32Array(n).fill(toothTravel), 1));
    put(g, c, x, y, z, tilt);
  };
  function as<R>(role: number, draw: () => R): R {
    const was = tone;
    tone = role;
    try {
      return draw();
    } finally {
      tone = was;
    }
  }
  // Claws run root to tip away from the middle of the hand or foot.
  function addClaws(parts: { geometry: T.BufferGeometry; role: string }[], talon: number, flesh: number) {
    const mid = new T.Vector3(), v = new T.Vector3();
    let n = 0;
    for (const part of parts) {
      if (part.role === "talon") continue;
      const p = part.geometry.getAttribute("position");
      for (let i = 0; i < p.count; i++, n++) mid.add(v.fromBufferAttribute(p, i));
    }
    mid.divideScalar(Math.max(1, n));
    for (const part of parts) {
      if (part.role !== "talon") {
        add(part.geometry, flesh, 0, 0, 0);
        continue;
      }
      const p = part.geometry.getAttribute("position");
      const d = Array.from({ length: p.count }, (_, i) => v.fromBufferAttribute(p, i).distanceTo(mid));
      const lo = Math.min(...d), hi = Math.max(...d);
      lane = (i) => [(d[i] - lo) / Math.max(1e-4, hi - lo), 0];
      as(TONE.talon, () => add(part.geometry, talon, 0, 0, 0));
      lane = null;
    }
  }
  const light = side === "w",
    king = rank === "k",
    queen = rank === "q",
    rook = rank === "r";
  const bishop = rank === "b",
    knight = rank === "n",
    pawn = rank === "p";
  const cloth = light ? 0xf1e8d2 : 0x23232a,
    lining = light ? 0xb3ac99 : 0x41414a;
  const skin = light ? 0x827878 : 0x574e53,
    muscle = light ? 0x574e46 : 0x362b29;
  const bone = 0xd5bd94,
    antler = 0x9d815c,
    hollow = 0x0d0d10,
    leather = 0x473328;

  const breadth = rook ? 0.275 : queen ? 0.172 : bishop ? 0.164 : king ? 0.225 : 0.205;
  const armSpread = (y: number) => 0.113 * (1 - T.MathUtils.smoothstep(y, 0.54, 0.749));
  const shoulder = breadth + (rook ? 0.008 : 0.007);
  const oval = (
    c: number,
    x: number,
    y: number,
    z: number,
    rx: number,
    ry: number,
    rz: number,
    tilt = 0,
  ) => add(new T.SphereGeometry(1, 14, 9).scale(rx, ry, rz), c, x, y, z, tilt);

  // Resample a spine and let it writhe: an S-bend that grows toward the tip,
  // out of phase in x and z, so tentacles hang like flesh rather than rods.
  function writhe(points: Point[], phase: number, amp: number): Point[] {
    const path = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)));
    return Array.from({ length: 13 }, (_, k) => {
      const u = k / 12,
        p = path.getPointAt(u),
        grow = u * u * (3 - 2 * u);
      return [
        p.x + amp * grow * Math.sin(2.6 * Math.PI * u + phase),
        p.y + 0.35 * amp * grow * Math.sin(1.9 * Math.PI * u + phase * 1.7),
        p.z + 0.8 * amp * grow * Math.cos(2.1 * Math.PI * u + phase * 0.6),
      ] as Point;
    });
  }
  // Sweep a taper along a curved spine. Ridges tighten as the horn narrows.
  function thorn(c: number, r: number, points: Point[], ribbed = false) {
    const path = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)));
    const soft = tone === TONE.tendril;
    const steps = soft ? 48 : ribbed ? 26 : 6,
      sides = soft ? 16 : ribbed ? 10 : 6;
    const basis = path.computeFrenetFrames(steps, false);
    // Orient the feeding surface toward the viewer at the root, then
    // follow the spine's transported frame through every curl.
    const start = soft ? Math.atan2(basis.binormals[3].z, basis.normals[3].z) : 0;
    const verts: number[] = [],
      indices: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps,
        p = path.getPointAt(t);
      const radius =
        r *
        (0.012 + Math.pow(1 - t, soft ? 0.63 : 0.78)) *
        (tone === TONE.tendril ? 1 - 0.09 * Math.sin(47 * t + 4 * t * t) ** 4
          : ribbed && i % 2 === 1 ? 0.88 : 1);
      for (let j = 0; j < sides; j++) {
        const a = start + (j * 2 * Math.PI) / sides + 0.65 * t;
        // A raised lip and recessed centre every six rings. These are
        // vertices of the tentacle itself, so the suckers never detach.
        const edge = Math.hypot(Math.min(j, sides - j), (i % 6) - 3);
        const cup = soft && i > 5 && i < 42
          ? edge === 0 ? -0.22 : edge < 1.5 ? 0.24 : 0
          : 0;
        const v = p
          .clone()
          .addScaledVector(basis.normals[i], radius * (1 + cup) * Math.cos(a))
          .addScaledVector(basis.binormals[i], radius * (0.87 + cup) * Math.sin(a));
        verts.push(v.x, v.y, v.z);
        if (i) {
          const a = (i - 1) * sides + j,
            b = (i - 1) * sides + ((j + 1) % sides);
          indices.push(a, b, a + sides, b, b + sides, a + sides);
        }
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(verts, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    lane = (i) => [Math.floor(i / sides) / steps, (i % sides) / sides];
    add(g, c, 0, 0, 0);
    lane = null;
  }

  // Torn cloth follows the waist rather than intersecting the front of the legs.
  const stag = bishop,
    brute = rook,
    maw = pawn || knight,
    heavyClaws = maw || bishop;
  const w = brute
    ? 0.254
    : stag
      ? 0.145
      : queen
        ? 0.175
        : knight
          ? 0.233
          : 0.206;
  const hide = light ? 0x9c8f82 : 0x736a68;
  const skull = 0xb4a48a;
  const surfaceColor = brute || stag ? skull : hide;
  // The brute's belly maw: centre height, half width and height, and the
  // front of the belly at height y (at the midline, before the stoop).
  const belly = {
    y: 0.619,
    w: 0.066,
    h: 0.104,
    front: (y: number) => 0.121 + 0.19 * T.MathUtils.clamp(y - 0.53, 0, 0.14),
  };
  // Let the shaman's bones show through thinner hide. The rook carries
  // more of his mass across the shoulders, the queen at the wing roots.
  const build = brute ? 1.23 : stag ? 0.81 : queen ? 0.94 : 1;
  // A pitched ribcage flows into the trapezius and narrow waist.
  const chest = surface(
      rank + "chest",
      [0, 0.646, 0],
      [1.04, 0.91, 0.72],
      72,
      (fill, cut) => {
        fill(0, 0.442, 0, 0.14, 0.142, 0.106, 0.044);
        fill(0, 0.556, 0.006, 0.113, 0.214, 0.108, 0.044);
        fill(0, 0.709, -0.01, w, 0.179, 0.157, 0.067);
        fill(0, 0.812, 0.026, 0.108, 0.158, 0.127, 0.058);
        fill(0, 0.738, -0.071, w * 0.77, 0.187, 0.116, 0.04);
        // The lumbar fascia bridges the pelvis and lower ribs.
        fill(0, 0.579, -0.074, 0.102, 0.153, 0.071, 0.033);
        fill(0, 0.836, -0.048, 0.09, 0.114, 0.095, 0.035);
        for (const d of [-1, 1]) {
          fill(
            w * 0.47 * d,
            0.738,
            0.098,
            w * 0.53,
            stag ? 0.067 : 0.077,
            0.065 * build,
            0.031,
            d * 0.28,
          );
          fill(
            w * 0.69 * d,
            0.799,
            -0.025,
            w * 0.63,
            brute ? 0.103 : 0.081,
            0.132,
            0.054,
            -d * 0.46,
          );
          fill(w * 0.86 * d, 0.746, 0.01, 0.082, 0.103, 0.114, 0.029);
          // One continuous deltoid rising from the chest and scapula.
          const cap = brute ? 1.28 : stag ? 1.14 : 1;
          fill(d * (shoulder - 0.008), 0.762, 0, 0.089 * cap, 0.101 * cap, 0.104 * cap, 0.034, d * 0.24);
          fill(d * (shoulder - 0.039), 0.783, -0.076, 0.081 * cap, 0.072 * cap, 0.067 * cap, 0.032, -d * 0.3);
          fill(d * (shoulder - 0.047), 0.76, 0.077, 0.074 * cap, 0.056 * cap, 0.056 * cap, 0.028, -d * 0.34);
          // Build both arms directly into the ribcage field. The whole
          // shoulder, elbow and wrist now share one watertight skin.
          const r = brute ? 1.29 : 1;
          // The shaman's lanky build (armyFigures) narrows him across, arms
          // and all: sculpt them thicker so they keep some meat.
          const across = stag ? 1.22 : 1, deep = stag ? 1.06 : 1;
          const arm = (y: number, z: number, rx: number, ry: number, rz: number, offset = 0) => {
            const slope = (armSpread(y - 0.02) - armSpread(y + 0.02)) / 0.04;
            fill(d * (shoulder + armSpread(y) + offset), y, z, rx * r * across, ry * Math.hypot(1, slope),
              rz * r * deep, 0.017, d * Math.atan(slope));
          };
          arm(0.674, 0, 0.053, 0.103, 0.055);
          arm(0.646, 0.034 * r, 0.048, 0.07, 0.047);
          arm(0.663, -0.03 * r, 0.052, 0.084, 0.049);
          arm(0.575, 0, 0.05, 0.067, 0.052);
          arm(0.566, -0.036 * r, 0.025, 0.034, 0.024);
          arm(0.521, 0.034, 0.051, 0.069, 0.05, 0.012);
          arm(0.505, 0.048, 0.044, 0.061, 0.046, -0.009);
          arm(0.458, 0.074, 0.04, 0.062, 0.042);
          arm(0.404, 0.106, heavyClaws ? 0.037 : 0.031, 0.053, heavyClaws ? 0.041 : 0.037);
          if (heavyClaws) arm(0.369, 0.123, 0.029, 0.038, 0.034);
          // Wiry muscle over the long bones, a little uneven side to side:
          // the biceps peaking above the elbow, the long head of the triceps
          // down the back, the hooked point of the elbow, the forearm swelling
          // high (brachioradialis outside, flexors inside) and drawing down
          // into cords at the wrist.
          const lop = 1 + 0.06 * d;
          arm(0.618, 0.042 * r, 0.036 * lop, 0.056, 0.032 * lop, 0.004);
          arm(0.648, -0.04 * r, 0.04, 0.068, 0.03 * lop, 0.006);
          arm(0.556, -0.032 * r, 0.02, 0.024, 0.021, 0.004);
          arm(0.518, 0.04, 0.042 * lop, 0.05, 0.04, 0.02);
          arm(0.492, 0.062, 0.036, 0.05, 0.036 * lop, -0.016);
          arm(0.44, 0.09, 0.024, 0.04, 0.03, 0.014);
          arm(0.43, 0.094, 0.022, 0.04, 0.03, -0.016);
          // The outer head of the deltoid tapers down the humerus.
          // Its front and back edges wrap the biceps and triceps.
          fill(d * (shoulder + 0.042 * cap), 0.724, -0.003, 0.049 * cap, 0.099, 0.077 * cap, 0.022, d * 0.07);
          fill(d * (shoulder + 0.012), 0.724, 0.042 * cap, 0.059 * cap, 0.075, 0.05 * cap, 0.021, d * 0.32);
          if (brute) {
            // Trapezius to neck, tapering lats, a deeper abdominal wall.
            fill(d * 0.145, 0.843, -0.053, 0.182, 0.093, 0.116, 0.046, -d * 0.39);
            fill(d * 0.123, 0.638, -0.058, 0.089, 0.161, 0.124, 0.044, -d * 0.45);
            fill(d * 0.082, 0.603, 0.024, 0.078, 0.136, 0.107, 0.036, -d * 0.26);
            fill(d * 0.111, 0.76, 0.122, 0.123, 0.079, 0.072, 0.039, d * 0.21);
          }
          // Taper the obliques into the pelvis. The rook's lower ribs
          // sweep around the mouth and the bishop carries external ribs.
          const flank = brute ? 0.123 : stag ? 0.082 : 0.099;
          fill(d * flank, 0.585, 0.056, 0.047, 0.121, 0.061, 0.026, -d * 0.34);
          if (!stag) for (let i = 0; i < 3; i++) {
            const u = i * 0.037;
            fill(d * (w * 0.59 - u * 0.41), 0.681 - u, 0.103 - 0.17 * u,
              w * 0.32, 0.019, 0.029, 0.017, d * 0.57);
          }
          if (!brute) for (let i = 0; i < 3; i++) {
            const taper = 1 - 0.085 * i;
            fill(d * 0.042 * taper, 0.642 - i * 0.052, 0.114 - i * 0.005,
              0.044 * taper, 0.036, stag ? 0.022 : 0.032, 0.019, -d * 0.14);
          }
          fill(d * 0.077, 0.828, 0.071, 0.02, 0.102, 0.024, 0.014, d * 0.44);
          // Broad scapular plane and its oblique upper ridge. The blade
          // narrows toward its lower point, inside the sweep of the lat.
          const blade = w * (queen ? 0.52 : 0.46);
          fill(d * blade, 0.747, -0.133, w * 0.36, 0.093, 0.06 * build, 0.031, -d * 0.38);
          fill(d * blade, 0.793, -0.159, w * 0.4, 0.027, 0.043 * build, 0.019, d * 0.32);
          fill(d * w * 0.36, 0.708, -0.154, w * 0.21, 0.059, 0.04 * build, 0.019, -d * 0.42);
          // Latissimus and obliques overlap from armpit to waist.
          fill(d * w * 0.57, 0.646, -0.081, w * 0.36, 0.14, 0.079 * build, 0.035, -d * 0.45);
          fill(d * w * 0.57, 0.679, -0.115, w * 0.29, 0.072, 0.052 * build, 0.022, -d * 0.68);
          fill(d * 0.082, 0.547, -0.063, 0.051, 0.095, 0.057, 0.023, -d * 0.22);
          // Two low columns merge into the sloping tendons of the nape.
          fill(d * 0.037, 0.588, -0.107, 0.034, 0.131, 0.048, 0.023, -d * 0.09);
          fill(d * 0.044, 0.756, -0.134, 0.039, 0.139, 0.064, 0.023, -d * 0.09);
          fill(d * w * 0.39, 0.841, -0.084, w * 0.61, 0.051, 0.07 * build, 0.028, -d * 0.42);
          // Neck: a cord from behind the jaw down to the collarbone notch.
          fill(d * 0.045, 0.892, 0.035, 0.022, 0.06, 0.026, 0.02, d * 0.35);
          // Collarbones and serratus fingers along the ribs.
          fill(d * w * 0.42, 0.835, 0.075, w * 0.4, 0.012, 0.014, 0.012, -d * 0.08);
          for (let i = 0; i < 3; i++)
            fill(d * w * 0.8, 0.7 - i * 0.034, 0.045, 0.028, 0.011, 0.024, 0.01, -d * 0.45);
          // Obliques over the hips.
          fill(d * 0.098, 0.5, 0.03, 0.045, 0.075, 0.07, 0.03, d * 0.2);
        }
        // The sternum joins the two chest planes above the softer abdomen.
        fill(0, 0.753, 0.106, 0.053, 0.084, brute ? 0.066 : 0.046, 0.024);
        // The brute's second mouth: a vertical slit down the belly, sunk into
        // the hide with a thick rolled lip all round it, like the pawn's.
        if (brute) {
          for (let i = 0; i < 38; i++) {
            const a = (i / 38) * 2 * Math.PI, y = belly.y + belly.h * Math.sin(a);
            const roll = 0.018 + 0.003 * Math.cos(8 * a + 0.3);
            fill(belly.w * Math.cos(a), y, belly.front(y) + 0.012, roll, 0.024, roll, 0.012);
          }
          cut(0, belly.y, belly.front(belly.y) + 0.022, belly.w - 0.006, belly.h - 0.006, 0.084, 0.009);
        }
      },
    );
  const closeAt = (y: number) => 0.055 * Math.sqrt(Math.max(0, 1 - ((y - belly.y) / belly.h) ** 2));
  if (brute) {
    const p = chest.getAttribute("position"), travel = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const falloff = T.MathUtils.smoothstep(z, 0.068, 0.122) * (1 - T.MathUtils.smoothstep(Math.abs(x), 0.074, 0.16));
      travel[i] = -Math.sign(x) * Math.min(Math.abs(x) * 0.95, closeAt(y)) * falloff;
    }
    chest.setAttribute("bite", new T.BufferAttribute(travel, 1));
  }
  // Sculpt shallow vertebrae into the continuous skin before the pose
  // bends it. Reuse the skin's unused lane for back coverage and height.
  const back = chest.getAttribute("position");
  const smooth = T.MathUtils.smoothstep;
  const coverage = (i: number) =>
    smooth(-back.getZ(i), 0.055, 0.127) * smooth(back.getY(i), 0.43, 0.51)
    * (1 - smooth(back.getY(i), 0.87, 0.96))
    * (1 - smooth(Math.abs(back.getX(i)), w * 0.77, w * 1.17));
  for (let i = 0; i < back.count; i++) {
    const mask = coverage(i);
    if (!mask) continue;
    const x = Math.abs(back.getX(i)), y = back.getY(i);
    const channel = 0.01 * Math.exp(-((x / 0.029) ** 2));
    const spine = Math.exp(-((x / 0.021) ** 2)) * smooth(y, 0.51, 0.68);
    const knob = (0.5 + 0.5 * Math.cos(105 * (y - 0.72))) ** 1.5;
    back.setZ(i, back.getZ(i) + mask * (channel - spine * (0.006 + 0.011 * knob) / build));
  }
  chest.computeVertexNormals();
  chest.userData.shoulderSkin = "chest";
  lane = i => [coverage(i), back.getY(i)];
  add(chest, hide, 0, 0, 0);
  lane = null;
  // Hollow the sockets and jaws in the same surface as the cheekbones.
  const z = maw ? 0.152 : 0.086;
  const radius = stag ? 0.088 : brute ? 0.091 : maw ? 0.156 : 0.121;
  tone = brute || stag ? TONE.skull : TONE.skin;
  add(
    surface(
      rank + "face",
      [0, 0.973, z],
      [0.51, 0.51, 0.574],
      56,
      (fill, cut) => {
        // The shaman's lanky build (armyFigures) narrows everything across,
        // the skull included: build it broader, with a heavy jaw and flared
        // cheekbones, so it does not read gaunt.
        const across = stag ? radius * 1.38 : radius;
        fill(0, 1.014, z - 0.019, across, 0.139, radius * 1.07, 0.033);
        fill(0, 0.939, z + 0.01, across * 0.9, 0.105, radius * 0.94, 0.039);
        fill(0, 0.872, z + 0.05, stag ? across * 0.74 : radius * 0.64, 0.059, 0.073, 0.026);
        if (king || queen) {
          // A continuous upper lip blends the feeding tendrils into the cheeks.
          fill(0, 0.905, 0.166, 0.091, 0.049, 0.059, 0.021);
          for (const d of [-1, 1])
            fill(d * 0.064, 0.919, 0.151, 0.045, 0.047, 0.047, 0.019, d * 0.46);
        }
        if (stag)
          for (const d of [-1, 1]) {
            // Raised pedicles join the brow to the antler roots.
            fill(d * 0.076, 1.082, 0.068, 0.049, 0.062, 0.049, 0.017, -d * 0.45);
            fill(d * 0.082, 0.962, z + 0.03, 0.046, 0.024, 0.036, 0.02, d * 0.3);
            fill(d * 0.074, 0.9, z + 0.045, 0.036, 0.048, 0.044, 0.022, -d * 0.2);
          }
        if (maw) {
          fill(0, 0.97, z + 0.066, 0.154, 0.116, 0.121, 0.035);
          fill(0, 0.871, z + 0.085, 0.141, 0.066, 0.111, 0.041);
          fill(0, 1.043, z - 0.054, 0.141, 0.115, 0.171, 0.052);
          cut(0, 0.919, z + 0.191, 0.133, knight ? 0.046 : 0.066, 0.081, 0.011);
          // A fleshy lip rolled round the mouth, following the face as it
          // curves back toward the cheeks.
          const tall = knight ? 0.046 : 0.066;
          for (let i = 0; i < 22; i++) {
            const a = (i / 22) * 2 * Math.PI, x = 0.138 * Math.cos(a), f = (x / 0.138) ** 2;
            fill(x, 0.919 + (tall + 0.006) * Math.sin(a), z + 0.172 - 0.07 * f, 0.02, 0.011, 0.016, 0.009);
          }
          for (const d of [-1, 1]) {
            // Jaw muscles bulging behind the corners of the mouth.
            fill(d * 0.13, 0.905, z + 0.06, 0.045, 0.065, 0.055, 0.03, d * 0.25);
            // Nostril pits above the lip.
            cut(d * 0.022, 1.0 + (knight ? -0.012 : 0), z + 0.192, 0.008, 0.013, 0.02, 0.006, d * 0.3);
          }
        } else {
          const snout = stag ? 1.24 : 1;
          fill(0, 0.948, z + 0.111, 0.047 * snout, 0.066, 0.053, 0.022);
          fill(0, 0.899, z + 0.101, 0.064 * snout, 0.036, 0.05, 0.023);
          cut(0, 0.886, z + 0.161, 0.062 * snout, 0.012, 0.036, 0.009);
        }
        for (const d of [-1, 1]) {
          // Every face gets a brow; the pawn has no eyes, only smooth skin
          // under the brow where the sockets would be.
          {
            const x = maw ? 0.093 : stag ? 0.056 : 0.048;
            const eye = maw ? 0.141 : 0.109;
            fill(
              d * x,
              1.038,
              z + eye - 0.026,
              0.06,
              0.021,
              0.029,
              0.017,
              d * 0.21,
            );
            if (!pawn) fill(
              d * x,
              0.968,
              z + eye - 0.015,
              0.045,
              0.021,
              0.026,
              0.012,
              d * 0.68,
            );
            if (!pawn) cut(d * x, 1.003, z + eye, 0.034, 0.023, 0.042, 0.009);
            if (!maw)
              cut(
                d * 0.013,
                0.943,
                z + 0.162,
                0.013,
                0.027,
                0.022,
                0.006,
                -d * 0.27,
              );
          }
          if (pawn) {
            for (let i = 0; i < 4; i++)
              fill(
                d * (0.032 + i * 0.027),
                1.076 - i * 0.004,
                z + 0.1 - i * 0.012,
                0.023,
                0.028,
                0.034,
                0.014,
              );
          }
        }
      },
    ),
    surfaceColor,
    0,
    0,
    0,
  );
  tone = TONE.skin;
  for (const s of [-1, 1]) {
    {
      const x = maw ? 0.093 : stag ? 0.056 : 0.048,
        depth = z + (maw ? 0.104 : 0.073);
      if (!pawn) {
        as(TONE.eye, () => oval(hollow, s * x, 1.003, depth, 0.014, 0.01, 0.009));
        as(TONE.glint, () => oval(0x9b845e, s * x, 1.003, depth + 0.011, 0.003, 0.002, 0.001));
      }
    }
    // Sensory barbels grow behind the cheeks. Keep the throat and the
    // bite clear, with longer swept feelers on the eyeless hunter.
    if (maw || stag || brute) {
      for (let k = 0; k < (pawn ? 3 : 2); k++) {
        const x = maw ? 0.116 : 0.065;
        const y = (maw ? 0.936 : 0.951) - 0.026 * k;
        const reach = (pawn ? 0.222 : stag ? 0.19 : brute ? 0.126 : 0.162) - 0.029 * k;
        const depth = z + (maw ? 0.089 : 0.061);
        const spread = x + (maw ? 0.107 : 0.072) - 0.022 * k;
        as(TONE.tendril, () => thorn(muscle, 0.022 - k * 0.003, writhe([
          [s * (x - 0.018), y, depth],
          [s * (x + 0.023), y - 0.034, depth + 0.055],
          [s * spread, y - reach * 0.66, depth + 0.07],
          [s * (spread + 0.025), y - reach, depth + 0.1],
          [s * (spread + 0.055), y - reach + 0.039, depth + 0.12],
          [s * (spread + 0.022), y - reach + 0.063, depth + 0.13],
        ], 1.8 * k + s, 0.017), true));
      }
    }
    if (maw) {
      for (let j = 0; j < 10; j++) {
        const x = (j + 0.5) * 0.0112,
          curve = Math.sqrt(1 - (x / 0.13) ** 2);
        for (const d of [-1, 1]) {
          const y = 0.919 + d * (knight ? 0.044 : 0.058) * curve;
          const l =
            (0.016 + 0.025 * curve) * (0.89 + 0.27 * Math.sin(j * 7 + d + s) + (j === 6 ? 0.44 : 0));
          as(TONE.tooth, () => thorn(bone, 0.005, [
            [x * s, y, z + 0.153],
            [x * s, y - d * l * 0.52, z + 0.165],
            [x * s * 0.91, y - d * l, z + 0.159 + 0.006 * Math.sin(j)],
          ]));
        }
      }
      if (knight)
        for (let i = 0; i < 4; i++)
          as(TONE.fin, () => thorn(hide, 0.025, [
            [s * 0.114, 1.055 - i * 0.047, 0.163],
            [s * 0.192, 1.1 - i * 0.039, 0.069],
            [s * (0.234 - i * 0.019), 1.139 - i * 0.04, -0.023],
          ]));
      // Short bony spurs breaking out under the ribcage, curving down along
      // the belly rather than dangling in front of the loincloth.
      if (pawn)
        as(TONE.spine, () => thorn(muscle, 0.019, [
          [s * 0.07, 0.612, 0.086],
          [s * 0.098, 0.552, 0.122],
          [s * 0.092, 0.507, 0.138],
        ]));
    } else if (stag || brute) {
      for (let i = 0; i < 5; i++)
        as(TONE.tooth, () => oval(
          0x978668,
          s * (0.006 + (stag ? 0.0135 : 0.011) * i),
          0.888,
          z + 0.146 - i * i * (stag ? 0.0019 : 0.0016),
          0.005,
          0.011,
          0.008,
        ));
      if (stag) for (let j = 0; j < 5; j++) {
        const h = 0.689 + j * 0.032;
        as(TONE.bone, () => thorn(antler, 0.012, [
          [s * 0.017, h - 0.029, 0.156],
          [s * w * 0.58, h, 0.174],
          [s * w * 0.95, h + 0.057, 0.097],
          [s * w * 1.07, h + 0.063, 0.02],
        ]));
      }
      if (stag) {
        // All forks begin on the actual beam centreline, including its depth.
        const point = (x: number, y: number, z: number): Point => [s * x, y, z];
        const fork = point(0.107, 1.151, 0.06);
        const crown = point(0.217, 1.305, -0.027);
        const split = point(0.27, 1.387, -0.065);
        const elbow = point(0.192, 1.168, 0.095);
        const knee = point(0.301, 1.207, 0.103);
        const tip = point(0.371, 1.284, 0.068);
        as(TONE.horn, () => {
          thorn(antler, 0.042, [point(0.057, 1.042, 0.07), fork,
            point(0.151, 1.247, 0.022), crown, split,
            point(0.259, 1.453, -0.09), point(0.199, 1.512, -0.086)], true);
          thorn(antler, 0.029, [fork, elbow, knee, tip, point(0.394, 1.374, 0.035)], true);
          thorn(antler, 0.021, [elbow, point(0.18, 1.239, 0.153), point(0.128, 1.283, 0.183)], true);
          thorn(antler, 0.018, [knee, point(0.282, 1.29, 0.118), point(0.302, 1.344, 0.153)], true);
          thorn(antler, 0.012, [tip, point(0.417, 1.311, 0.107), point(0.441, 1.36, 0.12)]);
          thorn(antler, 0.019, [crown, point(0.157, 1.375, -0.018), point(0.135, 1.445, 0.018)], true);
          thorn(antler, 0.012, [split, point(0.328, 1.414, -0.092), point(0.35, 1.464, -0.082)]);
        });
      }
      // Two short, ridged horns on the brute's brow, curling forward like a
      // bull's. They stay inside the head's footprint so they follow it down.
      if (brute)
        as(TONE.horn, () => thorn(
          bone,
          0.017,
          [
            [s * 0.062, 1.075, 0.035],
            [s * 0.094, 1.108, 0.028],
            [s * 0.104, 1.145, 0.05],
            [s * 0.088, 1.168, 0.083],
          ],
          true,
        ));
      if (brute)
        for (let j = 0; j < 4; j++)
          as(TONE.bone, () => thorn(skull, 0.023, [
            [s * (0.103 + 0.042 * j), 0.799, -0.066],
            [s * (0.136 + 0.045 * j), 0.904 - j * 0.013, -0.097],
            [s * (0.172 + 0.052 * j), 0.995 - 0.019 * j, -0.161],
          ]));
    } else {
      for (let i = 0; i < (king ? 5 : 4); i++) {
        const u = i / (king ? 4 : 3),
          x = s * (0.014 + i * 0.019),
          low = 0.568 + i * 0.051 + 0.028 * Math.sin(i + s);
        tone = TONE.tendril;
        thorn(
          i % 2 ? hide : muscle,
          0.019 + i * 0.0015,
          writhe(
            [
              // Bury the open rings behind the lip, following the jaw around each side.
              [x * 0.74, 0.914 + u * 0.015, 0.149 - 0.026 * u * u],
              [x, 0.897 + u * 0.018, 0.207 - 0.044 * u * u],
              [x * 1.26, 0.864 + u * 0.018, 0.241 - 0.037 * u * u],
              [x * 1.61, 0.812, 0.234 - 0.019 * u],
              [x + s * (0.066 + 0.012 * i), low, 0.218 + 0.021 * Math.sin(i * 2.1)],
              [x + s * 0.127, low + 0.055, 0.178],
              [x + s * 0.105, low + 0.086, 0.183],
            ],
            1.3 * i + (s > 0 ? 0 : 2.1),
            0.034 + 0.004 * i,
          ),
          true,
        );
        tone = TONE.skin;
      }
      // The royals' horns and the queen's wings (anatomy/monsterHorns,
      // anatomy/monsterWings).
      const swept = (role: number, c: number, part: Swept) => {
        lane = part.lane;
        as(role, () => add(part.geometry, c, 0, 0, 0));
        lane = null;
      };
      if (queen) for (const horn of queenHorns(s)) swept(TONE.horn, antler, horn);
      if (king) swept(TONE.horn, antler, kingHorn(s));
      if (queen) {
        const wing = queenWing(s);
        // Pinned to the chest, flexing more toward the far edge.
        pin = (v) => 1.0001 + 0.998 * T.MathUtils.clamp(v.distanceTo(wing.root) / wing.span, 0, 1) ** 1.3;
        swept(TONE.skin, hide, wing.arm);
        for (const finger of wing.fingers) swept(TONE.horn, muscle, finger);
        swept(TONE.talon, antler, wing.thumb);
        swept(TONE.wing, muscle, wing.membrane);
        pin = null;
      }
    }
  }
  if (king) as(TONE.horn, () => {
    const horn = unicornHorn();
    lane = horn.lane;
    add(horn.geometry, antler, 0, 0, 0);
    lane = null;
  });
  if (maw)
    as(TONE.gum, () => oval(0x180f10, 0, 0.919, z + 0.122, 0.108, knight ? 0.037 : 0.05, 0.015));
  if (brute) {
    // Recess the throat behind the teeth so it remains dark when the lips meet.
    as(TONE.gum, () => oval(0x180f10, 0, belly.y, belly.front(belly.y) - 0.021, belly.w, belly.h, 0.021));
    for (let j = 0; j < 15; j++) {
      for (const d of [-1, 1]) {
        const y = belly.y + (j - 7 + d * 0.23) * 0.0124;
        const curve = Math.sqrt(1 - ((y - belly.y) / belly.h) ** 2);
        const x = d * belly.w * curve, front = belly.front(y) + 0.013;
        const fang = (j + d) % 5 === 0;
        const length = curve * (0.032 + 0.007 * Math.sin(j * 4.7 + d) + (fang ? 0.017 : 0));
        toothTravel = -d * 0.85 * closeAt(y);
        as(TONE.tooth, () => thorn(bone, fang ? 0.009 : 0.007, [
          [x, y, front],
          [x - d * length * 0.49, y + 0.002 * d, front + 0.005],
          [x - d * length, y - 0.004 * Math.sin(j), front - 0.009],
        ]));
      }
    }
    toothTravel = 0;
  }
  if (knight)
    for (let i = 0; i < 6; i++)
      as(TONE.spine, () => thorn(muscle, 0.033, [
        [0, 1.092 - i * 0.036, 0.101 - i * 0.042],
        [0, 1.183 - i * 0.029, 0.038 - i * 0.05],
        [0, 1.247 - i * 0.045, -0.037 - i * 0.046],
      ]));

  // Two small fans of kelp tucked into the strap. Each blade has a
  // raised midrib and independent edges, leaving the hips open.
  const panels: number[] = [], seams: number[] = [];
  const rows = 14, cols = 10;
  for (const facing of [0, Math.PI]) {
    for (let blade = -2; blade <= 2; blade++) {
      const phase = blade * 2.3 + facing + rank.charCodeAt(0);
      const length = (brute || maw ? 0.177 : 0.205) - 0.047 * Math.abs(blade) + 0.011 * Math.sin(phase);
      for (let j = 0; j <= rows; j++) {
        const t = j / rows, drape = smooth(t, 0, 0.44);
        for (let i = 0; i <= cols; i++) {
          const u = 2 * i / cols - 1;
          const wave = Math.sin(12 * t + phase + u);
          const width = (0.236 + 0.025 * wave) * (1 - 0.94 * t ** 2);
          const a = facing + blade * 0.424 + u * width + t * 0.094 * Math.sin(6 * t + phase);
          const rib = (i === cols / 2 ? 0.005 : 0) + 0.005 * wave * u * u;
          const fall = length * t + 0.011 * u * Math.sin(phase) * t;
          const flare = smooth(fall, 0, 0.105);
          const rx = 0.155 + 0.041 * flare + rib;
          const rz = 0.134 + 0.019 * drape + rib + (facing === 0 ? 0.041 * flare : 0);
          const p = panels.length / 3;
          panels.push(rx * Math.sin(a), 0.456 - fall, rz * Math.cos(a) - 0.008 + 0.009 * t);
          if (j && i) seams.push(p-cols-2, p-1, p-cols-1, p-cols-1, p-1, p);
        }
      }
    }
  }
  const kelp = new T.BufferGeometry();
  kelp.setAttribute("position", new T.Float32BufferAttribute(panels, 3));
  kelp.setIndex(seams);
  kelp.computeVertexNormals();
  lane = i => [Math.floor(i / (cols + 1)) % (rows + 1) / rows, (i % (cols + 1)) / cols];
  as(TONE.cloth, () => add(kelp, lining, 0, 0, 0));
  lane = null;
  // A rawhide strap cinched over the waistband: it tapers with the waist so
  // it sits on the hide all the way round, over the cloth it holds up.
  const belt = (y: number) => {
    const k = T.MathUtils.clamp((y - 0.44) / 0.05, 0, 1);
    return { rx: 0.167 - 0.009 * k, rz: 0.146 - 0.01 * k, dz: -0.008 };
  };
  {
    const rows = [0.438, 0.446, 0.462, 0.478, 0.49],
      count = 48,
      v: number[] = [],
      idx: number[] = [];
    rows.forEach((y, i) => {
      const { rx, rz, dz } = belt(y),
        swell = i === 0 || i === rows.length - 1 ? 0.996 : 1.0;
      for (let j = 0; j < count; j++) {
        const a = (2 * Math.PI * j) / count;
        v.push(rx * swell * Math.sin(a), y, dz + rz * swell * Math.cos(a));
        if (i) {
          const a0 = (i - 1) * count + j,
            b = (i - 1) * count + ((j + 1) % count);
          idx.push(a0, b, a0 + count, b, b + count, a0 + count);
        }
      }
    });
    const strap = new T.BufferGeometry();
    strap.setAttribute("position", new T.Float32BufferAttribute(v, 3));
    strap.setIndex(idx);
    strap.computeVertexNormals();
    lane = (i) => [(i % count) / count, Math.floor(i / count) / (rows.length - 1)];
    as(TONE.leather, () => add(strap, leather, 0, 0, 0));
    lane = null;
  }
  // Twisted cord lashed twice round the strap, knotted at the left hip with
  // two frayed ends hanging over the cloth.
  for (const y of [0.452, 0.474]) {
    const { rx, rz, dz } = belt(y);
    const loop = new T.EllipseCurve(0, 0, rx + 0.004, rz + 0.004, 0, 2 * Math.PI);
    const path = new T.CatmullRomCurve3(
      loop.getSpacedPoints(48).slice(0, 48).map((p, j) => new T.Vector3(p.x, y + 0.0015 * Math.sin(j * 1.3), dz + p.y)),
      true,
    );
    const cord = new T.TubeGeometry(path, 96, 0.0042, 6, true);
    lane = (i) => [Math.floor(i / 7) / 96, (i % 7) / 6];
    as(TONE.rope, () => add(cord, cloth, 0, 0, 0));
    lane = null;
  }
  {
    const kx = 0.104, ky = 0.462, kz = 0.112;
    as(TONE.rope, () => oval(cloth, kx, ky, kz, 0.013, 0.012, 0.011, 0.3));
    for (const [dx, len] of [[-0.006, 0.075], [0.008, 0.06]])
      as(TONE.rope, () =>
        thorn(cloth, 0.0085, [
          [kx + dx, ky - 0.004, kz + 0.004],
          [kx + dx * 1.4 + 0.002, ky - len * 0.5, kz + 0.005 + len * 0.1],
          [kx + dx * 1.8 + 0.004, ky - len, kz + 0.01 + len * 0.28],
        ]),
      );
  }
  joint("Torso", 0, 0.45, 0);

  for (const s of [-1, 1]) {
    const x = s * shoulder,
      foot = s * 0.089;
    const leg = surface(
      "haunch-shin",
      [0.084, 0.239, 0.026],
      [0.29, 0.58, 0.4],
      // Fine enough for the kneecap and tendons not to come out blocky.
      36,
      (fill) => {
        fill(0.079, 0.365, 0.008, 0.074, 0.14, 0.086, 0.025, -0.14);
        // Quadriceps swelling over the front of the thigh, hamstrings behind,
        // a bony kneecap, and a calf that bellies out high on the shin.
        fill(0.083, 0.36, 0.048, 0.056, 0.1, 0.05, 0.016, -0.12);
        fill(0.072, 0.37, -0.04, 0.058, 0.095, 0.048, 0.016, -0.1);
        fill(0.092, 0.247, 0.041, 0.055, 0.062, 0.058, 0.014);
        fill(0.092, 0.252, 0.072, 0.026, 0.028, 0.022, 0.01);
        fill(0.089, 0.176, -0.007, 0.044, 0.1, 0.052, 0.022);
        fill(0.088, 0.19, -0.042, 0.044, 0.065, 0.04, 0.016);
        fill(0.089, 0.094, -0.006, 0.036, 0.07, 0.039, 0.02);
        fill(0.089, 0.069, -0.006, 0.039, 0.039, 0.041, 0.012);
        // Sinew: the teardrop of muscle inside the knee, the tendon under the
        // kneecap, a hard crest down the shin and a corded heel tendon.
        fill(0.064, 0.292, 0.04, 0.03, 0.046, 0.034, 0.012, 0.15);
        fill(0.092, 0.222, 0.058, 0.014, 0.03, 0.014, 0.008);
        fill(0.095, 0.168, 0.028, 0.016, 0.07, 0.016, 0.01);
        fill(0.087, 0.118, -0.034, 0.014, 0.05, 0.016, 0.01);
      },
    );
    if (brute) {
      // The high crouch drives the tops of the thighs into the belt.
      // Narrow only the hidden portion above the ragged hem.
      const p = leg.getAttribute("position");
      for (let i = 0; i < p.count; i++) {
        const under = T.MathUtils.smoothstep(p.getY(i), 0.294, 0.414);
        p.setX(i, p.getX(i) * (1 - 0.28 * under));
        p.setZ(i, p.getZ(i) * (1 - 0.36 * under) - 0.018 * under);
      }
    }
    leg.userData.wrap = true;
    if (s < 0) leg.rotateY(Math.PI).scale(1, 1, -1);
    if (s < 0) {
      const a = leg.index!;
      for (let i = 0; i < a.count; i += 3) {
        const v = a.getX(i);
        a.setX(i, a.getX(i + 1));
        a.setX(i + 1, v);
      }
    }
    add(leg, hide, 0, 0, 0);
    // Padded three-toed foot with hooked talons and a dew claw (anatomy/feet).
    const paw = buildFoot("claw", s as 1 | -1, monsterPawLength(rank));
    // Centre the heel under the shin and taper the top inside the calf.
    for (const part of paw.parts) {
      const p = part.geometry.getAttribute("position");
      for (let i = 0; i < p.count; i++) {
        const y = p.getY(i), taper = T.MathUtils.smoothstep(y, paw.ankle.y, paw.ankle.y * 1.7);
        p.setXYZ(i, foot + p.getX(i) * (1 - 0.47 * taper), y,
          (p.getZ(i) - paw.ankle.z) * (1 - 0.47 * taper) - 0.006);
      }
    }
    addClaws(paw.parts, antler, hide);
    joint(s === 1 ? "BootL" : "BootR", foot, 0.419, 0);
    // Long-fingered claw hanging from the wrist, palm turned in toward the thigh.
    {
      const r = brute ? 1.34 : 1;
      const length = heavyClaws ? (stag ? 0.12 : 0.126) : (king && s === 1 ? 0.14 : 0.112) * (brute ? 1.36 : 1);
      const claw = buildHand("claw", { kind: "claw", heavy: heavyClaws }, s as 1 | -1, length);
      if (heavyClaws) {
        // Broaden the knuckles and deepen the palm in the hand's own axes.
        const scale = new T.Vector3(1, 1.12, stag ? 1.38 : 1.27);
        for (const part of claw.parts) part.geometry.scale(scale.x, scale.y, scale.z);
        claw.wrist.multiply(scale);
      }
      const wrist = new T.Vector3(x, 0.352, 0.13 + 0.01 * (r - 1));
      const forearm = new T.Vector3(0, -0.89, 0.455);
      placeHand(claw, wristMatrix(s as 1 | -1, claw, wrist, forearm, new T.Vector3(-s, -0.15, 0.4)));
      addClaws(claw.parts, antler, hide);
    }
    // Three hooked spurs growing out of the ridge of the forearm (the ulna,
    // on the outer, back edge), raking back toward the elbow. Their roots sit
    // inside the forearm so they stay on it through the elbow bend.
    {
      const r = brute ? 1.34 : 1;
      for (const [y, cz, out] of [[0.5, 0.042, 0.052], [0.458, 0.07, 0.044], [0.416, 0.096, 0.036]])
        as(TONE.spine, () =>
          thorn(skin, 0.012 * r, [
            [x + s * out * r * 0.45, y - 0.012, cz - 0.004],
            [x + s * out * r * 1.05, y + 0.008, cz - 0.02 * r],
            [x + s * out * r * 1.35, y + 0.034, cz - 0.046 * r],
          ]),
        );
    }
    joint(s === 1 ? "ArmL" : "ArmR", x, 0.758, 0);
  }
}
