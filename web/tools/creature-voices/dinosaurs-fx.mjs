// Recipes for tools/bake-creatures.mjs, which explains the fields. The bodies of the dinosaurs' blows, not their voices:
// jaws, flesh and feet from eating, slime and stomp recordings slowed to the size of the animal. src/audio/sfx/dinosaurs.ts
// adds the sharp first edge and the debris, and plays each at the speed of its rank.
export default {
  // Jaws shut on a body: the skull's knock, bone and meat.
  jaws: { loud: -12, fade: 0.2, end: 0.55, drive: 3, layers: [
    ["eat_02", 0.55, 1, 0, { hp: 90 }],
    ["stomp_01", 1.7, 0.9, 0],
    ["eat_01", 0.42, 0.7, 0, { lp: 5000 }],
    ["attack_01", 0.4, 0.7, 0, { lp: 4500 }],
  ] },
  // Meat pulled about in the teeth.
  gore: { loud: -13, fade: 0.4, end: 0.75, drive: 2.5, layers: [
    ["slime_02", 0.42, 1, 0, { hp: 120, lp: 5000 }],
    ["slime_08", 0.5, 0.8, 0.04, { lp: 5000 }],
    ["eat_01", 0.45, 0.6, 0.08, { lp: 5500 }],
    ["eat_02", 0.6, 0.6, 0.02],
  ] },
  // Tonnes of muscle against a body.
  slam: { loud: -12, fade: 0.12, end: 0.5, drive: 3, layers: [
    ["stomp_01", 1.25, 1, 0],
    ["stomp_01", 2.6, 0.8, 0.004],
    ["misc_15", 0.45, 0.7, 0, { lp: 3500 }],
    ["attack_05", 0.35, 0.6, 0, { lp: 4000 }],
  ] },
  // A foot of the same weight on earth.
  foot: { loud: -16, fade: 0.1, end: 0.42, drive: 2.2, layers: [
    ["stomp_01", 1.1, 1, 0],
    ["stomp_01", 2.3, 0.6, 0.006],
    ["attack_01", 0.35, 0.35, 0, { lp: 2200 }],
  ] },
  // Talons through hide.
  claw: { loud: -13, fade: 0.1, end: 0.34, drive: 3, layers: [
    ["slime_04", 0.62, 0.9, 0, { hp: 150, lp: 6500 }],
    ["eat_01", 0.7, 0.8, 0, { lp: 7000 }],
    ["spit_03", 0.5, 0.8, 0, { lp: 5000 }],
    ["misc_15", 0.7, 0.6, 0],
  ] },
};
