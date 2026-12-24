import type { Cue, SfxKit, Sweep } from "./kit";

/*
 * The robots' arsenal, one voice per weapon:
 *   pawn    carbine: seven rounds, each a millisecond crack, a barrel knock and the bolt cycling
 *   bishop  rail: a capacitor bank winding up, then an arc held on the target
 *   rook    rockets: ignition thump and a crackling motor that dives on the target
 *   queen   a bomb falling through closing target rings, then crack, silence, rolling blast
 *   king    a lance from orbit: torn air down to the stone, then a beat that thickens until it cuts
 *   knight  knives: a servo snap, blade edges chopping the air, a stuck blade twanging
 * "ready" cues are the clip raising the weapon, "kill" cues the blow robotImpact lands.
 */

type Points = [number, number][];

const TAU = Math.PI * 2;

// ------------------------------------------------------------------ baked textures (once per context)

/** Levels a texture to an even loudness and rounds off its worst spikes. */
function level(data: Float32Array, rms: number): void {
  let mean = 0, sum = 0;
  for (const v of data) mean += v;
  mean /= data.length;
  for (const v of data) sum += (v - mean) ** 2;
  const gain = rms / Math.sqrt(sum / data.length || 1);
  for (let i = 0; i < data.length; i += 1) data[i] = Math.tanh((data[i] - mean) * gain);
}

/**
 * Rocket exhaust. What makes a jet crackle rather than hiss is its steep
 * compressions: the pressure jumps up at once and sags back over milliseconds.
 */
const jet = (kit: SfxKit) => kit.bake("robots:jet", 1.4, (data, rate) => {
  let shock = 0, next = 0, sag = 0.99, low = 0;
  for (let i = 0; i < data.length; i += 1) {
    if (i >= next) {
      shock += -Math.log(1 - Math.random() * 0.999) * 0.5;
      sag = Math.exp(-1 / (rate * (0.0008 + 0.0035 * Math.random())));
      next = i + rate * (0.0006 + 0.005 * Math.random() ** 2);
    }
    shock *= sag;
    low += (Math.random() * 2 - 1 - low) * 0.34;
    data[i] = shock * 0.75 + low * 1.5;
  }
  level(data, 0.25);
});

/** An electric arc: it strikes, dies and strikes again about 120 times a second, never evenly. */
const arc = (kit: SfxKit) => kit.bake("robots:arc", 1.2, (data, rate) => {
  let next = 0, burn = 0, fade = 0.99, phase = 0, hz = 3000, last = 0;
  for (let i = 0; i < data.length; i += 1) {
    if (i >= next) {
      burn = 0.35 + 0.65 * Math.random();
      fade = Math.exp(-1 / (rate * (0.0009 + 0.0022 * Math.random())));
      hz = 1500 + 3800 * Math.random();
      next = i + rate * (Math.random() < 0.22 ? 0.0018 : 0.0083) * (0.75 + 0.5 * Math.random());
    }
    burn *= fade;
    phase += (TAU * hz) / rate;
    const white = Math.random() * 2 - 1;
    data[i] = burn * (0.6 * Math.sin(phase) + 0.9 * (white - last * 0.5));
    last = white;
  }
  level(data, 0.22);
});

/** Hot scraps of plate coming down: many small bright rings, thinning out. */
const shrapnel = (kit: SfxKit) => kit.bake("robots:shrapnel", 1.5, (data, rate) => {
  for (let n = 0; n < 46; n += 1) {
    const start = Math.floor((Math.random() ** 1.7) * data.length * 0.85);
    const loud = (0.25 + 0.75 * Math.random()) * (1 - (0.75 * start) / data.length);
    const root = 1400 + 3600 * Math.random();
    for (const [ratio, share] of [[1, 1], [2.76, 0.5]]) {
      // A decaying sine by recurrence: no trigonometry per sample.
      const decay = Math.exp(-1 / (rate * (0.012 + 0.03 * Math.random()) / ratio ** 0.5));
      const w = (TAU * root * ratio) / rate;
      const a = 2 * decay * Math.cos(w), b = decay * decay;
      let y1 = 0, y2 = -Math.sin(w) * loud * share;
      for (let i = start; i < Math.min(data.length, start + rate * 0.12); i += 1) {
        const y = a * y1 - b * y2;
        data[i] += y;
        y2 = y1;
        y1 = y;
      }
    }
  }
  level(data, 0.12);
});

/** Embers and cooling slag: single dry ticks at random. */
const embers = (kit: SfxKit) => kit.bake("robots:embers", 1.6, (data, rate) => {
  let burn = 0, fade = 0.99, low = 0;
  for (let i = 0; i < data.length; i += 1) {
    if (Math.random() < 34 / rate) {
      burn = 0.2 + 0.8 * Math.random() ** 2;
      fade = Math.exp(-1 / (rate * (0.0006 + 0.004 * Math.random())));
    }
    burn *= fade;
    low += (Math.random() * 2 - 1 - low) * 0.5;
    data[i] = burn * low;
  }
  level(data, 0.1);
});

