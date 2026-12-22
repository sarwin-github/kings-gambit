import * as T from "three";

/**
 * The Velociraptor model (knight.glb) once carried 26 stray faces per hand: thin
 * claw-textured sheets that join the claw tips to points about 4 cm behind
 * them. They are skinned to the hand bone, so they never stretch, but any
 * wrist fold turns them toward the camera and they read as black rods hanging
 * off the claws. No other face of either hand is longer than 12.5 mm (2.6 % of
 * the model's height); the sheet's faces are 37 to 45 mm.
 *
 * Collapses every face that is fully weighted to a hand bone and has an edge
 * longer than `ratio` of the mesh's bind height, by pointing all three of its
 * corners at one vertex. Vertices and UVs are kept. Returns the faces collapsed.
 * The asset is now clean; dinoMeshRepair.test.ts uses this to guard re-exports.
 */
export function collapseStrayHandFaces(mesh: T.SkinnedMesh, ratio = .04, hand = /^Hand[LR]$/): number {
  const g = mesh.geometry, index = g.index, pos = g.attributes.position;
  const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
  if (!index || !si || !sw) return 0;
  const bones = mesh.skeleton.bones;
  const box = new T.Box3().setFromBufferAttribute(pos as T.BufferAttribute);
  const limit = (box.max.y - box.min.y) * ratio;
  const onHand = (v: number) => {
    for (let c = 0; c < 4; c++) if (sw.getComponent(v, c) > .5 && hand.test(bones[si.getComponent(v, c)]?.name ?? "")) return true;
    return false;
  };
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
  let n = 0;
  for (let i = 0; i < index.count; i += 3) {
    const k0 = index.getX(i), k1 = index.getX(i + 1), k2 = index.getX(i + 2);
    if (k0 === k1 && k1 === k2) continue;
    if (!onHand(k0) || !onHand(k1) || !onHand(k2)) continue;
    a.fromBufferAttribute(pos, k0); b.fromBufferAttribute(pos, k1); c.fromBufferAttribute(pos, k2);
    if (Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) <= limit) continue;
    index.setX(i + 1, k0);
    index.setX(i + 2, k0);
    n++;
  }
  if (n) index.needsUpdate = true;
  return n;
}
