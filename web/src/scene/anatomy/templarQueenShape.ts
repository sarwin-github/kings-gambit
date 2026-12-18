import * as T from "three";
import { warpTorso } from "./torsoShape";
import { lengthenBody, scaleHead } from "./proportions";
import { thinLimbs } from "./slim";

const smooth = T.MathUtils.smoothstep;
const band = (y: number, a: number, b: number, c: number, d: number) => smooth(y, a, b) * (1 - smooth(y, c, d));
/** A soft ramp: 0 well below 0, d well above it, rounded over ±w. */
const excess = (d: number, w: number) => (d <= -w ? 0 : d >= w ? d : ((d + w) * (d + w)) / (4 * w));

/**
 * The Templar queen's figure, after the sorceress reference: an athletic
 * hourglass about 7.5 heads tall. Runs after templarProportions.
 *
 * - Longer legs (thigh and shin), so the hips sit near half her height and
 *   her head reads smaller against the body (board height is measured before
 *   this, so it changes ratios, not size); the head a touch smaller again.
 * - Her waist raised to the natural waist: the belt (at the top of the
 *   pelvis) rides up, the hips below it lengthen into a longer curve and the
 *   ribcage above it shortens.
 * - A cinched waist, shallower from the side; full, rounded hips and seat; a
 *   wider chest under
 *   the arms; the gown below the hips falls closer to the thighs before it
 *   flares, so the hip line reads instead of a tent.
 *
 * Every band is placed from the figure's own joints (the Torso bone at the
 * top of the pelvis, the shoulder joints), measured after the legs are
 * lengthened. Arms (and the candle and dagger in the hands) ride rigidly.
 */
