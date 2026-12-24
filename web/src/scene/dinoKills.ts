/**
 * The dinosaur capture (BEHAVIOR_MAP §3, "Dinosaur kills"): every capture a
 * dinosaur makes is staged here instead of the generic melee beat.
 *
 *   march to the stand-off -> square up and threat -> the VICTIM strikes first
 *   (its own attack clip, or a bolt / burst of fire for the casters) and the
 *   dinosaur flinches -> the dinosaur's `kill` combo, whose beats drive the
 *   victim -> the victim's own army death and banishment, as for any capture.
 *
 * Per rank (the `kill` clips live in dinoMotion.ts):
 *   king, queen   tail whip into the victim, then turn back and bite
 *   rook          charge, horns in, lift on the horns, toss
 *   knight        leaping pounce, pin, sickle-claw kicks, finishing bite
 *   bishop        wing-spread display, beak pecks, kick
 *   pawn          gliding dive, landing on the victim, claw rakes
 *
 * A figure without a `kill` clip falls back to its short `attack` clip (one
 * beat, the rank's finisher), so the game never depends on the clip being
 * there. Everything runs on the tween (simulation) clock, so hit-stop and the
 * replay speed apply, and every step checks `stage.live()` so a beat cut short
 * (watchdog, undo, new game, tactical view, dispose) stops touching the figures.
 */
import * as THREE from "three";
import type { PieceKind, SquareId } from "../core/types";
import type { Army } from "../core/armies";
import { audio } from "../audio/audioManager";
import type { AttackCue } from "../audio/sfx";
import { BOARD_TOP, TILE } from "./board";
import type { PieceView } from "./pieces";
import type { EffectsSystem, ShakeSystem } from "./effects";
import { Ease, type TweenManager } from "./tween";
import { robotVolley } from "./robotVolley";
import type { PoseHook } from "./handSpears";

// ------------------------------------------------------------------ the plan (pure)

export type DinoBeatKind = "tail" | "bite" | "horn" | "toss" | "claw" | "kick" | "peck" | "land" | "pin";
const BEAT_KINDS: readonly DinoBeatKind[] = ["tail", "bite", "horn", "toss", "claw", "kick", "peck", "land", "pin"];

export interface DinoBeat {
  /** Playing seconds from the start of the combo. */
  t: number;
  kind: DinoBeatKind;
  /** The killing contact (exactly one per plan). */
  kill: boolean;
}

export interface DinoKillPlan {
  /** Which clip the combo plays: the dinosaur's `kill`, the short `attack` fallback, or none (a hand-driven lunge). */
  source: "kill" | "attack" | "none";
  /** Playing length of the clip, seconds. */
  duration: number;
  /** The killing contact, playing seconds. */
  impact: number;
  /** Every contact in time order, the kill included; bounded to MAX_BEATS. */
  beats: DinoBeat[];
  /** Contact distance in rig units (the clip's `reach`), or null to measure it off the figure. */
  reach: number | null;
  /** Rook: the victim rides `bone` from `from` to `release`, then is thrown. `synthetic` when the clip did not author it. */
  lift: { from: number; to: number; release: number; bone: string; synthetic: boolean } | null;
  /** Raptor and pawn: the victim is held down under the attacker from `from` to `to`. */
  pin: { from: number; to: number; bone: string } | null;
  /** A leaping kill: the staging slides the piece `dist` rig units forward from `from` to `to` (the clip does the leap's height). */
  travel: { from: number; to: number; dist: number } | null;
}

/** The clip data a `kill` clip carries (dinoMotion.ts), in clip seconds. */
export interface DinoKillData {
  impact: number;
  hits: number[];
  beats: { t: number; kind: DinoBeatKind }[];
  reach?: number;
  lift?: { from: number; to: number; release: number; bone: string };
  pin?: { from: number; to: number; bone: string };
  travel?: { from: number; to: number; dist: number };
}

/** Never more contacts than this in one combo, whatever a clip declares. */
export const MAX_BEATS = 12;
/** A combo longer than this (playing seconds) is cut off at it. */
export const MAX_COMBO_S = 3.2;

/** The killing blow per rank, when a clip does not say. */
export const FINISHER: Record<PieceKind, DinoBeatKind> = { k: "bite", q: "bite", r: "horn", n: "bite", b: "kick", p: "claw" };
/** An earlier contact per rank, when a clip lists `hits` without `beats`. */
export const LEAD_HIT: Record<PieceKind, DinoBeatKind> = { k: "tail", q: "tail", r: "horn", n: "claw", b: "peck", p: "claw" };

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Reads a `kill` clip's userData, or null when it is not usable (no finite impact). */
export function readKillData(data: Record<string, unknown> | null | undefined): DinoKillData | null {
  if (!data || !finite(data.impact)) return null;
  const hits = Array.isArray(data.hits) ? data.hits.filter(finite) : [];
  const beats = Array.isArray(data.beats)
    ? (data.beats as unknown[]).flatMap((b) => {
      const beat = b as { t?: unknown; kind?: unknown };
      return beat && finite(beat.t) && BEAT_KINDS.includes(beat.kind as DinoBeatKind)
        ? [{ t: beat.t, kind: beat.kind as DinoBeatKind }] : [];
    })
    : [];
  const out: DinoKillData = { impact: data.impact, hits, beats };
  if (finite(data.reach) && data.reach > 0) out.reach = data.reach;
  const lift = data.lift as Record<string, unknown> | undefined;
  if (lift && finite(lift.from) && finite(lift.to) && finite(lift.release) && typeof lift.bone === "string")
    out.lift = { from: lift.from, to: lift.to, release: lift.release, bone: lift.bone };
  const pin = data.pin as Record<string, unknown> | undefined;
  if (pin && finite(pin.from) && finite(pin.to) && typeof pin.bone === "string")
    out.pin = { from: pin.from, to: pin.to, bone: pin.bone };
  const travel = data.travel as Record<string, unknown> | undefined;
  if (travel && finite(travel.from) && finite(travel.to) && finite(travel.dist) && travel.dist > 0)
    out.travel = { from: travel.from, to: travel.to, dist: travel.dist };
  return out;
}

/**
 * Schedules a combo. `kill` is the dinosaur's started `kill` clip (its playing
 * length, playing seconds per clip second, and userData); without one the short
 * `attack` (playing seconds) stands in with a single finishing beat; with
 * neither, a 0.7 s hand-driven lunge. All times come back in playing seconds,
 * sorted, inside the clip, with exactly one killing beat at `impact`.
 */
export function planDinoKill(
  kind: PieceKind,
  kill: { duration: number; scale: number; data: Record<string, unknown> } | null,
  attack: { duration: number; impact: number; hits?: number[] } | null,
): DinoKillPlan {
  const data = kill ? readKillData(kill.data) : null;
  if (kill && data && kill.duration > 0) {
    const s = kill.scale > 0 ? kill.scale : 1;
    const duration = Math.min(kill.duration, MAX_COMBO_S);
    const clamp = (t: number) => THREE.MathUtils.clamp(t * s, 0, duration);
    const impact = clamp(data.impact);
    const listed = data.beats.length
      ? data.beats.map((b) => ({ t: clamp(b.t), kind: b.kind }))
      : data.hits.map((h) => ({ t: clamp(h), kind: LEAD_HIT[kind] }));
    const beats = finishBeats(kind, listed, impact);
    const lift = data.lift
      ? (() => {
        const from = clamp(Math.min(data.lift.from, data.lift.to));
        const to = Math.max(from, clamp(data.lift.to));
        return { from, to, release: Math.max(to, clamp(data.lift.release)), bone: data.lift.bone, synthetic: false };
      })()
      : kind === "r" ? syntheticLift(impact, duration) : null;
    const pin = data.pin
      ? (() => {
        const from = clamp(Math.min(data.pin.from, data.pin.to));
        return { from, to: Math.max(from, clamp(data.pin.to)), bone: data.pin.bone };
      })()
      : null;
    const travel = data.travel
      ? (() => {
        const from = clamp(Math.min(data.travel.from, data.travel.to));
        return { from, to: Math.max(from + 0.05, clamp(data.travel.to)), dist: data.travel.dist };
      })()
      : null;
    return { source: "kill", duration, impact, beats, reach: data.reach ?? null, lift, pin, travel };
  }
  if (attack && attack.duration > 0) {
    const duration = Math.min(attack.duration, MAX_COMBO_S);
    const impact = THREE.MathUtils.clamp(attack.impact, 0, duration);
    const early = (attack.hits ?? []).filter((h) => finite(h) && h < impact - 0.02).map((h) => ({ t: Math.max(0, h), kind: LEAD_HIT[kind] }));
    return {
      source: "attack", duration, impact, beats: finishBeats(kind, early, impact), reach: null,
      lift: kind === "r" ? syntheticLift(impact, duration) : null, pin: null, travel: null,
    };
  }
  return {
    source: "none", duration: 0.7, impact: 0.35, beats: [{ t: 0.35, kind: FINISHER[kind], kill: true }], reach: null,
    lift: kind === "r" ? syntheticLift(0.35, 0.7) : null, pin: null, travel: null,
  };
}

