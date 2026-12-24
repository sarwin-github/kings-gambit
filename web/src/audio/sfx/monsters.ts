import { playTake } from "./creatures";
import type { CreatureTake } from "./creatureTakes";
import type { Cue, SfxKit } from "./kit";

/**
 * Attack sounds of the monsters, keyed "<rank>-<moment>". The moments are the
 * ones the effect files report through `onSound`, so the scene can pass a
 * moment straight on as a cue name.
 *
 * The stone, wood, horn and earth are contact sounds: hundreds of tiny knocks,
 * each a few short inharmonic modes, higher the smaller the piece. That is
 * written out sample by sample into a handful of takes (baked once), and a cue
 * is a few of them cut, pitched and shaped. What is alive in it (flesh, effort,
 * the thing under the floor) is recorded: tools/creature-voices/monsters-fx.mjs.
 */

// ---------------------------------------------------------------------------
// Sample-level parts.

const TAU = Math.PI * 2;
const rnd = (lo: number, hi: number) => lo + (hi - lo) * Math.random();

/** Adds one damped mode, `decay` seconds to -60 dB. */
function ring(d: Float32Array, sr: number, at: number, hz: number, gain: number, decay: number) {
  const from = Math.floor(at * sr), count = Math.min(d.length - from, Math.ceil(decay * sr));
  const r = Math.exp(-6.9 / (decay * sr)), w = (TAU * hz) / sr;
  const a = 2 * r * Math.cos(w), b = -r * r;
  let y1 = 0, y2 = -Math.sin(w) / r;
  for (let i = 0; i < count; i += 1) {
    const y = a * y1 + b * y2;
    d[from + i] += y * gain;
    y2 = y1;
    y1 = y;
  }
}

/** One stone knocking on another: the smaller, the brighter and shorter. */
function chip(d: Float32Array, sr: number, at: number, size: number, gain: number) {
  const hz = rnd(700, 1100) / size, decay = 0.011 + 0.03 * size;
  ring(d, sr, at, hz, gain * 0.6, decay);
  ring(d, sr, at, hz * rnd(1.5, 1.75), gain * 0.42, decay * 0.7);
  ring(d, sr, at, Math.min(9000, hz * rnd(2.4, 2.9)), gain * 0.24, decay * 0.45);
  // The contact itself: a millisecond of grit.
  const from = Math.floor(at * sr), count = Math.min(d.length - from, Math.floor(sr * (0.0008 + 0.0015 * size)));
  for (let i = 0; i < count; i += 1) d[from + i] += rnd(-0.5, 0.5) * gain * (1 - i / count);
}

/** A bank of resonators run over an excitation written in place. */
function resonate(d: Float32Array, sr: number, modes: readonly (readonly [hz: number, q: number, gain: number])[], dry: number) {
  const n = modes.length;
  const a = Float64Array.from(modes, ([hz, q]) => 2 * Math.exp((-Math.PI * hz) / (q * sr)) * Math.cos((TAU * hz) / sr));
  const b = Float64Array.from(modes, ([hz, q]) => -Math.exp((-TAU * hz) / (q * sr)));
  // Unity at the peak, whatever the width.
  const g = Float64Array.from(modes, ([hz, q, gain]) => gain * (1 - Math.exp((-Math.PI * hz) / (q * sr))) * 2 * Math.sin((TAU * hz) / sr));
  const y1 = new Float64Array(n), y2 = new Float64Array(n);
  for (let i = 0; i < d.length; i += 1) {
    const x = d[i];
    let sum = x * dry;
    for (let m = 0; m < n; m += 1) {
      const y = x * g[m] + a[m] * y1[m] + b[m] * y2[m];
      y2[m] = y1[m];
      y1[m] = y;
      sum += y;
    }
    d[i] = sum;
  }
}

/** Brings a take to a set loudness, its rare spikes rounded off. */
function level(d: Float32Array, rms: number) {
  let sum = 0;
  for (const v of d) sum += v * v;
  const k = rms / Math.max(1e-6, Math.sqrt(sum / d.length));
  for (let i = 0; i < d.length; i += 1) d[i] = Math.tanh(d[i] * k);
}

/** Stone breaking up: big pieces at once, then ever smaller ones skittering out. 1.8 s. */
const rubble = (kit: SfxKit) => kit.bake("monsters:rubble", 1.8, (d, sr) => {
  for (let i = 0; i < 120; i += 1) {
    const u = Math.pow(Math.random(), 2.4);
    const size = Math.max(0.22, rnd(0.5, 1.7) * (1 - 0.75 * u));
    chip(d, sr, u * 1.7, size, (0.35 + 0.65 * Math.random()) * Math.pow(1 - u, 1.3) * Math.sqrt(size));
  }
  level(d, 0.12);
});

/** The body of a block landing, its edge taken off: a dense knock in the low middle, dying in half a second. 0.7 s. */
const mass = (kit: SfxKit) => kit.bake("monsters:mass", 0.7, (d, sr) => {
  for (let i = 0; i < d.length; i += 1) {
    const t = i / sr;
    // It never lands on one point: three contacts, then the block shuddering.
    const knock = Math.exp(-t * 60) + (t > 0.019 ? 0.7 * Math.exp(-(t - 0.019) * 45) : 0) + (t > 0.047 ? 0.5 * Math.exp(-(t - 0.047) * 30) : 0);
    d[i] = rnd(-1, 1) * (knock + 0.4 * Math.exp(-t * 8)) * (1 - i / d.length);
  }
  resonate(d, sr, [[168, 3, 1], [255, 4, 1.3], [390, 4, 1.4], [620, 4, 1.2], [980, 4, 0.9], [1560, 4, 0.55]], 0.06);
  level(d, 0.24);
});

/** A slab dragged over stone: asperities catching by the hundred, in judders. 1.4 s. */
const grind = (kit: SfxKit) => kit.bake("monsters:grind", 1.4, (d, sr) => {
  let judder = 0, next = 0, load = 1, smooth = 0;
  for (let i = 0; i < d.length; i += 1) {
    if (i >= next) {
      // It sticks, then lurches on: 14 to 34 times a second.
      next = i + sr / rnd(14, 34);
      judder = rnd(0.35, 1);
      load = rnd(0.985, 0.9994);
    }
    judder *= 1 - (1 - load) * 0.02;
    smooth += (judder - smooth) * 0.004;
    const catches = Math.random() < 0.016 ? rnd(-1, 1) * rnd(0.3, 1) * 5 : 0;
    d[i] = (catches + rnd(-0.35, 0.35)) * smooth;
  }
  resonate(d, sr, [[145, 3, 1.5], [262, 5, 1.5], [430, 6, 1.2], [705, 7, 0.9], [1180, 7, 0.65], [1950, 6, 0.4], [3100, 5, 0.22]], 0.05);
  level(d, 0.2);
});

