import * as T from "three";

/**
 * A monster's loincloth is cut in the Torso part, so it hung rigid from the
 * waist while the thighs swung through its sides mid-stride. Hand its lower
 * part, increasingly toward the hem, to the thigh on its own side (shared
 * across the middle, where the two legs' swings cancel); the waistband stays
 * on the torso under the belt.
 */
export function loinclothFollowsThighs(scene: T.Object3D, waist = 0.44, hem = 0.25, most = 0.75) {
  const body = scene.getObjectByName("Livery") as T.SkinnedMesh | undefined;
  if (!body?.isSkinnedMesh) return;
  const bones = body.skeleton.bones.map((b) => b.name);
  const torso = bones.indexOf("Torso"),
    left = bones.indexOf("BootL"),
    right = bones.indexOf("BootR");
  if (torso < 0 || left < 0 || right < 0) return;
  const smooth = T.MathUtils.smoothstep;
  const p = body.geometry.getAttribute("position"),
    index = body.geometry.getAttribute("skinIndex"),
    weight = body.geometry.getAttribute("skinWeight");
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    // Below the belt only the cloth is still wholly on the torso.
    if (y > waist || index.getX(i) !== torso || weight.getX(i) < 0.99) continue;
    const share = most * smooth(waist - y, 0, waist - hem);
    const toLeft = smooth(p.getX(i), -0.08, 0.08);
    const own = Math.max(toLeft, 1 - toLeft);
    const isLeft = toLeft >= 0.5;
    index.setXYZW(i, torso, isLeft ? left : right, isLeft ? right : left, 0);
    weight.setXYZW(i, 1 - share, share * own, share * (1 - own), 0);
  }
  index.needsUpdate = true;
  weight.needsUpdate = true;
}