/** The rook without an authored lift still impales and throws: up on the horns over 0.2 s, flung at 0.32 s. */
function syntheticLift(impact: number, duration: number) {
  void duration;
  return { from: impact, to: impact + 0.2, release: impact + 0.32, bone: "Head", synthetic: true };
}

/** Sorts, bounds and marks the one killing beat (adding the rank's finisher if no beat sits on the impact). */
function finishBeats(kind: PieceKind, listed: { t: number; kind: DinoBeatKind }[], impact: number): DinoBeat[] {
  const beats: DinoBeat[] = listed
    .filter((b) => b.t <= impact + 1e-6 || b.kind === "toss" || b.kind === "land")
    .map((b) => ({ t: b.t, kind: b.kind, kill: false }))
    .sort((a, b) => a.t - b.t);
  // The contact closest to the impact (within 40 ms) is the kill; otherwise the finisher is added there.
  let best = -1;
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    if (b.kind === "land" || b.kind === "pin" || b.kind === "toss") continue;
    if (Math.abs(b.t - impact) <= 0.04 && (best < 0 || Math.abs(b.t - impact) < Math.abs(beats[best].t - impact))) best = i;
  }
  if (best >= 0) {
    beats[best].kill = true;
    beats[best].t = impact;
  } else {
    beats.push({ t: impact, kind: FINISHER[kind], kill: true });
    beats.sort((a, b) => a.t - b.t || Number(a.kill) - Number(b.kill));
  }
  // Keep the kill; drop the earliest extras past the cap.
  while (beats.length > MAX_BEATS) beats.splice(beats.findIndex((b) => !b.kill), 1);
  return beats;
}

/**
 * When the victim's counter lands (`contact`) and when the dinosaur starts its
 * combo (`answer`), seconds after the victim starts its strike. `flight` is a
 * cast's travel time. Bounded so a long clip cannot stall the beat.
 */
export function fightBackPlan(counter: { duration: number; impact: number } | null, flight = 0): { contact: number; answer: number } {
  const strike = counter && counter.duration > 0 ? THREE.MathUtils.clamp(counter.impact, 0.18, 1.1) : 0.32;
  const contact = Math.min(1.6, strike + Math.max(0, flight));
  return { contact, answer: contact + 0.26 };
}

// ------------------------------------------------------------------ the sounds (pure)

type DinoCue = Extract<AttackCue, `dinosaurs/${string}`>;

/** What each contact sounds like (audio/sfx/dinosaurs.ts). A beat a rank does not list makes only the scene's thud. */
const CONTACT_CUES: Record<PieceKind, Partial<Record<DinoBeatKind, DinoCue>>> = {
  k: { tail: "dinosaurs/k-tail", bite: "dinosaurs/k-bite" },
  q: { tail: "dinosaurs/q-tail", bite: "dinosaurs/q-bite" },
  r: { horn: "dinosaurs/r-horn" },
  n: { land: "dinosaurs/n-land", claw: "dinosaurs/n-claw", kick: "dinosaurs/n-claw", bite: "dinosaurs/n-bite" },
  b: { peck: "dinosaurs/b-peck", kick: "dinosaurs/b-kick" },
  p: { land: "dinosaurs/p-land", claw: "dinosaurs/p-claw" },
};

/** The air moved on the way to a contact, and how long before it the swing is heard. */
const SWING_CUES: Record<PieceKind, Partial<Record<DinoBeatKind, { cue: DinoCue; lead: number }>>> = {
  k: { tail: { cue: "dinosaurs/k-swing", lead: 0.34 } },
  q: { tail: { cue: "dinosaurs/q-swing", lead: 0.28 } },
  r: { horn: { cue: "dinosaurs/r-swing", lead: 0.22 } },
  n: { claw: { cue: "dinosaurs/n-swing", lead: 0.16 }, kick: { cue: "dinosaurs/n-swing", lead: 0.16 } },
  b: { kick: { cue: "dinosaurs/b-swing", lead: 0.18 } },
  p: {},
};

/** The cue of a contact; the pawn's killing rake goes deeper than its first. */
export function contactCue(kind: PieceKind, beat: { kind: DinoBeatKind; kill: boolean }): DinoCue | null {
  if (beat.kill && kind === "p") return "dinosaurs/p-finish";
  return CONTACT_CUES[kind][beat.kind] ?? (beat.kill ? CONTACT_CUES[kind][FINISHER[kind]] ?? null : null);
}

/** A sound of the combo that starts at `t` (playing seconds) and, when it has one, peaks at `to`. */
export interface DinoSound {
  t: number;
  to?: number;
  cue: DinoCue;
}

/**
 * Everything heard before a contact: the rank's call, the leap, the swings and the big theropods' feet.
 * The contacts themselves sound as their beats land ({@link contactCue}).
 */
export function dinoSounds(kind: PieceKind, plan: DinoKillPlan): DinoSound[] {
  const sounds: DinoSound[] = [];
  const add = (cue: DinoCue, t: number, to?: number) => sounds.push(to === undefined ? { t: Math.max(0, t), cue } : { t: Math.max(0, t), to, cue });
  const first = plan.beats[0]?.t ?? plan.impact;
  if (kind === "k" || kind === "q") {
    // Shut-mouthed through the spin, then a bellow while the jaws gape, bitten off on the contact.
    const gape = plan.impact * 0.77;
    if (plan.source === "kill") {
      add(`dinosaurs/${kind}-call`, 0, gape);
      // The feet of the turn and the lunge, as fractions of the clip's bite (dinoMotion.ts, stepL and stepR).
      for (const step of [0.78, 1.34, 1.52, 1.92]) add(`dinosaurs/${kind}-step`, (plan.impact * step) / 1.98);
    }
    add(`dinosaurs/${kind}-bellow`, gape, plan.impact);
  } else if (kind === "r") add("dinosaurs/r-call", 0, plan.impact);
  else if (kind === "b") add("dinosaurs/b-call", 0, first);
  const landing = plan.pin?.from ?? plan.beats.find((b) => b.kind === "land")?.t;
  if (kind === "n" || kind === "p") {
    const off = plan.travel?.from ?? (landing ?? first) * 0.5;
    add(`dinosaurs/${kind}-call`, kind === "n" ? off - 0.3 : 0, off);
    if (landing !== undefined) add(kind === "n" ? "dinosaurs/n-leap" : "dinosaurs/p-glide", off, landing);
  }
  for (const beat of plan.beats) {
    const swing = SWING_CUES[kind][beat.kind];
    if (swing) add(swing.cue, beat.t - swing.lead, beat.t);
  }
  return sounds.sort((a, b) => a.t - b.t);
}

