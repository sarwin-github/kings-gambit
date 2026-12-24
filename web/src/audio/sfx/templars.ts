import { SfxKit, type Cue, type Sweep } from "./kit";

/**
 * Templar attack sounds. Steel is a struck bar: its partials sit at
 * 1 : 2.76 : 5.40 : 8.93 : 13.34, never at whole multiples (that is a bell),
 * each with a neighbour a fraction higher that makes the ring waver. Size sets
 * the pitch and the decay: dagger, sword, hammer on plate, then the king's
 * giant blade. Rings, mail, fire, venom and wood are drawn once into buffers
 * (`kit.bake`) and played back at varied speeds, so a cue costs few nodes.
 */

// ------------------------------------------------------------------ baking

/** [hz, level, seconds to -60 dB, beat hz with its twin (0 for none)]. */
type Mode = readonly [number, number, number, number?];

const BAR = [1, 2.756, 5.404, 8.933, 13.344, 18.64];
const rand = (lo: number, hi: number) => lo + (hi - lo) * Math.random();

function normalise(data: Float32Array): void {
  let peak = 0;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  if (peak > 0) for (let i = 0; i < data.length; i += 1) data[i] /= peak;
}

/** Adds one decaying sine from `at` (samples); `rise` bends its pitch upward as it dies (a bubble). */
function ping(data: Float32Array, rate: number, at: number, hz: number, level: number, t60: number, rise = 0): void {
  const end = Math.min(data.length, at + Math.ceil(t60 * rate));
  const fall = Math.pow(0.001, 1 / (t60 * rate));
  let phase = 0, step = (2 * Math.PI * hz) / rate, gain = level;
  if (rise <= 0) {
    // A steady pitch needs no sine per sample: a decaying two-pole recursion.
    const a = 2 * Math.cos(step) * fall, b = fall * fall;
    let before = 0, now = Math.sin(step) * level;
    for (let i = at; i < end; i += 1) {
      data[i] += now;
      const next = a * now - b * before;
      before = now;
      now = next;
    }
    return;
  }
  const bend = Math.pow(1 + rise, 1 / Math.max(1, end - at));
  for (let i = at; i < end; i += 1) {
    data[i] += Math.sin(phase) * gain;
    phase += step;
    step *= bend;
    gain *= fall;
  }
}

/** A band-pass that runs over samples, for colouring noise inside a bake. */
function resonator(rate: number, hz: number, q: number): (x: number) => number {
  const w = (2 * Math.PI * hz) / rate, alpha = Math.sin(w) / (2 * q), a0 = 1 + alpha;
  const b = alpha / a0, a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x) => {
    const y = b * (x - x2) - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}

/** The modes of a blade whose lowest bending mode is `low`; `bright` is what each higher mode keeps. */
function blade(low: number, t60: number, bright: number, clatter: number): Mode[] {
  const modes: Mode[] = [];
  BAR.forEach((ratio, i) => {
    const hz = low * ratio * rand(0.985, 1.015);
    // The lowest mode is held down: a hand on the hilt damps it, and alone it is a ding.
    if (hz < 15000) modes.push([hz, i ? Math.pow(bright, i) : 0.5, (i ? t60 : t60 * 0.7) / Math.pow(1.22, i), hz * rand(0.0008, 0.003)]);
  });
  // Twisting modes and the hilt's furniture: short, dense and out of tune with the rest.
  for (let i = 0; i < clatter; i += 1) modes.push([rand(2500, 11000), rand(0.12, 0.4), rand(0.06, 0.34)]);
  return modes;
}

function ringTake(kit: SfxKit, key: string, seconds: number, modes: () => Mode[]): AudioBuffer {
  return kit.bake(`templar:${key}`, seconds, (data, rate) => {
    for (const [hz, level, t60, beat] of modes()) {
      ping(data, rate, 0, hz, level, Math.min(t60, seconds));
      if (beat) ping(data, rate, 0, hz + beat, level * 0.6, Math.min(t60, seconds));
    }
    normalise(data);
  });
}

