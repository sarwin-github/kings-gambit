import { MathUtils, Vector3 } from "three";

const vertical = new Vector3(0, 1, 0);

/** Pick a consistent side once, before the figures can cross or overlap. */
export function duelDirection(orbit: Vector3, start: Vector3, defender: Vector3) {
  const away = orbit.clone().setY(0).normalize();
  if (away.lengthSq() < 1e-6) away.set(0, 0, 1);
  const line = defender.clone().sub(start).setY(0).normalize();
  const side = new Vector3().crossVectors(line, vertical);
  if (side.dot(away) < 0) side.negate();
  // Keep some of the player's angle while avoiding a shot down the line of fire.
  return away.multiplyScalar(0.44).addScaledVector(side, 0.56).normalize()
    .setY(Math.tan(MathUtils.degToRad(34))).normalize();
}

/**
 * Fit two upright figures in a perspective frustum. Reserve room for movement,
 * weapon tips and impact shake. Use the nearer depth of each figure separately.
 */
export function fitDuel(
  a: Vector3, b: Vector3, heightA: number, heightB: number,
  away: Vector3, fov: number, aspect: number,
) {
  const focus = a.clone().lerp(b, 0.5);
  const height = Math.max(heightA, heightB);
  focus.y = (Math.min(a.y, b.y) + Math.max(a.y + heightA, b.y + heightB)) / 2 + 0.06;
  const right = new Vector3().crossVectors(vertical, away).normalize();
  const up = new Vector3().crossVectors(away, right);
  const tanY = Math.tan(MathUtils.degToRad(fov) / 2) * 0.79;
  const tanX = tanY * Math.max(0.1, aspect);
  let distance = 0;
  const point = new Vector3();
  function include(base: Vector3, h: number) {
    const radius = Math.max(0.31, h * 0.32);
    for (const dy of [-0.04, h + 0.14]) {
      point.copy(base).sub(focus);
      point.y += dy;
      const depth = point.dot(away) + radius * up.y;
      const x = Math.abs(point.dot(right)) + radius;
      const y = Math.abs(point.dot(up)) + radius * away.y;
      distance = Math.max(distance, depth + Math.max(x / tanX, y / tanY));
    }
  }
  include(a, heightA);
  include(b, heightB);
  // Even when vertical fit dominates, tighten as the fighters move together.
  distance += Math.min(height * 0.55, a.distanceTo(b) * 0.25);
  return { focus, distance };
}
