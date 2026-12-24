import { playTake, type TakeOptions } from "./creatures";
import type { Cue, SfxKit } from "./kit";

/**
 * The dinosaurs' attacks, after their living relatives. The big theropods rumble
 * with the mouth shut and bellow as it opens, like a crocodilian (pulses around
 * 35-80 Hz through a long tract, not a mammal's roar); the small ones hiss, rasp
 * and chirp like ground birds; a footfall is a short dull thud with grit under it.
 * Throats and textures are baked sample by sample, so a cue costs a few nodes.
 */

const TAU = Math.PI * 2;

// ------------------------------------------------------------------ players

interface Shot {
  gain: number;
  rate?: number;
  /** Seconds to silence; the whole take when left out. */
  length?: number;
  attack?: number;
  hold?: number;
  offset?: number;
  /** Repeats a seamless take; needs a `length`. */
  loop?: boolean;
  out?: AudioNode;
}

/** Plays a baked take; `length` puts an envelope on it. Returns when it is over. */
function shot(kit: SfxKit, take: AudioBuffer, at: number, spec: Shot): number {
  const rate = spec.rate ?? 1;
  const source = kit.ctx.createBufferSource();
  source.buffer = take;
  source.playbackRate.value = rate;
  source.loop = spec.loop ?? false;
  const length = spec.length ?? (take.duration - (spec.offset ?? 0)) / rate;
  source.connect(spec.length === undefined ? kit.group(spec.gain, spec.out)
    : kit.envelope(at, length, spec.gain, spec.attack ?? 0.002, spec.hold ?? 0, spec.out));
  if (source.loop) {
    // The fold starts and ends 80 ms in from the edges of the take.
    source.loopStart = 0.08;
    source.loopEnd = take.duration;
  }
  source.start(at, spec.offset ?? 0);
  source.stop(at + length + 0.02);
  return at + length;
}

/** Where an impact's layers meet: saturated, so the first spike is rounded off and the flesh behind it comes up. */
const punch = (kit: SfxKit, gain: number, amount: number) => kit.drive(amount, kit.group(gain));

/** The recorded body of a blow (tools/creature-voices/dinosaurs-fx.mjs), under its synthesised edge. Returns its end, or `at` when the recordings are missing. */
const flesh = (kit: SfxKit, name: "jaws" | "gore" | "slam" | "foot" | "claw", spec: TakeOptions): number => playTake(kit, `dinosaurs/fx-${name}`, spec) ?? spec.at;

/** Heavier animals play lower: 1 at the default weight of 0.5. */
const pitch = (weight: number) => 1.15 - 0.3 * weight;

// ------------------------------------------------------------------ takes

function normalise(data: Float32Array, top = 1): void {
  let peak = 0;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  if (peak > 0) for (let i = 0; i < data.length; i += 1) data[i] *= top / peak;
}

/** Adds one damped ring to a take: a crack, a grain, a bubble (`rise` bends it upward). */
function ring(data: Float32Array, rate: number, at: number, hz: number, decay: number, gain: number, rise = 0): void {
  const start = Math.floor(at * rate), count = Math.min(data.length - start, Math.floor(decay * 7 * rate));
  let phase = 0;
  for (let i = 0; i < count; i += 1) {
    const t = i / rate;
    phase += (TAU * hz * (1 + (rise * t) / decay)) / rate;
    data[start + i] += gain * Math.exp(-t / decay) * Math.sin(phase);
  }
}

const between = (lo: number, hi: number) => lo + (hi - lo) * Math.random();

let seed = 1;
/** White noise from a small generator: a throat draws one a sample, and Math.random costs several times as much. */
function white(): number {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  return seed / 0x80000000;
}

/** Bone giving way: a hard first crack, then splinters thinning out over a third of a second. */
const crunchTake = (kit: SfxKit) => kit.bake("dino:crunch", 0.45, (data, rate) => {
  for (let i = 0; i < 26; i += 1) {
    const u = i / 26, at = i === 0 ? 0 : 0.32 * Math.pow(u, 1.4) + between(0, 0.012);
    const level = (i === 0 ? 1 : between(0.25, 0.85)) * (1 - 0.7 * u);
    ring(data, rate, at, between(650, 1500), between(0.003, 0.007), level);
    ring(data, rate, at, between(1900, 4200), between(0.0012, 0.003), level * 0.8);
    if (i % 4 === 0) ring(data, rate, at, between(240, 420), 0.012, level * 0.7);
  }
  normalise(data);
});

/** Hide and flesh parting: stick-slip, a hundred-odd small rips a second that speed up as it goes. */
const tearTake = (kit: SfxKit) => kit.bake("dino:tear", 0.6, (data, rate) => {
  for (let at = 0; at < 0.59; at += between(0.002, 0.012) * (1.2 - at)) {
    const level = between(0.2, 1);
    ring(data, rate, at, between(700, 1600), 0.0022, level);
    ring(data, rate, at, between(1900, 4600), 0.0011, level * 0.7);
  }
  normalise(data);
});

