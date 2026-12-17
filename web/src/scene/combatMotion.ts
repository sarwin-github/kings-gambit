import * as T from "three";
import type { PieceKind } from "../core/types";
import type { Army } from "../core/armies";

export function combatClip(army: Army, rank: PieceKind, impact: number) {
  const mage = army === "wizards";
  const sword =
    army === "templars" && (rank === "p" || rank === "q" || rank === "k");
  const hook = army === "templars" && rank === "r";
  const kneel = mage && rank === "k";
  const stomp = mage && rank === "p";
  const flip = army === "monsters" && rank === "p";
  if (!mage && !sword && !hook && !flip) return null;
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
