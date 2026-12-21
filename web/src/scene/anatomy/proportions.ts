import * as T from "three";
import type { PieceKind } from "../../core/types";
import { stretchFigure, type Band } from "./stretch";

/**
 * Life proportions for a bound figure, applied after it is built and dressed.
 *
 * The figures were sculpted like tabletop miniatures: a big head on a short
 * body (about 5-5.5 heads tall), short legs, heavy hands and feet. A real
 * adult stands about 7-7.5 heads. These deformers change the ratios without
 * rebuilding any part: each moves skinned vertices by a blend of per-bone
 * maps (by skin weight), re-seats the bones of the rest pose and rebuilds the
 * skeleton's inverses, so everything bound or parented to a bone (shield,
 * spear, scabbard, quiver, cape, neck cloth, crown) stays where it belongs.
 */

/** A rest-pose map for the vertices (and the bone) a bone carries. */
interface BoneMap {
  map: (p: T.Vector3) => T.Vector3;
  /** Uniform scale the map applies: rigid parts parented to the bone follow it. */
  scale?: number;
}

function skinnedMeshes(root: T.Object3D) {
  const meshes: T.SkinnedMesh[] = [];
  root.traverse((o) => {
    if ((o as T.SkinnedMesh).isSkinnedMesh) meshes.push(o as T.SkinnedMesh);
  });
  return meshes;
}

/** Rest positions of the bones in figure space. */
function restPositions(root: T.Object3D, bones: T.Bone[]) {
  root.updateMatrixWorld(true);
  const toRoot = new T.Matrix4().copy(root.matrixWorld).invert();
  return bones.map((b) => new T.Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(toRoot));
}

/**
 * Move every skinned vertex by the weighted blend of its bones' maps (bones
 * without a map keep it still), move each mapped bone by its own map, scale
 * whatever is rigidly parented to a scaled bone, and rebuild the inverses.
 */
function remapBones(root: T.Object3D, maps: Map<string, BoneMap>) {
  const meshes = skinnedMeshes(root);
  if (!meshes.length || !maps.size) return;
  // Carry the articulated sword hand with the forearm during fitting.
  if (maps.has("ElbowL")) maps.set("ElbowGrip", maps.get("ElbowL")!);
  const skeleton = meshes[0].skeleton;
  const bones = skeleton.bones;
  const rest = restPositions(root, bones);
  const toRoot = new T.Matrix4().copy(root.matrixWorld).invert();
  const v = new T.Vector3(), out = new T.Vector3();
  for (const mesh of meshes) {
    const plan = mesh.skeleton.bones.map((b) => maps.get(b.name));
    if (!plan.some(Boolean)) continue;
    const geo = mesh.geometry;
    const pos = geo.getAttribute("position");
    const idx = geo.getAttribute("skinIndex");
    const wt = geo.getAttribute("skinWeight");
    const into = new T.Matrix4().copy(mesh.matrixWorld).premultiply(toRoot);
    const back = into.clone().invert();
    let changed = false;
    for (let i = 0; i < pos.count; i++) {
      let mapped = 0;
      for (let j = 0; j < 4; j++) if (wt.getComponent(i, j) && plan[idx.getComponent(i, j)]) mapped++;
      if (!mapped) continue;
      v.fromBufferAttribute(pos, i).applyMatrix4(into);
      out.set(0, 0, 0);
      let total = 0;
      for (let j = 0; j < 4; j++) {
        const w = wt.getComponent(i, j);
        if (!w) continue;
        const m = plan[idx.getComponent(i, j)];
        out.addScaledVector(m ? m.map(v.clone()) : v, w);
        total += w;
      }
      if (!total) continue;
      out.multiplyScalar(1 / total).applyMatrix4(back);
      pos.setXYZ(i, out.x, out.y, out.z);
      changed = true;
    }
    if (!changed) continue;
    pos.needsUpdate = true;
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  }
  const moved = rest.map((p, i) => maps.get(bones[i].name)?.map(p.clone()) ?? p.clone());
  bones.forEach((b, i) => {
    const parent = bones.indexOf(b.parent as T.Bone);
    const base = parent >= 0 ? moved[parent] : new T.Vector3().setFromMatrixPosition(b.parent!.matrixWorld).applyMatrix4(toRoot);
    b.position.copy(moved[i]).sub(base);
    // A face, crown or neck cloth on a scaled head scales with it about the
    // same pivot: its offset from the bone shrinks with it.
    const s = maps.get(b.name)?.scale;
    if (s !== undefined && s !== 1)
      for (const c of b.children)
        if (!(c as T.Bone).isBone) {
          c.position.multiplyScalar(s);
          c.scale.multiplyScalar(s);
        }
  });
  root.updateMatrixWorld(true);
  skeleton.calculateInverses();
}

