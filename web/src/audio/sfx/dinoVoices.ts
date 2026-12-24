/**
 * How each dinosaur dies out loud. A throat is modelled sample by sample: a
 * pulse train from the voice box, turbulent breath, the resonances of a tube as
 * long as the animal's throat, and saturation where the roar tears. The figures
 * follow measured animals: big cat roars sit at 40-250 Hz and last 0.5-1.5 s,
 * alligator bellows are resonances of a half-open tube over a near chaotic
 * source, distressed cattle call near 150 Hz for about 1.2 s, and bird distress
 * calls are harsh, rich in harmonics and repeated.
 */
import type { PieceKind } from "../../core/types";
import { playTake } from "./creatures";
import type { Cue, SfxKit } from "./kit";

/** Breakpoints [seconds, value], straight lines between them. */
type Curve = readonly (readonly [number, number])[];

interface Throat {
  seconds: number;
  /** Synthesised at half the context rate: enough for all but the shrillest voice, half the work. */
  half?: boolean;
  /** Pulses a second. */
  pitch: Curve;
  /** Lung pressure: louder is also more torn. */
  push: Curve;
  /** 0 steady, about 0.45 every second pulse differs (subharmonic), above 0.65 chaotic. */
  wild: Curve;
  /** Turbulent air against the voiced pulses. */
  breath: Curve;
  /** Chance that a pulse fails: the voice breaking up. */
  fail: Curve;
  /** 0 shut, 1 gaping: an opening jaw raises the resonances. */
  jaw: Curve;
  /** Resonances with the jaw half open: [hz, level, bandwidth as a share of hz]. */
  tube: readonly (readonly [number, number, number])[];
  /** Rasp: amplitude beating at [hz, depth]. */
  rasp: readonly [number, number];
  /** Second side of a bird's voice box: [pitch ratio, level]. */
  twin?: readonly [number, number];
  /** Share of the voice that bypasses the throat. */
  edge: number;
  drive: number;
}

/** Loudest 0.4 s of every bake (linear), and the ceiling its peaks are bent under. */
const LOUD = 0.2;
const CEILING = 0.68;
const VARIANTS = 3;
/** Samples between control updates. */
const BLOCK = 48;

function follow(curve: Curve): (t: number) => number {
  let i = 1;
  return (t) => {
    while (i < curve.length - 1 && t > curve[i][0]) i += 1;
    const [t0, a] = curve[i - 1];
    const [t1, b] = curve[i];
    return a + (b - a) * Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
  };
}

/** One resonance over a block, added to `sum`. Small on purpose: the browser compiles it within the first bake. */
function resonate(source: Float64Array, sum: Float64Array, state: Float64Array, at: number, g: number, width: number, level: number): void {
  const a1 = 1 / (1 + g * (g + width)), a2 = g * a1, a3 = g * a2;
  let s1 = state[at], s2 = state[at + 1];
  for (let i = 0; i < BLOCK; i += 1) {
    const v3 = source[i] - s2;
    const v1 = a1 * s1 + a2 * v3;
    const v2 = s2 + a2 * s1 + a3 * v3;
    s1 = 2 * v1 - s1;
    s2 = 2 * v2 - s2;
    sum[i] += v1 * level;
  }
  state[at] = s1;
  state[at + 1] = s2;
}

/** Everything a voice box remembers between blocks. */
interface Folds {
  seed: number;
  phase: number;
  stretch: number;
  strength: number;
  orbit: number;
  twinPhase: number;
  twinStretch: number;
  twinOrbit: number;
  raspPhase: number;
  force: number;
}

/** What one block asks of the voice box; pitches in turns a sample. */
interface Effort {
  hz: number;
  twinHz: number;
  twinLevel: number;
  raspHz: number;
  raspDepth: number;
  air: number;
  lost: number;
  bend: number;
  forceStep: number;
}