const RINGS = {
  dagger: (kit: SfxKit) => ringTake(kit, "dagger", 0.6, () => blade(1480, 0.65, 0.84, 8)),
  sword: (kit: SfxKit) => ringTake(kit, "sword", 1.1, () => blade(610, 1.25, 0.92, 12)),
  giant: (kit: SfxKit) => ringTake(kit, "giant", 3.1, () => [
    ...blade(148, 3.8, 0.96, 10),
    // The crossguard and pommel ring apart from the blade.
    [331, 0.6, 2.2, 1.7], [902, 0.7, 1.9, 2.3], [1487, 0.6, 1.6, 3.1], [2210, 0.5, 1.3, 4.3],
  ]),
  // Plate on a padded body: a dense, low, quickly choked clang.
  plate: (kit: SfxKit) => ringTake(kit, "plate", 0.6, () => [
    [287, 0.7, 0.3, 5], [463, 0.9, 0.42, 7], [711, 1, 0.5, 6], [1034, 0.8, 0.44, 9], [1391, 0.7, 0.36, 8],
    [1873, 0.55, 0.3], [2466, 0.5, 0.26], [3127, 0.42, 0.2], [4210, 0.3, 0.14], [5630, 0.2, 0.1],
  ]),
};

/** Riveted rings thrown against each other: hundreds of tiny high clicks, thinning out. */
const mail = (kit: SfxKit) => kit.bake("templar:mail", 0.4, (data, rate) => {
  for (let i = 0; i < 110; i += 1) {
    const at = Math.pow(Math.random(), 2.4) * 0.34;
    ping(data, rate, Math.floor(at * rate), rand(2600, 8800), rand(0.15, 1) * (1 - at * 2.2), rand(0.006, 0.035));
  }
  normalise(data);
});

/** Chips and grit coming down on flagstones. */
const chips = (kit: SfxKit) => kit.bake("templar:chips", 1, (data, rate) => {
  for (let i = 0; i < 90; i += 1) {
    const at = Math.pow(Math.random(), 1.7) * 0.95, size = Math.random();
    ping(data, rate, Math.floor(at * rate), 4800 - 3900 * size + rand(-300, 300), (0.15 + 0.85 * size * size) * (1 - at * 0.75), rand(0.008, 0.03));
  }
  normalise(data);
});

/** Burning pitch: a low lapping flutter, a breathing hiss, and crackle that comes in clusters. */
const flame = (kit: SfxKit) => kit.bake("templar:flame", 2.6, (data, rate) => {
  const lap = resonator(rate, 27, 4), body = resonator(rate, 240, 0.6), breath = resonator(rate, 520, 0.5);
  let slow = 0, before = 0, live = 0;
  for (let i = 0; i < data.length; i += 1) {
    const white = Math.random() * 2 - 1;
    const flap = Math.max(-1, Math.min(1, lap(white) * 26));
    slow += (white - slow) * 0.0004;
    const hiss = white - before;
    before = white;
    data[i] = (body(white) * 1.5 + breath(white) * 0.8) * (0.55 + 0.45 * flap) + hiss * 0.05 * (1 + Math.min(2, Math.abs(slow) * 90));
    // Crackle: a burst opens, and while it is open single pops go off.
    if (Math.random() < 5 / rate) live = rate * rand(0.04, 0.16);
    live -= 1;
    if (Math.random() < (live > 0 ? 70 : 6) / rate) ping(data, rate, i, rand(1500, 7500), rand(0.1, 0.55), rand(0.003, 0.016));
  }
  normalise(data);
});

/** Acid at work: thousands of micro-bubbles bursting, too small to hear as notes. */
const sizzle = (kit: SfxKit) => kit.bake("templar:sizzle", 1.6, (data, rate) => {
  for (let i = 0; i < 2100; i += 1) {
    const loud = Math.pow(Math.random(), 5);
    ping(data, rate, Math.floor(Math.random() * data.length), rand(2600, 10500), 0.12 + 0.88 * loud, rand(0.002, 0.012));
  }
  let before = 0;
  for (let i = 0; i < data.length; i += 1) {
    const white = Math.random() * 2 - 1;
    data[i] += (white - before) * 0.09;
    before = white;
  }
  normalise(data);
});

/** Bubbles heaving through something thick: each a sine that climbs as it opens to the air. */
const bubbles = (kit: SfxKit) => kit.bake("templar:bubbles", 1.8, (data, rate) => {
  for (let i = 0; i < 46; i += 1) {
    const size = Math.random();
    ping(data, rate, Math.floor(rand(0, 1.7) * rate), 380 + 1500 * size * size, rand(0.25, 1) * (1.1 - size * 0.6), 0.12 - 0.08 * size, rand(0.4, 1.3));
  }
  normalise(data);
});