// ------------------------------------------------------------------ small tools

/** A level that follows `points` ([seconds, gain]) and stays at the last. */
function shape(kit: SfxKit, at: number, points: Points, out: AudioNode = kit.out): GainNode {
  const node = kit.ctx.createGain();
  kit.sweep(node.gain, points, at, 0);
  node.connect(out);
  return node;
}

/** A filter whose cutoff moves. */
function moving(kit: SfxKit, type: BiquadFilterType, at: number, length: number, freq: Sweep, q: number, out: AudioNode): BiquadFilterNode {
  const node = kit.filter(type, 1000, q, out);
  kit.sweep(node.frequency, freq, at, length);
  return node;
}

/** Plays a baked texture from a random place in it, so no two plays match. */
function play(kit: SfxKit, buffer: AudioBuffer, at: number, length: number, out: AudioNode, rate: Sweep = 1, from?: number): void {
  const source = kit.ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  kit.sweep(source.playbackRate, rate, at, length);
  source.connect(out);
  source.start(at, from ?? kit.random() * buffer.duration * 0.9);
  source.stop(at + length + 0.02);
}

/** A bare oscillator into `out`, for layers that share one envelope. */
function voice(kit: SfxKit, type: OscillatorType, freq: Sweep, at: number, length: number, out: AudioNode): OscillatorNode {
  const osc = kit.ctx.createOscillator();
  osc.type = type;
  kit.sweep(osc.frequency, freq, at, length);
  osc.connect(out);
  osc.start(at);
  osc.stop(at + length + 0.02);
  return osc;
}

/**
 * A joint moving: gear mesh climbs with the motor's speed and falls as it
 * brakes, a thin drive whine sits above it, and the stop knocks.
 */
function servo(kit: SfxKit, at: number, length: number, slow: number, fast: number, gain: number, out: AudioNode = kit.out): void {
  const skew = kit.range(0.94, 1.06);
  const run = (k: number): Points => [[0, slow * k * skew], [length * 0.35, fast * k * skew], [length * 0.7, fast * k * skew * 0.93], [length, slow * k * skew * 0.8]];
  const body = shape(kit, at, [[0, 0.0001], [0.012, gain * 0.7], [length * 0.4, gain], [length * 0.85, gain * 0.6], [length, 0.0001]], out);
  const box = kit.filter("bandpass", fast * 2.4, 0.9, body);
  voice(kit, "sawtooth", run(1), at, length, box);
  voice(kit, "square", run(2.51), at, length, box);
  kit.noise({ at, length, gain: gain * 0.5, freq: [slow * 5, fast * 5], q: 3, attack: 0.02, out });
  // The brake.
  kit.tone({ at: at + length * 0.94, length: 0.035, freq: [slow * 1.6, slow * 0.7], gain: gain * 0.9, type: "triangle", attack: 0.001, out });
}

/** Two steel parts meeting: a dry click with a short plate behind it. */
function clack(kit: SfxKit, at: number, hz: number, gain: number, out: AudioNode = kit.out): void {
  kit.noise({ at, length: 0.018, gain: gain * 1.4, filter: "bandpass", freq: hz * 2.2, q: 1.1, attack: 0.0008, out });
  kit.strike(at, [[hz, 0.7, 0.05], [hz * 2.63, 0.35, 0.03]], gain, out);
}

/**
 * Where an impact is mixed: soft clipping under a hard ceiling, so the layers
 * can be pushed without ever clipping. The bottom is cut because the scene's own
 * boom (impactBoom, groundSlam) already fills it.
 */
function punch(kit: SfxKit, ceiling: number, amount = 2, floor = 85): AudioNode {
  return kit.filter("highpass", floor, 0.7, kit.drive(amount, kit.group(ceiling)));
}

const life = (duration: number | undefined, normal: number, lo = 0.12, hi = 4) => Math.min(hi, Math.max(lo, duration ?? normal));

// ------------------------------------------------------------------ pawn: carbine

/** The carbine comes up and its bolt is racked. */
const pawnReady: Cue = (kit, at, { duration }) => {
  const span = life(duration, 0.42, 0.25, 1);
  servo(kit, at, span * 0.5, 170, 430, 0.13);
  clack(kit, at + span * 0.56, kit.range(820, 900), 0.17);
  kit.noise({ at: at + span * 0.6, length: 0.07, gain: 0.06, freq: [2100, 3400], q: 2.5, attack: 0.02 });
  clack(kit, at + span * 0.8, kit.range(560, 620), 0.26);
  return at + span + 0.1;
};

/** One round: crack, barrel knock, bolt. */
const pawnShot: Cue = (kit, at, { weight }) => {
  const pitch = kit.range(0.92, 1.08), g = 0.7 + 0.6 * weight;
  const out = punch(kit, 0.24 * g, 2.2, 100);
  kit.noise({ at, length: 0.03, gain: 0.6, filter: "highpass", freq: 1900 * pitch, attack: 0.0006, out });
  kit.noise({ at, length: kit.range(0.2, 0.25), gain: 1.3, colour: "pink", freq: [1700 * pitch, 360], q: 0.7, attack: 0.001, out });
  kit.tone({ at, length: 0.1, freq: [330 * pitch, 100], gain: 0.55, type: "triangle", attack: 0.001, out });
  // The bolt running home between rounds.
  kit.tone({ at: at + 0.036, length: 0.045, freq: 2350 * pitch, gain: 0.045 * g, type: "square", attack: 0.001 });
  return at + 0.26;
};

