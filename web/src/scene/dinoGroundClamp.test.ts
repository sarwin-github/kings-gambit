import * as T from "three";
import { describe, expect, it } from "vitest";
import { groundClampClip } from "./dinoGroundClamp";

/** A 0.2-tall box skinned to one Hips bone, standing on the ground. */
function figure() {
  const geo = new T.BoxGeometry(.2, .2, .2, 2, 2, 2).translate(0, .1, 0);
  const n = geo.attributes.position.count;
  geo.setAttribute("skinIndex", new T.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
  geo.setAttribute("skinWeight", new T.Float32BufferAttribute(new Float32Array(n * 4).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
  const hips = new T.Bone();
  hips.name = "Hips";
  const mesh = new T.SkinnedMesh(geo, new T.MeshBasicMaterial());
  const scene = new T.Group();
  scene.add(hips, mesh);
  scene.updateMatrixWorld(true);
  mesh.bind(new T.Skeleton([hips]));
  return scene;
}

describe("groundClampClip", () => {
  it("raises the root wherever the body would sink below the board, and only there", () => {
    const scene = figure();
    const track = new T.NumberKeyframeTrack("Hips.position[y]", [0, .5, 1], [0, -.05, .03]);
    const clip = new T.AnimationClip("death", 1, [track]);
    const lift = groundClampClip(scene, clip);
    expect(lift).toBeCloseTo(.05, 3);
    expect(Array.from(track.values).map((v) => +v.toFixed(4))).toEqual([0, 0, .03]);
    // The figure is left in its rest pose, and a second call changes nothing.
    expect(scene.getObjectByName("Hips")!.position.y).toBe(0);
    expect(groundClampClip(scene, clip)).toBe(0);
  });

  it("lifts the y of a vector root track (the retargeted models' DinoRoot)", () => {
    const scene = figure();
    const root = new T.Bone();
    root.name = "DinoRoot";
    scene.add(root);
    const hips = scene.getObjectByName("Hips")!;
    root.add(hips);
    scene.updateMatrixWorld(true);
    const track = new T.VectorKeyframeTrack("DinoRoot.position", [0, 1], [0, 0, 0, .01, -.08, .02]);
    groundClampClip(scene, new T.AnimationClip("death", 1, [track]));
    expect(Array.from(track.values).map((v) => +v.toFixed(4))).toEqual([0, 0, 0, .01, 0, .02]);
  });
});
