import type { Cue } from "./kit";
import { DINOSAURS_ATTACKS } from "./dinosaurs";
import { DINO_DEATHS } from "./dinoVoices";
import { MONSTERS_ATTACKS } from "./monsters";
import { MONSTER_DEATHS } from "./monsterVoices";
import { ROBOTS_ATTACKS } from "./robots";
import { ROBOT_DEATHS } from "./robotVoices";
import { TEMPLARS_ATTACKS } from "./templars";
import { WIZARDS_ATTACKS } from "./wizards";

export { loadCreatures } from "./creatures";

const ATTACKS = {
  wizards: WIZARDS_ATTACKS,
  robots: ROBOTS_ATTACKS,
  templars: TEMPLARS_ATTACKS,
  monsters: MONSTERS_ATTACKS,
  dinosaurs: DINOSAURS_ATTACKS,
};

type Keys<A extends keyof typeof ATTACKS> = `${A}/${Extract<keyof (typeof ATTACKS)[A], string>}`;
/** "<army>/<rank>-<moment>", checked by the compiler. */
export type AttackCue = { [A in keyof typeof ATTACKS]: Keys<A> }[keyof typeof ATTACKS];

/** Armies that die in their own voice. The human armies keep their recorded cries. */
export const DEATH_VOICES = { robots: ROBOT_DEATHS, monsters: MONSTER_DEATHS, dinosaurs: DINO_DEATHS } as const;

/** Every cue by name: attacks as "army/rank-moment", deaths as "army/death-rank". */
export const CUES: ReadonlyMap<string, Cue> = new Map<string, Cue>([
  ...Object.entries(ATTACKS).flatMap(([army, cues]) =>
    Object.entries(cues as Record<string, Cue>).map(([name, cue]): [string, Cue] => [`${army}/${name}`, cue])),
  ...Object.entries(DEATH_VOICES).flatMap(([army, cues]) =>
    Object.entries(cues).map(([rank, cue]): [string, Cue] => [`${army}/death-${rank}`, cue])),
]);
