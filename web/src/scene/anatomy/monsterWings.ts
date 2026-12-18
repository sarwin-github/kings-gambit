import * as T from "three";
import { sweep, type Pt, type Swept } from "./monsterHorns";

/**
 * The monster queen's wings (monsters.ts), in sculpt coordinates.
 *
 * A pair of half-folded bat wings growing out of the shoulder blades: a
 * fleshy arm bone rising up and back to a knuckled wrist above the shoulder,
 * a hooked thumb claw, and three long finger bones fanning down and out from
 * the wrist, their bare tips spurring past the edge. Between them hangs a
 * thin, veined membrane, scalloped and torn between the fingertips, billowing a little away from the back. The innermost panel runs from
 * the last finger back along the arm to the spine, so the wing is joined to
 * the back along its whole root rather than hung off one point.
 *
 * The membrane is two close sheets (the figure's material is one-sided), so it
 * reads from the front and the back. Every vertex carries how far it is from
 * the wing root (`flex`, 0 at the shoulder blade, 1 at the farthest tip): the
 * rig pins the wing to the chest and lets the outer wing flex on its own bone.
 */

export interface Wing {
  /** The arm bone and its fleshy root, in hide. */
  arm: Swept;
  /** Finger bones: dark horn, paling only at the bare spur (lane t eased toward the tip). */
  fingers: Swept[];
  /** The thumb claw. */
  thumb: Swept;
  /** The membrane: lane = (along, from the wrist 0 to the edge 1; across the panel 0..1). */
  membrane: Swept;
  /** Wing root on the shoulder blade, for the flex weights. */
  root: T.Vector3;
  /** The distance from the root that counts as the wing's far end. */
  span: number;
}

const V = (p: Pt) => new T.Vector3(...p);
const hash = (n: number) => {
  const s = Math.sin(n * 91.37 + 17.13) * 43758.5453;
  return s - Math.floor(s);
};

