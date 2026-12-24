// Recipes for tools/bake-creatures.mjs, which explains the fields.
// The winged queen: a shriek split in three over a growl. Every shriek is cut near 4 kHz so it never stings.
export default {
  cry: { loud: -10.5, fade: 0.85, end: 1.65, drive: 3, layers: [
    ["scream_01", 0.58, 1.2, 0, { hp: 350, lp: 4000 }],
    ["hurt_02", 0.36, 0.8, 0, { lp: 3500 }],
    ["trex", 0.95, 0.7, 0, { from: 43.45, to: 45 }],
    ["roar_06", 0.45, 1.5, 0],
  ] },
  // Shrieks while the body fills, tears open at 1 s, then bubbles and a last breath.
  death: { loud: -10, fade: 1.75, end: 2.5, drive: 3, layers: [
    ["scream_02", 0.68, 0.7, 0, { hp: 300, lp: 3800 }],
    ["trex", 1.3, 0.6, 0, { from: 43.4, to: 44.75 }],
    ["roar_04", 0.62, 0.5, 0],
    ["scream_01", 0.7, 1.9, 0.98, { from: 0.01, to: 0.4, lp: 3800 }],
    ["roar_06", 0.5, 1.5, 0.98, { from: 0.08, to: 0.36 }],
    ["burble_01", 0.55, 0.9, 1.25, { lp: 4000 }],
    ["breath_02", 0.3, 0.3, 1.6, { lp: 3000 }],
  ] },
};
