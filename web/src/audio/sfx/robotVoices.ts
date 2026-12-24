import type { PieceKind } from "../../core/types";
import type { Cue, SfxKit, Sweep } from "./kit";

/**
 * How a robot dies, in time with armyDeath.ts. The cue starts about 0.05 s after
 * the blow; the hit pose holds 0.32 s, then the plates strain apart until the core
 * bursts 0.33 s later (up to 0.13 s more behind a slow follow-through). So on the cue's own clock: the machine cries and strains up
 * to BURST, its voice tears there, the limbs land from LANDING on, and the power drains.
 */
const BURST = 0.63;
const LANDING = 1.02;

type Points = [number, number][];

interface VoiceSpec {
  seconds: number;
  /** [seconds, hz], glided on a log scale. */
  pitch: Points;
  /** [seconds, level]. */
  level: Points;
  /** Two moving resonances of the speaker: [seconds, hz]. */
  low: Points;
  high: Points;
  /** Pitch shake: cycles a second, and depth as a fraction. */
  shake: [number, number];
  /** Pitch jumps to a new random step this often (corrupted data), and how far. */
  jumps?: [number, number];
  /** A second oscillator at this ratio of the pitch. */
  second: number;
  /** Ring modulator, hz: the inharmonic edge no throat has. */
  ring: number;
  /** Ringing of the metal chest: hz, feedback. */
  chest: [number, number];
  /** Sample rate the voice is held at as it fails: [seconds, hz]. */
  hold: Points;
  /** Buffer stutters: from, slice length, until. */
  stutters: [number, number, number][];
}

const VOICE_RATE = 16000;

/** Value of a breakpoint curve; `log` glides by ratio, as pitch does. */
function follow(points: Points, t: number, log = false): number {
  let i = 1;
  while (i < points.length - 1 && points[i][0] < t) i += 1;
  const [t0, a] = points[i - 1], [t1, b] = points[i];
  const u = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
  return log ? a * Math.pow(b / a, u) : a + (b - a) * u;
}

