import * as T from "three";

/**
 * Reshape a bound figure's torso after it is built, by a warp of bind-pose
 * points. Works like slimFigure (anatomy/slim): bones for which `rigid(name)`
 * holds (the arms and what the hands carry) slide with their top joint
 * instead of being warped, each vertex follows the blend of its skin
 * weights, and the bones are re-seated, so robes, capes and held props stay
 * joined to the body.
 */
export function warpTorso(
  root: T.Object3D,
  warp: (p: T.Vector3, spine: T.Vector3) => T.Vector3,
  rigid: (bone: string) => boolean,
) {
  root.updateMatrixWorld(true);
  const meshes: T.SkinnedMesh[] = [];
  root.traverse((o) => {
    if ((o as T.SkinnedMesh).isSkinnedMesh) meshes.push(o as T.SkinnedMesh);
  });
  if (!meshes.length) return;
  const skeleton = meshes[0].skeleton;
  const bones = skeleton.bones;
  const toRoot = new T.Matrix4().copy(root.matrixWorld).invert();
  const rest = bones.map((b) => new T.Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(toRoot));
  const spine = rest[bones.findIndex((b) => b.name === "Torso")]?.clone() ?? new T.Vector3();
  const f = (p: T.Vector3) => warp(p.clone(), spine);
  const anchor = bones.map((b) => {
    let top: T.Object3D = b;
    while (top.parent && (top.parent as T.Bone).isBone && rigid(top.parent.name)) top = top.parent;
    return rigid(b.name) ? bones.indexOf(top as T.Bone) : -1;
  });
  const shift = bones.map((_, i) => (anchor[i] >= 0 ? f(rest[anchor[i]]).sub(rest[anchor[i]]) : null));
  const moved = rest.map((p, i) => (shift[i] ? p.clone().add(shift[i]!) : f(p)));

  for (const mesh of meshes) {
    const geo = mesh.geometry;
    const pos = geo.getAttribute("position");
    const idx = geo.getAttribute("skinIndex");
    const wt = geo.getAttribute("skinWeight");
    const into = new T.Matrix4().copy(mesh.matrixWorld).premultiply(toRoot);
    const back = into.clone().invert();
    const v = new T.Vector3(),
      out = new T.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(into);
      out.set(0, 0, 0);
      let total = 0;
      let warped: T.Vector3 | null = null;
      for (let j = 0; j < 4; j++) {
        const w = wt.getComponent(i, j);
        if (!w) continue;
        const b = idx.getComponent(i, j);
        out.addScaledVector(shift[b] ? v.clone().add(shift[b]!) : (warped ??= f(v)), w);
        total += w;
      }
      if (!total) continue;
      out.multiplyScalar(1 / total).applyMatrix4(back);
      pos.setXYZ(i, out.x, out.y, out.z);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  }

  bones.forEach((b, i) => {
    const parent = bones.indexOf(b.parent as T.Bone);
    const base = parent >= 0 ? moved[parent] : new T.Vector3().setFromMatrixPosition(b.parent!.matrixWorld).applyMatrix4(toRoot);
    b.position.copy(moved[i]).sub(base);
  });
  root.updateMatrixWorld(true);
  skeleton.calculateInverses();
}

const smooth = T.MathUtils.smoothstep;
const band = (y: number, a: number, b: number, c: number, d: number) => smooth(y, a, b) * (1 - smooth(y, c, d));

/**
 * A working man's back under the robe: the upper back (trapezius, shoulder
 * blades, lats) thickened behind the spine and the torso a little broader
 * across the lats, tapering out above the shoulders and below the ribs.
 */
export function strongBack(root: T.Object3D, rigid: (bone: string) => boolean, depth = 0.2, width = 0.07) {
  // Placed from the figure's own joints (top of the pelvis, shoulders):
  // fixed heights put this on the lower back and seat once the legs were
  // lengthened, a hump under the robe and cloak.
  const { pelvis, shoulder } = frameOf(root);
  if (!isFinite(pelvis) || !isFinite(shoulder)) return;
  const L = shoulder - pelvis;
  const y = (f: number) => pelvis + f * L;
  warpTorso(
    root,
    (p, spine) => {
      const yb = band(p.y, y(0.38), y(0.62), y(0.9), y(1.08));
      const behind = smooth(spine.z - p.z, -0.01, 0.05);
      const kz = 1 + depth * yb * behind;
      const kx = 1 + width * yb * (0.45 + 0.55 * behind);
      return new T.Vector3(spine.x + (p.x - spine.x) * kx, p.y, spine.z + (p.z - spine.z) * kz);
    },
    rigid,
  );
}

function frameOf(root: T.Object3D) {
  root.updateMatrixWorld(true);
  const toRoot = new T.Matrix4().copy(root.matrixWorld).invert();
  const at = (name: string) => {
    const b = root.getObjectByName(name);
    return b ? new T.Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(toRoot).y : NaN;
  };
  return { pelvis: at("Torso"), shoulder: Math.max(at("ArmL"), at("ArmR")) };
}

/**
 * A woman's frame under the gown: an hourglass. Bands are placed from the
 * figure's own joints (the top of the pelvis at the Torso bone, the
 * shoulder joints) so they land on the right parts after the legs are
 * lengthened: fuller hips and seat, a drawn-in natural waist, a bust, and
 * shoulders only a little narrower. (Fixed heights once put the waist pinch
 * on the hips and the hip flare on the thighs, which read as a stick.)
 */
export function feminineFrame(root: T.Object3D, rigid: (bone: string) => boolean) {
  const { pelvis, shoulder } = frameOf(root);
  if (!isFinite(pelvis) || !isFinite(shoulder)) return;
  const L = shoulder - pelvis;
  const y = (f: number) => pelvis + f * L;
  warpTorso(
    root,
    (p, spine) => {
      const hip = band(p.y, y(-0.5), y(-0.2), y(0.04), y(0.2));
      const waist = band(p.y, y(0.1), y(0.25), y(0.33), y(0.5));
      const bust = band(p.y, y(0.5), y(0.64), y(0.76), y(0.9));
      const shoulders = band(p.y, y(0.8), y(0.92), y(1.02), y(1.12));
      const front = smooth(p.z - spine.z, -0.01, 0.04);
      const back = 1 - front;
      const kx = 1 + 0.26 * hip - 0.2 * waist + 0.04 * bust - 0.08 * shoulders;
      const kz = 1 + (0.06 + 0.16 * back) * hip - 0.14 * waist + 0.06 * front * bust - 0.03 * shoulders;
      // The bust: two rounded forms either side of the breastbone, fullest a
      // little below their middle, not a barrel chest. They push the robe
      // over them forward and slightly apart, with a soft valley between.
      const ax = Math.abs(p.x - spine.x);
      const lobe = Math.exp(-(((ax - 0.048) / 0.036) ** 2)) * 0.85 + 0.15 * Math.exp(-((ax / 0.05) ** 2));
      const fullness = band(p.y, y(0.5), y(0.6), y(0.68), y(0.84)) * front;
      const out = 0.044 * fullness * lobe;
      return new T.Vector3(
        spine.x + (p.x - spine.x) * kx,
        p.y,
        spine.z + (p.z - spine.z) * kz + out,
      );
    },
    rigid,
  );
}

