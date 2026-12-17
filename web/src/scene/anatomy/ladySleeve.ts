import * as T from "three";

/**
 * The Templar queen's arms, after the Galaad queen miniature: bare from the
 * shoulder (the gown's folded band crosses the top of the arm, see
 * anatomy/ladyBodice), with a flared leather bracer from mid-forearm to the
 * wrist, edged in gilt. No plate anywhere. Built in the arm's pre-fit space
 * like the plate harness it replaces (templar.ts), so it rides the same
 * Arm/Elbow bones.
 */

export interface ArmColors {
  skin: number;
  bracer: number;
  trim: number;
}

type Add = (shape: T.BufferGeometry, color: number, x: number, y: number, z: number) => void;

/**
 * A tube lofted along a straight axis. Each row is [t along a→b, radius
 * across, radius front-to-back].
 */
function tube(a: T.Vector3, b: T.Vector3, rows: [number, number, number][], count = 20) {
  const axis = b.clone().sub(a);
  const q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), axis.clone().normalize());
  const v: number[] = [], idx: number[] = [];
  rows.forEach(([t, rx, rz], i) => {
    const c = a.clone().addScaledVector(axis, t);
    for (let j = 0; j < count; j++) {
      const th = (2 * Math.PI * j) / count;
      const p = new T.Vector3(rx * Math.sin(th), 0, rz * Math.cos(th)).applyQuaternion(q).add(c);
      v.push(p.x, p.y, p.z);
      if (i) {
        const p0 = (i - 1) * count + j, p1 = (i - 1) * count + ((j + 1) % count);
        idx.push(p0, p1, p0 + count, p1, p1 + count, p0 + count);
      }
    }
  });
  const last = (rows.length - 1) * count;
  for (let j = 1; j < count - 1; j++) idx.push(0, j + 1, j, last, last + j, last + j + 1);
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(v, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * @param s      +1 the figure's left arm, -1 the right.
 * @param x      shoulder x (templar.ts `s * shoulder`).
 * @param elbow  elbow centre, pre-fit.
 * @param wrist  end of the forearm, pre-fit; the hand seats just past it.
 */
export function ladyArm(add: Add, s: 1 | -1, x: number, elbow: T.Vector3, wrist: T.Vector3, c: ArmColors) {
  const put = (g: T.BufferGeometry, color: number) => add(g, color, 0, 0, 0);
  // The shoulder cap starts up inside the shoulder shell (ladyBodice), so the
  // arm grows out of the body with no seam or gap however it swings.
  const shoulder = new T.Vector3(x - s * 0.036, 0.773, 0.014);
  // Slender upper arm: round deltoid, a little fuller at the biceps, narrow above the elbow.
  // Pre-fit x is squeezed to 0.795, so the across radius is set wider to come out round.
  put(
    tube(shoulder, elbow, [
      [-0.07, 0.008, 0.009],
      [-0.025, 0.04, 0.036],
      [0.06, 0.057, 0.051],
      [0.18, 0.063, 0.055],
      [0.39, 0.056, 0.047],
      [0.68, 0.051, 0.042],
      [0.92, 0.04, 0.033],
      [1.04, 0.038, 0.032],
    ]),
    c.skin,
  );
  put(new T.SphereGeometry(1, 16, 10).scale(0.04, 0.035, 0.033).translate(elbow.x, elbow.y, elbow.z), c.skin);
  // Forearm: full below the elbow, tapering to a slim wrist.
  put(
    tube(elbow, wrist, [
      [-0.04, 0.039, 0.032],
      [0.18, 0.041, 0.033],
      [0.5, 0.036, 0.029],
      [0.85, 0.031, 0.025],
      [1.02, 0.03, 0.024],
    ]),
    c.skin,
  );
  // The bracer: leather laced over the forearm, flaring wide toward the
  // elbow and fitted at the wrist, with a gilt rim at both ends.
  put(
    tube(elbow, wrist, [
      [0.36, 0.05, 0.041],
      [0.42, 0.047, 0.038],
      [0.62, 0.04, 0.032],
      [0.85, 0.035, 0.028],
      [0.98, 0.034, 0.028],
    ]),
    c.bracer,
  );
  // Gilt rims: short bands just proud of the leather at each end.
  put(tube(elbow, wrist, [[0.352, 0.0525, 0.0435], [0.372, 0.0525, 0.0435]]), c.trim);
  put(tube(elbow, wrist, [[0.962, 0.0362, 0.0298], [0.982, 0.0362, 0.0298]]), c.trim);
  // Lacing studs down its outer face.
  const along = wrist.clone().sub(elbow);
  const out = new T.Vector3(s, 0, 0.2).normalize();
  for (let k = 0; k < 4; k++) {
    const t = 0.5 + k * 0.13;
    const r = 0.044 - 0.009 * ((t - 0.42) / 0.56);
    const p = elbow.clone().addScaledVector(along, t).addScaledVector(out, r);
    put(new T.SphereGeometry(0.0038, 6, 4).translate(p.x, p.y, p.z), c.trim);
  }
}