/** Wet flesh: small bubbles, each ringing upward as it closes, over a soft slosh. */
const wetTake = (kit: SfxKit) => kit.bake("dino:wet", 0.4, (data, rate) => {
  let low = 0, lower = 0;
  for (let i = 0; i < data.length; i += 1) {
    const t = i / rate;
    low += (Math.random() * 2 - 1 - low) * 0.09;
    lower += (low - lower) * 0.02;
    data[i] = (low - lower) * 1.6 * Math.exp(-t * 11) * (0.6 + 0.4 * Math.sin(TAU * 27 * t));
  }
  for (let i = 0; i < 34; i += 1) ring(data, rate, 0.27 * Math.pow(i / 34, 1.3), between(260, 1300), between(0.002, 0.006), between(0.08, 0.34) * (1 - i / 44), 0.1);
  normalise(data);
});

/** One heavy foot: the pad's dull thud, the ground pressed under it, then grit rolling away. */
const stepTake = (kit: SfxKit) => kit.bake("dino:step", 0.4, (data, rate) => {
  let low = 0, lower = 0;
  for (let i = 0; i < data.length; i += 1) {
    const t = i / rate;
    low += (Math.random() * 2 - 1 - low) * 0.05;
    lower += (low - lower) * 0.3;
    data[i] = lower * 2.6 * Math.exp(-t * 24) * Math.min(1, t / 0.003);
  }
  ring(data, rate, 0, 118, 0.035, 0.7, -0.05);
  ring(data, rate, 0, 66, 0.06, 0.6, -0.04);
  for (let i = 0; i < 34; i += 1) {
    const at = 0.012 + 0.3 * Math.pow(Math.random(), 1.8);
    ring(data, rate, at, between(1100, 3800), between(0.0008, 0.0025), between(0.02, 0.11) * (1 - at * 2));
  }
  normalise(data);
});

/** A slab of muscle taking a flat blow: the slap of skin, then the flesh shaking under it. */
const slapTake = (kit: SfxKit) => kit.bake("dino:slap", 0.38, (data, rate) => {
  let mid = 0, low = 0;
  for (let i = 0; i < data.length; i += 1) {
    const t = i / rate, white = Math.random() * 2 - 1;
    mid += (white - mid) * 0.28;
    low += (mid - low) * 0.05;
    data[i] = (mid - low) * 1.5 * Math.exp(-t * 95) + low * 3.2 * Math.exp(-t * 12) * (0.55 + 0.45 * Math.cos(TAU * 31 * t));
  }
  ring(data, rate, 0, 172, 0.045, 0.75, -0.06);
  normalise(data);
});

/** Dry remains settling: thousands of specks, thick at first and then the last few running down. */
const dustTake = (kit: SfxKit) => kit.bake("dino:dust", 1.6, (data, rate) => {
  let low = 0, high = 0;
  for (let i = 0; i < data.length; i += 1) {
    const t = i / data.length;
    low += (Math.random() * 2 - 1 - low) * 0.32;
    high += (low - high) * 0.06;
    data[i] = (low - high) * 0.16 * Math.min(1, t * 6) * Math.pow(1 - t, 1.6);
  }
  for (let i = 0; i < 520; i += 1) {
    const u = Math.pow(Math.random(), 1.5);
    ring(data, rate, u * 1.55, between(1400, 6200), between(0.0004, 0.0016), between(0.05, 0.4) * (1 - 0.7 * u));
  }
  for (let i = 0; i < 16; i += 1) ring(data, rate, 0.05 + 1.1 * Math.random(), between(420, 900), 0.003, between(0.06, 0.16));
  normalise(data);
});

/** One beat of a feathered wing: soft air with the vanes rattling in it. */
const flapTake = (kit: SfxKit) => kit.bake("dino:flap", 0.14, (data, rate) => {
  let mid = 0, low = 0;
  for (let i = 0; i < data.length; i += 1) {
    const u = i / data.length, t = i / rate;
    mid += (Math.random() * 2 - 1 - mid) * 0.22;
    low += (mid - low) * 0.05;
    data[i] = (mid - low) * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.6)), 2) * (0.65 + 0.35 * Math.sin(TAU * 118 * t));
  }
  for (let i = 0; i < 9; i += 1) ring(data, rate, 0.02 + 0.08 * Math.random(), between(2200, 5200), 0.001, between(0.05, 0.16));
  normalise(data);
});

/** Air blasted through loose nostrils, which flutter about thirty times a second. */
const snortTake = (kit: SfxKit) => kit.bake("dino:snort", 0.34, (data, rate) => {
  let a = 0, b = 0, phase = 0;
  for (let i = 0; i < data.length; i += 1) {
    const t = i / rate, u = i / data.length;
    phase += (34 - 12 * u + between(-3, 3)) / rate;
    const flutter = 0.3 + 0.7 * Math.pow(0.5 + 0.5 * Math.cos(TAU * phase), 3);
    a += (Math.random() * 2 - 1 - a) * 0.2;
    b += (a - b) * 0.035;
    data[i] = (a - b) * flutter * Math.min(1, t / 0.012) * Math.pow(1 - u, 1.3);
  }
  normalise(data);
});

interface Throat {
  seconds: number;
  /** Pulses a second at `t`. */
  pulses: (t: number) => number;
  /** Tract resonances with the mouth shut: [hz, bandwidth, level]. */
  tract: readonly (readonly [number, number, number])[];
  /** 0 shut .. 1 gaping: lifts the resonances and lets the top out. */
  mouth: (t: number) => number;
  level: (t: number) => number;
  /** Cycle-to-cycle unsteadiness, 0..1. */
  rough: number;
  /** Breath mixed into each pulse. */
  breath: number;
  /** Saturation of the finished voice. */
  bite: number;
  /** Folds the end into the start, so the take can loop. */
  seamless?: boolean;
}