/** The big ones' march, as SceneEngine.glide paces it (its GAITS): steps a tile and steps a second. */
const HEAVY_GAIT: Partial<Record<PieceKind, { cue: DinoCue; perTile: number; cadence: number }>> = {
  k: { cue: "dinosaurs/k-step", perTile: 1.55, cadence: 1.85 },
  q: { cue: "dinosaurs/q-step", perTile: 1.7, cadence: 2.1 },
  r: { cue: "dinosaurs/r-gallop", perTile: 1.5, cadence: 1.95 },
};

/** How many steps glide() takes over `distance` (world units); `own` is the clip's own step length, if it has one. */
export function heavySteps(kind: PieceKind, distance: number, hurry: number, own: number | null): number {
  const gait = HEAVY_GAIT[kind];
  if (!gait) return 0;
  const steps = Math.max(2, Math.round(Math.max(0.6, distance / TILE) * gait.perTile));
  if (!own) return steps;
  const time = THREE.MathUtils.clamp(steps / (gait.cadence * hurry), 0.34, 0.95);
  return Math.max(steps, Math.min(Math.round(distance / own), Math.round(time * 6)));
}

// ------------------------------------------------------------------ bones

/**
 * The GLB king and queen keep their own joint names (the retarget drives them
 * from ours); these are theirs for the procedural bones the staging reads.
 * Names are compared with dots stripped (the loader sanitizes them).
 */
const BONE_ALIASES: Record<string, string[]> = {
  Head: ["DEF-head", "head.x_0149"],
  Jaw: ["DEF-jaw", "jaw.x"],
  Torso: ["DEF-spine.04", "spine_03.x_094"],
  Hips: ["DEF-pelvis", "root.x_010"],
  HandL: ["DEF-hand.L", "hand.l_0140"],
  HandR: ["DEF-hand.R", "hand.r_0193"],
  ToeL: ["DEF-toe.III.01.L", "c_toes_middle1.l_01"],
  ToeR: ["DEF-toe.III.01.R", "c_toes_middle1.r_062"],
};

const plain = (name: string) => name.replace(/[.\s:/[\]]/g, "").toLowerCase();

/**
 * A bone by its procedural name on any dinosaur rig: exact, then an alias, then
 * a loose match (a tail tip is the deepest joint named like a tail).
 */
export function findBone(root: THREE.Object3D, name: string): THREE.Object3D | null {
  const exact = root.getObjectByName(name);
  if (exact) return exact;
  const wanted = new Set([name, ...(BONE_ALIASES[name] ?? [])].map(plain));
  let hit: THREE.Object3D | null = null;
  root.traverse((node) => {
    if (!hit && node.name && wanted.has(plain(node.name))) hit = node;
  });
  if (hit) return hit;
  if (/^Tail\d$/.test(name)) {
    let deepest: THREE.Object3D | null = null;
    let depth = -1;
    const visit = (node: THREE.Object3D, d: number) => {
      if (/tail/i.test(node.name) && d > depth) {
        deepest = node;
        depth = d;
      }
      for (const child of node.children) visit(child, d + 1);
    };
    visit(root, 0);
    return deepest;
  }
  const key = plain(name).replace(/[lr]$/, "");
  const side = /[LR]$/.test(name) ? name.slice(-1).toLowerCase() : "";
  root.traverse((node) => {
    if (hit || !node.name) return;
    const n = plain(node.name);
    if (n.includes(key) && (!side || n.endsWith(side) || n.includes(`${side}_`))) hit = node;
  });
  return hit;
}

// ------------------------------------------------------------------ staging

/** Everything the staging needs from the scene engine, bound by SceneEngine.dinoStage. */
export interface DinoStage {
  scene: THREE.Scene;
  tweens: TweenManager;
  effects: EffectsSystem;
  shake: ShakeSystem;
  hooks: Set<PoseHook>;
  camera: THREE.PerspectiveCamera;
  particles: number;
  armyOf(piece: PieceView): Army | undefined;
  /** False once this beat is cut short: watchdog, undo, new game, tactical view, dispose. */
  live(): boolean;
  disposed(): boolean;
  glide(piece: PieceView, from: THREE.Vector3, to: THREE.Vector3, arc: boolean, hurry: number): Promise<void>;
  threaten(victim: PieceView, at: THREE.Vector3, expected: number): void;
  freeze(seconds: number): void;
  bleed(at: THREE.Vector3, blow: THREE.Vector3, army: Army | undefined): void;
  slay(victim: PieceView, blow: THREE.Vector3): Promise<void>;
  banish(victim: PieceView, blow: THREE.Vector3): Promise<void>;
  pan(at: THREE.Vector3): number;
  /** Asks for a clip that may still be downloading, bounded. */
  ensureClip(piece: PieceView, name: "attack"): Promise<void>;
  /** A small bolt of the caster's fire (the wizard's fight-back); resolves as it lands. */
  fireball(caster: PieceView, target: THREE.Vector3): Promise<void>;
}

export interface DinoKillCall {
  attacker: PieceView;
  victim: PieceView;
  from: THREE.Vector3;
  to: THREE.Vector3;
  strikeSquare: SquareId;
  /** Where the attacker ends (the checkmate finale walks back to its own square). */
  home?: THREE.Vector3;
  /** The victim strikes first (false in the checkmate finale, where the king already has). */
  fightBack: boolean;
}

interface RankLook {
  /** Degrees of lens punch-in. */
  zoom: number;
  /** March-speed multiplier into the stand-off. */
  charge: number;
  /** Held breath on arrival. */
  wind: number;
  /** Weight of the kill (flash, board hit, detonation). */
  power: number;
  /** Contact gap past the jaw or horn, in tiles, when the clip gives no `reach`. */
  gap: number;
  /** Pounce or dive: extra tiles of stand-off the leap covers. */
  leap: number;
  /** Least stand-off in tiles: a long stride keeps its feet off the victim's square. */
  clear?: number;
}

const LOOKS: Record<PieceKind, RankLook> = {
  p: { zoom: 5.5, charge: 1.4, wind: 0.1, power: 1, gap: 0.12, leap: 0.55 },
  n: { zoom: 7.2, charge: 1.75, wind: 0.08, power: 1.35, gap: 0.12, leap: 0.6 },
  b: { zoom: 6, charge: 1.35, wind: 0.14, power: 1.15, gap: 0.14, leap: 0 },
  r: { zoom: 8.6, charge: 1.6, wind: 0.18, power: 1.8, gap: 0.1, leap: 0 },
  q: { zoom: 8, charge: 1.3, wind: 0.2, power: 1.6, gap: 0.16, leap: 0, clear: 1.2 },
  k: { zoom: 9, charge: 1.15, wind: 0.24, power: 2, gap: 0.16, leap: 0, clear: 1.25 },
};

const UP = new THREE.Vector3(0, 1, 0);

/** Gore and spark colours for a victim's army (DINO_BLOOD's fresh red for dinosaurs). */
function goreFor(army: Army | undefined): { gore: number; spark: number | null } {
  if (army === "dinosaurs") return { gore: 0x8c1c06, spark: null };
  if (army === "robots") return { gore: 0x1d1b18, spark: 0xffac46 };
  if (army === "monsters") return { gore: 0x5f7d1c, spark: null };
  return { gore: 0x7a0c0c, spark: null };
}

/** The flash a victim's own weapon throws off the dinosaur's hide. */
function counterSpark(army: Army | undefined): number {
  if (army === "wizards") return 0xc8a0ff;
  if (army === "robots") return 0xffad45;
  if (army === "monsters") return 0xa8ff60;
  if (army === "templars") return 0xffe2a8;
  return 0xffd9a0;
}

