import * as T from "three";
import type { PieceKind } from "../core/types";
import type { Army } from "../core/armies";
import { heaveClip } from "./boulderThrow";
import { spikeCallClip, vineCallClip, wallCallClip } from "./summonClips";
import { CANDLE_CARRY } from "./anatomy/candle";
import { KNIFE_THROW } from "./robotKnives";

// Match the launch frame to the weapon effect. The legs hold the planted
// guard while the upper body tracks, fires, and recovers.
function robotAttack(rank: PieceKind) {
  if (rank === "n") return knifeThrow();
  const rack = rank === "r", royal = rank === "q" || rank === "k";
  const t = [0,0.18,0.31,0.43,0.55,0.66,0.81,1];
  const tracks: T.KeyframeTrack[] = [];
  const pose = (path:string, values:number[]) =>
    tracks.push(new T.NumberKeyframeTrack(path,t,values,T.InterpolateSmooth));
  pose("Torso.rotation[x]", rack ? [0.42,0.55,0.62,0.54,0.6,0.55,0.52,0.42] : [0.32,0.23,0.3,0.29,0.28,0.28,0.3,0.32]);
  pose("Torso.rotation[y]", [0.3,0.11,0.04,0.04,0.04,0.04,0.11,0.3]);
  pose("Head.rotation[y]",[ -0.3,-0.08,0,0,0,0,-0.12,-0.3 ]);
  pose("Head.rotation[x]",royal ? [-0.19,-0.66,-0.74,-0.46,-0.23,-0.19,-0.19,-0.19] : [-0.19,-0.25,-0.24,-0.24,-0.2,-0.2,-0.19,-0.19]);
  pose("ArmL.rotation[x]", rack ? [0.22,0.4,0.5,0.48,0.3,0.36,0.34,0.22]
    : royal ? [0.05,-0.52,-1.36,-1.6,-1.42,-0.9,-0.4,0.05] : [0.05,-0.22,-0.35,-0.33,-0.34,-0.32,-0.2,0.05]);
  pose("ArmR.rotation[x]", rack ? [0.04,0.35,0.48,0.44,0.39,0.37,0.18,0.04]
    : royal ? [-0.28,-0.82,-1.55,-1.69,-1.46,-0.96,-0.45,-0.28]
    : [-0.28,-0.56,-0.65,-0.68,-0.65,-0.68,-0.65,-0.28]);
  pose("ArmR.rotation[z]",[-0.16,-0.12,-0.07,-0.07,-0.07,-0.07,-0.11,-0.16]);
  pose("ElbowR.rotation[x]",rack ? [-0.82,-0.91,-0.9,-0.9,-0.9,-0.9,-0.88,-0.82] : [-1.24,-1,-0.81,-0.81,-0.81,-0.81,-0.9,-1.24]);
  pose("ElbowR.rotation[y]",[0.18,0.26,0.31,0.31,0.31,0.31,0.23,0.18]);
  pose("ElbowL.rotation[x]",rack ? [-0.56,-0.67,-0.78,-0.74,-0.6,-0.62,-0.57,-0.56]
    : [-1.81,-1.52,-1.08,-1.05,-1.11,-1.19,-1.56,-1.81]);
  const clip = new T.AnimationClip("attack",1,tracks);
  clip.userData = { seconds: royal ? 1.68 : 1.36, impact: 0.31 };
  return clip;
}

/**
 * The robot knight's knife salvo (robotKnives): four throwing knives flung
 * hand over hand from the fencing stance. The right arm throws overhand, the
 * left three-quarter side-arm; one arm cocks behind the head while the other
 * whips through, and the torso coils and uncoils between them so each throw
 * is driven by the hips and shoulders, not the arm alone. Every release lands
 * on a key of KNIFE_THROW.releases, and the clip's impact is the last knife
 * striking home. Starts and ends on the idle guard (armyRig).
 */