/** A round going into plate; one in three skips off with a whine. */
const pawnHit: Cue = (kit, at) => {
  const hz = kit.range(1050, 1500);
  kit.noise({ at, length: 0.05, gain: 0.08, freq: hz * 2.4, q: 0.9, attack: 0.0006 });
  kit.strike(at, [[hz, 0.09, 0.24], [hz * 2.76, 0.045, 0.14]]);
  kit.tone({ at, length: 0.09, freq: [260, 120], gain: 0.09, type: "triangle", attack: 0.001 });
  if (kit.random() < 0.34) {
    const from = kit.range(2300, 3100);
    kit.noise({ at: at + 0.01, length: 0.32, gain: 0.5, freq: [from, from * 0.42], q: 22, attack: 0.008 });
  }
  return at + 0.34;
};

/** The last round goes through: a hard crack, plate tearing, scraps on stone. */
const pawnKill: Cue = (kit, at, { weight }) => {
  const g = 0.8 + 0.4 * weight;
  const out = punch(kit, 0.56 * g, 2.4);
  kit.noise({ at, length: 0.05, gain: 0.6, filter: "highpass", freq: 1500, attack: 0.0006, out });
  kit.noise({ at, length: 0.55, gain: 0.95, colour: "pink", freq: [1900, 300], q: 0.6, attack: 0.001, out });
  // Sheet metal ripping: a stuttering rasp that climbs as the hole opens.
  play(kit, arc(kit), at + 0.02, 0.3, moving(kit, "bandpass", at + 0.02, 0.3, [900, 2500], 1.4, shape(kit, at + 0.02, [[0, 0.4], [0.06, 1.1], [0.16, 0.6], [0.3, 0.0001]], out)), 0.6);
  kit.strike(at + 0.002, [[340, 0.24, 0.75], [812, 0.18, 0.55], [1490, 0.12, 0.38], [2710, 0.06, 0.22]], 1, out);
  play(kit, shrapnel(kit), at + 0.07, 0.95, shape(kit, at + 0.07, [[0, 0.2], [0.06, 0.8], [0.5, 0.3], [0.95, 0.0001]], out), kit.range(0.85, 1.1), kit.range(0, 0.12));
  return at + 1.05;
};

// ------------------------------------------------------------------ bishop: rail

/** The rail's capacitor bank filling: a whine that climbs and tightens until the shot. */
const bishopCharge: Cue = (kit, at, { duration, weight }) => {
  const span = life(duration, 0.42, 0.25, 2);
  servo(kit, at, Math.min(0.2, span * 0.5), 190, 460, 0.1);
  const top = kit.range(1650, 1850);
  const swell = shape(kit, at, [[0, 0.0001], [span * 0.3, 0.12], [span * 0.8, 0.19], [span, 0.16 + 0.08 * weight], [span + 0.03, 0.0001]]);
  const throat = moving(kit, "bandpass", at, span, [500, top * 1.7], 1.1, swell);
  const coil = voice(kit, "sawtooth", [140, top * 0.5], at, span + 0.03, throat);
  voice(kit, "sawtooth", [141.7, top * 0.503], at, span + 0.03, throat);
  voice(kit, "triangle", [383, top * 1.367], at, span + 0.03, throat);
  // The converter's switching puts a buzz on the coil, quickening as it fills.
  const depth = kit.group(55, coil.frequency as unknown as AudioNode);
  voice(kit, "square", [31, 118], at, span + 0.03, depth);
  play(kit, arc(kit), at + span * 0.45, span * 0.55 + 0.02, kit.filter("highpass", 2600, 0.7, shape(kit, at + span * 0.45, [[0, 0.02], [span * 0.52, 0.2], [span * 0.55 + 0.02, 0.0001]])), [0.7, 1.25]);
  return at + span + 0.08;
};

/** The shot: the bank dumps with a snap and the arc is held on the target, swelling until it punches through. */
const bishopBeam: Cue = (kit, at, { duration, weight }) => {
  const span = life(duration, 0.53, 0.2, 2), g = 0.8 + 0.4 * weight;
  kit.noise({ at, length: 0.026, gain: 0.36 * g, filter: "highpass", freq: 2200, attack: 0.0006 });
  kit.tone({ at, length: 0.09, freq: [1900, 140], gain: 0.2 * g, type: "sawtooth", attack: 0.001 });
  const swell = shape(kit, at, [[0, 0.3], [0.05, 0.16], [span * 0.45, 0.22], [span, 0.45 * g], [span + 0.035, 0.0001]]);
  const hot = kit.drive(2.2, swell);
  play(kit, arc(kit), at, span + 0.035, moving(kit, "bandpass", at, span, [1100, 2900], 0.8, hot), [0.8, 1.2]);
  // The air column humming: a fifth that is not quite one, bent upward by the load.
  const hum = moving(kit, "lowpass", at, span, [420, 1500], 2.5, shape(kit, at, [[0, 0.3], [span, 0.42]], hot));
  voice(kit, "sawtooth", [98, 131], at, span + 0.035, hum);
  voice(kit, "sawtooth", [149.5, 203], at, span + 0.035, hum);
  return at + span + 0.08;
};

