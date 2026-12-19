import { expect, it, vi } from "vitest";
import { AnimationMixer, Scene, Vector3 } from "three";
import { robotKnives, KNIFE_THROW } from "./robotKnives";
import { TweenManager } from "./tween";
import { figure } from "./armyFigures";
import type { EffectsSystem } from "./effects";

const fx = { spawnFlash: vi.fn(), spawnBurst: vi.fn(), spawnSmoke: vi.fn() } as unknown as EffectsSystem;
const target = new Vector3(0.3, 0.62, 2.3);
const fallback = new Vector3(0, 0.9, 0);

it("throws the knight's knives hand over hand, kills on the last and cleans up even on restart", async () => {
  const scene = new Scene(), clock = new TweenManager(), report = vi.fn(), onRelease = vi.fn(), onHit = vi.fn();
  const body = figure("robots", "w", "n");
  const { impact, seconds, hits } = body.clips.attack.userData as { impact: number; seconds: number; hits: number[] };
  expect(seconds).toBe(KNIFE_THROW.seconds);
  expect(impact).toBeCloseTo(KNIFE_THROW.releases[3] + KNIFE_THROW.flight, 6);
  expect(hits).toHaveLength(3);
  const mixer = new AnimationMixer(body.scene);
  mixer.clipAction(body.clips.attack).play();
  mixer.timeScale = 1 / seconds;
  const throws = () => robotKnives(scene, clock, fx, body.scene, fallback, target, report, { onRelease, onHit });
  const salvo = throws();
  let seen = 0;
  for (let i = 0; i < 80; i++) {
    mixer.update(1 / 60);
    clock.update(1 / 60);
    scene.updateMatrixWorld();
    scene.traverse((node) => expect(node.matrixWorld.elements.every(Number.isFinite)).toBe(true));
    seen = Math.max(seen, scene.children[0]?.children.filter((c) => c.visible).length ?? 0);
  }
  expect(await salvo).toBe(true);
  expect(seen).toBeGreaterThan(2);
  expect(onRelease.mock.calls.map((c) => c[1])).toEqual(["R", "L", "R", "L"]);
  // Each knife leaves from its own fist, out in front of the chest.
  for (const [at, hand] of onRelease.mock.calls as [Vector3, "R" | "L"][]) {
    expect(Math.sign(at.x)).toBe(hand === "R" ? -1 : 1);
    expect(at.y).toBeGreaterThan(0.8);
  }
  expect(onHit.mock.calls.map((c) => c[2])).toEqual([false, false, false, true]);
  for (const [at] of onHit.mock.calls as [Vector3][]) expect(at.distanceTo(target)).toBeLessThan(0.3);
  expect(report).toHaveBeenCalledTimes(1);
  expect(report.mock.calls[0][0]).toEqual(onHit.mock.calls[3][0]);
  expect(scene.children).toHaveLength(0);
  const cancelled = throws();
  clock.update(0.5);
  clock.cancelAll();
  expect(await cancelled).toBe(false);
  expect(report).toHaveBeenCalledTimes(1);
  expect(scene.children).toHaveLength(0);
});

it("whips each throwing fist forward through its release", () => {
  const { scene, clips } = figure("robots", "b", "n");
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(clips.attack).play();
  const fist = (hand: "R" | "L", t: number) => {
    mixer.setTime(t);
    scene.updateMatrixWorld(true);
    return scene.getObjectByName("Elbow" + hand)!.localToWorld(new Vector3(0, -0.36, 0.17));
  };
  const rest = { R: fist("R", 0), L: fist("L", 0) };
  KNIFE_THROW.releases.forEach((release, i) => {
    const hand = KNIFE_THROW.hands[i];
    const at = fist(hand, release);
    // Thrown from high, with the fist travelling at the target (+Z).
    expect(at.y).toBeGreaterThan(rest[hand].y + 0.25);
    expect(fist(hand, release + 0.02).z).toBeGreaterThan(fist(hand, release - 0.02).z);
  });
  expect(fist("R", 0.999).distanceTo(rest.R)).toBeLessThan(0.02);
  expect(fist("L", 0.999).distanceTo(rest.L)).toBeLessThan(0.02);
});