function knifeThrow() {
  const [r1, l1, r2, l2] = KNIFE_THROW.releases;
  // rest | R cock | R1 | L cock | L1 | R cock | R2 | L cock | L2 | follow | settle | rest
  const t = [0, 0.12, r1, 0.28, l1, 0.4, r2, 0.52, l2, 0.68, 0.84, 1];
  const tracks: T.KeyframeTrack[] = [];
  const pose = (path: string, values: number[]) =>
    tracks.push(new T.NumberKeyframeTrack(path, t, values, T.InterpolateSmooth));
  // Coil away from each throwing arm, uncoil hard through each release.
  const torso = [0.3, -0.15, 0.42, 0.72, 0.12, -0.15, 0.42, 0.72, 0.12, -0.02, 0.16, 0.3];
  pose("Torso.rotation[y]", torso);
  pose("Torso.rotation[x]", [0.4, 0.28, 0.52, 0.45, 0.52, 0.3, 0.52, 0.45, 0.58, 0.55, 0.47, 0.4]);
  pose("Torso.rotation[z]", [0, 0.07, -0.06, -0.08, 0.06, 0.07, -0.06, -0.08, 0.06, 0.03, 0.01, 0]);
  // The eyes stay on the target while the shoulders turn under them.
  pose("Head.rotation[y]", torso.map((y) => -0.3 - 0.75 * (y - 0.3)));
  pose("Head.rotation[x]", [-0.19, -0.25, -0.13, -0.25, -0.13, -0.25, -0.13, -0.25, -0.12, -0.15, -0.18, -0.19]);
  // Right: overhand. Upper arm high and back, forearm folded behind the
  // head; the elbow leads, then the forearm whips straight at the release.
  pose("ArmR.rotation[x]", [0.04, -2.75, -2.15, -1.1, -0.7, -2.75, -2.15, -1.1, -0.6, -0.3, -0.05, 0.04]);
  pose("ArmR.rotation[z]", [-0.37, -0.55, -0.3, -0.25, -0.42, -0.55, -0.3, -0.25, -0.4, -0.4, -0.38, -0.37]);
  pose("ElbowR.rotation[x]", [-0.82, -1.72, -0.45, -0.35, -0.9, -1.72, -0.45, -0.35, -0.75, -0.82, -0.82, -0.82]);
  pose("ElbowR.rotation[y]", [0.18, 0.26, 0.31, 0.26, 0.22, 0.26, 0.31, 0.26, 0.22, 0.2, 0.18, 0.18]);
  // Left: three-quarter side-arm, the arm swung out wide on the cock and
  // brought across and down through the release.
  pose("ArmL.rotation[x]", [0.22, -0.3, -1.2, -2.5, -1.85, -0.95, -1.3, -2.5, -1.85, -0.9, 0, 0.22]);
  pose("ArmL.rotation[z]", [0.37, 0.45, 0.7, 0.88, 0.45, 0.3, 0.7, 0.88, 0.45, 0.3, 0.35, 0.37]);
  pose("ElbowL.rotation[x]", [-0.56, -0.8, -1.3, -1.75, -0.45, -0.4, -1.3, -1.75, -0.45, -0.45, -0.55, -0.56]);
  pose("ElbowL.rotation[y]", [0.08, 0.08, 0.14, 0.2, -0.05, 0.02, 0.14, 0.2, -0.05, 0.02, 0.08, 0.08]);
  const clip = new T.AnimationClip("attack", 1, tracks);
  // The first three knives land as hits before the killing one.
  const lands = KNIFE_THROW.releases.map((r) => r + KNIFE_THROW.flight);
  clip.userData = { seconds: KNIFE_THROW.seconds, impact: KNIFE_THROW.impact, hits: lands.slice(0, -1) };
  return clip;
}

