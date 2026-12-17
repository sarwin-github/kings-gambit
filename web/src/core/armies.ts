import type { Faction } from "./types";

export const armies = {
  wizards: {
    name: "Wizards",
    hue: "#c09aff",
    flame: 0xa25aff,
    attack: "Arcane volley",
  },
  robots: {
    name: "Robots",
    hue: "#60e8ff",
    flame: 0x00deff,
    attack: "Plasma burst",
  },
  templars: {
    name: "Templar Knights",
    hue: "#ffce78",
    flame: 0xffb72e,
    attack: "Sunlit slash",
  },
  monsters: {
    name: "Monsters",
    hue: "#a3e776",
    flame: 0x8cef40,
    attack: "Seismic stomp",
  },
};
export type Army = keyof typeof armies;
export type Lineup = Record<Faction, Army>;
export const initialLineup: Lineup = { w: "wizards", b: "monsters" };
