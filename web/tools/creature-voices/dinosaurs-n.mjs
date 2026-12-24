// Recipes for tools/bake-creatures.mjs, which explains the fields.
// Velociraptor: the scream in trex.mp3, sped up, gives the pitch, monster_17 the falling rasp, and a snore,
// a dry 28 Hz flutter, the rattle that follows. Low drive keeps the rattle's gaps open.
export default {
  roar: { loud: -11, fade: 0.42, end: 1, drive: 2.2, layers: [
    ["monster_17", 0.72, 0.9, 0],
    ["trex", 1.8, 0.9, 0, { from: 43.55, to: 44.6, hp: 250 }],
    ["monster_08", 0.95, 1, 0],
    ["roar_04", 1.35, 0.35, 0, { hp: 150 }],
    ["snore", 0.95, 1.1, 0.24, { hp: 350 }],
  ] },
  snap: { loud: -11, fade: 0.14, end: 0.45, drive: 2.2, layers: [
    ["hurt_03", 1.1, 0.5, 0],
    ["monster_11", 0.7, 1, 0],
    ["roar_03", 1.3, 0.8, 0],
    ["snore", 1.3, 0.6, 0.08, { hp: 350 }],
  ] },
  death: { loud: -10.5, fade: 0.85, end: 1.7, drive: 2.2, layers: [
    ["monster_17", 0.52, 1, 0],
    ["trex", 1.6, 0.9, 0, { from: 43.9, to: 45.4, hp: 200 }],
    ["monster_08", 0.65, 0.8, 0],
    ["snore", 0.45, 1.1, 0.62, { hp: 250 }],
    ["slime_02", 0.55, 0.5, 0.7, { hp: 200 }],
  ] },
};
