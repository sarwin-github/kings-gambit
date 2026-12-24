import type { Cue, SfxKit, Sweep } from "./kit";

/**
 * The wizards' spells. Most of the material is baked sample by sample: stone
 * is a handful of quick contacts ringing dull modes, thunder is hundreds of
 * pressure waves arriving from a crooked channel, a creaking stem is stick-slip
 * pulses through wood. A cue then layers a few takes at varied speeds, which
 * keeps it to a few dozen nodes however dense it sounds.
 */

// --- Sample-level building blocks ----------------------------------------------

/** Fixed seed: a baked take is the same in every game, so it is the one that was measured. */
function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Adds a decaying sine (`decay`: seconds to -60 dB) as a two-pole recursion. */
function ping(data: Float32Array, rate: number, at: number, hz: number, gain: number, decay: number): void {
  if (hz > rate * 0.45) return;
  const from = Math.max(0, Math.floor(at * rate));
  const to = Math.min(data.length, from + Math.ceil(decay * rate));
  const w = (2 * Math.PI * hz) / rate, r = Math.exp(-6.9 / (decay * rate));
  const c = 2 * r * Math.cos(w), d = r * r;
  let a = 0, b = -gain * Math.sin(w);
  for (let i = from; i < to; i += 1) {
    const y = c * a - d * b;
    b = a;
    a = y;
    data[i] += y;
  }
}

/** Adds one pressure wave: a jump up, a straight fall through zero, a jump back. */
function shock(data: Float32Array, rate: number, at: number, seconds: number, gain: number): void {
  const from = Math.max(0, Math.floor(at * rate)), n = Math.max(3, Math.round(seconds * rate));
  for (let i = 0; i < n && from + i < data.length; i += 1) {
    const u = i / (n - 1);
    data[from + i] += gain * (1 - 2 * u) * Math.min(1, u * 12, (1 - u) * 12);
  }
}

/** Adds a puff of noise with a sharp front. */
function puff(data: Float32Array, rate: number, at: number, seconds: number, gain: number, random: () => number): void {
  const from = Math.max(0, Math.floor(at * rate)), n = Math.ceil(seconds * rate);
  for (let i = 0; i < n && from + i < data.length; i += 1) data[from + i] += gain * (random() * 2 - 1) * (1 - i / n) ** 3;
}

function normalise(data: Float32Array): void {
  let peak = 1e-9;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < data.length; i += 1) data[i] /= peak;
}

const between = (random: () => number, lo: number, hi: number) => lo + (hi - lo) * random();
/** Evenly spread over octaves rather than hertz. */
const octaves = (random: () => number, lo: number, hi: number) => lo * (hi / lo) ** random();

// --- Takes --------------------------------------------------------------------

type Take = (kit: SfxKit) => AudioBuffer;
const TAKES: Take[] = [];
/**
 * Every take, to bake ahead of the first fight: a spell's own takes cost 10 to
 * 30 ms together the first time, so calling these one per idle slice keeps that
 * off the frame the spell starts on.
 */
export const WIZARDS_TAKES: readonly Take[] = TAKES;
function take(key: string, seconds: number, seed: number, fill: (data: Float32Array, rate: number, random: () => number) => void): Take {
  const made: Take = (kit) => kit.bake(`wizards:${key}`, seconds, (data, rate) => {
    fill(data, rate, seeded(seed));
    normalise(data);
  });
  TAKES.push(made);
  return made;
}

/** Rock on rock: three to five contacts inside 50 ms, each ringing dull, uneven modes for a few hundredths. */
const STONES = [11, 29, 47].map((seed) => take(`stone${seed}`, 0.32, seed, (data, rate, random) => {
  const modes = Array.from({ length: 13 }, () => octaves(random, 170, 5600));
  const contacts = 3 + Math.floor(random() * 3);
  for (let c = 0; c < contacts; c += 1) {
    const at = c ? between(random, 0.004, 0.055) : 0, hard = c ? between(random, 0.3, 0.65) * (1 - at / 0.08) : 1;
    puff(data, rate, at, 0.003 + 0.004 * random(), hard * 0.9, random);
    for (const hz of modes) ping(data, rate, at, hz * between(random, 0.98, 1.02), hard * between(random, 0.15, 0.5) * Math.min(1, 900 / hz) ** 0.5, Math.min(0.15, 26 / hz + 0.012));
  }
  // Crushed grit in the joint.
  for (let i = 0; i < 26; i += 1) puff(data, rate, 0.075 * random() ** 1.6, 0.002 + 0.004 * random(), 0.35 * random(), random);
}));

/** Rubble tumbling to rest: pebbles that each bounce in shortening hops, thinning out over two seconds. */
const RUBBLE = take("rubble", 2, 71, (data, rate, random) => {
  for (let i = 0; i < 62; i += 1) {
    const big = random() ** 2.2, hz = 3400 - 2700 * big;
    let at = 1.45 * random() ** 1.9, hop = between(random, 0.05, 0.16), hit = (0.18 + 0.82 * big) * (1 - at / 2);
    for (let k = 0; k < 6 && hop > 0.008; k += 1) {
      puff(data, rate, at, 0.002, hit * 0.7, random);
      for (const ratio of [1, 1.53, 2.31]) ping(data, rate, at, hz * ratio * between(random, 0.92, 1.08), (hit * 0.6) / ratio, 0.012 + 14 / hz);
      at += hop;
      hop *= between(random, 0.5, 0.75);
      hit *= 0.62;
    }
  }
  // Sand running under it.
  let low = 0;
  for (let i = 0; i < data.length; i += 1) {
    const white = random() * 2 - 1;
    low += (white - low) * 0.35;
    data[i] += 0.05 * (white - low) * (1 - i / data.length) ** 2.5;
  }
});