/** World point of a bone (or null). */
function bonePoint(piece: PieceView, name: string, out = new THREE.Vector3()): THREE.Vector3 | null {
  const bone = findBone(piece.visual, name);
  if (!bone) return null;
  bone.updateWorldMatrix(true, false);
  return bone.getWorldPosition(out);
}

function chestOf(piece: PieceView, out = new THREE.Vector3()): THREE.Vector3 {
  return out.copy(piece.container.position).setY(BOARD_TOP + piece.displayedHeight * 0.55);
}

/** How far ahead of the feet the jaw (or horns) reaches along `dir`, in world units. */
function headReach(piece: PieceView, dir: THREE.Vector3): number {
  const head = bonePoint(piece, "Jaw") ?? bonePoint(piece, "Head");
  if (!head) return TILE * 0.36;
  return THREE.MathUtils.clamp(head.sub(piece.container.position).setY(0).dot(dir), TILE * 0.12, TILE * 0.95);
}

/**
 * World units per rig unit, the unit a kill clip's `reach` and `travel` are authored in:
 * the procedural Hips' parent scale, as the march's step length reads it. A model rank
 * plays those clips on its DinoRoot (dinoModels.ts), so the scale is read there. Its own
 * skeleton sits under the model's fit, and reading that (the Carnotaurus' pelvis is at
 * 0.12) put the queen's stand-off on the victim's own square.
 */
export function rigScale(visual: THREE.Object3D): number {
  const root = visual.getObjectByName("DinoRoot");
  if (root) return (root.parent ?? root).getWorldScale(new THREE.Vector3()).x;
  const hips = findBone(visual, "Hips");
  return hips?.parent ? hips.parent.getWorldScale(new THREE.Vector3()).x : 1;
}

/** True when the clip lifts the hips itself (a leap authored in the clip), so the staging adds no arc. */
function clipLeaps(clip: THREE.AnimationClip | undefined, scale: number): boolean {
  const track = clip?.tracks.find((t) => /^Hips\.position(\[y\])?$/.test(t.name));
  if (!track) return false;
  const scalar = track.name.endsWith("[y]");
  let lo = Infinity, hi = -Infinity;
  for (let i = scalar ? 0 : 1; i < track.values.length; i += scalar ? 1 : 3) {
    lo = Math.min(lo, track.values[i]);
    hi = Math.max(hi, track.values[i]);
  }
  return (hi - lo) * scale > TILE * 0.08;
}

/**
 * Tips a figure about an axis through its feet (the container pivot). The
 * runtime node's tilt is about a world axis, so a blow from any direction tips
 * the body the right way only through the container.
 */
function tip(piece: PieceView, axis: THREE.Vector3, angle: number): void {
  piece.container.quaternion.setFromAxisAngle(axis, angle);
}

/**
 * A march with the weight of a big dinosaur under it: each step of the glide
 * lands a heavy footfall, and the Triceratops' come harder as its charge builds.
 */
async function tread(stage: DinoStage, piece: PieceView, from: THREE.Vector3, to: THREE.Vector3, hurry: number, volume: number, march: Promise<void>): Promise<void> {
  const gait = HEAVY_GAIT[piece.kind];
  const span = from.distanceTo(to);
  if (!gait || span < 0.05) return march;
  const start = from.clone();
  const steps = heavySteps(piece.kind, span, hurry, piece.hasClip("walk") ? piece.marchStepLength("walk") : null);
  let next = 0.34;
  const hook: PoseHook = () => {
    const at = piece.container.position;
    const walked = Math.min(1, Math.hypot(at.x - start.x, at.z - start.z) / span);
    // One footfall a frame: a dropped frame never stacks them.
    if (walked * steps < next || next > steps) return;
    while (walked * steps >= next) next += 1;
    audio.cue(gait.cue, { pan: stage.pan(at), volume: volume * (piece.kind === "r" ? 0.6 + 0.5 * walked : 1), weight: piece.kind === "r" ? 0.25 + 0.6 * walked : 0.5 });
  };
  stage.hooks.add(hook);
  try {
    await march;
  } finally {
    stage.hooks.delete(hook);
  }
}

/** The whole dinosaur capture. */
export async function playDinoKill(stage: DinoStage, call: DinoKillCall): Promise<void> {
  try {
    await stageKill(stage, call);
  } finally {
    tidy(stage, call);
  }
}

/**
 * Whatever cut the beat short (the watchdog, undo, a new game), nobody is
 * left tipped, squashed, airborne or hanging on a horn: the dinosaur stands
 * straight, and a victim the staging was still holding is put back on the
 * floor for the plain death (`crumble`) the engine finishes it with.
 */
function tidy(stage: DinoStage, call: DinoKillCall): void {
  const { attacker, victim } = call;
  attacker.container.quaternion.identity();
  attacker.setAirborne(false);
  if (stage.live() || !victim.container.parent) return;
  victim.setSquash(0);
  victim.container.quaternion.identity();
  victim.container.position.y = call.to.y;
  if (victim.visual.visible) victim.setAirborne(false);
}

