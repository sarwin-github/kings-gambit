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
 *   bust (two forms either side of the breastbone) and a wider chest under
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
      const kx = 1 - 0.12 * shelf - 0.15 * waist - 0.08 * ribs - 0.06 * chest;
      let kz = 1 - (0.18 + 0.06 * back) * waist - 0.06 * ribs * back;
      // The belly flat under the belt.
      kz -= 0.08 * front * band(u, -0.35, -0.15, 0.05, 0.2);
      let nx = x * kx, nz = z * kz;

      // The gown hugs the hips, then falls in one line that widens gently to
      // the hem, with less cloth everywhere (only its outer folds are taken in: the
      // legs inside keep their place and their room to stride).
      // One smooth amount from the hips to the hem (a band that let go below
      // the knee put a hard break in the gown's line).
      const take = 0.32 * (1 - smooth(u, -0.3, -0.05)) * (0.3 + 0.7 * smooth(u, -2.0, -0.9));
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

      // The bust under the corset: one soft, broad swell across the chest
      // with only a shallow valley at the breastbone (two narrow lobes read
      // as a pair of bulging eyes), round from the side and gone by the ribs.
      const ax = Math.abs(x);
      const lobe = Math.exp(-(((ax - 0.04) / 0.065) ** 2)) * 0.8 + 0.2 * Math.exp(-((ax / 0.07) ** 2));
      const fullness = Math.exp(-(((u - 0.7) / 0.17) ** 2)) * front;
      nz += 0.017 * fullness * lobe;

      // Raise the waist: zero at the hips and at the top of the bodice.
      let dy = rise * smooth(u, -0.45, 0.08) * (1 - smooth(u, 0.08, 0.85));
      // Shoulders that slope from the neck instead of standing square.
      dy -= 0.16 * excess(ax - 0.085, 0.03) * band(u, 0.82, 0.95, 1.12, 1.25);
      return new T.Vector3(spine.x + nx, p.y + dy, cz + nz);
    },
    rigid,
  );
  // Slender upper arms and shoulder caps (the hands, candle and dagger keep
  // their size: thinning stops above the forearm and beyond the arm's skin).
  thinLimbs(root, (["L", "R"] as const).map((s) => ({ bone: "Arm" + s, amount: 0.05, amountEnd: 0.12, reach: 0.17, radius: 0.08 })));
}

function jointY(root: T.Object3D, name: string) {
  root.updateMatrixWorld(true);
  const b = root.getObjectByName(name);
  if (!b) return NaN;
  const toRoot = new T.Matrix4().copy(root.matrixWorld).invert();
  return new T.Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(toRoot).y;
}
