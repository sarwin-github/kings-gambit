// Recipes for tools/bake-creatures.mjs, which explains the fields.
export default {
  // One roar in two throats an octave apart, a torn edge on top, and spit bubbling in the chest.
  cry: { loud: -9.5, fade: 1.15, end: 2, drive: 4, layers: [
    ["roar_06", 0.46, 1, 0, { from: 0.07 }],
    ["roar_06", 0.23, 1, 0, { from: 0.07, hp: 60, lp: 900 }],
    ["monster_20", 0.5, 0.9, 0, { from: 0.1 }],
    ["die_02", 0.36, 0.45, 0, { hp: 250 }],
    ["burble_01", 0.5, 0.6, 0.1],
  ] },
  // The roar breaks off as the body tears open at 1.0 s; what is left drowns.
  death: { loud: -9.5, fade: 1.7, end: 2.8, drive: 4, layers: [
    ["roar_06", 0.42, 1, 0, { from: 0.08, to: 0.54 }],
    ["die_02", 0.36, 0.6, 0, { from: 0.02, to: 0.41, hp: 200 }],
    ["eat_01", 0.45, 1.7, 1],
    ["roar_02", 0.3, 1, 1, { from: 0.1, hp: 60 }],
    ["burble_01", 0.42, 1, 1.15],
  ] },
};
