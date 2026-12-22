import { describe, expect, it } from "vitest";
import * as T from "three";
import type { PieceKind } from "../core/types";
import { dinoClips, type DinoBody, type V3 } from "./dinoMotion";

const SIDE = ["Thigh", "Shin", "Meta", "Toe", "UpperArm", "Forearm", "Hand"];
const BONES = [
  "Hips", "Spine", "Torso", "Neck1", "Neck2", "Neck3", "Head", "Jaw",
  "Tail1", "Tail2", "Tail3", "Tail4", "Tail5", "Tail6", "Tail7",
  ...SIDE.flatMap((b) => [b + "L", b + "R"]),
];
const RANKS: PieceKind[] = ["p", "n", "b", "r", "q", "k"];

/** A throwaway skeleton with the BRIEF section G names and identity rest rotations. */
function skeleton(quad: boolean) {
  const H = .3;
  const at: Record<string, V3> = {
    Hips: [0, 0, 0], Spine: [0, H, 0], Torso: [0, H + .02, .14], Neck1: [0, H + .05, .24], Neck2: [0, H + .09, .3],
    Neck3: [0, H + .12, .35], Head: [0, H + .14, .4], Jaw: [0, H + .12, .42],
  };
  for (let i = 1; i <= 7; i++) at["Tail" + i] = [0, H + .01, -.06 - .08 * (i - 1)];
  const leg: [V3, V3, V3, V3] = [[.06, H, 0], [.07, H - .1, .06], [.065, H - .21, -.02], [.06, .015, .03]];
  const arm: [V3, V3, V3, V3] = quad
    ? [[.07, H - .01, .2], [.08, H - .12, .17], [.08, H - .25, .2], [.08, .01, .24]]
    : [[.05, H - .02, .2], [.06, H - .07, .19], [.06, H - .09, .25], [.06, H - .1, .3]];
  ["Thigh", "Shin", "Meta", "Toe"].forEach((b, i) => {
    at[b + "L"] = leg[i];
    at[b + "R"] = [-leg[i][0], leg[i][1], leg[i][2]];
  });
  ["UpperArm", "Forearm", "Hand"].forEach((b, i) => {
    at[b + "L"] = arm[i];
    at[b + "R"] = [-arm[i][0], arm[i][1], arm[i][2]];
  });
  const parent: Record<string, string> = {
    Spine: "Hips", Torso: "Spine", Neck1: "Torso", Neck2: "Neck1", Neck3: "Neck2", Head: "Neck3", Jaw: "Head", Tail1: "Hips",
  };
  for (let i = 2; i <= 7; i++) parent["Tail" + i] = "Tail" + (i - 1);
  for (const s of ["L", "R"]) {
    Object.assign(parent, { ["Thigh" + s]: "Hips", ["Shin" + s]: "Thigh" + s, ["Meta" + s]: "Shin" + s, ["Toe" + s]: "Meta" + s });
    Object.assign(parent, { ["UpperArm" + s]: "Torso", ["Forearm" + s]: "UpperArm" + s, ["Hand" + s]: "Forearm" + s });
  }
  const bones: Record<string, T.Bone> = {};
  for (const name of BONES) {
    const b = new T.Bone();
    b.name = name;
    bones[name] = b;
  }
  for (const name of BONES) {
    const p = parent[name];
    const w = new T.Vector3(...at[name]);
    if (p) {
      bones[p].add(bones[name]);
      w.sub(new T.Vector3(...at[p]));
    }
    bones[name].position.copy(w);
  }
  const root = new T.Group();
  root.add(bones.Hips);
  root.updateMatrixWorld(true);
  const span = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  return {
    root, bones, H, leg, arm,
    legLength: span(leg[0], leg[1]) + span(leg[1], leg[2]) + span(leg[2], leg[3]),
    armLength: span(arm[0], arm[1]) + span(arm[1], arm[2]) + span(arm[2], arm[3]),
  };
}

