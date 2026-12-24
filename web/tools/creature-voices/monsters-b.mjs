// Recipes for tools/bake-creatures.mjs, which explains the fields.
// The stag-skull shaman: elk moans a tritone apart, wind through bone, a dry rattle.
export default {
  cry: { loud: -10.5, fade: 1.05, end: 1.75, drive: 2, layers: [
    ["trex", 0.86, 0.8, 0, { from: 26.75, to: 28.35 }],
    ["trex", 0.61, 0.8, 0, { from: 26.75, to: 27.8 }],
    ["monster_17", 0.42, 0.7, 0, { lp: 4500 }],
    ["snore_02", 0.45, 1.4, 0.45],
    ["monster_10", 0.4, 1.3, 0.45],
  ] },
  // The body bursts at 1 s: the screech tears there, the rattle and bubbles leak out after it.
  death: { loud: -10, fade: 1.45, end: 2.45, drive: 2.2, layers: [
    ["trex", 1.2, 0.7, 0, { from: 27, to: 28.17 }],
    ["trex", 0.85, 0.7, 0, { from: 27.1, to: 27.93 }],
    ["die_02", 0.5, 2, 1],
    ["snore_02", 0.55, 1.6, 1.1],
    ["burble_01", 0.55, 1.4, 1.1],
  ] },
};