async function stageKill(stage: DinoStage, call: DinoKillCall): Promise<void> {
  const { attacker, victim, from, to, strikeSquare, home } = call;
  const { tweens, effects, shake } = stage;
  const kind = attacker.kind;
  const look = LOOKS[kind];
  const victimArmy = stage.armyOf(victim);
  const hold = (duration: number) => tweens.to({ duration, onUpdate: () => {} });
  const live = () => stage.live() && !!attacker.container.parent && !!victim.container.parent;

  const direction = to.clone().sub(from).setY(0);
  if (direction.lengthSq() < 1e-6) direction.set(0, 0, 1);
  direction.normalize();
  const victimSpot = victim.container.position.clone();

  // Contact distance: the kill clip's `reach` (hips to the victim's centre), else
  // the jaw (or horns) plus a body's width. The pounce and the dive start
  // further out and cover the rest in the air (the clip's `travel`).
  const authored = readKillData(attacker.clipData("kill"));
  const scale = rigScale(attacker.visual);
  const clear = TILE * (look.clear ?? 0);
  const contact = Math.max(clear, authored?.reach ? authored.reach * scale : headReach(attacker, direction) + TILE * look.gap);
  const total = victimSpot.clone().sub(from).setY(0).length();
  const wantLeap = authored ? (authored.travel?.dist ?? 0) * scale : look.leap * TILE;
  const leap = Math.min(wantLeap, Math.max(0, total - contact - TILE * 0.2));
  const standoff = victimSpot.clone().addScaledVector(direction, -(contact + leap));
  standoff.y = to.y;

  const originalFov = stage.camera.fov;
  const zoomTo = (amount: number, duration: number) => {
    const start = originalFov - stage.camera.fov;
    void tweens.to({
      duration,
      easing: Ease.outCubic,
      onUpdate: (t) => {
        stage.camera.fov = originalFov - THREE.MathUtils.lerp(start, amount, t);
        stage.camera.updateProjectionMatrix();
      },
    });
  };
  zoomTo(look.zoom, 0.22);

  // The charge (the rook's is a real charge) and the victim turning to meet it.
  await Promise.all([
    tread(stage, attacker, from, standoff, look.charge, 1, stage.glide(attacker, from, standoff, kind === "n", look.charge)),
    victim.turnTowards(standoff, tweens, 0.3),
  ]);
  if (!live()) return;
  attacker.faceTowards(victimSpot);
  const blow = victimSpot.clone().sub(standoff).setY(0);
  if (blow.lengthSq() < 1e-6) blow.copy(direction);
  blow.normalize();
  const across = new THREE.Vector3().crossVectors(UP, blow).normalize();

  stage.threaten(victim, victimSpot, look.wind + (call.fightBack ? 1.2 : 0) + 1.6);
  // The victim's own strike is the held breath when it fights back.
  await hold(call.fightBack ? Math.min(0.08, look.wind) : look.wind);
  if (!live()) return;

  // ---- the victim strikes first
  if (call.fightBack && !victim.isSlain) {
    await fightBack(stage, attacker, victim, victimArmy, blow, live);
    if (!live()) return;
  }

  // ---- the combo
  const killShot = attacker.playKill();
  const attackShot = killShot ? null : attacker.hasClip("attack") ? attacker.playAttack() : null;
  const plan = planDinoKill(kind, killShot, attackShot);
  // The clip knows its own reach; otherwise the stand-off measured off the head stands.
  const contactAt = victimSpot.clone().addScaledVector(blow, -(plan.reach !== null ? Math.max(clear, plan.reach * scale) : contact));
  contactAt.y = to.y;

  const state = new VictimState(victim, blow, across);
  const tail = findBone(attacker.visual, "Tail7");
  // The call, the leap and the swings start on the combo's own clock, so a hit-stop never pulls them off their contacts.
  const sounds = dinoSounds(kind, plan);
  const voices: (() => void)[] = [];
  let heard = 0;

  // Travel during the combo: a pounce or dive flies the gap to the landing; any
  // other combo closes (or opens) the gap to its contact distance before the first blow.
  const start = attacker.container.position.clone();
  const firstContact = plan.beats.find((b) => b.kind !== "land" && b.kind !== "pin")?.t ?? plan.impact;
  const landing = plan.pin?.from ?? plan.beats.find((b) => b.kind === "land")?.t ?? firstContact * 0.85;
  const travelStart = plan.travel?.from ?? 0;
  const travelEnd = Math.max(travelStart + 0.12, plan.travel?.to ?? (leap > 0 ? landing : Math.min(firstContact * 0.8, 0.4)));
  const arc = leap > 0 && !clipLeaps(killShot?.clip, scale) ? TILE * (kind === "p" ? 0.42 : 0.34) : 0;
  const travels = start.distanceTo(contactAt) > 0.02;

  const ride = plan.lift ? new HornRide(stage, attacker, victim, plan.lift) : null;
  // The tail tip's travel, for which way a tail blow throws the body.
  const tipNow = new THREE.Vector3(), tipWas = new THREE.Vector3(), tipVelocity = new THREE.Vector3();
  let tipSeen = false;
  let fired = 0;
  let pinned = false;
  let held = false;
  /** Plays the combo's time from `a` to `b` (playing seconds) on the tween clock. */
  const segment = (a: number, b: number) => tweens.to({
    duration: Math.max(0.0001, b - a),
    easing: Ease.linear,
    onUpdate: (u) => {
      if (!live()) return;
      const now = a + u * (b - a);
      if (travels && now >= travelStart && now <= travelEnd + 0.05) {
        const k = Math.min(1, (now - travelStart) / (travelEnd - travelStart));
        attacker.setAirborne(leap > 0 && k < 1);
        attacker.container.position.lerpVectors(start, contactAt, arc > 0 ? k : Ease.outCubic(k));
        attacker.container.position.y = to.y + arc * Math.sin(Math.PI * k);
      }
      if (tail) {
        tail.updateWorldMatrix(true, false);
        tail.getWorldPosition(tipNow);
        if (tipSeen) tipVelocity.subVectors(tipNow, tipWas);
        tipWas.copy(tipNow);
        tipSeen = true;
      }
      if (plan.pin && !pinned && now >= plan.pin.from) {
        pinned = true;
        state.pin(tweens, plan.pin.to - plan.pin.from);
      }
      if (ride) {
        if (!held && now >= ride.from) {
          held = true;
          state.wound(0.6);
        }
        ride.update(now);
      }
      while (heard < sounds.length && sounds[heard].t <= now + 1e-4) {
        const sound = sounds[heard++];
        voices.push(audio.cue(sound.cue, { pan: stage.pan(attacker.container.position), duration: sound.to === undefined ? undefined : sound.to - now }));
      }
      while (fired < plan.beats.length && plan.beats[fired].t <= now + 1e-4) {
        const beat = plan.beats[fired++];
        if (beat.kill) continue; // the kill lands below, with the detonation
        const sweep = tipVelocity.lengthSq() > 1e-8 ? tipVelocity.clone() : null;
        strikeBeat(stage, attacker, victim, victimArmy, beat, state, blow, kind, sweep);
      }
    },
  });

  try {
    await segment(0, plan.impact);
    attacker.setAirborne(false);
    if (!live()) return;
    if (travels) attacker.container.position.set(contactAt.x, to.y, contactAt.z);
    await landKill(stage, call, plan, state, ride, blow, segment, live, () => zoomTo(0, 0.45));
  } finally {
    // Cut short: nobody goes on bellowing over the next position.
    if (!stage.live()) for (const stop of voices) stop();
    ride?.abort();
    attacker.setAirborne(false);
  }
}

/** The killing contact, the death and the banishment. */
async function landKill(
  stage: DinoStage,
  call: DinoKillCall,
  plan: DinoKillPlan,
  state: VictimState,
  ride: HornRide | null,
  blow: THREE.Vector3,
  segment: (a: number, b: number) => Promise<void>,
  live: () => boolean,
  unzoom: () => void,
): Promise<void> {
  const { attacker, victim, to, strikeSquare, home } = call;
  const { tweens, effects, shake } = stage;
  const kind = attacker.kind;
  const look = LOOKS[kind];
  const victimArmy = stage.armyOf(victim);
  const victimSpot = state.home.clone();
  const hold = (duration: number) => tweens.to({ duration, onUpdate: () => {} });
  const killBeat = plan.beats.find((b) => b.kill)!;
  const impactAt = contactPoint(attacker, victim, killBeat.kind);
  // A documentary kill, not a spell: no fireball, sparks or flying stone. The
  // weight is the hit-stop, the lens kick, the thud, blood and dust; whatever
  // the victim's own army death brings (a robot's sparks, a Templar's dust,
  // the wizard hellmouth) still plays in banish.
  const weight = Math.min(2.2, 0.7 + 0.35 * look.power);
  stage.freeze(Math.min(0.15, 0.05 + 0.04 * weight));
  shake.punch(impactAt.clone().sub(stage.camera.position).normalize(), 0.045 * weight, 1.4 * weight);
  shake.add(Math.min(0.9, 0.4 * look.power));
  audio.impactBoom({ pan: stage.pan(impactAt), volume: Math.min(0.55, 0.25 + 0.12 * weight), weight: Math.min(0.6, weight / 2.2), timbre: "earth" });
  audio.play("capture", Math.min(1, 0.7 * look.power));
  const struck = contactCue(kind, killBeat);
  if (struck) audio.cue(struck, { pan: stage.pan(impactAt) });
  const { gore, spark } = goreFor(victimArmy);
  effects.spawnBurst(impactAt, gore, 26, { speed: 2.2, life: 0.65, gravity: 6, size: 0.06, radius: 0.08 });
  if (spark) effects.spawnBurst(impactAt, spark, 14, { speed: 2.6, life: 0.3, size: 0.04 });
  stage.bleed(victimSpot.clone().setY(BOARD_TOP), blow, victimArmy);
  kickDust(stage, victimSpot, 0.5 + 0.2 * look.power, blow);
  if (kind === "k" || kind === "r") audio.groundSlam({ pan: stage.pan(victimSpot), volume: Math.min(0.4, look.power * 0.22) });

  let fall: Promise<void> | null = null;
  let end = plan.impact;
  if (ride) {
    // Impaled: the body rides the horns up to the release, then is thrown clear; it dies in the air.
    state.wound(0.9);
    end = Math.max(plan.impact, ride.release);
    await segment(plan.impact, end);
    if (!live()) return;
    await ride.finish(() => {
      fall = slayOnSquare(stage, victim, blow, victimSpot);
    });
  } else {
    // Back upright and onto its square for the fall, so its blood stays on the tile top.
    await state.release(tweens);
  }
  fall ??= slayOnSquare(stage, victim, blow, victimSpot);
  // The body coming down: a heavy thud and dust rolling off it.
  void hold(Math.min(0.55, victim.displayedHeight * 0.4)).then(() => {
    if (!victim.container.parent || stage.disposed()) return;
    audio.bodyFall(Math.min(0.55, 0.25 + 0.17 * victim.displayedHeight));
    kickDust(stage, victim.container.position, 0.45 + 0.25 * Math.min(1.4, victim.displayedHeight), blow);
  });
  const recovery = Math.min(0.45, Math.max(0, plan.duration - end));
  const wizardFall = victimArmy === "wizards" && victim.hasAnimations;
  if (wizardFall) await fall;
  else await Promise.all([fall, hold(recovery)]);
  unzoom();

  // The victim's army death and banishment, then the last step onto the square.
  // The dinosaur holds its ground until the body is gone: it never walks onto
  // a square where the victim is still dying, crumbling or burning away.
  await (victimArmy === "dinosaurs" && victim.hasAnimations ? carcass(stage, victim, blow) : stage.banish(victim, blow));
  if (stage.disposed() || !attacker.container.parent) return;
  const here = attacker.container.position.clone();
  const goal = home ?? to;
  if (here.distanceTo(goal) > 0.04) await tread(stage, attacker, here, goal, 1.5, 0.6, stage.glide(attacker, here, goal, false, 1.5));
  audio.play("place", 0.5);
}