/** The slug out of the far side: a whip crack, the plate left ringing, stray current. */
const bishopKill: Cue = (kit, at, { weight }) => {
  const g = 0.8 + 0.4 * weight;
  const out = punch(kit, 0.56 * g, 2.2);
  const crack = kit.group(1, out);
  crack.connect(kit.hall(0.9, 0.8, out));
  kit.noise({ at, length: 0.035, gain: 0.8, filter: "highpass", freq: 2400, attack: 0.0005, out: crack });
  kit.noise({ at: at + 0.001, length: 0.42, gain: 0.85, freq: [3600, 420], q: 0.8, attack: 0.001, out: crack });
  // The pierced plate rings down, sagging a little as it cools.
  const root = kit.range(455, 505);
  for (const [ratio, gain, decay] of [[1, 0.26, 1.3], [1.52, 0.17, 1.05], [2.83, 0.16, 0.8], [4.91, 0.08, 0.5], [7.4, 0.04, 0.32]])
    kit.tone({ at, length: decay, freq: [root * ratio, root * ratio * 0.955], gain, attack: 0.001, out });
  play(kit, arc(kit), at + 0.05, 0.6, kit.filter("highpass", 1700, 0.7, shape(kit, at + 0.05, [[0, 0.5], [0.09, 0.1], [0.13, 0.45], [0.24, 0.08], [0.29, 0.3], [0.6, 0.0001]], out)), kit.range(0.85, 1.15));
  return at + 1.35;
};

// ------------------------------------------------------------------ rook: rocket rack

/** The rack settles on its shoulders and four hatches unlatch, one after another. */
const rookReady: Cue = (kit, at, { duration }) => {
  const span = life(duration, 0.42, 0.28, 1);
  servo(kit, at, span * 0.6, 95, 240, 0.14);
  for (let i = 0; i < 4; i += 1) clack(kit, at + span * (0.48 + 0.125 * i) + kit.range(-0.006, 0.006), 430 + i * 42, 0.22 + 0.03 * i);
  // A breath of pressure let out of the tubes.
  kit.noise({ at: at + span * 0.5, length: span * 0.55, gain: 0.06, filter: "highpass", freq: 3200, attack: 0.03 });
  return at + span + 0.12;
};

/** One rocket: ignition thump, climb, and the dive on the target, its motor rising in pitch as it closes. */
const rookLaunch: Cue = (kit, at, { duration, weight }) => {
  const span = life(duration, 0.64, 0.25, 3), g = 0.8 + 0.4 * weight;
  kit.tone({ at, length: 0.2, freq: [175, 64], gain: 0.25 * g, attack: 0.002 });
  kit.noise({ at, length: 0.2, gain: 0.3 * g, colour: "pink", freq: [2400, 500], q: 0.7, attack: 0.001 });
  const pitch = kit.range(0.92, 1.08);
  const motor = shape(kit, at, [[0, 0.02], [0.035, 0.42 * g], [span * 0.4, 0.24 * g], [span * 0.96, 0.8 * g], [span + 0.02, 0.0001]], kit.drive(1.8, kit.group(0.55)));
  const nozzle = moving(kit, "lowpass", at, span, [[0, 2600], [span * 0.4, 1300], [span, 5200]], 0.9, motor);
  // Away from the rack it drops, coming down on the target it climbs.
  const doppler: Points = [[0, 1.05 * pitch], [span * 0.38, 0.78 * pitch], [span, 1.38 * pitch]];
  play(kit, jet(kit), at, span + 0.02, nozzle, doppler);
  // Air through the fins: a rough whistle riding on the motor.
  kit.noise({ at: at + span * 0.3, length: span * 0.7 + 0.02, gain: 0.6 * g, freq: [820 * pitch, 1750 * pitch], q: 14, attack: span * 0.62 });
  return at + span + 0.06;
};

/** A leading rocket breaking on the body. */
const rookHit: Cue = (kit, at, { weight }) => {
  const g = 0.75 + 0.5 * weight, pitch = kit.range(0.88, 1.12);
  const out = punch(kit, 0.36 * g, 2.2);
  kit.noise({ at, length: 0.035, gain: 0.6, filter: "highpass", freq: 1500, attack: 0.0006, out });
  kit.noise({ at, length: 0.55, gain: 1.2, colour: "pink", filter: "lowpass", freq: [3400 * pitch, 260], q: 0.6, attack: 0.002, out });
  kit.tone({ at, length: 0.26, freq: [190 * pitch, 80], gain: 0.5, type: "triangle", attack: 0.002, out });
  play(kit, shrapnel(kit), at + 0.04, 0.45, shape(kit, at + 0.04, [[0, 0.6], [0.45, 0.0001]], out), kit.range(0.8, 1.2), kit.range(0, 0.15));
  return at + 0.55;
};