/** A bow bending: wood and horn catching and slipping, quicker as the draw tightens. */
const creak = (kit: SfxKit) => kit.bake("templar:creak", 0.7, (data, rate) => {
  let at = 0.01;
  while (at < 0.68) {
    const p = at / 0.7, level = rand(0.35, 1) * (0.4 + 0.6 * p), start = Math.floor(at * rate);
    ping(data, rate, start, 310 * (1 + 0.25 * p), level, 0.03);
    ping(data, rate, start, 870 * (1 + 0.2 * p) * rand(0.97, 1.03), level * 0.8, 0.02);
    ping(data, rate, start, 2140 * rand(0.94, 1.06), level * 0.45, 0.01);
    at += rand(0.7, 1.3) / (24 + 62 * p * p);
  }
  normalise(data);
});

/** Air blown through slack nostrils: noise chopped by the lips' flutter, slowing as the breath runs out. */
const snort = (kit: SfxKit) => kit.bake("templar:snort", 0.55, (data, rate) => {
  const low = resonator(rate, 430, 1.6), mid = resonator(rate, 1250, 2.2), high = resonator(rate, 2900, 1.4);
  let phase = 0;
  for (let i = 0; i < data.length; i += 1) {
    const t = i / rate, white = Math.random() * 2 - 1;
    phase += (31 - 22 * t + 3 * Math.sin(t * 40)) / rate;
    const flap = Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * phase), 1.7);
    const depth = Math.min(1, t / 0.12), swell = Math.min(1, t / 0.035) * Math.pow(1 - t / 0.55, 1.3);
    data[i] = (low(white) * 1.3 + mid(white) + high(white) * 0.6) * (1 - depth + depth * flap) * swell;
  }
  normalise(data);
});

// ----------------------------------------------------------------- playing

interface TakeSpec {
  at: number;
  gain: number;
  /** Seconds to silence; the whole take when left out. */
  length?: number;
  /** Playback speed: pitch and size together. */
  rate?: number;
  /** Seconds to full level; 0 keeps the take's own attack. */
  attack?: number;
  hold?: number;
  /** Loop from a random point (textures) instead of playing from the start (hits). */
  loop?: boolean;
  out?: AudioNode;
}

/**
 * A level that climbs over `attack` as t^rise, holds, and falls as (1-t)^1.7.
 * The kit's exponential envelope drops 80 dB over its length, which hides the
 * approach of a swing and cuts a ring short; this one keeps both audible.
 */
function shape(kit: SfxKit, at: number, length: number, gain: number, attack: number, hold: number, rise: number, out: AudioNode = kit.out): GainNode {
  const node = kit.group(0, out), level = node.gain;
  const fall = Math.max(0.005, length - attack - hold);
  level.setValueAtTime(attack > 0 ? 0 : gain, at);
  if (attack > 0) {
    const steps = attack < 0.02 ? 1 : 8;
    for (let i = 1; i <= steps; i += 1) level.linearRampToValueAtTime(gain * Math.pow(i / steps, rise), at + (attack * i) / steps);
  }
  if (hold > 0) level.setValueAtTime(gain, at + attack + hold);
  for (let i = 1; i <= 6; i += 1) level.linearRampToValueAtTime(gain * Math.pow(1 - i / 6, 1.7), at + attack + hold + (fall * i) / 6);
  return node;
}

function take(kit: SfxKit, buffer: AudioBuffer, spec: TakeSpec): void {
  const source = kit.ctx.createBufferSource();
  const rate = spec.rate ?? 1, whole = buffer.duration / rate;
  const length = spec.loop ? spec.length ?? whole : Math.min(whole, spec.length ?? whole);
  const attack = spec.attack ?? 0;
  source.buffer = buffer;
  source.loop = spec.loop ?? false;
  source.playbackRate.value = rate;
  // A hit already dies away by itself: hold it, and fade only what is cut off.
  const hold = spec.hold ?? (spec.loop ? 0 : (length - attack) * 0.4);
  source.connect(shape(kit, spec.at, length, spec.gain, attack, hold, 1.6, spec.out));
  source.start(spec.at, spec.loop ? kit.random() * buffer.duration * 0.9 : 0);
  source.stop(spec.at + length + 0.02);
}

