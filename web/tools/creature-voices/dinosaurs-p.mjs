// Recipes for tools/bake-creatures.mjs, which explains the fields.
// Microraptor: a harsh double screech, bark then rasp, over the T-Rex snarl at more than twice its speed.
export default {
  roar: { loud: -12, fade: 0.36, end: 0.72, drive: 3, layers: [
    ["barking_02", 0.8, 1, 0],
    ["trex", 2.6, 0.6, 0, { from: 0.25, to: 1.5, lp: 6000 }],
    ["die_01", 0.8, 0.6, 0, { lp: 6000 }],
    ["misc_18", 0.95, 1.1, 0.17],
  ] },
  // A torn screech that falls (monster_17), then a lower, weaker rasp.
  death: { loud: -11.5, fade: 0.6, end: 1.2, drive: 3, layers: [
    ["misc_18", 0.85, 1, 0],
    ["die_01", 0.62, 0.8, 0, { lp: 6000 }],
    ["monster_17", 0.85, 0.7, 0, { lp: 5000 }],
    ["misc_18", 0.6, 1, 0.3],
    ["trex", 2.4, 0.5, 0.3, { from: 33.4, to: 35.2 }],
  ] },
};