/** One block of the voice box into `source`, and how loud the mouth lets it out into `swell`. */
function phonate(source: Float64Array, swell: Float64Array, folds: Folds, effort: Effort): void {
  const { hz, twinHz, twinLevel, raspHz, raspDepth, air, lost, bend, forceStep } = effort;
  let { seed, phase, stretch, strength, orbit, twinPhase, twinStretch, twinOrbit, raspPhase, force } = folds;
  for (let i = 0; i < BLOCK; i += 1) {
    // Rounding must not carry the pressure below zero: its root is taken below.
    force = Math.max(0, force + forceStep);
    phase += hz * stretch;
    if (phase >= 1) {
      phase -= 1;
      // The logistic map gives the steps of a real voice under strain: steady, then pairs of pulses, then chaos.
      orbit = bend * orbit * (1 - orbit);
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      const luck = (seed >>> 8) / 0x1000000;
      stretch = 1 + 0.55 * (orbit - 0.62) + 0.05 * (luck - 0.5);
      strength = (0.45 + 0.8 * orbit) * (luck < lost ? 0.12 : 1);
    }
    // The flow opens slowly and slams shut: the slam is the buzz.
    const x = phase * 1.6;
    let pulse = x < 1 ? (2 * x - 3 * x * x) * strength : 0;
    const gust = x < 1 ? 0.35 + 2.6 * x * (1 - x) : 0.35;
    if (twinLevel > 0) {
      twinPhase += twinHz * twinStretch;
      if (twinPhase >= 1) {
        twinPhase -= 1;
        twinOrbit = bend * twinOrbit * (1 - twinOrbit);
        twinStretch = 1 + 0.4 * (twinOrbit - 0.62);
      }
      const y = twinPhase * 1.6;
      if (y < 1) pulse += (2 * y - 3 * y * y) * twinLevel * strength;
    }
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    const hiss = seed / 0x80000000;
    raspPhase += raspHz;
    if (raspPhase >= 1) raspPhase -= 1;
    // A lopsided beat, quick to open and slow to close, like a flapping fold.
    const flap = 1 - raspDepth * raspPhase * raspPhase;
    source[i] = (pulse + hiss * air * gust) * force * flap;
    // Saturation irons the rasp flat, so some of it is put back on the way out.
    swell[i] = Math.sqrt(force) * (0.35 + 0.65 * flap);
  }
  Object.assign(folds, { seed, phase, stretch, strength, orbit, twinPhase, twinStretch, twinOrbit, raspPhase, force });
}

/** Tears a block, takes the standing pressure out and writes it to `take`; returns the block's energy. */
function tear(take: Float32Array, from: number, sum: Float64Array, swell: Float64Array, drive: number, dc: Float64Array): number {
  let dcIn = dc[0], dcOut = dc[1], energy = 0;
  for (let i = 0; i < BLOCK; i += 1) {
    const hot = sum[i] * drive;
    const skew = 0.12 * hot * hot;
    const torn = (hot + skew) / (1 + Math.abs(hot) + skew);
    dcOut = torn - dcIn + 0.996 * dcOut;
    dcIn = torn;
    const out = dcOut * swell[i];
    take[from + i] = out;
    energy += out * out;
  }
  dc[0] = dcIn;
  dc[1] = dcOut;
  return energy;
}

/** Copies a block at its final level, peaks bent under CEILING, doubling the rate when `step` is 2. */
function print(data: Float32Array, take: Float32Array, from: number, step: number, gain: number): void {
  const knee = CEILING * 0.6, room = CEILING - knee;
  let last = from > 0 ? data[from * step - 1] : 0;
  for (let i = from; i < from + BLOCK; i += 1) {
    const v = take[i] * gain;
    const size = Math.abs(v), over = size - knee;
    const out = over > 0 ? (v / size) * (knee + (room * over) / (room + over)) : v;
    if (step === 2) {
      data[i * 2] = (last + out) * 0.5;
      data[i * 2 + 1] = out;
      last = out;
    } else data[i] = out;
  }
}

