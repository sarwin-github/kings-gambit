import * as T from "three";
import type { Hand } from "./hands";

/**
 * Place a GRIP hand on a handle.
 *
 * @param side    +1 for the figure's left hand (+X side), -1 for the right.
 * @param grip    point on the handle axis where the fist should sit (the
 *                middle of the four fingers).
 * @param axis    handle direction pointing toward the thumb / blade / head of
 *                the weapon. A sword held upright: (0, 1, 0).
 * @param forearm direction from elbow to wrist. Only its part perpendicular
 *                to `axis` is used, so it need not be exact; a natural hold
 *                keeps the handle within ~35 degrees of perpendicular to it.
 */
export function handMatrix(side: 1 | -1, grip: T.Vector3, axis: T.Vector3, forearm: T.Vector3) {
  const y = axis.clone().normalize();
  const f = forearm.clone().addScaledVector(y, -forearm.dot(y));
  if (f.lengthSq() < 1e-8) f.set(0, 0, 1).addScaledVector(y, -y.z);
  f.normalize();
  const x = side > 0 ? f : f.clone().negate();
  const z = new T.Vector3().crossVectors(x, y).normalize();
  return new T.Matrix4().makeBasis(x, y, z).setPosition(grip);
}

/**
 * Place an open, relaxed or claw hand by its wrist.
 *
 * @param palm direction the palm should face (e.g. inward toward the thigh
 *             for a hanging arm, forward and up for a casting gesture).
 */
export function wristMatrix(side: 1 | -1, hand: Hand, wrist: T.Vector3, forearm: T.Vector3, palm: T.Vector3) {
  const f = forearm.clone().normalize();
  const x = side > 0 ? f : f.clone().negate();
  const z = palm.clone().addScaledVector(x, -palm.dot(x)).normalize();
  const y = new T.Vector3().crossVectors(z, x).normalize();
  const m = new T.Matrix4().makeBasis(x, y, z);
  const offset = hand.wrist.clone().applyMatrix4(m);
  return m.setPosition(wrist.clone().sub(offset));
}

/** Bake a placement into every mesh of a hand (in place) and return it. */
export function placeHand(hand: Hand, m: T.Matrix4): Hand {
  for (const p of hand.parts) {
    p.geometry.applyMatrix4(m);
    if (m.determinant() < 0) flipWinding(p.geometry);
  }
  hand.wrist.applyMatrix4(m);
  return hand;
}

function flipWinding(g: T.BufferGeometry) {
  const idx = g.index;
  if (!idx) return;
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i);
    idx.setX(i, idx.getX(i + 1));
    idx.setX(i + 1, a);
  }
}

/**
 * Natural holds, as (axis, forearm) pairs in figure space (Y up, facing +Z,
 * figure's left at +X). Use them as starting points when posing a weapon so
 * the wrist stays inside its real range of motion.
 */
export const HOLDS = {
  /** Sword or mace carried upright at the side, forearm level and forward. */
  uprightCarry: { axis: new T.Vector3(0, 1, 0.18), forearm: new T.Vector3(0, -0.45, 1) },
  /** Blade resting forward and down, forearm hanging: point near the floor in front. */
  lowGuard: { axis: new T.Vector3(0, -0.55, 1), forearm: new T.Vector3(0, -1, 0.35) },
  /** Staff or spear planted beside the foot, hand at chest height. */
  plantedStaff: { axis: new T.Vector3(0, 1, 0), forearm: new T.Vector3(0, -0.3, 1) },
  /** Two-handed hammer or axe across the body, head up on the weapon side. */
  shoulderHaft: { axis: new T.Vector3(0.25, 1, 0.35), forearm: new T.Vector3(0, -0.35, 1) },
} as const;
