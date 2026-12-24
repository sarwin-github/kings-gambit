// Recipes for tools/bake-creatures.mjs, which explains the fields.
// The finned hunter: a torn rasp, a real animal's snarl run fast, and a wet rattle in the throat.
export default {
  cry: { loud: -10.5, fade: 0.65, end: 1.2, drive: 4, layers: [
    ["roar_03", 0.55, 1.3, 0, { lp: 5000 }],
    ["die_02", 0.4, 0.8, 0, { lp: 4500 }],
    ["trex", 1.3, 0.8, 0, { from: 0.4, to: 1.6 }],
    ["snore_02", 0.65, 1, 0, { lp: 5000 }],
  ] },
  // Snarls while the body fills, tears open at 1 s, then bubbles and a rattling breath.
  death: { loud: -10, fade: 1.55, end: 2.15, drive: 4, layers: [
    ["die_02", 0.42, 0.6, 0, { lp: 4500 }],
    ["trex", 1.02, 0.6, 0, { from: 0.4, to: 1.5 }],
    ["roar_03", 0.5, 2, 0.98, { from: 0.08, to: 0.32, lp: 5000 }],
    ["slime_04", 0.4, 1.4, 0.98, { lp: 4500 }],
    ["burble_02", 0.5, 0.9, 1.25, { lp: 4000 }],
    ["snore_02", 0.55, 0.45, 1.4, { lp: 3000 }],
  ] },
};