/** Flame: air shuddering in the heat, a rumble whose level laps a dozen times a second. */
const FLAME = take("flame", 2.6, 83, (data, rate, random) => {
  const lap = 1 - Math.exp((-2 * Math.PI * 11) / rate), soft = 1 - Math.exp((-2 * Math.PI * 520) / rate), deep = 1 - Math.exp((-2 * Math.PI * 70) / rate);
  let l1 = 0, l2 = 0, a = 0, b = 0;
  for (let i = 0; i < data.length; i += 1) {
    const white = random() * 2 - 1;
    l1 += ((random() * 2 - 1) - l1) * lap;
    l2 += (l1 - l2) * lap;
    a += (white - a) * soft;
    b += (a - b) * deep;
    const gate = Math.min(1, Math.abs(l2) * 55);
    data[i] = (a - b) * (0.22 + 0.78 * gate) + 0.06 * white * gate * gate;
  }
});

/** Pockets of sap and air bursting: sparse, mostly faint, now and then loud. */
const CRACKLE = take("crackle", 2.6, 97, (data, rate, random) => {
  for (let at = 0; at < 2.6; at += -Math.log(1 - random()) / 46) {
    const loud = random() ** 5 * 0.9 + 0.07;
    puff(data, rate, at, between(random, 0.0008, 0.006), loud, random);
    ping(data, rate, at, octaves(random, 700, 6200), loud * 0.6, between(random, 0.003, 0.012));
  }
});

/** The sky tearing: a ragged run of tiny shocks, like heavy cloth ripped by hand. */
const TEAR = take("tear", 2.4, 113, (data, rate, random) => {
  let pull = 0.5;
  for (let at = 0; at < 2.4; ) {
    pull += (random() - pull) * 0.09;
    shock(data, rate, at, between(random, 0.0003, 0.0016), (0.15 + random() ** 2) * (0.25 + pull) * (random() < 0.5 ? -1 : 1));
    at += between(random, 0.0009, 0.0042) * (1.5 - pull);
  }
});

/** Corona off the pages: tight clusters of hair-thin sparks. */
const STATIC = take("static", 1.4, 131, (data, rate, random) => {
  for (let at = 0; at < 1.4; at += between(random, 0.012, 0.05)) {
    const loud = 0.25 + 0.75 * random() ** 2, sparks = 2 + Math.floor(random() * 7);
    for (let k = 0, t = at; k < sparks; k += 1, t += between(random, 0.0007, 0.005)) {
      shock(data, rate, t, between(random, 0.0001, 0.0003), loud * between(random, 0.4, 1));
      ping(data, rate, t, octaves(random, 2200, 9000), loud * 0.35, 0.004);
    }
  }
});

/** The return stroke close by: one hard shock, then the nearest kinks of the channel arriving on its heels. */
const CRACKS = [151, 167].map((seed) => take(`crack${seed}`, 0.36, seed, (data, rate, random) => {
  shock(data, rate, 0, 0.0011, 1);
  shock(data, rate, 0.0008, 0.0035, -0.8);
  for (let i = 0; i < 130; i += 1) {
    const at = -Math.log(1 - random() * 0.985) * 0.034;
    shock(data, rate, at, octaves(random, 0.00012, 0.003) + at * 0.02, 0.85 * Math.exp(-at / 0.075) * between(random, 0.25, 1) * (random() < 0.5 ? -1 : 1));
  }
}));

/** Thunder rolling off: claps from farther and farther up the channel, each duller and more smeared. */
const THUNDER = take("thunder", 3.2, 181, (data, rate, random) => {
  for (const [when, spread, loud] of [[0.05, 0.05, 1], [0.2, 0.06, 0.85], [0.42, 0.1, 0.8], [0.74, 0.13, 0.6], [1.08, 0.17, 0.5], [1.6, 0.22, 0.36], [2.15, 0.28, 0.24]]) {
    for (let i = 0; i < 80; i += 1) {
      const at = Math.max(0, when + spread * (random() + random() + random() - 1.5));
      shock(data, rate, at, between(random, 0.0008, 0.0045) + 0.0035 * when * (0.4 + random()), loud * between(random, 0.2, 1) * (random() < 0.5 ? -1 : 1));
    }
  }
  let low = 0;
  for (let i = 0; i < data.length; i += 1) {
    const t = i / rate;
    low += (data[i] - low) * (1 - Math.exp((-2 * Math.PI * (260 + 3400 * Math.exp(-t / 0.45))) / rate));
    data[i] = low * Math.min(1, (3.2 - t) / 1.2);
  }
});

/** A green stem under load: fibres stick and slip, faster as the pull grows, through a woody body. */
const CREAK = take("creak", 1.4, 199, (data, rate, random) => {
  let wander = 0;
  for (let at = 0.01; at < 1.32; ) {
    const u = at / 1.4;
    wander += (random() - 0.5) * 0.5 - wander * 0.15;
    const speed = (24 + 62 * Math.sin(Math.PI * u) ** 1.4) * 2 ** wander, hit = (0.35 + 0.65 * random()) * Math.sin(Math.PI * u) ** 0.5;
    puff(data, rate, at, 0.0015, hit * 0.5, random);
    for (const [hz, gain, decay] of [[395, 0.7, 0.045], [560, 0.8, 0.036], [790, 1, 0.03], [1370, 0.6, 0.02], [2250, 0.35, 0.012]]) ping(data, rate, at, hz * (1 + 0.12 * u), hit * gain * between(random, 0.6, 1), decay);
    at += 1 / speed;
  }
});

