import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  FINISHER, MAX_BEATS, MAX_COMBO_S, contactCue, dinoSounds, fightBackPlan, findBone, heavySteps, planDinoKill, readKillData, rigScale,
} from "./dinoKills";
import { CUES } from "../audio/sfx";
import { BEAT_CEILING, FIGHT_BACK_TAIL, specForCapture } from "../core/combatMachine";
import type { MoveEvent, PieceKind } from "../core/types";

const KINDS: PieceKind[] = ["p", "n", "b", "r", "q", "k"];

describe("dinosaur kill plan", () => {
  it("falls back to the attack clip with one finishing beat when there is no kill clip", () => {
    for (const kind of KINDS) {
      const plan = planDinoKill(kind, null, { duration: 1.2, impact: 0.6 });
      expect(plan.source).toBe("attack");
      expect(plan.impact).toBeCloseTo(0.6);
      expect(plan.beats).toEqual([{ t: 0.6, kind: FINISHER[kind], kill: true }]);
      // The rook still impales and throws, on a lift of its own making.
      if (kind === "r") expect(plan.lift).toMatchObject({ from: 0.6, synthetic: true });
      else expect(plan.lift).toBeNull();
    }
  });

  it("keeps an attack clip's earlier blows as lead hits", () => {
    const plan = planDinoKill("q", null, { duration: 1.5, impact: 0.84, hits: [0.3, 0.84] });
    expect(plan.beats.map((b) => [b.t, b.kind, b.kill])).toEqual([[0.3, "tail", false], [0.84, "bite", true]]);
  });

  it("lunges by hand when the rig has no clip at all", () => {
    const plan = planDinoKill("b", null, null);
    expect(plan.source).toBe("none");
    expect(plan.beats.filter((b) => b.kill)).toHaveLength(1);
  });

  it("schedules a kill clip's beats in playing seconds, marking the one on the impact as the kill", () => {
    const data = {
      impact: 1.6, hits: [0.5, 0.9],
      beats: [{ t: 0.9, kind: "tail" }, { t: 0.5, kind: "tail" }, { t: 1.6, kind: "bite" }],
      reach: 0.4,
    };
    // Played at half speed: every clip second lasts two playing seconds.
    const plan = planDinoKill("k", { duration: 3.2, scale: 2, data }, null);
    expect(plan.source).toBe("kill");
    expect(plan.reach).toBe(0.4);
    expect(plan.impact).toBeCloseTo(3.2);
    expect(plan.beats.map((b) => [b.t, b.kind, b.kill])).toEqual([[1, "tail", false], [1.8, "tail", false], [3.2, "bite", true]]);
  });

  it("adds the rank's finisher when no beat sits on the impact", () => {
    const plan = planDinoKill("b", { duration: 2, scale: 1, data: { impact: 1.5, beats: [{ t: 0.6, kind: "peck" }] } }, null);
    expect(plan.beats[plan.beats.length - 1]).toEqual({ t: 1.5, kind: "kick", kill: true });
  });

  it("clamps times into the clip, bounds the combo and the beat count, and orders the lift", () => {
    const beats = Array.from({ length: 30 }, (_, i) => ({ t: i * 0.1, kind: "claw" }));
    const plan = planDinoKill("r", {
      duration: 9, scale: 1,
      data: { impact: 2.5, beats, lift: { from: 3, to: 2.8, release: 1, bone: "Head" } },
    }, null);
    expect(plan.duration).toBe(MAX_COMBO_S);
    expect(plan.beats.length).toBeLessThanOrEqual(MAX_BEATS);
    expect(plan.beats.filter((b) => b.kill)).toHaveLength(1);
    for (let i = 1; i < plan.beats.length; i++) expect(plan.beats[i].t).toBeGreaterThanOrEqual(plan.beats[i - 1].t);
    const lift = plan.lift!;
    expect(lift.synthetic).toBe(false);
    expect(lift.from).toBeLessThanOrEqual(lift.to);
    expect(lift.to).toBeLessThanOrEqual(lift.release);
    expect(lift.release).toBeLessThanOrEqual(plan.duration);
  });

  it("ignores malformed kill data and falls back", () => {
    expect(readKillData({ impact: "soon" })).toBeNull();
    expect(readKillData(null)).toBeNull();
    const data = readKillData({ impact: 1, beats: [{ t: 0.4, kind: "laser" }, { t: 0.5, kind: "peck" }], pin: { from: 0.2 } });
    expect(data?.beats).toEqual([{ t: 0.5, kind: "peck" }]);
    expect(data?.pin).toBeUndefined();
    const plan = planDinoKill("p", { duration: 1, scale: 1, data: { beats: [] } }, { duration: 0.9, impact: 0.4 });
    expect(plan.source).toBe("attack");
  });

  it("carries a pin window for the pounce", () => {
    const plan = planDinoKill("n", {
      duration: 2.4, scale: 1,
      data: { impact: 2, beats: [{ t: 0.5, kind: "land" }, { t: 0.5, kind: "pin" }, { t: 1, kind: "kick" }, { t: 2, kind: "bite" }], pin: { from: 0.5, to: 2, bone: "ToeL" } },
    }, null);
    expect(plan.pin).toEqual({ from: 0.5, to: 2, bone: "ToeL" });
    expect(plan.beats.find((b) => b.kill)?.kind).toBe("bite");
  });
});