/**
 * Wood under strain: it holds, then slips, and each slip knocks the timber's
 * own resonances. The slips crowd together as the strain climbs. 1.5 s.
 */
const creak = (kit: SfxKit) => kit.bake("monsters:creak", 1.5, (d, sr) => {
  let t = 0.01, wander = 0;
  while (t < 1.46) {
    const strain = t / 1.5;
    wander = wander * 0.93 + rnd(-0.05, 0.05);
    const rate = (26 + 120 * strain * strain) * (1 + 2.2 * wander) * (1 + 0.35 * Math.sin(t * 9));
    const hold = 1 / Math.max(14, rate);
    // Longer held, harder let go.
    const from = Math.floor(t * sr), kick = Math.min(1, 0.35 + hold * 16) * rnd(0.75, 1);
    const width = Math.floor(sr * 0.0012);
    for (let i = 0; i < width && from + i < d.length; i += 1) d[from + i] += kick * (1 - i / width) * rnd(0.4, 1);
    // Now and then a fibre catches and it waits.
    t += hold * rnd(0.68, 1.35) * (Math.random() < 0.07 ? 2.4 : 1);
  }
  resonate(d, sr, [[125, 5, 0.5], [250, 8, 0.8], [395, 12, 1.2], [560, 14, 1.4], [790, 16, 1.4], [1240, 16, 1.0], [1830, 14, 0.7], [2700, 10, 0.4]], 0.1);
  level(d, 0.17);
});

/** Roots and fibres parting: dry snaps in clusters. 1 s. */
const splinters = (kit: SfxKit) => kit.bake("monsters:splinters", 1, (d, sr) => {
  let t = 0.002;
  while (t < 0.95) {
    const cluster = 2 + Math.floor(Math.random() * 5), gain = rnd(0.35, 1) * (1 - 0.6 * t);
    for (let i = 0; i < cluster && t < 0.95; i += 1) {
      const hz = rnd(520, 1500);
      ring(d, sr, t, hz, gain * 0.7, rnd(0.012, 0.035));
      ring(d, sr, t, hz * 2.3, gain * 0.45, 0.012);
      ring(d, sr, t, hz * 4.1, gain * 0.25, 0.006);
      t += rnd(0.003, 0.016);
    }
    t += rnd(0.012, 0.07) * (1 + t);
  }
  level(d, 0.13);
});

/** Earth thrown up and raining back: soft lumps over crumbling soil. 1.3 s. */
const clods = (kit: SfxKit) => kit.bake("monsters:clods", 1.3, (d, sr) => {
  let low = 0, crumb = 0;
  for (let i = 0; i < d.length; i += 1) {
    if (Math.random() < 0.012) crumb = rnd(0.2, 1);
    crumb *= 0.9955;
    low += (rnd(-1, 1) - low) * 0.16;
    d[i] = low * crumb * 0.8 * Math.pow(1 - i / d.length, 1.6);
  }
  for (let i = 0; i < 46; i += 1) {
    const u = Math.pow(Math.random(), 1.7), hz = rnd(85, 330);
    ring(d, sr, u * 1.2, hz, rnd(0.3, 0.9) * (1 - 0.8 * u), rnd(0.03, 0.075));
  }
  level(d, 0.16);
});

/** A brute straining under a load, then letting go of it: climax at 0.72 s of 1 s. */
const EFFORT = 0.72;
const effort = (kit: SfxKit) => kit.bake("monsters:effort", 1, (d, sr) => {
  let phase = 0, cycle = 0, jitter = 1, breath = 0;
  for (let i = 0; i < d.length; i += 1) {
    const t = i / sr;
    // Pressed low, climbing as the load goes up, thrown out on the release.
    const f0 = 58 + 34 * Math.pow(Math.min(1, t / EFFORT), 1.6) - (t > EFFORT ? (t - EFFORT) * 130 : 0);
    phase += (f0 * jitter) / sr;
    if (phase >= 1) {
      phase -= 1;
      cycle += 1;
      // Loose folds: every cycle a little late, every other one weaker.
      jitter = rnd(0.94, 1.06) * (cycle % 2 ? 1.05 : 0.95);
    }
    const open = t < EFFORT ? 0.3 + 0.7 * Math.pow(t / EFFORT, 1.5) : Math.exp(-(t - EFFORT) * 11);
    const pulse = Math.exp(-phase * 13) * (cycle % 2 ? 1 : 0.62) - 0.075;
    breath += (rnd(-1, 1) - breath) * 0.55;
    d[i] = (pulse + breath * (0.1 + 0.32 * Math.exp(-phase * 5))) * open * Math.min(1, t / 0.05);
  }
  resonate(d, sr, [[190, 3, 0.8], [410, 5, 1.6], [830, 7, 1.1], [1650, 8, 0.5], [2550, 8, 0.28]], 0.06);
  level(d, 0.2);
});

/** Flesh giving way round something driven through it. 0.4 s. */
const wet = (kit: SfxKit) => kit.bake("monsters:wet", 0.4, (d, sr) => {
  let low = 0, gate = 0, target = 1;
  for (let i = 0; i < d.length; i += 1) {
    const u = i / d.length;
    if (Math.random() < 0.0016) target = rnd(0, 1);
    gate += (target - gate) * 0.006;
    low += (rnd(-1, 1) - low) * 0.3;
    d[i] = low * gate * Math.pow(1 - u, 1.5);
  }
  // Bubbles, each closing upward.
  for (let i = 0; i < 9; i += 1) {
    const at = Math.floor(rnd(0.01, 0.28) * sr), hz = rnd(260, 620), length = Math.floor(rnd(0.018, 0.04) * sr);
    let p = 0;
    for (let k = 0; k < length && at + k < d.length; k += 1) {
      p += (hz * (1 + (0.9 * k) / length)) / sr;
      d[at + k] += Math.sin(TAU * p) * 0.35 * Math.sin((Math.PI * k) / length);
    }
  }
  level(d, 0.17);
});

// ---------------------------------------------------------------------------
// Playing them.

type Points = [seconds: number, value: number][];

interface Cut {
  at: number;
  /** Gain over time, in seconds from `at`; ends the sound at its last point. */
  shape: Points;
  rate?: number;
  /** Seconds into the take. */
  from?: number;
  filter?: [type: BiquadFilterType, freq: number | Points, q?: number];
  out: AudioNode;
}