/** Fills `data` with one death; `random` decides how this take differs from the others. */
function utter(data: Float32Array, sampleRate: number, throat: Throat, random: () => number): void {
  const step = throat.half ? 2 : 1;
  const rate = sampleRate / step;
  // Whole blocks only: the sliver left over is silence.
  const blocks = Math.floor(data.length / step / BLOCK), count = blocks * BLOCK;
  const vary = (spread: number) => 1 + (random() * 2 - 1) * spread;
  const tune = vary(0.07), tempo = vary(0.06), size = vary(0.05), raspHz = throat.rasp[0] * vary(0.15);
  const pitch = follow(throat.pitch), push = follow(throat.push), wild = follow(throat.wild);
  const breath = follow(throat.breath), fail = follow(throat.fail), jaw = follow(throat.jaw);
  const poles = throat.tube.length;
  const state = new Float64Array(poles * 2), dc = new Float64Array(2);
  const source = new Float64Array(BLOCK), sum = new Float64Array(BLOCK), swell = new Float64Array(BLOCK);
  const take = new Float32Array(count), energy = new Float64Array(blocks);
  const [twinRatio, twinLevel] = throat.twin ?? [0, 0];
  const folds: Folds = {
    // A small generator of its own: Math.random is too slow for every sample.
    seed: (random() * 0x7fffffff) | 1,
    phase: 0, stretch: 1, strength: 1, orbit: 0.4,
    twinPhase: 0.5, twinStretch: 1, twinOrbit: 0.7,
    raspPhase: 0, force: 0,
  };
  let wander = 0;

  for (let b = 0; b < blocks; b += 1) {
    const from = b * BLOCK;
    const t = (from / rate) * tempo;
    wander = wander * 0.96 + (random() - 0.5) * 0.022;
    const hz = (pitch(t) * tune * (1 + wander)) / rate;
    // The last 40 ms always reach silence, whatever the tempo did to the curve.
    const next = push(t) * Math.min(1, (count - from - BLOCK) / (rate * 0.04));
    phonate(source, swell, folds, {
      hz, twinHz: hz * twinRatio, twinLevel,
      raspHz: (raspHz * (0.8 + random() * 0.4)) / rate, raspDepth: throat.rasp[1],
      air: breath(t), lost: fail(t), bend: 2.9 + wild(t) * 1.08,
      forceStep: (next - folds.force) / BLOCK,
    });
    const open = 0.72 + 0.56 * jaw(t);
    for (let i = 0; i < BLOCK; i += 1) sum[i] = source[i] * throat.edge;
    for (let p = 0; p < poles; p += 1) {
      const [centre, gain, width] = throat.tube[p];
      // The lowest resonances answer most to the jaw.
      const g = Math.tan(Math.PI * Math.min(0.45, (centre * size * (1 + (open - 1) / (1 + p * 0.35))) / rate));
      resonate(source, sum, state, p * 2, g, width, gain * width * (p % 2 ? -1 : 1));
    }
    energy[b] = tear(take, from, sum, swell, throat.drive, dc);
  }

  // Bring the loudest 0.4 s to LOUD.
  const window = Math.round((0.4 * rate) / BLOCK);
  let most = 1e-9;
  for (let b = 0, running = 0; b < blocks; b += 1) {
    running += energy[b] - (b >= window ? energy[b - window] : 0);
    most = Math.max(most, running);
  }
  const gain = LOUD / Math.sqrt(most / (window * BLOCK));
  for (let b = 0; b < blocks; b += 1) print(data, take, b * BLOCK, step, gain);
}