/** Leaves and petals brushing past each other. */
const RUSTLE = take("rustle", 1.8, 211, (data, rate, random) => {
  for (let i = 0; i < 230; i += 1) {
    const at = 1.75 * random(), loud = 0.12 + random() ** 3;
    puff(data, rate, at, between(random, 0.004, 0.022), loud * 0.5, random);
    ping(data, rate, at, octaves(random, 900, 4800), loud * 0.3, 0.008);
  }
});

/** Torn petals beating the air, each slowing as it drifts down. */
const FLUTTER = take("flutter", 1.5, 223, (data, rate, random) => {
  for (let petal = 0; petal < 11; petal += 1) {
    const loud = between(random, 0.35, 1);
    for (let at = 0.05 * random(), beat = between(random, 0.038, 0.062); at < 1.4; at += beat, beat *= between(random, 1.04, 1.13)) puff(data, rate, at, beat * 0.7, loud * (1 - at / 1.5) ** 1.5, random);
  }
  // Soft skin, not paper: the top is gone.
  let low = 0;
  for (let i = 0; i < data.length; i += 1) data[i] = low += (data[i] - low) * 0.22;
});

/** A cast bell a fifth of a second into its bloom: hum, prime, major tierce, quint, nominal and rim, the low ones in beating pairs. */
const BELL_PRIME = 392;
const BELL = take("bell", 2.8, 239, (data, rate) => {
  for (const [ratio, gain, decay, split] of [[0.5, 0.75, 4.2, 0.35], [1, 1, 3.4, 0.6], [1.25, 0.55, 2.4, 0.9], [1.5, 0.32, 1.7, 0], [2, 0.7, 1.9, 1.3], [2.52, 0.24, 1, 0], [3.01, 0.26, 0.9, 0], [4.17, 0.15, 0.55, 0], [5.43, 0.1, 0.35, 0], [6.8, 0.06, 0.2, 0]]) {
    ping(data, rate, 0, BELL_PRIME * ratio, gain, decay);
    if (split) ping(data, rate, 0, BELL_PRIME * ratio + split * 2, gain * 0.6, decay);
  }
  // A felt-soft start and a clean end.
  for (let i = 0; i < 0.006 * rate; i += 1) data[i] *= i / (0.006 * rate);
  for (let i = 1; i <= 0.4 * rate; i += 1) data[data.length - i] *= i / (0.4 * rate);
});

/** One mote of light: a small glass bar, its overtones gone almost at once. */
const GLASS_BASE = 1568;
const GLASS = take("glass", 0.9, 251, (data, rate) => {
  for (const [ratio, gain, decay] of [[1, 1, 0.85], [1.004, 0.6, 0.8], [2.76, 0.3, 0.3], [5.4, 0.12, 0.12]]) ping(data, rate, 0, GLASS_BASE * ratio, gain, decay);
  for (let i = 0; i < 0.003 * rate; i += 1) data[i] *= i / (0.003 * rate);
});

// --- Playing them ---------------------------------------------------------------

interface Play {
  at: number;
  gain: number;
  rate?: number;
  /** Seconds heard; the whole take when left out. */
  length?: number;
  /** Die away from the start instead of holding: for textures thrown off by a hit. */
  decay?: boolean;
  /** Fade in; none by default, so a hit keeps its front. */
  attack?: number;
  filter?: BiquadFilterType;
  freq?: Sweep;
  q?: number;
  /** Start somewhere random in the take (textures, not hits). */
  loose?: boolean;
  out?: AudioNode;
}

/** Plays a take; returns the time it falls silent. */
function play(kit: SfxKit, buffer: AudioBuffer, spec: Play): number {
  const { at, gain } = spec, rate = spec.rate ?? 1, whole = buffer.duration / rate;
  const length = Math.min(spec.length ?? whole, whole);
  const source = kit.ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = rate;
  const level = kit.ctx.createGain();
  if (spec.attack) {
    level.gain.setValueAtTime(0, at);
    level.gain.linearRampToValueAtTime(gain, at + spec.attack);
  } else level.gain.setValueAtTime(gain, at);
  if (spec.decay) level.gain.exponentialRampToValueAtTime(gain * 0.01, at + length);
  else if (length < whole - 0.01) {
    level.gain.setValueAtTime(gain, at + Math.max(spec.attack ?? 0, length * 0.45));
    level.gain.linearRampToValueAtTime(0, at + length);
  }
  if (spec.filter) {
    const filter = kit.filter(spec.filter, 1000, spec.q ?? 0.7, level);
    kit.sweep(filter.frequency, spec.freq ?? 1000, at, length);
    source.connect(filter);
  } else source.connect(level);
  level.connect(spec.out ?? kit.out);
  source.start(at, spec.loose ? kit.random() * (whole - length) * rate : 0);
  source.stop(at + length + 0.02);
  return at + length;
}

const pick = <T>(kit: SfxKit, list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(kit.random() * list.length))];

/** A gain that grows from `floor` (a share of `gain`) and is loudest at `duration`, then lets go. */
function swell(kit: SfxKit, at: number, duration: number, gain: number, floor: number, release: number, out: AudioNode = kit.out): GainNode {
  const node = kit.ctx.createGain();
  node.gain.setValueAtTime(0, at);
  node.gain.linearRampToValueAtTime(gain * floor, at + Math.min(0.05, duration * 0.2));
  node.gain.exponentialRampToValueAtTime(gain, at + duration);
  node.gain.exponentialRampToValueAtTime(gain * 0.001, at + duration + release);
  node.connect(out);
  return node;
}