/** A gain following `points`; the caller connects something to it. */
function shaped(kit: SfxKit, at: number, points: Points, out: AudioNode): GainNode {
  const node = kit.ctx.createGain();
  kit.sweep(node.gain, points.map(([t, v]): [number, number] => [t, Math.max(0.0001, v)]), at, 0);
  node.connect(out);
  return node;
}

/** Plays a cut of a take. */
function cut(kit: SfxKit, take: AudioBuffer, { at, shape, rate = 1, from = 0, filter, out }: Cut) {
  const source = kit.ctx.createBufferSource();
  source.buffer = take;
  source.loop = true;
  source.playbackRate.value = rate;
  const length = shape[shape.length - 1][0];
  const gain = shaped(kit, at, shape, out);
  if (filter) {
    const node = kit.ctx.createBiquadFilter();
    node.type = filter[0];
    node.Q.value = filter[2] ?? 0.7;
    kit.sweep(node.frequency, filter[1], at, length);
    source.connect(node);
    node.connect(gain);
  } else source.connect(gain);
  source.start(at, from % take.duration);
  source.stop(at + length + 0.02);
}

/** Plays a recorded layer shaped like a cut, or returns null while the recordings are missing. */
const flesh = (kit: SfxKit, name: CreatureTake, { at, shape, rate = 1, out }: Pick<Cut, "at" | "shape" | "rate" | "out">) =>
  playTake(kit, name, { at, rate, length: shape[shape.length - 1][0], release: 0.02, out: shaped(kit, at, shape, out) });

/** Struck now, gone after `length`. */
const hit = (gain: number, length: number, attack = 0.001): Points => [[0, 0.0001], [attack, gain], [length, 0.0001]];
/** Struck, but with a body: it holds on for half its length before it goes. */
const bulk = (gain: number, length: number, attack = 0.002): Points => [[0, 0.0001], [attack, gain], [length * 0.5, gain * 0.42], [length, 0.0001]];
/** Grows until it arrives at `length`, then is cut off by whatever it ran into. */
const arrive = (gain: number, length: number, start = 0.08, tail = 0.035): Points =>
  [[0, 0.0001], [Math.min(0.04, length * 0.3), gain * start], [length * 0.55, gain * (start + 0.28)], [length, gain], [length + tail, 0.0001]];

/** Where a cue plays: rounded off so a pile of layers can never clip. `top` is the loudest it gets, `push` how dense. */
const mix = (kit: SfxKit, top: number, push = 0.6) => kit.group(push, kit.drive(2.3, kit.group(top)));

/** How much a heavier or lighter attacker drops or lifts the pitch. */
const pitch = (kit: SfxKit, weight: number) => kit.range(0.93, 1.07) * (1.14 - 0.28 * weight);

/** The crack of rock giving: a hard edge and the block's own dull, short note. */
function crack(kit: SfxKit, at: number, hz: number, gain: number, out: AudioNode) {
  kit.noise({ at, length: 0.05, gain: gain * 0.9, filter: "highpass", freq: [2600, 900], attack: 0.0006, out });
  kit.strike(at, [[hz, 1, 0.2], [hz * 1.58, 0.65, 0.13], [hz * 2.71, 0.4, 0.07], [hz * 4.3, 0.22, 0.035]], gain * 0.7, out);
}

/** Horn or bone splitting: dry, hollow, over at once. */
function boneCrack(kit: SfxKit, at: number, gain: number, out: AudioNode) {
  const hz = kit.range(620, 820);
  kit.noise({ at, length: 0.022, gain: gain * 0.8, filter: "bandpass", freq: [4200, 2200], q: 0.8, attack: 0.0005, out });
  kit.strike(at, [[hz, 0.9, 0.05], [hz * 2.17, 0.6, 0.032], [hz * 3.9, 0.32, 0.016]], gain * 0.7, out);
}

const flightSeconds = (duration: number | undefined, otherwise: number) => Math.max(0.12, duration ?? otherwise);

/** The brute roars as it starts its attack; without the recordings, a rough breath. */
const cry = (rank: "p" | "n" | "b" | "r" | "q" | "k"): Cue => (kit, at, { duration, weight }) =>
  playTake(kit, `monsters/${rank}-cry`, { at, length: duration, rate: 1.08 - 0.16 * weight + kit.range(-0.04, 0.04) })
  ?? (kit.noise({ at, length: 0.7, gain: 0.3, colour: "brown", freq: [260, 120], q: 1.2, attack: 0.08 }), at + 0.72);