export function templarQueenShape(root: T.Object3D) {
  const rigid = (bone: string) => bone.startsWith("Arm") || bone.startsWith("Elbow") || bone.startsWith("Wrist");
  // Thigh and shin: from above the ankle to below the hip joints.
  const hipJoint = jointY(root, "BootL");
  if (!isFinite(hipJoint)) return;
  lengthenBody(root, [{ from: 0.12, to: hipJoint - 0.045, scale: 1.1 }]);
  scaleHead(root, 0.95, -0.03);

  const pelvis = jointY(root, "Torso");
  const shoulder = Math.max(jointY(root, "ArmL"), jointY(root, "ArmR"));
  if (!isFinite(pelvis) || !isFinite(shoulder)) return;
  const L = shoulder - pelvis;
  // u: 0 at the top of the pelvis, 1 at the shoulder joints.
  const at = (y: number) => (y - pelvis) / L;
  // The belt sits about 0.08 L above the pelvis: raise it by `rise`.
  const rise = 0.115 * L;
  warpTorso(
    root,
    (p, spine) => {
      const u = at(p.y);
      // The body's own centre line runs a little in front of the spine.
      const cz = spine.z + 0.04;
      const x = p.x - spine.x, z = p.z - cz;
      const front = smooth(z, -0.01, 0.05), back = 1 - smooth(z, -0.05, 0.01);

      // Slim, not stout: a small waist, a lean ribcage and a slight trunk,
      // the hips curving out from the waist but no wider than the body is.
      const shelf = band(u, -0.4, -0.15, 0.0, 0.15);
      const waist = band(u, -0.12, 0.02, 0.24, 0.48);
      const ribs = band(u, 0.3, 0.5, 0.62, 0.8);
      const chest = band(u, 0.6, 0.75, 0.9, 1.0);
      const kx = 1 - 0.12 * shelf - 0.19 * waist - 0.11 * ribs - 0.06 * chest;
      let kz = 1 - (0.18 + 0.06 * back) * waist - 0.06 * ribs * back;
      // The belly flat under the belt.
      kz -= 0.08 * front * band(u, -0.35, -0.15, 0.05, 0.2);
      let nx = x * kx, nz = z * kz;

      // The gown hugs the hips, then falls in one line that widens gently to
      // the hem, with less cloth everywhere (only its outer folds are taken in: the
      // legs inside keep their place and their room to stride).
      // One smooth amount from the hips to the hem (a band that let go below
      // the knee put a hard break in the gown's line).
      // It starts below the low hip, which keeps its width: waist, high hip,
      // the fuller low hip and upper thigh, then the fall (taken in from the
      // belt down, the gown read as a cone).
      const take = 0.32 * (1 - smooth(u, -0.6, -0.12)) * (0.3 + 0.7 * smooth(u, -2.0, -0.9));
      if (take > 0) {
        const ax = Math.abs(nx);
        nx = Math.sign(nx) * (ax - take * excess(ax - 0.125, 0.02));
      }
      // From the side, hips are shallower than they are wide: take in the
      // gown's ease before the belly and thighs and behind the seat.
      const deep = (1 - smooth(u, -0.15, 0.1)) * (0.15 + 0.85 * smooth(u, -2.0, -0.9));
      if (deep > 0) {
        const az = Math.abs(nz);
        nz = Math.sign(nz) * (az - deep * (nz > 0 ? 0.45 : 0.5) * excess(az - 0.1, 0.02));
      }
      // The seat rounds out over a hand's breadth below the belt rather than
      // stepping out right under it (a ledge, from the side).
      const seat = back * band(u, -0.75, -0.2, -0.04, 0.06);
      if (seat > 0) nz += 0.35 * seat * excess(-nz - 0.075, 0.015);

      // The fitted gown already includes its chest profile in portraits.ts.
      const ax = Math.abs(x);

      // A woman's shoulders: narrower than her low hips, the deltoids about
      // 1.65 head-widths across. The arms ride in with their joints (rigid),
      // the neck and head (above the band) keep their width.
      const narrow = 0.42 * band(u, 0.5, 0.85, 1.12, 1.24);
      if (narrow > 0) nx = Math.sign(nx) * (Math.abs(nx) - narrow * excess(Math.abs(nx) - 0.075, 0.025));

      // Raise the waist: zero at the hips and at the top of the bodice.
      let dy = rise * smooth(u, -0.45, 0.08) * (1 - smooth(u, 0.08, 0.85));
      // Shoulders that slope from the neck instead of standing square.
      dy -= 0.2 * excess(ax - 0.085, 0.03) * band(u, 0.82, 0.95, 1.12, 1.25);
      return new T.Vector3(spine.x + nx, p.y + dy, cz + nz);
    },
    rigid,
  );
  hipLine(root, rigid);
  // The leather and both gilt rims span the first 6 cm above the pelvis.
  // Widen the finished waist together with the skirt and bodice beneath it.
  warpTorso(root, (p, spine) => {
    const belt = band(p.y - spine.y, -0.085, -0.004, 0.062, 0.143);
    // Raise the fitted front relative to the belt centre. Ease the lift
    // back to zero at the collar, keeping the arms and shoulders seated.
    const h = p.y - spine.y - 0.028;
    const front = smooth(p.z - spine.z, 0.018, 0.086);
    const lift = 0.2 * Math.min(0.18, Math.max(0, h)) * band(h, 0.034, 0.115, 0.178, 0.302) * front;
    return new T.Vector3(p.x + (p.x - spine.x) * 0.1 * belt, p.y + lift, p.z);
  }, rigid);
  // Slender upper arms and shoulder caps (the hands, candle and dagger keep
  // their size: thinning stops above the forearm and beyond the arm's skin).
  thinLimbs(root, (["L", "R"] as const).map((s) => ({ bone: "Arm" + s, amount: 0.05, amountEnd: 0.12, reach: 0.17, radius: 0.08 })));
}

/**
 * The gown's line from the belt down, eased onto a measured target. The
 * warp above left a step right under the belt (the half-width jumped from
 * 8.6 to 12.2 cm within 2.5 cm, and the front bulged out by 3 cm as a
 * pooch), then a cone that kept widening to the hem with no hip to it.
 *
 * Now, measured below the belt: the hip curves out over about 12 cm to its
 * widest, holds there over the seat and upper thigh, then the cloth falls
 * in an A-line that meets the gown's own flare above the knee (the hem is
 * untouched). The front runs flat down from the belt over the belly; the
 * seat rounds out behind. Only cloth beyond a core about the legs moves,
 * so the legs inside keep their place and their room to stride.
 */