/** A pulsed source through a resonating tract: every voice here is one of these. */
function throat(kit: SfxKit, key: string, spec: Throat): AudioBuffer {
  return kit.bake(`dino:${key}`, spec.seconds, (full, fullRate) => {
    // Worked out at half the rate (nothing here speaks above 10 kHz), which halves the first play's cost.
    const rate = fullRate / 2, data = new Float32Array(Math.ceil(full.length / 2) + 1);
    const y1 = new Float64Array(spec.tract.length), y2 = new Float64Array(spec.tract.length);
    const c1 = new Float64Array(spec.tract.length), c2 = new Float64Array(spec.tract.length), g = new Float64Array(spec.tract.length);
    let phase = 0, jitter = 1, shimmer = 1, flowWas = 0, odd = false, level = 0, step = 0;
    for (let i = 0; i < data.length; i += 1) {
      if (i % 64 === 0) {
        const t = i / rate, mouth = spec.mouth(t);
        level = spec.level(t);
        step = spec.pulses(t) / rate;
        spec.tract.forEach(([hz, width, gain], n) => {
          const r = Math.exp((-Math.PI * width * (1 + 0.6 * mouth)) / rate);
          c1[n] = 2 * r * Math.cos((TAU * hz * (1 + 0.22 * mouth)) / rate);
          c2[n] = -r * r;
          // A shut mouth passes only the lowest resonance through the skin of the throat.
          g[n] = gain * (1 - r) * (n === 0 ? 1 : 0.06 + 0.94 * mouth);
        });
      }
      phase += step * jitter;
      if (phase >= 1) {
        phase -= 1;
        odd = !odd;
        jitter = 1 + spec.rough * between(-0.16, 0.16);
        // Every other pulse weaker: the period-doubled growl of a loaded throat.
        shimmer = (1 - spec.rough * between(0, 0.5)) * (odd ? 1 - 0.45 * spec.rough : 1);
      }
      const flow = shimmer * (phase < 0.42 ? 0.5 - 0.5 * Math.cos((Math.PI * phase) / 0.42) : phase < 0.56 ? Math.cos((Math.PI * (phase - 0.42)) / 0.28) : 0);
      const source = (flow - flowWas) * 12 + white() * spec.breath * (0.25 + flow);
      flowWas = flow;
      let out = 0;
      for (let n = 0; n < y1.length; n += 1) {
        const y = source * g[n] + c1[n] * y1[n] + c2[n] * y2[n];
        y2[n] = y1[n];
        y1[n] = y;
        out += n % 2 ? -y : y;
      }
      data[i] = out * level;
    }
    if (spec.seamless) {
      const fold = Math.floor(rate * 0.08), last = data.length - 1 - fold;
      for (let i = 0; i < fold; i += 1) data[last + i] = data[last + i] * (1 - i / fold) + data[i] * (i / fold);
    }
    normalise(data);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.tanh(data[i] * spec.bite) / Math.tanh(spec.bite);
    for (let i = 0; i < full.length; i += 1) full[i] = i % 2 ? (data[i >> 1] + data[(i >> 1) + 1]) / 2 : data[i >> 1];
  });
}

const ramp = (t: number, from: number, to: number) => {
  const k = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return k * k * (3 - 2 * k);
};

// The same throats the deaths come out of (dinoVoices.ts), so an animal keeps one voice.
const REX_TRACT = [[88, 45, 0.9], [170, 60, 1], [260, 70, 1], [450, 110, 1], [820, 220, 0.9], [1700, 520, 0.5]] as const;
const CARNO_TRACT = [[175, 65, 0.9], [340, 85, 1], [520, 120, 1], [930, 210, 0.9], [1650, 420, 0.6], [2900, 800, 0.3]] as const;
const TRIKE_TRACT = [[165, 55, 0.9], [285, 65, 1], [430, 85, 1], [680, 140, 0.8], [1080, 280, 0.5]] as const;

const rumbleTake = (kit: SfxKit, rex: boolean) => throat(kit, rex ? "rumble-k" : "rumble-q", {
  seconds: 0.9, seamless: true, pulses: (t) => (rex ? 36 : 52) * (1 + 0.1 * Math.sin((TAU * t) / 0.82)), tract: rex ? REX_TRACT : CARNO_TRACT,
  mouth: () => 0.14, level: () => 1, rough: 0.35, breath: 0.12, bite: 1.6,
});

const bellowTake = (kit: SfxKit, rex: boolean) => throat(kit, rex ? "bellow-k" : "bellow-q", {
  seconds: 0.9,
  pulses: (t) => (rex ? 48 : 74) * (1 + 0.65 * ramp(t, 0, 0.26) - 0.2 * ramp(t, 0.4, 0.9)),
  tract: rex ? REX_TRACT : CARNO_TRACT, mouth: (t) => 0.15 + 0.85 * ramp(t, 0.02, 0.24),
  level: (t) => 0.35 + 0.65 * ramp(t, 0, 0.2), rough: 0.75, breath: 0.5, bite: 2.4,
});

