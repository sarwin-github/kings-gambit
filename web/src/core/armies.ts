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
  dinosaurs: {
    name: "Dinosaurs",
    hue: "#edac71",
    flame: 0xde8f46,
    attack: "Primal charge",
  },
  monsters: {
    name: "Monsters",
    hue: "#a3e776",
    flame: 0x8cef40,
    attack: "Seismic stomp",
  },
};
export const dinosaurSpecies = {
  p: "Microraptor", n: "Velociraptor", b: "Oviraptor",
  r: "Triceratops", q: "Young Carnotaurus", k: "Young T. rex",
};
export type Army = keyof typeof armies;
export type Lineup = Record<Faction, Army>;
export const initialLineup: Lineup = { w: "wizards", b: "monsters" };