/** Moving air: noise that swells over `rise` seconds and is gone `after` seconds later. */
function air(kit: SfxKit, at: number, rise: number, after: number, spec: { gain: number; freq: Sweep; q: number; colour?: "white" | "pink" | "brown"; power?: number; out?: AudioNode }): void {
  const length = rise + after;
  kit.noise({ at, length: length * 1.06, gain: 1, colour: spec.colour, freq: spec.freq, q: spec.q, attack: 0.002, hold: length,
    out: shape(kit, at, length, spec.gain, rise, 0, spec.power ?? 2, spec.out) });
}

/** The first milliseconds of steel meeting something: a tight click and a brighter spray behind it. */
function bite(kit: SfxKit, at: number, gain: number, dull = 1): void {
  kit.noise({ at, length: 0.022, gain: gain * 1.2, freq: kit.range(2700, 3900) * dull, q: 1.1, attack: 0.0005 });
  kit.noise({ at, length: 0.09, gain: gain * 0.4, freq: kit.range(4600, 6200) * dull, q: 0.8, attack: 0.001 });
}

/**
 * Where a heavy blow comes together: soft saturation lifts the ring and the
 * grit up under the first crack, and nothing gets past `ceiling`.
 */
function glue(kit: SfxKit, ceiling: number, amount: number): SfxKit {
  return new SfxKit(kit.ctx, kit.drive(amount, kit.group(ceiling)), kit.random);
}

/**
 * A weapon through the air, loudest as it arrives at `at + span`. The note is
 * the vortex street off its edge, so it climbs with the speed of the swing:
 * `edge` is that note at full speed, high for a thin blade, low for a hammer.
 */
function swing(kit: SfxKit, at: number, span: number, edge: number, gain: number): number {
  const after = 0.1 + 60 / edge;
  const end = span + after;
  const arc = (top: number): Sweep => [[0, top * 0.3], [span, top], [end, top * 0.42]];
  const pitch = edge * kit.range(0.9, 1.1);
  air(kit, at, span, after, { gain, colour: "pink", freq: arc(pitch), q: 2.6, power: 2.6 });
  air(kit, at, span, after, { gain: gain * 0.5, freq: arc(pitch * 2.3), q: 1.1, power: 3 });
  return at + end;
}

/** Wet give under a blade or a point. */
function flesh(kit: SfxKit, at: number, gain: number): void {
  kit.noise({ at, length: 0.13, gain, colour: "pink", filter: "lowpass", freq: [1500, 260], q: 1.2, attack: 0.001 });
  kit.noise({ at: at + 0.012, length: 0.12, gain: gain * 0.7, freq: [[0, 620], [0.05, 1500], [0.12, 700]], q: 3.4, attack: 0.02 });
  kit.tone({ at, length: 0.11, freq: [kit.range(150, 175), 88], gain: gain * 0.6, attack: 0.002 });
}

/** A gain that trembles at `hz`, dying down over `length`: a shaft left quivering. */
function quiver(kit: SfxKit, at: number, length: number, hz: number, out: AudioNode = kit.out): GainNode {
  const gate = kit.group(0.55, out);
  const lfo = kit.ctx.createOscillator();
  lfo.frequency.value = hz;
  lfo.connect(kit.envelope(at, length, 0.45, 0.002, length * 0.4, gate.gain as unknown as AudioNode));
  lfo.start(at);
  lfo.stop(at + length + 0.02);
  return gate;
}

// -------------------------------------------------------------------- cues