describe("dinosaur kill sounds", () => {
  const plans = {
    k: { impact: 1.98, beats: [{ t: 0.99, kind: "tail" }, { t: 1.98, kind: "bite" }] },
    q: { impact: 1.683, beats: [{ t: 0.858, kind: "tail" }, { t: 1.683, kind: "bite" }] },
    r: { impact: 0.85, beats: [{ t: 0.85, kind: "horn" }, { t: 1.42, kind: "toss" }] },
    n: {
      impact: 1.56, beats: [{ t: 0.72, kind: "land" }, { t: 0.76, kind: "pin" }, { t: 1.02, kind: "claw" }, { t: 1.28, kind: "claw" }, { t: 1.56, kind: "bite" }],
      pin: { from: 0.72, to: 1.72, bone: "ToeL" }, travel: { from: 0.38, to: 0.72, dist: 1 },
    },
    b: { impact: 1.38, beats: [{ t: 0.86, kind: "peck" }, { t: 1.06, kind: "peck" }, { t: 1.38, kind: "kick" }] },
    p: {
      impact: 1.44, beats: [{ t: 0.82, kind: "land" }, { t: 0.86, kind: "pin" }, { t: 1.12, kind: "claw" }, { t: 1.44, kind: "claw" }],
      pin: { from: 0.82, to: 1.66, bone: "ToeL" }, travel: { from: 0.34, to: 0.82, dist: 1 },
    },
  } satisfies Record<PieceKind, Record<string, unknown>>;

  it("gives every rank a call, a cue on every blow, and swings that end on their contacts", () => {
    for (const kind of KINDS) {
      const plan = planDinoKill(kind, { duration: 2.6, scale: 1, data: plans[kind] }, null);
      const sounds = dinoSounds(kind, plan);
      expect(sounds.some((x) => x.cue === `dinosaurs/${kind}-call`)).toBe(true);
      const contacts = [...plan.beats.map((b) => b.t), plan.pin?.from];
      for (const sound of sounds) {
        expect(CUES.has(sound.cue)).toBe(true);
        expect(sound.t).toBeLessThan(plan.impact);
        if (sound.to !== undefined) expect(sound.to).toBeGreaterThan(sound.t);
        if (/swing|leap|glide|bellow/.test(sound.cue)) expect(contacts.some((t) => Math.abs(t! - sound.to!) < 1e-6)).toBe(true);
      }
      for (const beat of plan.beats) {
        if (beat.kind === "pin" || beat.kind === "toss") continue;
        expect(CUES.has(contactCue(kind, beat)!)).toBe(true);
      }
    }
  });

  it("still sounds the finisher when only the short attack clip, or none, is there", () => {
    for (const kind of KINDS) {
      for (const plan of [planDinoKill(kind, null, { duration: 1.2, impact: 0.6 }), planDinoKill(kind, null, null)]) {
        expect(contactCue(kind, plan.beats.find((b) => b.kill)!)).not.toBeNull();
        for (const sound of dinoSounds(kind, plan)) if (sound.to !== undefined) expect(sound.to).toBeGreaterThan(sound.t);
      }
    }
  });

  it("steps only the heavy ranks, never slower than two steps a march", () => {
    expect(heavySteps("p", 3, 1, null)).toBe(0);
    expect(heavySteps("k", 0.3, 1, null)).toBe(2);
    // A short-striding clip takes more steps, at most six a second.
    expect(heavySteps("r", 3 * 1.02, 1.6, 0.1)).toBe(6);
  });
});