/** The rack's last rocket: the warhead cracks, the fuel goes up behind it, plate rains down. */
const rookKill: Cue = (kit, at, { weight }) => {
  const g = 0.8 + 0.4 * weight;
  const out = punch(kit, 0.6 * g, 2.4);
  kit.noise({ at, length: 0.05, gain: 0.6, filter: "highpass", freq: 1300, attack: 0.0006, out });
  kit.noise({ at, length: 0.9, gain: 1.05, colour: "pink", filter: "lowpass", freq: [4200, 300], q: 0.6, attack: 0.002, out });
  // The fireball: fuel catching a moment later and rolling over itself.
  const flame = shape(kit, at + 0.05, [[0, 0.03], [0.1, 1.1], [0.22, 0.6], [0.32, 0.85], [0.52, 0.4], [0.64, 0.5], [0.95, 0.12], [1.35, 0.0001]], out);
  play(kit, jet(kit), at + 0.05, 1.35, moving(kit, "bandpass", at + 0.05, 1.35, [[0, 260], [0.12, 780], [1.35, 230]], 0.6, flame), [0.62, 0.4]);
  kit.strike(at + 0.004, [[212, 0.2, 1], [577, 0.15, 0.75], [1130, 0.09, 0.5]], 1, out);
  play(kit, shrapnel(kit), at + 0.12, 1.3, shape(kit, at + 0.12, [[0, 0.3], [0.1, 0.9], [0.7, 0.4], [1.3, 0.0001]], out), kit.range(0.75, 0.95), kit.range(0, 0.1));
  play(kit, embers(kit), at + 0.3, 1.3, shape(kit, at + 0.3, [[0, 0.05], [0.2, 0.6], [1.3, 0.0001]], out));
  return at + 1.65;
};

// ------------------------------------------------------------------ queen: the bomb

/** The arms go up and the order is sent: a coded burst through a bad radio. */
const queenReady: Cue = (kit, at, { duration }) => {
  const span = life(duration, 0.52, 0.3, 1.2);
  servo(kit, at, span * 0.62, 130, 340, 0.15);
  const start = at + span * 0.42, length = span * 0.5;
  const radio = kit.filter("bandpass", 1500, 2.2, kit.drive(4, shape(kit, start, [[0, 0.0001], [0.015, 0.12], [length * 0.9, 0.15], [length, 0.0001]])));
  const carrier = voice(kit, "square", 610, start, length, radio);
  // Roughened by the set's own hum, so it rasps instead of beeping.
  voice(kit, "sawtooth", kit.range(155, 185), start, length, kit.group(240, carrier.frequency as unknown as AudioNode));
  // The code: a new pitch every few milliseconds, never the same message.
  const steps = Math.round(length / 0.013);
  for (let i = 0; i < steps; i += 1) carrier.frequency.setValueAtTime([610, 815, 1090, 1370][Math.floor(kit.random() * 4)] * kit.range(0.97, 1.03), start + i * (length / steps));
  play(kit, arc(kit), start, length, shape(kit, start, [[0, 0.5], [length, 0.8]], radio), 1.4);
  clack(kit, at + span * 0.94, 390, 0.24);
  return at + span + 0.1;
};

/** The payload falling: fins howling harder as it gathers speed, the target rings ratcheting shut, a last indrawn breath. */
const queenFall: Cue = (kit, at, { duration, weight }) => {
  const span = life(duration, 0.84, 0.35, 4), g = 0.8 + 0.4 * weight;
  const howl = kit.range(560, 640);
  const near = shape(kit, at, [[0, 0.05], [span * 0.4, 0.3], [span * 0.8, 0.95], [span * 0.97, 1.35], [span + 0.02, 0.0001]], kit.group(g));
  // Air speed grows evenly in a fall, and the note of the fins grows with it.
  kit.noise({ at, length: span + 0.05, gain: 1.6, freq: [[0, howl], [span * 0.5, howl * 1.7], [span, howl * 2.9]], q: 24, attack: 0.01, hold: span, out: near });
  kit.noise({ at, length: span + 0.05, gain: 0.95, freq: [[0, howl * 1.53], [span * 0.5, howl * 2.6], [span, howl * 4.4]], q: 18, attack: 0.01, hold: span, out: near });
  kit.noise({ at, length: span + 0.05, gain: 0.24, colour: "pink", filter: "lowpass", freq: [500, 3800], q: 0.6, attack: 0.01, hold: span, out: near });
  // Rings closing: ratchet ticks whose gaps shrink with the ring.
  let gap = span * 0.17;
  for (let t = 0.01; t < span * 0.9 && gap > 0.022; t += gap, gap *= 0.8) {
    const rise = t / span;
    kit.strike(at + t, [[720 + 900 * rise, 0.085 + 0.09 * rise, 0.04], [2130 + 1900 * rise, 0.05 + 0.04 * rise, 0.02]], g);
  }
  // From four fifths down the charge lights and pulls the air in.
  kit.noise({ at: at + span * 0.72, length: span * 0.28 + 0.02, gain: 0.3 * g, colour: "pink", filter: "highpass", freq: [900, 3600], attack: span * 0.26 });
  return at + span + 0.08;
};

