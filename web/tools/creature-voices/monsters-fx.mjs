// Recipes for tools/bake-creatures.mjs, which explains the fields.
// Not voices: the flesh, weight and effort under the monsters' attacks, played by src/audio/sfx/monsters.ts.
export default {
  // The rook holding a boulder up: a bull alligator's pulses under a torn growl. Cut short at the release.
  strain: { loud: -12, fade: 1.1, end: 1.5, drive: 5, layers: [
    ["trex", 0.8, 1, 0, { from: 10.6, to: 12.4, hp: 70 }],
    ["grunt_05", 0.36, 0.9, 0, { hp: 90 }],
    ["roar_05", 0.42, 0.6, 0.05, { hp: 120 }],
  ] },
  // And letting go of it.
  throw: { loud: -11.5, fade: 0.22, end: 0.6, drive: 5, layers: [
    ["grunt_04", 0.48, 1, 0, { hp: 80 }],
    ["trex", 0.75, 0.9, 0, { from: 36.65, to: 37.4, hp: 80 }],
    ["attack_02", 0.6, 0.3, 0],
  ] },
  // The pawn prising up a slab: smaller, faster, more spit.
  lift: { loud: -12.5, fade: 0.55, end: 0.85, drive: 5, layers: [
    ["grunt_05", 0.58, 1, 0, { hp: 100 }],
    ["trex", 1.25, 0.8, 0, { from: 0.25, to: 1.4, hp: 110 }],
    ["monster_08", 0.7, 0.5, 0.04, { hp: 100 }],
  ] },
  // A great weight on a body: thud, crunch, and the wet give of it.
  crush: { loud: -10.5, fade: 0.22, end: 0.65, drive: 4, layers: [
    ["stomp_01", 1.1, 1, 0, { hp: 70 }],
    ["eat_02", 0.6, 0.9, 0, { hp: 90 }],
    ["attack_01", 0.35, 0.7, 0, { lp: 5000 }],
    ["slime_08", 0.5, 0.5, 0.05, { lp: 4000 }],
  ] },
  // Something driven through a body.
  gore: { loud: -11, fade: 0.2, end: 0.55, drive: 4, layers: [
    ["attack_01", 0.4, 1, 0, { hp: 120, lp: 6000 }],
    ["slime_04", 0.55, 0.9, 0, { hp: 120, lp: 5000 }],
    ["eat_02", 0.75, 0.8, 0, { hp: 100 }],
    ["slime_02", 0.55, 0.5, 0.08, { lp: 4500 }],
  ] },
  // Roots dragging over each other: thick, wet, and something breathing in it. Long enough for the drag.
  slither: { loud: -13, fade: 1.2, end: 1.8, drive: 4, layers: [
    ["slime_02", 0.32, 1, 0, { hp: 90, lp: 4000 }],
    ["slime_08", 0.3, 0.9, 0.35, { hp: 90, lp: 4000 }],
    ["slime_05", 0.3, 0.7, 0.6, { lp: 3500 }],
    ["trex", 0.6, 0.6, 0, { from: 4.4, to: 5.6, hp: 80, lp: 1800 }],
  ] },
  // What pushes up from under the floor: slow pulses, more felt than seen.
  growl: { loud: -13, fade: 0.8, end: 1.3, drive: 5, layers: [
    ["trex", 0.62, 1, 0, { from: 12.6, to: 13.6, hp: 70, lp: 2500 }],
    ["grunt_06", 0.4, 0.7, 0, { hp: 80 }],
    ["roar_05", 0.42, 0.6, 0, { hp: 160, lp: 3500 }],
  ] },
  // Stems whipping out of the ground.
  lash: { loud: -12.5, fade: 0.25, end: 0.6, drive: 4, layers: [
    ["attack_01", 0.3, 1, 0, { hp: 110, lp: 6000 }],
    ["slime_03", 0.4, 0.8, 0, { hp: 110, lp: 5000 }],
    ["misc_02", 0.6, 0.8, 0.02, { hp: 90 }],
  ] },
  // One point through the surface: short, dry, dull. Seven of them overlap.
  rip: { loud: -15, fade: 0.05, end: 0.24, drive: 3, layers: [
    ["attack_01", 0.55, 1, 0, { hp: 150, lp: 5000 }],
    ["stomp_01", 1.7, 0.8, 0, { hp: 110 }],
  ] },
};