/**
 * A dinosaur killed by a dinosaur does not burn away (the army death's glowing
 * dissolve): the carcass lies a moment, then crumbles from the ground up into
 * the dust rolling over it. It is the same dissolve with its ember glow put
 * out, so no new shader program is needed (a fade would compile one per
 * material on the first kill).
 */
async function carcass(stage: DinoStage, victim: PieceView, blow: THREE.Vector3): Promise<void> {
  const { tweens } = stage;
  await tweens.to({ duration: 0.35, onUpdate: () => {} });
  if (!victim.container.parent || stage.disposed()) return;
  victim.dissolveUniforms.uDissolveEmber.value.setRGB(0, 0, 0);
  kickDust(stage, victim.container.position, 0.6, blow);
  audio.cue("dinosaurs/carcass-dust", { pan: stage.pan(victim.container.position), duration: 1.15, weight: Math.min(1, 0.35 * victim.displayedHeight) });
  let puffs = 0;
  try {
    await tweens.to({
      duration: 0.95,
      easing: Ease.linear,
      onUpdate: (t) => {
        if (!victim.container.parent) return;
        victim.setDissolve(THREE.MathUtils.smoothstep(t, 0.05, 1));
        // Dust keeps rising off it as it goes.
        if (t > 0.35 * (puffs + 1) && puffs < 2) {
          puffs++;
          kickDust(stage, victim.container.position, 0.4, blow);
        }
      },
    });
  } finally {
    if (victim.container.parent) {
      victim.visual.visible = false;
      victim.setAirborne(true);
    }
  }
}

/**
 * `slay` stains the floor where the body stands. A body knocked aside or
 * thrown would stain the tile edge and spill over the bevel, so the death is
 * started with the figure briefly set back on its square (synchronous: no
 * frame is drawn in between) and then returned to where it really is.
 */
function slayOnSquare(stage: DinoStage, victim: PieceView, blow: THREE.Vector3, spot: THREE.Vector3): Promise<void> {
  const real = victim.container.position.clone();
  victim.container.position.set(spot.x, real.y, spot.z);
  const fall = stage.slay(victim, blow);
  victim.container.position.copy(real);
  return fall;
}

/** Dust kicked up off the stone (a blow, a landing, a body coming down). */
function kickDust(stage: DinoStage, at: THREE.Vector3, amount: number, drift?: THREE.Vector3): void {
  const floor = at.clone().setY(BOARD_TOP + 0.08);
  stage.effects.spawnSmoke(floor, {
    count: Math.max(3, Math.round(stage.particles * 0.18 * amount)), radius: 0.32 * amount + 0.1, scale: 0.5 * amount + 0.2,
    growth: 2.6, life: 1.1, speed: 1.3, rise: 0.12, color: 0x9c8f7d, opacity: 0.48,
    drift: drift ? drift.clone().setY(0).multiplyScalar(0.5) : undefined,
  });
}

/** Where a blow of this kind meets the victim: the jaw, the horns, the claws, the tail tip. */
function contactPoint(attacker: PieceView, victim: PieceView, kind: DinoBeatKind): THREE.Vector3 {
  const chest = chestOf(victim);
  const near = (names: string[]) => {
    let best: THREE.Vector3 | null = null;
    for (const name of names) {
      const p = bonePoint(attacker, name);
      if (p && (!best || p.distanceToSquared(chest) < best.distanceToSquared(chest))) best = p;
    }
    return best;
  };
  const at =
    kind === "bite" ? near(["Jaw", "Head"])
      : kind === "horn" || kind === "toss" || kind === "peck" ? near(["Head"])
        : kind === "tail" ? near(["Tail7"])
          : kind === "kick" ? near(["ToeL", "ToeR"])
            : kind === "claw" ? near(["HandL", "HandR", "ToeL", "ToeR"])
              : null;
  // Never far from the body: a contact read off a bone that missed lands on the chest.
  if (!at || at.distanceTo(chest) > TILE * 0.7) return chest;
  return at.lerp(chest, 0.35);
}

/** One earlier contact of the combo and the victim's reaction to it. */
function strikeBeat(
  stage: DinoStage,
  attacker: PieceView,
  victim: PieceView,
  army: Army | undefined,
  beat: DinoBeat,
  state: VictimState,
  blow: THREE.Vector3,
  kind: PieceKind,
  sweep: THREE.Vector3 | null,
): void {
  const { effects, tweens, shake } = stage;
  const at = contactPoint(attacker, victim, beat.kind);
  const pan = stage.pan(at);
  const { gore, spark } = goreFor(army);
  const struck = contactCue(kind, beat);
  if (struck) audio.cue(struck, { pan });
  if (beat.kind === "land") {
    // Touching down: dust thrown out round the feet.
    kickDust(stage, attacker.container.position, 0.45);
    if (kind !== "p") audio.groundSlam({ pan, volume: 0.2 });
    shake.add(0.12);
    return;
  }
  if (beat.kind === "pin") return; // the pin window itself is driven by the plan
  if (beat.kind === "toss") return; // the throw is the horn ride's release
  // Organic only: blood (DINO_BLOOD's red on a dinosaur), dust off a tail blow,
  // and only a robot's own sparks; no glowing slashes or embers.
  victim.takeHit(beat.kind === "tail" ? 0.8 : 0.6);
  if (beat.kind === "tail") kickDust(stage, state.home, 0.35, blow);
  else {
    effects.spawnBurst(at, gore, 16, { speed: 1.7, life: 0.5, gravity: 6, size: 0.05, radius: 0.06 });
    if (beat.kind === "bite" || beat.kind === "horn") stage.bleed(state.home.clone().setY(BOARD_TOP), blow, army);
  }
  if (spark) effects.spawnBurst(at, spark, 10, { speed: 2.6, life: 0.25, size: 0.04 });
  audio.impactBoom({ pan, volume: beat.kind === "tail" ? 0.45 : 0.2, weight: beat.kind === "tail" ? 0.6 : 0.25, timbre: "earth" });
  if (!struck) audio.play("capture", 0.3);
  shake.add(beat.kind === "tail" ? 0.28 : 0.12);
  stage.freeze(beat.kind === "tail" ? 0.06 : 0.035);
  if (beat.kind === "tail") state.knock(tweens, tailSweep(attacker, victim, blow, sweep));
  else if (beat.kind === "bite") state.jerk(tweens, -0.05, 0.2);
  else if (beat.kind === "horn") state.jerk(tweens, kind === "r" ? 0.06 : 0.04, 0.32);
  else state.jerk(tweens, beat.kind === "kick" ? 0.07 : 0.04, beat.kind === "kick" ? 0.26 : 0.18);
}

