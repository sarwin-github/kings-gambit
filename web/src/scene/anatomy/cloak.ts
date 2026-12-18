import * as T from "three";
import type { Tools } from "../templar";
import { wizardLift } from "../portraits";
import { insideMantle, type MantleOptions } from "./drape";

type Add = Tools["add"];

/**
 * The wizard's travelling cloak: a heavy, open-fronted cloak that falls from
 * under the capelet to the ankles, over the pale robe, with an embroidered
 * border down both front edges and round the hem (a contrasting band, edged
 * in metal cord and studded with lozenges).
 *
 * It is built in the Torso part, which lifts the ribcage (wizardLift) after
 * the fact, so every point is designed at its final height and then lowered
 * through the inverse lift. Fitted to the robe as measured in the bind pose:
 * body about +-0.15 wide and +-0.14 deep, the staff at x -0.27, the arms
 * clear of x 0.17 from the shoulders down.
 */
export const CLOAK_CLOTH = [0x8d97a6, 0x6c7482, 0x1c2433, 0x2a3242, 0xb8bfca, 0x2f3a4f, 0xe8e0c8, 0x5a1f24];

export function wizardCloak(add: Add, white: boolean, royal: boolean, plain: boolean, capelet?: MantleOptions) {
  const cloth = white ? 0x8d97a6 : 0x1c2433,
    lining = white ? 0x6c7482 : 0x2a3242,
    band = royal ? (white ? 0xe8e0c8 : 0x5a1f24) : white ? 0xb8bfca : 0x2f3a4f,
    cord = royal ? 0xccaa63 : white ? 0xc9ccd1 : 0x9aa3ad;
  const smooth = T.MathUtils.smoothstep;
  // Final heights, from the top (hidden under the capelet) to the hem.
  const top = 1.06, hem = 0.045;
  const unlift = (Y: number) => {
    let y = Y;
    for (let k = 0; k < 6; k++) y = Y - wizardLift(y);
    return y;
  };
  // t runs 0 (top) to 1 (hem); a is the angle round the body, 0 at the front.
  const opening = (t: number) => 0.95 - 0.2 * smooth(t, 0, 0.5);
  const point = (t: number, a: number, inset: number) => {
    const Y = top - (top - hem) * t;
    // Narrow at the top, so it starts inside the capelet; then wide enough to
    // clear the robe, with extra depth at the back where the drape bulges.
    const grow = smooth(t, 0.04, 0.2), back = Math.max(0, -Math.cos(a));
    // (A fuller flare and a bulge at the back read as a hump and a barrel.)
    const rx = 0.158 + 0.016 * grow + 0.058 * smooth(t, 0.3, 0.95),
      rz = (0.121 + 0.018 * smooth(t, 0.08, 0.39) + 0.065 * smooth(t, 0.3, 0.95)) * (1 + 0.04 * back * grow + 0.03 * back * smooth(t, 0.5, 0.85));
    // Heavy cloth: folds deepen toward the hem, at uneven frequencies. They
    // only billow outward, so they never dip into the robe beneath.
    // Few, broad, rounded folds falling from the shoulders, as heavy wool
    // hangs, with narrower ones between, deepening toward the hem.
    const wave = 0.6 * Math.sin(7 * a + 0.3 + 0.8 * Math.sin(2 * a)) + 0.28 * Math.sin(12 * a + 1.9) + 0.12 * Math.sin(4 * a);
    const fold = 1 + 0.115 * t ** 1.2 * (0.5 + 0.5 * wave);
    // Slight wrinkles: fine creases that run down the cloth and drift
    // sideways as they fall, with a few shallow horizontal ones where the
    // cloak gathers under the capelet. Outward only, a few millimetres.
    const crease = (0.5 + 0.5 * Math.sin(37 * a + 7 * t + 1.6 * Math.sin(11 * a + 3 * t))) ** 3;
    const fine = (0.5 + 0.5 * Math.sin(71 * a - 13 * t + 2.3 * Math.sin(5 * a))) ** 4;
    const gather = (0.5 + 0.5 * Math.sin(60 * t + 3 * Math.sin(7 * a))) ** 3 * (1 - smooth(t, 0.05, 0.3));
    const wrinkle = 0.0042 * crease * (0.35 + 0.65 * smooth(t, 0.1, 0.9)) + 0.0018 * fine + 0.0028 * gather;
    // The open edges swing slightly forward as the cloak hangs.
    const lift = -0.01 * t * t * Math.cos(2 * a) + 0.012 * t ** 3 * wave;
    // Shallow pleats radiate down from the shoulder seam.
    const pleat = 0.006 * back * (0.5 + 0.5 * Math.cos(19 * a + 0.5 * wave))
      * smooth(t, 0.06, 0.21) * (1 - smooth(t, 0.3, 0.54));
    const p = new T.Vector3((rx * fold + wrinkle - inset) * Math.sin(a), unlift(Y + lift), -0.006 + (rz * fold + wrinkle + pleat - inset) * Math.cos(a));
    // Where the capelet covers it, the cloak gathers in under it instead of
    // standing out past the capelet's folds.
    const room = capelet ? insideMantle(capelet, p.x, p.y, p.z) : null;
    if (room !== null) {
      const dz = p.z - 0.008, r = Math.hypot(p.x, dz);
      if (r > room) {
        p.x *= room / r;
        p.z = 0.008 + dz * (room / r);
      }
    }
    return p;
  };
  // Fine enough for the wrinkles to resolve.
  const rows = 64, cols = 112;
  const sheet = (inset: number, flip: boolean, from = 0, to = 1, a0 = (t: number) => opening(t), a1 = (t: number) => 2 * Math.PI - opening(t), count = rows, span = cols) => {
    const pos: number[] = [], idx: number[] = [];
    for (let j = 0; j <= count; j++) {
      const t = from + ((to - from) * j) / count;
      for (let i = 0; i <= span; i++) {
        const a = a0(t) + ((a1(t) - a0(t)) * i) / span;
        pos.push(...point(t, a, inset).toArray());
        if (i && j) {
          const p0 = (j - 1) * (span + 1) + i - 1, p1 = p0 + 1, p2 = p0 + span + 1, p3 = p2 + 1;
          if (flip) idx.push(p0, p1, p2, p1, p3, p2);
          else idx.push(p0, p2, p1, p1, p2, p3);
        }
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  add(sheet(0, false), cloth, 0, 0, 0);
  add(sheet(0.005, true), lining, 0, 0, 0);

  // The embroidered border: a band down each front edge and round the hem.
  const width = 0.13, hemBand = 0.06;
  add(sheet(-0.0016, false, 0.08, 1, (t) => opening(t), (t) => opening(t) + width, rows, 2), band, 0, 0, 0);
  add(sheet(-0.0016, false, 0.08, 1, (t) => 2 * Math.PI - opening(t) - width, (t) => 2 * Math.PI - opening(t), rows, 2), band, 0, 0, 0);
  add(sheet(-0.0016, false, 1 - hemBand, 1, (t) => opening(t) + width, (t) => 2 * Math.PI - opening(t) - width, 3, cols), band, 0, 0, 0);
  const tube = (points: T.Vector3[]) => add(new T.TubeGeometry(new T.CatmullRomCurve3(points), points.length * 2, 0.0026, 5), cord, 0, 0, 0);
  const line = (n: number, f: (u: number) => [number, number]) =>
    Array.from({ length: n + 1 }, (_, k) => {
      const [t, a] = f(k / n);
      return point(t, a, -0.0034);
    });
  const down = (u: number) => 0.08 + 0.92 * u;
  for (const side of [1, -1]) {
    const edge = (t: number, d: number) => (side > 0 ? opening(t) + d : 2 * Math.PI - opening(t) - d);
    tube(line(30, (u) => [down(u), edge(down(u), 0.004)]));
    const inner = (u: number) => 0.08 + (1 - hemBand - 0.08) * u;
    tube(line(30, (u) => [inner(u), edge(inner(u), width)]));
  }
  tube(line(48, (u) => [1 - hemBand, opening(1) + width + u * (2 * Math.PI - 2 * opening(1) - 2 * width)]));
  tube(line(48, (u) => [0.996, opening(1) + u * (2 * Math.PI - 2 * opening(1))]));
  if (plain) return;
  // Lozenges and beads alternating along the band's centre line.
  const stud = (t: number, a: number, k: number) => {
    const p = point(t, a, -0.004);
    const g = k % 2 ? new T.SphereGeometry(0.0034, 6, 4) : new T.OctahedronGeometry(0.0062, 0).scale(0.75, 1.15, 0.45).rotateY(a);
    add(g, cord, p.x, p.y, p.z);
  };
  for (const side of [1, -1]) {
    for (let k = 0; k < 30; k++) {
      const t = 0.11 + (0.86 - 0.11) * (k / 29);
      stud(t, side > 0 ? opening(t) + width / 2 : 2 * Math.PI - opening(t) - width / 2, k);
    }
  }
  const from = opening(1) + width, to = 2 * Math.PI - opening(1) - width;
  for (let k = 0; k < 40; k++) stud(1 - hemBand / 2, from + ((to - from) * (k + 0.5)) / 40, k);
}

/**
 * Under a cloak, the robe's long hanging drape on the staff side (below the
 * arm, out to x -0.33) would hang outside the cloak's side panel. Fold it in
 * against the body so the cloak covers it. Measured on the dressed robe:
 * the drape is Torso-skinned, from y 0.42 up to the arm at y 1.0.
 */
export function tuckUnderCloak(scene: T.Object3D) {
  const robe = scene.getObjectByName("robes") as T.SkinnedMesh | undefined;
  if (!robe) return;
  const torso = robe.skeleton.bones.findIndex((b) => b.name === "Torso");
  const p = robe.geometry.getAttribute("position"),
    index = robe.geometry.getAttribute("skinIndex"),
    weight = robe.geometry.getAttribute("skinWeight");
  const smooth = T.MathUtils.smoothstep;
  const flap = new Uint8Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    if (x > -0.12 || index.getX(i) !== torso) continue;
    const w = weight.getX(i);
    // The long sleeve hanging under the elbow (skinned part torso, part arm)
    // stretches into a sheet over the cloak when the arm comes forward to
    // the staff: mark it, to be cut away below.
    // So does the back of the sleeve, under the cloak's staff-side panel.
    const z = p.getZ(i);
    if (w > 0.04 && w < 0.9 && y < 1.0 && ((x < -0.16 && z < 0.065) || z < -0.02)) {
      flap[i] = 1;
      continue;
    }
    if (w < 0.6 || x > -0.15) continue;
    const fold = smooth(y, 0.36, 0.46) * (1 - smooth(y, 0.94, 1.02));
    p.setX(i, x - (x + 0.15) * 0.82 * fold);
    p.setZ(i, p.getZ(i) * (1 - 0.25 * fold));
  }
  // Whatever of the drape still stands outside the cloak's back and staff-side
  // panel (it showed as a ragged grey strip down the king's back) is drawn in
  // just under the cloth. Same shell as wizardCloak, without its folds.
  const top = 1.06, hem = 0.045;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if ((x > -0.02 && z > -0.055) || z > 0.03 || y < 0.5 || y > 0.99 || index.getX(i) !== torso || weight.getX(i) < 0.6) continue;
    const t = (top - y) / (top - hem), grow = smooth(t, 0.04, 0.2);
    const a = Math.atan2(x, z + 0.006), back = Math.max(0, -Math.cos(a));
    const rx = 0.158 + 0.016 * grow + 0.095 * smooth(t, 0.3, 0.95);
    const rz = (0.113 + 0.024 * smooth(t, 0.08, 0.39) + 0.065 * smooth(t, 0.3, 0.95)) * (1 + 0.04 * back * grow + 0.03 * back * smooth(t, 0.5, 0.85));
    const e = Math.hypot(x / rx, (z + 0.006) / rz);
    // The back of the robe under the cloak rides the trunk only: the few
    // per cent of arm weight it kept from the scan swung it out through the
    // cloak's staff-side panel as the staff arm moved.
    if (z < -0.02 && y < 0.9) {
      weight.setXYZW(i, 1, 0, 0, 0);
      weight.needsUpdate = true;
    }
    // 0.92, not 0.95: at 0.95 the idle's sway still pushed the staff-side
    // back of the robe a couple of millimetres through the cloak.
    if (e <= 0.92) continue;
    const k = 0.92 / e;
    p.setX(i, x * k);
    p.setZ(i, (z + 0.006) * k - 0.006);
  }
  // Below the knees the robe's back folds stood almost against the cloak
  // (a fold behind the staff-side calf broke through it in mid-stride): ease
  // the skirt's back half in, so the striding leg keeps it under the cloth.
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (y < 0.06 || y > 0.5 || z > 0.03) continue;
    const t = (top - y) / (top - hem);
    const a = Math.atan2(x, z + 0.006), back = Math.max(0, -Math.cos(a));
    const rx = 0.158 + 0.016 + 0.095 * smooth(t, 0.3, 0.95);
    const rz = (0.127 + 0.027 + 0.1 * smooth(t, 0.3, 0.95)) * (1 + 0.1 * back + 0.1 * back * smooth(t, 0.5, 0.85));
    // Tighter toward the hem at the back, where the cloak swings with the
    // thighs and the robe with the shins: in the idle's knee flex the robe's
    // back hem came out through the cloak.
    const e = Math.hypot(x / rx, (z + 0.006) / rz), limit = 0.8 - (0.06 + 0.2 * back) * (1 - smooth(y, 0.08, 0.3));
    if (e <= limit) continue;
    // Fade the pull out toward the open front edges and above the knee.
    const k = 1 - (1 - limit / e) * smooth(-z, -0.03, 0.04) * (1 - smooth(y, 0.38, 0.5));
    p.setX(i, x * k);
    p.setZ(i, (z + 0.006) * k - 0.006);
  }
  p.needsUpdate = true;
  const raw = robe.geometry.index!.array, keep: number[] = [];
  for (let j = 0; j < raw.length; j += 3)
    if (flap[raw[j]] + flap[raw[j + 1]] + flap[raw[j + 2]] < 2) keep.push(raw[j], raw[j + 1], raw[j + 2]);
  robe.geometry.setIndex(keep);
  robe.geometry.computeBoundingSphere();
  swingWithStride(scene);
}

