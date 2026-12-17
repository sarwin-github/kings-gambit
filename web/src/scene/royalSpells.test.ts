import { expect, it, vi } from "vitest";
import { Mesh, Scene, Vector3 } from "three";
import { TweenManager } from "./tween";
import { meteorShower, bloom, poisonCut, flamingArrow, throwSpear } from "./royalSpells";
import type { EffectsSystem } from "./effects";

const at = new Vector3(1,0.62,2);
const start = new Vector3(-1,0.7,0);
const fx = {spawnBurst:vi.fn(),spawnSmoke:vi.fn()} as unknown as EffectsSystem;

it("releases the spear from the grip and restores it even if the throw is interrupted", async () => {
  const scene = new Scene(), clock = new TweenManager(), held = new Mesh();
  const flight = throwSpear(scene,clock,held,at);
  clock.update(0.3);
  expect(held.visible).toBe(false);
  expect(scene.children[0].position.length()).toBeGreaterThan(0);
  clock.cancelAll();
  await flight;
  expect(held.visible).toBe(true);
  expect(scene.children).toHaveLength(0);
});

it("staggers three small meteors and cleans up all temporary spell meshes", async () => {
  const scene = new Scene(), clock = new TweenManager();
  const shower = meteorShower(scene,clock,fx,at,new Vector3(1,0,0));
  for(let i=0;i<9;i++) clock.update(0.05);
  expect(scene.children.filter(m=>m.visible)).toHaveLength(3);
  expect(scene.children.every(m=>m.scale.x<0.7)).toBe(true);
  clock.update(1);
  await shower;
  expect(scene.children).toHaveLength(0);
  const flower=bloom(scene,clock,fx,at,true);
  clock.update(1.1);
  await flower;
  expect(scene.children).toHaveLength(1);
  clock.update(1);
  await Promise.resolve();
  expect(scene.children).toHaveLength(0);
  const arrow=flamingArrow(scene,clock,fx,start,at);
  const poison=poisonCut(scene,clock,fx,at);
  clock.update(1.2);
  await Promise.all([arrow,poison]);
  expect(scene.children).toHaveLength(0);
});
