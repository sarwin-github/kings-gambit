/**
 * The monster court's summoning clips. The knight, the bishop and the king do
 * not walk up to what they kill: they stay on their own square and call the
 * ground and the sky down on it (fallingSpikes, rootVines, spikeWalls). Each
 * clip starts and ends on the monsters' crouched stance (armyRig), names its
 * killing moment and its own playing length in userData (read by
 * PieceView.playAttack), and the engine times the effect off that moment.
 */
import * as T from "three";

/** The knight rears up, claws to the sky, and hauls the spikes down at `impact`. */
export const SPIKE_CALL = { impact: 0.42, seconds: 1.3 } as const;
/** The bishop rakes the vines up out of the earth at `burst` and yanks them tight at `yank`. */
export const VINE_CALL = { burst: 0.36, yank: 0.69, seconds: 1.5 } as const;
/** The king spreads his arms as the walls rise and claps them shut at `impact`. */
export const WALL_CALL = { impact: 0.62, seconds: 1.7 } as const;

// The monsters' guard (armyRig): crouched, claws forward, elbows folded.
const STANCE = {
  torso: 0.21, torsoY: 0.08, head: -0.14, hips: -0.024,
  arm: { L: -0.4, R: -0.34 }, armZ: 0.08, armY: 0.02, elbow: { L: -0.79, R: -0.82 },
  knee: 0.5, boot: 0.12,
} as const;

interface Keys {
  torso: number[];
  head: number[];
  hips: number[];
  /** Upper arm swing (negative: forward and up), both arms. */
  arm: number[];
  /** Upper arm spread, outward positive; mirrored onto the right arm. */
  spread: number[];
  elbow: number[];
  knee: number[];
}

function summonClip(times: number[], keys: Keys, userData: Record<string, number>): T.AnimationClip {
  const tracks: T.KeyframeTrack[] = [];
  const pose = (path: string, values: number[]) =>
    tracks.push(new T.NumberKeyframeTrack(path, times, values, T.InterpolateSmooth));
  const hold = (path: string, value: number) => pose(path, times.map(() => value));
  pose("Torso.rotation[x]", keys.torso);
  hold("Torso.rotation[y]", STANCE.torsoY);
  pose("Head.rotation[x]", keys.head);
  pose("Hips.position[y]", keys.hips);
  for (const s of ["L", "R"] as const) {
    const out = s === "L" ? 1 : -1;
    // The stance's arms differ a little side to side: keep that offset.
    const lean = STANCE.arm[s] - STANCE.arm.L, fold = STANCE.elbow[s] - STANCE.elbow.L;
    pose(`Arm${s}.rotation[x]`, keys.arm.map((v, i) => v + lean * (i === 0 || i === times.length - 1 ? 1 : 0.5)));
    pose(`Arm${s}.rotation[z]`, keys.spread.map((v) => v * out));
    hold(`Arm${s}.rotation[y]`, STANCE.armY);
    pose(`Elbow${s}.rotation[x]`, keys.elbow.map((v, i) => v + fold * (i === 0 || i === times.length - 1 ? 1 : 0.5)));
    pose(`Knee${s}.rotation[x]`, keys.knee);
    // The shin tips forward as the knee folds, so the foot stays flat.
    pose(`Boot${s}.rotation[x]`, keys.knee.map((k) => STANCE.boot - 0.55 * (k - STANCE.knee)));
  }
  const clip = new T.AnimationClip("attack", 1, tracks);
  clip.userData = userData;
  return clip;
}

/**
 * The knight's call: it rears back with both claws flung up at the sky, holds
 * them there shaking, then hauls them down and forward as if dragging the
 * spikes out of the air, bowing deep over its victim as they land.
 */
