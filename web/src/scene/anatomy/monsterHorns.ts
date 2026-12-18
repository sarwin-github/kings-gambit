import * as T from "three";

/**
 * Horns for the monster royals (monsters.ts), and the swept tube they and the
 * queen's wing bones are built from.
 *
 * Each horn is one tube swept along a curved centreline with transported
 * frames, its section a function of how far along it is (t, root 0 to tip 1)
 * and of the angle round it, so growth rings, flattened keels and twisted
 * ridges are part of the shape rather than painted on. The root is buried in
 * the skull; the tip closes on a single point.
 *
 * - The queen: one pair of long, ringed horns rising from the upper temples,
 *   swept back over the skull and hooking down at the tips like a crown, and
 *   a short pair above the ears curling back along the head.
 * - The king: a pair of heavy, keeled horns curling out and up from the
 *   temples, and from the middle of the brow a single twisted horn, ridged
 *   in a three-start spiral and bent like something grown wrong.
 */

export type Pt = [number, number, number];
export interface Swept {
  geometry: T.BufferGeometry;
  /** Per vertex: along the sweep (root 0, tip 1) and round it (0..1). */
  lane: (i: number) => [number, number];
}

/**
 * Sweep a closed section along a Catmull-Rom path through `points`.
 * `radius(t, a)` is the section radius at t along the path and angle a
 * (radians); `flat` squashes the section across the curl (1 = round).
 */
export function sweep(
  points: Pt[],
  radius: (t: number, a: number) => number,
  steps: number,
  sides: number,
  flat = 1,
  roll = 0,
): Swept {
  const path = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)), false, "centripetal");
  const frames = path.computeFrenetFrames(steps, false);
  const verts: number[] = [];
  const lanes: number[] = [];
  const index: number[] = [];
  const v = new T.Vector3();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p = path.getPointAt(t);
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * 2 * Math.PI;
      const r = radius(t, a);
      const turn = a + roll * t;
      v.copy(p)
        .addScaledVector(frames.normals[i], r * Math.cos(turn))
        .addScaledVector(frames.binormals[i], r * flat * Math.sin(turn));
      verts.push(v.x, v.y, v.z);
      lanes.push(t, j / sides);
      if (i) {
        const a0 = (i - 1) * sides + j,
          b0 = (i - 1) * sides + ((j + 1) % sides);
        index.push(a0, b0, a0 + sides, b0, b0 + sides, a0 + sides);
      }
    }
  }
  // Close the tip on one point.
  const tip = path.getPointAt(1).addScaledVector(frames.tangents[steps], radius(1, 0) * 0.6);
  const apex = verts.length / 3;
  verts.push(tip.x, tip.y, tip.z);
  lanes.push(1, 0);
  for (let j = 0; j < sides; j++) {
    const a0 = steps * sides + j,
      b0 = steps * sides + ((j + 1) % sides);
    index.push(a0, b0, apex);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(verts, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return { geometry, lane: (i) => [lanes[2 * i], lanes[2 * i + 1]] };
}

/** A horn's taper: full at the root, a blunt point at the tip. */
const taper = (t: number, r: number, power = 0.8) => r * (0.06 + 0.94 * Math.pow(1 - t, power));
/** Growth rings: shallow grooves that crowd together toward the tip. */
const rings = (t: number, count: number, depth: number) =>
  1 - depth * Math.pow(Math.abs(Math.sin(Math.PI * count * Math.pow(t, 0.8))), 6) * (1 - T.MathUtils.smoothstep(t, 0.72, 0.95));

/** The horns of a monster queen (rank q), side s (+1 left, -1 right). */
export function queenHorns(s: number): Swept[] {
  const crown = sweep(
    [
      [s * 0.066, 1.088, 0.072],
      [s * 0.092, 1.152, 0.062],
      [s * 0.128, 1.208, 0.022],
      [s * 0.158, 1.247, -0.044],
      [s * 0.168, 1.262, -0.118],
      [s * 0.152, 1.236, -0.178],
      [s * 0.128, 1.196, -0.206],
    ],
    (t, a) => taper(t, 0.034, 0.72) * rings(t, 12, 0.1) * (1 + 0.1 * Math.cos(a) * (1 - t)),
    44,
    12,
    0.82,
  );
  const lesser = sweep(
    [
      [s * 0.088, 1.034, 0.03],
      [s * 0.124, 1.046, -0.002],
      [s * 0.158, 1.066, -0.052],
      [s * 0.172, 1.094, -0.1],
      [s * 0.162, 1.128, -0.128],
    ],
    (t) => taper(t, 0.024, 0.75) * rings(t, 7, 0.1),
    26,
    10,
    0.85,
  );
  return [crown, lesser];
}

/** The king's pair of heavy temple horns, side s. */
export function kingHorn(s: number): Swept {
  return sweep(
    [
      [s * 0.07, 1.074, 0.05],
      [s * 0.128, 1.104, 0.034],
      [s * 0.19, 1.132, -0.006],
      [s * 0.232, 1.18, -0.03],
      [s * 0.244, 1.238, -0.014],
      [s * 0.226, 1.282, 0.026],
      [s * 0.198, 1.298, 0.058],
    ],
    // A keel along the outer curve, rings across it.
    (t, a) => taper(t, 0.05, 0.62) * rings(t, 10, 0.09) * (1 + 0.16 * Math.max(0, Math.cos(a)) ** 3 * (1 - t)),
    48,
    14,
    0.86,
  );
}

/**
 * The king's brow horn: rising from the middle of the forehead, twisted in a
 * three-start spiral, with an unhealthy kink a third of the way up.
 */
export function unicornHorn(): Swept {
  return sweep(
    [
      [0, 1.072, 0.128],
      [0.002, 1.138, 0.162],
      [0.014, 1.2, 0.186],
      [-0.006, 1.262, 0.196],
      [-0.014, 1.326, 0.19],
      [0.004, 1.384, 0.18],
      [0.014, 1.418, 0.172],
    ],
    (t, a) => {
      const spiral = Math.cos(3 * a - 2 * Math.PI * 4.5 * t);
      // Knobbled at the root where it splits the skin, cleaner to the point.
      const knot = 1 + 0.12 * Math.exp(-(((t - 0.05) / 0.05) ** 2)) + 0.05 * Math.exp(-(((t - 0.34) / 0.04) ** 2));
      return taper(t, 0.036, 0.8) * knot * (1 + 0.3 * Math.sign(spiral) * Math.abs(spiral) ** 0.6 * (1 - 0.45 * t));
    },
    72,
    18,
  );
}