function hipLine(root: T.Object3D, rigid: (bone: string) => boolean) {
  const skirt = root.getObjectByName("Skirt") as T.SkinnedMesh | undefined;
  const pelvis = jointY(root, "Torso");
  if (!skirt || !isFinite(pelvis)) return;
  root.updateMatrixWorld(true);
  const toRoot = new T.Matrix4().copy(root.matrixWorld).invert();
  const spineBone = root.getObjectByName("Torso")!;
  const spine = new T.Vector3().setFromMatrixPosition(spineBone.matrixWorld).applyMatrix4(toRoot);
  const cz = spine.z + 0.04;
  // The skirt's silhouette per centimetre: half-width, front and back.
  const STEP = 0.01, N = 140;
  const wid = new Float32Array(N), fr = new Float32Array(N).fill(-1), bk = new Float32Array(N).fill(-1);
  {
    const p = skirt.geometry.getAttribute("position");
    const into = new T.Matrix4().copy(skirt.matrixWorld).premultiply(toRoot);
    const v = new T.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(into);
      const k = Math.round(v.y / STEP);
      if (k < 0 || k >= N) continue;
      const x = Math.abs(v.x - spine.x), z = v.z - cz;
      wid[k] = Math.max(wid[k], x);
      if (x < 0.04) {
        if (z > 0) fr[k] = Math.max(fr[k], z);
        else bk[k] = Math.max(bk[k], -z);
      }
    }
  }
  // The gown's rings don't fall on every centimetre (some bins held only the
  // inner layer): the silhouette is the most over two centimetres either way.
  for (const a of [wid, fr, bk]) {
    const raw = a.slice();
    for (let k = 0; k < N; k++) for (let j = Math.max(0, k - 2); j <= Math.min(N - 1, k + 2); j++) a[k] = Math.max(a[k], raw[j]);
  }
  const at = (a: Float32Array, y: number) => {
    const t = y / STEP, k = Math.floor(t), j = Math.min(N - 1, k + 1);
    return k < 0 ? a[0] : a[k] + (a[j] - a[k]) * (t - k);
  };
  // The belt's lower edge; the eased span below it.
  const belt = pelvis + 0.008, SPAN = 0.32;
  const w0 = at(wid, belt), f0 = at(fr, belt), b0 = at(bk, belt);
  const wEnd = at(wid, belt - SPAN), fEnd = at(fr, belt - SPAN), bEnd = at(bk, belt - SPAN);
  if (!(w0 > 0.05 && wEnd > w0 && f0 > 0 && b0 > 0)) return;
  // Targets by depth below the belt, as a fraction of the way to the end.
  const hip = Math.min(at(wid, belt - 0.12), w0 + 0.052);
  const curve = (d: number, keys: [number, number][]) => {
    for (let i = 1; i < keys.length; i++)
      if (d <= keys[i][0]) {
        const [d0, v0] = keys[i - 1], [d1, v1] = keys[i];
        return v0 + (v1 - v0) * T.MathUtils.smootherstep(d, d0, d1);
      }
    return keys[keys.length - 1][1];
  };
  const wKeys: [number, number][] = [[0, w0], [0.13, hip], [0.2, hip + 0.004], [SPAN, wEnd]];
  const fKeys: [number, number][] = [[0, f0], [0.06, f0 + 0.012], [0.16, Math.max(f0 + 0.03, at(fr, belt - 0.16) - 0.006)], [SPAN, fEnd]];
  const bKeys: [number, number][] = [[0, b0], [0.1, b0 + 0.022], [0.17, b0 + 0.03], [SPAN, bEnd]];
  const CORE = 0.065;
  const fit = (r: number, from: number, to: number) => (r <= CORE || from <= CORE + 1e-3 ? r : CORE + (r - CORE) * (to - CORE) / (from - CORE));
  warpTorso(
    root,
    (p) => {
      const d = belt - p.y;
      if (d <= 0 || d >= SPAN) return p;
      // Fade the change in over the first centimetre under the belt.
      const k = smooth(d, 0, 0.012);
      const x = p.x - spine.x, z = p.z - cz, ax = Math.abs(x);
      const nx = Math.sign(x) * fit(ax, at(wid, p.y), curve(d, wKeys));
      const nz = z >= 0 ? fit(z, at(fr, p.y), curve(d, fKeys)) : -fit(-z, at(bk, p.y), curve(d, bKeys));
      return new T.Vector3(spine.x + x + (nx - x) * k, p.y, cz + z + (nz - z) * k);
    },
    rigid,
  );
}

function jointY(root: T.Object3D, name: string) {
  root.updateMatrixWorld(true);
  const b = root.getObjectByName(name);
  if (!b) return NaN;
  const toRoot = new T.Matrix4().copy(root.matrixWorld).invert();
  return new T.Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(toRoot).y;
}
