import * as T from "three";

import type { Army } from "../core/armies";
import type { PieceKind } from "../core/types";

/**
 * A battle-ready pose for a figure shown on its own (the army picker).
 *
 * The bind pose a freshly built figure stands in is a statue's: arms hanging,
 * weapons down. Instead the figure is held in its fighting guard (the idle
 * clip, which armyRig's stance() authors per army with the feet planted)
 * and, where the attack opens with a real threat, partway into that attack's
 * wind-up: the sword drawn back, the hammer raised, the gun brought up.
 *
 * Summoners don't get the wind-up. Their attacks open with both arms thrown
 * to the sky (the monster court) or a kneel (the wizard king), which reads as
 * surrender, not menace, so they keep the crouched or casting guard alone.
 */

/** Bones that carry the threat, and how much each counts. */
const WEIGHTS: Record<string, number> = {
  ArmL: 1,
  ArmR: 1,
  ElbowL: 0.6,
  ElbowR: 0.6,
  WristL: 0.3,
  WristR: 0.3,
  Torso: 1.2,
  Head: 0.4,
};

/** How much of the attack's wind-up is mixed into the guard, per army. */
const WIND_UP: Record<Army, number> = {
  templars: 0.6,
  robots: 0.45,
  wizards: 0.35,
  monsters: 0,
  dinosaurs: 0,
};

/** Ranks whose wind-up doesn't read as a threat on its own. */
const NO_WIND_UP: Partial<Record<`${Army}:${PieceKind}`, true>> = {
  // Kneels to call down the light.
  "wizards:k": true,
  // Raises the gun straight overhead.
  "robots:k": true,
};

/** How far into the wind-up the attack may be held, as a share of its first hit. */
const LATEST = 0.9;
const SAMPLES = 48;

type Clips = Record<string, T.AnimationClip | undefined>;

/**
 * Hold `model` in its battle-ready pose. Nothing happens if the figure has no
 * idle or attack clip.
 *
 * The mixer is left behind on purpose: stopping its actions would put every
 * bone back to rest, so it is dropped with the model instead.
 */
export function battleStance(model: T.Object3D, clips: Clips, army: Army, rank: PieceKind): void {
  const share = NO_WIND_UP[`${army}:${rank}`] ? 0 : WIND_UP[army];
  const mixer = new T.AnimationMixer(model);
  const guard = clips.idle ? mixer.clipAction(clips.idle) : null;
  const attack = share > 0 && clips.attack ? mixer.clipAction(clips.attack) : null;
  if (!guard && !attack) return;

  const bones: { bone: T.Object3D; rest: T.Quaternion; weight: number }[] = [];
  model.traverse((node) => {
    const weight = WEIGHTS[node.name];
    if (weight && (node as T.Bone).isBone) bones.push({ bone: node, rest: node.quaternion.clone(), weight });
  });
  // How far the upper body is turned from rest: the most coiled moment wins.
  const coil = () => bones.reduce((sum, { bone, rest, weight }) => sum + weight * bone.quaternion.angleTo(rest), 0);
  const strongest = (action: T.AnimationAction, end: number) => {
    action.play();
    let time = 0;
    let best = -1;
    for (let i = 1; i <= SAMPLES; i++) {
      const at = (end * i) / SAMPLES;
      mixer.setTime(at);
      const score = coil();
      if (score > best) {
        best = score;
        time = at;
      }
    }
    action.stop();
    return time;
  };

  // The guard sways a little as it breathes; hold its most set moment.
  const guardAt = guard ? strongest(guard, guard.getClip().duration) : 0;
  let attackAt = 0;
  if (attack) {
    // Clips record their hit as a fraction of their length; a clip with
    // earlier hits (a double strike, thrown knives) is held before the first.
    const clip = attack.getClip();
    const data = (clip.userData ?? {}) as { impact?: number; hits?: number[] };
    const royal = rank === "k" || rank === "q";
    const firstHit = Math.min(data.impact ?? (royal ? 0.56 : 0.42), ...(data.hits ?? []));
    attackAt = strongest(attack, Math.min(Math.max(firstHit, 0.05), 1) * clip.duration * LATEST);
  }

  // The mixer blends by weight: the attack's share of the pose is
  // weight / (guard weight + weight). Bones only the guard drives (the
  // planted legs) keep the guard.
  if (guard) {
    guard.reset().play();
    guard.time = guardAt;
  }
  if (attack) {
    attack.reset().play();
    attack.time = attackAt;
    attack.setEffectiveWeight(guard ? share / (1 - share) : 1);
  }
  mixer.update(0);
  model.updateMatrixWorld(true);
}