/**
 * The cloak is cut in the Torso part, so it hung rigid while the legs strode
 * through it: the trailing calf and heel poked out of its back. A heavy
 * cloak is kicked along by the legs below the knee: hand the skirt of it,
 * increasingly toward the hem, to the thigh on its own side (shared at the
 * centre of the back, where the two legs' swings cancel).
 */
function swingWithStride(scene: T.Object3D) {
  const body = scene.getObjectByName("Livery") as T.SkinnedMesh | undefined;
  if (!body?.isSkinnedMesh) return;
  const bones = body.skeleton.bones.map((b) => b.name);
  const torso = bones.indexOf("Torso"),
    left = bones.indexOf("BootL"),
    right = bones.indexOf("BootR"),
    kneeL = bones.indexOf("KneeL"),
    kneeR = bones.indexOf("KneeR");
  if (torso < 0 || left < 0 || right < 0 || kneeL < 0 || kneeR < 0) return;
  const smooth = T.MathUtils.smoothstep;
  const p = body.geometry.getAttribute("position"),
    index = body.geometry.getAttribute("skinIndex"),
    weight = body.geometry.getAttribute("skinWeight");
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    // Only the cloak hangs this low in the Torso part of a cloaked caster.
    if (y > 0.62 || index.getX(i) !== torso || weight.getX(i) < 0.99) continue;
    // Mostly the back and sides: the open front edges hang from the shoulders
    // (kicked forward with the leading leg they stood off like a sheet).
    const share = 0.85 * (1 - smooth(y, 0.05, 0.6)) * (0.3 + 0.7 * smooth(-p.getZ(i), -0.06, 0.06));
    const toLeft = smooth(p.getX(i), -0.12, 0.12);
    // The hem on each side is also lifted by that leg's bent knee, so the
    // trailing heel stays under it.
    const own = Math.max(toLeft, 1 - toLeft),
      lift = 0.5 * (1 - smooth(y, 0.05, 0.32)) * smooth(own, 0.6, 0.9);
    const isLeft = toLeft >= 0.5;
    index.setXYZW(i, torso, isLeft ? left : right, isLeft ? kneeL : kneeR, isLeft ? right : left);
    weight.setXYZW(i, 1 - share, share * own * (1 - lift), share * own * lift, share * (1 - own));
  }
  index.needsUpdate = true;
  weight.needsUpdate = true;
}