/** Plays one of a few takes, never at quite the same speed or with the same droop. */
function cry(kit: SfxKit, at: number, weight: number, name: string, throat: Throat, level = 1): number {
  const take = Math.min(VARIANTS - 1, Math.floor(kit.random() * VARIANTS));
  const buffer = kit.bake(`dino:${name}:${take}`, throat.seconds, (data, rate) => utter(data, rate, throat, kit.random));
  const speed = kit.range(0.94, 1.06) * (1.03 - 0.06 * weight);
  const droop = kit.range(0.93, 1.01);
  const source = kit.ctx.createBufferSource();
  source.buffer = buffer;
  // At most this long: the slowest moment is at the end.
  const length = throat.seconds / (speed * Math.min(1, droop));
  kit.sweep(source.playbackRate, [speed, speed * droop], at, length);
  // The head turns differently each time: a broad tilt around the voice's middle.
  const head = kit.filter("peaking", throat.tube[2][0] * kit.range(0.8, 1.5), 0.6, kit.group(level));
  head.gain.value = kit.range(-2.5, 2.5);
  source.connect(head);
  source.start(at);
  return at + length;
}

/** Microraptor, a crow's size: a thin shriek, a second one cut short, a last squeak. */
const MICRORAPTOR: Throat = {
  seconds: 0.92,
  pitch: [[0, 1500], [0.04, 2500], [0.16, 2250], [0.3, 1750], [0.34, 1900], [0.39, 2350], [0.52, 1800], [0.62, 1300], [0.68, 1500], [0.9, 850]],
  push: [[0, 0], [0.008, 1], [0.2, 0.95], [0.29, 0.3], [0.325, 0.04], [0.35, 0.8], [0.48, 0.7], [0.6, 0.12], [0.65, 0.05], [0.68, 0.32], [0.78, 0.16], [0.92, 0]],
  wild: [[0, 0.9], [0.05, 0.3], [0.14, 0.5], [0.24, 0.85], [0.36, 0.45], [0.5, 0.9], [0.9, 0.8]],
  breath: [[0, 0.7], [0.05, 0.25], [0.3, 0.5], [0.55, 0.6], [0.9, 1.1]],
  fail: [[0, 0], [0.4, 0.05], [0.6, 0.3], [0.9, 0.5]],
  jaw: [[0, 0.3], [0.05, 1], [0.28, 0.6], [0.4, 0.9], [0.9, 0.1]],
  tube: [[1450, 0.7, 0.4], [2900, 1.5, 0.3], [4400, 1.2, 0.3], [7300, 0.6, 0.35]],
  rasp: [75, 0.55],
  twin: [1.37, 0.35],
  edge: 0.12,
  drive: 3,
};

/** Velociraptor, a turkey's bulk: a rasping screech that tears and rattles out. */
const VELOCIRAPTOR: Throat = {
  seconds: 1.12,
  half: true,
  pitch: [[0, 520], [0.05, 980], [0.22, 1080], [0.42, 860], [0.6, 620], [0.8, 380], [1.1, 170]],
  push: [[0, 0], [0.01, 0.8], [0.12, 1], [0.38, 0.85], [0.52, 0.5], [0.59, 0.14], [0.64, 0.45], [0.74, 0.12], [0.79, 0.26], [0.92, 0.1], [1.12, 0]],
  wild: [[0, 1], [0.05, 0.66], [0.14, 0.9], [0.34, 1], [0.6, 0.92], [1.1, 1]],
  breath: [[0, 1.3], [0.1, 1], [0.5, 1.3], [1.1, 1.8]],
  fail: [[0, 0], [0.4, 0.08], [0.7, 0.35], [1.1, 0.5]],
  jaw: [[0, 0.2], [0.08, 1], [0.45, 0.85], [1.1, 0.1]],
  tube: [[640, 0.7, 0.35], [1560, 1.2, 0.28], [2350, 1.4, 0.25], [3500, 1, 0.3], [5200, 0.5, 0.35]],
  rasp: [68, 0.7],
  twin: [0.71, 0.45],
  edge: 0.12,
  drive: 3.4,
};