function bodyFor(rank: PieceKind, joints: boolean) {
  const quad = rank === "r";
  const s = skeleton(quad);
  const body: DinoBody = {
    rank, hip: s.H, legLength: s.legLength, armLength: s.armLength, quadruped: quad, feathered: ["p", "n", "b"].includes(rank),
    ...(joints ? { legJoints: s.leg, armJoints: s.arm } : {}),
  };
  return { s, body };
}

describe("dinoClips", () => {
  for (const rank of RANKS) {
    for (const joints of [false, true]) {
      it(`${rank} (${joints ? "joints given" : "estimated legs"}): names, values, loops, death`, () => {
        const { body } = bodyFor(rank, joints);
        const clips = dinoClips(body);
        const royal = rank === "k" || rank === "q";
        expect(Object.keys(clips).sort()).toEqual(royal ? ["attack", "death", "idle", "kill", "roar", "run", "walk"] : ["attack", "death", "idle", "kill", "run", "walk"]);
        for (const [name, clip] of Object.entries(clips)) {
          expect(clip.name).toBe(name);
          expect(clip.userData.seconds).toBeCloseTo(clip.duration);
          // The kill names its moments in clip seconds; the other clips as fractions.
          expect(clip.userData.impact).toBeGreaterThan(0);
          expect(clip.userData.impact).toBeLessThan(name === "kill" ? clip.duration : 1);
          for (const track of clip.tracks) {
            const m = /^(\w+)\.(rotation|position|scale)\[([xyz])\]$/.exec(track.name);
            expect(m, track.name).not.toBeNull();
            expect(BONES, track.name).toContain(m![1]);
            // Only the death slides the hips sideways (back over the square after the roll).
            if (m![2] === "position") expect(["Hips.position[y]", "Jaw.position[y]", "Jaw.position[z]", ...(name === "death" ? ["Hips.position[x]"] : [])]).toContain(track.name);
            expect(Array.from(track.values).every(Number.isFinite), track.name).toBe(true);
            expect(Array.from(track.times).every(Number.isFinite)).toBe(true);
            expect(track.validate()).toBe(true);
            expect(track.times[track.times.length - 1]).toBeCloseTo(clip.duration);
            expect(track.times.length).toBeGreaterThanOrEqual(16);
            // No wild joint angles anywhere.
            if (m![2] === "rotation") expect(Math.max(...Array.from(track.values).map(Math.abs)), track.name).toBeLessThan(2.4);
          }
          if (name === "idle" || name === "walk" || name === "run") {
            for (const track of clip.tracks) expect(track.values[0], `${name} ${track.name}`).toBeCloseTo(track.values[track.values.length - 1], 9);
          }
        }
        expect(clips.death.duration).toBeCloseTo(.68);
        const hip = clips.death.tracks.find((t) => t.name === "Hips.position[y]")!;
        expect(hip.values[hip.values.length - 1]).toBeLessThan(-.05);
        expect(clips.attack.tracks.some((t) => t.name === "Jaw.rotation[x]")).toBe(true);
        expect(clips.attack.duration).toBeCloseTo(rank === "r" ? .94 : .86);
        expect(clips.walk.duration).toBeGreaterThan(.6);
        expect(clips.run.duration).toBeLessThan(clips.walk.duration);
        // The rook's neck and tail droop at the end of the death; the bipeds lie in
        // the death pose (neck arched back, tail curled over the back) so they fit their square.
        const end = (n: string) => {
          const v = clips.death.tracks.find((t) => t.name === n)!.values;
          return v[v.length - 1];
        };
        const arched = rank !== "r";
        expect(end("Tail7.rotation[x]") * (arched ? -1 : 1)).toBeLessThan(0);
        expect(end("Neck2.rotation[x]") * (arched ? -1 : 1)).toBeGreaterThan(0);
      });
    }
  }

  it("binds every track to the section G skeleton", () => {
    for (const rank of RANKS) {
      const { s, body } = bodyFor(rank, true);
      const mixer = new T.AnimationMixer(s.root);
      for (const clip of Object.values(dinoClips(body))) {
        const action = mixer.clipAction(clip);
        action.play();
        mixer.update(clip.duration * .37);
        for (const b of Object.values(s.bones)) {
          expect(Number.isFinite(b.rotation.x + b.rotation.y + b.rotation.z + b.position.y + b.scale.x)).toBe(true);
        }
        action.stop();
      }
    }
  });

  it("meets the armyFigures checks: knee bends in the walk, the arm moves in the attack", () => {
    for (const rank of RANKS) {
      for (const joints of [false, true]) {
        const { s, body } = bodyFor(rank, joints);
        const clips = dinoClips(body);
        const knee = clips.walk.tracks.find((t) => t.name === "ShinR.rotation[x]")!;
        expect(Math.max(...knee.values), rank).toBeGreaterThan(.05);
        const mixer = new T.AnimationMixer(s.root);
        mixer.clipAction(clips.attack).play();
        mixer.update(clips.attack.duration * .42);
        // The rook's forefoot step is solved on its real bind pose; armyFigures.test.ts checks it there.
        if (rank !== "r") expect(Math.abs(s.bones.UpperArmL.rotation.x), `${rank} arm at .42`).toBeGreaterThan(.1);
      }
    }
  });

  it("never twists the arms along their length; the Velociraptor only tucks them in", () => {
    // The rook's front legs carry a constant elbow splay on z instead (tested below).
    for (const rank of RANKS.filter((r) => r !== "r")) {
      for (const clip of Object.values(dinoClips(bodyFor(rank, true).body))) {
        // Death may tuck the lower arm against the chest as the body lies on its side.
        if (clip.name === "death") continue;
        // The Velociraptor's shoulder tuck (adduction) and hand counter-roll are z on the
        // upper arm and hand; the forearm never takes z.
        const allowed = rank === "n" ? /^Forearm/ : /^(UpperArm|Forearm|Hand)/;
        const twisted = clip.tracks.filter((t) => /^(UpperArm|Forearm|Hand)[LR]\.rotation\[z\]$/.test(t.name) && allowed.test(t.name)).map((t) => t.name);
        expect(twisted, `${rank} ${clip.name}`).toEqual([]);
        if (rank !== "n") continue;
        // The tuck only ever rolls the arms in (L negative, R positive), never out.
        const z = (n: string) => Array.from(clip.tracks.find((t) => t.name === n)?.values ?? [0]);
        expect(Math.max(...z("UpperArmL.rotation[z]")), clip.name).toBeLessThanOrEqual(0);
        expect(Math.min(...z("UpperArmR.rotation[z]")), clip.name).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("the Velociraptor carries its hands inside the shoulder line, not splayed out", () => {
    const { s, body } = bodyFor("n", true);
    const clips = dinoClips(body);
    const w = (n: string) => s.bones[n].getWorldPosition(new T.Vector3()).x;
    for (const c of [clips.idle, clips.walk, clips.run]) {
      const mixer = new T.AnimationMixer(s.root);
      mixer.clipAction(c).play();
      for (const u of [0, .25, .5, .75]) {
        mixer.setTime(u * c.duration);
        s.root.updateMatrixWorld(true);
        expect(w("HandL"), `${c.name} ${u} wrist L`).toBeLessThanOrEqual(w("UpperArmL"));
        expect(w("HandR"), `${c.name} ${u} wrist R`).toBeGreaterThanOrEqual(w("UpperArmR"));
        expect(w("ForearmL"), `${c.name} ${u} elbow L`).toBeLessThan(w("UpperArmL") + .01);
      }
      mixer.stopAllAction();
    }
  });

  it("rook: elbows splay out in every clip and the forearms angle back in", () => {
    for (const clip of Object.values(dinoClips(bodyFor("r", true).body))) {
      const z = (n: string) => clip.tracks.find((t) => t.name === n)?.values ?? [];
      const ua = Array.from(z("UpperArmL.rotation[z]")), uaR = Array.from(z("UpperArmR.rotation[z]")), fa = Array.from(z("ForearmL.rotation[z]"));
      expect(ua.length, clip.name).toBeGreaterThan(0);
      // Death tucks the lower foreleg in as the body slumps: there only the start must be splayed.
      if (clip.name === "death") { expect(ua[0]).toBeGreaterThan(.15); continue; }
      expect(Math.min(...ua), clip.name).toBeGreaterThan(.15);
      expect(Math.max(...uaR), clip.name).toBeLessThan(-.15);
      expect(Math.max(...fa), clip.name).toBeLessThan(-.15);
    }
  });

    it("tail: the tip swings 2.5-4× the base in idle and walk, and the knight's base still sways", () => {
    const range = (clip: T.AnimationClip, n: string) => {
      const v = Array.from(clip.tracks.find((t) => t.name === n)!.values);
      return Math.max(...v) - Math.min(...v);
    };
    for (const rank of RANKS) {
      const clips = dinoClips(bodyFor(rank, true).body);
      for (const clip of [clips.idle, clips.walk]) {
        const base = range(clip, "Tail1.rotation[y]"), tip = range(clip, "Tail7.rotation[y]");
        // The pawn sways at about a third, so its fan stays over its own square.
        expect(base, `${rank} ${clip.name} base`).toBeGreaterThan(rank === "p" ? .006 : .02);
        if (rank !== "n") expect(tip / base, `${rank} ${clip.name}`).toBeGreaterThan(2.5);
      }
    }
  });

  it("the king and queen roar in their own clip: slow, a long wide gape, then close; the idle has no roar", () => {
    for (const [rank, open] of [["k", .55], ["q", .38]] as const) {
      const clips = dinoClips(bodyFor(rank, true).body);
      const idleJaw = Array.from(clips.idle.tracks.find((t) => t.name === "Jaw.rotation[x]")!.values);
      expect(Math.max(...idleJaw), `${rank} idle`).toBeLessThan(.08);
      const idle = clips.roar;
      expect(idle.duration, rank).toBeGreaterThan(4.5);
      expect(idle.duration, rank).toBeLessThan(5.6);
      expect(idle.userData.seconds).toBeCloseTo(idle.duration);
      const jaw = idle.tracks.find((t) => t.name === "Jaw.rotation[x]")!;
      const v = Array.from(jaw.values);
      const wide = v.filter((x) => x > open).length / v.length;
      expect(Math.max(...v), rank).toBeGreaterThan(open);
      expect(Math.max(...v), rank).toBeLessThan(.75);
      expect(v[0]).toBeLessThan(.1);
      // The wide gape holds for a while but is not the whole loop.
      const times = Array.from(jaw.times);
      const held = times.filter((_, i) => v[i] > open * .8);
      // About twice the old 1.2 s hold on the board.
      expect(held[held.length - 1] - held[0], rank).toBeGreaterThan(2);
      expect(held[held.length - 1] - held[0], rank).toBeLessThan(idle.duration * .6);
      expect(wide).toBeLessThan(.8);
      expect(v[v.length - 1]).toBeLessThan(.1);
    }
    for (const rank of ["p", "n", "b", "r"] as const) expect(dinoClips(bodyFor(rank, true).body).roar, rank).toBeUndefined();
  });

  it("every clip carries the same tail curl at its ends, so crossfades do not pop", () => {
    for (const rank of RANKS) {
      const clips = dinoClips(bodyFor(rank, true).body);
      // Summed Tail2-7 yaw: at the first or last key, or averaged over a loop (the sway cancels).
      const curl = (clip: T.AnimationClip, at: "start" | "end" | "mean") => {
        let sum = 0;
        for (let i = 2; i <= 7; i++) {
          const v = Array.from(clip.tracks.find((t) => t.name === `Tail${i}.rotation[y]`)?.values ?? [0]);
          sum += at === "start" ? v[0] : at === "end" ? v[v.length - 1] : v.reduce((a, b) => a + b, 0) / v.length;
        }
        return sum;
      };
      const ref = curl(clips.idle, "mean");
      // The pawn and the Protoceratops rest with the tail straight back; the
      // theropods carry a partial curl (in off the board edge, tip within the square), the bishop too.
      if (rank === "p" || rank === "r") expect(Math.abs(ref), rank).toBeLessThan(.05);
      else expect(Math.abs(ref), rank).toBeGreaterThan(.5);
      if (rank === "k" || rank === "q" || rank === "n") expect(Math.abs(ref), rank).toBeLessThan(1.1);
      for (const name of ["walk", "run"]) expect(Math.abs(curl(clips[name], "mean") - ref), `${rank} ${name}`).toBeLessThan(.12);
      for (const name of ["attack", "roar", "death"]) {
        if (!clips[name]) continue;
        expect(Math.abs(curl(clips[name], "start") - ref), `${rank} ${name} start`).toBeLessThan(.2);
        if (name !== "death") expect(Math.abs(curl(clips[name], "end") - ref), `${rank} ${name} end`).toBeLessThan(.2);
      }
    }
  });

  it("k and q drop and slide the jaw hinge with a wide gape, and only then", () => {
    for (const rank of RANKS) {
      const { body } = bodyFor(rank, true);
      const rest: V3 = [0, -.02, .02], depth = .05;
      const clips = dinoClips({ ...body, jaw: { rest, depth } });
      for (const clip of Object.values(clips)) {
        const y = clip.tracks.find((t) => t.name === "Jaw.position[y]"), z = clip.tracks.find((t) => t.name === "Jaw.position[z]");
        const wide = (rank === "k" || rank === "q") && (clip.name === "roar" || clip.name === "attack" || clip.name === "kill");
        expect(!!y && !!z, `${rank} ${clip.name}`).toBe(wide);
        if (!y || !z) continue;
        const rot = clip.tracks.find((t) => t.name === "Jaw.rotation[x]")!;
        expect(Array.from(y.times)).toEqual(Array.from(rot.times));
        const vy = Array.from(y.values), vz = Array.from(z.values);
        expect(vy[0]).toBeCloseTo(rest[1], 9);
        expect(vy[vy.length - 1]).toBeCloseTo(rest[1], 9);
        expect(vz[0]).toBeCloseTo(rest[2], 9);
        expect(Math.min(...vy)).toBeLessThan(rest[1] - .15 * depth);
        expect(Math.min(...vy)).toBeGreaterThan(rest[1] - .3 * depth);
        expect(Math.max(...vy)).toBeLessThanOrEqual(rest[1] + 1e-9);
        expect(Math.min(...vz)).toBeLessThan(rest[2]);
        // The drop follows the opening: widest gape, deepest drop.
        const i = Array.from(rot.values).indexOf(Math.max(...rot.values));
        expect(vy[i]).toBeLessThan(rest[1] - .12 * depth);
      }
    }
  });

  it("the trunk is not a plank: the chest counter-rotates and an S-wave runs down the spine", () => {
    for (const rank of RANKS) {
      const walk = dinoClips(bodyFor(rank, true).body).walk;
      const v = (n: string) => Array.from(walk.tracks.find((t) => t.name === n)!.values);
      const hips = v("Hips.rotation[y]"), spine = v("Spine.rotation[y]"), torso = v("Torso.rotation[y]");
      const i = hips.indexOf(Math.max(...hips));
      // The chest turns against the pelvis in world space.
      expect(hips[i] + spine[i] + torso[i], rank).toBeLessThan(0);
      // Spine and chest bend out of step: not one rigid piece.
      const rel = spine.map((x, k) => torso[k] + .6 * hips[k] - (x + .8 * hips[k]));
      expect(Math.max(...rel) - Math.min(...rel), rank).toBeGreaterThan(.01);
    }
  });

  it("the Velociraptor folds its arms like a bird's wing; only p and b flutter their wings", () => {
    for (const rank of RANKS) {
      const clips = dinoClips(bodyFor(rank, true).body);
      const mean = (c: T.AnimationClip, n: string) => {
        const t = c.tracks.find((k) => k.name === n);
        return t ? Array.from(t.values).reduce((a, b) => a + b, 0) / t.values.length : 0;
      };
      // Elbow near 90° with the forearm forward, the wrist extended so the
      // fingers point forward and down (not a fist, not a limp paw), palm-in.
      if (rank === "n") for (const c of [clips.idle, clips.walk, clips.run]) {
        expect(mean(c, "UpperArmL.rotation[x]"), c.name).toBeGreaterThan(-.1);
        expect(mean(c, "UpperArmL.rotation[x]"), c.name).toBeLessThan(.3);
        expect(mean(c, "ForearmL.rotation[x]"), c.name).toBeLessThan(-.4);
        expect(mean(c, "ForearmL.rotation[x]"), c.name).toBeGreaterThan(-.8);
        expect(mean(c, "HandL.rotation[x]"), c.name).toBeGreaterThan(-.5);
        expect(mean(c, "HandL.rotation[x]"), c.name).toBeLessThan(0);
        expect(mean(c, "HandL.rotation[y]"), c.name).toBeLessThan(-.3);
        expect(mean(c, "HandR.rotation[y]"), c.name).toBeGreaterThan(.3);
        expect(mean(c, "UpperArmL.rotation[z]"), c.name).toBeLessThan(-.5);
      }
      const hand = clips.idle.tracks.find((k) => k.name === "HandL.rotation[x]");
      const swing = hand ? Math.max(...hand.values) - Math.min(...hand.values) : 0;
      if (rank === "p" || rank === "b") expect(swing, rank).toBeGreaterThan(.06);
      // No wing spread (y on the forearm) for the scaly ranks.
      if (rank === "n") expect(clips.idle.tracks.some((k) => k.name === "ForearmL.rotation[y]")).toBe(false);
    }
  });

  it("kill: every rank fights its own way, names its beats and returns to the rest stance", () => {
    const want: Record<string, string[]> = {
      k: ["tail", "bite"], q: ["tail", "bite"], r: ["horn", "toss"], n: ["land", "pin", "claw", "claw", "bite"],
      b: ["peck", "peck", "kick"], p: ["land", "pin", "claw", "claw"],
    };
    for (const rank of RANKS) {
      for (const joints of [false, true]) {
        const { body } = bodyFor(rank, joints);
        const clips = dinoClips(body);
        const kill = clips.kill, d = kill.userData as {
          seconds: number; impact: number; hits: number[]; beats: { t: number; kind: string }[]; reach?: number;
          lift?: { from: number; to: number; release: number; bone: string }; pin?: { from: number; to: number; bone: string };
        };
        expect(d.seconds, rank).toBeCloseTo(kill.duration);
        expect(d.impact, rank).toBeGreaterThan(.3);
        expect(d.impact, rank).toBeLessThan(kill.duration - .25);
        expect(d.beats.map((b) => b.kind), rank).toEqual(want[rank]);
        const ts = d.beats.map((b) => b.t);
        expect(ts, rank).toEqual([...ts].sort((a, b) => a - b));
        for (const t of ts) { expect(t).toBeGreaterThan(0); expect(t).toBeLessThan(kill.duration); }
        expect(ts, rank).toContain(d.impact);
        expect(d.hits.every((h) => h < d.impact), rank).toBe(true);
        expect(d.reach, rank).toBeGreaterThan(body.hip);
        expect(Array.isArray(d.hits)).toBe(true);
        if (rank === "r") {
          expect(d.lift!.bone).toBe("Head");
          expect(d.lift!.from).toBeLessThan(d.lift!.release);
          expect(d.lift!.release).toBeLessThanOrEqual(d.lift!.to);
        }
        if (rank === "n" || rank === "p") expect(d.pin!.from).toBeLessThan(d.pin!.to);
        // The royals sweep with the body turned well round, then bite with a wide gape.
        const peak = (n: string) => Math.max(...Array.from(kill.tracks.find((t) => t.name === n)?.values ?? [0]));
        if (rank === "k" || rank === "q") {
          expect(peak("Hips.rotation[y]"), rank).toBeGreaterThan(1.75);
          expect(peak("Hips.rotation[y]"), rank).toBeLessThan(2.45);
          expect(peak("Jaw.rotation[x]"), rank).toBeGreaterThan(.55);
        }
        if (rank === "q") expect(peak("Jaw.rotation[x]")).toBeLessThan(.64);
        if (rank === "r") expect(peak("Jaw.rotation[x]")).toBeLessThanOrEqual(.2 + 1e-9);
        // Starts and ends where the attack does: the rest stance with the resting curl.
        for (const tr of kill.tracks) {
          const v = tr.values, a = clips.attack.tracks.find((t) => t.name === tr.name);
          const rest = a ? a.values[0] : tr.name.includes(".scale") ? 1 : 0;
          expect(v[0], `${rank} ${tr.name} start`).toBeCloseTo(rest, 2);
          expect(v[v.length - 1], `${rank} ${tr.name} end`).toBeCloseTo(a ? a.values[a.values.length - 1] : rest, 2);
        }
      }
    }
  });

  it("the attack follows through and settles back to rest", () => {
    for (const rank of RANKS) {
      const attack = dinoClips(bodyFor(rank, true).body).attack;
      for (const n of ["Spine.rotation[x]", "Neck1.rotation[x]", "Head.rotation[x]"]) {
        const t = attack.tracks.find((k) => k.name === n)!;
        expect(Math.abs(t.values[t.values.length - 1]), `${rank} ${n}`).toBeLessThan(1e-3);
      }
    }
  });

  it("idle breathes with Torso scale of 1-2%", () => {
    const clips = dinoClips(bodyFor("k", true).body);
    const sx = clips.idle.tracks.find((t) => t.name === "Torso.scale[x]")!;
    const v = Array.from(sx.values);
    expect(Math.max(...v)).toBeGreaterThan(1.01);
    expect(Math.max(...v)).toBeLessThan(1.025);
    expect(Math.min(...v)).toBeLessThan(.99);
  });

  it("walk keeps the stance foot on the ground and moving back steadily", () => {
    for (const rank of ["k", "n", "p", "r"] as PieceKind[]) {
      const { s, body } = bodyFor(rank, true);
      const clip = dinoClips(body).walk;
      const mixer = new T.AnimationMixer(s.root);
      mixer.clipAction(clip).play();
      const toe = new T.Vector3();
      const ys: number[] = [], zs: number[] = [];
      // Hind L stance runs from phase 0 to the duty factor (.62 biped, .72 rook); sample its middle.
      for (let u = .08; u <= .5; u += .04) {
        mixer.setTime(u * clip.duration);
        s.root.updateMatrixWorld(true);
        s.bones.ToeL.getWorldPosition(toe);
        ys.push(toe.y);
        zs.push(toe.z);
      }
      for (const y of ys) expect(Math.abs(y - s.leg[3][1]), `${rank} toe height`).toBeLessThan(.006);
      for (let i = 1; i < zs.length; i++) expect(zs[i], `${rank} toe moves back`).toBeLessThan(zs[i - 1]);
      // Swing: the foot clears the ground.
      mixer.setTime(.8 * clip.duration);
      s.root.updateMatrixWorld(true);
      s.bones.ToeL.getWorldPosition(toe);
      expect(toe.y - s.leg[3][1], `${rank} swing clearance`).toBeGreaterThan(.02);
    }
  });

  it("rook front feet plant during their stance", () => {
    const { s, body } = bodyFor("r", true);
    const clip = dinoClips(body).walk;
    const mixer = new T.AnimationMixer(s.root);
    mixer.clipAction(clip).play();
    const tip = new T.Vector3(), q = new T.Vector3(...s.arm[3]).sub(new T.Vector3(...s.arm[2]));
    // Front L touches down at .58 in the diagonal-couplet walk (just after hind R at .5).
    for (let u = .66; u <= 1.08; u += .06) {
      mixer.setTime(u * clip.duration);
      s.root.updateMatrixWorld(true);
      tip.copy(q).applyMatrix4(new T.Matrix4().extractRotation(s.bones.HandL.matrixWorld)).add(s.bones.HandL.getWorldPosition(new T.Vector3()));
      expect(Math.abs(tip.y - s.arm[3][1]), `front toe height at ${u.toFixed(2)}`).toBeLessThan(.008);
    }
  });
});
