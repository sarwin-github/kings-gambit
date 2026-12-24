// Recipes for tools/bake-creatures.mjs, which explains the fields.
// The eyeless maw: two gulping bites of one rough throat, the second lower, with wet lips over them.
export default {
  cry: { loud: -11, fade: 0.6, end: 1.1, drive: 3, layers: [
    ["monster_08", 0.68, 1, 0],
    ["eat_02", 0.62, 1, 0],
    ["slime_08", 0.55, 0.9, 0.06],
    ["monster_08", 0.56, 1, 0.38],
    ["eat_02", 0.75, 1.1, 0.36],
  ] },
  // The body bursts at 1 s: the throat tears there and drowns in bubbles.
  death: { loud: -10, fade: 1.3, end: 2.05, drive: 2.6, layers: [
    ["monster_15", 0.6, 0.7, 0],
    ["eat_02", 0.6, 0.7, 0],
    ["monster_15", 0.74, 0.8, 0.5],
    ["roar_03", 0.75, 1.7, 0.99],
    ["burble_01", 0.7, 1.7, 1.06],
  ] },
};
