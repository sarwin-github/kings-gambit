import { expect, it, vi } from "vitest";
import { InstancedMesh, Matrix4, Scene, Vector3 } from "three";
import { FALL, fallDistance, fallingSpikes } from "./fallingSpikes";
import { TweenManager } from "./tween";
import type { EffectsSystem } from "./effects";

const fx = () => ({ spawnBurst: vi.fn(), spawnSmoke: vi.fn(), spawnFlash: vi.fn() }) as unknown as EffectsSystem & {
  spawnBurst: ReturnType<typeof vi.fn>;
};

it("drops the killing spike through the body on time, then crumbles and cleans up", async () => {
  const scene = new Scene(), clock = new TweenManager(), effects = fx();
  const ground = new Vector3(1.02, 0, -2.04);
  const jolts: number[] = [];
  let now = 0, struckAt = -1;
  const done = fallingSpikes({ scene, tweens: clock, fx: effects, ground, impactAt: 0.55, onImpact: (s) => jolts.push(s) })
    .then((hit) => { struckAt = now; return hit; });
  // Three draws: the shadow, the spikes, the chips.
  expect(scene.children).toHaveLength(3);
  const spikes = scene.getObjectByName("Falling spikes") as InstancedMesh;
  expect(spikes.isInstancedMesh).toBe(true);
  expect(spikes.count).toBe(9);
  const step = 1 / 60, m = new Matrix4(), p = new Vector3();
  let shadowed = 0;
  for (let frame = 0; frame < 60 * 4; frame++) {
    now += step;
    clock.update(step);
    await Promise.resolve();
    if (now < 0.3) shadowed = Math.max(shadowed, (scene.getObjectByName("Spike shadow") as unknown as { material: { opacity: number } })?.material.opacity ?? 0);
    if (Math.abs(now - 0.56) < step / 2) {
      // The killing spike stands in the victim's square, its point in the stone.
      spikes.getMatrixAt(0, m);
      p.setFromMatrixPosition(m);
      expect(Math.hypot(p.x - ground.x, p.z - ground.z)).toBeLessThan(0.08);
      expect(p.y).toBeLessThan(0);
    }
  }
  expect(await done).toBe(true);
  expect(Math.abs(struckAt - 0.55)).toBeLessThan(0.03);
  // The square darkens before anything lands.
  expect(shadowed).toBeGreaterThan(0.2);
  // Every spike jolts the camera, the kill hardest.
  expect(jolts.length).toBe(9);
  expect(Math.max(...jolts)).toBeGreaterThan(0.4);
  expect(effects.spawnBurst.mock.calls.length).toBeGreaterThan(9);
  expect(scene.children).toHaveLength(0);
});

it("reports a cut-short rain as no hit and still cleans up", async () => {
  const scene = new Scene(), clock = new TweenManager();
  const done = fallingSpikes({ scene, tweens: clock, fx: fx(), ground: new Vector3(), impactAt: 0.6, count: 12 });
  clock.update(0.2);
  clock.cancelAll();
  expect(await done).toBe(false);
  expect(scene.children).toHaveLength(0);
});

it("falls the whole drop in FALL seconds, accelerating", () => {
  expect(fallDistance(FALL)).toBeCloseTo(4.4, 3);
  expect(fallDistance(0)).toBe(0);
  expect(fallDistance(FALL / 2)).toBeLessThan(4.4 / 2);
});