/** A looped flutter on `node`'s level, `hz` times a second. */
function flutter(kit: SfxKit, node: GainNode, at: number, length: number, hz: Sweep, depth: number): void {
  const wobble = kit.ctx.createOscillator(), amount = kit.ctx.createGain();
  kit.sweep(wobble.frequency, hz, at, length);
  amount.gain.value = depth;
  wobble.connect(amount);
  amount.connect(node.gain);
  wobble.start(at);
  wobble.stop(at + length);
}

/** Louder with weight: 1 at the usual 0.5. */
const force = (weight: number) => 0.65 + 0.7 * Math.min(1, Math.max(0, weight));

// --- Rook: the rockfall -----------------------------------------------------------

/** The boulders on their way down: they grate loose overhead, then the air ahead of them builds. */
const boulderFall: Cue = (kit, at, { duration = 0.92, weight }) => {
  const level = force(weight), end = at + duration;
  play(kit, pick(kit, STONES)(kit), { at, gain: 0.1 * level, rate: kit.range(0.75, 0.95), filter: "lowpass", freq: 1500 });
  play(kit, RUBBLE(kit), { at: at + 0.02, gain: 0.26 * level, rate: kit.range(0.8, 1), length: duration * 0.8, filter: "lowpass", freq: 2400 });
  // Rough stone turning over as it drops: the rush of air throbs with the tumble.
  const air = swell(kit, at, duration, 1.15 * level, 0.11, 0.12), tumble = kit.group(0.7, air);
  flutter(kit, tumble, at, duration + 0.12, [kit.range(6, 8), kit.range(13, 17)], 0.3);
  const length = duration + 0.14;
  kit.noise({ at, length, gain: 0.85, colour: "brown", filter: "bandpass", freq: [[0, 130], [duration, kit.range(330, 400)]], q: 0.9, attack: 0.02, hold: length, out: tumble });
  kit.noise({ at, length, gain: 0.5, colour: "pink", filter: "bandpass", freq: [[0, 420], [duration, kit.range(1150, 1400)]], q: 1.3, attack: 0.02, hold: length, out: tumble });
  return end + 0.16;
};

/** One boulder landing: stone on stone, its mass knocking the slab, grit thrown off. */
const boulderLand: Cue = (kit, at, { weight }) => {
  const level = 0.8 * force(weight), size = kit.range(1.25, 1.45) - 0.75 * weight;
  play(kit, pick(kit, STONES)(kit), { at, gain: 0.62 * level, rate: size });
  play(kit, pick(kit, STONES)(kit), { at: at + kit.range(0.012, 0.03), gain: 0.3 * level, rate: size * 1.5 });
  kit.tone({ at, length: 0.13, freq: [210 * size, 95 * size], gain: 0.42 * level, attack: 0.002 });
  play(kit, RUBBLE(kit), { at: at + 0.03, gain: 0.22 * level, rate: kit.range(1.15, 1.5), length: 0.55 });
  return at + 0.6;
};

/** The great boulder: it strikes, splits along its grain, and the pieces tumble away to grit. */
const boulderCrush: Cue = (kit, at, { weight }) => {
  const level = force(weight), hard = kit.drive(2.4, kit.group(0.6 * level));
  play(kit, STONES[0](kit), { at, gain: 0.85, rate: kit.range(0.44, 0.5), out: hard });
  play(kit, STONES[1](kit), { at: at + 0.004, gain: 0.6, rate: kit.range(0.74, 0.84), out: hard });
  kit.tone({ at, length: 0.24, freq: [150, 68], gain: 0.55, attack: 0.002, out: hard });
  kit.noise({ at, length: 0.3, gain: 0.55, colour: "brown", filter: "lowpass", freq: [900, 160], attack: 0.003, out: hard });
  // Cracks running through it, quick at first and then letting go.
  let t = at + 0.05;
  for (let i = 0; i < 5; i += 1) {
    play(kit, pick(kit, STONES)(kit), { at: t, gain: (0.44 - 0.06 * i) * level, rate: kit.range(0.85, 1.7) });
    t += kit.range(0.03, 0.07) + 0.012 * i;
  }
  const loose = kit.group(level);
  play(kit, RUBBLE(kit), { at: at + 0.07, gain: 0.46, rate: kit.range(0.55, 0.65), length: 2.1, filter: "lowpass", freq: [4200, 1500], out: loose });
  play(kit, RUBBLE(kit), { at: at + 0.13, gain: 0.25, rate: kit.range(0.98, 1.15), out: loose });
  // Dust breathing out across the floor.
  kit.noise({ at: at + 0.03, length: 1.1, gain: 0.07, colour: "pink", filter: "bandpass", freq: [1500, 500], q: 0.6, attack: 0.09, out: loose });
  return at + 2.3;
};

// --- Bishop: the meteors -----------------------------------------------------------

/** A meteor coming in: the sky tears, the fire bellows, and the pitch sinks as it grows. */
const meteorFall: Cue = (kit, at, { duration = 0.75, weight }) => {
  const level = force(weight), length = duration + 0.1, sink = kit.range(0.92, 1.08);
  const body = swell(kit, at, duration, 0.36 * level, 0.1, 0.09), torn = kit.drive(2.2, body);
  play(kit, FLAME(kit), { at, gain: 1.1, rate: 1.7 * sink, length: length + 0.4, loose: true, filter: "lowpass", freq: [[0, 2600], [duration, 1100]], out: torn });
  // The burning note itself: turbulence squeezed into a sinking band, no clean tone.
  kit.noise({ at, length, gain: 1.5, colour: "pink", filter: "bandpass", freq: [[0, 1500 * sink], [duration, 330 * sink]], q: 3.2, attack: 0.02, hold: length, out: torn });
  kit.noise({ at, length, gain: 0.5, colour: "pink", filter: "bandpass", freq: [[0, 3400 * sink], [duration, 900 * sink]], q: 2.2, attack: 0.02, hold: length, out: torn });
  const rip = play(kit, TEAR(kit), { at, gain: 0.34, rate: kit.range(1.05, 1.2), length: length + 0.3, loose: true, filter: "bandpass", freq: [[0, 4200], [duration, 1500]], q: 0.6, out: body });
  play(kit, CRACKLE(kit), { at, gain: 0.4, rate: 1.15, length: length + 0.3, loose: true, out: body });
  return Math.max(rip, at + length);
};