/**
 * Scale the head (or helm) about a pivot at the collar: `seat` is the pivot's
 * height relative to the Head joint, so the neck stays seated in its collar
 * or gorget while the skull above it shrinks.
 */
export function scaleHead(root: T.Object3D, scale: number, seat = -0.03) {
  const head = root.getObjectByName("Head") as T.Bone | undefined;
  if (!head || scale === 1) return;
  root.updateMatrixWorld(true);
  const toRoot = new T.Matrix4().copy(root.matrixWorld).invert();
  const at = new T.Vector3().setFromMatrixPosition(head.matrixWorld).applyMatrix4(toRoot);
  const pivot = at.clone().setY(at.y + seat);
  remapBones(root, new Map([["Head", { map: (p) => p.sub(pivot).multiplyScalar(scale).add(pivot), scale }]]));
}

/**
 * Smaller feet: each foot (its Foot-weighted surface, sabaton and ankle) is
 * scaled about the point on the ground under its ankle, so the sole stays on
 * the floor and the ankle stays on the shin.
 */
export function scaleFeet(root: T.Object3D, scale: number) {
  const meshes = skinnedMeshes(root);
  if (!meshes.length || scale === 1) return;
  root.updateMatrixWorld(true);
  const toRoot = new T.Matrix4().copy(root.matrixWorld).invert();
  const maps = new Map<string, BoneMap>();
  for (const name of ["FootL", "FootR"]) {
    const bone = meshes[0].skeleton.bones.find((b) => b.name === name);
    if (!bone) continue;
    // The ankle ring: where the surface hands over from shin to foot.
    const sum = new T.Vector3();
    let n = 0;
    const v = new T.Vector3();
    for (const mesh of meshes) {
      const i0 = mesh.skeleton.bones.indexOf(bone);
      if (i0 < 0) continue;
      const pos = mesh.geometry.getAttribute("position");
      const idx = mesh.geometry.getAttribute("skinIndex");
      const wt = mesh.geometry.getAttribute("skinWeight");
      const into = new T.Matrix4().copy(mesh.matrixWorld).premultiply(toRoot);
      for (let i = 0; i < pos.count; i++)
        for (let j = 0; j < 4; j++) {
          if (idx.getComponent(i, j) !== i0) continue;
          const w = wt.getComponent(i, j);
          if (w > 0.3 && w < 0.7) {
            sum.add(v.fromBufferAttribute(pos, i).applyMatrix4(into));
            n++;
          }
        }
    }
    const at = new T.Vector3().setFromMatrixPosition(bone.matrixWorld).applyMatrix4(toRoot);
    const pivot = n ? sum.multiplyScalar(1 / n).setY(0) : at.setY(0);
    maps.set(name, { map: (p) => p.sub(pivot).multiplyScalar(scale).add(pivot), scale });
  }
  remapBones(root, maps);
}

/**
 * Longer upper arms: the shoulder-to-elbow segment is stretched along its own
 * axis by `factor`, and the forearm, hand and everything held in it slide
 * down that axis rigidly, so grips and straps keep their hold.
 */