/**
 * Which way a tail blow throws the body: sideways, the way the tail tip was
 * travelling (`sweep`, its last frame's motion), else away from the side the
 * tip is on.
 */
function tailSweep(attacker: PieceView, victim: PieceView, blow: THREE.Vector3, sweep: THREE.Vector3 | null): THREE.Vector3 {
  const across = new THREE.Vector3().crossVectors(UP, blow).normalize();
  if (sweep) {
    const side = sweep.setY(0).dot(across);
    if (Math.abs(side) > 1e-5) return side > 0 ? across : across.negate();
  }
  const tipAt = bonePoint(attacker, "Tail7");
  if (!tipAt) return across;
  // The tip arrives from one side and carries on through: the body goes away from that side.
  const side = tipAt.sub(victim.container.position).setY(0).dot(across);
  return side > 0 ? across.negate() : across;
}

/**
 * The victim's body under the combo: knocked aside, jerked, pinned, then put
 * back upright for its own death. Offsets are kept small and bounded so the
 * death effects (portals, dust) still open on its square.
 */
class VictimState {
  private shove = new THREE.Vector3();
  private lean = 0;
  private leanAxis = new THREE.Vector3(1, 0, 0);
  private readonly base: THREE.Vector3;
  private token = 0;

  constructor(private readonly victim: PieceView, private readonly blow: THREE.Vector3, private readonly across: THREE.Vector3) {
    this.base = victim.container.position.clone();
  }

  /** Where the body stood before the combo: its square. */
  get home(): THREE.Vector3 {
    return this.base;
  }

  private apply(): void {
    if (this.shove.length() > TILE * 0.18) this.shove.setLength(TILE * 0.18);
    this.victim.container.position.set(this.base.x + this.shove.x, this.base.y, this.base.z + this.shove.z);
    tip(this.victim, this.leanAxis, this.lean);
  }

  /** A tail blow: thrown sideways along `toward`, staggering, left leaning to that side. */
  knock(tweens: TweenManager, toward: THREE.Vector3): void {
    const token = ++this.token;
    const from = this.shove.clone();
    const target = from.clone().addScaledVector(toward, TILE * 0.16);
    // Leaning away from the blow: the top goes the way the body was hit.
    const axis = new THREE.Vector3().crossVectors(UP, toward).normalize();
    this.leanAxis.copy(axis);
    const lean0 = this.lean;
    void tweens.to({
      duration: 0.42,
      easing: Ease.linear,
      onUpdate: (t) => {
        if (token !== this.token) return;
        this.shove.lerpVectors(from, target, Ease.outCubic(Math.min(1, t * 1.6)));
        // Rocks over to 0.34 rad, then catches itself at 0.14.
        this.lean = lean0 + (t < 0.35 ? (0.34 - lean0) * Ease.outCubic(t / 0.35) : 0.34 + (0.14 - 0.34) * Ease.inOutCubic((t - 0.35) / 0.65));
        this.apply();
      },
    });
  }

  /** A jab: knocked back along the blow by `push` tiles (negative pulls it in), and back to a lean. */
  jerk(tweens: TweenManager, push: number, duration: number): void {
    const token = ++this.token;
    const from = this.shove.clone();
    const target = from.clone().addScaledVector(this.blow, TILE * push);
    const axis = this.across.clone();
    const lean0 = this.leanAxis.equals(axis) ? this.lean : 0;
    this.leanAxis.copy(axis);
    void tweens.to({
      duration,
      easing: Ease.linear,
      onUpdate: (t) => {
        if (token !== this.token) return;
        this.shove.lerpVectors(from, target, Ease.outCubic(t));
        this.lean = lean0 + Math.sign(push || 1) * 0.22 * Math.sin(Math.PI * t) * (1 - t * 0.4);
        this.apply();
      },
    });
  }

  /** Pressed down under the attacker for `duration`: rocked back, squashed. */
  pin(tweens: TweenManager, duration: number): void {
    const token = ++this.token;
    this.leanAxis.copy(this.across);
    const lean0 = this.lean;
    void tweens.to({
      duration: Math.max(0.12, duration),
      easing: Ease.linear,
      onUpdate: (t) => {
        if (token !== this.token) return;
        const k = Ease.outCubic(Math.min(1, t * 3));
        this.lean = THREE.MathUtils.lerp(lean0, 0.5, k) + 0.04 * Math.sin(t * 40) * (1 - t);
        this.victim.setSquash(0.55 * k);
        this.apply();
      },
    });
  }

  /** A deep wound that holds the body (the impalement): no more stagger. */
  wound(strength: number): void {
    this.token++;
    this.victim.takeHit(strength);
  }

  /** Back upright, unsquashed and drawn back over its square for the death clip. */
  release(tweens: TweenManager): Promise<void> {
    const token = ++this.token;
    const lean0 = this.lean;
    const shove0 = this.shove.clone();
    return tweens.to({
      duration: 0.16,
      easing: Ease.outCubic,
      onUpdate: (t) => {
        if (token !== this.token) return;
        this.lean = lean0 * (1 - t);
        this.shove.copy(shove0).multiplyScalar(1 - t);
        this.victim.setSquash(0);
        this.apply();
      },
    });
  }
}

/**
 * The impalement: from `lift.from` the victim's root rides the horn bone's
 * world transform (a pose hook, so it reads the bone after the mixer), up to
 * `release`; then it is flung clear on an arc, turning over once, and lands in
 * a cloud of dust. A synthetic lift (no authored one) adds the rise itself.
 */
class HornRide {
  private readonly bone: THREE.Object3D | null;
  private readonly rel = new THREE.Matrix4();
  private readonly m = new THREE.Matrix4();
  private readonly pos = new THREE.Vector3();
  private readonly quat = new THREE.Quaternion();
  private readonly scl = new THREE.Vector3();
  private hook: PoseHook | null = null;
  private now = 0;
  private started = false;
  private readonly spot: THREE.Vector3;

  constructor(
    private readonly stage: DinoStage,
    private readonly attacker: PieceView,
    private readonly victim: PieceView,
    private readonly lift: NonNullable<DinoKillPlan["lift"]>,
  ) {
    this.bone = findBone(attacker.visual, lift.bone) ?? findBone(attacker.visual, "Head");
    this.spot = victim.container.position.clone();
  }

  /** When the body is taken up on the horns, and when it is thrown (playing seconds). */
  get from(): number {
    return this.lift.from;
  }

  get release(): number {
    return this.lift.release;
  }

  /** Called with the combo's playing time every tick. */
  update(now: number): void {
    this.now = now;
    if (this.started || now < this.lift.from || !this.bone) return;
    this.started = true;
    this.bone.updateWorldMatrix(true, false);
    this.victim.container.updateMatrixWorld(true);
    this.rel.copy(this.bone.matrixWorld).invert().multiply(this.victim.container.matrixWorld);
    this.victim.setAirborne(true);
    this.hook = () => this.follow();
    this.stage.hooks.add(this.hook);
  }