/** A meteor bursting on the board: a shell cracking off white-hot stone, then steam and ticking slag. */
const meteorHit: Cue = (kit, at, { weight }) => {
  const level = force(weight), big = Math.min(1, weight), hard = kit.drive(3, kit.group(0.46 * level));
  play(kit, pick(kit, CRACKS)(kit), { at, gain: 0.75, rate: kit.range(0.6, 0.72), filter: "lowpass", freq: 6500, out: hard });
  play(kit, pick(kit, STONES)(kit), { at, gain: 0.8, rate: kit.range(0.72, 0.85) - 0.2 * big, out: hard });
  kit.tone({ at, length: 0.2, freq: [190, 74], gain: 0.5, attack: 0.002, out: hard });
  play(kit, FLAME(kit), { at, gain: 1, rate: 1.2, length: 0.9 + 0.5 * big, loose: true, decay: true, filter: "lowpass", freq: [3600, 700], out: hard });
  play(kit, RUBBLE(kit), { at: at + 0.04, gain: 0.3 * level, rate: kit.range(1.15, 1.35), length: 0.9 });
  // Hot slag on cold stone.
  const sizzle = 0.8 + 0.9 * big, hiss = kit.group(0.34 * level);
  flutter(kit, hiss, at, sizzle, [31, 17], 0.13 * level);
  kit.noise({ at: at + 0.05, length: sizzle, gain: 0.8, filter: "bandpass", freq: [6800, 3600], q: 0.8, attack: 0.06, out: hiss });
  play(kit, CRACKLE(kit), { at: at + 0.06, gain: 0.34 * level, rate: kit.range(0.95, 1.2), length: sizzle + 0.2, loose: true, filter: "highpass", freq: 900 });
  return at + sizzle + 0.3;
};

// --- Knight: the lightning -----------------------------------------------------------

/** The air charging round the tome: sparks quicken and brighten over a strained hum until it has to break. */
const staticGather: Cue = (kit, at, { duration = 0.6, weight }) => {
  const level = force(weight), length = duration + 0.05;
  const charge = kit.drive(3, swell(kit, at, duration, 0.5 * level, 0.16, 0.04));
  play(kit, STATIC(kit), { at, gain: 0.9, rate: kit.range(0.85, 0.95), length: length + 0.4, loose: true, out: charge });
  play(kit, STATIC(kit), { at: at + duration * 0.3, gain: 0.75, rate: kit.range(1.4, 1.6), length: length + 0.3, loose: true, out: charge });
  // Mains-like buzz gated by the arcs, kept thin so it reads as strain, not as a note.
  const hum = kit.filter("bandpass", 1900, 1.1, charge), buzz = kit.group(0.42, hum);
  flutter(kit, buzz, at, length, [19, 43], 0.36);
  for (const hz of [97, 194.9]) kit.tone({ at, length, freq: [hz, hz * 1.22], gain: 0.8, type: "sawtooth", attack: 0.03, hold: length, out: buzz });
  kit.noise({ at, length, gain: 0.32, filter: "bandpass", freq: [2600, 7600], q: 1.2, attack: 0.03, hold: length, out: charge });
  return at + length;
};

/** The bolt: a crack with no run-up, the channel's tatter, then thunder rolling away across the hall. */
const lightningBolt: Cue = (kit, at, { weight }) => {
  const level = force(weight);
  const crack = kit.drive(2.6, kit.group(0.52 * level));
  play(kit, CRACKS[0](kit), { at, gain: 1, rate: kit.range(0.92, 1.05), out: crack });
  play(kit, CRACKS[1](kit), { at: at + 0.006, gain: 0.5, rate: kit.range(0.55, 0.62), out: crack });
  kit.noise({ at, length: 0.09, gain: 1, filter: "highpass", freq: [4200, 1600], attack: 0.001, out: crack });
  play(kit, STATIC(kit), { at: at + 0.02, gain: 0.4 * level, rate: 1.2, length: 0.6, loose: true, decay: true });
  const roll = kit.group(level);
  play(kit, THUNDER(kit), { at: at + 0.015, gain: 0.46, rate: kit.range(0.88, 1.08), out: roll });
  play(kit, THUNDER(kit), { at: at + kit.range(0.16, 0.24), gain: 0.22, rate: kit.range(0.62, 0.7), length: 3, out: roll });
  kit.noise({ at: at + 0.05, length: 2.6, gain: 0.16, colour: "brown", filter: "lowpass", freq: [420, 110], attack: 0.12, out: roll });
  return at + 3.7;
};

/** The channel striking again: a thinner, shorter crack. */
const lightningAgain: Cue = (kit, at, { weight }) => {
  const level = force(weight), crack = kit.drive(2, kit.group(0.42 * level));
  play(kit, pick(kit, CRACKS)(kit), { at, gain: 0.95, rate: kit.range(1.15, 1.5), length: 0.2, out: crack });
  play(kit, STATIC(kit), { at: at + 0.01, gain: 0.3, rate: kit.range(1.2, 1.5), length: 0.25, loose: true, out: crack });
  return at + 0.3;
};

