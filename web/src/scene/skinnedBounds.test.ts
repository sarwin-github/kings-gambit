import { describe, expect, it } from "vitest";
import { AnimationMixer, type SkinnedMesh } from "three";
import { threeSkinnedBounds } from "./skinnedBounds";
import { figure } from "./armyFigures";

describe("fast skinned bounds", () => {
  it("matches three's bounds bit for bit, posed and at rest", () => {
    for (const army of ["monsters", "templars", "wizards"] as const)
      for (const rank of ["q", "n"] as const) {
        const { scene, clips } = figure(army, "w", rank);
        for (const posed of [false, true]) {
          if (posed) {
            const mixer = new AnimationMixer(scene);
            mixer.clipAction(clips.idle).play();
            mixer.update(clips.idle.duration / 3);
          }
          scene.updateMatrixWorld(true);
          let checked = 0;
          scene.traverse((o) => {
            const mesh = o as SkinnedMesh;
            if (!mesh.isSkinnedMesh) return;
            mesh.computeBoundingBox();
            mesh.computeBoundingSphere();
            const fast = [mesh.boundingBox!.clone(), mesh.boundingSphere!.clone()] as const;
            threeSkinnedBounds.box.call(mesh);
            threeSkinnedBounds.sphere.call(mesh);
            expect(fast[0].equals(mesh.boundingBox!)).toBe(true);
            expect(fast[1].equals(mesh.boundingSphere!)).toBe(true);
            checked++;
          });
          expect(checked).toBeGreaterThan(0);
        }
      }
  }, 120000);
});
