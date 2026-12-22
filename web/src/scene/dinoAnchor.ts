import * as T from "three";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";

/**
 * Where a dinosaur stands: the point on the ground its feet hold up.
 *
 * A dinosaur is long, head ahead and tail behind, so the middle of its
 * bounding box is not where its feet are (the Carnotaurus's feet sat a third
 * of a square ahead of it). The board places every figure by a ground anchor
 * at the square's centre (PieceFactory.normalize): for a dinosaur that anchor
 * is the middle of its feet, the two toes of a biped or the four feet of the
 * Protoceratops, averaged over its idle loop the way a PieceView plays it (the
 * first bone's x/z pinned to its rest), in the figure's own space.
 *
 * Foot joints: the procedural skeleton's ToeL/ToeR (and HandL/HandR, the
 * rook's front feet; a biped's hands are not feet), the T. rex's
 * DEF-toe.III.01 and the Carnotaurus's c_toes_middle1 (GLTFLoader drops the
 * dots from node names). The Velociraptor model is rigged to the procedural
 * skeleton. Null when no feet are found:
 * the figure then keeps the bounding-box centre.
 */
const HANDS = /^Hand([LR])$/;
const FEET: RegExp[] = [/^Toe([LR])$/, HANDS, /^DEF-toe\.?III\.?01\.?([LR])$/, /^c_toes_middle1\.?([lr])/];

/** Idle poses sampled across one loop. */
const SAMPLES = 12;

function footJoints(root: T.Object3D, quadruped: boolean): T.Object3D[] {
  const found = new Map<string, T.Object3D>();
  root.traverse((node) => {
    if (!(node as T.Bone).isBone) return;
    FEET.forEach((re, i) => {
      if (re === HANDS && !quadruped) return;
      const side = node.name.match(re)?.[1];
      const key = side && `${i}${side.toUpperCase()}`;
      if (key && !found.has(key)) found.set(key, node);
    });
  });
  return [...found.values()];
}

export function dinoGroundAnchor(scene: T.Object3D, quadruped: boolean, idle?: T.AnimationClip): T.Vector3 | null {
  const figure = SkeletonUtils.clone(scene);
  figure.position.set(0, 0, 0);
  figure.quaternion.identity();
  figure.scale.set(1, 1, 1);
  const feet = footJoints(figure, quadruped);
  if (feet.length < 2) return null;
  let root: T.Bone | null = null;
  figure.traverse((node) => { if (!root && (node as T.Bone).isBone) root = node as T.Bone; });
  const rest = (root as T.Bone | null)?.position.clone();
  const mixer = idle ? new T.AnimationMixer(figure) : null;
  mixer?.clipAction(idle!).play();
  const sum = new T.Vector3(), p = new T.Vector3();
  const samples = mixer ? SAMPLES : 1;
  for (let i = 0; i < samples; i++) {
    mixer?.setTime((idle!.duration * i) / samples);
    if (root && rest) { (root as T.Bone).position.x = rest.x; (root as T.Bone).position.z = rest.z; }
    figure.updateMatrixWorld(true);
    for (const foot of feet) sum.add(foot.getWorldPosition(p));
  }
  mixer?.stopAllAction();
  mixer?.uncacheRoot(figure);
  sum.divideScalar(samples * feet.length);
  return sum;
}