// --- Queen: the lotus ------------------------------------------------------------------

/** Motes of light: small glass bars on a pentatonic run, never the same order. */
function shimmer(kit: SfxKit, at: number, length: number, count: number, gain: number, out: AudioNode = kit.out): void {
  for (let i = 0; i < count; i += 1) {
    const step = pick(kit, [0.75, 0.8409, 1, 1.1225, 1.2599, 1.4983]);
    play(kit, GLASS(kit), { at: at + (length * (i + kit.random())) / count, gain: gain * kit.range(0.35, 1), rate: step * kit.range(0.997, 1.003), out });
  }
}

/** The lotus forcing its way up: a flagstone gives, stems creak under the strain, leaves unroll, light gathers. */
const lotusGrow: Cue = (kit, at, { duration = 1.15, weight }) => {
  const level = force(weight), end = at + duration;
  play(kit, pick(kit, STONES)(kit), { at, gain: 0.2 * level, rate: kit.range(0.6, 0.7), filter: "lowpass", freq: 1800 });
  play(kit, RUBBLE(kit), { at: at + 0.02, gain: 0.16 * level, rate: kit.range(0.9, 1.1), length: 0.7 });
  const stems = kit.group(0.5 * level);
  play(kit, CREAK(kit), { at: at + 0.04, gain: 0.8, rate: kit.range(0.72, 0.8), length: duration, attack: 0.05, out: stems });
  play(kit, CREAK(kit), { at: at + duration * 0.24, gain: 0.55, rate: kit.range(1.1, 1.25), length: duration * 0.8, out: stems });
  play(kit, CREAK(kit), { at: at + duration * 0.5, gain: 0.32, rate: kit.range(1.6, 1.85), length: duration * 0.6, out: stems });
  play(kit, RUSTLE(kit), { at: at + duration * 0.12, gain: 0.26 * level, rate: kit.range(0.7, 0.85), length: duration * 0.95, attack: duration * 0.4, loose: true, filter: "lowpass", freq: 3800 });
  // Sap rising: a breath of air that opens with the petals.
  const air = swell(kit, at, duration, 0.16 * level, 0.08, 0.25);
  kit.noise({ at, length: duration + 0.25, gain: 1, colour: "pink", filter: "bandpass", freq: [[0, 300], [duration, 1300]], q: 1.6, attack: 0.05, hold: duration, out: air });
  shimmer(kit, at + duration * 0.4, duration * 0.6, 7, 0.085 * level);
  return end + 0.9;
};

/** The petals closing on the victim: skin sliding over skin, a run of soft slaps, a tight clap, and the light straining inside. */
const lotusShut: Cue = (kit, at, { duration = 0.6, weight }) => {
  const level = force(weight), shut = at + Math.min(0.44, duration * 0.74), end = at + duration;
  play(kit, RUSTLE(kit), { at, gain: 0.62 * level, rate: kit.range(1, 1.15), length: shut - at + 0.12, attack: 0.12, loose: true, filter: "lowpass", freq: 4200 });
  kit.noise({ at, length: shut - at + 0.08, gain: 0.5 * level, colour: "pink", filter: "bandpass", freq: [[0, 380], [(shut - at) * 0.6, 1500], [shut - at, 620]], q: 1.2, attack: (shut - at) * 0.7 });
  play(kit, CREAK(kit), { at, gain: 0.2 * level, rate: kit.range(1.9, 2.2) });
  for (let i = 0; i < 6; i += 1) {
    const last = i === 5, t = last ? shut : at + (shut - at) * (0.45 + 0.1 * i) + kit.range(-0.01, 0.01);
    kit.noise({ at: t, length: last ? 0.07 : 0.035, gain: (last ? 0.85 : 0.2 + 0.05 * i) * level, colour: "pink", filter: "bandpass", freq: [last ? 1500 : kit.range(1500, 2300), last ? 420 : 800], q: 0.8, attack: 0.001 });
  }
  kit.tone({ at: shut, length: 0.12, freq: [185, 92], gain: 0.34 * level, attack: 0.002 });
  // What is caught inside: an open fifth pulled sharp until the bud cannot hold it.
  const glow = swell(kit, at, duration, 0.14 * level, 0.05, 0.05), petals = kit.filter("lowpass", 700, 1.5, glow);
  kit.sweep(petals.frequency, [500, 3200], at, duration);
  for (const hz of [196, 294.6, 393.4]) kit.tone({ at, length: duration + 0.05, freq: [hz, hz * 1.5], gain: 0.4, type: "triangle", attack: 0.05, hold: duration, out: petals });
  return Math.max(end + 0.06, at + 0.76);
};

/** The bloom bursting: petals torn from the stem at once, a warm gust of light, then flutter and falling motes. */
const lotusBlast: Cue = (kit, at, { weight }) => {
  const level = force(weight), hard = kit.drive(2.2, kit.group(0.5 * level));
  play(kit, pick(kit, CRACKS)(kit), { at, gain: 0.55, rate: kit.range(0.5, 0.58), filter: "lowpass", freq: 3600, out: hard });
  play(kit, TEAR(kit), { at, gain: 0.55, rate: kit.range(0.8, 0.95), length: 0.24, loose: true, out: hard });
  kit.tone({ at, length: 0.32, freq: [230, 82], gain: 0.6, attack: 0.003, out: hard });
  kit.noise({ at, length: 0.6, gain: 0.75, colour: "pink", filter: "bandpass", freq: [[0, 500], [0.06, 1700], [0.6, 320]], q: 0.7, attack: 0.012, out: hard });
  play(kit, BELL(kit), { at, gain: 0.2 * level, rate: kit.range(1.49, 1.51), length: 1.5 });
  play(kit, FLUTTER(kit), { at: at + 0.06, gain: 0.3 * level, rate: kit.range(0.95, 1.1), attack: 0.04 });
  play(kit, RUSTLE(kit), { at: at + 0.1, gain: 0.14 * level, rate: 1, length: 1.2, loose: true });
  shimmer(kit, at + 0.05, 0.9, 7, 0.1 * level);
  return at + 1.9;
};

