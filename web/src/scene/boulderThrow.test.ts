import { expect, it } from "vitest";
import { AnimationMixer, Scene, Vector3 } from "three";
import { figure } from "./armyFigures";
import { boulderArc, boulderThrow, HEAVE } from "./boulderThrow";
import { TweenManager } from "./tween";
import type { EffectsSystem } from "./effects";
import type { PoseHook } from "./handSpears";

// Building a sculpt is slow: one brute serves every test.
let built: ReturnType<typeof figure> | null = null;
const brute = () => (built ??= figure("monsters", "w", "r"));

it("heaves the claws overhead before the release and brings them forward after", () => {
  const { scene, clips } = brute();
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(clips.attack).play();
  const wrist = scene.getObjectByName("WristL")!, head = scene.getObjectByName("Head")!;
  const at = (t: number) => {
    mixer.setTime(t);
    return { wrist: wrist.getWorldPosition(new Vector3()), head: head.getWorldPosition(new Vector3()) };
  };
  const grab = at(HEAVE.grab), cocked = at(0.56), thrown = at(HEAVE.release + 0.04);
  expect(grab.wrist.y).toBeLessThan(grab.head.y - 0.3);
  expect(cocked.wrist.y).toBeGreaterThan(cocked.head.y);
  expect(thrown.wrist.z).toBeGreaterThan(cocked.wrist.z + 0.1);
}, 60000);

it("lands on the victim on time, rolls away and cleans up after itself", async () => {
  const world = new Scene(), clock = new TweenManager(), hooks = new Set<PoseHook>();
  const { scene: body, clips } = brute();
  world.add(body);
  const mixer = new AnimationMixer(body);
  const action = mixer.clipAction(clips.attack).play();
  const clip = 0.95;
  action.setEffectiveTimeScale(1 / clip);
  let spawned = 0;
  const fx = { spawnBurst: () => spawned++, spawnSmoke: () => spawned++ } as unknown as EffectsSystem;
  const target = new Vector3(0, 0.62, 3.06);
  let landedAt = -1, now = 0;
  const landed = boulderThrow({ scene: world, tweens: clock, fx, hooks, figure: body, root: new Vector3(), target, floor: 0, clip })
    .then((hit) => { landedAt = now; return hit; });
  expect(world.getObjectByName("Thrown boulder")).toBeDefined();
  const step = 1 / 60;
  let overhead = 0;
  for (let frame = 0; frame < 60 * 4; frame++) {
    now += step;
    clock.update(step);
    mixer.update(step);
    for (const hook of hooks) hook(step);
    await Promise.resolve();
    const rock = world.getObjectByName("Thrown boulder");
    if (rock && now > clip * 0.5 && now < clip * HEAVE.release) overhead = Math.max(overhead, rock.position.y);
  }
  expect(await landed).toBe(true);
  const expected = clip * HEAVE.release + boulderArc(3).flight;
  expect(Math.abs(landedAt - expected)).toBeLessThan(0.12);
  expect(overhead).toBeGreaterThan(0.9);
  expect(spawned).toBeGreaterThan(3);
  // Everything it put in the scene is gone, and its hook is unhooked.
  expect(world.children).toEqual([body]);
  world.remove(body);
  expect(hooks.size).toBe(0);
}, 60000);

it("reports a cut-short throw as no hit and still cleans up", async () => {
  const world = new Scene(), clock = new TweenManager(), hooks = new Set<PoseHook>();
  const { scene: body } = brute();
  const fx = { spawnBurst: () => undefined, spawnSmoke: () => undefined } as unknown as EffectsSystem;
  const landed = boulderThrow({ scene: world, tweens: clock, fx, hooks, figure: body, root: new Vector3(), target: new Vector3(0, 0.6, 1), floor: 0, clip: 0.95 });
  clock.update(0.2);
  clock.cancelAll();
  expect(await landed).toBe(false);
  expect(world.children).toHaveLength(0);
  expect(hooks.size).toBe(0);
}, 60000);

it("lobs higher and longer the further the rock has to go", () => {
  const near = boulderArc(1), far = boulderArc(7);
  expect(far.height).toBeGreaterThan(near.height * 2);
  expect(far.flight).toBeGreaterThan(near.flight);
});