/** Repeatable noise, so the voice measured is the voice heard. */
function dice(seed: number): () => number {
  let state = seed;
  return () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function normalise(data: Float32Array): void {
  let peak = 1e-6;
  for (let i = 0; i < data.length; i += 1) peak = Math.max(peak, Math.abs(data[i]));
  for (let i = 0; i < data.length; i += 1) data[i] /= peak;
}

/** A sawtooth with its corner rounded over one sample, so high notes don't fold back. */
function saw(phase: number, step: number): number {
  let corner = 0;
  if (phase < step) { const x = phase / step; corner = x + x - x * x - 1; }
  else if (phase > 1 - step) { const x = (phase - 1) / step; corner = x * x + x + x + 1; }
  return 2 * phase - 1 - corner;
}

/**
 * The cry: two buzzing oscillators through a speaker's resonances and a metal
 * chest, then replayed by a failing converter (stutters, a falling sample rate,
 * coarse steps). No vowels are spelled out, so it never forms a word.
 */
function speak(data: Float32Array, rate: number, spec: VoiceSpec): void {
  const random = dice(977);
  const count = Math.ceil(spec.seconds * VOICE_RATE);
  const raw = new Float32Array(count);
  const comb = new Float32Array(Math.max(1, Math.round(VOICE_RATE / spec.chest[0])));
  let phase = 0, other = 0.3, ringSin = 0, ringCos = 1, step = 0, otherStep = 0, level = 0, jump = 1, nextJump = 0, flutter = 0;
  const swing = 2 * Math.sin(Math.PI * spec.ring / VOICE_RATE);
  let k1 = 0, k2 = 0, l1 = 0, b1 = 0, l2 = 0, b2 = 0;
  for (let i = 0; i < count; i += 1) {
    if (i % 32 === 0) {
      const t = i / VOICE_RATE;
      if (spec.jumps && t >= nextJump) {
        nextJump = t + spec.jumps[0] * (0.6 + 0.8 * random());
        jump = Math.pow(2, (random() * 2 - 1) * spec.jumps[1]);
      }
      flutter += (random() * 2 - 1 - flutter) * 0.2;
      const shake = 1 + spec.shake[1] * (Math.sin(2 * Math.PI * spec.shake[0] * t) + 0.5 * flutter);
      step = Math.min(0.4, follow(spec.pitch, t, true) * shake * jump / VOICE_RATE);
      otherStep = Math.min(0.4, step * spec.second);
      // The core bursting knocks the voice out; what comes back is weaker.
      level = follow(spec.level, t) * (t < BURST ? 1 : 0.75 - 0.65 * Math.exp((BURST - t) / 0.05));
      k1 = 2 * Math.sin(Math.PI * follow(spec.low, t, true) / VOICE_RATE);
      k2 = 2 * Math.sin(Math.PI * Math.min(2600, follow(spec.high, t, true)) / VOICE_RATE);
    }
    if ((phase += step) >= 1) phase -= 1;
    if ((other += otherStep) >= 1) other -= 1;
    ringSin += swing * ringCos;
    ringCos -= swing * ringSin;
    const buzz = (saw(phase, step) + 0.7 * saw(other, otherStep) + 0.12 * (random() * 2 - 1))
      * (0.55 + 0.45 * ringSin);
    l1 += k1 * b1; b1 += k1 * (buzz - l1 - 0.22 * b1);
    l2 += k2 * b2; b2 += k2 * (buzz - l2 - 0.16 * b2);
    const slot = i % comb.length;
    const body = 0.5 * b1 + 0.42 * b2 + 0.12 * buzz + spec.chest[1] * comb[slot];
    comb[slot] = body;
    raw[i] = 1.6 * body / (1 + Math.abs(1.2 * body)) * level;
  }
  let held = 0, clock = 1, hold = 1;
  for (let i = 0; i < data.length; i += 1) {
    const t = i / rate;
    if (i % 64 === 0) hold = follow(spec.hold, t, true) / rate;
    if ((clock += hold) >= 1) {
      clock -= 1;
      let read = t;
      for (const [from, slice, until] of spec.stutters) if (t >= from && t < until) read = from + ((t - from) % slice);
      held = Math.round((raw[Math.min(count - 1, Math.floor(read * VOICE_RATE))] ?? 0) * 40) / 40;
    }
    data[i] = held;
  }
  normalise(data);
}

/** Half a second of a motor at 100 turns a second: commutator whine, a gear, an off-centre rotor, brushes. */
function motor(kit: SfxKit): AudioBuffer {
  return kit.bake("robot:motor", 0.5, (data, rate) => {
    const random = dice(31);
    let brush = 0;
    for (let i = 0; i < data.length; i += 1) {
      const turn = (i * 100 / rate) % 1;
      const segment = (turn * 12) % 1, tooth = (turn * 7) % 1;
      brush += (random() * 2 - 1 - brush) * 0.5;
      data[i] = 0.4 * (1 - 2 * segment) * (0.7 + 0.3 * Math.cos(2 * Math.PI * turn))
        + 0.35 * (4 * Math.abs(tooth - 0.5) - 1) + 0.6 * brush * (1 - segment) * (1 - turn);
    }
    normalise(data);
  });
}

/** Arcing: the gap re-strikes twice a mains cycle, never quite evenly, each time a crack and a short fizz. */
function arcing(kit: SfxKit): AudioBuffer {
  return kit.bake("robot:arc", 0.6, (data, rate) => {
    const random = dice(5);
    let next = 0, crack = 0, fizz = 0, last = 0;
    for (let i = 0; i < data.length; i += 1) {
      if (i >= next) {
        next = i + rate / 120 * (random() < 0.25 ? 0.2 + random() : 0.85 + 0.3 * random());
        crack = random() < 0.2 ? 0 : 0.35 + 0.65 * random();
        fizz = crack * 0.4;
      }
      const white = random() * 2 - 1;
      data[i] = (white - 0.7 * last) * (crack + fizz);
      last = white;
      crack *= 0.985;
      fizz *= 0.9985;
    }
    normalise(data);
  });
}

type Part = "tin" | "casing" | "block";
/** Modes of a free plate, a hollow shell and a thick casting: [hz, level, decay seconds]. */
const PARTS: Record<Part, [number, number, number][]> = {
  tin: [[1130, 0.7, 0.05], [1870, 1, 0.07], [2960, 0.8, 0.06], [4310, 0.6, 0.045], [5720, 0.4, 0.03], [7900, 0.25, 0.02]],
  casing: [[390, 0.9, 0.08], [655, 1, 0.1], [1080, 0.8, 0.09], [1620, 0.6, 0.075], [2390, 0.5, 0.06], [3480, 0.35, 0.04]],
  block: [[168, 1, 0.09], [287, 0.95, 0.12], [462, 0.8, 0.13], [748, 0.6, 0.1], [1230, 0.45, 0.07], [2140, 0.3, 0.04]],
};

function clank(kit: SfxKit, part: Part): AudioBuffer {
  return kit.bake(`robot:${part}`, 0.4, (data, rate) => {
    const random = dice(71);
    for (const [hz, level, decay] of PARTS[part]) {
      // A decaying sine by recurrence: two multiplies a sample.
      const fall = Math.exp(-1 / (decay * rate)), turn = 2 * fall * Math.cos(2 * Math.PI * hz / rate);
      let a = 0, b = level * Math.sin(2 * Math.PI * hz / rate);
      const last = Math.min(data.length, 7 * decay * rate);
      for (let i = 0; i < last; i += 1) {
        data[i] += a;
        const c = turn * b - fall * fall * a;
        a = b; b = c;
      }
    }
    // The scrape of the contact itself.
    for (let i = 0; i < 0.02 * rate; i += 1) data[i] += (random() * 2 - 1) * 1.4 * Math.exp(-i / (0.004 * rate));
    normalise(data);
  });
}

interface SampleSpec { at: number; length: number; gain: number; rate: Sweep; offset?: number; attack?: number; hold?: number; loop?: boolean; out: AudioNode }

function sample(kit: SfxKit, buffer: AudioBuffer, spec: SampleSpec): void {
  const source = kit.ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = spec.loop ?? false;
  kit.sweep(source.playbackRate, spec.rate, spec.at, spec.length);
  source.connect(kit.envelope(spec.at, spec.length, spec.gain, spec.attack ?? 0.002, spec.hold ?? 0, spec.out));
  source.start(spec.at, spec.offset ?? 0);
  source.stop(spec.at + spec.length + 0.02);
}

interface Death {
  voice: VoiceSpec;
  /** Output ceiling; the last stage saturates into it, so the cue cannot clip. */
  ceiling: number;
  /** How hard the layers push into that ceiling. */
  push: number;
  voiceGain: number;
  /** Motor speed over the death: [seconds, times 100 turns a second]. */
  motor: Points;
  motorGain: number;
  /** Arcs: count before the burst, their gain, and speed (low is a fat arc). */
  arcs: [number, number, number];
  /** Limbs landing: which part, how many, gain, speed. */
  parts: [Part, number, number, number][];
  /** Seconds until all power is gone. */
  end: number;
  extra?: (kit: SfxKit, at: number, out: AudioNode) => void;
}

const die = (rank: PieceKind, death: Death): Cue => (kit, at, { weight }) => {
  const out = kit.drive(1.5, kit.group(death.ceiling));
  const mix = kit.group(death.push, out);
  const size = kit.range(0.95, 1.02) * (1.02 - 0.06 * weight);
  const burst = at + BURST;

  const voice = kit.bake(`robot:voice-${rank}`, death.voice.seconds, (data, rate) => speak(data, rate, death.voice));
  const chop = kit.group(1, mix);
  // Played slower, the cry would still be straining after the burst, so it starts that much further in.
  sample(kit, voice, { at, length: death.voice.seconds / size, gain: death.voiceGain, rate: size,
    offset: Math.max(0, BURST * (1 - size)), attack: 0.003, hold: death.voice.seconds, out: chop });
  // The supply drops out for a few milliseconds at places that differ every time.
  let t = at + kit.range(0.16, 0.26);
  while (t < at + death.end - 0.15) {
    const gap = kit.range(0.012, 0.03);
    chop.gain.setValueAtTime(1, t);
    chop.gain.linearRampToValueAtTime(0.08, t + 0.002);
    chop.gain.setValueAtTime(0.08, t + gap);
    chop.gain.linearRampToValueAtTime(1, t + gap + 0.002);
    t += gap + (t < burst ? kit.range(0.1, 0.24) : kit.range(0.05, 0.16));
  }

  sample(kit, motor(kit), { at, length: death.end, gain: death.motorGain, loop: true, offset: kit.range(0, 0.45), attack: 0.03, hold: BURST,
    rate: death.motor.map(([s, v]): [number, number] => [s, v * size]), out: mix });

  const [arcs, arcGain, arcRate] = death.arcs;
  const arc = (when: number, length: number, gain: number) =>
    sample(kit, arcing(kit), { at: when, length, gain, rate: arcRate * kit.range(0.85, 1.2), offset: kit.range(0, 0.25), hold: length * 0.5, out: mix });
  for (let i = 0; i < arcs; i += 1) arc(at + (i + kit.range(0.1, 0.8)) * BURST / arcs, kit.range(0.04, 0.09), arcGain * kit.range(0.5, 0.9));
  arc(burst, kit.range(0.16, 0.22), arcGain * 1.6);
  arc(burst + kit.range(0.3, 0.6), kit.range(0.04, 0.08), arcGain * 0.5);

  // The casing cracks open at the burst, then its pieces come down one after another, each bouncing once.
  const [first] = death.parts;
  sample(kit, clank(kit, first[0]), { at: burst, length: 0.4, gain: first[2] * 1.2, rate: first[3] * 1.12 * size, out: mix });
  for (const [part, count, gain, rate] of death.parts) {
    for (let i = 0; i < count; i += 1) {
      const land = at + LANDING + (i + kit.range(0, 0.8)) * 0.3 / count;
      const speed = rate * kit.range(0.86, 1.16);
      sample(kit, clank(kit, part), { at: land, length: 0.38, gain: gain * kit.range(0.7, 1), rate: speed, out: mix });
      if (i % 2 === 0) sample(kit, clank(kit, part), { at: land + kit.range(0.09, 0.15), length: 0.24, gain: gain * 0.35, rate: speed * 1.06, out: mix });
    }
  }
  death.extra?.(kit, at, mix);
  return at + Math.max(death.end, LANDING + 0.75) + 0.05;
};

/** A relay dropping out: two contacts a few milliseconds apart. */
const relay = (kit: SfxKit, at: number, gain: number, out: AudioNode): void => {
  for (const [delay, level] of [[0, 1], [kit.range(0.007, 0.012), 0.6]])
    sample(kit, clank(kit, "tin"), { at: at + delay, length: 0.03, gain: gain * level, rate: kit.range(1.5, 1.8), out });
};

/** Death voices, one per rank. */
export const ROBOT_DEATHS: Partial<Record<PieceKind, Cue>> = {
  // Infantry: a small unit's data chatter climbing in panic, then a squeal running down.
  p: die("p", {
    voice: {
      seconds: 1.15, second: 1.5, ring: 87, chest: [1240, 0.35], shake: [31, 0.05], jumps: [0.05, 0.6],
      pitch: [[0, 780], [0.12, 1220], [0.3, 950], [BURST, 1650], [0.8, 640], [1.15, 190]],
      level: [[0, 1], [0.3, 0.75], [BURST, 1], [0.85, 0.6], [1.15, 0]],
      low: [[0, 1500], [BURST, 2200], [1.15, 700]], high: [[0, 2300], [BURST, 2600], [1.15, 1200]],
      hold: [[0, 14000], [BURST, 11000], [1.15, 2600]],
      stutters: [[0.2, 0.028, 0.29], [0.72, 0.035, 0.86], [0.95, 0.05, 1.15]],
    },
    ceiling: 0.62, push: 0.95, voiceGain: 0.54, motor: [[0, 1.6], [0.5, 2.3], [1.1, 0.25]], motorGain: 0.16,
    arcs: [2, 1.09, 1.35], parts: [["tin", 3, 0.54, 1.15]], end: 1.15,
    extra: (kit, at, out) => relay(kit, at + 1.2, 0.2, out),
  }),
  // War-horse: a shaking metal whinny over pistons that lose their gallop.
  n: die("n", {
    voice: {
      seconds: 1.4, second: 1.012, ring: 58, chest: [410, 0.45], shake: [13, 0.13],
      pitch: [[0, 310], [0.14, 640], [0.4, 560], [BURST, 700], [0.95, 260], [1.4, 85]],
      level: [[0, 0.8], [0.12, 1], [BURST, 1], [0.95, 0.55], [1.4, 0]],
      low: [[0, 600], [0.3, 1100], [1.4, 380]], high: [[0, 1700], [0.3, 2500], [1.4, 1100]],
      hold: [[0, 13000], [BURST, 9000], [1.4, 2200]],
      stutters: [[0.42, 0.04, 0.54], [0.78, 0.055, 0.95], [1.12, 0.07, 1.4]],
    },
    ceiling: 0.65, push: 0.95, voiceGain: 0.53, motor: [[0, 0.9], [0.5, 1.15], [1.35, 0.1]], motorGain: 0.18,
    arcs: [2, 0.95, 1], parts: [["casing", 3, 0.65, 1.05], ["tin", 1, 0.34, 0.9]], end: 1.45,
    extra: (kit, at, out) => {
      for (const beat of [0.02, 0.12, 0.27, 0.47])
        sample(kit, clank(kit, "casing"), { at: at + beat, length: 0.12, gain: 0.26, rate: kit.range(0.7, 0.8), out });
    },
  }),
  // Marksman: the sight hunts for focus in quick zips while the charge for its rifle leaks away.
  b: die("b", {
    voice: {
      seconds: 1.45, second: 1.19, ring: 143, chest: [690, 0.5], shake: [6.5, 0.04],
      pitch: [[0, 520], [0.1, 390], [0.35, 430], [BURST, 610], [0.75, 330], [1.45, 95]],
      level: [[0, 1], [0.3, 0.8], [BURST, 1], [0.9, 0.6], [1.45, 0]],
      low: [[0, 1400], [0.2, 640], [0.4, 1500], [BURST, 800], [1.45, 420]], high: [[0, 2600], [0.2, 1500], [0.4, 2600], [1.45, 900]],
      hold: [[0, 15000], [BURST, 7000], [1.45, 1800]],
      stutters: [[0.12, 0.022, 0.2], [0.66, 0.045, 0.84], [1.05, 0.06, 1.2]],
    },
    ceiling: 0.62, push: 0.95, voiceGain: 0.57, motorGain: 0.21,
    motor: [[0, 1.2], [0.09, 3], [0.17, 1.1], [0.27, 3.3], [0.36, 1.3], [0.55, 3.6], [1.4, 0.15]],
    arcs: [3, 1.02, 1.2], parts: [["tin", 2, 0.51, 0.85], ["casing", 1, 0.51, 1.25]], end: 1.5,
    extra: (kit, at, out) => {
      kit.tone({ at: at + BURST, length: 0.8, freq: [3900 * kit.range(0.94, 1.06), 420], gain: 0.07, type: "triangle", attack: 0.01, out });
      relay(kit, at + 1.45, 0.2, out);
    },
  }),
  // Siege engine: a hydraulic groan as the frame gives, the lines blow off, and the bulk comes down.
  r: die("r", {
    voice: {
      seconds: 1.9, second: 1.007, ring: 23, chest: [148, 0.55], shake: [4.2, 0.05],
      pitch: [[0, 96], [0.2, 74], [BURST, 118], [1, 66], [1.9, 34]],
      level: [[0, 0.9], [0.2, 1], [BURST, 1], [1.05, 0.7], [1.9, 0]],
      low: [[0, 330], [0.3, 520], [BURST, 780], [1.9, 200]], high: [[0, 900], [BURST, 1900], [1.9, 520]],
      hold: [[0, 9000], [BURST, 7000], [1.9, 1600]],
      stutters: [[0.8, 0.09, 1], [1.4, 0.12, 1.7]],
    },
    ceiling: 0.68, push: 0.95, voiceGain: 0.52, motor: [[0, 0.42], [BURST, 0.5], [1.8, 0.05]], motorGain: 0.21,
    arcs: [2, 0.8, 0.7], parts: [["block", 3, 1.02, 0.95], ["casing", 2, 0.51, 0.75]], end: 1.95,
    extra: (kit, at, out) => {
      kit.noise({ at: at + BURST, length: 0.9, gain: 0.3, filter: "bandpass", freq: [3600, 700], q: 0.9, attack: 0.02, hold: 0.12, out });
      // Steel under load slips and catches: a creak that slows as the weight settles.
      kit.tone({ at: at + 0.05, length: 0.6, freq: [[0, 210], [0.25, 150], [0.6, 260]], gain: 0.16, type: "sawtooth", attack: 0.08, hold: 0.3, out: kit.filter("bandpass", 1150, 5, out) });
    },
  }),
  // Command unit: a layered cry over a reactor racing past its limit, then a long fall through static.
  q: die("q", {
    voice: {
      seconds: 1.9, second: 1.498, ring: 37, chest: [262, 0.5], shake: [7.5, 0.045],
      pitch: [[0, 290], [0.15, 410], [0.4, 380], [BURST, 560], [1, 210], [1.9, 48]],
      level: [[0, 0.8], [0.15, 1], [BURST, 1], [1.05, 0.65], [1.9, 0]],
      low: [[0, 560], [0.3, 920], [BURST, 1250], [1.9, 260]], high: [[0, 1900], [BURST, 2600], [1.9, 700]],
      hold: [[0, 16000], [BURST, 10000], [1.9, 1500]],
      stutters: [[0.3, 0.033, 0.4], [0.76, 0.06, 0.94], [1.3, 0.085, 1.56]],
    },
    ceiling: 0.68, push: 0.95, voiceGain: 0.43, motor: [[0, 0.8], [BURST, 2.6], [1.85, 0.08]], motorGain: 0.31,
    arcs: [3, 1.02, 0.9], parts: [["casing", 3, 0.61, 0.95], ["tin", 2, 0.37, 0.8]], end: 1.95,
    extra: (kit, at, out) => {
      kit.noise({ at: at + 0.62, length: 1.1, gain: 0.14, filter: "bandpass", freq: [2600, 380], q: 2.2, rate: 0.35, attack: 0.02, out });
      relay(kit, at + 1.82, 0.22, out);
    },
  }),
  // Sovereign: a deep double voice; the reactor's beat stumbles, bursts and never catches again.
  k: die("k", {
    voice: {
      seconds: 1.95, second: 1.335, ring: 29, chest: [196, 0.55], shake: [5.3, 0.04],
      pitch: [[0, 128], [0.18, 188], [0.42, 160], [BURST, 236], [1.05, 104], [1.95, 30]],
      level: [[0, 0.85], [0.18, 1], [BURST, 1], [1.1, 0.75], [1.95, 0]],
      low: [[0, 420], [0.3, 760], [BURST, 980], [1.95, 210]], high: [[0, 1300], [BURST, 2400], [1.95, 560]],
      hold: [[0, 12000], [BURST, 8000], [1.95, 1300]],
      stutters: [[0.34, 0.05, 0.46], [0.84, 0.08, 1.04], [1.36, 0.11, 1.7]],
    },
    ceiling: 0.7, push: 0.95, voiceGain: 0.48, motor: [[0, 0.55], [BURST, 1.35], [1.9, 0.05]], motorGain: 0.31,
    arcs: [3, 0.95, 0.75], parts: [["block", 2, 0.85, 1.2], ["casing", 3, 0.54, 0.85]], end: 2,
    extra: (kit, at, out) => {
      for (const [beat, gain] of [[0, 0.4], [0.17, 0.42], [0.31, 0.45], [0.42, 0.48], [0.51, 0.5], [1.3, 0.22], [1.62, 0.14]])
        kit.tone({ at: at + beat, length: 0.16, freq: [230, 105], gain, type: "triangle", attack: 0.006, out });
      relay(kit, at + 1.9, 0.24, out);
    },
  }),
};