// --- King: the holy light -----------------------------------------------------------------

/** "Ah" as a choir sings it: [hz, narrowness, level] per formant. The top one is the singers' ring. */
const AH = [[330, 0.8, 0.55], [800, 7, 1], [1150, 9, 0.6], [2900, 14, 0.16]] as const;

/** Voices through one throat; each part follows its own [seconds, hz] line. Returns the end. */
function choir(kit: SfxKit, at: number, length: number, parts: readonly Sweep[], out: AudioNode): void {
  const throat = kit.group(1, kit.ctx.createGain());
  throat.disconnect();
  for (const [hz, q, level] of AH) throat.connect(kit.filter(hz < 400 ? "lowpass" : "bandpass", hz * kit.range(0.98, 1.02), q, kit.group(level, out)));
  // Two singers' vibratos, so the section never moves as one.
  const vibrato = [5.1, 5.9].map((hz) => {
    const wave = kit.ctx.createOscillator(), depth = kit.ctx.createGain();
    wave.frequency.value = hz * kit.range(0.95, 1.05);
    depth.gain.value = 11;
    wave.connect(depth);
    wave.start(at);
    wave.stop(at + length);
    return depth;
  });
  parts.forEach((line, i) => {
    for (const cents of [-7, 6]) {
      const voice = kit.ctx.createOscillator();
      voice.type = "sawtooth";
      voice.detune.value = cents + kit.range(-3, 3);
      kit.sweep(voice.frequency, line, at, length);
      vibrato[(i + (cents > 0 ? 1 : 0)) % 2].connect(voice.detune);
      voice.connect(throat);
      voice.start(at);
      voice.stop(at + length);
    }
  });
}

/** A held note that slides to the next over a twentieth of a second. */
const steps = (at: readonly number[], hz: readonly number[]): [number, number][] =>
  hz.flatMap((note, i): [number, number][] => (i ? [[at[i], hz[i - 1]], [at[i] + 0.05, note]] : [[0, note]]));

/** The light coming down in three steps: a choir's chord descends with each, nearer and fuller. */
const holyDescent: Cue = (kit, at, { duration = 0.95, weight }) => {
  const level = force(weight), length = duration + 0.35;
  // The beam drops at 0, 0.31 and 0.64 of the way; the last one lands at the end.
  const drop = [0, 0.31 * duration, 0.64 * duration];
  const voices = swell(kit, at, duration, 0.2 * level, 0.3, 0.35);
  choir(kit, at, length, [steps(drop, [783.99, 587.33, 493.88]), steps(drop, [587.33, 493.88, 392]), steps(drop, [493.88, 392, 293.66])], voices);
  const beam = swell(kit, at, duration, 0.1 * level, 0.25, 0.2);
  kit.noise({ at, length, gain: 0.8, colour: "pink", filter: "bandpass", freq: [[0, 6400], [duration, 2300]], q: 0.9, attack: 0.04, hold: length, out: beam });
  shimmer(kit, at, duration, 6, 0.07 * level);
  return at + length + 0.5;
};

/** One of the two lesser strikes: a small bell touched by light. */
const holyTouch: Cue = (kit, at, { weight }) => {
  const level = force(weight);
  play(kit, BELL(kit), { at, gain: 0.28 * level, rate: pick(kit, [1.4983, 1.2599]) * kit.range(0.998, 1.002), length: 1.1 });
  kit.noise({ at, length: 0.22, gain: 0.2 * level, colour: "pink", filter: "bandpass", freq: [3200, 700], q: 0.7, attack: 0.002 });
  play(kit, GLASS(kit), { at: at + 0.02, gain: 0.08 * level, rate: 1.4983 });
  return at + 1.1;
};

/** The last strike: a great bell and the full choir at rest on its chord, with the stone answering under it. */
const holyHit: Cue = (kit, at, { weight }) => {
  const level = force(weight), length = 2.2;
  play(kit, BELL(kit), { at, gain: 0.42 * level, rate: kit.range(0.998, 1.002) });
  play(kit, BELL(kit), { at: at + 0.004, gain: 0.2 * level, rate: 0.5, length: 2.6 });
  play(kit, pick(kit, STONES)(kit), { at, gain: 0.24 * level, rate: kit.range(0.55, 0.65), filter: "lowpass", freq: 2200 });
  kit.noise({ at, length: 0.7, gain: 0.34 * level, colour: "pink", filter: "bandpass", freq: [[0, 4200], [0.7, 600]], q: 0.6, attack: 0.004 });
  choir(kit, at, length, [392, 493.88, 587.33], kit.envelope(at, length, 0.24 * level, 0.07, 0.5));
  shimmer(kit, at + 0.08, 1.1, 5, 0.07 * level);
  return at + 2.8;
};

// --- Pawn: the stamp and the fireball ----------------------------------------------------------