  private follow(): void {
    if (!this.bone || !this.stage.live()) return;
    this.bone.updateWorldMatrix(true, false);
    this.m.multiplyMatrices(this.bone.matrixWorld, this.rel);
    this.m.decompose(this.pos, this.quat, this.scl);
    if (this.lift.synthetic) {
      // The attack clip does not raise the head: the horns heave the body up themselves.
      const k = THREE.MathUtils.smoothstep(this.now, this.lift.from, this.lift.to);
      this.pos.y += TILE * 0.42 * k;
      this.quat.premultiply(new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3().crossVectors(UP, this.pos.clone().sub(this.attacker.container.position).setY(0).normalize()), -0.5 * k));
    }
    this.pos.y = Math.max(BOARD_TOP, this.pos.y);
    this.victim.container.position.copy(this.pos);
    this.victim.container.quaternion.copy(this.quat);
  }

  private stop(): void {
    if (this.hook) this.stage.hooks.delete(this.hook);
    this.hook = null;
  }

  abort(): void {
    this.stop();
  }

  /**
   * The throw. `onRelease` starts the death (the body goes limp in the air);
   * resolves once it has landed.
   */
  async finish(onRelease: () => void): Promise<void> {
    const { tweens, effects, shake } = this.stage;
    if (!this.started) this.update(this.lift.from);
    this.stop();
    const start = this.victim.container.position.clone();
    const q0 = this.victim.container.quaternion.clone();
    // Thrown up and over the shoulder: away along the charge and off to one side.
    const ahead = this.spot.clone().sub(this.attacker.container.position).setY(0);
    if (ahead.lengthSq() < 1e-6) ahead.set(0, 0, 1);
    ahead.normalize();
    const side = new THREE.Vector3().crossVectors(UP, ahead).normalize();
    // It comes down still on its own square (the death effects and the blood belong on that tile).
    const land = this.spot.clone().addScaledVector(ahead, TILE * 0.12).addScaledVector(side, TILE * 0.2);
    land.y = BOARD_TOP;
    const apex = Math.max(start.y, BOARD_TOP) + TILE * 0.55;
    const spinAxis = ahead.clone();
    const spin = new THREE.Quaternion();
    const settled = new THREE.Quaternion();
    const flight = 0.52;
    audio.cue("dinosaurs/r-toss", { pan: this.stage.pan(start), duration: flight });
    onRelease();
    if (!this.stage.live()) return;
    await tweens.to({
      duration: flight,
      easing: Ease.linear,
      onUpdate: (t) => {
        if (!this.stage.live() || !this.victim.container.parent) return;
        const p = this.victim.container.position;
        p.lerpVectors(start, land, t);
        // A parabola through the apex: up off the horns, down onto the stone.
        const h0 = start.y, h1 = land.y;
        p.y = (1 - t) * (1 - t) * h0 + 2 * (1 - t) * t * (2 * apex - (h0 + h1) / 2) + t * t * h1;
        // One full turn about the line of the throw, easing back to upright for the landing.
        spin.setFromAxisAngle(spinAxis, 2 * Math.PI * Ease.inOutCubic(t));
        settled.slerpQuaternions(q0, new THREE.Quaternion(), Ease.inOutCubic(t));
        this.victim.container.quaternion.copy(spin).multiply(settled);
      },
    });
    if (!this.stage.live() || !this.victim.container.parent) return;
    this.victim.container.position.copy(land);
    this.victim.container.quaternion.identity();
    this.victim.setAirborne(false);
    // The body hits the floor.
    effects.spawnSmoke(land.clone().setY(BOARD_TOP + 0.1), {
      count: Math.max(4, Math.round(this.stage.particles * 0.25)), radius: 0.4, scale: 0.6, growth: 2.6, life: 1.1,
      speed: 1.6, rise: 0.12, color: 0x9c8f7d, opacity: 0.5,
    });
    audio.groundSlam({ pan: this.stage.pan(land), volume: 0.3 });
    audio.bodyFall(0.6);
    shake.add(0.3);
  }
}

/**
 * The victim's counter: its own strike (or a cast: a small fireball from the
 * wizards, a burst of tracer fire from the robots) lands on the dinosaur, which
 * flinches and bleeds a little but stands.
 */
async function fightBack(
  stage: DinoStage,
  attacker: PieceView,
  victim: PieceView,
  army: Army | undefined,
  blow: THREE.Vector3,
  live: () => boolean,
): Promise<void> {
  const { tweens } = stage;
  const hold = (duration: number) => tweens.to({ duration, onUpdate: () => {} });
  await stage.ensureClip(victim, "attack");
  if (!live()) return;
  const counter = victim.hasClip("attack") ? victim.playAttack() : null;
  const target = bonePoint(attacker, "Torso") ?? chestOf(attacker);
  if (target.distanceTo(chestOf(attacker)) > TILE) chestOf(attacker, target);
  const plan = fightBackPlan(counter);
  if (!counter || counter.duration <= 0) void lunge(tweens, victim, blow.clone().negate(), plan.contact);
  let landed = true;
  if (army === "wizards") {
    await hold(plan.contact);
    if (!live()) return;
    await stage.fireball(victim, target);
  } else if (army === "robots") {
    await hold(Math.max(0.1, plan.contact * 0.6));
    if (!live()) return;
    landed = await robotVolley(stage.scene, tweens, stage.effects, "p", victim.visual, victim.castOrigin(), target,
      (at) => audio.cue("robots/p-shot", { pan: stage.pan(at), volume: 0.8 }));
  } else {
    // A dinosaur has no blade to swing: its counter is heard as it lands.
    if (counter && counter.duration > 0 && army !== "dinosaurs") audio.bladeWhoosh({ pan: stage.pan(target), volume: 0.5, weight: 0.4, delay: Math.max(0, plan.contact - 0.18) });
    await hold(plan.contact);
  }
  if (!live()) return;
  if (landed) flinch(stage, attacker, army, blow, target, victim.kind);
  await hold(plan.answer - plan.contact);
}

/** The dinosaur takes the hit: bruised, rocked back a step, a spray of its blood and a spark of the weapon. */
function flinch(stage: DinoStage, attacker: PieceView, army: Army | undefined, blow: THREE.Vector3, at: THREE.Vector3, by: PieceKind): void {
  const { effects, tweens, shake } = stage;
  attacker.takeHit(0.75);
  effects.spawnBurst(at, 0x8c1c06, 14, { speed: 1.6, life: 0.5, gravity: 6, size: 0.05, radius: 0.05 });
  // The victim's own weapon throws its own light off the hide (steel, spell, tracer); a dinosaur's bite only bleeds.
  if (army !== "dinosaurs") effects.spawnBurst(at, counterSpark(army), 10, { speed: 2.4, life: 0.25, size: 0.04 });
  audio.impactBoom({ pan: stage.pan(at), volume: 0.42, weight: 0.3, timbre: army === "wizards" ? "arcane" : army === "robots" ? "machine" : army === "monsters" || army === "dinosaurs" ? "earth" : "steel" });
  const bitten = army === "dinosaurs" ? contactCue(by, { kind: FINISHER[by], kill: false }) : null;
  if (bitten) audio.cue(bitten, { pan: stage.pan(at), volume: 0.55 });
  else audio.play("capture", 0.3);
  shake.add(0.16);
  stage.freeze(0.04);
  const base = attacker.container.position.clone();
  const axis = new THREE.Vector3().crossVectors(UP, blow).normalize();
  // Shorter than the pause before the answer (fightBackPlan), so the combo never inherits it.
  void tweens.to({
    duration: 0.24,
    easing: Ease.linear,
    onUpdate: (t) => {
      if (!stage.live() || !attacker.container.parent) return;
      const kick = Math.sin(Math.PI * Math.sqrt(t)) * (1 - t);
      attacker.container.position.copy(base).addScaledVector(blow, -TILE * 0.07 * kick);
      // Rocked back: the top goes away from the victim.
      tip(attacker, axis, -0.12 * kick);
    },
  });
}

/** A figure with no strike clip still lunges at its killer. */
async function lunge(tweens: TweenManager, piece: PieceView, toward: THREE.Vector3, contact: number): Promise<void> {
  await tweens.to({
    duration: Math.max(0.2, contact + 0.2),
    easing: Ease.linear,
    onUpdate: (t) => {
      const k = Math.sin(Math.PI * Math.min(1, t));
      piece.runtime.position.x = toward.x * TILE * 0.12 * k;
      piece.runtime.position.z = toward.z * TILE * 0.12 * k;
    },
  });
  piece.runtime.position.x = piece.runtime.position.z = 0;
}
