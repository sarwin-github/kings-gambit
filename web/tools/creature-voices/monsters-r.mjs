// Recipes for tools/bake-creatures.mjs, which explains the fields.
export default {
  // Two mouths: the same bellow twice, the second lower and a moment late, over one thick chest.
  cry: { loud: -10, fade: 0.95, end: 1.7, drive: 4, layers: [
    ["roar_02", 0.52, 1, 0, { from: 0.11, hp: 90 }],
    ["roar_02", 0.4, 0.8, 0.07, { from: 0.11, hp: 90 }],
    ["monster_07", 0.44, 0.9, 0, { from: 0.34 }],
    ["grunt_04", 0.33, 1, 0, { hp: 200 }],
  ] },
  // The bellow breaks off as the body tears open at 1.0 s; what is left gurgles.
  death: { loud: -10, fade: 1.45, end: 2.4, drive: 4, layers: [
    ["monster_07", 0.42, 1, 0, { from: 0.36, to: 0.8 }],
    ["grunt_04", 0.36, 1, 0, { from: 0.03, to: 0.4, hp: 150 }],
    ["slime_03", 0.38, 1.7, 1],
    ["roar_02", 0.32, 0.9, 1, { from: 0.1, hp: 60 }],
    ["burble_02", 0.4, 1, 1.12],
  ] },
};
