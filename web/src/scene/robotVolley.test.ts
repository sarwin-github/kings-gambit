import { expect, it, vi } from "vitest";
import { Scene, Vector3, AnimationMixer } from "three";
import { robotVolley, atomicCloud } from "./robotVolley";
import { TweenManager } from "./tween";
import { figure } from "./armyFigures";
import type { EffectsSystem } from "./effects";

const fx = { spawnFlash: vi.fn(), spawnBurst: vi.fn(), spawnSmoke: vi.fn() } as unknown as EffectsSystem;
const target = new Vector3(1,0.62,3);
const fallback = new Vector3(-1,0.78,0);
it.each(["p","r","b","q","k"] as const)("fires %s from a moving weapon and cleans up even on restart",async rank=>{
  const scene = new Scene(), clock = new TweenManager(), report = vi.fn();
  const body = figure("robots","w",rank);
  const mixer = new AnimationMixer(body.scene);
  mixer.clipAction(body.clips.attack).play();
  mixer.update(0.31);
  const port = body.scene.getObjectByName(rank==="r" ? "Rack1" : "Muzzle")!;
  expect(port.parent?.name).toBe(rank==="r" ? "Torso" : "ElbowR");
  const volley = () => robotVolley(scene,clock,fx,rank,body.scene,fallback,target,report);
  const shot = volley();
  for (let i=0; i<70; i++) {
    mixer.update(1/60);
    clock.update(1/60);
    scene.updateMatrixWorld();
    scene.traverse(node => expect(node.matrixWorld.elements.every(Number.isFinite)).toBe(true));
  }
  expect(await shot).toBe(true);
  expect(report).toHaveBeenCalledTimes(rank==="p"?7:rank==="r"?4:1);
  expect(scene.children).toHaveLength(0);
  const cancelled = volley();
  clock.update(0.17);
  clock.cancelAll();
  expect(await cancelled).toBe(false);
  expect(scene.children).toHaveLength(0);
});
it("tracks the knight's cutting edge and removes a cancelled mushroom cloud",async()=>{
  const {scene:knight} = figure("robots","b","n");
  expect(knight.getObjectByName("BladeTip")?.parent?.name).toBe("ElbowR");
  const scene = new Scene(), clock = new TweenManager();
  const cloud = atomicCloud(scene,clock,target);
  clock.update(0.28);
  expect(scene.children[0].visible).toBe(true);
  clock.cancelAll();
  await cloud;
  expect(scene.children).toHaveLength(0);
});