export function spikeCallClip(): T.AnimationClip {
  const { impact } = SPIKE_CALL;
  // rest, rear, reach, held, HAUL, bowed, held, ease, rest
  const t = [0, 0.14, 0.28, 0.36, impact, 0.5, 0.62, 0.8, 1];
  const s = STANCE;
  return summonClip(t, {
    torso: [s.torso, 0.04, -0.26, -0.3, 0.42, 0.58, 0.54, 0.32, s.torso],
    head: [s.head, -0.32, -0.55, -0.58, -0.02, 0.08, 0.04, -0.08, s.head],
    hips: [s.hips, -0.004, 0.012, 0.012, -0.06, -0.075, -0.07, -0.045, s.hips],
    arm: [s.arm.L, -1.4, -2.65, -2.75, -1.05, -0.62, -0.56, -0.46, s.arm.L],
    spread: [s.armZ, 0.3, 0.46, 0.48, 0.2, 0.14, 0.12, 0.1, s.armZ],
    elbow: [s.elbow.L, -0.5, -0.26, -0.22, -0.48, -0.7, -0.74, -0.78, s.elbow.L],
    knee: [s.knee, 0.36, 0.22, 0.22, 0.74, 0.84, 0.8, 0.62, s.knee],
  }, { impact, seconds: SPIKE_CALL.seconds });
}

/**
 * The shaman's call: he stoops and spreads his claws over the earth, rakes
 * them up as the vines burst out of it, holds them high while the vines whip
 * round the victim, then yanks them down and the vines drag it under.
 */
export function vineCallClip(): T.AnimationClip {
  const { burst, yank } = VINE_CALL;
  // rest, stoop, spread low, BURST, raised, clutch, YANK, held, rest
  const t = [0, 0.12, 0.26, burst, 0.46, 0.6, yank, 0.82, 1];
  const s = STANCE;
  return summonClip(t, {
    torso: [s.torso, 0.42, 0.6, 0.22, -0.12, -0.1, 0.52, 0.46, s.torso],
    head: [s.head, -0.02, 0.08, -0.24, -0.34, -0.3, -0.04, -0.06, s.head],
    hips: [s.hips, -0.05, -0.075, -0.03, 0, 0, -0.07, -0.06, s.hips],
    arm: [s.arm.L, -0.6, -0.74, -1.75, -2.45, -2.35, -0.72, -0.6, s.arm.L],
    spread: [s.armZ, 0.32, 0.5, 0.36, 0.24, 0.22, 0.14, 0.12, s.armZ],
    elbow: [s.elbow.L, -0.42, -0.3, -0.62, -0.42, -0.55, -1.12, -1.02, s.elbow.L],
    knee: [s.knee, 0.74, 0.9, 0.56, 0.36, 0.4, 0.82, 0.76, s.knee],
  }, { impact: yank, burst, seconds: VINE_CALL.seconds });
}

/**
 * The king's call: he spreads his arms wide and low over the ground, lifts
 * them as the walls rise either side of the condemned, draws them in as the
 * walls grind closer, and claps them shut on the slam.
 */
export function wallCallClip(): T.AnimationClip {
  const { impact } = WALL_CALL;
  // rest, spread, wide low, lift, draw in, CLAP, pressed, ease, rest
  const t = [0, 0.12, 0.3, 0.45, 0.55, impact, 0.7, 0.85, 1];
  const s = STANCE;
  return summonClip(t, {
    torso: [s.torso, 0.3, 0.34, 0.02, 0.06, 0.32, 0.36, 0.28, s.torso],
    head: [s.head, 0.04, 0.08, -0.22, -0.16, 0, 0.02, -0.06, s.head],
    hips: [s.hips, -0.04, -0.06, -0.01, -0.02, -0.08, -0.08, -0.05, s.hips],
    arm: [s.arm.L, -0.5, -0.62, -1.3, -1.45, -1.5, -1.45, -1.0, s.arm.L],
    spread: [s.armZ, 0.7, 1.1, 1.0, 0.55, -0.16, -0.18, 0, s.armZ],
    elbow: [s.elbow.L, -0.3, -0.15, -0.2, -0.3, -0.34, -0.4, -0.6, s.elbow.L],
    knee: [s.knee, 0.6, 0.7, 0.45, 0.5, 0.8, 0.8, 0.65, s.knee],
  }, { impact, seconds: WALL_CALL.seconds });
}
