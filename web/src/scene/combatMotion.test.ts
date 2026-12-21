import { expect, it } from "vitest";
import { AnimationMixer, Object3D, Scene, Vector3 } from "three";
import { figure } from "./armyFigures";
import { bladeTrail, windUpBlast } from "./combatEffects";
import { TweenManager } from "./tween";
import { SPELL_LOOK } from "./spells";
import { wizardBloom, BLOOM_OPEN, BLOOM_SCATTER } from "./wizardBloom";
import type { EffectsSystem } from "./effects";

it.each(["k"] as const)(
  "sweeps the %s blade forward during the contact window",
  (rank) => {
    const { scene, clips } = figure("templars", "w", rank);
    const mixer = new AnimationMixer(scene);
    mixer.clipAction(clips.attack).play();
    const tip = scene.getObjectByName("BladeTip")!;
    const contact = 0.56;
    const sample = (t: number) => {
      mixer.setTime(t);
      return tip.getWorldPosition(new Vector3());
    };
    const rest = sample(0),
      raised = sample(contact * 0.68),
      hit = sample(contact),
      follow = sample(contact + 0.15);
    expect(Math.abs(hit.x)).toBeLessThan(.13);
    expect(hit.y).toBeGreaterThan(.45);
    expect(hit.y).toBeLessThan(.82);
    expect(raised.distanceTo(hit)).toBeGreaterThan(0.24);
    expect(hit.z).toBeGreaterThan(rest.z);
    expect(follow.distanceTo(hit)).toBeGreaterThan(0.11);
    expect(sample(0.999).distanceTo(rest)).toBeLessThan(0.02);
  },
);

it("cocks the Templar pawn's sword back, then cuts twice through the body, the second one the kill", () => {
  const { scene, clips } = figure("templars", "b", "p");
  const { impact, hits, seconds } = clips.attack.userData as { impact: number; hits: number[]; seconds: number };
  expect(hits).toHaveLength(1);
  expect(hits[0]).toBeLessThan(impact - 0.2);
  expect(seconds).toBeGreaterThan(1.2);
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(clips.attack).play();
  const tip = scene.getObjectByName("BladeTip")!;
  const blade = (t: number) => {
    mixer.setTime(t);
    return [tip.parent!.getWorldPosition(new Vector3()), tip.getWorldPosition(new Vector3())];
  };
  const rest = blade(0)[1];
  // The wind-up carries the point back behind the shoulder.
  expect(Math.min(...[0.1, 0.14, 0.17, 0.2].map((t) => blade(t)[1].z))).toBeLessThan(rest.z - 0.4);
  // At each hit the edge is in the body of a victim at striking distance
  // (sceneEngine reach 0.68 rig units), not short of it or past it.
  for (const contact of [hits[0], impact]) {
    const [grip, point] = blade(contact);
    let inside = 0;
    for (let i = 0; i <= 10; i++) {
      const p = grip.clone().lerp(point, i / 10);
      if (Math.hypot(p.x, p.z - 0.68) < 0.2 && p.y > 0.3 && p.y < 1.15) inside++;
    }
    expect(inside).toBeGreaterThanOrEqual(2);
  }
  // Between the cuts the blade is carried well away and comes in again.
  expect(blade((hits[0] + impact) / 2)[1].distanceTo(blade(impact)[1])).toBeGreaterThan(0.2);
  expect(blade(0.999)[1].distanceTo(rest)).toBeLessThan(0.02);
}, 30000);

it.each(["q"] as const)(
  "lands the Templar %s's two blows forward at the body, the second one the kill",
  (rank) => {
    const { scene, clips } = figure("templars", "b", rank);
    const { impact, hits, seconds } = clips.attack.userData as { impact: number; hits: number[]; seconds: number };
    expect(hits).toHaveLength(1);
    expect(hits[0]).toBeLessThan(impact - 0.2);
    expect(seconds).toBeGreaterThan(1.2);
    const mixer = new AnimationMixer(scene);
    mixer.clipAction(clips.attack).play();
    const tip = scene.getObjectByName("BladeTip")!;
    const sample = (t: number) => {
      mixer.setTime(t);
      return tip.getWorldPosition(new Vector3());
    };
    const rest = sample(0);
    for (const contact of [hits[0], impact]) {
      const hit = sample(contact);
      expect(Math.abs(hit.x)).toBeLessThan(0.13);
      expect(hit.y).toBeGreaterThan(0.45);
      expect(hit.y).toBeLessThan(0.82);
      expect(hit.z).toBeGreaterThan(rest.z + 0.1);
    }
    // Between the blows the weapon is drawn well away and comes in again.
    const between = sample((hits[0] + impact) / 2);
    expect(between.distanceTo(sample(impact))).toBeGreaterThan(0.2);
    expect(sample(0.999).distanceTo(rest)).toBeLessThan(0.02);
  },
  30000,
);

it("keeps the charge on the moving staff during release", () => {
  const { scene, clips } = figure("wizards", "b", "b");
  const focus = scene.getObjectByName("StaffFocus")!;
  expect(focus.parent?.name).toBe("ElbowR");
  const start = focus.getWorldPosition(new Vector3());
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(clips.attack).play();
  mixer.update(0.42);
  expect(focus.getWorldPosition(new Vector3()).z).toBeGreaterThan(start.z);
});

it("holds the open flower until the blast is ready and clears all effects", async () => {
  const scene = new Scene(),
    clock = new TweenManager(),
    at = new Vector3();
  let bursts = 0;
  const fx = { spawnBurst: () => bursts++ } as unknown as EffectsSystem;
  const done = wizardBloom(scene, clock, fx, at, true, () =>
    windUpBlast(scene, clock, at, SPELL_LOOK.w, 1.75),
  );
  clock.update(BLOOM_OPEN);
  await Promise.resolve();
  clock.update(0.4);
  expect(scene.getObjectByName("Blast buildup")).toBeDefined();
  expect(bursts).toBe(0);
  clock.update(0.3);
  expect(await done).toBe(true);
  // The blast: a burst of petals and one of sparks.
  expect(bursts).toBe(2);
  clock.update(BLOOM_SCATTER + 0.1);
  await Promise.resolve();
  expect(scene.children).toHaveLength(0);
});

it("cancels a buildup and sword trail without a late hit", async () => {
  const scene = new Scene(),
    clock = new TweenManager(),
    tip = new Object3D();
  new Object3D().add(tip);
  const charge = windUpBlast(scene, clock, new Vector3(), SPELL_LOOK.b, 1);
  const slash = bladeTrail(scene, clock, tip, 0.42, false);
  clock.update(0.33);
  clock.cancelAll();
  await slash;
  expect(await charge).toBe(false);
  expect(scene.children).toHaveLength(0);
});
