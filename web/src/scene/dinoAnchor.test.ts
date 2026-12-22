import { describe, expect, it } from "vitest";
import * as T from "three";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import { TILE } from "./board";
import { PieceFactory } from "./pieces";

type Template = { scene: T.Object3D; scale: number; offset: T.Vector3; clips: { idle?: T.AnimationClip } };

const feetOf = (root: T.Object3D, quadruped: boolean) => {
  const feet: T.Object3D[] = [];
  root.traverse((n) => { if (/^Toe[LR]$/.test(n.name) || (quadruped && /^Hand[LR]$/.test(n.name))) feet.push(n); });
  return feet;
};

// Placed the way PieceFactory.create places a template, then played through its idle the way
// PieceView plays it (the first bone's x/z pinned), the middle of the feet must sit on the
// container origin: the centre of the square.
describe("dinosaur ground anchor", () => {
  const factory = new PieceFactory();
  factory.setArmies({ w: "dinosaurs", b: "dinosaurs" });
  for (const side of ["w", "b"] as const) {
    it("stands every rank on the middle of its feet, side " + side, () => {
      for (const rank of ["k", "q", "b", "n", "r", "p"] as const) {
        const template = (factory as unknown as { templateFor: (a: string, c: string, k: string) => Template }).templateFor("dinosaurs", side, rank);
        // In vitest the GLB models never load: these are the procedural figures.
        const model = SkeletonUtils.clone(template.scene);
        model.scale.setScalar(template.scale);
        model.position.copy(template.offset);
        const holder = new T.Group().add(model);
        const feet = feetOf(model, rank === "r");
        expect(feet.length, rank).toBe(rank === "r" ? 4 : 2);
        let root: T.Bone | undefined;
        model.traverse((n) => { if (!root && (n as T.Bone).isBone) root = n as T.Bone; });
        const rest = root!.position.clone();
        const mixer = new T.AnimationMixer(model);
        mixer.clipAction(template.clips.idle!).play();
        for (const t of [0, 0.37, 0.81]) {
          mixer.setTime(t * template.clips.idle!.duration);
          root!.position.x = rest.x;
          root!.position.z = rest.z;
          holder.updateMatrixWorld(true);
          const mid = feet.reduce((s, f) => s.add(f.getWorldPosition(new T.Vector3())), new T.Vector3()).divideScalar(feet.length);
          expect(Math.hypot(mid.x, mid.z) / TILE, `${side}${rank} at ${t}`).toBeLessThan(0.02);
        }
      }
    }, 120_000);
  }
});