/** Oviraptor: two cracked honks from a crested, hollow head, then a long sinking one. */
const OVIRAPTOR: Throat = {
  seconds: 1.32,
  half: true,
  pitch: [[0, 235], [0.045, 265], [0.05, 440], [0.15, 405], [0.24, 300], [0.29, 225], [0.345, 250], [0.35, 415], [0.45, 370], [0.54, 270], [0.6, 210], [0.665, 225], [0.67, 335], [0.85, 265], [1.08, 160], [1.3, 90]],
  push: [[0, 0], [0.012, 1], [0.17, 0.9], [0.25, 0.12], [0.29, 0.05], [0.32, 0.95], [0.47, 0.8], [0.55, 0.12], [0.6, 0.08], [0.65, 0.78], [0.85, 0.55], [1.08, 0.22], [1.32, 0]],
  wild: [[0, 0.8], [0.04, 0.15], [0.18, 0.4], [0.33, 0.35], [0.5, 0.6], [0.68, 0.5], [0.95, 0.85], [1.3, 0.95]],
  breath: [[0, 0.5], [0.05, 0.14], [0.5, 0.25], [0.9, 0.5], [1.3, 1]],
  fail: [[0, 0], [0.6, 0.02], [0.9, 0.2], [1.3, 0.5]],
  jaw: [[0, 0.1], [0.06, 0.9], [0.24, 0.2], [0.36, 0.9], [0.55, 0.2], [0.7, 0.75], [1.3, 0]],
  tube: [[310, 0.5, 0.25], [590, 1.1, 0.16], [1080, 1.2, 0.14], [1760, 1.7, 0.16], [2750, 1.3, 0.22]],
  rasp: [34, 0.55],
  twin: [1.007, 0.5],
  edge: 0.07,
  drive: 3,
};

/** Triceratops: a bull's bellow from a throat as long as a man, breaking upwards and then sagging. */
const TRICERATOPS: Throat = {
  seconds: 1.75,
  half: true,
  pitch: [[0, 78], [0.12, 118], [0.35, 150], [0.5, 152], [0.51, 205], [0.6, 190], [0.61, 134], [0.95, 104], [1.3, 72], [1.75, 40]],
  push: [[0, 0], [0.03, 0.75], [0.2, 0.9], [0.45, 1], [0.7, 0.85], [0.95, 0.5], [1.06, 0.16], [1.16, 0.42], [1.34, 0.12], [1.42, 0.2], [1.75, 0]],
  wild: [[0, 0.8], [0.12, 0.2], [0.4, 0.45], [0.58, 0.85], [0.75, 0.5], [1.1, 0.75], [1.7, 0.95]],
  breath: [[0, 0.7], [0.12, 0.2], [0.6, 0.4], [1.1, 0.6], [1.7, 1.4]],
  fail: [[0, 0], [0.8, 0.03], [1.2, 0.2], [1.7, 0.45]],
  jaw: [[0, 0], [0.3, 0.7], [0.55, 1], [1, 0.5], [1.7, 0]],
  tube: [[165, 0.6, 0.3], [285, 1.2, 0.2], [430, 1.6, 0.18], [680, 1.6, 0.2], [1080, 1.3, 0.3], [2100, 0.9, 0.45]],
  rasp: [37, 0.35],
  edge: 0.05,
  drive: 3.2,
};

