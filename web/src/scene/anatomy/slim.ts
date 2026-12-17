import * as T from "three";

/**
 * Slim a bound figure's upper body after it is built: every vertex and bone
 * between `from` and `to` (bind-pose height) is drawn in toward the spine,
 * across (x) and front to back (z), by up to `amount`, blended in and out
 * over `soften` so the waist and neck do not crease.
 *
 * Bones for which `rigid(name)` holds (the arms, and whatever the hands hold)
 * are not squeezed: their whole subtree slides in with its shoulder joint,
 * and each vertex follows the blend of its skin weights, so the arm, the
 * shoulder skin and the shield or sword stay joined. Cloth and armour skinned
 * to the torso (cape, mail, belt) are warped with the body beneath them, so
 * nothing ends up floating off it.
 */
export function slimFigure(
  root: T.Object3D,
  from: number,
  to: number,
  amount: number,
  rigid: (bone: string) => boolean,
  soften = 0.05,
) {
  const smooth = T.MathUtils.smoothstep;
  const k = (y: number) => 1 - amount * smooth(y, from - soften, from + soften) * (1 - smooth(y, to - soften, to + soften));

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
  // The spine line the body is drawn in toward.
  const spine = rest[bones.findIndex((b) => b.name === "Torso")] ?? new T.Vector3();
  const squeeze = (p: T.Vector3) => {
    const s = k(p.y);
    return new T.Vector3(spine.x + (p.x - spine.x) * s, p.y, spine.z + (p.z - spine.z) * s);
  };
  const anchor = bones.map((b) => {
    let top: T.Object3D = b;
    while (top.parent && (top.parent as T.Bone).isBone && rigid(top.parent.name)) top = top.parent;
    return rigid(b.name) ? bones.indexOf(top as T.Bone) : -1;
  });
  const shift = bones.map((_, i) => (anchor[i] >= 0 ? squeeze(rest[anchor[i]]).sub(rest[anchor[i]]) : null));
  const moved = rest.map((p, i) => (shift[i] ? p.clone().add(shift[i]!) : squeeze(p)));

  for (const mesh of meshes) {
    const geo = mesh.geometry;
    const pos = geo.getAttribute("position");
    const idx = geo.getAttribute("skinIndex");
    const wt = geo.getAttribute("skinWeight");
    const into = new T.Matrix4().copy(mesh.matrixWorld).premultiply(toRoot);
    const back = into.clone().invert();
    const v = new T.Vector3(), out = new T.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(into);
      out.set(0, 0, 0);
      let total = 0;
      for (let j = 0; j < 4; j++) {
        const w = wt.getComponent(i, j);
        if (!w) continue;
        const b = idx.getComponent(i, j);
        out.addScaledVector(shift[b] ? v.clone().add(shift[b]!) : squeeze(v), w);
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

/** One limb segment to thin: the bone, how much, and where it stops. */
export interface LimbThinning {
  /** Bone whose skinned surface is drawn in (e.g. "ArmL"). */
  bone: string;
  /** Fraction taken off the radius at the joint end (0.1 = 10% thinner). */
  amount: number;
  /** Fraction at the far end of `reach`; defaults to `amount`. */
  amountEnd?: number;
  /** Along the bone, past this distance (metres) the thinning fades out. */
  reach: number;
  /** Surface further than this from the bone's axis is left alone: shields,
   * spears and anything else held or strapped on. Fades over `radius * 0.2`. */
  radius: number;
  /** Axis direction when the bone has no child to aim at (rest pose). */
  dir?: [number, number, number];
}

/**
 * Thin limbs after a figure is built: every vertex skinned to a listed bone
 * is drawn in toward that bone's axis (from its joint to its child joint) by
 * its skin weight. Kit beyond `radius` and the hand past `reach` keep their
 * size, so grips and straps still meet what they hold. Bones are not moved.
 */
export function thinLimbs(root: T.Object3D, limbs: LimbThinning[]) {
  root.updateMatrixWorld(true);
  const meshes: T.SkinnedMesh[] = [];
  root.traverse((o) => {
    if ((o as T.SkinnedMesh).isSkinnedMesh) meshes.push(o as T.SkinnedMesh);
  });
  if (!meshes.length) return;
  const bones = meshes[0].skeleton.bones;
  const toRoot = new T.Matrix4().copy(root.matrixWorld).invert();
  const at = (b: T.Object3D) => new T.Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(toRoot);
  const smooth = T.MathUtils.smoothstep;
  const plan = new Map<number, { a: T.Vector3; u: T.Vector3; limb: LimbThinning }>();
  for (const limb of limbs) {
    const i = bones.findIndex((b) => b.name === limb.bone);
    if (i < 0) continue;
    const a = at(bones[i]);
    const child = bones[i].children.find((c) => (c as T.Bone).isBone);
    const u = child ? at(child).sub(a) : new T.Vector3(...(limb.dir ?? [0, -1, 0]));
    plan.set(i, { a, u: u.normalize(), limb });
  }
  if (!plan.size) return;
  const v = new T.Vector3(), d = new T.Vector3(), perp = new T.Vector3(), move = new T.Vector3();
  for (const mesh of meshes) {
    const geo = mesh.geometry;
    const pos = geo.getAttribute("position");
    const idx = geo.getAttribute("skinIndex");
    const wt = geo.getAttribute("skinWeight");
    const into = new T.Matrix4().copy(mesh.matrixWorld).premultiply(toRoot);
    const back = into.clone().invert();
    let changed = false;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(into);
      move.set(0, 0, 0);
      for (let j = 0; j < 4; j++) {
        const w = wt.getComponent(i, j);
        const p = w ? plan.get(idx.getComponent(i, j)) : undefined;
        if (!p) continue;
        d.copy(v).sub(p.a);
        const t = d.dot(p.u);
        perp.copy(d).addScaledVector(p.u, -t);
        const r = perp.length();
        const { limb } = p;
        const keep = 1 - smooth(r, limb.radius * 0.8, limb.radius);
        const along = 1 - smooth(t, limb.reach * 0.75, limb.reach);
        const end = limb.amountEnd ?? limb.amount;
        const amount = limb.amount + (end - limb.amount) * T.MathUtils.clamp(t / limb.reach, 0, 1);
        move.addScaledVector(perp, -amount * keep * along * w);
      }
      if (!move.lengthSq()) continue;
      changed = true;
      v.add(move).applyMatrix4(back);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    if (!changed) continue;
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  }
}