/** The strike: the flash cracks like one enormous shot, a hole of silence, then the blast rolls over and comes back off the hills. */
const queenKill: Cue = (kit, at, { weight }) => {
  const g = 0.8 + 0.4 * weight;
  const out = punch(kit, 0.58 * g, 2.4, 60);
  kit.noise({ at, length: 0.05, gain: 1, filter: "highpass", freq: 1100, attack: 0.0005, out });
  kit.noise({ at, length: 0.07, gain: 0.9, freq: [2600, 700], q: 0.6, attack: 0.001, out });
  // The front arrives, then its echoes: each later, slower to rise, longer and darker.
  for (const [delay, rise, length, gain, from, to] of [
    [0.085, 0.01, 1.5, 1.25, 2800, 190], [0.26, 0.16, 1.5, 0.7, 1200, 150], [0.55, 0.32, 1.9, 0.62, 760, 120],
  ])
    kit.noise({ at: at + delay * kit.range(0.94, 1.06), length, gain, colour: "pink", filter: "lowpass", freq: [from, to], q: 0.5, attack: rise, out });
  play(kit, jet(kit), at + 0.085, 1.9, moving(kit, "bandpass", at + 0.085, 1.9, [900, 190], 0.6, shape(kit, at + 0.085, [[0, 0.02], [0.03, 1.2], [0.4, 0.6], [1.1, 0.3], [1.9, 0.0001]], out)), [0.6, 0.35]);
  // Everything metal on the board shaken once.
  play(kit, shrapnel(kit), at + 0.2, 1.3, shape(kit, at + 0.2, [[0, 0.05], [0.12, 0.5], [1.3, 0.0001]], out), 0.62, kit.range(0, 0.2));
  return at + 2.5;
};

/** The cloud climbing: hot wind sucked in along the floor and up the stem, embers in it. */
const queenCloud: Cue = (kit, at, { duration, weight }) => {
  const span = life(duration, 1.35, 0.6, 4), g = 0.8 + 0.4 * weight, end = span * 1.55;
  const gust: Points = [[0, 0.12], [span * 0.35, 1.5], [span * 0.55, 0.9], [span * 0.8, 1.3], [end, 0.0001]];
  const wind = shape(kit, at, gust, kit.group(g));
  for (const [from, mid, to, q, gain] of [[190, 420, 240, 2.2, 0.75], [430, 980, 520, 5, 0.65], [900, 2100, 1100, 7, 0.3]])
    kit.noise({ at, length: end, gain, colour: "pink", freq: [[0, from], [span * kit.range(0.4, 0.6), mid * kit.range(0.9, 1.1)], [end, to]], q, attack: 0.02, hold: end * 0.9, out: wind });
  play(kit, embers(kit), at + span * 0.2, end - span * 0.2, shape(kit, at + span * 0.2, [[0, 0.02], [span * 0.3, 0.45 * g], [end - span * 0.2, 0.0001]]), 0.8);
  return at + end + 0.05;
};

// ------------------------------------------------------------------ king: the orbital lance

/** The king calls the sky: four stray signals slide together until they beat as one. */
const kingReady: Cue = (kit, at, { duration }) => {
  const span = life(duration, 0.52, 0.3, 1.2), lock = kit.range(415, 445);
  servo(kit, at, span * 0.6, 100, 270, 0.17);
  const bed = kit.filter("bandpass", lock * 2.4, 0.8, shape(kit, at + span * 0.12, [[0, 0.0001], [span * 0.2, 0.08], [span * 0.84, 0.15], [span * 0.95, 0.0001]]));
  for (const stray of [0.63, 0.83, 1.31, 1.72])
    voice(kit, "sawtooth", [[0, lock * stray], [span * 0.72, lock * (1 + (stray - 1) * 0.012)]], at + span * 0.12, span * 0.85, bed);
  clack(kit, at + span * 0.86, 640, 0.2);
  return at + span + 0.1;
};