export function lengthenUpperArms(root: T.Object3D, factor: number) {
  const meshes = skinnedMeshes(root);
  if (!meshes.length || factor === 1) return;
  const bones = meshes[0].skeleton.bones;
  const rest = restPositions(root, bones);
  const maps = new Map<string, BoneMap>();
  for (const s of ["L", "R"]) {
    const a = bones.findIndex((b) => b.name === "Arm" + s), e = bones.findIndex((b) => b.name === "Elbow" + s);
    if (a < 0 || e < 0) continue;
    const S = rest[a], u = rest[e].clone().sub(S);
    const L = u.length();
    u.normalize();
    maps.set("Arm" + s, {
      map: (p) => p.addScaledVector(u, T.MathUtils.clamp(p.clone().sub(S).dot(u), 0, L) * (factor - 1)),
    });
    maps.set("Elbow" + s, { map: (p) => p.addScaledVector(u, L * (factor - 1)) });
  }
  remapBones(root, maps);
}

/**
 * Lengthen the legs (and optionally the trunk) with anatomy/stretch, arms
 * riding up with the shoulders. Rigid kit parented to the trunk or legs
 * (scabbard, quivers, regalia) is re-seated by the same height map at the
 * point it hangs from, so nothing is left behind on the old body.
 */
export function lengthenBody(root: T.Object3D, bands: Band[]) {
  const rigid = (bone: string) => bone.startsWith("Arm") || bone.startsWith("Elbow") || bone.startsWith("Wrist");
  root.updateMatrixWorld(true);
  const toRoot = new T.Matrix4().copy(root.matrixWorld).invert();
  // Rigid kit on the bones the map moves (not the arms, which ride as a whole,
  // nor the head, which rides on the trunk above the bands).
  const kit: { o: T.Object3D; bone: T.Object3D; anchor: number; boneY: number }[] = [];
  for (const name of ["Hips", "Torso", "BootL", "BootR", "KneeL", "KneeR"]) {
    const bone = root.getObjectByName(name);
    if (!bone) continue;
    const boneY = new T.Vector3().setFromMatrixPosition(bone.matrixWorld).applyMatrix4(toRoot).y;
    for (const o of bone.children) {
      if ((o as T.Bone).isBone || !(o as T.Mesh).isMesh) continue;
      const box = new T.Box3().setFromObject(o).applyMatrix4(toRoot);
      // Things hung from the belt or a strap (scabbard, thigh quiver) keep
      // their hanging point; things laid on the trunk keep their middle.
      const anchor = name === "Torso" ? box.getCenter(new T.Vector3()).y : box.max.y;
      kit.push({ o, bone, anchor, boneY });
    }
  }
  const f = stretchFigure(root, bands, rigid, 0.03);
  for (const { o, bone, anchor, boneY } of kit) {
    const now = new T.Vector3().setFromMatrixPosition(bone.matrixWorld).applyMatrix4(toRoot).y;
    o.position.y += f(anchor) - anchor - (now - boneY);
  }
  root.updateMatrixWorld(true);
}

/** Per rank: head scale and its collar seat, leg and trunk bands, upper arm, feet. */
interface Plan {
  head: number;
  seat: number;
  bands: Band[];
  arm: number;
  feet: number;
}
const LEGS = (from: number, to: number, scale: number): Band => ({ from, to, scale });
const PLANS: Record<PieceKind, Plan> = {
  // Great helm on a mail aventail: pivot at the helm's lower edge.
  p: { head: 0.82, seat: -0.025, bands: [LEGS(0.13, 0.52, 1.17), LEGS(0.61, 0.73, 1.1)], arm: 1.1, feet: 0.88 },
  // Open helm with crest over the portrait.
  n: { head: 0.85, seat: -0.02, bands: [LEGS(0.13, 0.52, 1.17), LEGS(0.61, 0.73, 1.1)], arm: 1.1, feet: 0.88 },
  // The tall great helm: drawn in a little less, so it still reads as a helm.
  b: { head: 0.85, seat: -0.02, bands: [LEGS(0.13, 0.52, 1.17), LEGS(0.61, 0.73, 1.1)], arm: 1.1, feet: 0.88 },
  // Heavy rook: bascinet on a raised gorget; short, stout legs to begin with.
  r: { head: 0.82, seat: 0.012, bands: [LEGS(0.12, 0.44, 1.4), LEGS(0.52, 0.64, 1.1)], arm: 1.1, feet: 0.9 },
  // The queen is already stretched (armyFigures); a smaller head and feet.
  q: { head: 0.92, seat: -0.03, bands: [], arm: 1, feet: 0.92 },
  // Bare head in a stand-up collar: pivot at the base of the neck.
  k: { head: 0.86, seat: -0.05, bands: [LEGS(0.13, 0.52, 1.17), LEGS(0.61, 0.73, 1.1)], arm: 1.1, feet: 0.88 },
};