export const MONSTERS_ATTACKS = {
  "p-cry": cry("p"),
  "n-cry": cry("n"),
  "b-cry": cry("b"),
  "r-cry": cry("r"),
  "q-cry": cry("q"),
  "k-cry": cry("k"),
  // --- Rook: the boulder -----------------------------------------------------

  /** Torn out of the ground and pressed overhead; `duration` runs to the release. */
  "r-heave": (kit, at, { duration, weight }) => {
    const length = flightSeconds(duration, 0.6), p = pitch(kit, weight), out = mix(kit, 0.52, 0.45);
    const torn = Math.max(0.1, length * 0.26);
    crack(kit, at, 175 * p, 0.45, out);
    cut(kit, grind(kit), { at, rate: 0.85 * p, from: kit.range(0, 1.6), shape: [[0, 0.0001], [0.015, 0.5], [torn, 1.15], [torn + 0.09, 0.12], [torn + 0.2, 0.0001]],
      filter: ["lowpass", [[0, 900], [torn, 3600]]], out });
    // Soil and chips dropping off it all the way up.
    cut(kit, clods(kit), { at: at + torn * 0.6, rate: 0.95 * p, shape: hit(0.7, Math.max(0.3, length), 0.02), out });
    cut(kit, rubble(kit), { at: at + torn, rate: 1.15 * p, from: 0.2, shape: hit(0.35, Math.max(0.25, length - torn), 0.02), out });
    // The brute under it: the strain peaks as the rock leaves the claws.
    const voice = kit.range(0.86, 1) * (1.08 - 0.16 * weight);
    const strain: Points = [[0, 0.0001], [0.03, 0.5], [length * 0.6, 0.8], [length, 1.5], [length + 0.05, 0.0001]];
    if (flesh(kit, "monsters/fx-strain", { at, rate: Math.max(0.65, Math.min(voice, 1.4 / length)), shape: strain, out }) !== null) {
      flesh(kit, "monsters/fx-throw", { at: at + length, rate: voice, shape: bulk(1.3, 0.4, 0.004), out });
    } else {
      const lead = Math.min(EFFORT - 0.02, (length - torn * 0.5) * voice);
      cut(kit, effort(kit), { at: at + Math.max(0, length - lead / voice), rate: voice, from: EFFORT - lead,
        shape: [[0, 0.0001], [0.05, 0.85], [lead / voice, 1.8], [lead / voice + 0.24, 0.0001]], out });
    }
    return at + length + 0.45;
  },

  /** Heavy and slow through the air, turning over as it comes; `duration` is the flight. */
  "r-flight": (kit, at, { duration, weight }) => {
    const length = flightSeconds(duration, 0.6), p = pitch(kit, weight), out = mix(kit, 0.62, 0.65);
    // Each corner it turns into the wind is one gust, closer together as it nears.
    const tumble = kit.ctx.createGain();
    tumble.gain.setValueAtTime(0.5, at);
    let t = kit.range(0.02, 0.05), step = kit.range(0.13, 0.16);
    while (t < length - 0.03) {
      tumble.gain.linearRampToValueAtTime(kit.range(0.85, 1.1), at + t);
      tumble.gain.linearRampToValueAtTime(0.35, at + Math.min(length - 0.01, t + step * 0.55));
      t += step;
      step = Math.max(0.08, step * 0.93);
    }
    tumble.gain.linearRampToValueAtTime(1.1, at + length);
    tumble.connect(out);
    // Gone within a frame of landing, so it does not pile onto the blow.
    const air = shaped(kit, at, arrive(1.5, length, 0.08, 0.018), tumble);
    kit.noise({ at, length: length + 0.09, gain: 1, colour: "pink", filter: "bandpass", freq: [[0, 210 * p], [length, 620 * p], [length + 0.09, 300 * p]], q: 0.9, attack: 0.005, hold: length, out: air });
    kit.noise({ at, length: length + 0.09, gain: 0.95, colour: "brown", filter: "lowpass", freq: [[0, 130 * p], [length, 280 * p]], q: 1.1, attack: 0.005, hold: length, out: air });
    // The rough face of it tearing the air: the part a small speaker carries.
    kit.noise({ at, length: length + 0.09, gain: 1.1, colour: "pink", filter: "bandpass", freq: [[0, 520 * p], [length, 1350 * p], [length + 0.09, 600 * p]], q: 0.8, rate: 0.7, attack: 0.005, hold: length, out: air });
    // Grit streaming off it.
    cut(kit, grind(kit), { at, rate: 1.5 * p, from: kit.range(0, 1.6), shape: arrive(0.2, length), filter: ["highpass", 1500], out: tumble });
    return at + length + 0.12;
  },

  /** It lands on the body and breaks up. */
  "r-hit": (kit, at, { weight }) => {
    const p = pitch(kit, weight), out = mix(kit, 0.78, 0.35);
    crack(kit, at, 148 * p, 0.95, out);
    crack(kit, at + kit.range(0.018, 0.032), 236 * p, 0.55, out);
    // The mass behind it, above where the engine's own boom sits.
    kit.tone({ at, length: 0.26, freq: [190 * p, 92 * p], gain: 0.6, type: "triangle", attack: 0.002, out });
    cut(kit, clods(kit), { at, rate: 0.72 * p, shape: hit(1.5, 0.5), out });
    cut(kit, grind(kit), { at: at + 0.01, rate: 0.7 * p, from: kit.range(0, 1.6), shape: hit(0.95, 0.3, 0.004), filter: ["lowpass", [[0, 5200], [0.3, 700]]], out });
    cut(kit, mass(kit), { at, rate: 0.8 * p, shape: bulk(1.1, 0.6), out });
    if (flesh(kit, "monsters/fx-crush", { at, rate: p, shape: bulk(1.2, 0.6), out }) === null) cut(kit, wet(kit), { at: at + 0.004, rate: 0.8, shape: hit(0.5, 0.2), out });
    // Fragments: the first fall together, the last rattle away.
    cut(kit, rubble(kit), { at: at + 0.012, rate: 0.82 * p, shape: [[0, 0.0001], [0.004, 1.5], [0.4, 0.75], [1.5, 0.0001]], out });
    return at + 1.55;
  },

  /** It drops off the body, bounces, and rolls out; `duration` is how long it stays. */
  "r-roll": (kit, at, { duration, weight }) => {
    const p = pitch(kit, weight), out = mix(kit, 0.45, 0.55), length = Math.min(0.95, flightSeconds(duration, 0.8));
    for (const [t, gain] of [[0, 0.8], [0.135, 0.32]]) {
      crack(kit, at + t, kit.range(118, 140) * p, gain, out);
      cut(kit, clods(kit), { at: at + t, rate: 0.7 * p, shape: hit(gain, 0.2), out });
      cut(kit, mass(kit), { at: at + t, rate: 0.85 * p, shape: bulk(gain, 0.3), out });
    }
    // Rolling over its own corners, each turn slower and softer than the last.
    let t = 0.19, step = 0.075, gain = 1.3;
    const lumps: Points = [[0, 0.0001], [0.14, 0.05]];
    while (t < length - 0.05 && step < 0.24) {
      lumps.push([t, gain], [t + step * 0.6, gain * 0.16]);
      t += step;
      step *= 1.24;
      gain *= 0.76;
    }
    lumps.push([t + 0.09, 0.0001]);
    cut(kit, grind(kit), { at, rate: 0.55 * p, from: kit.range(0, 1.6), shape: lumps, filter: ["lowpass", [[0, 1500], [length, 480]]], out });
    cut(kit, rubble(kit), { at: at + 0.02, rate: 1.1 * p, from: 0.3, shape: hit(0.55, length, 0.01), out });
    return at + Math.max(length, t + 0.09) + 0.05;
  },

  // --- Knight: spikes out of the sky ------------------------------------------

  /** Shards screaming down one after another; `duration` runs to the killing one. */
  "n-fall": (kit, at, { duration, weight }) => {
    const length = flightSeconds(duration, 0.55), p = pitch(kit, weight), out = mix(kit, 0.6, 0.6);
    const lands = [0, -0.21, -0.12, -0.04, 0.09].map((o, i) => (i ? o + kit.range(-0.03, 0.03) : 0));
    lands.forEach((offset, i) => {
      const land = length + offset, fall = Math.min(land, kit.range(0.4, 0.5));
      if (fall < 0.12) return;
      const from = at + Math.max(0, land - fall), kill = i === 0;
      // Falling past, so each one slides down as it comes. The big one is lowest.
      const top = (kill ? 1900 : kit.range(2300, 3700)) * p, end = top * kit.range(0.28, 0.36);
      const gain = kill ? 1.1 : kit.range(0.6, 0.85);
      const body = shaped(kit, from, arrive(gain, fall, 0.06, 0.025), out);
      // A whistle is mostly breath: narrow noise, with a thread of tone that flutters as the shard spins.
      kit.noise({ at: from, length: fall + 0.03, gain: 4.2, colour: "pink", filter: "bandpass", freq: [top, end], q: 16, attack: 0.004, hold: fall, out: body });
      const thread = kit.tone({ at: from, length: fall + 0.03, freq: [top * 1.01, end * 1.01], gain: 0.17, type: "triangle", attack: 0.02, hold: fall, out: body });
      if (kill) {
        const flutter = kit.ctx.createOscillator(), depth = kit.ctx.createGain();
        flutter.frequency.value = kit.range(23, 31);
        depth.gain.value = 45;
        flutter.connect(depth);
        depth.connect(thread.detune);
        flutter.start(from);
        flutter.stop(from + fall + 0.05);
      }
    });
    // The air they push ahead of them.
    const rush = shaped(kit, at, arrive(0.8, length, 0.05), out);
    kit.noise({ at, length: length + 0.08, gain: 1.6, colour: "pink", filter: "bandpass", freq: [[0, 1500], [length, 560]], q: 0.6, attack: 0.01, hold: length, out: rush });
    return at + length + 0.2;
  },

  /** One of the ring stabbing into the floor. Cheap: eight land in under half a second. */
  "n-stab": (kit, at, { weight }) => {
    const p = kit.range(0.82, 1.22) * (1.12 - 0.24 * weight), out = kit.group(0.4);
    kit.noise({ at, length: 0.03, gain: 0.55, filter: "bandpass", freq: [3600 * p, 1500 * p], q: 0.7, attack: 0.0006, out });
    kit.tone({ at, length: 0.12, freq: [330 * p, 215 * p], gain: 0.6, type: "triangle", attack: 0.001, out });
    kit.tone({ at, length: 0.045, freq: 890 * p, gain: 0.3, attack: 0.001, out });
    cut(kit, mass(kit), { at, rate: 1.35 * p, shape: bulk(0.9, 0.24), out });
    cut(kit, rubble(kit), { at: at + 0.004, rate: 1.25 * p, from: kit.range(0, 0.3), shape: hit(0.95, 0.2), out });
    return at + 0.23;
  },

  /** The great one: through the body, into the stone, and left there quivering. */
  "n-hit": (kit, at, { weight }) => {
    const p = pitch(kit, weight), out = mix(kit, 0.78, 0.47);
    boneCrack(kit, at, 1, out);
    cut(kit, wet(kit), { at, rate: kit.range(0.9, 1.1), shape: hit(1.25, 0.26), out });
    flesh(kit, "monsters/fx-gore", { at, rate: kit.range(0.95, 1.08), shape: bulk(1.3, 0.5), out });
    cut(kit, mass(kit), { at: at + 0.02, rate: 1.05 * p, shape: bulk(1.2, 0.5), out });
    // Point into flagstone a breath after the body.
    crack(kit, at + 0.02, 255 * p, 0.85, out);
    boneCrack(kit, at + kit.range(0.04, 0.055), 0.5, out);
    cut(kit, rubble(kit), { at: at + 0.022, rate: 1.05 * p, shape: hit(1.45, 0.75, 0.003), out });
    cut(kit, clods(kit), { at: at + 0.02, rate: 0.9 * p, shape: hit(0.9, 0.3), out });
    // The shaft shivers at the rate it does on screen, dying in a third of a second.
    const shiver = kit.ctx.createGain(), wobble = kit.ctx.createOscillator(), depth = kit.ctx.createGain();
    shiver.gain.value = 0.55;
    depth.gain.value = 0.45;
    wobble.frequency.value = 17.5;
    wobble.connect(depth);
    depth.connect(shiver.gain);
    wobble.start(at);
    wobble.stop(at + 0.55);
    shiver.connect(out);
    kit.tone({ at: at + 0.025, length: 0.45, freq: [168 * p, 158 * p], gain: 0.4, type: "triangle", attack: 0.006, out: shiver });
    kit.tone({ at: at + 0.025, length: 0.3, freq: 421 * p, gain: 0.2, attack: 0.004, out: shiver });
    return at + 0.82;
  },

  /** The spikes crumble and slide back into the floor; `duration` until they are gone. */
  "n-crumble": (kit, at, { duration, weight }) => crumble(kit, at, flightSeconds(duration, 0.6), weight, 1.35),

  // --- Bishop: roots and vines -------------------------------------------------

  /** Something pushing up from below; `duration` runs to the burst. */
  "b-crack": (kit, at, { duration, weight }) => {
    const length = flightSeconds(duration, 0.36), p = pitch(kit, weight), out = mix(kit, 0.36, 0.52);
    cut(kit, clods(kit), { at, rate: 0.62 * p, from: 0.02, shape: arrive(1.6, length, 0.25), out });
    cut(kit, splinters(kit), { at, rate: 0.62 * p, from: kit.range(0, 0.3), shape: arrive(1.3, length, 0.2), filter: ["lowpass", [[0, 700], [length, 2600]]], out });
    // Something alive is doing the pushing.
    flesh(kit, "monsters/fx-growl", { at, rate: 1.1 * p, shape: arrive(0.6, length, 0.35), out });
    kit.noise({ at, length: length + 0.05, gain: 0.55, colour: "brown", filter: "lowpass", freq: [[0, 110], [length, 260]], attack: length * 0.9, out });
    return at + length + 0.1;
  },

  /** The earth tears open and the vines whip out of it. */
  "b-burst": (kit, at, { weight }) => {
    const p = pitch(kit, weight), out = mix(kit, 0.62, 0.5);
    kit.noise({ at, length: 0.16, gain: 1.1, colour: "pink", filter: "lowpass", freq: [2400, 300], attack: 0.002, out });
    kit.tone({ at, length: 0.2, freq: [150 * p, 78 * p], gain: 0.55, type: "triangle", attack: 0.002, out });
    cut(kit, clods(kit), { at, rate: 0.95 * p, shape: hit(1.7, 1.05), out });
    cut(kit, splinters(kit), { at, rate: 0.9 * p, shape: hit(1.15, 0.42), out });
    flesh(kit, "monsters/fx-lash", { at, rate: p, shape: bulk(0.9, 0.55), out });
    // Five stems lashing upward, not quite together.
    for (let i = 0; i < 3; i += 1) {
      const from = at + 0.01 + i * 0.035 + kit.range(0, 0.02), span = kit.range(0.13, 0.19);
      kit.noise({ at: from, length: span, gain: 0.6, colour: "pink", filter: "bandpass", freq: [420, kit.range(1500, 2300)], q: 2.2, attack: span * 0.7, out });
    }
    return at + 1.1;
  },

  /** Winding round it, creaking harder the tighter they get; `duration` runs to the kill. */
  "b-coil": (kit, at, { duration, weight }) => {
    const length = flightSeconds(duration, 0.5), p = pitch(kit, weight), out = mix(kit, 0.56, 0.55);
    // Two stems straining at once. Both reach the end of their strain together.
    for (const [rate, gain] of [[0.85 * p, 1.35], [1.32 * p, 0.6]]) {
      const from = Math.max(0, 1.42 - length * rate);
      cut(kit, creak(kit), { at, rate, from, shape: arrive(gain, length, 0.22), out });
    }
    flesh(kit, "monsters/fx-slither", { at, rate: 1.1 * p, shape: arrive(0.9, length, 0.4), out });
    // Bark dragging over itself.
    kit.noise({ at, length: length + 0.05, gain: 0.5, colour: "pink", filter: "bandpass", freq: [[0, 650], [length, 1500]], q: 1, rate: 0.6, attack: length * 0.85, out });
    cut(kit, splinters(kit), { at, rate: 1.1 * p, from: kit.range(0, 0.4), shape: arrive(0.5, length, 0.1), out });
    return at + length + 0.1;
  },

  /** Yanked tight: rope-taut wood, ribs, a snapped stem. */
  "b-grip": (kit, at, { weight }) => {
    const p = pitch(kit, weight), out = mix(kit, 0.78, 0.47);
    // A taut stem struck: wooden, short, no ring.
    kit.strike(at, [[196 * p, 1, 0.16], [392 * p, 0.7, 0.1], [610 * p, 0.55, 0.07], [1290 * p, 0.3, 0.03]], 0.75, out);
    kit.noise({ at, length: 0.045, gain: 0.8, filter: "bandpass", freq: [2600, 1000], q: 0.8, attack: 0.0008, out });
    boneCrack(kit, at + 0.028, 0.7, out);
    boneCrack(kit, at + kit.range(0.07, 0.1), 0.45, out);
    cut(kit, splinters(kit), { at, rate: 0.8 * p, shape: hit(1.6, 0.4), out });
    cut(kit, wet(kit), { at: at + 0.02, rate: 0.75, shape: hit(0.6, 0.3), out });
    flesh(kit, "monsters/fx-crush", { at, rate: 1.12 * p, shape: bulk(1.1, 0.5), out });
    cut(kit, mass(kit), { at, rate: 0.95 * p, shape: bulk(0.9, 0.45), out });
    // The squeeze goes on after the snap.
    cut(kit, creak(kit), { at: at + 0.03, rate: 0.7 * p, from: 0.85, shape: [[0, 0.0001], [0.03, 1], [0.35, 0.55], [0.75, 0.0001]], out });
    return at + 0.85;
  },

  /** Hauled down into the soil; `duration` until the ground has closed. */
  "b-drag": (kit, at, { duration, weight }) => {
    const length = flightSeconds(duration, 1.5), p = pitch(kit, weight), out = mix(kit, 0.4, 0.5);
    flesh(kit, "monsters/fx-slither", { at, rate: Math.max(0.7, Math.min(1, 1.75 / length)) * p, shape: [[0, 0.0001], [0.04, 0.6], [length * 0.7, 0.4], [length, 0.0001]], out });
    // Three pulls, each one a drag through earth and a low groan of wood.
    const pull = length / 3;
    for (let i = 0; i < 3; i += 1) {
      const from = at + i * pull + (i ? kit.range(-0.04, 0.04) : 0), gain = 1 - 0.2 * i;
      const shape: Points = [[0, 0.0001], [pull * 0.35, gain], [pull * 0.7, gain * 0.45], [pull * 1.1, 0.0001]];
      cut(kit, clods(kit), { at: from, rate: kit.range(0.55, 0.7) * p, from: kit.range(0, 0.15), shape: shape.map(([t, v]): [number, number] => [t, v * 1.5]), out });
      cut(kit, creak(kit), { at: from, rate: (0.58 - 0.07 * i) * p, from: kit.range(0.3, 0.7), shape: shape.map(([t, v]): [number, number] => [t, v * 0.7]), out });
    }
    kit.noise({ at, length, gain: 0.5, colour: "pink", filter: "lowpass", freq: [[0, 420], [length, 170]], rate: 0.5, attack: 0.2, hold: length * 0.4, out });
    return at + length + 0.1;
  },

  // --- King: the two walls -------------------------------------------------------

  /** The floor splitting along two lines; `duration` until the walls break out. */
  "k-rumble": (kit, at, { duration, weight }) => {
    const length = flightSeconds(duration, 0.32), p = pitch(kit, weight), out = mix(kit, 0.44, 0.45);
    kit.noise({ at, length: length + 0.06, gain: 0.9, colour: "brown", filter: "lowpass", freq: [[0, 90], [length, 240]], q: 1, attack: length * 0.9, out });
    cut(kit, grind(kit), { at, rate: 0.5 * p, from: kit.range(0, 1.6), shape: arrive(2.2, length, 0.15), filter: ["lowpass", [[0, 900], [length, 2200]]], out });
    flesh(kit, "monsters/fx-growl", { at, rate: 0.95 * p, shape: arrive(0.5, length, 0.35), out });
    cut(kit, rubble(kit), { at, rate: 0.85 * p, from: kit.range(0.1, 0.3), shape: arrive(2, length, 0.2), out });
    return at + length + 0.1;
  },

  /** Two slabs shoved up out of the floor; `duration` until they stand. */
  "k-rise": (kit, at, { duration, weight }) => {
    const length = flightSeconds(duration, 0.38), p = pitch(kit, weight), out = mix(kit, 0.54, 0.5);
    crack(kit, at, 162 * p, 0.8, out);
    crack(kit, at + kit.range(0.02, 0.045), 205 * p, 0.55, out);
    cut(kit, rubble(kit), { at, rate: 0.9 * p, shape: hit(1, 0.7), out });
    cut(kit, mass(kit), { at, rate: 0.8 * p, shape: bulk(0.9, 0.5), out });
    const shape: Points = [[0, 0.0001], [0.02, 1.1], [length * 0.6, 0.95], [length, 0.35], [length + 0.12, 0.0001]];
    cut(kit, grind(kit), { at, rate: 0.62 * p, from: kit.range(0, 1.6), shape, filter: ["lowpass", [[0, 1300], [length, 3000]]], out });
    // The second wall, a little out of step.
    cut(kit, grind(kit), { at: at + 0.015, rate: 0.74 * p, from: kit.range(0, 1.6), shape: shape.map(([t, v]): [number, number] => [t, v * 0.7]), filter: ["lowpass", 2200], out });
    return at + Math.max(length + 0.15, 0.75);
  },

  /** Grinding in from both sides and then rushing; `duration` runs to the slam. */
  "k-rush": (kit, at, { duration, weight }) => {
    const length = flightSeconds(duration, 0.35), p = pitch(kit, weight), out = mix(kit, 0.72, 0.75);
    const shape = arrive(0.95, length, 0.4, 0.03);
    cut(kit, grind(kit), { at, rate: 0.72 * p, from: kit.range(0, 1.6), shape, filter: ["lowpass", [[0, 1200], [Math.max(0.05, length - 0.12), 1700], [length, 5200]]], out });
    cut(kit, grind(kit), { at, rate: 1.02 * p, from: kit.range(0, 1.6), shape: arrive(0.6, length, 0.3, 0.03), out });
    // The last stretch: the air squeezed out from between them.
    const rush = Math.min(length, 0.16);
    kit.noise({ at: at + length - rush, length: rush + 0.03, gain: 1.3, colour: "pink", filter: "bandpass", freq: [[0, 500], [rush, 2100]], q: 1, attack: rush, out });
    return at + length + 0.08;
  },

  /** Shut: two slabs meeting flat, everything between them breaking. */
  "k-clap": (kit, at, { weight }) => {
    const p = pitch(kit, weight), out = mix(kit, 0.8, 0.34);
    // Flat faces meeting: the widest, hardest edge in the army.
    kit.noise({ at, length: 0.09, gain: 1.5, filter: "lowpass", freq: [9000, 1100], attack: 0.0005, out });
    crack(kit, at, 131 * p, 1, out);
    crack(kit, at + 0.009, 187 * p, 0.8, out);
    kit.tone({ at, length: 0.3, freq: [205 * p, 98 * p], gain: 0.6, type: "triangle", attack: 0.001, out });
    boneCrack(kit, at + 0.03, 0.7, out);
    boneCrack(kit, at + kit.range(0.055, 0.08), 0.5, out);
    cut(kit, wet(kit), { at: at + 0.006, rate: 0.7, shape: hit(0.8, 0.3), out });
    flesh(kit, "monsters/fx-crush", { at, rate: 0.85 * p, shape: bulk(1.1, 0.65), out });
    cut(kit, mass(kit), { at, rate: 0.7 * p, shape: bulk(1.1, 0.7), out });
    cut(kit, grind(kit), { at: at + 0.02, rate: 0.5 * p, from: kit.range(0, 1.6), shape: hit(0.9, 0.5, 0.01), filter: ["lowpass", [[0, 3000], [0.5, 400]]], out });
    cut(kit, rubble(kit), { at: at + 0.02, rate: 0.74 * p, shape: [[0, 0.0001], [0.005, 1.3], [0.45, 0.65], [1.7, 0.0001]], out });
    // Thrown back by the hall.
    kit.noise({ at: at + 0.055, length: 0.6, gain: 0.3, colour: "pink", filter: "lowpass", freq: [1500, 260], attack: 0.03, out });
    return at + 1.75;
  },

  /** The walls draw apart and sink; `duration` until the floor has closed. */
  "k-part": (kit, at, { duration, weight }) => {
    const length = flightSeconds(duration, 0.8), p = pitch(kit, weight), out = mix(kit, 0.5);
    cut(kit, grind(kit), { at, rate: 0.6 * p, from: kit.range(0, 1.6),
      shape: [[0, 0.0001], [0.02, 0.8], [length * 0.35, 0.3], [length * 0.45, 0.7], [length * 0.95, 0.85], [length + 0.05, 0.0001]], filter: ["lowpass", [[0, 2400], [length, 600]]], out });
    cut(kit, rubble(kit), { at: at + 0.02, rate: 0.9 * p, from: 0.15, shape: hit(0.6, length, 0.02), out });
    // The floor closing over them.
    crack(kit, at + length, 122 * p, 0.6, out);
    cut(kit, clods(kit), { at: at + length, rate: 0.7 * p, shape: hit(0.9, 0.4), out });
    return at + length + 0.45;
  },

  // --- Queen: horns through the floor ------------------------------------------

  /** The flagstone splitting from below; `duration` runs to the central spine. */
  "q-crack": (kit, at, { duration, weight }) => {
    const length = flightSeconds(duration, 0.28), p = pitch(kit, weight), out = mix(kit, 0.42, 0.5);
    kit.noise({ at, length: length + 0.06, gain: 0.7, colour: "brown", filter: "lowpass", freq: [[0, 120], [length, 320]], q: 1, attack: length * 0.9, out });
    cut(kit, grind(kit), { at, rate: 1.05 * p, from: kit.range(0, 1.6), shape: arrive(2, length, 0.2, 0.04), filter: ["bandpass", [[0, 500], [length, 1700]], 0.7], out });
    flesh(kit, "monsters/fx-growl", { at, rate: 1.25 * p, shape: arrive(0.65, length, 0.35, 0.04), out });
    cut(kit, rubble(kit), { at, rate: 1.2 * p, from: kit.range(0, 0.2), shape: arrive(1.7, length, 0.25, 0.04), out });
    return at + length + 0.1;
  },

  /** One horn of the ring breaking the surface. Cheap: seven come in a sixth of a second. */
  "q-horn": (kit, at, { weight }) => {
    const p = kit.range(0.85, 1.2) * (1.12 - 0.24 * weight), out = kit.group(0.45);
    kit.noise({ at, length: 0.025, gain: 0.8, filter: "bandpass", freq: [3000 * p, 1300 * p], q: 0.8, attack: 0.0006, out });
    // Horn is hollow: a rising, knuckly note as it grows out of the hole.
    kit.tone({ at, length: 0.13, freq: [340 * p, 560 * p], gain: 0.5, type: "triangle", attack: 0.002, out });
    kit.tone({ at, length: 0.05, freq: [1180 * p, 1500 * p], gain: 0.2, attack: 0.001, out });
    // Tearing through: the recording, or a duller knock.
    if (flesh(kit, "monsters/fx-rip", { at, rate: 0.95 * p, shape: bulk(1, 0.24), out }) === null) cut(kit, mass(kit), { at, rate: 1.5 * p, shape: bulk(0.8, 0.2), out });
    cut(kit, rubble(kit), { at, rate: 1.3 * p, from: kit.range(0, 0.25), shape: hit(0.9, 0.18), out });
    return at + 0.21;
  },

  /** The spine: up through the stone, through the body and out of the top. */
  "q-pierce": (kit, at, { weight }) => {
    const p = pitch(kit, weight), out = mix(kit, 0.78, 0.47);
    boneCrack(kit, at, 1, out);
    crack(kit, at + 0.003, 228 * p, 0.8, out);
    // Horn sliding through: a short scrape that climbs with it.
    cut(kit, grind(kit), { at, rate: 1.5 * p, from: kit.range(0, 1.6), shape: hit(0.9, 0.2, 0.004), filter: ["bandpass", [[0, 900], [0.2, 2800]], 1.4], out });
    kit.tone({ at, length: 0.24, freq: [236 * p, 372 * p], gain: 0.34, type: "triangle", attack: 0.003, out });
    cut(kit, wet(kit), { at: at + 0.012, rate: kit.range(0.85, 1), shape: hit(1.3, 0.34), out });
    flesh(kit, "monsters/fx-gore", { at, rate: kit.range(0.86, 0.98), shape: bulk(1.4, 0.55), out });
    cut(kit, mass(kit), { at, rate: 1.15 * p, shape: bulk(1, 0.45), out });
    boneCrack(kit, at + kit.range(0.045, 0.065), 0.7, out);
    boneCrack(kit, at + kit.range(0.1, 0.13), 0.4, out);
    cut(kit, rubble(kit), { at: at + 0.006, rate: 1.02 * p, shape: hit(1.35, 0.85, 0.003), out });
    return at + 0.9;
  },

  /** The horns shiver and draw back down; `duration` until they are gone. */
  "q-sink": (kit, at, { duration, weight }) => crumble(kit, at, flightSeconds(duration, 0.5), weight, 1.1),

  // --- Pawn: the slab ------------------------------------------------------------

  /** Claws hooked under the flagstone and a grunt; `duration` runs to the blow. */
  "p-heave": (kit, at, { duration, weight }) => {
    const length = flightSeconds(duration, 0.36), p = pitch(kit, weight) * 1.1, out = mix(kit, 0.54, 0.55);
    // Claws finding the edge.
    for (let i = 0; i < 3; i += 1) boneCrack(kit, at + i * 0.028 + kit.range(0, 0.012), 0.35, out);
    cut(kit, grind(kit), { at, rate: 1.05 * p, from: kit.range(0, 1.6), shape: arrive(0.9, length, 0.25, 0.05), filter: ["lowpass", [[0, 1100], [length, 3200]]], out });
    // Smaller than the rook, so a higher, shorter strain.
    const grunt: Points = [[0, 0.0001], [0.02, 0.7], [length, 1.3], [length + 0.16, 0.0001]];
    if (flesh(kit, "monsters/fx-lift", { at, rate: Math.max(0.7, Math.min(kit.range(1, 1.12) * (1.08 - 0.16 * weight), 0.8 / length)), shape: grunt, out }) === null) {
      const voice = kit.range(1.22, 1.38), lead = Math.min(EFFORT - 0.02, length * voice);
      cut(kit, effort(kit), { at: at + Math.max(0, length - lead / voice), rate: voice, from: EFFORT - lead,
        shape: [[0, 0.0001], [0.04, 0.5], [lead / voice, 1.1], [lead / voice + 0.16, 0.0001]], out });
    }
    // Arms and stone coming up together.
    const swing = Math.min(length, 0.18);
    kit.noise({ at: at + length - swing, length: swing + 0.05, gain: 0.7, colour: "pink", filter: "bandpass", freq: [[0, 350], [swing, 1100]], q: 1.1, attack: swing, out });
    return at + length + 0.22;
  },

  /** The slab wrenched out of its bed and thrown over; `duration` is its time in the air. */
  "p-flip": (kit, at, { duration, weight }) => {
    const length = flightSeconds(duration, 0.75), p = pitch(kit, weight), out = mix(kit, 0.62, 0.62);
    crack(kit, at, 212 * p, 0.95, out);
    cut(kit, wet(kit), { at, rate: 1, shape: hit(0.6, 0.14), out });
    cut(kit, grind(kit), { at, rate: 0.95 * p, from: kit.range(0, 1.6), shape: hit(1.15, 0.24, 0.003), filter: ["lowpass", [[0, 4200], [0.24, 1000]]], out });
    cut(kit, mass(kit), { at, rate: 1.05 * p, shape: bulk(0.9, 0.4), out });
    // Earth it was bedded in, falling from it.
    cut(kit, clods(kit), { at, rate: 1.05 * p, shape: hit(1.25, 0.7), out });
    cut(kit, rubble(kit), { at: at + 0.01, rate: 1.15 * p, shape: hit(0.85, 0.6), out });
    // A flat thing turning over: a gust each time its face meets the air.
    for (const [t, gain] of [[0.34, 0.5], [0.78, 0.75]]) {
      const span = length * 0.38;
      kit.noise({ at: at + length * t - span / 2, length: span, gain, colour: "pink", filter: "bandpass", freq: [[0, 240], [span * 0.5, 560], [span, 260]], q: 1.1, attack: span * 0.5, out });
    }
    return at + Math.max(0.75, length);
  },

  /** It comes down flat and breaks. */
  "p-crash": (kit, at, { weight }) => {
    const p = pitch(kit, weight), out = mix(kit, 0.54, 0.6);
    // One edge, then the face.
    crack(kit, at, 330 * p, 0.6, out);
    crack(kit, at + kit.range(0.022, 0.035), 178 * p, 0.9, out);
    kit.noise({ at: at + 0.025, length: 0.12, gain: 0.8, colour: "pink", filter: "lowpass", freq: [3200, 500], attack: 0.001, out });
    cut(kit, mass(kit), { at: at + 0.025, rate: 0.9 * p, shape: bulk(1.1, 0.5), out });
    cut(kit, rubble(kit), { at: at + 0.028, rate: 1 * p, shape: hit(1.4, 0.95, 0.003), out });
    cut(kit, clods(kit), { at: at + 0.02, rate: 0.85 * p, shape: hit(0.7, 0.3), out });
    return at + 1.02;
  },
} satisfies Record<string, Cue>;

/** Horn or bone going back down its hole, shedding chips. `bright` lifts it for bone. */
function crumble(kit: SfxKit, at: number, length: number, weight: number, bright: number): number {
  const p = pitch(kit, weight) * bright, out = mix(kit, 0.56, 0.85);
  cut(kit, rubble(kit), { at, rate: 1.1 * p, from: 0.1, shape: [[0, 0.0001], [0.02, 0.9], [length * 0.6, 0.6], [length + 0.25, 0.0001]], out });
  cut(kit, grind(kit), { at, rate: 0.95 * p, from: kit.range(0, 1.6), shape: [[0, 0.0001], [length * 0.3, 0.4], [length * 0.85, 0.65], [length + 0.06, 0.0001]], filter: ["bandpass", [[0, 1500], [length, 500]], 0.8], out });
  return at + length + 0.3;
}
