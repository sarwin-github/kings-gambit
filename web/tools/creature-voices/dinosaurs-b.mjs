// Recipes for tools/bake-creatures.mjs, which explains the fields.
// Oviraptor: a rough two-note honk (misc_19), a bark for the nasal ring, and real animal throat under both notes:
// the hard T-Rex attack on the first, the pulsed alligator bellow, sped up to a rattle, on the second.
export default {
  roar: { loud: -11.5, fade: 0.55, end: 1, drive: 3, layers: [
    ["misc_19", 0.64, 1, 0],
    ["barking_01", 0.75, 0.6, 0],
    ["trex", 1.7, 0.5, 0, { from: 36.62, to: 37.2, hp: 300 }],
    ["misc_19", 0.55, 1, 0.34],
    ["trex", 2.2, 0.4, 0.33, { from: 5, to: 7, hp: 300 }],
    ["monster_10", 0.72, 0.5, 0.34],
  ] },
  // One long squawk that breaks, a second lower one, and a bellow rattling out.
  death: { loud: -11, fade: 0.8, end: 1.65, drive: 3, layers: [
    ["misc_19", 0.55, 1, 0],
    ["monster_10", 0.6, 0.8, 0],
    ["monster_17", 0.5, 0.5, 0, { lp: 4000 }],
    ["misc_19", 0.4, 1, 0.44],
    ["trex", 1.6, 0.35, 0.5, { from: 7, to: 9, hp: 300, lp: 2500 }],
  ] },
};
