// Recipes for tools/bake-creatures.mjs, which explains the fields.
export default {
  // The scream at the end of the long roar, over a fifth down, on a creature roar, alligator pulses and a snarl; hiss for breath.
  roar: { loud: -9, fade: 1.35, end: 2.2, drive: 2.2, layers: [
    ["trex", 0.64, 1, 0, { from: 43.4, to: 45.2 }],
    ["roar_06", 0.42, 0.9, 0],
    ["trex", 0.7, 0.6, 0, { from: 8, to: 9.6 }],
    ["trex", 0.58, 0.7, 0, { from: 0.35, to: 1.45 }],
    ["monster_19", 0.55, 0.35, 0.02],
  ] },
  // All on the first instant: snarl, creature roar and the long roar's attack, with a rasp of teeth on top.
  snap: { loud: -10, fade: 0.42, end: 0.8, drive: 2.6, layers: [
    ["trex", 0.7, 0.9, 0, { from: 0.5, to: 1.4 }],
    ["roar_06", 0.5, 0.9, 0],
    ["trex", 0.85, 0.8, 0, { from: 37.1, to: 37.9 }],
    ["monster_11", 0.4, 0.8, 0, { hp: 400 }],
  ] },
  // The roar whose own pitch breaks down by octaves, then a moan and slow alligator pulses, wet at the end.
  death: { loud: -9, fade: 1.6, end: 2.9, drive: 2.2, layers: [
    ["trex", 0.7, 1, 0, { from: 27.4, to: 29.4 }],
    ["trex", 0.75, 0.9, 0, { from: 29.6, to: 31.2 }],
    ["trex", 0.55, 1, 0.75, { from: 23.2, to: 25.4 }],
    ["trex", 0.5, 0.8, 0.65, { from: 7.2, to: 9 }],
    ["burble_01", 0.35, 0.5, 1.2],
  ] },
};