/** Carnotaurus: harsh from the first moment, a roar torn to pieces. */
const CARNOTAURUS: Throat = {
  seconds: 1.72,
  half: true,
  pitch: [[0, 95], [0.07, 205], [0.3, 235], [0.5, 190], [0.74, 140], [0.8, 185], [1.02, 115], [1.15, 96], [1.7, 42]],
  push: [[0, 0], [0.015, 0.95], [0.3, 1], [0.6, 0.9], [0.74, 0.35], [0.82, 0.8], [1.02, 0.4], [1.1, 0.12], [1.18, 0.36], [1.42, 0.12], [1.72, 0]],
  wild: [[0, 1], [0.08, 0.72], [0.25, 0.95], [0.5, 1], [0.8, 0.8], [1.2, 1], [1.7, 1]],
  breath: [[0, 1.1], [0.1, 0.7], [0.5, 0.95], [1.1, 1.1], [1.7, 1.6]],
  fail: [[0, 0], [0.5, 0.06], [1.1, 0.28], [1.7, 0.5]],
  jaw: [[0, 0.1], [0.1, 1], [0.6, 0.9], [1.2, 0.4], [1.7, 0]],
  tube: [[175, 0.8, 0.35], [340, 1.1, 0.25], [520, 1.2, 0.25], [930, 1.3, 0.25], [1650, 1.1, 0.3], [2900, 0.7, 0.4]],
  rasp: [57, 0.6],
  edge: 0.08,
  drive: 4.5,
};

/** T. rex: slow to open, enormous at its height, and a long time running out of air. */
const TYRANNOSAUR: Throat = {
  seconds: 2.2,
  half: true,
  pitch: [[0, 48], [0.1, 66], [0.35, 88], [0.7, 82], [1.05, 58], [1.24, 48], [1.32, 74], [1.5, 46], [2.2, 22]],
  push: [[0, 0], [0.02, 0.7], [0.12, 0.72], [0.35, 1], [0.8, 0.95], [1.06, 0.55], [1.2, 0.16], [1.34, 0.55], [1.58, 0.16], [1.7, 0.28], [2.2, 0]],
  wild: [[0, 0.9], [0.12, 0.45], [0.35, 0.7], [0.55, 0.95], [0.9, 0.6], [1.3, 0.9], [2.2, 0.95]],
  breath: [[0, 0.9], [0.15, 0.3], [0.5, 0.45], [1.1, 0.7], [2.2, 1.6]],
  fail: [[0, 0], [0.9, 0.04], [1.4, 0.2], [2.2, 0.4]],
  jaw: [[0, 0], [0.35, 0.9], [0.8, 1], [1.4, 0.35], [2.2, 0]],
  tube: [[88, 0.7, 0.4], [170, 1.2, 0.25], [260, 1.5, 0.2], [450, 1.7, 0.25], [820, 1.6, 0.35], [1700, 1.2, 0.5]],
  rasp: [31, 0.45],
  edge: 0.05,
  drive: 4,
};

/** Death voices, one per rank. */
export const DINO_DEATHS: Partial<Record<PieceKind, Cue>> = {
  p: (kit, at, { weight }) => playTake(kit, "dinosaurs/p-death", { at, rate: 1.08 - 0.16 * weight + kit.range(-0.04, 0.04) }) ?? cry(kit, at, weight, "p", MICRORAPTOR, 0.95),
  n: (kit, at, { weight }) => playTake(kit, "dinosaurs/n-death", { at, rate: 1.08 - 0.16 * weight + kit.range(-0.04, 0.04) }) ?? cry(kit, at, weight, "n", VELOCIRAPTOR),
  b: (kit, at, { weight }) => playTake(kit, "dinosaurs/b-death", { at, rate: 1.08 - 0.16 * weight + kit.range(-0.04, 0.04) }) ?? cry(kit, at, weight, "b", OVIRAPTOR),
  r: (kit, at, { weight }) => playTake(kit, "dinosaurs/r-death", { at, rate: 1.08 - 0.16 * weight + kit.range(-0.04, 0.04) }) ?? cry(kit, at, weight, "r", TRICERATOPS),
  q: (kit, at, { weight }) => playTake(kit, "dinosaurs/q-death", { at, rate: 1.08 - 0.16 * weight + kit.range(-0.04, 0.04) }) ?? cry(kit, at, weight, "q", CARNOTAURUS),
  k: (kit, at, { weight }) => playTake(kit, "dinosaurs/k-death", { at, rate: 1.08 - 0.16 * weight + kit.range(-0.04, 0.04) }) ?? cry(kit, at, weight, "k", TYRANNOSAUR, 1.1),
};