/**
 * Final settling of the robe under a cloak (king and rook), in the figure's
 * finished shape (after the floor-length skirt and the proportion passes,
 * which tuckUnderCloak runs before). Below the knee the robe swung with the
 * shins and the cloak with the thighs, so in the idle's knee flex the back
 * of the robe's hem came out through the cloak. Behind the legs, the robe's
 * skirt now takes the skin weights of the cloak beside it (blended in from
 * the sides, so nothing seams), and anything of it within a centimetre of
 * the cloak's inner face is drawn in under it. The open front is untouched.
 */
export function settleUnderCloak(scene: T.Object3D) {
  const robe = scene.getObjectByName("robes") as T.SkinnedMesh | undefined;
  const body = scene.getObjectByName("Livery") as T.SkinnedMesh | undefined;
  if (!robe?.isSkinnedMesh || !body?.isSkinnedMesh) return;
  const part = (robe.geometry.userData.wizard as { part: Uint8Array } | undefined)?.part;
  const smooth = T.MathUtils.smoothstep;
  const lp = body.geometry.getAttribute("position"),
    li = body.geometry.getAttribute("skinIndex"),
    lw = body.geometry.getAttribute("skinWeight");
  const rp = robe.geometry.getAttribute("position"),
    ri = robe.geometry.getAttribute("skinIndex"),
    rw = robe.geometry.getAttribute("skinWeight");
  // The cloak's inner face: least radius round the body axis per height and
  // bearing, and a coarse grid of its vertices for their weights.
  // Up to the capelet's hem at the back (top), the skirt only below `low`:
  // between the two the robe's back folds stood out over the cloak's top
  // edge, showing as pale shards under the capelet.
  const A = 72, DY = 0.02, cell = 0.03, low = 0.85, top = 1.08;
  const radial = new Map<number, number>(), grid = new Map<string, number[]>();
  const bearing = (x: number, z: number) => Math.floor(((Math.atan2(x, z + 0.006) + Math.PI) / (2 * Math.PI)) * A) % A;
  for (let i = 0; i < lp.count; i++) {
    const x = lp.getX(i), y = lp.getY(i), z = lp.getZ(i);
    if (y < 0.01 || y > top) continue;
    const k = Math.floor(y / DY) * A + bearing(x, z), r = Math.hypot(x, z + 0.006);
    radial.set(k, Math.min(radial.get(k) ?? Infinity, r));
    const g = Math.round(x / cell) + "," + Math.round(y / cell) + "," + Math.round(z / cell);
    const list = grid.get(g);
    if (list) list.push(i);
    else grid.set(g, [i]);
  }
  if (!radial.size) return;
  const nearest = (x: number, y: number, z: number) => {
    let best = -1, bd = Infinity;
    const gx = Math.round(x / cell), gy = Math.round(y / cell), gz = Math.round(z / cell);
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++)
        for (let c = -1; c <= 1; c++)
          for (const i of grid.get(gx + a + "," + (gy + b) + "," + (gz + c)) ?? []) {
            const d = (lp.getX(i) - x) ** 2 + (lp.getY(i) - y) ** 2 + (lp.getZ(i) - z) ** 2;
            if (d < bd) (bd = d), (best = i);
          }
    return best;
  };
  for (let i = 0; i < rp.count; i++) {
    if (part && part[i] !== 0) continue;
    const x = rp.getX(i), y = rp.getY(i), z = rp.getZ(i);
    if (y > top || z > (y > low ? -0.05 : 0.02)) continue;
    // Ride with the cloak behind the legs, below the knee.
    const k = smooth(-z, 0.03, 0.1) * (1 - smooth(y, 0.3, 0.5));
    if (k > 0) {
      const j = nearest(x, y, z);
      if (j >= 0) {
        const mix = new Map<number, number>();
        for (let n = 0; n < 4; n++) {
          mix.set(ri.getComponent(i, n), (mix.get(ri.getComponent(i, n)) ?? 0) + rw.getComponent(i, n) * (1 - k));
          mix.set(li.getComponent(j, n), (mix.get(li.getComponent(j, n)) ?? 0) + lw.getComponent(j, n) * k);
        }
        const best = [...mix].sort((a, b) => b[1] - a[1]).slice(0, 4);
        const total = best.reduce((t, e) => t + e[1], 0) || 1;
        for (let n = 0; n < 4; n++) {
          ri.setComponent(i, n, best[n]?.[0] ?? 0);
          rw.setComponent(i, n, (best[n]?.[1] ?? 0) / total);
        }
      }
    }
    // A centimetre inside the cloak's inner face, wherever the cloak is.
    const b = bearing(x, z), yb = Math.floor(y / DY);
    let face = Infinity;
    for (let dy = -1; dy <= 1; dy++)
      for (let da = -1; da <= 1; da++) face = Math.min(face, radial.get((yb + dy) * A + ((b + da + A) % A)) ?? Infinity);
    const r = Math.hypot(x, z + 0.006), room = face - 0.012;
    if (face < Infinity && r > room && room > 0.03) {
      const s = room / r;
      rp.setX(i, x * s);
      rp.setZ(i, (z + 0.006) * s - 0.006);
    }
  }
  rp.needsUpdate = true;
  ri.needsUpdate = true;
  rw.needsUpdate = true;
}
