import * as T from "three";

/**
 * Keeps a fallen dinosaur on the board. The death clip lays the body on its
 * side by rolling it about the ground under the hips and dropping it by an
 * estimate of its flank; a figure wider than the estimate (the T. rex and
 * Carnotaurus models are about twice as wide as the procedural body their
 * clips come from) then lies partly under the board. This samples the clip on
 * the real mesh and raises the root track wherever the lowest vertex dips
 * below the ground, so the body rests on its flank.
 *
 * It works on the clip in place, once per clip object (a WeakSet, not userData:
 * the retarget copies the procedural clip's userData onto the model's clip). The root track
 * is `Hips.position[y]` (procedural, knight and rook models) or the y of
 * `DinoRoot.position` (the retargeted king and queen models).
 */
const clamped = new WeakSet<T.AnimationClip>();

export function groundClampClip(scene: T.Object3D, clip: T.AnimationClip, tolerance = .002): number {
  if (clamped.has(clip)) return 0;
  const num = clip.tracks.find((t) => t.name === "Hips.position[y]");
  const vec = clip.tracks.find((t) => t.name === "DinoRoot.position");
  const track = num ?? vec;
  if (!track) return 0;
  const rootName = num ? "Hips" : "DinoRoot";
  const root = scene.getObjectByName(rootName);
  const meshes: T.SkinnedMesh[] = [];
  scene.traverse((o) => { if ((o as T.SkinnedMesh).isSkinnedMesh) meshes.push(o as T.SkinnedMesh); });
  if (!root || !meshes.length) return 0;

  // Save every node's local transform; the sampling poses the figure.
  const saved: [T.Object3D, T.Vector3, T.Quaternion, T.Vector3][] = [];
  scene.traverse((o) => saved.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
  const mixer = new T.AnimationMixer(scene);
  const action = mixer.clipAction(clip);
  action.setLoop(T.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();

  const toScene = new T.Matrix4(), v = new T.Vector3(), up = new T.Vector3();
  // Every third vertex is plenty to find the lowest point of a body.
  const lowest = () => {
    scene.updateMatrixWorld(true);
    toScene.copy(scene.matrixWorld).invert();
    let low = Infinity;
    for (const m of meshes) {
      const n = m.geometry.attributes.position.count;
      for (let i = 0; i < n; i += 3) {
        m.getVertexPosition(i, v);
        v.applyMatrix4(m.matrixWorld).applyMatrix4(toScene);
        if (v.y < low) low = v.y;
      }
    }
    return low;
  };
  const stride = num ? 1 : 3, k = num ? 0 : 1;
  const times = track.times, values = track.values;
  // Scene units to the root's parent units.
  root.parent?.updateWorldMatrix(true, false);
  const s = (root.parent ? root.parent.getWorldScale(up).y / scene.getWorldScale(v).y : 1) || 1;
  let most = 0;
  // Interpolating between the lifted keys can leave a little; a second pass takes it up.
  for (let pass = 0; pass < 3; pass++) {
    let worst = 0;
    for (let i = 0; i < times.length; i++) {
      mixer.setTime(times[i]);
      const low = lowest();
      if (low >= -tolerance) continue;
      values[i * stride + k] += -low / s;
      worst = Math.max(worst, -low);
    }
    most += worst;
    if (worst < tolerance) break;
  }
  action.stop();
  mixer.uncacheRoot(scene);
  for (const [o, p, q, sc] of saved) { o.position.copy(p); o.quaternion.copy(q); o.scale.copy(sc); }
  scene.updateMatrixWorld(true);
  clamped.add(clip);
  return most;
}
