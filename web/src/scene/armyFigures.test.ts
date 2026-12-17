import { describe, expect, it } from "vitest";
import { AnimationMixer, Box3, type SkinnedMesh } from "three";
import { armies, type Army } from "../core/armies";
import { figure } from "./armyFigures";

describe.each(Object.keys(armies) as Army[])("%s figures", (army) => {
  for (const side of ["w", "b"] as const) {
    it("animates each rank on side " + side, () => {
      for (const rank of ["k", "q", "b", "n", "r", "p"] as const) {
        const { scene, clips } = figure(army, side, rank);
        const body = scene.getObjectByName("Livery") as SkinnedMesh;
        expect(body.isSkinnedMesh).toBe(true);
        // Monsters add a wrist bone per arm so the claws can trail (armyRig).
        expect(body.skeleton.bones).toHaveLength(army === "monsters" ? 15 : 13);
        if (army === "templars" && (rank === "b" || rank === "n")) {
          const head = scene.getObjectByName("Head")!;
          if (rank === "n") expect(scene.getObjectByName("Portrait-adept")?.parent).toBe(head);
          const turn = clips.idle.tracks.find((track) => track.name === "Head.rotation[y]")!;
          expect(Math.max(...turn.values) - Math.min(...turn.values)).toBeGreaterThan(0.3);
          expect(clips.attack.tracks.some((track) => track.name === "Head.rotation[x]")).toBe(true);
        }
        const knee = clips.walk.tracks.find(
          (track) => track.name === "KneeR.rotation[x]",
        )!;
        expect(Math.max(...knee.values)).toBeGreaterThan(0.05);
        const mixer = new AnimationMixer(scene);
        const arm = scene.getObjectByName("ArmL")!;
        for (const clip of Object.values(clips)) {
          expect(clip.validate()).toBe(true);
          mixer.clipAction(clip).play();
          mixer.update(clip.duration * 0.42);
          scene.updateMatrixWorld(true);
          const box = new Box3().setFromObject(scene, true);
          expect(Number.isFinite(box.max.y)).toBe(true);
          if (clip === clips.attack)
            expect(Math.abs(arm.rotation.x)).toBeGreaterThan(0.1);
          mixer.stopAllAction();
        }
      }
      // Six full figures with skinned bounds per clip: seconds, not milliseconds.
    }, 15000);
  }
});

describe("fitted uniforms", () => {
  it.each(["templars", "wizards"] as const)(
    "keeps %s portraits and clothing attached to the walking figure",
    (army) => {
      for (const rank of ["k", "q"] as const) {
        const { scene, clips } = figure(army, "w", rank);
        const body = scene.getObjectByName("Livery") as SkinnedMesh;
        const face = scene.getObjectByName(
          rank === "k" ? "Portrait-sage" : "Portrait-lady",
        )!;
        expect(face.parent).toBe(scene.getObjectByName("Head"));
        const mixer = new AnimationMixer(scene);
        mixer.clipAction(clips.walk).play();
        mixer.update(0.31);
        scene.updateMatrixWorld(true);
        for (const name of army === "wizards" ? ["robes"] : ["plate"]) {
          const layer = scene.getObjectByName(name) as SkinnedMesh;
          expect(layer.skeleton).toBe(body.skeleton);
          const box = new Box3().setFromObject(layer, true);
          expect(box.isEmpty()).toBe(false);
          expect(Number.isFinite(box.min.y)).toBe(true);
        }
      }
    },
  );
  it("keeps monster shading independent of the armor texture", () => {
    const { scene } = figure("monsters", "b", "p");
    const body = scene.getObjectByName("Livery") as SkinnedMesh;
    expect(body.material).toMatchObject({ metalness: 0.018 });
    const colors = body.geometry.getAttribute("color");
    expect(Array.from(colors.array).every(Number.isFinite)).toBe(true);
  });
});

describe("Templar equipment", () => {
  it.each(["w", "b"] as const)(
    "keeps both quivers attached during movement for %s",
    (side) => {
      for (const [rank, quiver, mount] of [
        ["n", "ThighQuiver", "BootL"],
        ["b", "BackQuiver", "Torso"],
      ] as const) {
        const { scene, clips } = figure("templars", side, rank);
        const gear = scene.getObjectByName(quiver)!;
        expect(gear.parent?.name).toBe(mount);
        const position = gear.position.clone();
        const mixer = new AnimationMixer(scene);
        for (const clip of [clips.walk, clips.attack]) {
          mixer.clipAction(clip).play();
          for (let i = 0; i < 5; i++) {
            mixer.update(clip.duration / 5);
            scene.updateMatrixWorld(true);
            expect(gear.position.equals(position)).toBe(true);
            expect(gear.matrixWorld.elements.every(Number.isFinite)).toBe(true);
          }
          mixer.stopAllAction();
        }
        if (rank === "n")
          expect(scene.getObjectByName("WarSpear")?.parent?.name).toBe(
            "ElbowL",
          );
        else expect(scene.getObjectByName("WarSpear")).toBeUndefined();
      }
    },
  );
});