export function combatClip(army: Army, rank: PieceKind, impact: number) {
  if (army === "robots") return robotAttack(rank);
  // The monster rook heaves a boulder overhead and hurls it (boulderThrow).
  if (army === "monsters" && rank === "r") return heaveClip();
  // The rest of the monster court summons from its own square (summonClips):
  // the knight calls spikes down from the sky, the bishop vines up from the
  // earth, and the king claps two spiked walls shut on the condemned.
  if (army === "monsters" && rank === "n") return spikeCallClip();
  if (army === "monsters" && rank === "b") return vineCallClip();
  if (army === "monsters" && rank === "k") return wallCallClip();
  const mage = army === "wizards";
  const sword =
    army === "templars" && (rank === "p" || rank === "q" || rank === "k");
  const hook = army === "templars" && rank === "r";
  const kneel = mage && rank === "k";
  const stomp = mage && rank === "p";
  const tome = mage && rank === "n";
  const flip = army === "monsters" && rank === "p";
  if (!mage && !sword && !hook && !flip) return null;
  // The Templar pawn cuts twice and the queen stabs twice: own clips and timing.
  if (army === "templars" && rank === "p") return pawnCuts();
  if (army === "templars" && rank === "q") return doubleStrike();
  // Wind up, settle, accelerate into contact, carry through and return to guard.
  const t = [
    0,
    impact * 0.37,
    impact * 0.68,
    impact * 0.83,
    impact,
    impact + 0.06,
    impact + 0.15,
    0.87,
    1,
  ];
  const tracks: T.KeyframeTrack[] = [];
  const pose = (path: string, values: number[]) =>
    tracks.push(
      new T.NumberKeyframeTrack(path, t, values, T.InterpolateSmooth),
    );
  if (flip) {
    // Both claws hooked under the edge, then heaved up and over: a table
    // flipped from underneath. Sink with the claws low under the edge, then
    // explode upward.
    pose("Hips.position[y]", [0, -0.03, -0.065, -0.07, 0.035, 0.045, 0.03, 0.005, 0]);
    pose("Torso.rotation[x]", [0, 0.2, 0.46, 0.5, -0.24, -0.3, -0.22, -0.04, 0]);
    pose("Head.rotation[x]", [0, 0.06, 0.12, 0.1, -0.3, -0.34, -0.24, -0.05, 0]);
    for (const s of ["L", "R"]) {
      pose(`Arm${s}.rotation[x]`, [0, -0.12, -0.25, -0.28, -2.3, -2.6, -2.45, -0.7, 0]);
      pose(`Elbow${s}.rotation[x]`, [0, 0.15, 0.3, 0.32, 0.2, 0.15, 0.25, 0.1, 0]);
      pose(`Arm${s}.rotation[z]`, [0, 0, 0, 0, 0, 0, 0, 0, 0].map((_, i) => (s === "L" ? 1 : -1) * [0, 0.08, 0.16, 0.18, 0.28, 0.3, 0.24, 0.06, 0][i]));
      pose(`Knee${s}.rotation[x]`, [0, 0.35, 0.75, 0.8, 0.05, 0.02, 0.1, 0.1, 0]);
      pose(`Boot${s}.rotation[x]`, [0, -0.25, -0.5, -0.52, 0.02, 0.04, -0.02, -0.06, 0]);
    }
  } else if (stomp) {
    // Staff hand (negative X): the upper arm swings forward while the elbow
    // folds by the same amount, so the staff stays upright and simply rises,
    // then is driven straight down onto the stone at impact.
    pose("ArmR.rotation[x]", [0, -0.6, -1.15, -1.2, -0.32, -0.3, -0.34, -0.12, 0]);
    pose("ElbowR.rotation[x]", [0, 0.6, 1.15, 1.2, 0.32, 0.3, 0.34, 0.12, 0]);
    pose("Torso.rotation[x]", [0, -0.06, -0.12, -0.12, 0.12, 0.14, 0.1, 0.03, 0]);
    pose("Hips.position[y]", [0, 0.01, 0.02, 0.02, -0.035, -0.04, -0.025, -0.005, 0]);
    pose("KneeL.rotation[x]", [0, 0.05, 0.08, 0.08, 0.3, 0.32, 0.22, 0.05, 0]);
    pose("KneeR.rotation[x]", [0, 0.05, 0.08, 0.08, 0.3, 0.32, 0.22, 0.05, 0]);
    pose("BootL.rotation[x]", [0, -0.03, -0.05, -0.05, -0.16, -0.17, -0.12, -0.03, 0]);
    pose("BootR.rotation[x]", [0, -0.03, -0.05, -0.05, -0.16, -0.17, -0.12, -0.03, 0]);
    pose("Head.rotation[x]", [0, -0.05, -0.1, -0.1, 0.06, 0.04, 0.02, 0, 0]);
    // The free hand flings the fireball off the staff as it lands.
    pose("ArmL.rotation[x]", [0, -0.2, -0.45, -0.55, -1.35, -1.4, -1.2, -0.35, 0]);
    pose("ElbowL.rotation[x]", [0, 0.5, 0.95, 1.0, 0.15, 0.1, 0.2, 0.15, 0]);
    pose("ArmL.rotation[z]", [0, 0.05, 0.1, 0.12, -0.1, -0.12, -0.08, -0.02, 0]);
  } else if (kneel) {
    // The king goes down on one knee to pray; the light answers at impact.
    pose("Hips.position[y]", [0, -0.06, -0.165, -0.185, -0.185, -0.185, -0.18, -0.06, 0]);
    pose("BootL.rotation[x]", [0, -0.5, -1.12, -1.2, -1.2, -1.2, -1.14, -0.4, 0]);
    pose("KneeL.rotation[x]", [0, 0.6, 1.32, 1.45, 1.45, 1.45, 1.4, 0.5, 0]);
    pose("FootL.rotation[x]", [0, -0.08, -0.15, -0.22, -0.22, -0.22, -0.2, -0.08, 0]);
    pose("BootR.rotation[x]", [0, 0.12, 0.26, 0.3, 0.3, 0.3, 0.28, 0.1, 0]);
    pose("KneeR.rotation[x]", [0, 0.7, 1.55, 1.7, 1.7, 1.7, 1.62, 0.55, 0]);
    pose("FootR.rotation[x]", [0, -0.4, -0.85, -0.95, -0.95, -0.95, -0.9, -0.3, 0]);
    pose("Torso.rotation[x]", [0, 0.1, 0.22, 0.26, 0.16, 0.14, 0.18, 0.05, 0]);
    pose("Head.rotation[x]", [0, 0.12, 0.28, 0.32, -0.18, -0.22, -0.1, 0.02, 0]);
    // Staff planted before him in the negative-X hand; the free hand on the heart.
    pose("ArmR.rotation[x]", [0, -0.3, -0.62, -0.7, -0.78, -0.78, -0.7, -0.22, 0]);
    pose("ElbowR.rotation[x]", [0, 0.22, 0.42, 0.45, 0.4, 0.4, 0.42, 0.14, 0]);
    pose("ArmL.rotation[x]", [0, -0.3, -0.62, -0.68, -0.68, -0.68, -0.64, -0.2, 0]);
    pose("ElbowL.rotation[x]", [0, 0.6, 1.3, 1.45, 1.45, 1.45, 1.4, 0.45, 0]);
    pose("ArmL.rotation[z]", [0, -0.1, -0.22, -0.26, -0.26, -0.26, -0.24, -0.08, 0]);
  } else if (hook) {
    // A left hook with the war hammer: coil away, then whip the head round
    // flat across the body and carry it through.
    pose("Torso.rotation[y]", [0, 0.36, 0.7, 0.74, -0.5, -0.74, -0.66, -0.16, 0]);
    pose("Torso.rotation[x]", [0, -0.05, -0.12, -0.1, 0.16, 0.22, 0.13, 0.03, 0]);
    pose("Torso.rotation[z]", [0, 0.06, 0.13, 0.11, -0.12, -0.15, -0.08, -0.02, 0]);
    pose("Head.rotation[y]", [0, -0.2, -0.4, -0.38, 0.3, 0.42, 0.33, 0.08, 0]);
    // Upper arm held out level, elbow near square: the torso does the swinging.
    pose("ArmL.rotation[z]", [0, 0.62, 1.2, 1.26, 1.06, 0.92, 0.82, 0.25, 0]);
    pose("ArmL.rotation[x]", [0, -0.18, -0.34, -0.4, -0.86, -1.0, -0.98, -0.3, 0]);
    pose("ElbowL.rotation[x]", [0, 0.6, 1.18, 1.24, 1.05, 0.98, 0.96, 0.32, 0]);
    pose("ArmR.rotation[x]", [0, -0.2, -0.35, -0.3, 0.2, 0.28, 0.2, 0.05, 0]);
    pose("ArmR.rotation[z]", [0, -0.1, -0.18, -0.2, -0.3, -0.26, -0.18, -0.05, 0]);
  } else if (tome) {
    // The knight calls the lightning (wizardLightning): he bows over the open
    // tome, then lifts it high toward the victim on the upturned palm and
    // raises the staff to the sky as the bolt falls. Starts and ends on his
    // stance (armyRig), so the book never snaps off the palm.
    const from = (rest: number, keys: number[]) => keys.map((v) => rest + v);
    // The tome arm, as a blend from the stance to the raised pose: a little
    // drawn in for the wind-up, held high through the strike, then lowered.
    const lift = [0, -0.08, -0.12, 0.45, 1, 1.03, 0.96, 0.25, 0];
    const raise = (path: string, rest: number, high: number) => pose(path, lift.map((f) => rest + f * (high - rest)));
    raise("ArmL.rotation[x]", 0.232, -0.9);
    raise("ArmL.rotation[y]", -0.411, -0.75);
    raise("ArmL.rotation[z]", 0.033, 0.2);
    raise("ElbowL.rotation[x]", -0.217, 0.8);
    raise("ElbowL.rotation[y]", -0.381, 0);
    raise("ElbowL.rotation[z]", -0.936, -1.5);
    pose("Torso.rotation[x]", from(0.09, [0, 0.06, 0.1, 0.06, -0.1, -0.12, -0.1, -0.03, 0]));
    pose("Torso.rotation[y]", from(0.12, [0, -0.04, -0.08, -0.08, -0.16, -0.17, -0.14, -0.04, 0]));
    // Head bowed to the page, then thrown up to watch the sky answer.
    pose("Head.rotation[x]", from(-0.08, [0, 0.12, 0.22, 0.14, -0.14, -0.16, -0.12, -0.03, 0]));
    pose("Head.rotation[y]", from(-0.1, [0, 0, 0, 0.04, 0.12, 0.13, 0.1, 0.03, 0]));
    // The staff rises upright (shoulder forward, elbow folding by as much).
    pose("ArmR.rotation[x]", from(0.24, [0, -0.15, -0.35, -0.6, -1.05, -1.1, -1, -0.28, 0]));
    pose("ElbowR.rotation[x]", from(-0.04, [0, 0.12, 0.3, 0.5, 0.9, 0.95, 0.86, 0.24, 0]));
    pose("ArmR.rotation[z]", from(-0.05, [0, 0, 0, 0, 0, 0, 0, 0, 0]));
  } else if (mage) {
    // The staff is carried by the negative-X arm. The free palm leads the release.
    pose(
      "Torso.rotation[x]",
      [0, -0.065, -0.13, -0.09, 0.105, 0.14, 0.08, 0.021, 0],
    );
    pose(
      "Torso.rotation[y]",
      [0, -0.12, -0.23, -0.18, 0.16, 0.22, 0.16, 0.048, 0],
    );
    pose(
      "Head.rotation[y]",
      [0, 0.08, 0.17, 0.12, -0.1, -0.15, -0.11, -0.03, 0],
    );
    pose(
      "ArmR.rotation[x]",
      [0, -0.26, -0.48, -0.5, -0.22, -0.17, -0.18, -0.04, 0],
    );
    pose("ElbowR.rotation[x]", [0, 0.14, 0.22, 0.28, 0.52, 0.5, 0.35, 0.08, 0]);
    pose(
      "ArmL.rotation[x]",
      [0, -0.19, -0.54, -0.51, 0.26, 0.32, 0.16, 0.05, 0],
    );
    pose(
      "ArmL.rotation[y]",
      [0, -0.19, -0.4, -0.42, -0.88, -0.92, -0.7, -0.24, 0],
    );
    pose(
      "ElbowL.rotation[z]",
      [0, 0.26, 0.53, 0.42, -0.18, -0.21, -0.12, -0.03, 0],
    );
  } else {
    const high = rank === "k",
      stab = rank === "q";
    pose(
      "Torso.rotation[y]",
      [0, 0.19, 0.38, 0.23, high ? -0.32 : -0.36, -0.56, -0.48, -0.11, 0],
    );
    pose(
      "Head.rotation[y]",
      [0, -0.15, -0.27, -0.18, 0.33, 0.4, 0.32, 0.08, 0],
    );
    pose("Torso.rotation[x]", [
      0,
      -0.045,
      -0.11,
      -0.06,
      stab ? 0.24 : 0.16,
      0.2,
      0.13,
      0.03,
      0,
    ]);
    pose("Torso.rotation[z]", [0, -0.04, -0.09, -0.05, 0.08, 0.1, 0.04, 0, 0]);
    pose(
      "ArmL.rotation[x]",
      high
        ? [0, -0.54, -1.16, -0.94, -0.52, -0.39, -0.27, -0.08, 0]
        : [0, -0.4, -0.86, -0.78, -0.52, -0.39, -0.18, -0.06, 0],
    );
    pose(
      "ArmL.rotation[z]",
      [0, 0.29, 0.72, 0.57, 0.04, -0.17, -0.24, -0.055, 0],
    );
    pose(
      "ElbowL.rotation[x]",
      high
        ? [0, 0.13, 0.26, 0.64, 1.43, 1.69, 1.75, 0.73, 0]
        : [0, 0.06, 0.14, 0.46, stab ? 1.06 : 1.14, 1.51, 1.59, 0.52, 0],
    );
    pose(
      "ElbowL.rotation[y]",
      [0, 0.08, 0.24, 0.12, -0.23, -0.33, -0.24, -0.08, 0],
    );
    pose(
      "ArmR.rotation[x]",
      [0, -0.14, -0.29, -0.24, 0.12, 0.18, 0.14, 0.04, 0],
    );
    pose(
      "ArmR.rotation[z]",
      [0, -0.12, -0.19, -0.2, -0.24, -0.21, -0.15, -0.05, 0],
    );
  }
  return new T.AnimationClip("attack", 1, tracks);
}

