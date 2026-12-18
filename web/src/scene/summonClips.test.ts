import { expect, it } from "vitest";
import { AnimationMixer, Vector3 } from "three";
import { figure } from "./armyFigures";
import { SPIKE_CALL, VINE_CALL, WALL_CALL } from "./summonClips";

/** The claws and the head at a moment of the attack clip, and at rest in the idle. */
function sampler(rank: "n" | "b" | "k") {
  const { scene, clips } = figure("monsters", "w", rank);
  const wristL = scene.getObjectByName("WristL")!, wristR = scene.getObjectByName("WristR")!, head = scene.getObjectByName("Head")!;
  const read = () => ({
    l: wristL.getWorldPosition(new Vector3()), r: wristR.getWorldPosition(new Vector3()), head: head.getWorldPosition(new Vector3()),
  });
  const idle = new AnimationMixer(scene);
  idle.clipAction(clips.idle).play();
  idle.setTime(0);
  const rest = read();
  idle.stopAllAction();
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(clips.attack).play();
  const at = (t: number) => {
    mixer.setTime(t);
    return read();
  };
  return { clip: clips.attack, rest, at };
}

it("the knight rears with its claws to the sky and hauls them down at the call", () => {
  const { clip, rest, at } = sampler("n");
  expect(clip.userData).toMatchObject({ impact: SPIKE_CALL.impact, seconds: SPIKE_CALL.seconds });
  const reared = at(0.34), haul = at(SPIKE_CALL.impact + 0.04);
  expect(reared.l.y).toBeGreaterThan(reared.head.y + 0.1);
  expect(reared.r.y).toBeGreaterThan(reared.head.y + 0.1);
  expect(haul.l.y).toBeLessThan(reared.l.y - 0.4);
  // Starts and ends on the guard, so nothing snaps.
  expect(at(0).l.distanceTo(rest.l)).toBeLessThan(0.04);
  expect(at(0.999).r.distanceTo(rest.r)).toBeLessThan(0.04);
}, 60000);

it("the shaman spreads his claws low, rakes them up on the burst and yanks them down", () => {
  const { clip, rest, at } = sampler("b");
  expect(clip.userData).toMatchObject({ impact: VINE_CALL.yank, burst: VINE_CALL.burst, seconds: VINE_CALL.seconds });
  const low = at(0.26), raised = at(0.48), yank = at(VINE_CALL.yank + 0.02);
  expect(raised.l.y).toBeGreaterThan(raised.head.y);
  expect(low.l.y).toBeLessThan(raised.l.y - 0.4);
  expect(yank.l.y).toBeLessThan(raised.l.y - 0.3);
  expect(at(0).l.distanceTo(rest.l)).toBeLessThan(0.04);
}, 60000);

it("the king spreads his arms wide and claps them shut on the slam", () => {
  const { clip, rest, at } = sampler("k");
  expect(clip.userData).toMatchObject({ impact: WALL_CALL.impact, seconds: WALL_CALL.seconds });
  const wide = at(0.3), clap = at(WALL_CALL.impact);
  expect(wide.l.distanceTo(wide.r)).toBeGreaterThan(0.75);
  expect(clap.l.distanceTo(clap.r)).toBeLessThan(0.32);
  // In front of him when they meet.
  expect(clap.l.z).toBeGreaterThan(clap.head.z + 0.15);
  expect(at(0.999).l.distanceTo(rest.l)).toBeLessThan(0.04);
}, 60000);