describe("fight-back timing", () => {
  it("lands the counter on the victim's impact and answers a beat later", () => {
    const plan = fightBackPlan({ duration: 0.95, impact: 0.4 });
    expect(plan.contact).toBeCloseTo(0.4);
    expect(plan.answer).toBeGreaterThan(plan.contact);
  });

  it("adds a cast's flight and stays bounded", () => {
    expect(fightBackPlan({ duration: 1, impact: 0.5 }, 0.3).contact).toBeCloseTo(0.8);
    expect(fightBackPlan({ duration: 9, impact: 7 }, 3).contact).toBeLessThanOrEqual(1.6);
    expect(fightBackPlan(null).contact).toBeGreaterThan(0);
  });
});

describe("dinosaur bone lookup", () => {
  const rig = (...names: string[]) => {
    const root = new THREE.Group();
    let parent: THREE.Object3D = root;
    for (const name of names) {
      const bone = new THREE.Bone();
      bone.name = name;
      parent.add(bone);
      parent = bone;
    }
    return root;
  };

  it("finds procedural names, GLB aliases and the deepest tail joint", () => {
    expect(findBone(rig("Hips", "Spine", "Head"), "Head")?.name).toBe("Head");
    expect(findBone(rig("DEF-pelvis", "DEF-head", "DEF-jaw"), "Jaw")?.name).toBe("DEF-jaw");
    expect(findBone(rig("rootx_010", "headx_0149"), "Head")?.name).toBe("headx_0149");
    expect(findBone(rig("DEF-tail01", "DEF-tail02", "DEF-tail03"), "Tail7")?.name).toBe("DEF-tail03");
    expect(findBone(rig("Hips"), "Jaw")).toBeNull();
  });
});

describe("dinosaur beat budget", () => {
  const capture = (kind: PieceKind) => ({
    from: "d2", to: "d7", kind, color: "w", san: "xd7", promotion: null,
    capture: { kind: "p", color: "b", square: "d7" },
  }) as unknown as MoveEvent;

  it("gives a fight-back capture the longer tail, under the ceiling the controller relies on", () => {
    for (const kind of KINDS) {
      const plain = specForCapture(capture(kind), 0)!;
      const fight = specForCapture(capture(kind), 0, { fightBack: true })!;
      expect(fight.budget).toBeGreaterThan(plain.budget);
      expect(fight.budget).toBeLessThanOrEqual(BEAT_CEILING);
      expect(fight.budget).toBeLessThan(12);
      expect(fight.budget).toBeGreaterThanOrEqual(Math.min(BEAT_CEILING, plain.budget + FIGHT_BACK_TAIL) - 1e-9);
    }
  });
});

describe("dinosaur rig scale", () => {
  it("reads a model rank's scale off its DinoRoot, not the model's fitted skeleton", () => {
    // The Carnotaurus: the board scale on the figure, a small fit on the model under it.
    const visual = new THREE.Group();
    visual.scale.setScalar(1.84);
    const root = new THREE.Bone();
    root.name = "DinoRoot";
    const fit = new THREE.Group();
    fit.scale.setScalar(0.066);
    const pelvis = new THREE.Bone();
    pelvis.name = "root.x_010";
    fit.add(pelvis);
    root.add(fit);
    visual.add(root);
    visual.updateMatrixWorld(true);
    expect(rigScale(visual)).toBeCloseTo(1.84, 5);
  });

  it("reads a procedural figure's scale off the Hips' parent", () => {
    const visual = new THREE.Group();
    const body = new THREE.Group();
    body.scale.setScalar(2.8);
    const hips = new THREE.Bone();
    hips.name = "Hips";
    body.add(hips);
    visual.add(body);
    visual.updateMatrixWorld(true);
    expect(rigScale(visual)).toBeCloseTo(2.8, 5);
  });
});
