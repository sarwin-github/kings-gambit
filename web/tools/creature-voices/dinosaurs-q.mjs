// Recipes for tools/bake-creatures.mjs, which explains the fields.
export default {
  // The scream inside the T. rex take, sped up so it crests at 0.7 s, over alligator pulses.
  roar: { loud: -10, fade: 1.1, end: 1.8, drive: 4, layers: [
    ["trex", 1.5, 1, 0, { from: 42.9, to: 45.6 }],
    ["monster_08", 0.5, 1, 0],
    ["hurt_03", 0.45, 0.6, 0.02],
    ["scream_01", 0.48, 0.6, 0],
    ["trex", 1.5, 0.8, 0, { from: 4.5, to: 7.1 }],
  ] },
  snap: { loud: -11, fade: 0.36, end: 0.7, drive: 4.5, layers: [
    ["roar_03", 0.8, 1, 0],
    ["monster_08", 0.65, 0.9, 0],
    ["trex", 1.6, 0.8, 0, { from: 36.75, to: 37.8, hp: 110 }],
    ["hurt_03", 0.75, 0.4, 0],
  ] },
  // A scream that cracks downward by 0.7 s, then a last growl and a horse snort as the breath leaving.
  death: { loud: -10, fade: 1.2, end: 2.5, drive: 3.5, layers: [
    ["scream_02", 0.68, 1, 0],
    ["monster_13", 0.42, 0.7, 0],
    ["trex", 1.3, 1, 0, { from: 33.4, to: 34.9 }],
    ["monster_08", 0.38, 0.5, 0.85],
    ["small", 0.42, 0.6, 0.9, { from: 0.02, to: 0.55 }],
  ] },
};
