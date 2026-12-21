import { expect, it, vi } from "vitest";
import { Scene, Vector3 } from "three";
import { TweenManager } from "./tween";
import { meteorShower, poisonCut } from "./royalSpells";
import type { EffectsSystem } from "./effects";

const at = new Vector3(1,0.62,2);
const fx = {spawnBurst:vi.fn(),spawnSmoke:vi.fn()} as unknown as EffectsSystem;

it("accelerates the meteor and clears the wake without an impact on cancellation", async () => {
  const scene = new Scene(), clock = new TweenManager();
  const shower = meteorShower(scene, clock, fx, at, new Vector3(1,0,0));
  const first = scene.children[0], y = first.position.y;
  clock.update(0.2);
  const middle = first.position.y;
  clock.update(0.2);
  expect(middle - first.position.y).toBeGreaterThan(y - middle);
  vi.mocked(fx.spawnBurst).mockClear();
  clock.cancelAll();
  expect(await shower).toBe(false);
  expect(fx.spawnBurst).not.toHaveBeenCalled();
  expect(scene.children).toHaveLength(0);
});

it("staggers three small meteors and cleans up all temporary spell meshes", async () => {
  const scene = new Scene(), clock = new TweenManager();
  const shower = meteorShower(scene,clock,fx,at,new Vector3(1,0,0));
  for(let i=0;i<9;i++) clock.update(0.05);
  expect(scene.children.filter(m=>m.visible)).toHaveLength(3);
  expect(scene.children.every(m=>m.scale.x<0.7)).toBe(true);
  vi.mocked(fx.spawnBurst).mockClear();
  clock.update(1);
  expect(await shower).toBe(true);
  expect(fx.spawnBurst).toHaveBeenCalledTimes(3);
  expect(scene.children).toHaveLength(0);
  const poison=poisonCut(scene,clock,fx,at);
  clock.update(1.2);
  await poison;
  expect(scene.children).toHaveLength(0);
});