/** The staff brought down: an iron ferrule ringing off stone, the wooden shaft knocking behind it. */
const staffStomp: Cue = (kit, at, { weight }) => {
  const level = force(weight), hit = kit.group(0.72 * level);
  kit.strike(at, [[2130, 0.16, 0.16], [3480, 0.12, 0.11], [5260, 0.08, 0.07], [7400, 0.05, 0.04]], 1, hit);
  kit.strike(at + 0.002, [[236, 0.5, 0.11], [512, 0.34, 0.08], [905, 0.2, 0.05]], 1, hit);
  play(kit, pick(kit, STONES)(kit), { at, gain: 0.5, rate: kit.range(0.8, 0.95), out: hit });
  // The loose fit of the ferrule: it chatters once as the staff rebounds.
  kit.strike(at + kit.range(0.07, 0.1), [[2390, 0.05, 0.08], [540, 0.09, 0.05]], 1, hit);
  play(kit, RUBBLE(kit), { at: at + 0.03, gain: 0.12, rate: kit.range(1.3, 1.6), length: 0.6, out: hit });
  return at + 0.65;
};

/** Fire catching: air drawn in to the staff head, then the whoomph as it takes. */
const fireIgnite: Cue = (kit, at, { duration = 0.16, weight }) => {
  const level = force(weight), lit = at + duration * 0.6;
  const breath = swell(kit, at, duration * 0.6, 0.26 * level, 0.15, 0.05);
  kit.noise({ at, length: duration * 0.6 + 0.05, gain: 1, colour: "pink", filter: "bandpass", freq: [900, 2600], q: 1.1, attack: 0.01, hold: duration, out: breath });
  const whoomph = kit.drive(1.8, kit.group(0.4 * level));
  kit.tone({ at: lit, length: 0.32, freq: [[0, 74], [0.05, 128], [0.32, 62]], gain: 0.65, attack: 0.035, out: whoomph });
  kit.noise({ at: lit, length: 0.4, gain: 0.8, colour: "brown", filter: "lowpass", freq: [[0, 350], [0.06, 1500], [0.4, 260]], attack: 0.04, out: whoomph });
  play(kit, FLAME(kit), { at: lit, gain: 0.8, rate: kit.range(1, 1.2), length: 0.45, attack: 0.03, loose: true, out: whoomph });
  play(kit, CRACKLE(kit), { at: lit, gain: 0.2 * level, rate: 1.1, length: 0.4, loose: true });
  return lit + 0.46;
};

/** The ball in flight: a ragged roar that thickens and drops in pitch until it arrives. */
const fireFlight: Cue = (kit, at, { duration = 0.4, weight }) => {
  const level = force(weight), length = duration + 0.08;
  const body = swell(kit, at, duration, 0.5 * level, 0.35, 0.07), roar = kit.drive(2, body);
  play(kit, FLAME(kit), { at, gain: 1, rate: kit.range(1.25, 1.45), length: length + 0.4, loose: true, out: roar });
  play(kit, FLAME(kit), { at, gain: 0.7, rate: kit.range(2.1, 2.5), length: length + 0.3, loose: true, out: roar });
  kit.noise({ at, length, gain: 0.75, colour: "pink", filter: "bandpass", freq: [[0, kit.range(1000, 1250)], [duration, kit.range(420, 500)]], q: 1.5, attack: 0.01, hold: length, out: roar });
  play(kit, CRACKLE(kit), { at, gain: 0.3, rate: 1.2, length: length + 0.3, loose: true, out: body });
  return at + length;
};

/** The ball breaking: a wet slap of flame, fire rolling outward, embers spitting where it splashed. */
const fireBurst: Cue = (kit, at, { weight }) => {
  const level = force(weight), hard = kit.drive(2.4, kit.group(0.52 * level));
  play(kit, pick(kit, CRACKS)(kit), { at, gain: 0.6, rate: kit.range(0.48, 0.58), filter: "lowpass", freq: 4200, out: hard });
  kit.tone({ at, length: 0.26, freq: [170, 72], gain: 0.6, attack: 0.003, out: hard });
  kit.noise({ at, length: 0.55, gain: 0.95, colour: "brown", filter: "lowpass", freq: [[0, 3200], [0.55, 240]], attack: 0.004, out: hard });
  play(kit, FLAME(kit), { at: at + 0.01, gain: 1.1, rate: kit.range(1.1, 1.3), length: 1.2, loose: true, decay: true, filter: "lowpass", freq: [4800, 700], out: hard });
  // Small fires licking up off the stone and going out.
  play(kit, FLAME(kit), { at: at + 0.2, gain: 0.22 * level, rate: kit.range(0.85, 1), length: 1.4, attack: 0.15, loose: true });
  play(kit, CRACKLE(kit), { at: at + 0.03, gain: 0.42 * level, rate: kit.range(0.9, 1.1), length: 1.6, loose: true });
  kit.noise({ at: at + 0.02, length: 0.7, gain: 0.06 * level, filter: "bandpass", freq: [5200, 2600], q: 0.8, attack: 0.03 });
  return at + 1.65;
};

/** Attack sounds of the wizards, keyed "<rank>-<moment>". */
export const WIZARDS_ATTACKS = {
  "r-fall": boulderFall,
  "r-land": boulderLand,
  "r-crush": boulderCrush,
  "b-fall": meteorFall,
  "b-hit": meteorHit,
  "n-static": staticGather,
  "n-strike": lightningBolt,
  "n-again": lightningAgain,
  "q-grow": lotusGrow,
  "q-shut": lotusShut,
  "q-blast": lotusBlast,
  "k-light": holyDescent,
  "k-touch": holyTouch,
  "k-hit": holyHit,
  "p-stomp": staffStomp,
  "p-ignite": fireIgnite,
  "p-flight": fireFlight,
  "p-burst": fireBurst,
} satisfies Record<string, Cue>;