/** Re-proportion a bound Templar toward a real man's (about 7 heads tall). */
export function templarProportions(root: T.Object3D, rank: PieceKind) {
  const plan = PLANS[rank];
  if (plan.bands.length) lengthenBody(root, plan.bands);
  lengthenUpperArms(root, plan.arm);
  scaleHead(root, plan.head, plan.seat);
  scaleFeet(root, plan.feet);
}

/**
 * Keep a gait's feet on the floor after the legs change length: the same hip
 * and knee angles on a longer leg lift the planted foot off the ground mid
 * stride. At each key of the clip's hip-height track, pose the figure, find
 * the lowest point of the feet and take it off the hips, so the lower foot
 * meets the floor at every key, neither floating nor sinking.
 */
export function groundStride(root: T.Object3D, clips: T.AnimationClip[]) {
  const meshes = skinnedMeshes(root);
  if (!meshes.length) return;
  const bones = meshes[0].skeleton.bones;
  const rest = bones.map((b) => [b.position.clone(), b.quaternion.clone()] as const);
  root.updateMatrixWorld(true);
  const toRoot = new T.Matrix4().copy(root.matrixWorld).invert();
  const v = new T.Vector3();
  // The soles: vertices carried by a Foot bone near the floor (heel, tread
  // and toe are what touch down), one per few millimetres.
  const feet = meshes.map((mesh) => {
    const ids = new Set(mesh.skeleton.bones.flatMap((b, i) => (b.name.startsWith("Foot") ? [i] : [])));
    const pos = mesh.geometry.getAttribute("position");
    const idx = mesh.geometry.getAttribute("skinIndex"), wt = mesh.geometry.getAttribute("skinWeight");
    const into = new T.Matrix4().copy(mesh.matrixWorld).premultiply(toRoot);
    const seen = new Set<string>();
    const list: number[] = [];
    for (let i = 0; i < idx.count; i++) {
      let foot = false;
      for (let j = 0; j < 4; j++) if (wt.getComponent(i, j) > 0.5 && ids.has(idx.getComponent(i, j))) foot = true;
      if (!foot) continue;
      v.fromBufferAttribute(pos, i).applyMatrix4(into);
      if (v.y > 0.05) continue;
      const key = [v.x, v.y, v.z].map((c) => Math.round(c / 0.004)).join();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(i);
    }
    return list;
  });
  // Clips keyed from the same frames (walk and run) share their lows.
  const solved = new Map<string, number[]>();
  for (const clip of clips) {
    const hips = clip.tracks.find((t) => t.name === "Hips.position[y]");
    if (!hips) continue;
    const key = clip.tracks.map((t) => t.name + ":" + Array.from(t.values).join()).join("|");
    let lows = solved.get(key);
    if (!lows) {
      const mixer = new T.AnimationMixer(root);
      mixer.clipAction(clip).play();
      lows = Array.from(hips.times, (time) => {
        mixer.setTime(time);
        root.updateMatrixWorld(true);
        let low = Infinity;
        meshes.forEach((mesh, k) => {
          if (!feet[k].length) return;
          mesh.skeleton.update();
          for (const i of feet[k]) {
            mesh.getVertexPosition(i, v);
            low = Math.min(low, v.applyMatrix4(mesh.matrixWorld).applyMatrix4(toRoot).y);
          }
        });
        return low;
      });
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
      solved.set(key, lows);
    }
    lows.forEach((low, i) => {
      if (Number.isFinite(low)) hips.values[i] -= low;
    });
  }
  bones.forEach((b, i) => {
    b.position.copy(rest[i][0]);
    b.quaternion.copy(rest[i][1]);
  });
  root.updateMatrixWorld(true);
}
