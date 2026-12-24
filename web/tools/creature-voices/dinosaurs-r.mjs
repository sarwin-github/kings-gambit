// Recipes for tools/bake-creatures.mjs, which explains the fields.
// Triceratops: a huge herbivore, so a bull's bellow and horse snorts, no predator's scream.
export default {
  // A short blast through the nose, and the bellow is at full power by 0.2 s: the horns land, and cut it, at 0.85 s.
  roar: { loud: -10, fade: 1, end: 1.7, drive: 3.5, layers: [
    ["nose", 0.85, 1, 0, { from: 0.01, to: 0.2, lp: 7000 }],
    ["small", 0.8, 0.8, 0, { from: 0.03, to: 0.2, lp: 7000 }],
    ["monster_06", 0.62, 1, 0.13],
    ["howl", 0.45, 0.5, 0.15],
    ["monster_12", 0.45, 0.7, 0.13],
    ["trex", 1, 0.8, 0.14, { from: 20.1, to: 21.6, hp: 200 }],
  ] },
  // The bellow sinks for 1.2 s, then three snorts, each slower and weaker.
  death: { loud: -10, fade: 1.6, end: 2.6, drive: 3, layers: [
    ["monster_20", 0.62, 1, 0],
    ["howl", 0.4, 0.7, 0],
    ["trex", 0.95, 0.6, 0, { from: 20.6, to: 21.85, hp: 150 }],
    ["monster_09", 0.6, 0.6, 0],
    ["nose", 0.62, 0.9, 1.32],
    ["small", 0.55, 0.4, 1.32, { from: 1.12, to: 1.3, lp: 4500 }],
    ["nose", 0.52, 0.75, 1.74],
    ["nose", 0.46, 0.7, 2.14],
  ] },
};
