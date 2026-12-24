import * as T from "three";
import { audio } from "../audio/audioManager";
import type { PieceKind } from "../core/types";
import type { EffectsSystem } from "./effects";
import { spawnGroundWave } from "./strikes";
import type { TweenManager } from "./tween";

/**
 * The robots' killing blow lands hard: a white-hot flash, hot shrapnel and
 * sparks thrown off the body, a punch of force rolling across the floor,
 * dark smoke and a chain of secondary pops as the target's insides go up.
 * Each rank's weapon hits in its own way: the carbine's last round rips
 * through, the rail slug punches out the back, the rockets go up in a
 * fireball, the payload and the orbital lance shake the whole board, and
 * the knight's last knife bursts on the body.
 *
 * Fire-and-forget: nothing here is awaited, so the beat's timing is unchanged.
 */
export function robotImpact(o: {
  scene: T.Object3D;
  tweens: TweenManager;
  fx: EffectsSystem;
  rank: PieceKind;
  /** Where the blow lands on the body. */
  at: T.Vector3;
  /** The victim's square, at floor height. */
  ground: T.Vector3;
  /** Flat direction of the blow, from attacker to victim. */
  blow: T.Vector3;
  /** The quality preset's capture particle budget. */
  particles: number;
  shake: (strength: number) => void;
  pan: number;
}) {
  const { fx, rank, at, ground, blow, particles: n } = o;
  const recipe = {
    p: { force: 1, color: 0xffb35a, wave: 0xff9c4a, reach: 1.05, pops: 2, smoke: 0.8 },
    b: { force: 1.15, color: 0x8adcff, wave: 0x6fd2ff, reach: 1.25, pops: 1, smoke: 0.7 },
    r: { force: 1.5, color: 0xff7a24, wave: 0xff8a3a, reach: 1.7, pops: 3, smoke: 1.4 },
    q: { force: 1.6, color: 0xffa040, wave: 0xffb05a, reach: 0, pops: 3, smoke: 1.2 },
    k: { force: 1.6, color: 0x9fe6ff, wave: 0x6fb8ff, reach: 2, pops: 2, smoke: 1 },
    n: { force: 1, color: 0x9fe6ff, wave: 0x8adcff, reach: 0.95, pops: 1, smoke: 0.6 },
  }[rank];
  const { force } = recipe;
  const count = (k: number) => Math.max(3, Math.round(n * k * force));

  // The hit itself: sound, flash, shake.
  audio.play("capture", Math.min(1, 0.7 + 0.2 * force));
  audio.impactBoom({ pan: o.pan, timbre: "machine", volume: 0.26 + 0.13 * force });
  // The weapon's own voice (audio/sfx/robots) over the boom, which leaves it room.
  audio.cue(`robots/${rank}-kill`, { pan: o.pan });
  if (force > 1.2) audio.groundSlam({ pan: o.pan, volume: 0.24 + 0.2 * (force - 1.2) });
  fx.spawnFlash(at, 1.8 + 1.1 * force, 0.22);
  o.shake(0.16 + 0.28 * force);

  // Hot shrapnel arcing out and falling, and a spray of white sparks.
  fx.spawnBurst(at, recipe.color, count(0.55), { speed: 3.2, life: 0.6, radius: 0.07, gravity: 6.5, size: 0.05 });
  fx.spawnBurst(at, 0xfff1d6, count(0.35), { speed: 4.8, life: 0.24, radius: 0.03, gravity: 2, size: 0.03 });
  // The round comes out the far side: a spray thrown on along the blow.
  const exit = at.clone().addScaledVector(blow, 0.16);
  fx.spawnBurst(exit, recipe.color, count(0.3), { speed: 2.4 + force, life: 0.35, radius: 0.04, size: 0.04, gravity: 4 });

  // The blow's force rolling out across the floor.
  if (recipe.reach > 0)
    void spawnGroundWave(o.scene, o.tweens, ground, {
      color: recipe.wave, radius: recipe.reach, height: ground.y + 0.03, echo: force > 1.2,
    });
  // Dust kicked off the square, and the dark smoke of something burning inside.
  fx.spawnSmoke(ground.clone().setY(ground.y + 0.05), {
    count: Math.round(3 + 3 * recipe.smoke), radius: 0.22, scale: 0.26, growth: 2.3, life: 0.8,
    speed: 1.3, rise: 0.15, color: 0x8c8275, opacity: 0.4,
  });
  fx.spawnSmoke(at, {
    count: Math.round(3 + 4 * recipe.smoke), radius: 0.12, scale: 0.28 * recipe.smoke + 0.08, growth: 2.2,
    life: 1.2, rise: 0.75, color: 0x37322e, opacity: 0.6,
  });

  // Secondary pops: the target's power cells cooking off, one after another.
  for (let i = 0; i < recipe.pops; i++) {
    let done = false;
    const delay = 0.12 + i * 0.13;
    const spot = at.clone().add(new T.Vector3(
      Math.sin(i * 2.3 + 0.7) * 0.09, (i % 2 ? 0.06 : -0.04), Math.cos(i * 1.7 + 0.3) * 0.09));
    void o.tweens.to({ duration: delay, onUpdate: (t) => {
      if (t < 1 || done) return;
      done = true;
      fx.spawnFlash(spot, 0.9 + 0.35 * force, 0.16);
      fx.spawnBurst(spot, recipe.color, count(0.22), { speed: 2.6, life: 0.4, radius: 0.04, gravity: 5, size: 0.04 });
      audio.cue("robots/x-pop", { pan: o.pan, volume: 0.65 + 0.2 * force });
      o.shake(0.08 + 0.05 * force);
    } });
  }
}
