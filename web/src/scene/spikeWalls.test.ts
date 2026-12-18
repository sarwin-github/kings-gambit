import { expect, it, vi } from "vitest";
import { InstancedMesh, Matrix4, Scene, Vector3 } from "three";
import { GAP, WALL, spikeWalls } from "./spikeWalls";
import { TweenManager } from "./tween";
import type { EffectsSystem } from "./effects";

const fx = () => ({ spawnBurst: vi.fn(), spawnSmoke: vi.fn(), spawnFlash: vi.fn() }) as unknown as EffectsSystem & {
  spawnBurst: ReturnType<typeof vi.fn>;
};

it("raises the walls either side, slams them shut on time, sinks them and cleans up", async () => {
  const scene = new Scene(), clock = new TweenManager(), effects = fx();
  const ground = new Vector3(0.51, 0, 0.51);
  // Attacking along +z: the walls stand either side along x.
  const across = new Vector3(0, 0, 1);
  const jolts: number[] = [];
  let now = 0, shutAt = -1;
  const done = spikeWalls({ scene, tweens: clock, fx: effects, ground, across, slamAt: 1.05, gore: 0x5f7d1c, onImpact: (s) => jolts.push(s) })
    .then((hit) => { shutAt = now; return hit; });
  const walls = scene.getObjectByName("Wall spikes")!.parent!.getObjectByName("Spike walls") as InstancedMesh;
  expect(walls.count).toBe(2);
  const m = new Matrix4(), p = new Vector3(), q = new Vector3();
  const wall = (i: number, out: Vector3) => {
    walls.getMatrixAt(i, m);
    return out.setFromMatrixPosition(m);
  };
  // Buried at the start: hidden under the board, not by `visible`.
  expect(wall(0, p).y).toBeLessThan(-WALL.height);
  expect(walls.visible).toBe(true);
  const step = 1 / 60;
  for (let frame = 0; frame < 60 * 4; frame++) {
    now += step;
    clock.update(step);
    await Promise.resolve();
    if (Math.abs(now - 0.6) < step / 2) {
      // Risen, open wide.
      wall(0, p);
      wall(1, q);
      expect(p.y).toBeGreaterThan(-0.12);
      expect(Math.abs(p.x - q.x)).toBeGreaterThan(2 * GAP.ground);
      expect(Math.abs(p.z - ground.z)).toBeLessThan(1e-6);
    }
    if (Math.abs(now - 1.07) < step / 2) {
      // Shut on the body.
      wall(0, p);
      wall(1, q);
      expect(Math.abs(p.x - ground.x)).toBeLessThan(GAP.shut + 0.03);
      expect(Math.abs(q.x - ground.x)).toBeLessThan(GAP.shut + 0.03);
    }
  }
  expect(await done).toBe(true);
  expect(Math.abs(shutAt - 1.05)).toBeLessThan(0.03);
  expect(Math.max(...jolts)).toBe(1);
  expect(effects.spawnBurst.mock.calls.some((call) => call[1] === 0x5f7d1c)).toBe(true);
  expect(scene.children).toHaveLength(0);
});

it("reports a cut-short crush as no hit and still cleans up", async () => {
  const scene = new Scene(), clock = new TweenManager();
  const done = spikeWalls({ scene, tweens: clock, fx: fx(), ground: new Vector3(), across: new Vector3(1, 0, 0), slamAt: 1 });
  clock.update(0.5);
  clock.cancelAll();
  expect(await done).toBe(false);
  expect(scene.children).toHaveLength(0);
});