/**
 * The Templar pawn's two cuts (sword in the +X hand, shield on the -X arm,
 * shield-side foot forward). Every key was solved on the rig for where the
 * grip and the blade should be, so the cuts pass through a victim standing at
 * striking distance (sceneEngine reach 0.68). It leaves from and settles back
 * into the idle guard (armyRig stance), feet planted throughout:
 * - wind-up: the weight sinks onto the back foot as the chest coils away and
 *   the sword is cocked back over the shoulder, the blade behind the head;
 * - drive: the pelvis turns first and the lead foot steps in, the elbow leads
 *   while the blade still trails;
 * - cut 1: a descending forehand, arm extended, through the chest at the first
 *   hit key, the back heel lifting as the weight lands on the lead leg, and on
 *   through to low on the shield side;
 * - cut 2: the forearm rolls over and the chest uncoils the other way into a
 *   rising backhand through the body (the kill), carried up high on the sword
 *   side, then the blade comes upright and the lead foot steps back to guard.
 * The hits sit on keys, so the blade trails (bladeTrail) arrive with the edge.
 */
function pawnCuts() {
  // guard | lift | cocked | drive | HIT 1 | through | gather | drive | HIT 2 | through | settle | home | guard
  const times = [0, 0.09, 0.17, 0.22, 0.27, 0.33, 0.4, 0.48, 0.555, 0.62, 0.72, 0.86, 1];
  const tracks: T.KeyframeTrack[] = [];
  const pose = (path: string, values: number[]) =>
    tracks.push(new T.NumberKeyframeTrack(path, times, values, T.InterpolateSmooth));
  // Hips and spine: the pelvis turns ahead of the chest, the hips sink into each cut.
  pose("Hips.position[y]", [-.008, -.014, -.02, -.026, -.036, -.04, -.036, -.038, -.042, -.03, -.022, -.012, -.008]);
  pose("Hips.rotation[y]", [0, .06, .12, -.1, -.2, -.22, -.16, 0, .14, .16, .06, 0, 0]);
  pose("Torso.rotation[x]", [.11, .05, -.03, .06, .2, .24, .18, .16, .12, .02, .08, .1, .11]);
  pose("Torso.rotation[y]", [.14, .28, .43, .32, -.1, -.34, -.46, -.36, -.09, .22, .16, .15, .14]);
  pose("Torso.rotation[z]", [-.01, -.04, -.07, -.02, .06, .08, .06, .03, -.04, -.06, -.03, -.01, -.01]);
  // The eyes stay on the victim while the chest turns under them.
  pose("Head.rotation[y]", [-.08, -.28, -.49, -.16, .36, .62, .68, .42, .01, -.32, -.16, -.09, -.08]);
  pose("Head.rotation[x]", times.map(() => -0.06));
  // Sword arm.
  pose("ArmL.rotation[x]", [-.35, -.71, -.9, -1.14, -1.06, -.87, -1.74, -2.06, -1.4, -1.94, -1.95, -.35, -.35]);
  pose("ArmL.rotation[y]", [0, -.25, -.36, -.5, -1.23, -1.28, -.89, -1.28, -.06, 0, -.27, 0, 0]);
  pose("ArmL.rotation[z]", [.2, 1, 1.02, 1.24, 1.13, .65, -.3, -.48, -.27, .12, -.06, .2, .2]);
  pose("ElbowL.rotation[x]", [-.52, -.92, -1.11, -.22, .94, .96, .79, .55, 1.06, .79, 1.2, -.52, -.52]);
  pose("ElbowL.rotation[y]", [0, .57, .96, .71, -.82, -.59, -1.4, -1.27, -.14, .01, .44, 0, 0]);
  pose("ElbowL.rotation[z]", [0, -.92, -.99, -1.31, -1.4, -1.37, -.95, -.24, -.96, -.65, -.12, 0, 0]);
  // Shield arm: pushed out on the wind-up, drawn aside for the follow-through.
  pose("ArmR.rotation[x]", [-.35, -.5, -.62, -.5, -.28, -.15, -.15, -.22, -.45, -.5, -.42, -.35, -.35]);
  pose("ArmR.rotation[z]", [.15, .22, .28, .18, -.12, -.3, -.32, -.2, .15, .22, .17, .15, .15]);
  pose("ElbowR.rotation[x]", [-.04, -.1, -.12, -.08, -.15, -.25, -.25, -.2, -.1, -.1, -.06, -.04, -.04]);
  // Legs: the lead (R) foot lifts, steps in a hand's breadth for the first
  // cut and back at the end; the back heel rises as the weight drives forward.
  // Each thigh is counter-turned against the pelvis so the feet stay put.
  const legYaw = [0, -.06, -.12, .1, .2, .22, .16, 0, -.14, -.16, -.06, 0, 0];
  pose("BootL.rotation[x]", [.05, -.04, -.11, -.1, -.26, -.29, -.14, -.19, -.24, -.18, -.11, -.01, .05]);
  pose("BootL.rotation[y]", legYaw);
  pose("BootL.rotation[z]", [.04, .04, .04, .06, .11, .13, .07, .05, .02, .02, .04, .05, .04]);
  pose("KneeL.rotation[x]", [.2, .38, .5, .55, .95, 1.02, .67, .72, .78, .64, .52, .32, .2]);
  pose("FootL.rotation[x]", [-.25, -.34, -.39, -.46, -.45, -.44, -.53, -.53, -.54, -.46, -.41, -.32, -.25]);
  pose("FootL.rotation[y]", [0, 0, -.01, -.01, -.04, -.05, -.01, -.01, -.01, -.01, -.01, 0, 0]);
  pose("FootL.rotation[z]", [-.04, -.05, -.05, -.05, -.05, -.05, -.05, -.05, -.05, -.05, -.05, -.05, -.04]);
  pose("BootR.rotation[x]", [-.24, -.3, -.52, -.67, -.52, -.55, -.52, -.54, -.56, -.48, -.59, -.28, -.24]);
  pose("BootR.rotation[y]", legYaw);
  pose("BootR.rotation[z]", [-.04, -.06, -.12, .02, .05, .07, .04, -.05, -.13, -.13, -.09, -.05, -.04]);
  pose("KneeR.rotation[x]", [.36, .49, .92, .96, .48, .54, .5, .59, .68, .52, .87, .45, .36]);
  pose("FootR.rotation[x]", [-.12, -.2, -.5, -.29, .03, .01, .01, -.06, -.12, -.05, -.29, -.17, -.12]);
  pose("FootR.rotation[y]", [0, .01, .03, 0, -.01, -.01, -.01, .01, .04, .03, .03, 0, 0]);
  pose("FootR.rotation[z]", [.04, .04, .05, .05, .05, .06, .05, .04, .04, .04, .04, .04, .04]);
  const clip = new T.AnimationClip("attack", 1, tracks);
  // The forehand is in the body from 0.26 to 0.28 of the clip and the rising
  // backhand from 0.54 to 0.555 (measured on the rig against a victim at
  // striking distance): each hit lands mid-contact.
  clip.userData = { impact: 0.55, hits: [times[4]], seconds: 1.5 };
  return clip;
}