const gruntTake = (kit: SfxKit) => throat(kit, "grunt-r", {
  seconds: 0.5, pulses: (t) => 82 - 26 * ramp(t, 0.12, 0.5), tract: TRIKE_TRACT,
  mouth: (t) => 0.55 * ramp(t, 0, 0.12), level: (t) => ramp(t, 0, 0.06) * (1 - ramp(t, 0.24, 0.5)), rough: 0.5, breath: 0.45, bite: 1.8,
});

const raspTake = (kit: SfxKit) => throat(kit, "rasp-n", {
  seconds: 0.36, pulses: (t) => 300 + 150 * ramp(t, 0, 0.07) - 190 * ramp(t, 0.12, 0.36),
  tract: [[640, 160, 0.6], [1560, 260, 1], [2350, 340, 0.9], [3500, 600, 0.5]],
  mouth: (t) => 0.3 + 0.7 * ramp(t, 0, 0.08), level: (t) => ramp(t, 0, 0.035) * (1 - ramp(t, 0.17, 0.36)), rough: 1, breath: 1.3, bite: 2,
});

const cluckTake = (kit: SfxKit) => throat(kit, "cluck-b", {
  seconds: 0.13, pulses: (t) => 430 - 170 * ramp(t, 0.01, 0.12), tract: [[310, 80, 0.7], [590, 95, 1], [1080, 150, 1], [1760, 280, 0.7], [2750, 480, 0.3]],
  mouth: (t) => 0.9 * ramp(t, 0, 0.03), level: (t) => ramp(t, 0, 0.012) * (1 - ramp(t, 0.045, 0.13)), rough: 0.55, breath: 0.4, bite: 1.7,
});

/** A crow-sized feathered thing: two halves of the syrinx a little apart, falling fast, with a burr. */
const chirpTake = (kit: SfxKit) => kit.bake("dino:chirp", 0.09, (data, rate) => {
  let a = 0, b = 0;
  for (let i = 0; i < data.length; i += 1) {
    const t = i / rate, u = i / data.length;
    const hz = 1750 + 1500 * Math.exp(-u * 3.4) + 700 * Math.exp(-Math.pow((u - 0.16) / 0.1, 2));
    a += (TAU * hz * (1 + between(-0.05, 0.05))) / rate;
    b += (TAU * hz * 1.21) / rate;
    const burr = 0.62 + 0.38 * Math.sin(TAU * 128 * t);
    data[i] = (Math.sin(a) + 0.32 * Math.sin(2 * a) + 0.45 * Math.sin(b) + between(-0.22, 0.22)) * burr * Math.min(1, u * 9) * Math.pow(1 - u, 1.5);
  }
  normalise(data);
});

// ------------------------------------------------------------------ shared pieces

interface Swing {
  /** Shedding band of the thick part and of the tip at full speed, Hz (about 0.2 x speed / thickness). */
  body: number;
  tip: number;
  gain: number;
}

/** Something heavy swung through the air: silent, then rushing up in pitch and level to the contact at `length`. */
function swing(kit: SfxKit, at: number, length: number, spec: Swing): number {
  const top = kit.range(0.93, 1.07), tail = 0.07 + length * 0.3, total = length + tail;
  const path = (hz: number): [number, number][] => [[0, hz * 0.3 * top], [length * 0.95, hz * top], [total, hz * 0.4 * top]];
  // Rounded off, so the rush can be full without its spikes.
  const out = punch(kit, 0.62, 1.8);
  kit.noise({ at, length: total, gain: spec.gain, colour: "pink", freq: path(spec.body), q: 1.1, attack: length * 0.97, out });
  // The displaced air, heard from early in the arc: what makes it a big thing coming and not a flick.
  kit.noise({ at, length: total, gain: spec.gain * 0.5, colour: "pink", freq: path(spec.body * 1.9), q: 0.7, attack: length * 0.62, hold: length * 0.36, out });
  kit.noise({ at: at + length * 0.2, length: total - length * 0.2, gain: spec.gain * 0.55, colour: "white", freq: path(spec.tip), q: 1.5, attack: length * 0.77, out });
  return at + total;
}

/** Long breath through a tight throat, as a goose or a crocodile warns: no pitch, two wide bands. */
function hiss(kit: SfxKit, at: number, length: number, centre: number, gain: number): void {
  const drift: [number, number] = [centre * 0.85, centre * 1.12];
  kit.noise({ at, length, gain, freq: drift, q: 1.1, attack: length * 0.45 });
  kit.noise({ at, length, gain: gain * 0.5, freq: [centre * 2.1, centre * 2.5], q: 1.6, attack: length * 0.6 });
}

interface Bite {
  /** Playback speed of the takes: below 1 is a bigger skull. */
  size: number;
  gain: number;
  /** Seconds after the snap when the head shake starts to tear, and how long one shake lasts. */
  shake?: [number, number];
}