/** The wing on side s (+1 left, -1 right). */
export function queenWing(s: number): Wing {
  const root: Pt = [s * 0.072, 0.792, -0.168];
  const elbow: Pt = [s * 0.2, 0.95, -0.25];
  const wrist: Pt = [s * 0.3, 1.16, -0.272];
  // The arm runs on past the root a little way down the spine: the
  // membrane's inner edge is sewn to the back along it.
  const back: Pt = [s * 0.098, 0.61, -0.16];
  const fingerPaths: Pt[][] = [
    [wrist, [s * 0.38, 1.2, -0.29], [s * 0.46, 1.15, -0.315], [s * 0.52, 1.05, -0.34]],
    [wrist, [s * 0.38, 1.08, -0.305], [s * 0.44, 0.93, -0.325], [s * 0.47, 0.78, -0.335]],
    [wrist, [s * 0.33, 1.0, -0.3], [s * 0.37, 0.82, -0.3], [s * 0.37, 0.64, -0.28]],
  ];

  const arm = sweep(
    [root, [s * 0.128, 0.86, -0.214], elbow, [s * 0.262, 1.062, -0.266], wrist],
    (t) => {
      const knob = 0.32 * Math.exp(-(((t - 0.52) / 0.08) ** 2)) + 0.45 * Math.exp(-(((t - 1) / 0.08) ** 2));
      // Thick and fleshy where it leaves the shoulder blade.
      return (0.0125 + 0.022 * Math.pow(1 - T.MathUtils.smoothstep(t, 0, 0.3), 2)) * (1 + knob);
    },
    30,
    10,
  );
  const fingers = fingerPaths.map((path, k) =>
    sweep(
      path,
      (t) => {
        const knuckle = 0.35 * Math.exp(-(((t - 0.4) / 0.06) ** 2));
        return (0.0105 - 0.0012 * k) * (0.25 + 0.75 * (1 - t) ** 0.7) * (1 + knuckle);
      },
      28,
      8,
    ),
  ).map(({ geometry, lane }): Swept => ({ geometry, lane: (i) => {
    const [t, a] = lane(i);
    return [t ** 2.6, a];
  } }));
  const thumb = sweep(
    [wrist, [s * 0.312, 1.208, -0.264], [s * 0.306, 1.242, -0.246], [s * 0.288, 1.256, -0.222]],
    (t) => 0.009 * (0.08 + 0.92 * (1 - t) ** 0.9),
    14,
    8,
  );

  // Spars bounding each membrane panel, all starting at the wrist. The
  // membrane stops short of the fingertips so the spurs stand clear.
  const curve = (pts: Pt[]) => new T.CatmullRomCurve3(pts.map(V), false, "centripetal");
  const reach = 0.93;
  const spars: ((u: number) => T.Vector3)[] = fingerPaths.map((p) => {
    const c = curve(p);
    return (u: number) => c.getPointAt(u * reach);
  });
  {
    // Wrist, down the arm to the root, then along the back.
    const c = curve([wrist, [s * 0.262, 1.062, -0.266], elbow, [s * 0.128, 0.86, -0.214], root, back]);
    spars.push((u: number) => c.getPointAt(u));
  }
  const W = V(wrist);
  const verts: number[] = [], lanes: number[] = [], index: number[] = [];
  const NU = 18, NV = 22, THICK = 0.0024;
  const p = new T.Vector3(), n = new T.Vector3(), a = new T.Vector3(), b = new T.Vector3();
  for (let k = 0; k < spars.length - 1; k++) {
    const inner = k === spars.length - 2;
    // Away from the back: the side of the panel facing -z.
    n.crossVectors(a.copy(spars[k](1)).sub(W), b.copy(spars[k + 1](1)).sub(W)).normalize();
    if (n.z > 0) n.negate();
    const sag = inner ? 0.16 : 0.3;
    const grid: T.Vector3[] = [];
    for (let i = 0; i <= NU; i++) {
      const u = i / NU;
      for (let j = 0; j <= NV; j++) {
        const v = j / NV;
        a.copy(spars[k](u));
        b.copy(spars[k + 1](u));
        p.copy(a).lerp(b, v);
        // Scalloped, ragged trailing edge, drawn in toward the wrist between
        // the spars, with a couple of deeper tears.
        const rag = 1 + 0.35 * (hash(k * 31 + j) - 0.5) + (hash(k * 7 + j * 3) > 0.9 ? 0.9 : 0);
        const pull = sag * rag * Math.sin(Math.PI * v) * Math.pow(u, 3);
        p.lerp(W, Math.min(0.6, pull));
        // A slack billow away from the body.
        p.addScaledVector(n, 0.022 * Math.sin(Math.PI * v) * Math.sin(Math.PI * Math.min(1, u * 1.1)));
        grid.push(p.clone());
        lanes.push(u, v);
      }
    }
    // Two sheets: the outer one offset away from the body, the inner toward it.
    const base = verts.length / 3;
    for (const side of [1, -1]) {
      for (const q of grid) verts.push(q.x + n.x * THICK * side, q.y + n.y * THICK * side, q.z + n.z * THICK * side);
      if (side < 0) for (let i = 0; i < grid.length; i++) lanes.push(lanes[2 * (base + i)], lanes[2 * (base + i) + 1]);
    }
    const row = NV + 1, half = grid.length;
    for (let i = 0; i < NU; i++)
      for (let j = 0; j < NV; j++) {
        const a0 = base + i * row + j, b0 = a0 + 1, c0 = a0 + row, d0 = c0 + 1;
        // Winding chosen so the outer sheet faces n; the inner sheet is reversed.
        const outer = [a0, c0, b0, b0, c0, d0];
        const back = [a0, b0, c0, b0, d0, c0].map((x) => x + half);
        index.push(...outer, ...back);
      }
  }
  const membrane = new T.BufferGeometry();
  membrane.setAttribute("position", new T.Float32BufferAttribute(verts, 3));
  membrane.setIndex(index);
  membrane.computeVertexNormals();
  // Make the outer sheet face away from the body, whatever the spar order.
  {
    const nor = membrane.getAttribute("normal");
    let facing = 0;
    for (let i = 0; i < nor.count / 2; i++) facing += nor.getZ(i);
    if (facing > 0) {
      const idx = membrane.index!;
      for (let t = 0; t < idx.count; t += 3) {
        const x = idx.getX(t + 1);
        idx.setX(t + 1, idx.getX(t + 2));
        idx.setX(t + 2, x);
      }
      membrane.computeVertexNormals();
    }
  }

  const R = V(root);
  let span = 0;
  for (const path of fingerPaths) span = Math.max(span, V(path[path.length - 1]).distanceTo(R));
  return {
    arm,
    fingers,
    thumb,
    membrane: { geometry: membrane, lane: (i) => [lanes[2 * i], lanes[2 * i + 1]] },
    root: R,
    span,
  };
}

/**
 * As she falls on her back the wings splay out flat to either side, instead
 * of standing down through the floor under her (for the death clip).
 */
export function wingDeathTracks(): T.KeyframeTrack[] {
  const t = [0, 0.18, 0.72, 0.86];
  return (["L", "R"] as const).flatMap((side) => {
    const s = side === "L" ? 1 : -1;
    return [
      new T.NumberKeyframeTrack(`Wing${side}.rotation[y]`, t, [0, 0.12, -0.62, -0.58].map((v) => s * v)),
    ];
  });
}
