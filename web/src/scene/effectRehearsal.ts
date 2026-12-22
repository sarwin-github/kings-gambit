import * as T from "three";
import { rng } from "../core/rng";
import { TweenManager } from "./tween";
import { EffectsSystem } from "./effects";
import { SpellSparks, windUpBlast, bladeTrail } from "./combatEffects";
import { SPELL_LOOK, SpellOrb } from "./spells";
import { spawnSlash, spawnGroundWave, spawnPillar } from "./strikes";
import {
  meteorShower, poisonCut, fallingSword, holyLight,
  venomDrip, venomThroes, toxicPool, flippedSlab, rockfall,
} from "./royalSpells";
import { lightningStrike } from "./wizardLightning";
import { wizardBloom } from "./wizardBloom";
import { arrowVolley } from "./arrowVolley";
import { spearImpale } from "./spearImpale";
import { boulderThrow } from "./boulderThrow";
import { floorSpikes } from "./floorSpikes";
import { fallingSpikes } from "./fallingSpikes";
import { rootVines } from "./rootVines";
import { spikeWalls } from "./spikeWalls";
import { handSpears, type PoseHook } from "./handSpears";
import { deathDetails, clearDeath } from "./armyDeath";
import { ImpactKit } from "./impactFx";
import { hurlFireball } from "./fireballFx";
import { rehearseSteed } from "./templarSteed";
import { robotVolley } from "./robotVolley";

/**
 * Plays every battle effect once, off screen, so its shader programs can be
 * compiled before the first capture needs them.
 *
 * The effects build their materials when they fire, and the program a
 * material needs depends on exactly how it was built (maps, vertex colours,
 * instancing, blending, double-sidedness...). Rather than keep a second,
 * drifting copy of every recipe, this runs the effects themselves into a
 * sandbox - its own scene, tweens and particle system, stepped on simulated
 * time - and hands each object to `compile` as it appears. Nothing is added
 * to the real scene and nothing is drawn; the seeded random streams are put
 * back afterwards so a review capture still reproduces frame for frame.
 *
 * Compiled the first time they were drawn, these programs stalled the game
 * for 0.3-1.9 s each on Direct3D, in the middle of a strike.
 */
