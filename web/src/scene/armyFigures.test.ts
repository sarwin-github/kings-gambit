import { describe, expect, it } from "vitest";
import { AnimationMixer, Box3, LoopOnce, type SkinnedMesh } from "three";
import { armies, type Army } from "../core/armies";
import { figure } from "./armyFigures";

describe.each(Object.keys(armies) as Army[])("%s figures", (army) => {
  for (const side of ["w", "b"] as const) {
    it("animates each rank on side " + side, () => {
      for (const rank of ["k", "q", "b", "n", "r", "p"] as const) {
        const { scene, clips } = figure(army, side, rank);
        const body = scene.getObjectByName("Livery") as SkinnedMesh;
        expect(body.isSkinnedMesh).toBe(true);
        if (army === "monsters") {
          const yaw = clips.idle.tracks.find((t) => t.name === "Head.rotation[y]")!;
          expect(yaw.values.every((v) => v === 0)).toBe(true);
          const joints = body.geometry.getAttribute("skinIndex");
          const weights = body.geometry.getAttribute("skinWeight");
          const torso = body.skeleton.bones.findIndex((bone) => bone.name === "Torso");
          for (const side of ["L", "R"]) {
            const ankle = scene.getObjectByName("Foot" + side)!;
            const knee = scene.getObjectByName("Knee" + side)!;
            expect(ankle.parent).toBe(knee);
            expect(ankle.position.x).toBeCloseTo(0);
            expect(ankle.position.z + knee.position.z).toBeCloseTo(-0.006, 3);
          }
          const shoulders = new Set<string>();
          for (let i = 0; i < joints.count; i++) {
            if (joints.getX(i) !== torso || weights.getY(i) < 0.1 || weights.getY(i) > 0.9) continue;
            const name = body.skeleton.bones[joints.getY(i)].name;
            if (name.startsWith("Arm")) shoulders.add(name);
          }
          expect(shoulders).toEqual(new Set(["ArmL", "ArmR"]));
          const tissue = scene.getObjectByName("Barbels") as SkinnedMesh;
          expect(tissue.skeleton).toBe(body.skeleton);
          const animation = new AnimationMixer(scene);
          animation.clipAction(clips.idle).play();
          animation.update(clips.idle.duration / 4);
          expect(tissue.morphTargetInfluences?.[1]).toBeCloseTo(1);
          if (rank === "r") {
            const bite = tissue.morphTargetDictionary!.bite;
            const travel = tissue.geometry.morphAttributes.position[bite].array;
            expect(travel.some(value => value > 0.04)).toBe(true);
            expect(travel.some(value => value < -0.04)).toBe(true);
            animation.setTime(clips.idle.duration * 0.55);
            expect(tissue.morphTargetInfluences![bite]).toBeLessThan(0.05);
            animation.setTime(clips.idle.duration * 0.72);
            expect(tissue.morphTargetInfluences![bite]).toBeCloseTo(1);
          }
          animation.stopAllAction();
        }
        // Monster wrists add two bones. Only the queen also has wings.
        const winged = army === "monsters" && rank === "q";
        if (winged) expect(body.skeleton.bones.map(b => b.name)).toEqual(expect.arrayContaining(["WingL", "WingR"]));
        const mantle = army === "templars" && (rank === "p" || rank === "r" || rank === "n");
        const grip = army === "templars" && ["p", "q", "k"].includes(rank);
        if (army === "dinosaurs") {
          const bounds = new Box3().setFromObject(scene, true);
          expect(bounds.min.y).toBeCloseTo(0, 2);
          expect(bounds.max.z - bounds.min.z).toBeLessThan(1.08);
          expect(scene.getObjectByName("Jaw")?.parent?.name).toBe("Head");
          expect(clips.attack.tracks.some(t => t.name === "Jaw.rotation[x]")).toBe(true);
          expect(body.geometry.getAttribute("color").array.every(Number.isFinite)).toBe(true);
        }
        const baseCount = army === "dinosaurs" ? 29 : winged ? 17 : mantle ? 16 : army === "monsters" ? 15 : 13;
        expect(body.skeleton.bones).toHaveLength(baseCount + Number(grip));
        expect(!!scene.getObjectByName("ElbowGrip")).toBe(grip);
        expect(clips.death.tracks.some(t => t.name === "ElbowGrip.quaternion")).toBe(grip && rank !== "q");
        if (grip) expect(scene.getObjectByName("BladeTip")?.parent?.name).toBe("ElbowGrip");
        if (army === "monsters") {
          // Scaling the parent here would inflate every limb at once.
          expect(clips.death.tracks.some(t => t.name === "Torso.scale")).toBe(false);
        }
        const kneels = army === "templars" || army === "wizards";
        const hip = clips.death.tracks.find(t => t.name === "Hips.position[y]")!;
        // A dinosaur's death drop scales with its hip height, and the crouched pawn's hip is low;
        // the ground clamp (dinoGroundClamp) then raises it until the flank rests on the board.
        expect(hip.values[hip.values.length - 1]).toBeLessThan(kneels ? -.12 : army === "dinosaurs" ? -.01 : -.05);
        expect(clips.death.duration).toBeCloseTo(kneels ? 1.14 : army === 'dinosaurs' ? .68 : .32);
        if (mantle) {
          const cape = scene.getObjectByName("Livery-cape") as SkinnedMesh;
          expect(cape.skeleton).toBe(body.skeleton);
          for (const name of ["MantleL", "MantleR"]) {
            const id = cape.skeleton.bones.findIndex(b => b.name === name);
            expect(cape.geometry.getAttribute("skinIndex").array.includes(id)).toBe(true);
            for (const clip of [clips.idle, clips.walk, clips.run]) {
              const swing = clip.tracks.find(t => t.name === name + ".rotation[x]")!.values;
              expect(swing[0]).toBeCloseTo(swing[swing.length - 1]);
              expect(Math.max(...swing) - Math.min(...swing)).toBeGreaterThan(0.04);
            }
          }
        }
        if (army === "templars" && (rank === "b" || rank === "n")) {
          const head = scene.getObjectByName("Head")!;
          if (rank === "n") expect(scene.getObjectByName("Portrait-adept")?.parent).toBe(head);
          const turn = clips.idle.tracks.find((track) => track.name === "Head.rotation[y]")!;
          expect(Math.max(...turn.values) - Math.min(...turn.values)).toBeGreaterThan(0.3);
          expect(clips.attack.tracks.some((track) => track.name === "Head.rotation[x]")).toBe(true);
        }
        const knee = clips.walk.tracks.find(
          (track) => track.name === (army === "dinosaurs" ? "ShinR" : "KneeR") + ".rotation[x]",
        )!;
        expect(Math.max(...knee.values)).toBeGreaterThan(0.05);
        const mixer = new AnimationMixer(scene);
        const arm = scene.getObjectByName(army === "dinosaurs" ? "UpperArmL" : "ArmL")!;
        for (const clip of Object.values(clips)) {
          expect(clip.validate()).toBe(true);
          const action = mixer.clipAction(clip);
          // Match PieceView.playOneShot so the last pose has zero slope.
          if (clip === clips.death) {
            action.setLoop(LoopOnce, 1);
            action.clampWhenFinished = true;
          }
          action.play();
          mixer.update(clip.duration * 0.42);
          scene.updateMatrixWorld(true);
          const box = new Box3().setFromObject(scene, true);
          expect(Number.isFinite(box.max.y)).toBe(true);
          if (clip === clips.death && grip && rank !== "q") {
            const tip = scene.getObjectByName("BladeTip")!;
            const wrist = tip.parent!;
            for (const time of [.75, .94, 1.12]) {
              mixer.setTime(time);
              const point = tip.getWorldPosition(tip.position.clone());
              const hand = wrist.getWorldPosition(wrist.position.clone());
              // The fist must continue away from the elbow, never fold
              // back through the cuff when the blade points down.
              const elbow = wrist.parent!.getWorldPosition(hand.clone());
              const forearm = hand.clone().sub(elbow).normalize();
              const knuckles = wrist.position.clone().normalize().transformDirection(wrist.matrixWorld);
              expect(knuckles.dot(forearm)).toBeGreaterThan(.65);
              expect(Math.abs(point.y)).toBeLessThan(.012);
              expect(Math.abs(point.x - hand.x)).toBeLessThan(.005);
              expect(Math.abs(point.z - hand.z)).toBeLessThan(.005);
            }
          }
          if (clip === clips.death && army === "wizards") {
            mixer.setTime(1.06);
            const head = scene.getObjectByName("Head")!;
            expect(head.getWorldPosition(head.position.clone()).y).toBeGreaterThan(.33);
          }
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
        if (army === "wizards" && rank === "k") {
          expect(scene.getObjectByName("Monocle")?.parent).toBe(face);
        }
        if (army === "wizards" && rank === "q") {
          expect(scene.getObjectByName("QueenStaffGarland")?.parent).toBe(scene.getObjectByName("ElbowR"));
          expect(body.geometry.getAttribute("uv").count).toBe(body.geometry.getAttribute("position").count);
        }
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