/**
 * The Templar queen's two blows in one clip: two quick dagger thrusts with a
 * short draw back between them. The killing blow is the second; the clip names
 * both (userData, read by PieceView.playAttack) and its own playing length,
 * longer than a single blow's.
 */
function doubleStrike() {
  const tracks: T.KeyframeTrack[] = [];
  // rest | wind | drive | HIT 1 | through | gather | drive | HIT 2 | through | hold | return | rest
  const times = [0, 0.14, 0.22, 0.28, 0.36, 0.44, 0.52, 0.6, 0.68, 0.8, 0.9, 1];
  const pose = (path: string, values: number[]) =>
    tracks.push(new T.NumberKeyframeTrack(path, times, values, T.InterpolateSmooth));
  // Dagger in the +X hand, overhand: raised high, driven down and forward
  // into the chest, raised again, driven in again and twisted.
  pose("Torso.rotation[y]", [0, -0.12, -0.08, -0.2, -0.22, -0.1, -0.08, -0.24, -0.28, -0.1, -0.02, 0]);
  pose("Torso.rotation[x]", [0, -0.08, 0.05, 0.2, 0.2, -0.04, 0.1, 0.26, 0.26, 0.1, 0.02, 0]);
  pose("Head.rotation[y]", [0, 0.1, 0.08, 0.15, 0.15, 0.1, 0.08, 0.18, 0.2, 0.08, 0.02, 0]);
  // Raised beside the head (out to the side, clear of the face and veil).
  pose("ArmL.rotation[x]", [0, -2, -1.4, -0.75, -0.72, -1.9, -1.35, -0.75, -0.72, -0.4, -0.1, 0]);
  pose("ArmL.rotation[z]", [0, 0.3, 0.1, -0.15, -0.15, 0.28, 0.08, -0.15, -0.15, -0.05, 0, 0]);
  pose("ElbowL.rotation[x]", [0, 0.6, 1.1, 1.6, 1.55, 0.6, 1.1, 1.65, 1.6, 0.8, 0.2, 0]);
  pose("ElbowL.rotation[y]", [0, -0.4, -0.35, -0.3, -0.3, -0.4, -0.35, -0.3, -0.35, -0.15, 0, 0]);
  // The candle stays carried before her (the idle's bend, anatomy/candle),
  // drawn up and out to her side as each thrust goes in, so the dish never
  // drops to the hip where the dagger hand drives (without a track the arm
  // fell back to its bind pose there, the dish beside the dagger's hilt).
  const { arm, elbow } = CANDLE_CARRY;
  pose("ArmR.rotation[x]", [arm, arm - 0.04, arm - 0.03, arm - 0.08, arm - 0.08, arm - 0.04, arm - 0.03, arm - 0.08, arm - 0.08, arm - 0.04, arm, arm]);
  pose("ArmR.rotation[z]", [0, -0.06, -0.05, -0.13, -0.13, -0.07, -0.06, -0.13, -0.13, -0.06, -0.01, 0]);
  pose("ElbowR.rotation[x]", [elbow, elbow - 0.03, elbow - 0.02, elbow - 0.06, elbow - 0.06, elbow - 0.03, elbow - 0.02, elbow - 0.06, elbow - 0.06, elbow - 0.03, elbow, elbow]);
  const clip = new T.AnimationClip("attack", 1, tracks);
  clip.userData = { impact: times[7], hits: [times[3]], seconds: 1.8 };
  return clip;
}