/** Jaws meeting through a body: the clap of the skull, teeth, bone giving way, flesh, then the shaking. */
function bite(kit: SfxKit, at: number, spec: Bite): number {
  const s = spec.size * kit.range(0.95, 1.05), out = punch(kit, spec.gain, 3.2);
  // The jaws clap: a short hollow knock, teeth clicking on top.
  kit.noise({ at, length: 0.03, gain: 0.5, freq: 1900 * s, q: 0.7, attack: 0.0008, out });
  kit.strike(at, [[176 * s, 0.34, 0.16], [310 * s, 0.26, 0.1], [735 * s, 0.15, 0.04], [1480 * s, 0.1, 0.02]], 1, out);
  shot(kit, crunchTake(kit), at + 0.004, { gain: 0.5, rate: s * kit.range(0.9, 1.1), out });
  shot(kit, slapTake(kit), at, { gain: 0.42, rate: s, out });
  shot(kit, wetTake(kit), at + 0.03, { gain: 0.38, rate: s * kit.range(0.85, 1.1), out });
  const speed = Math.pow(s / 0.8, 0.7);
  let end = Math.max(at + 0.52 / s, flesh(kit, "jaws", { at, gain: 0.6, rate: speed, length: 0.05, release: 0.2, out }));
  if (spec.shake) {
    // On their own, below the clap, so each shake is heard as one.
    const [start, each] = spec.shake, torn = punch(kit, spec.gain * 0.62, 2.4);
    for (let i = 0; i < 3; i += 1) {
      const t = at + start + i * each + kit.range(0, 0.02), fade = 1 - 0.27 * i;
      shot(kit, tearTake(kit), t, { gain: 0.6 * fade, rate: s * kit.range(0.75, 1), length: each * 1.15, attack: each * 0.4, offset: kit.range(0, 0.2), out: torn });
      end = Math.max(end, flesh(kit, "gore", { at: t, gain: 0.7 * fade, rate: speed * kit.range(0.85, 1.1), length: each * 0.35, release: each * 0.6, out: torn }));
      if (i < 2) shot(kit, crunchTake(kit), t + each * 0.4, { gain: 0.34 * fade, rate: s * kit.range(0.7, 0.95), length: 0.16, offset: kit.range(0.02, 0.1), out: torn });
      end = Math.max(end, t + each * 1.15);
    }
  }
  return end;
}

/** Claws dragged through hide, a few talons slightly apart. */
function rake(kit: SfxKit, at: number, size: number, gain: number, length: number): number {
  const out = punch(kit, gain, 3), edge = kit.filter("highpass", 420 * size, 0.6, out);
  for (let i = 0; i < 3; i += 1)
    shot(kit, tearTake(kit), at + i * kit.range(0.006, 0.014), { gain: 0.9 - 0.15 * i, rate: size * kit.range(1, 1.35), length: length * (1 - 0.12 * i), attack: 0.002, offset: kit.range(0, 0.25), out: edge });
  shot(kit, slapTake(kit), at, { gain: 0.85, rate: 1.35 * size, length: 0.16, out });
  shot(kit, wetTake(kit), at + 0.02, { gain: 0.5, rate: 1.2 * size, out });
  const torn = flesh(kit, "claw", { at, gain: 0.5, rate: 1.05 * size, length, release: 0.1, out });
  return Math.max(torn, at + length + 0.03, at + 0.02 + 0.4 / (1.2 * size));
}

/** The big theropods, mouth shut: a rumble that swells until `length`, when the bellow takes over. */
function growl(kit: SfxKit, at: number, length: number, rex: boolean, size: number): number {
  return shot(kit, rumbleTake(kit, rex), at, { gain: 0.14, rate: size * kit.range(0.95, 1.05), length: length * 1.12, attack: length * 0.6, hold: length * 0.35, offset: kit.range(0.08, 0.4), loop: true });
}

/** The bellow as the jaws gape, bitten off at `length` when they meet. */
function bellow(kit: SfxKit, at: number, length: number, rex: boolean, size: number): number {
  shot(kit, bellowTake(kit, rex), at, { gain: 0.31, rate: size * kit.range(0.95, 1.05), length: length + 0.02, attack: length * 0.35, hold: length * 0.58 });
  // The breath behind it.
  kit.noise({ at, length, gain: 0.07, colour: "pink", freq: [500, 1150], q: 0.7, attack: length * 0.6 });
  return at + length + 0.02;
}

/** One footfall of something that weighs tonnes. */
function stomp(kit: SfxKit, at: number, gain: number, rate: number): number {
  const speed = rate * kit.range(0.93, 1.07), out = punch(kit, gain, 2.4);
  // The pad first, then the weight coming down on it.
  const down = flesh(kit, "foot", { at, gain: 0.6, rate: speed, out });
  return Math.max(down, shot(kit, stepTake(kit), at, { gain: 0.7, rate: speed, out }));
}

// ------------------------------------------------------------------ cues

const seconds = (duration: number | undefined, usual: number) => Math.max(0.12, duration ?? usual);

