import { surface } from "./surface";
import { buildFoot } from "./anatomy/feet";
import { buildHand } from "./anatomy/hands";
import { placeHand, wristMatrix } from "./anatomy/mount";
import * as T from "three";
import type { Faction, PieceKind } from "../core/types";
import { TONE } from "./anatomy/gradeMonsters";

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
  let lane: ((i: number) => [number, number]) | null = null;
  const add = (g: T.BufferGeometry, c: number, x: number, y: number, z: number, tilt = 0) => {
    const n = g.getAttribute("position").count;
    const run = new Float32Array(n * 2);
    if (lane) for (let i = 0; i < n; i++) run.set(lane(i), 2 * i);
    g.setAttribute("tone", new T.BufferAttribute(new Float32Array(n).fill(tone), 1));
    g.setAttribute("lane", new T.BufferAttribute(run, 2));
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

  const breadth = rook ? 0.292 : queen || bishop ? 0.164 : king ? 0.242 : 0.211;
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
    const steps = ribbed ? 26 : 6,
      sides = ribbed ? 10 : 6;
    const basis = path.computeFrenetFrames(steps, false);
    const verts: number[] = [],
      indices: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps,
        p = path.getPointAt(t);
      const radius =
        r *
        (0.012 + Math.pow(1 - t, 0.78)) *
        (ribbed && i % 2 === 1 ? 0.88 : 1);
      for (let j = 0; j < sides; j++) {
        const a = (j * 2 * Math.PI) / sides + 0.65 * t;
        const v = p
          .clone()
          .addScaledVector(basis.normals[i], radius * Math.cos(a))
          .addScaledVector(basis.binormals[i], radius * 0.87 * Math.sin(a));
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
    maw = pawn || knight;
  const w = brute
    ? 0.29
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
  // A pitched ribcage flows into the trapezius and narrow waist.
  add(
    surface(
      rank + "chest",
      [0, 0.646, 0],
      [1.04, 0.91, 0.72],
      62,
      (fill, cut) => {
        fill(0, 0.442, 0, 0.14, 0.142, 0.106, 0.044);
        fill(0, 0.556, 0.006, 0.113, 0.214, 0.108, 0.044);
        fill(0, 0.709, -0.01, w, 0.179, 0.157, 0.067);
        fill(0, 0.812, 0.026, 0.108, 0.158, 0.127, 0.058);
        fill(0, 0.755, -0.081, w * 0.76, 0.194, 0.123, 0.042);
        for (const d of [-1, 1]) {
          fill(
            w * 0.51 * d,
            0.732,
            0.096,
            w * 0.54,
            0.084,
            0.076,
            0.049,
            d * 0.21,
          );
          fill(
            w * 0.69 * d,
            0.799,
            -0.025,
            w * 0.63,
            brute ? 0.144 : 0.081,
            0.132,
            0.054,
            -d * 0.46,
          );
          fill(w * 0.86 * d, 0.746, 0.01, 0.082, 0.103, 0.114, 0.029);
          if (brute) fill(d * 0.279, 0.811, 0, 0.139, 0.151, 0.151, 0.042);
          for (let i = 0; i < 5; i++) {
            const u = i * 0.034;
            fill(
              d * (0.107 - u * 0.34),
              0.704 - u,
              0.111 - u * 0.166,
              0.092 - u * 0.2,
              0.022,
              0.028,
              0.016,
              d * 0.5,
            );
          }
          for (let i = 0; i < 3; i++)
            fill(
              d * 0.043,
              0.636 - i * 0.049,
              0.112 - i * 0.006,
              0.046,
              0.034,
              0.022,
              0.016,
            );
          fill(d * 0.077, 0.828, 0.071, 0.02, 0.102, 0.024, 0.014, d * 0.44);
          // Back: shoulder blades, the lats flaring out under the armpit and
          // tapering into the waist, twin columns along the spine, and the
          // trapezius rising to the neck.
          fill(d * w * 0.42, 0.772, -0.168, w * 0.3, 0.075, 0.062, 0.026, d * 0.32);
          fill(d * w * 0.6, 0.655, -0.09, w * 0.34, 0.12, 0.088, 0.032, -d * 0.32);
          fill(d * 0.034, 0.575, -0.112, 0.028, 0.14, 0.046, 0.016);
          fill(d * 0.068, 0.858, -0.05, 0.085, 0.05, 0.065, 0.035, -d * 0.42);
          // Neck: a cord from behind the jaw down to the collarbone notch.
          fill(d * 0.045, 0.892, 0.035, 0.022, 0.06, 0.026, 0.02, d * 0.35);
          // Collarbones and serratus fingers along the ribs.
          fill(d * w * 0.42, 0.835, 0.075, w * 0.4, 0.012, 0.014, 0.012, -d * 0.08);
          for (let i = 0; i < 3; i++)
            fill(d * w * 0.8, 0.7 - i * 0.034, 0.045, 0.028, 0.011, 0.024, 0.01, -d * 0.45);
          // Obliques over the hips.
          fill(d * 0.098, 0.5, 0.03, 0.045, 0.075, 0.07, 0.03, d * 0.2);
        }
        cut(0, 0.695, 0.182, 0.009, 0.144, 0.039, 0.012);
        // The groove of the spine between the back columns.
        cut(0, 0.6, -0.152, 0.011, 0.1, 0.017, 0.02);
        cut(0, 0.74, -0.228, 0.014, 0.08, 0.028, 0.02);
      },
    ),
    hide,
    0,
    0,
    0,
  );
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
        fill(0, 1.014, z - 0.019, radius, 0.139, radius * 1.07, 0.033);
        fill(0, 0.939, z + 0.01, radius * 0.88, 0.105, radius * 0.94, 0.039);
        fill(0, 0.872, z + 0.05, radius * 0.64, 0.059, 0.073, 0.026);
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
          fill(0, 0.948, z + 0.111, 0.047, 0.066, 0.053, 0.022);
          fill(0, 0.899, z + 0.101, 0.064, 0.036, 0.05, 0.023);
          cut(0, 0.886, z + 0.161, 0.062, 0.012, 0.036, 0.009);
        }
        for (const d of [-1, 1]) {
          // Every face gets a brow; the pawn has no eyes, only smooth skin
          // under the brow where the sockets would be.
          {
            const x = maw ? 0.093 : 0.048;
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
      const x = maw ? 0.093 : 0.048,
        depth = z + (maw ? 0.104 : 0.073);
      if (!pawn) {
        as(TONE.eye, () => oval(hollow, s * x, 1.003, depth, 0.014, 0.01, 0.009));
        as(TONE.glint, () => oval(0x9b845e, s * x, 1.003, depth + 0.011, 0.003, 0.002, 0.001));
      }
    }
    if (maw) {
      for (let j = 0; j < 10; j++) {
        const x = (j + 0.5) * 0.0112,
          curve = Math.sqrt(1 - (x / 0.13) ** 2);
        for (const d of [-1, 1]) {
          const y = 0.919 + d * (knight ? 0.044 : 0.058) * curve;
          const l =
            (0.018 + 0.021 * curve) * (0.87 + 0.19 * Math.sin(j * 7 + d));
          as(TONE.tooth, () => thorn(bone, 0.005, [
            [x * s, y, z + 0.153],
            [x * s, y - d * l * 0.52, z + 0.165],
            [x * s * 0.95, y - d * l, z + 0.17],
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
          s * (0.006 + 0.011 * i),
          0.888,
          z + 0.146 - i * i * 0.0016,
          0.005,
          0.011,
          0.008,
        ));
      for (let j = 0; j < 5; j++) {
        const h = 0.689 + j * 0.032;
        as(TONE.bone, () => thorn(brute ? skin : antler, brute ? 0.017 : 0.012, [
          [s * 0.017, h - 0.029, 0.156],
          [s * w * 0.58, h, 0.174],
          [s * w * 0.95, h + 0.057, 0.097],
          [s * w * 1.07, h + 0.063, 0.02],
        ]));
      }
      if (stag) {
        tone = TONE.horn;
        thorn(
          antler,
          0.038,
          [
            [s * 0.074, 1.069, 0.061],
            [s * 0.108, 1.214, 0.014],
            [s * 0.231, 1.298, -0.017],
            [s * 0.223, 1.427, -0.104],
            [s * 0.127, 1.503, -0.115],
          ],
          true,
        );
        tone = TONE.bone;
        thorn(
          bone,
          0.027,
          [
            [s * 0.094, 1.166, 0.03],
            [s * 0.26, 1.116, 0.051],
            [s * 0.392, 1.203, 0.064],
            [s * 0.399, 1.297, 0.023],
          ],
          true,
        );
        for (let j = 0; j < 3; j++)
          thorn(bone, 0.017, [
            [s * (0.166 + j * 0.071), 1.14 + j * 0.012, 0.041],
            [s * (0.183 + j * 0.074), 1.234 + j * 0.032, 0.066],
            [s * (0.14 + j * 0.097), 1.279 + j * 0.047, 0.09],
          ]);
        tone = TONE.skin;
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
            [s * (0.139 + 0.041 * j), 0.838, 0.019],
            [s * (0.133 + 0.046 * j), 0.931, 0.03],
            [s * (0.091 + 0.041 * j), 0.995 + 0.025 * j, 0.066],
          ]));
    } else {
      for (let i = 0; i < (king ? 5 : 4); i++) {
        const x = s * (0.014 + i * 0.019),
          low = 0.568 + i * 0.051 + 0.028 * Math.sin(i + s);
        tone = TONE.tendril;
        thorn(
          i % 2 ? hide : muscle,
          0.019 + i * 0.002,
          writhe(
            [
              // Hanging close over the chest rather than standing off it.
              [x, 0.938, 0.209],
              [x * 1.2, 0.889, 0.25],
              [x * 1.61, 0.812, 0.234],
              [x + s * 0.086, low, 0.205],
              [x + s * 0.127, low + 0.055, 0.178],
              [x + s * 0.105, low + 0.086, 0.183],
            ],
            1.3 * i + (s > 0 ? 0 : 2.1),
            0.024 + 0.004 * i,
          ),
          true,
        );
        tone = TONE.skin;
      }
      for (let i = 0; i < 4; i++) {
        const b = s * (0.062 + i * 0.033);
        tone = TONE.horn;
        thorn(
          antler,
          0.032,
          [
            [s * 0.076, 1.019, 0.054],
            [b, 1.12, -0.015],
            [b * 1.25, (king ? 1.37 : 1.22) - i * 0.027, -0.089],
            [b * 0.85, (king ? 1.424 : 1.277) - 0.034 * i, 0.009],
          ],
          true,
        );
        tone = TONE.skin;
      }
      if (queen)
        for (let j = 0; j < 6; j++) {
          const dx = s * (0.224 + j * 0.031);
          tone = TONE.fin;
          thorn(lining, 0.06, [
            [s * 0.118, 0.733, -0.092],
            [dx, 0.89, -0.182],
            [dx * 1.11, 1.253 - j * 0.091, -0.299],
          ]);
          tone = TONE.bone;
          thorn(bone, 0.011, [
            [s * 0.127, 0.756, -0.106],
            [dx, 0.921, -0.137],
            [dx * 1.12, 1.27 - j * 0.091, -0.292],
          ]);
          tone = TONE.skin;
        }
    }
  }
  if (maw)
    as(TONE.gum, () => oval(0x180f10, 0, 0.919, z + 0.122, 0.108, knight ? 0.037 : 0.05, 0.015));
  if (knight)
    for (let i = 0; i < 6; i++)
      as(TONE.spine, () => thorn(muscle, 0.033, [
        [0, 1.092 - i * 0.036, 0.101 - i * 0.042],
        [0, 1.183 - i * 0.029, 0.038 - i * 0.05],
        [0, 1.247 - i * 0.045, -0.037 - i * 0.046],
      ]));

  // Worn cloth folds around the pelvis and hangs clear of the knees.
  const panels: number[] = [],
    seams: number[] = [];
  for (let j = 0; j <= 10; j++)
    for (let i = 0; i < 64; i++) {
      const a = (i * Math.PI) / 32,
        t = j / 10,
        front = Math.cos(a);
      const fold =
        0.014 * Math.sin(11 * a + 0.73 * t) + 0.007 * Math.sin(17 * a + 2 * t);
      // The waistband is drawn in to the waist (a little behind centre, where
      // the back is deeper than the belly); the hem keeps its flare.
      const r = 0.15 + 0.052 * Math.sin(t * 1.87) + fold * t;
      const hem =
        0.298 -
        (bishop || queen || king ? 0.107 : 0.036) *
          Math.pow(Math.abs(front), 5) -
        0.045 * Math.sin(3 * a + 0.5) -
        0.019 * Math.cos(9 * a) -
        0.016 * Math.sin(16 * a);
      panels.push(
        r * Math.sin(a),
        0.461 - t * (0.461 - hem),
        (0.128 + 0.051 * t + fold * t) * front - 0.008 + 0.025 * t +
          // Flare out over the knees, which the crouched stance pushes forward.
          0.024 * t * t * Math.max(0, front),
      );
      if (j) {
        const a = (j - 1) * 64 + i,
          b = (j - 1) * 64 + ((i + 1) % 64);
        seams.push(a, a + 64, b, b, a + 64, b + 64);
      }
    }
  const skirt = new T.BufferGeometry();
  skirt.setAttribute("position", new T.Float32BufferAttribute(panels, 3));
  skirt.setIndex(seams);
  skirt.computeVertexNormals();
  as(TONE.cloth, () => add(skirt, lining, 0, 0, 0));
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
      28,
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
        fill(0.086, 0.094, -0.006, 0.034, 0.07, 0.038, 0.02);
      },
    );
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
    const paw = buildFoot("claw", s as 1 | -1, brute ? 0.178 : stag ? 0.148 : 0.162);
    for (const part of paw.parts) part.geometry.translate(foot, 0, 0.012);
    addClaws(paw.parts, antler, hide);
    joint(s === 1 ? "BootL" : "BootR", foot, 0.419, 0);
    // Sculpted as muscle groups, not a tube: the deltoid capping the
    // shoulder, biceps in front and the larger triceps behind, a bony elbow,
    // the forearm's extensor and flexor masses bellying out below the elbow
    // and tapering to a slim, tendoned wrist. Outer side is +s.
    const arm = surface(
      "forelimb" + (brute ? "B" : "N") + s,
      [0, 0.58, 0.062],
      [0.382, 0.728, 0.446],
      42,
      (fill) => {
        const r = brute ? 1.34 : 1;
        fill(s * 0.008, 0.742, 0, 0.082 * r, 0.085 * r, 0.09 * r, 0.022);
        fill(s * 0.022, 0.7, 0.012, 0.052 * r, 0.075, 0.06 * r, 0.016);
        fill(0, 0.705, 0.042 * r, 0.046 * r, 0.06, 0.04 * r, 0.014);
        fill(0, 0.652, 0, 0.05 * r, 0.11, 0.052 * r, 0.018);
        fill(0, 0.632, 0.03 * r, 0.046 * r, 0.068, 0.044 * r, 0.014);
        fill(0, 0.662, -0.03 * r, 0.05 * r, 0.088, 0.048 * r, 0.014);
        fill(0, 0.57, 0, 0.044 * r, 0.04, 0.046 * r, 0.012);
        fill(0, 0.566, -0.036 * r, 0.022 * r, 0.03, 0.02 * r, 0.008);
        fill(s * 0.014, 0.52, 0.034, 0.05 * r, 0.068, 0.05 * r, 0.014);
        fill(-s * 0.01, 0.505, 0.048, 0.044 * r, 0.06, 0.046 * r, 0.014);
        fill(0, 0.458, 0.074, 0.04 * r, 0.06, 0.042 * r, 0.014);
        fill(0, 0.405, 0.106, 0.03 * r, 0.05, 0.036 * r, 0.012);
      },
    );
    arm.userData.wrap = true;
    add(arm, hide, x, 0, 0);
    // Long-fingered claw hanging from the wrist, palm turned in toward the thigh.
    {
      const r = brute ? 1.34 : 1;
      const claw = buildHand("claw", { kind: "claw" }, s as 1 | -1, (king && s === 1 ? 0.14 : 0.112) * (brute ? 1.36 : 1));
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