/** Attack sounds of the templars, keyed "<rank>-<moment>". */
export const TEMPLARS_ATTACKS = {
  /** The arming sword cutting the air; `duration` is the time to contact. */
  "p-swing": (kit, at, { duration = 0.24, weight }) => {
    const end = swing(kit, at, duration, 1500 - 500 * weight, 0.95);
    // The edge sings faintly at the fastest point.
    take(kit, RINGS.sword(kit), { at: at + duration * 0.75, gain: 0.03, length: 0.3, rate: kit.range(1.5, 1.7), attack: duration * 0.25 });
    return end;
  },

  /** Steel through mail into the body. Light (0.3) for the first cut, heavy (0.8) for the kill. */
  "p-hit": (bench, at, { weight }) => {
    const kit = glue(bench, 0.62, 3);
    bite(kit, at, 0.42);
    take(kit, RINGS.sword(kit), { at, gain: 0.36 + 0.14 * weight, length: 0.55 + 0.4 * weight, rate: kit.range(1.03, 1.14) - 0.12 * weight });
    take(kit, mail(kit), { at: at + 0.004, gain: 0.26 + 0.1 * weight, rate: kit.range(0.85, 1.15) });
    flesh(kit, at + 0.008, 0.3 + 0.35 * weight);
    return at + 0.95;
  },

  /** The spear leaving the hand and flying; `duration` is the flight, and it arrives loudest. */
  "n-throw": (kit, at, { duration = 0.4 }) => {
    // The heave: cloth and mail thrown forward with the arm.
    kit.noise({ at, length: 0.16, gain: 0.2, colour: "pink", freq: [700, 260], q: 0.8, attack: 0.03 });
    take(kit, mail(kit), { at, gain: 0.05, rate: 0.8 });
    // The shaft bends as it flies, and the air note trembles with it.
    const shaft = quiver(kit, at, duration + 0.08, kit.range(17, 21));
    const end = duration + 0.1;
    air(kit, at, duration, 0.1, { gain: 1.4, colour: "pink", freq: [[0, 300], [duration, 640], [end, 300]], q: 2, power: 1.5, out: shaft });
    air(kit, at, duration, 0.1, { gain: 0.4, freq: [[0, 1300], [duration, 2700], [end, 1200]], q: 1.4, out: shaft });
    return at + end;
  },

  /** Run through: the head punches in, bursts out of the back 85 ms later, and the ash shaft shivers to rest. */
  "n-hit": (bench, at, { weight }) => {
    const kit = glue(bench, 0.62, 2.6);
    bite(kit, at, 0.34, 0.85);
    take(kit, mail(kit), { at, gain: 0.3, rate: kit.range(0.75, 0.95) });
    take(kit, RINGS.dagger(kit), { at, gain: 0.1, length: 0.3, rate: kit.range(0.62, 0.7) });
    flesh(kit, at + 0.002, 0.5 + 0.2 * weight);
    // Out of the back: wetter, no steel left in it.
    const out = at + 0.085;
    kit.noise({ at: out, length: 0.2, gain: 0.5, colour: "pink", freq: [[0, 500], [0.06, 1700], [0.2, 480]], q: 2.2, attack: 0.008 });
    take(kit, bubbles(kit), { at: out, gain: 0.13, length: 0.35, rate: 1.4, loop: true });
    // Ash: a dull knock, then the shaft wobbles at the 8.5 Hz the mesh does.
    const wood = quiver(kit, at, 0.75, 8.5);
    kit.strike(at, [[196, 1, 0.65], [417, 0.8, 0.45], [788, 0.5, 0.26], [1290, 0.4, 0.09]], 0.2 + 0.06 * weight, wood);
    return at + 0.8;
  },

  /** The bow bending; `duration` runs up to the release. */
  "b-draw": (kit, at, { duration = 0.6 }) => {
    const rate = Math.max(0.6, Math.min(1.5, 0.7 / duration));
    take(kit, creak(kit), { at, gain: 0.3, length: duration + 0.02, rate, attack: duration * 0.5, hold: duration * 0.42 });
    // The tow catches and its fire steadies.
    take(kit, flame(kit), { at, gain: 0.2, length: duration + 0.12, rate: 1.1, attack: duration * 0.7, loop: true });
    return at + duration + 0.12;
  },

  /** One string let go: slap, limbs thudding home, a short twang, a lick of fire. Fired five times. */
  "b-loose": (kit, at) => {
    kit.noise({ at, length: 0.03, gain: 0.3, freq: kit.range(2200, 3200), q: 1, attack: 0.0006 });
    const pitch = kit.range(0.92, 1.1);
    kit.tone({ at, length: 0.13, freq: [168 * pitch, 121 * pitch], gain: 0.17, type: "triangle", attack: 0.0015 });
    kit.tone({ at, length: 0.05, freq: 413 * pitch, gain: 0.12, attack: 0.001 });
    kit.noise({ at, length: 0.2, gain: 0.3, colour: "pink", freq: [[0, 2100], [0.2, 620]], q: 1.5, attack: 0.012 });
    return at + 0.2;
  },

  /** Five burning shafts in the air; `duration` is the flight of the killing arrow, which arrives loudest. */
  "b-flight": (kit, at, { duration = 0.6 }) => {
    const end = duration + 0.08;
    // A torch swung fast: the flame flaps in its own wind.
    const wind = quiver(kit, at, end, kit.range(23, 28));
    take(kit, flame(kit), { at, gain: 0.6, length: end, rate: 1.35, attack: duration, loop: true, out: wind });
    take(kit, flame(kit), { at, gain: 0.35, length: end, rate: 0.8, attack: duration * 0.7, loop: true });
    air(kit, at, duration, 0.08, { gain: 0.3, freq: [[0, 3400], [duration, 1900], [end, 1200]], q: 2.4 });
    return at + end;
  },

  /** An arrow in the flagstones: broadhead on stone, the shaft's quick thrum. */
  "b-stone": (kit, at) => {
    kit.noise({ at, length: 0.018, gain: 0.34, freq: kit.range(3200, 4600), q: 0.9, attack: 0.0005 });
    take(kit, RINGS.dagger(kit), { at, gain: 0.08, length: 0.13, rate: kit.range(1.25, 1.6) });
    take(kit, chips(kit), { at: at + 0.006, gain: 0.09, length: 0.3, rate: kit.range(1.2, 1.7) });
    const thrum = quiver(kit, at, 0.24, kit.range(38, 52));
    kit.strike(at, [[395, 1, 0.22], [1080, 0.6, 0.08]], 0.18, thrum);
    return at + 0.32;
  },

  /** An arrow in the thigh: a thick, damped smack with no ring in it. */
  "b-flesh": (kit, at) => {
    flesh(kit, at, 0.34);
    kit.tone({ at, length: 0.06, freq: kit.range(330, 380), gain: 0.09, attack: 0.001 });
    return at + 0.15;
  },

  /** The lofted arrow through the chest: the heavy one, with mail bursting and the fire splashing. */
  "b-hit": (bench, at, { weight }) => {
    const kit = glue(bench, 0.58, 2.6);
    bite(kit, at, 0.36, 0.9);
    flesh(kit, at, 0.6 + 0.2 * weight);
    take(kit, mail(kit), { at: at + 0.003, gain: 0.32, rate: kit.range(0.9, 1.2) });
    kit.strike(at, [[352, 1, 0.16], [905, 0.6, 0.07]], 0.2);
    // The bundle bursts against him.
    kit.noise({ at: at + 0.01, length: 0.42, gain: 0.42, colour: "pink", freq: [[0, 1500], [0.42, 280]], q: 0.7, attack: 0.03 });
    take(kit, flame(kit), { at, gain: 0.4, length: 0.55, rate: 1.2, attack: 0.03, loop: true });
    return at + 0.55;
  },

  /** The stuck shafts burning down and guttering out over `duration`. */
  "b-burn": (kit, at, { duration = 2.1 }) => {
    take(kit, flame(kit), { at, gain: 0.3, length: duration, rate: kit.range(0.95, 1.1), attack: 0.08, hold: duration * 0.5, loop: true });
    return at + duration;
  },

  /** The war hammer hauled round flat: a slow, low rush of air; `duration` is the time to contact. */
  "r-swing": (kit, at, { duration = 0.42 }) => {
    const end = swing(kit, at, duration, 330, 1.15);
    // The iron-shod haft and the plate of the arm behind it.
    take(kit, mail(kit), { at: at + duration * 0.3, gain: 0.05, rate: 0.6 });
    return end;
  },

  /** Hammer on plate: a choked clang, the breastplate folding, then stone chips coming down. */
  "r-hit": (bench, at, { weight }) => {
    const kit = glue(bench, 0.7, 3);
    kit.noise({ at, length: 0.05, gain: 0.7, freq: kit.range(1500, 2000), q: 0.7, attack: 0.0006 });
    take(kit, RINGS.plate(kit), { at, gain: 0.62, rate: kit.range(0.92, 1.04) - 0.1 * weight });
    // The hammer's own head, a short thick bar.
    kit.strike(at, [[1290, 1, 0.24], [3180, 0.5, 0.12]], 0.1);
    // The plate folds: three quick buckles, each lower.
    [0.032, 0.066, 0.115].forEach((late, i) => {
      take(kit, RINGS.plate(kit), { at: at + late * kit.range(0.9, 1.15), gain: 0.2 - 0.045 * i, length: 0.16, rate: 1.35 - 0.24 * i });
    });
    kit.noise({ at, length: 0.24, gain: 0.6, colour: "brown", filter: "lowpass", freq: [900, 180], attack: 0.002 });
    const debris = kit.group(1);
    debris.connect(kit.hall(1.4, 0.2));
    take(kit, chips(kit), { at: at + 0.05, gain: 0.2 + 0.08 * weight, rate: kit.range(0.75, 0.95), out: debris });
    return at + 1.9;
  },

  /** Venom running down the drawn dagger and spitting on the stone; `duration` runs up to the thrust. */
  "q-drip": (kit, at, { duration = 1 }) => {
    take(kit, sizzle(kit), { at, gain: 0.16, length: duration + 0.1, attack: duration * 0.8, rate: 0.9, loop: true });
    const drops = Math.max(2, Math.min(6, Math.round(duration * 5)));
    for (let i = 0; i < drops; i += 1) {
      const t = at + ((i + kit.range(0.15, 0.8)) / drops) * duration;
      const hz = kit.range(900, 1500);
      kit.tone({ at: t, length: 0.05, freq: [hz, hz * 1.7], gain: 0.09, attack: 0.002 });
      take(kit, sizzle(kit), { at: t + 0.012, gain: 0.34, length: kit.range(0.12, 0.2), rate: kit.range(1, 1.3), attack: 0.004, loop: true });
    }
    return at + duration + 0.25;
  },

  /** The dagger's short, thin whip of air; `duration` is the time to contact. */
  "q-swing": (kit, at, { duration = 0.18 }) => swing(kit, at, duration, 2300, 0.75),

  /** The dagger going in: a slice, a small high ring, wet. Light (0.3) first, heavy (0.8) for the kill. */
  "q-hit": (bench, at, { weight }) => {
    const kit = glue(bench, 0.58, 2.8);
    kit.noise({ at, length: 0.1, gain: 0.5, freq: [2600, 6800], q: 1.3, attack: 0.002 });
    take(kit, RINGS.dagger(kit), { at, gain: 0.4, length: 0.5, rate: kit.range(0.97, 1.08) });
    take(kit, mail(kit), { at, gain: 0.1, length: 0.16, rate: 1.3 });
    flesh(kit, at + 0.006, 0.45 + 0.3 * weight);
    return at + 0.45;
  },

  /** The venom takes hold: a spitting flare of acid, flesh bubbling, then the pool seething away and dripping. */
  "q-venom": (kit, at, { duration: seconds = 2.6, weight }) => {
    // The flare and the first bubbling need a second to play out.
    const duration = Math.max(1, seconds);
    // The flare, dulling as it eats in.
    const flare = kit.filter("lowpass", 9000, 0.6);
    kit.sweep(flare.frequency, [11000, 3200], at, duration);
    take(kit, sizzle(kit), { at, gain: 0.55, length: 0.9, rate: 1.1, attack: 0.012, loop: true, out: flare });
    take(kit, sizzle(kit), { at, gain: 0.24, length: duration, rate: 0.75, attack: 0.1, hold: duration * 0.3, loop: true, out: flare });
    kit.noise({ at, length: 0.5, gain: 0.2, freq: [5200, 1700], q: 0.9, attack: 0.015 });
    // Thick bubbles under it, slower and deeper in the pool.
    take(kit, bubbles(kit), { at: at + 0.04, gain: 0.26 + 0.08 * weight, length: 0.8, rate: 1.15, attack: 0.05, loop: true });
    take(kit, bubbles(kit), { at: at + 0.55, gain: 0.2, length: duration - 0.55, rate: 0.66, attack: 0.3, loop: true });
    for (const share of [0.45, 0.64, 0.86]) {
      const hz = kit.range(700, 1250);
      kit.tone({ at: at + duration * share + kit.range(-0.06, 0.06), length: 0.07, freq: [hz, hz * 1.9], gain: 0.07, attack: 0.003 });
    }
    return at + duration;
  },

  /** The king's own great blade coming round; `duration` is the time to contact. */
  "k-swing": (kit, at, { duration = 0.36 }) => swing(kit, at, duration, 720, 1.05),

  /**
   * The giant sword coming down out of the sky: steel shivers as it takes
   * shape, hangs, then the air tears open under it. Loudest as it lands.
   */
  "k-fall": (kit, at, { duration = 0.9 }) => {
    const end = duration + 0.06;
    take(kit, RINGS.giant(kit), { at, gain: 0.09, length: Math.min(1.2, duration), rate: kit.range(1.9, 2.1), attack: duration * 0.18 });
    // The blade sings as the wind takes it: bar partials, sliding down as it nears.
    const sing = shape(kit, at, end, 1, duration, 0, 1.5);
    [1, 2.756, 5.404].forEach((ratio, i) => {
      const hz = 392 * ratio * kit.range(0.99, 1.01);
      kit.tone({ at, length: end * 1.06, freq: [[0, hz], [duration * 0.3, hz], [duration, hz * 0.7]], gain: 0.1 / (1 + i * 0.8), attack: 0.01, hold: end, out: sing });
    });
    air(kit, at, duration, 0.06, { gain: 0.9, colour: "pink", freq: [[0, 190], [duration * 0.3, 210], [duration, 620], [end, 400]], q: 1.3 });
    air(kit, at, duration, 0.06, { gain: 0.3, freq: [[0, 900], [duration, 3100], [end, 1800]], q: 1.2, power: 2.6 });
    return at + end;
  },

  /** Two metres of steel driven into the floor: split stone, a long wavering clangour, the blade juddering still. */
  "k-hit": (bench, at, { weight }) => {
    const kit = glue(bench, 0.62, 3.2);
    const room = kit.group(1);
    room.connect(kit.hall(2, 0.14));
    bite(kit, at, 0.42, 0.8);
    // Stone splitting round the point.
    kit.noise({ at, length: 0.3, gain: 0.75, colour: "brown", filter: "lowpass", freq: [1600, 220], attack: 0.0015, out: room });
    kit.noise({ at: at + 0.018, length: 0.09, gain: 0.35, freq: 1150, q: 1.4, attack: 0.001 });
    // It judders in the slot before it rings free.
    const judder = quiver(kit, at, 0.5, kit.range(26, 31), room);
    take(kit, RINGS.giant(kit), { at, gain: 1.1, length: 2.3 + 0.6 * weight, rate: kit.range(0.96, 1.05), out: judder });
    take(kit, RINGS.sword(kit), { at: at + 0.003, gain: 0.16, length: 0.8, rate: 0.52, out: room });
    take(kit, chips(kit), { at: at + 0.06, gain: 0.2, rate: 0.8, out: room });
    return at + 3;
  },

  /** The horse burning in out of gold light, blowing through its nose, tack jingling. */
  "n-mount": (kit, at) => {
    take(kit, flame(kit), { at, gain: 0.3, length: 0.5, rate: 0.9, attack: 0.13, loop: true });
    kit.noise({ at, length: 0.46, gain: 0.32, colour: "pink", freq: [[0, 260], [0.16, 1300], [0.46, 420]], q: 1.1, attack: 0.15 });
    take(kit, RINGS.dagger(kit), { at: at + 0.03, gain: 0.03, length: 0.4, rate: 2.2, attack: 0.12 });
    take(kit, snort(kit), { at: at + 0.13, gain: 0.34, rate: kit.range(0.92, 1.08), attack: 0.004, hold: 0.3 });
    for (const late of [0.1, 0.21, 0.3]) take(kit, mail(kit), { at: at + late + kit.range(-0.02, 0.02), gain: 0.05, length: 0.12, rate: kit.range(0.55, 0.7) });
    return at + 0.75;
  },

  /** One shod hoof on flagstone: the hollow of the hoof, the iron's tick, a little weight. */
  "n-hoof": (kit, at) => {
    const pitch = kit.range(0.88, 1.14);
    kit.noise({ at, length: 0.02, gain: 0.2, freq: 2900 * pitch, q: 1.2, attack: 0.0006 });
    kit.strike(at, [[540, 1, 0.075], [1130, 0.7, 0.05], [3650, 0.14, 0.09]], 0.17 * pitch);
    kit.tone({ at, length: 0.09, freq: [135 * pitch, 78], gain: 0.15, attack: 0.002 });
    return at + 0.1;
  },

  /** The horse going out like a candle from the ears down. */
  "n-dismount": (kit, at) => {
    kit.noise({ at, length: 0.42, gain: 0.55, colour: "pink", freq: [[0, 1200], [0.42, 230]], q: 1, attack: 0.05 });
    take(kit, flame(kit), { at, gain: 0.4, length: 0.5, rate: 1.1, attack: 0.05, loop: true });
    return at + 0.5;
  },
} satisfies Record<string, Cue>;
