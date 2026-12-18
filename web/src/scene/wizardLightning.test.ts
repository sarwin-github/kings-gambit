import { expect, it, vi } from "vitest";
import { AnimationMixer, Scene, Texture, Vector3 } from "three";
import { TweenManager } from "./tween";
import type { EffectsSystem } from "./effects";
import type { SpellLight } from "./spells";

// No 2D canvas under node: the glow sprites get a blank texture.
vi.mock("./textures", () => ({ radialTexture: () => new Texture() }));
const { lightningStrike, tomePoint, BoltMesh, MAX_BOLT_POINTS } = await import("./wizardLightning");
const { figure } = await import("./armyFigures");
const { holyLight } = await import("./royalSpells");

it("lands three holy bursts and releases the beam after the final hit", async () => {
  const scene = new Scene(), clock = new TweenManager(), effects = fx();
  const cast = holyLight(scene, clock, effects, new Vector3());
  clock.update(0.18);
  expect(effects.spawnFlash).toHaveBeenCalledTimes(1);
  clock.update(0.32);
  expect(effects.spawnFlash).toHaveBeenCalledTimes(2);
  clock.update(0.46);
  expect(await cast).toBe(true);
  expect(effects.spawnFlash).toHaveBeenCalledTimes(3);
  clock.update(0.61);
  await Promise.resolve();
  expect(scene.children).toHaveLength(0);
});

it("cancels a prayer without applying a final hit", async () => {
  const scene = new Scene(), clock = new TweenManager(), effects = fx();
  const cast = holyLight(scene, clock, effects, new Vector3());
  clock.update(0.2);
  clock.cancelAll();
  expect(await cast).toBe(false);
  expect(effects.spawnFlash).toHaveBeenCalledTimes(1);
  expect(scene.children).toHaveLength(0);
});

const fx = () => ({ spawnBurst: vi.fn(), spawnSmoke: vi.fn(), spawnFlash: vi.fn() }) as unknown as EffectsSystem;
const call = (scene: Scene, tweens: TweenManager, light: SpellLight | null = null) => ({
  scene, tweens, fx: fx(), light, eye: new Vector3(0, 9, 9), tome: () => new Vector3(-1, 1.2, 1),
  ground: new Vector3(1, 0, -1), body: new Vector3(1, 0.62, -1), white: true,
});

it("strikes after the tome charges, re-strikes, then cleans up everything", async () => {
  const scene = new Scene(), clock = new TweenManager();
  const light = { set: vi.fn(), release: vi.fn() } as unknown as SpellLight;
  const strike = lightningStrike(call(scene, clock, light));
  clock.update(0.1);
  expect(scene.getObjectByName("Lightning")!.visible).toBe(true);
  expect(scene.getObjectByName("Lightning scorch")!.visible).toBe(false);
  clock.update(0.07);
  expect(await strike).toBe(true);
  expect(scene.getObjectByName("Lightning scorch")!.visible).toBe(true);
  for (let i = 0; i < 12; i++) clock.update(0.05);
  await Promise.resolve();
  expect(scene.getObjectByName("Lightning")).toBeUndefined();
  expect(light.release).toHaveBeenCalledTimes(1);
  clock.update(2);
  await Promise.resolve();
  expect(scene.children).toHaveLength(0);
});

it("leaves nothing behind and reports no hit when cancelled while charging", async () => {
  const scene = new Scene(), clock = new TweenManager();
  const strike = lightningStrike(call(scene, clock));
  clock.update(0.05);
  clock.cancelAll();
  expect(await strike).toBe(false);
  expect(scene.children).toHaveLength(0);
});

it("keeps every strand inside the preallocated buffers", () => {
  const bolts = new BoltMesh(0xffffff);
  const a = new Vector3(), b = new Vector3(0, 5, 0);
  let added = 0;
  while (bolts.add(a, b, 4, 0.2, 0.1, 1, 0) >= 0) added++;
  expect(added).toBe(Math.floor(MAX_BOLT_POINTS / 17));
  bolts.build(new Vector3(5, 5, 5), 1);
  expect(bolts.mesh.geometry.drawRange.count).toBe(added * 16 * 6 * 6);
  bolts.dispose();
});

it("lifts the wizard knight's tome toward the target at the moment of the strike", () => {
  const { scene, clips } = figure("wizards", "w", "n");
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(clips.attack).play();
  mixer.setTime(0);
  const arc = scene.getObjectByName("StaticArc0")!;
  expect(arc.parent).toBe(scene.getObjectByName("StaffFocus"));
  const amplitudes = new Set<number>();
  for (let i = 0; i < 20; i++) {
    mixer.setTime(i / 30);
    amplitudes.add(arc.scale.x);
  }
  expect(amplitudes.size).toBeGreaterThan(1);
  mixer.setTime(0);
  const rest = tomePoint(scene)!.clone();
  mixer.setTime(0.42);
  const lifted = tomePoint(scene)!;
  expect(lifted.y - rest.y).toBeGreaterThan(0.08);
  mixer.setTime(0.999);
  expect(tomePoint(scene)!.distanceTo(rest)).toBeLessThan(0.02);
}, 30000); // building a full figure is slow on a loaded machine