/** The lance: the air torn from sky to stone in a sixth of its time, then a pulse that thickens and quickens until it cuts. */
const kingLance: Cue = (kit, at, { duration, weight }) => {
  const span = life(duration, 0.94, 0.4, 4), land = span * 0.18, g = 0.8 + 0.4 * weight;
  kit.noise({ at, length: land + 0.03, gain: 0.5 * g, freq: [7600, 900], q: 1.6, attack: land * 0.45, hold: land * 0.4 });
  kit.noise({ at: at + land, length: 0.05, gain: 0.32 * g, colour: "pink", freq: [2600, 600], q: 0.7, attack: 0.001 });
  const rest = span - land, t0 = at + land;
  const swell = shape(kit, t0, [[0, 0.1], [rest * 0.4, 0.2], [rest * 0.97, 0.5 * g], [rest + 0.03, 0.0001]]);
  const hot = kit.drive(2.4, swell);
  // The pulse: the whole beam gated by its own drive, 17 to 52 beats a second.
  const gate = kit.group(0.62, hot);
  const depth = kit.group(0.38, gate.gain as unknown as AudioNode);
  voice(kit, "sine", [17, 52], t0, rest + 0.03, depth);
  const throat = moving(kit, "lowpass", t0, rest, [380, 3400], 3.2, gate);
  for (const hz of [73, 109.9, 184.6]) voice(kit, "sawtooth", [hz * 0.99, hz * 1.12], t0, rest + 0.03, kit.group(0.24, throat));
  play(kit, jet(kit), t0, rest + 0.03, moving(kit, "bandpass", t0, rest, [700, 2300], 0.8, kit.group(0.75, gate)), [0.7, 1.1]);
  play(kit, arc(kit), t0, rest + 0.03, kit.filter("highpass", 2800, 0.7, shape(kit, t0, [[0, 0.1], [rest, 0.6]], hot)), [0.9, 1.3]);
  return at + span + 0.08;
};

/** The lance cuts out and the air falls back in: a ripping thunderclap, then the stone it melted ticking as it sets. */
const kingKill: Cue = (kit, at, { weight }) => {
  const g = 0.8 + 0.4 * weight;
  const out = punch(kit, 0.58 * g, 2.2);
  const clap = kit.group(1, out);
  clap.connect(kit.hall(1.6, 1.1, out));
  // Thunder close by is several cracks run together, not one.
  let t = at;
  for (let i = 0; i < 5; i += 1) {
    kit.noise({ at: t, length: 0.05 + 0.05 * i, gain: 0.85 * 0.84 ** i, filter: i ? "bandpass" : "highpass", freq: i ? 3400 / (1 + i * 0.6) : 1500, q: 0.7, attack: 0.0006, out: clap });
    t += kit.range(0.018, 0.045);
  }
  kit.noise({ at: at + 0.01, length: 1.2, gain: 0.95, colour: "pink", freq: [1700, 240], q: 0.5, attack: 0.004, out: clap });
  // The beam's own note dying as its drive runs down.
  const fall = kit.filter("lowpass", 1500, 2, shape(kit, at, [[0, 0.3], [0.2, 0.24], [0.6, 0.08], [1.1, 0.0001]], out));
  voice(kit, "sawtooth", [206, 41], at, 1.1, fall);
  voice(kit, "sawtooth", [309, 58], at, 1.1, fall);
  // Glass-hot stone.
  kit.strike(at + 0.03, [[1870, 0.05, 1.2], [2960, 0.045, 0.95], [4410, 0.03, 0.7]], 1, out);
  play(kit, embers(kit), at + 0.25, 1.6, shape(kit, at + 0.25, [[0, 0.05], [0.25, 0.8], [1.6, 0.0001]], out), 1.5);
  return at + 1.95;
};

// ------------------------------------------------------------------ knight: knives

/** The torso coils on its hip drives before the first throw. */
const knightReady: Cue = (kit, at, { duration }) => {
  const span = life(duration, 0.24, 0.15, 0.6);
  servo(kit, at, span * 0.7, 210, 520, 0.14);
  servo(kit, at + span * 0.35, span * 0.6, 290, 760, 0.1);
  return at + span + 0.05;
};

/** A knife forms in the fist: its field catches with a fizz and the blade seats. */
const knightDraw: Cue = (kit, at) => {
  play(kit, arc(kit), at, 0.09, kit.filter("highpass", 2400, 0.7, shape(kit, at, [[0, 0.02], [0.03, 0.26], [0.09, 0.0001]])), [0.9, 1.7]);
  const hz = kit.range(1750, 2050);
  kit.strike(at + 0.055, [[hz, 0.06, 0.06], [hz * 2.4, 0.035, 0.04]]);
  return at + 0.13;
};

/** The arm snaps out and the knife turns end over end: each edge chops the air, two to a turn. */
const knightThrow: Cue = (kit, at, { duration, weight }) => {
  const span = life(duration, 0.22, 0.1, 1), g = 0.8 + 0.4 * weight, skew = kit.range(0.93, 1.07);
  clack(kit, at, 980 * skew, 0.1 * g);
  kit.tone({ at, length: 0.085, freq: [330 * skew, 1150 * skew], gain: 0.07 * g, type: "sawtooth", attack: 0.002 });
  // Two and a quarter turns (robotKnives), louder and nearer with every pass.
  const chop: Points = [[0, 0.1]];
  const passes = 4.5;
  for (let i = 0; i < Math.floor(passes); i += 1) {
    const mid = ((i + 0.5) / passes) * span;
    chop.push([mid, (0.45 + 0.13 * i) * g], [((i + 1) / passes) * span, 0.1 + 0.03 * i]);
  }
  chop.push([span, 0.95 * g], [span + 0.015, 0.0001]);
  const air = shape(kit, at, chop);
  kit.noise({ at, length: span + 0.05, gain: 0.42, freq: [2600 * skew, 3700 * skew], q: 1.3, attack: 0.004, hold: span, out: air });
  // The edge's own whistle.
  kit.noise({ at, length: span + 0.05, gain: 1.3, freq: [1350 * skew, 1900 * skew], q: 16, attack: 0.004, hold: span, out: air });
  return at + span + 0.05;
};