/** Attack sounds of the dinosaurs, keyed "<rank>-<moment>". `duration` on a swing or a call is the time to its contact. */
export const DINOSAURS_ATTACKS = {
  // T. rex
  "k-call": (kit, at, { duration, weight }) => playTake(kit, "dinosaurs/k-roar", { at, length: duration, rate: pitch(weight) * kit.range(0.96, 1.04) }) ?? growl(kit, at, seconds(duration, 1.4), true, pitch(weight)),
  "k-bellow": (kit, at, { duration, weight }) => playTake(kit, "dinosaurs/k-snap", { at, length: duration, rate: pitch(weight) * kit.range(0.96, 1.04) }) ?? bellow(kit, at, seconds(duration, 0.48), true, pitch(weight)),
  "k-step": (kit, at, { weight }) => stomp(kit, at, 0.28, 0.8 * pitch(weight)),
  "k-swing": (kit, at, { duration }) => swing(kit, at, seconds(duration, 0.34), { body: 230, tip: 620, gain: 1.3 }),
  "k-tail": (kit, at, { weight }) => tailHit(kit, at, 0.82 * pitch(weight), 0.5),
  "k-bite": (kit, at, { weight }) => bite(kit, at, { size: 0.78 * pitch(weight), gain: 0.62, shake: [0.14, 0.13] }),

  // Carnotaurus: lighter, quicker, whippier.
  "q-call": (kit, at, { duration, weight }) => playTake(kit, "dinosaurs/q-roar", { at, length: duration, rate: pitch(weight) * kit.range(0.96, 1.04) }) ?? growl(kit, at, seconds(duration, 1.2), false, pitch(weight)),
  "q-bellow": (kit, at, { duration, weight }) => playTake(kit, "dinosaurs/q-snap", { at, length: duration, rate: pitch(weight) * kit.range(0.96, 1.04) }) ?? bellow(kit, at, seconds(duration, 0.42), false, pitch(weight)),
  "q-step": (kit, at, { weight }) => stomp(kit, at, 0.3, pitch(weight)),
  "q-swing": (kit, at, { duration }) => swing(kit, at, seconds(duration, 0.28), { body: 310, tip: 900, gain: 1.4 }),
  "q-tail": (kit, at, { weight }) => tailHit(kit, at, 1.02 * pitch(weight), 0.53),
  "q-bite": (kit, at, { weight }) => bite(kit, at, { size: pitch(weight), gain: 0.62, shake: [0.13, 0.11] }),

  // Triceratops
  "r-gallop": (kit, at, { weight }) => {
    // Fore and hind foot of one stride, nearly together; `weight` grows as the charge builds.
    const gain = 0.13 + 0.26 * weight;
    stomp(kit, at, gain, 0.95);
    stomp(kit, at + kit.range(0.055, 0.075), gain * 0.7, 1.08);
    kit.noise({ at, length: 0.26, gain: gain * 0.5, colour: "brown", filter: "lowpass", freq: 210, attack: 0.05 });
    return at + 0.55;
  },
  "r-call": (kit, at, { duration, weight }) => {
    const roared = playTake(kit, "dinosaurs/r-roar", { at, length: duration, rate: pitch(weight) * kit.range(0.96, 1.04) });
    if (roared) return roared;
    // Two blasts through the nose as the head drops, then a grunt behind the horns.
    const length = seconds(duration, 0.85), rate = pitch(weight);
    const out = kit.group(1);
    const nose = kit.filter("peaking", 620, 1.1, out);
    nose.gain.value = 7;
    shot(kit, snortTake(kit), at + length * 0.04, { gain: 0.12, rate: 1.1 * rate, out: nose });
    shot(kit, snortTake(kit), at + length * 0.38, { gain: 0.17, rate: 0.95 * rate, out: nose });
    return Math.max(at + length, shot(kit, gruntTake(kit), at + length * 0.62, { gain: 0.28, rate: rate * kit.range(0.95, 1.05) }));
  },
  "r-swing": (kit, at, { duration }) => swing(kit, at, seconds(duration, 0.22), { body: 260, tip: 700, gain: 1.45 }),
  "r-horn": (kit, at, { weight }) => {
    // Horn on bone, a dull knock with no ring, then the points going in.
    const s = pitch(weight) * kit.range(0.95, 1.05), out = punch(kit, 0.55, 3);
    kit.noise({ at, length: 0.022, gain: 0.45, freq: 1500 * s, q: 0.7, attack: 0.0008, out });
    kit.strike(at, [[148 * s, 0.4, 0.2], [262 * s, 0.3, 0.12], [505 * s, 0.2, 0.06], [870 * s, 0.12, 0.03]], 1, out);
    kit.strike(at + kit.range(0.012, 0.022), [[290 * s, 0.4, 0.07], [560 * s, 0.35, 0.04]], 1, out);
    shot(kit, slapTake(kit), at, { gain: 0.4, rate: 0.85 * s, out });
    shot(kit, crunchTake(kit), at + 0.018, { gain: 0.5, rate: 0.8 * s, out });
    const gored = Math.max(flesh(kit, "slam", { at, gain: 0.6, rate: 0.95 * s, length: 0.06, release: 0.25, out }), flesh(kit, "gore", { at: at + 0.03, gain: 0.45, rate: 0.9 * s, length: 0.4, out }));
    return Math.max(gored, shot(kit, wetTake(kit), at + 0.05, { gain: 0.5, rate: 0.75 * s, out }));
  },
  "r-toss": (kit, at, { duration, weight }) => {
    // The heave of the neck, and the body going off the horns through the air.
    const length = seconds(duration, 0.52);
    const out = punch(kit, 0.42, 2);
    shot(kit, gruntTake(kit), at, { gain: 0.45, rate: 1.15 * pitch(weight), out });
    shot(kit, wetTake(kit), at, { gain: 0.4, rate: 0.9, out });
    flesh(kit, "gore", { at, gain: 0.4, rate: 0.95, length: 0.2, out });
    kit.noise({ at, length, gain: 0.9, colour: "pink", freq: [[0, 260], [length * 0.3, 720], [length, 220]], q: 0.9, attack: length * 0.25, out });
    for (let i = 0; i < 3; i += 1) shot(kit, flapTake(kit), at + length * (0.15 + 0.24 * i), { gain: 0.13 - 0.03 * i, rate: kit.range(0.6, 0.75) });
    return at + Math.max(length, 0.5);
  },

  // Velociraptor
  "n-call": (kit, at, { duration, weight }) => {
    // Rings on over the leap: the wind-up alone is too short for a shriek.
    const shrieked = playTake(kit, "dinosaurs/n-roar", { at, length: duration && Math.max(duration, 0.7), rate: pitch(weight) * kit.range(0.96, 1.04) });
    if (shrieked) return shrieked;
    const length = seconds(duration, 0.4), rate = pitch(weight) * kit.range(0.95, 1.06);
    hiss(kit, at, length * 0.72, 1500, 0.6);
    return shot(kit, raspTake(kit), at + length * 0.5, { gain: 0.34, rate });
  },
  "n-leap": (kit, at, { duration }) => swing(kit, at, seconds(duration, 0.34), { body: 420, tip: 1150, gain: 1.2 }),
  "n-land": (kit, at, { weight }) => {
    const out = punch(kit, 0.5, 2.8);
    shot(kit, stepTake(kit), at, { gain: 0.45, rate: 1.45 * pitch(weight), out });
    shot(kit, slapTake(kit), at, { gain: 0.4, rate: 1.1, out });
    flesh(kit, "slam", { at, gain: 0.4, rate: 1.4 * pitch(weight), out });
    // Claws finding a hold.
    for (let i = 0; i < 5; i += 1) kit.strike(at + 0.012 + i * kit.range(0.014, 0.03), [[kit.range(1700, 2600), 0.09, 0.014], [kit.range(3300, 4700), 0.06, 0.008]]);
    return at + 0.34;
  },
  "n-swing": (kit, at, { duration }) => swing(kit, at, seconds(duration, 0.16), { body: 560, tip: 1700, gain: 1.35 }),
  "n-claw": (kit, at, { weight }) => rake(kit, at, 0.88 * pitch(weight), 0.5, 0.19),
  "n-bite": (kit, at, { weight }) => {
    const snapped = playTake(kit, "dinosaurs/n-snap", { at, gain: 0.8, rate: pitch(weight) * kit.range(0.96, 1.04) });
    // Under its own snarl the jaws need less room.
    return Math.max(snapped ?? 0, bite(kit, at, { size: 1.45 * pitch(weight), gain: snapped === null ? 0.55 : 0.3, shake: [0.12, 0.07] }));
  },

  // Oviraptor
  "b-call": (kit, at, { duration, weight }) => {
    playTake(kit, "dinosaurs/b-roar", { at: at + 0.05, length: duration, rate: pitch(weight) * kit.range(0.96, 1.04) });
    // Wings thrown open, then clucks on the head bobs, louder each time, with the bill rattling between.
    const length = seconds(duration, 0.8), rate = pitch(weight);
    shot(kit, flapTake(kit), at + 0.02, { gain: 0.3, rate: 0.55 });
    shot(kit, flapTake(kit), at + 0.1, { gain: 0.18, rate: 0.8 });
    let end = at + 0.3;
    for (let i = 0; i < 3; i += 1) {
      const t = at + length * (0.33 + 0.24 * i);
      end = shot(kit, cluckTake(kit), t, { gain: 0.24 + 0.05 * i, rate: rate * kit.range(0.94, 1.02) * (1 + 0.07 * i) });
      for (let c = 0; c < 3; c += 1) kit.strike(t + 0.085 + c * kit.range(0.024, 0.03), [[1250, 0.1, 0.012], [2700, 0.07, 0.007]]);
    }
    return Math.max(end, at + length);
  },
  "b-peck": (kit, at, { weight }) => {
    // A deep toothless bill: a hollow horny clack, the skull behind it, and a nip of flesh.
    const s = pitch(weight) * kit.range(0.93, 1.08), out = punch(kit, 0.6, 2.8);
    kit.noise({ at, length: 0.012, gain: 0.7, freq: 3200 * s, q: 0.8, attack: 0.0006, out });
    kit.strike(at, [[470 * s, 0.55, 0.045], [1130 * s, 0.6, 0.022], [2050 * s, 0.4, 0.013], [3350 * s, 0.22, 0.008]], 1, out);
    shot(kit, slapTake(kit), at + 0.003, { gain: 0.5, rate: 1.7 * s, out });
    shot(kit, tearTake(kit), at + 0.02, { gain: 0.35, rate: 1.4, length: 0.12, attack: 0.01, offset: kit.range(0, 0.4), out });
    shot(kit, wetTake(kit), at + 0.01, { gain: 0.3, rate: 1.5 * s, out });
    return Math.max(at + 0.28, flesh(kit, "jaws", { at, gain: 0.45, rate: 1.7 * s, length: 0.14, release: 0.12, out }));
  },
  "b-swing": (kit, at, { duration }) => {
    const length = seconds(duration, 0.18);
    shot(kit, flapTake(kit), at + Math.max(0, length - 0.13), { gain: 0.16, rate: 0.9 });
    return swing(kit, at, length, { body: 480, tip: 1300, gain: 1.25 });
  },
  "b-kick": (kit, at, { weight }) => {
    // An ostrich's kick: a flat, deep whack, the claws, and ribs going.
    const s = pitch(weight) * kit.range(0.95, 1.05), out = punch(kit, 0.58, 3);
    kit.strike(at, [[205 * s, 0.4, 0.15], [365 * s, 0.22, 0.08]], 1, out);
    shot(kit, slapTake(kit), at, { gain: 0.55, rate: 1.15 * s, out });
    shot(kit, crunchTake(kit), at + 0.012, { gain: 0.48, rate: 1.15 * s, out });
    shot(kit, tearTake(kit), at + 0.02, { gain: 0.35, rate: 1.1 * s, length: 0.13, out });
    shot(kit, flapTake(kit), at + 0.05, { gain: 0.22, rate: 0.75, out });
    return Math.max(at + 0.42, flesh(kit, "slam", { at, gain: 0.6, rate: 1.25 * s, length: 0.05, release: 0.25, out }));
  },

  // Microraptor
  "p-call": (kit, at, { duration, weight }) => {
    const shrieked = playTake(kit, "dinosaurs/p-roar", { at, length: duration && Math.max(duration, 0.5), rate: pitch(weight) * kit.range(0.96, 1.04) });
    if (shrieked) return shrieked;
    const length = seconds(duration, 0.34), rate = pitch(weight);
    let t = at + 0.01;
    for (let i = 0; i < 3; i += 1) {
      shot(kit, chirpTake(kit), t, { gain: 0.22 + 0.07 * i, rate: rate * kit.range(0.95, 1.05) * (1 + 0.05 * i) });
      t += length * kit.range(0.2, 0.27);
    }
    hiss(kit, at + length * 0.5, length * 0.6, 2700, 0.24);
    return at + length * 1.1;
  },
  "p-glide": (kit, at, { duration }) => {
    // Three quick beats off the ground, then air over four spread wings, rising to the landing.
    const length = seconds(duration, 0.48);
    const out = punch(kit, 0.4, 2);
    for (let i = 0; i < 3; i += 1) shot(kit, flapTake(kit), at + i * kit.range(0.062, 0.074), { gain: 0.9 - 0.15 * i, rate: kit.range(1.1, 1.3), out });
    kit.noise({ at: at + length * 0.1, length: length, gain: 0.8, colour: "pink", freq: [700, 1700], q: 0.8, attack: length * 0.5, hold: length * 0.32, out });
    return at + length * 1.12;
  },
  "p-land": (kit, at, { weight }) => {
    const out = punch(kit, 0.45, 2.6);
    shot(kit, slapTake(kit), at, { gain: 0.5, rate: 1.7 * pitch(weight), out });
    shot(kit, flapTake(kit), at, { gain: 0.5, rate: 1.05, length: 0.13, offset: 0.04, out });
    shot(kit, flapTake(kit), at + 0.07, { gain: 0.3, rate: 1.3, out });
    flesh(kit, "slam", { at, gain: 0.3, rate: 2 * pitch(weight), out });
    for (let i = 0; i < 4; i += 1) kit.strike(at + 0.004 + i * kit.range(0.012, 0.024), [[kit.range(2600, 3900), 0.07, 0.009], [kit.range(4800, 6500), 0.04, 0.005]]);
    return at + 0.24;
  },
  "p-claw": (kit, at, { weight }) => rake(kit, at, 1.35 * pitch(weight), 0.46, 0.14),
  "p-finish": (kit, at, { weight }) => {
    // The last rake goes deep: a harder tear, something small breaking, a shriek with it.
    const s = pitch(weight);
    shot(kit, crunchTake(kit), at + 0.008, { gain: 0.22, rate: 1.4 * s });
    shot(kit, chirpTake(kit), at + 0.03, { gain: 0.13, rate: 0.72 * s });
    kit.strike(at, [[240 * s, 0.2, 0.09], [430 * s, 0.12, 0.05]]);
    return rake(kit, at, 1.12 * s, 0.44, 0.22);
  },

  // A carcass falling to dust.
  "carcass-dust": (kit, at, { duration, weight }) => {
    const length = seconds(duration, 1.2);
    const out = kit.filter("lowpass", 5200, 0.5, punch(kit, 0.26, 2.5));
    kit.noise({ at, length: length * 0.9, gain: 0.3, colour: "brown", filter: "lowpass", freq: [620, 220], attack: length * 0.2, out });
    // The soft rush of the heap going down, between the rumble and the specks.
    kit.noise({ at, length: length * 0.95, gain: 0.35, colour: "pink", freq: [1100, 420], q: 0.6, attack: length * 0.12, hold: length * 0.2, out });
    return shot(kit, dustTake(kit), at, { gain: 0.8, rate: kit.range(0.86, 0.98) * pitch(weight), length, attack: length * 0.14, hold: length * 0.45, out });
  },
} satisfies Record<string, Cue>;

/** The tail's side slamming into a body: slap, ribs, and the weight behind them. */
function tailHit(kit: SfxKit, at: number, size: number, gain: number): number {
  const s = size * kit.range(0.95, 1.05), out = punch(kit, gain, 3);
  kit.strike(at, [[138 * s, 0.36, 0.2], [236 * s, 0.2, 0.11]], 1, out);
  shot(kit, slapTake(kit), at, { gain: 0.6, rate: s, out });
  shot(kit, slapTake(kit), at + 0.011, { gain: 0.3, rate: 1.4 * s, out });
  shot(kit, crunchTake(kit), at + 0.02, { gain: 0.26, rate: 0.85 * s, length: 0.2, out });
  return Math.max(at + 0.34 / s, flesh(kit, "slam", { at, gain: 0.6, rate: s, length: 0.06, release: 0.3, out }));
}
