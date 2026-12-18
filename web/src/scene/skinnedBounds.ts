import * as T from "three";

/**
 * Faster, result-identical SkinnedMesh.computeBoundingBox/Sphere.
 *
 * three's versions skin every vertex through applyBoneTransform, which
 * multiplies bone.matrixWorld by its inverse bind matrix again for every
 * weight of every vertex (and spreads the vector through an iterator). The
 * figures carry tens of thousands of skinned vertices, and their bounds are
 * taken while building (Box3.setFromObject in armyFigures, measureModel in
 * pieces) and once per instance when the renderer depth-sorts it: about three
 * seconds of the boot.
 *
 * Here the bone matrices are multiplied once per call, then every vertex goes
 * through the same Vector4/Vector3 operations in the same order as three's
 * applyBoneTransform, so the bounds are bit-for-bit the ones three computes.
 */
const base = new T.Vector4(), skinIndex = new T.Vector4(), skinWeight = new T.Vector4(), v4 = new T.Vector4();
const vertex = new T.Vector3();

function eachSkinnedVertex(mesh: T.SkinnedMesh, visit: (v: T.Vector3) => void) {
  const geometry = mesh.geometry;
  const position = geometry.getAttribute("position");
  const indexAttr = geometry.attributes.skinIndex as T.BufferAttribute, weightAttr = geometry.attributes.skinWeight as T.BufferAttribute;
  const { bones, boneInverses } = mesh.skeleton;
  const matrices: (T.Matrix4 | undefined)[] = [];
  const boneMatrix = (i: number) =>
    (matrices[i] ??= new T.Matrix4().multiplyMatrices(bones[i].matrixWorld, boneInverses[i]));
  for (let i = 0; i < position.count; i++) {
    T.Mesh.prototype.getVertexPosition.call(mesh, i, vertex);
    skinIndex.fromBufferAttribute(indexAttr, i);
    skinWeight.fromBufferAttribute(weightAttr, i);
    base.set(vertex.x, vertex.y, vertex.z, 1);
    vertex.set(0, 0, 0);
    base.applyMatrix4(mesh.bindMatrix);
    for (let k = 0; k < 4; k++) {
      const weight = skinWeight.getComponent(k);
      if (weight !== 0) vertex.addScaledVector(v4.copy(base).applyMatrix4(boneMatrix(skinIndex.getComponent(k))), weight);
    }
    visit(vertex.applyMatrix4(mesh.bindMatrixInverse));
  }
}

/** three's own implementations, kept for the equivalence test. */
export const threeSkinnedBounds = {
  box: T.SkinnedMesh.prototype.computeBoundingBox,
  sphere: T.SkinnedMesh.prototype.computeBoundingSphere,
};
let installed = false;
export function installFastSkinnedBounds() {
  if (installed) return;
  installed = true;
  T.SkinnedMesh.prototype.computeBoundingBox = function (this: T.SkinnedMesh) {
    const box = (this.boundingBox ??= new T.Box3()).makeEmpty();
    eachSkinnedVertex(this, (v) => box.expandByPoint(v));
  };
  T.SkinnedMesh.prototype.computeBoundingSphere = function (this: T.SkinnedMesh) {
    const sphere = (this.boundingSphere ??= new T.Sphere()).makeEmpty();
    eachSkinnedVertex(this, (v) => sphere.expandByPoint(v));
  };
}
installFastSkinnedBounds();