export async function rehearseEffects(options: {
  /** Compiles one object's materials against the real scene's lights. */
  compile: (object: T.Object3D) => void;
  /** Camera position, for effects that face the eye. */
  eye: T.Vector3;
  /** Board surface height. */
  floor: number;
  /** Capture particle budget of the current preset. */
  particles: number;
}): Promise<void> {
  const { compile, floor } = options;
  const restoreRandom = rng.snapshot();
  const scene = new T.Scene();
  const tweens = new TweenManager();
  const fx = new EffectsSystem();
  const hooks = new Set<PoseHook>();
  scene.add(fx.group);
  // The kill's weight (impactFx): its sparks, chips, decals and sprites.
  const impact = new ImpactKit({ tile: 1.02, particles: options.particles, bloom: false });
  scene.add(impact.group);

  const at = new T.Vector3(0, floor, 0);
  const body = at.clone().setY(floor + 0.55);
  const from = new T.Vector3(-2.4, floor, 2.4);
  const blow = body.clone().sub(from).setY(0).normalize();
  // Stand-ins for the figures effects attach to or read from: no bones, so the
  // rig-driven effects take their unrigged path, which builds the same parts.
  const figure = new T.Group();
  figure.position.copy(from);
  scene.add(figure);
  const tip = new T.Object3D();
  tip.position.set(0, 1, 0);
  figure.add(tip);
  const victim = new T.Group();
  victim.position.copy(at);
  scene.add(victim);
  const held = new T.Mesh(new T.CylinderGeometry(0.02, 0.02, 1.4, 6), new T.MeshStandardMaterial());
  figure.add(held);
  scene.updateMatrixWorld(true);

  const plays: Array<() => unknown> = [
    ...(["robots", "monsters", "wizards", "templars", "dinosaurs"] as const).map(army => async () => {
      const root = new T.Group();
      scene.add(root);
      const textures = deathDetails(root, army, []);
      await tweens.to({duration:.1, onUpdate:()=>{}});
      clearDeath(root, textures);
    }),
    () => meteorShower(scene, tweens, fx, body.clone(), blow.clone()),
    () => wizardBloom(scene, tweens, fx, body.clone(), true),
    () => poisonCut(scene, tweens, fx, body.clone()),
    () => arrowVolley({ scene, tweens, fx, source: from.clone().setY(floor + 1), target: body.clone(), floor, body: victim }),
    // Through a stand-in body (no bones: pinned to the group); blood, drips and splashes.
    () => spearImpale({ scene, tweens, fx, held, victim: { container: victim, visual: victim }, floor,
      particles: options.particles }),
    () => fallingSword(scene, tweens, fx, at.clone(), true, 0.45),
    () => holyLight(scene, tweens, fx, at.clone()),
    () => venomDrip(scene, tweens, fx, tip, 0.4),
    () => venomThroes(tweens, fx, victim, at.clone(), null),
    () => toxicPool(scene, tweens, fx, at.clone()),
    () => flippedSlab(scene, tweens, fx, at.clone(), blow.clone()),
    () => rockfall(scene, tweens, fx, at.clone().setY(floor + 0.45), blow.clone()),
    () => lightningStrike({ scene, tweens, fx, light: null, eye: options.eye.clone(),
      tome: () => from.clone().setY(floor + 1.1), ground: at.clone(), body: body.clone(), white: true }),
    () => boulderThrow({ scene, tweens, fx, hooks, figure, root: from.clone(), target: body.clone(),
      floor, clip: 0, particles: options.particles }),
    () => windUpBlast(scene, tweens, body.clone(), SPELL_LOOK.w, 1),
    () => hurlFireball({ scene, tweens, look: SPELL_LOOK.b, size: 0.5, source: () => from.clone().setY(floor + 1.2),
      aim: body.clone(), floor, light: null, particles: options.particles, leader: false }),
    () => bladeTrail(scene, tweens, tip, 0.3, false),
    () => spawnSlash(scene, tweens, body.clone(), { color: 0xffffff, size: 0.8, tilt: 0.7 }),
    () => spawnGroundWave(scene, tweens, at.clone(), { color: 0xffffff, radius: 1.3, height: floor + 0.03, echo: true }),
    () => spawnPillar(scene, tweens, at.clone(), { color: 0xffffff, radius: 0.5, height: 5.6, floor, hold: 0.46, light: null }),
    () => floorSpikes(scene, tweens, fx, at.clone(), { pierceAt: 0.4 }),
    () => fallingSpikes({ scene, tweens, fx, ground: at.clone(), impactAt: 0.5, particles: options.particles }),
    () => rootVines({ scene, tweens, fx, ground: at.clone(), burstAt: 0.3, particles: options.particles }),
    () => spikeWalls({ scene, tweens, fx, ground: at.clone(), across: blow.clone(), slamAt: 0.7, gore: 0x5f7d1c,
      particles: options.particles }),
    () => handSpears(scene, tweens, fx, { figure, target: () => body.clone(), impact: 0.4, hooks }),
    // A robot victim's tracer burst when it fights back against a dinosaur (dinoKills.ts).
    () => robotVolley(scene, tweens, fx, "p", figure, from.clone().setY(floor + 1), body.clone(), () => undefined),
    // The Templar knight's war-horse: coat, hair, cloth, leather and iron through its reveal rim.
    () => rehearseSteed(scene, tweens),
    () => {
      const orb = new SpellOrb(SPELL_LOOK.w, 0.5, null);
      orb.group.position.copy(body);
      scene.add(orb.group);
      orb.setIntensity(1);
      const sparks = new SpellSparks(scene, SPELL_LOOK.w);
      sparks.update(body, 0.5, true);
    },
    () => {
      impact.telegraph({ runtime: victim, setAlarm: () => undefined }, at.clone());
      impact.detonate({ at: body.clone(), floor, dir: blow.clone(), style: "steel", power: 1.5, scorch: true });
    },
    () => {
      fx.spawnBurst(body.clone(), 0xffffff, 8, { speed: 1.7, life: 0.5 });
      fx.spawnFlash(body.clone(), 1.4, 0.17);
      fx.spawnSmoke(body.clone(), { count: 2, scale: 0.3 });
    },
  ];

  const seen = new Map<T.Object3D, string>();
  const compileNew = (): void => {
    scene.traverse((node) => {
      const drawn = node as T.Mesh;
      if (!(drawn.isMesh || (node as T.Points).isPoints || (node as T.Sprite).isSprite || (node as T.Line).isLine)) return;
      const materials = Array.isArray(drawn.material) ? drawn.material : [drawn.material];
      const stamp = materials.map((material) => `${material.uuid}:${material.version}`).join();
      if (seen.get(node) === stamp) return;
      seen.set(node, stamp);
      compile(node);
    });
  };

  try {
    for (const play of plays) {
      try {
        const run = play();
        if (run instanceof Promise) run.catch(() => undefined);
      } catch {
        // An effect that cannot run off the board is simply left to compile late.
      }
    }
    // Five seconds of simulated time outlasts the longest effect.
    const step = 1 / 30;
    for (let frame = 0; frame < 150; frame++) {
      compileNew();
      tweens.update(step);
      fx.update(step);
      impact.update(step, step);
      for (const hook of hooks) hook(step);
      // Let every effect's awaited tween continue before the next step.
      for (let tick = 0; tick < 6; tick++) await Promise.resolve();
    }
    compileNew();
  } finally {
    // Release anything still in flight (pooled rigs go back to their pools),
    // and let it unwind before the random streams are put back.
    for (let round = 0; round < 4; round++) {
      tweens.cancelAll();
      for (let tick = 0; tick < 6; tick++) await Promise.resolve();
    }
    hooks.clear();
    impact.dispose();
    restoreRandom();
  }
}
