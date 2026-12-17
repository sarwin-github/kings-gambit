import * as T from "three";

/**
 * Re-proportion a bound figure along its height after it is built: a remap
 * y -> f(y) applied to every skinned vertex and to the skeleton's rest pose.
 *
 * Each band [from, to) of the bind pose is scaled by its own factor (1 keeps
 * it); band edges are blended over `soften` so cloth and armour bend smoothly
 * instead of creasing where the scale changes. Bones for which `rigid(name)`
 * holds (arms, say) are not stretched: their whole subtree rides up with the
 * remapped height of the subtree's root joint, and vertices follow the same
 * blend of maps as their skin weights, so the arm and shoulder stay joined.
 * `raise` lifts those rigid subtrees further still (higher shoulders), the
 * shoulder skin following in proportion to its weight on the arm.
 */
export interface Band {
  from: number;
  to: number;
  scale: number;
}

export function stretchFigure(
  root: T.Object3D,
  bands: Band[],
  rigid: (bone: string) => boolean = () => false,
  soften = 0.03,
  raise = 0,
): (y: number) => number {
  // Tabulate f by integrating its softened slope from y0.
  const y0 = -0.2, step = 0.0005, count = Math.ceil(2.2 / step);
  const slope = (y: number) => {
    let k = 1;
    for (const b of bands) {
      const w = T.MathUtils.smoothstep(y, b.from - soften, b.from + soften) *
        (1 - T.MathUtils.smoothstep(y, b.to - soften, b.to + soften));
      k += (b.scale - 1) * w;
    }
    return k;
  };
  const table = new Float32Array(count + 1), slopes = new Float32Array(count + 1);
  table[0] = y0;
  slopes[0] = slope(y0);
  for (let i = 1; i <= count; i++) {
    slopes[i] = slope(y0 + i * step);
    table[i] = table[i - 1] + 0.5 * (slopes[i - 1] + slopes[i]) * step;
  }
  const lookup = (arr: Float32Array, y: number) => {
    const u = T.MathUtils.clamp((y - y0) / step, 0, count - 1);
    const i = Math.floor(u), t = u - i;
    return arr[i] + (arr[i + 1] - arr[i]) * t;
  };
  // The floor stays put: shift so f(0) = 0.
  const zero = lookup(table, 0);
  const f = (y: number) => lookup(table, y) - zero;
  const df = (y: number) => lookup(slopes, y);

  root.updateMatrixWorld(true);
  const meshes: T.SkinnedMesh[] = [];
  root.traverse((o) => {
    if ((o as T.SkinnedMesh).isSkinnedMesh) meshes.push(o as T.SkinnedMesh);
  });
  if (!meshes.length) return f;
  const skeleton = meshes[0].skeleton;
  const bones = skeleton.bones;

  // Rest positions in figure space, and how far each bone's map lifts it.
  const toRoot = new T.Matrix4().copy(root.matrixWorld).invert();
  const rest = bones.map((b) => new T.Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(toRoot));
  const anchor = bones.map((b) => {
    let top: T.Object3D = b;
    while (top.parent && (top.parent as T.Bone).isBone && rigid(top.parent.name)) top = top.parent;
    return rigid(b.name) ? bones.indexOf(top as T.Bone) : -1;
  });
  const lift = bones.map((_, i) => (anchor[i] >= 0 ? f(rest[anchor[i]].y) - rest[anchor[i]].y + raise : 0));
  const moved = rest.map((p, i) => (anchor[i] >= 0 ? p.clone().setY(p.y + lift[i]) : p.clone().setY(f(p.y))));

  for (const mesh of meshes) {
    const geo = mesh.geometry;
    const pos = geo.getAttribute("position");
    const nor = geo.getAttribute("normal");
    const idx = geo.getAttribute("skinIndex");
    const wt = geo.getAttribute("skinWeight");
    // Mesh space and figure space agree for these figures; go through the
    // matrices anyway so a parented mesh is still remapped in figure space.
    const into = new T.Matrix4().copy(mesh.matrixWorld).premultiply(toRoot);
    const back = into.clone().invert();
    const v = new T.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(into);
      let y = 0, k = 0;
      for (let j = 0; j < 4; j++) {
        const w = wt.getComponent(i, j);
        if (!w) continue;
        const b = idx.getComponent(i, j);
        if (anchor[b] >= 0) {
          y += w * (v.y + lift[b]);
          k += w;
        } else {
          y += w * f(v.y);
          k += w * df(v.y);
        }
      }
      v.y = y;
      v.applyMatrix4(back);
      pos.setXYZ(i, v.x, v.y, v.z);
      if (nor && k > 0) {
        // A vertical stretch by k tilts normals toward the horizontal by 1/k.
        const nx = nor.getX(i), ny = nor.getY(i) / k, nz = nor.getZ(i);
        const l = Math.hypot(nx, ny, nz) || 1;
        nor.setXYZ(i, nx / l, ny / l, nz / l);
      }
    }
    pos.needsUpdate = true;
    if (nor) nor.needsUpdate = true;
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  }

  // Re-seat the rest pose (bones carry no rest rotation), then rebuild inverses.
  bones.forEach((b, i) => {
    const parent = bones.indexOf(b.parent as T.Bone);
    const base = parent >= 0 ? moved[parent] : new T.Vector3().setFromMatrixPosition(b.parent!.matrixWorld).applyMatrix4(toRoot);
    b.position.copy(moved[i]).sub(base);
  });
  root.updateMatrixWorld(true);
  skeleton.calculateInverses();
  // The height map itself, for callers re-seating rigid attachments.
  return f;
}