/** A knife sticks: the point goes in, the rest of the blade is left shivering. */
const knightHit: Cue = (kit, at, { weight }) => {
  const g = 0.8 + 0.4 * weight, root = kit.range(505, 640);
  kit.noise({ at, length: 0.03, gain: 0.1 * g, freq: 3900, q: 0.8, attack: 0.0006 });
  kit.noise({ at, length: 0.1, gain: 0.26 * g, colour: "pink", freq: [900, 300], q: 0.9, attack: 0.001 });
  // A blade held at one end rings at 1 : 6.27 : 17.5, and wobbles as it swings.
  const shiver: Points = [[0, 1]];
  for (let i = 1; i <= 9; i += 1) shiver.push([i * 0.03, i % 2 ? 0.35 : 0.95 - i * 0.05]);
  const blade = shape(kit, at, shiver);
  kit.strike(at, [[root, 0.14, 0.6], [root * 6.27, 0.06, 0.4], [root * 17.5, 0.02, 0.12]], g, blade);
  return at + 0.55;
};

/** The last knife overloads the other three: four fields break in a stutter and the blades burst. */
const knightKill: Cue = (kit, at, { weight }) => {
  const g = 0.8 + 0.4 * weight;
  const out = punch(kit, 0.54 * g, 2.2);
  let t = at;
  for (let i = 0; i < 4; i += 1) {
    const hz = kit.range(2300, 3400) * (1 + i * 0.12);
    kit.noise({ at: t, length: 0.05, gain: 0.7 + 0.1 * i, freq: hz, q: 0.7, attack: 0.0006, out });
    kit.tone({ at: t, length: 0.1, freq: [hz * 0.55, 210], gain: 0.25, type: "sawtooth", attack: 0.001, out });
    t += kit.range(0.016, 0.03);
  }
  kit.noise({ at: t, length: 0.6, gain: 1.1, colour: "pink", freq: [2900, 380], q: 0.6, attack: 0.001, out });
  play(kit, arc(kit), t, 0.55, kit.filter("bandpass", 2600, 0.7, shape(kit, t, [[0, 1], [0.12, 0.45], [0.25, 0.4], [0.55, 0.0001]], out)), [1.2, 0.6]);
  // Blade shards, still ringing as they scatter.
  kit.strike(t, [[1240, 0.16, 0.9], [2115, 0.12, 0.7], [3390, 0.08, 0.5], [5230, 0.04, 0.3]], 1, out);
  play(kit, shrapnel(kit), t + 0.05, 0.8, shape(kit, t + 0.05, [[0, 0.3], [0.05, 0.9], [0.4, 0.4], [0.8, 0.0001]], out), kit.range(1.15, 1.35), kit.range(0, 0.1));
  return t + 0.95;
};

// ------------------------------------------------------------------ any rank

/** A power cell cooking off inside the target: a dull pop, a spit of current, a fizz. */
const cellPop: Cue = (kit, at, { weight }) => {
  const g = 0.75 + 0.5 * weight, pitch = kit.range(0.8, 1.25);
  kit.noise({ at, length: 0.2, gain: 0.34 * g, colour: "pink", freq: [1500 * pitch, 380], q: 0.8, attack: 0.001 });
  kit.tone({ at, length: 0.13, freq: [420 * pitch, 110], gain: 0.15 * g, type: "triangle", attack: 0.001 });
  play(kit, arc(kit), at + 0.01, 0.3, kit.filter("highpass", 2000, 0.7, shape(kit, at + 0.01, [[0, 0.4 * g], [0.05, 0.18], [0.12, 0.22], [0.3, 0.0001]])), [1.3 * pitch, 0.7]);
  return at + 0.34;
};

/** Attack sounds of the robots, keyed "<rank>-<moment>"; "x" is any rank. */
export const ROBOTS_ATTACKS = {
  "p-ready": pawnReady,
  "p-shot": pawnShot,
  "p-hit": pawnHit,
  "p-kill": pawnKill,
  "b-charge": bishopCharge,
  "b-beam": bishopBeam,
  "b-kill": bishopKill,
  "r-ready": rookReady,
  "r-launch": rookLaunch,
  "r-hit": rookHit,
  "r-kill": rookKill,
  "q-ready": queenReady,
  "q-fall": queenFall,
  "q-kill": queenKill,
  "q-cloud": queenCloud,
  "k-ready": kingReady,
  "k-lance": kingLance,
  "k-kill": kingKill,
  "n-ready": knightReady,
  "n-draw": knightDraw,
  "n-throw": knightThrow,
  "n-hit": knightHit,
  "n-kill": knightKill,
  "x-pop": cellPop,
} satisfies Record<string, Cue>;
