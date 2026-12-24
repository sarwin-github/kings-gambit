import type { PieceKind } from "../../core/types";
import { playTake } from "./creatures";
import type { Cue, SfxKit } from "./kit";

/**
 * The monsters' dying voices, synthesised sample by sample: rough glottal
 * pulses and breath through a moving throat, bubbling with blood. A monster is
 * struck, swells for half a second and bursts (armyDeath.ts), so every voice is
 * hit, strains upward as the body fills, tears open at 1 s and leaves only wet
 * air behind. (A 0.32 s stagger, 0.51 s of swelling and the hit-stops: the body
 * bursts 1.0 to 1.15 s after the cry, so a voice never outlives its throat.) To stay off a human's voice the pitch felt sits under 80 Hz or
 * over 1.2 kHz (a throat that only fires fully every third pulse is felt at a third), and the throats are longer (or far shorter) than a man's.
 */

const VARIANTS = 3;
/** Samples between updates of pitch, throat shape and levels, at the baking rate. */
const BLOCK = 32;

/** [seconds, value] points, straight lines between them. */
type Curve = readonly (readonly [number, number])[];

/** Loudness of the whole voice: the blow, a caught breath, the swelling, the tear, what leaks out after. */
const SWELL: Curve = [[0, 0.95], [0.16, 0.9], [0.37, 0.55], [0.9, 1.05], [1.01, 1.15], [1.1, 0.6], [1.3, 0.45], [1.98, 0.3]];

interface Throat {
  /** Pulses a second. */
  pitch: Curve;
  level: Curve;
  /** Random change of each pulse's length, 0..1. */
  jitter: number;
  /** Every nth pulse is full, the others weaker: a growl an octave or more under the pitch. */
  sub: number;
  subDepth: number;
}

interface Voice {
  seconds: number;
  throats: readonly Throat[];
  /** Resonances of the throat: centre, width as a fraction of it, level. */
  formants: readonly { hz: Curve; width: number; level: number }[];
  /** Air through the throat, shaped by the same resonances. */
  breath: Curve;
  /** Air over the teeth or gills, above the voice. */
  hiss: { hz: number; level: Curve };
  /** How far liquid chokes the voice, 0..1, and how often. */
  gargle: Curve;
  gargleRate: number;
  /** Folds slapping over the whole voice: beats a second and depth 0..1. It turns a whistle into a scream. */
  rasp?: readonly [number, number];
  /** Bubbles a second, and their radius range in millimetres. */
  bubbles: Curve;
  radius: readonly [number, number];
  bubbleLevel: number;
  /** Unresonated chest weight. */
  chest: number;
  drive: number;
  /** Loudness of the loudest 0.4 s, dBFS. */
  loudness: number;
}

const VOICES: Record<PieceKind, Voice> = {
  // The eyeless maw: a gulping wet snarl, all lips and blood, the shortest of them.
  p: {
    seconds: 1.35,
    throats: [
      { pitch: [[0, 49], [0.07, 66], [0.34, 54], [0.95, 69], [1.05, 38], [1.31, 24]], level: [[0, 0], [0.01, 1], [0.2, 0.75], [0.31, 0.45], [0.51, 0.85], [0.98, 1], [1.06, 0.3], [1.24, 0.12], [1.31, 0]], jitter: 0.16, sub: 2, subDepth: 0.45 },
      { pitch: [[0, 118], [0.08, 171], [0.34, 131], [0.95, 188], [1.09, 90]], level: [[0, 0], [0.02, 0.4], [0.34, 0.15], [0.9, 0.5], [1.03, 0]], jitter: 0.22, sub: 3, subDepth: 0.8 },
    ],
    formants: [
      { hz: [[0, 260], [0.08, 430], [0.34, 290], [0.95, 470], [1.09, 240], [1.31, 200]], width: 0.35, level: 1 },
      { hz: [[0, 820], [0.08, 1120], [0.34, 760], [0.95, 1230], [1.13, 680]], width: 0.22, level: 0.8 },
      { hz: [[0, 1750], [0.1, 1980], [0.95, 2150], [1.17, 1500]], width: 0.2, level: 0.6 },
      { hz: [[0, 2900], [0.95, 3300], [1.17, 2600]], width: 0.25, level: 0.35 },
    ],
    breath: [[0, 0.5], [0.1, 0.25], [0.9, 0.4], [1.02, 0.9], [1.17, 0.35], [1.31, 0]],
    hiss: { hz: 5200, level: [[0, 0.12], [0.1, 0.04], [0.92, 0.09], [1.01, 0.25], [1.13, 0.04], [1.31, 0]] },
    gargle: [[0, 0.1], [0.2, 0.6], [0.76, 0.45], [1.02, 0.85], [1.31, 0.9]], gargleRate: 24,
    bubbles: [[0, 10], [0.9, 30], [1, 90], [1.13, 45], [1.31, 10]], radius: [3.2, 9], bubbleLevel: 0.6,
    chest: 0.5, drive: 2.6, loudness: -14,
  },
  // The finned hunter: a tearing snarl with a second, off-key throat and air whistling out of the gills.
  n: {
    seconds: 1.5,
    throats: [
      { pitch: [[0, 58], [0.06, 69], [0.41, 57], [0.98, 69], [1.07, 41], [1.42, 22]], level: [[0, 0], [0.01, 1], [0.34, 0.8], [0.98, 1], [1.08, 0.25], [1.42, 0]], jitter: 0.1, sub: 3, subDepth: 0.5 },
      { pitch: [[0, 1310], [0.07, 1820], [0.39, 1370], [0.97, 2050], [1.1, 1250]], level: [[0, 0], [0.01, 0.55], [0.2, 0.3], [0.42, 0.14], [0.95, 0.6], [1.05, 0]], jitter: 0.12, sub: 5, subDepth: 0.75 },
    ],
    formants: [
      { hz: [[0, 340], [0.1, 520], [0.48, 380], [0.98, 560], [1.18, 300]], width: 0.28, level: 0.7 },
      { hz: [[0, 1050], [0.1, 1420], [0.48, 1120], [0.98, 1610], [1.18, 900]], width: 0.18, level: 1 },
      { hz: [[0, 2350], [0.1, 2750], [0.48, 2300], [0.98, 3050], [1.18, 2000]], width: 0.16, level: 0.9 },
      { hz: [[0, 4300], [0.98, 4900], [1.18, 3800]], width: 0.2, level: 0.5 },
    ],
    breath: [[0, 0.7], [0.12, 0.35], [0.9, 0.5], [1.01, 1], [1.22, 0.4], [1.46, 0]],
    hiss: { hz: 6600, level: [[0, 0.2], [0.15, 0.08], [0.9, 0.14], [1.01, 0.4], [1.22, 0.12], [1.46, 0]] },
    gargle: [[0, 0.15], [0.48, 0.35], [1.02, 0.8], [1.42, 0.7]], gargleRate: 31,
    bubbles: [[0, 4], [0.9, 14], [1, 60], [1.18, 34], [1.42, 6]], radius: [2.2, 6], bubbleLevel: 0.45,
    rasp: [47, 0.5], chest: 0.35, drive: 3.2, loudness: -14.5,
  },
  // The stag-skulled shaman: a hollow three-note moan ringing in bare bone, then a slow death rattle.
  b: {
    seconds: 1.95,
    throats: [
      { pitch: [[0, 41], [0.12, 47], [0.98, 58], [1.08, 30], [1.38, 19], [1.91, 11]], level: [[0, 0], [0.03, 0.9], [0.98, 1], [1.08, 0.45], [1.55, 0.35], [1.86, 0]], jitter: 0.07, sub: 2, subDepth: 0.3 },
      { pitch: [[0, 60], [0.12, 67.5], [0.98, 80], [1.11, 40]], level: [[0, 0], [0.05, 0.6], [0.9, 0.8], [1.05, 0]], jitter: 0.06, sub: 3, subDepth: 0.5 },
      { pitch: [[0, 1240], [0.2, 1330], [0.98, 1710], [1.11, 1250]], level: [[0, 0], [0.15, 0.1], [0.92, 0.26], [1.05, 0]], jitter: 0.05, sub: 4, subDepth: 0.6 },
    ],
    formants: [
      { hz: [[0, 235], [0.12, 300], [0.48, 250], [0.98, 345], [1.2, 215], [1.91, 185]], width: 0.12, level: 1 },
      { hz: [[0, 700], [0.12, 905], [0.48, 740], [0.98, 1010], [1.2, 640], [1.91, 560]], width: 0.09, level: 1 },
      { hz: [[0, 1420], [0.48, 1290], [0.98, 1690], [1.29, 1250]], width: 0.08, level: 0.8 },
      { hz: [[0, 2700], [0.98, 3020], [1.29, 2450]], width: 0.1, level: 0.6 },
    ],
    breath: [[0, 0.6], [0.2, 0.5], [0.92, 0.7], [1.01, 1.3], [1.2, 0.8], [1.55, 0.55], [1.91, 0]],
    hiss: { hz: 4300, level: [[0, 0.05], [0.9, 0.07], [1.01, 0.22], [1.29, 0.07], [1.82, 0]] },
    gargle: [[0, 0], [0.62, 0.2], [1.02, 0.55], [1.82, 0.5]], gargleRate: 15,
    bubbles: [[0, 0], [0.95, 4], [1.01, 40], [1.2, 14], [1.82, 4]], radius: [3, 8], bubbleLevel: 0.35,
    chest: 0.25, drive: 1.9, loudness: -14.5,
  },
  // The brute with a mouth in its belly: two bellows out of step, the lower one drowning.
  r: {
    seconds: 1.85,
    throats: [
      { pitch: [[0, 34], [0.1, 47], [0.48, 39], [0.98, 52], [1.09, 27], [1.72, 15]], level: [[0, 0], [0.01, 1], [0.41, 0.7], [0.98, 1], [1.09, 0.35], [1.46, 0.2], [1.72, 0]], jitter: 0.11, sub: 2, subDepth: 0.4 },
      { pitch: [[0, 26], [0.13, 26], [0.26, 36], [0.98, 43], [1.15, 22], [1.72, 14]], level: [[0, 0], [0.12, 0], [0.17, 1], [0.62, 0.8], [1.02, 1], [1.2, 0.45], [1.72, 0]], jitter: 0.2, sub: 3, subDepth: 0.6 },
    ],
    formants: [
      { hz: [[0, 170], [0.1, 290], [0.34, 200], [0.98, 320], [1.2, 160]], width: 0.4, level: 1 },
      { hz: [[0, 480], [0.1, 760], [0.34, 540], [0.98, 820], [1.2, 430]], width: 0.24, level: 1 },
      { hz: [[0, 980], [0.1, 1260], [0.34, 1010], [0.98, 1370], [1.2, 850]], width: 0.2, level: 0.7 },
      { hz: [[0, 1650], [0.98, 2050], [1.2, 1400]], width: 0.24, level: 0.5 },
    ],
    breath: [[0, 0.5], [0.2, 0.3], [0.9, 0.45], [1.02, 1], [1.28, 0.5], [1.76, 0]],
    hiss: { hz: 3600, level: [[0, 0.08], [0.2, 0.04], [0.92, 0.08], [1.01, 0.24], [1.28, 0.04], [1.72, 0]] },
    gargle: [[0, 0.1], [0.34, 0.45], [1, 0.6], [1.72, 0.9]], gargleRate: 17,
    bubbles: [[0, 4], [0.34, 18], [0.97, 26], [1.02, 80], [1.28, 38], [1.72, 8]], radius: [5, 14], bubbleLevel: 0.7,
    chest: 0.8, drive: 3, loudness: -13,
  },
  // The winged queen: a split shriek, two notes grinding on each other over a buried growl.
  q: {
    seconds: 1.8,
    throats: [
      { pitch: [[0, 1450], [0.09, 2350], [0.34, 2080], [0.69, 2300], [0.99, 2950], [1.11, 1700], [1.41, 1250]], level: [[0, 0], [0.03, 0.9], [0.34, 0.75], [0.98, 1], [1.06, 0.3], [1.37, 0.05], [1.45, 0]], jitter: 0.05, sub: 2, subDepth: 0.35 },
      { pitch: [[0, 1370], [0.09, 2230], [0.34, 1940], [0.69, 2210], [0.99, 2700], [1.11, 1500]], level: [[0, 0], [0.04, 0.8], [0.98, 0.9], [1.07, 0]], jitter: 0.07, sub: 3, subDepth: 0.5 },
      { pitch: [[0, 52], [0.2, 61], [0.98, 69], [1.11, 40], [1.63, 20]], level: [[0, 0], [0.05, 0.9], [0.98, 1.1], [1.11, 0.7], [1.63, 0]], jitter: 0.14, sub: 2, subDepth: 0.5 },
    ],
    formants: [
      { hz: [[0, 420], [0.98, 560], [1.19, 330]], width: 0.3, level: 1.3 },
      { hz: [[0, 1900], [0.1, 2500], [0.98, 2900], [1.19, 1700]], width: 0.24, level: 1 },
      { hz: [[0, 3700], [0.1, 4500], [0.98, 5000], [1.19, 3200]], width: 0.18, level: 0.7 },
      { hz: [[0, 6400], [0.98, 7300], [1.19, 5600]], width: 0.18, level: 0.35 },
    ],
    breath: [[0, 0.4], [0.1, 0.25], [0.9, 0.4], [1.01, 1], [1.28, 0.6], [1.71, 0]],
    hiss: { hz: 7600, level: [[0, 0.1], [0.1, 0.05], [0.92, 0.1], [1.01, 0.22], [1.37, 0.1], [1.71, 0]] },
    gargle: [[0, 0], [0.48, 0.2], [1, 0.5], [1.63, 0.75]], gargleRate: 21,
    bubbles: [[0, 0], [0.9, 6], [1.01, 55], [1.28, 24], [1.63, 6]], radius: [2.6, 7], bubbleLevel: 0.4,
    rasp: [73, 0.85], chest: 0.8, drive: 2.4, loudness: -15,
  },
  // The horned king: a pack of throats in one chest, sinking instead of rising, the last to fall quiet.
  k: {
    seconds: 2,
    throats: [
      { pitch: [[0, 45], [0.08, 63], [0.48, 48], [0.98, 55], [1.1, 32], [1.92, 14]], level: [[0, 0], [0.01, 1], [0.98, 1], [1.1, 0.6], [1.59, 0.3], [1.92, 0]], jitter: 0.09, sub: 2, subDepth: 0.4 },
      { pitch: [[0, 32], [0.1, 43], [0.48, 34], [0.98, 38], [1.14, 23], [1.92, 12]], level: [[0, 0], [0.05, 0.9], [1.02, 1], [1.18, 0.6], [1.84, 0]], jitter: 0.13, sub: 3, subDepth: 0.5 },
      { pitch: [[0, 1290], [0.1, 1720], [0.55, 1380], [0.98, 1610], [1.18, 1210]], level: [[0, 0], [0.05, 0.3], [0.55, 0.16], [0.97, 0.4], [1.07, 0.1], [1.18, 0]], jitter: 0.16, sub: 4, subDepth: 0.85 },
    ],
    formants: [
      { hz: [[0, 210], [0.08, 380], [0.48, 270], [0.98, 400], [1.18, 210], [1.92, 160]], width: 0.3, level: 1 },
      { hz: [[0, 610], [0.08, 930], [0.48, 700], [0.98, 980], [1.18, 560], [1.92, 450]], width: 0.18, level: 1 },
      { hz: [[0, 1270], [0.08, 1630], [0.48, 1350], [0.98, 1760], [1.27, 1080]], width: 0.15, level: 0.85 },
      { hz: [[0, 2300], [0.98, 2750], [1.27, 1900]], width: 0.2, level: 0.55 },
    ],
    breath: [[0, 0.5], [0.15, 0.3], [0.9, 0.45], [1.01, 1.1], [1.27, 0.7], [1.59, 0.5], [1.92, 0]],
    hiss: { hz: 4700, level: [[0, 0.1], [0.2, 0.04], [0.92, 0.09], [1.01, 0.26], [1.35, 0.07], [1.84, 0]] },
    gargle: [[0, 0.05], [0.48, 0.25], [1, 0.5], [1.84, 0.8]], gargleRate: 19,
    bubbles: [[0, 2], [0.9, 10], [1.01, 65], [1.27, 28], [1.84, 6]], radius: [4, 11], bubbleLevel: 0.5,
    chest: 0.6, drive: 3, loudness: -13,
  },
};

/** Reads a curve at rising times. */
function reader(curve: Curve): (t: number) => number {
  let i = 0;
  return (t) => {
    while (i < curve.length - 2 && t >= curve[i + 1][0]) i += 1;
    const [t0, v0] = curve[i], [t1, v1] = curve[Math.min(i + 1, curve.length - 1)];
    return t <= t0 ? v0 : t >= t1 ? v1 : v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
  };
}

/** Fast noise, seeded from the kit so a seeded render repeats. Values run -1..1. */
function noiseSource(seed: number): () => number {
  // A typed array rather than a captured number, which would allocate on every call.
  const state = new Int32Array([(seed * 0xffffffff) | 1]);
  return () => {
    let s = state[0];
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    state[0] = s;
    return s * 4.656612873e-10;
  };
}

/** A resonance (state-variable band-pass, unity at its peak) adding `input` into `out`. */
function resonator(rate: number) {
  let was1 = 0, was2 = 0;
  return (input: Float32Array, out: Float32Array, hz: number, width: number, level: number) => {
    const g = Math.tan((Math.PI * Math.min(hz, rate * 0.42)) / rate);
    const a1 = 1 / (1 + g * (g + width)), a2 = g * a1, gain = width * level;
    let s1 = was1, s2 = was2;
    for (let i = 0; i < BLOCK; i += 1) {
      const v1 = a1 * s1 + a2 * (input[i] - s2), v2 = s2 + g * v1;
      s1 = 2 * v1 - s1;
      s2 = 2 * v2 - s2;
      out[i] += gain * v1;
    }
    was1 = s1;
    was2 = s2;
  };
}

/**
 * One throat's pulses, added into `out`; `open` collects how far it is open, so
 * the breath comes in puffs. Each pulse swells, then snaps shut.
 */
function pulses({ jitter, sub, subDepth }: Throat, rate: number, noise: () => number) {
  let phaseWas = 0, stretch = 1, amp = 0, count = 0, levelWas = 0;
  return (out: Float32Array, open: Float32Array, hz: number, level: number) => {
    const rise = (level - levelWas) / BLOCK;
    let phase = phaseWas, from = levelWas, step = (hz * stretch) / rate;
    for (let i = 0; i < BLOCK; i += 1) {
      phase += step;
      if (phase >= 1) {
        phase -= 1;
        count += 1;
        stretch = 1 + jitter * noise();
        step = (hz * stretch) / rate;
        amp = (count % sub ? 1 - subDepth : 1) * (1 - jitter * (1 + noise()));
      }
      from += rise;
      // Open for the first 0.62 of the pulse; the slope drops from -1 to 0 as it shuts.
      let v = 0;
      if (phase < 0.62) {
        const x = phase * 1.6129;
        v = x * (2 - 3 * x);
        open[i] += amp * from * x * x * (1 - x) * 4;
      }
      // Round the snap over one sample each side, or the shrieks alias.
      const past = (phase - 0.62) / step;
      if (past >= 0 && past < 1) v -= 0.5 * (1 - past) * (1 - past);
      else if (past < 0 && past > -1) v += 0.5 * (1 + past) * (1 + past);
      out[i] += v * amp * from;
    }
    phaseWas = phase;
    levelWas = level;
  };
}

/** One bubble of radius `mm` (van den Doel's liquid model): a short sine that rises as it nears the surface. */
function bubble(data: Float32Array, start: number, rate: number, mm: number, level: number): void {
  const r = mm / 1000, damping = 0.13 / r + 0.0072 / Math.pow(r, 1.5);
  const length = Math.min(data.length - start, Math.floor((4.5 / damping) * rate));
  const decay = Math.exp(-damping / rate), rise = (0.09 * damping) / rate;
  let phase = 0, amp = level, step = 6 / r / rate;
  const climb = step * rise, soft = rate * 0.0012;
  for (let i = 0; i < length; i += 1) {
    // Two parabolas for a sine: phase runs -1..1.
    data[start + i] += amp * 4 * phase * (1 - Math.abs(phase)) * (i < soft ? i / soft : 1);
    phase += step;
    if (phase > 1) phase -= 2;
    step += climb;
    amp *= decay;
  }
}

function speak(voice: Voice, data: Float32Array, rate: number, seed: number): void {
  const noise = noiseSource(seed);
  const some = (lo: number, hi: number) => lo + (hi - lo) * (0.5 + 0.5 * noise());
  // Each take is a slightly different animal: its size, its pitch, how its throats sit together.
  const size = some(0.94, 1.07);
  const throats = voice.throats.map((throat) => ({
    tune: some(0.95, 1.05), pitch: reader(throat.pitch), level: reader(throat.level), run: pulses(throat, rate, noise),
  }));
  const formants = voice.formants.map((f) => ({
    hz: reader(f.hz), width: f.width, level: f.level, shift: size * some(0.96, 1.04), run: resonator(rate),
  }));
  const swell = reader(SWELL), breath = reader(voice.breath), hiss = reader(voice.hiss.level), gargle = reader(voice.gargle), bubbles = reader(voice.bubbles);
  const teeth = resonator(rate);
  const source = new Float32Array(BLOCK), open = new Float32Array(BLOCK), white = new Float32Array(BLOCK), mix = new Float32Array(BLOCK);
  const [raspHz, raspDepth] = voice.rasp ?? [0, 0];
  let slap = 0, slapStep = raspHz / rate, slapDepth = raspDepth;
  const chestCut = 1 - Math.exp((-2 * Math.PI * 170) / rate), rumble = 1 - Math.exp((-2 * Math.PI * 38) / rate);
  let loud = 0, loudWas = 0, chest = 0, floor = 0, wander = 0, blocked = 0, blockPhase = 0, blockStep = 0, blockWas = 0;

  for (let at = 0; at < data.length; at += BLOCK) {
    const t = at / rate;
    source.fill(0);
    open.fill(0);
    mix.fill(0);
    // Liquid closing over the throat and being blown clear, never twice at the same pace.
    blockPhase += blockStep;
    if (blockPhase >= 1 || !blockStep) {
      blockPhase = 0;
      blockStep = (voice.gargleRate * some(0.55, 1.6) * BLOCK) / rate;
    }
    loud = swell(t);
    blocked = gargle(t) * Math.pow(Math.sin(Math.PI * blockPhase), 2);
    wander += 0.06 * (noise() - wander);
    for (const throat of throats) throat.run(source, open, throat.pitch(t) * throat.tune * (1 + 0.35 * wander), throat.level(t));

    const air = breath(t), spit = hiss(t);
    for (let i = 0; i < BLOCK; i += 1) {
      white[i] = noise();
      source[i] += white[i] * air * (0.12 + 0.9 * open[i]);
      chest += chestCut * (source[i] - chest);
      mix[i] = chest * voice.chest;
    }
    // A choked throat is a smaller one: its resonances sag with the liquid.
    for (const f of formants) f.run(source, mix, f.hz(t) * f.shift * (1 - 0.3 * blocked), f.width, f.level * 2.4);
    teeth(white, mix, voice.hiss.hz * size, 0.7, spit);

    const end = Math.min(BLOCK, data.length - at);
    for (let i = 0; i < end; i += 1) {
      const pass = 1 - 0.85 * (blockWas + ((blocked - blockWas) * i) / BLOCK);
      slap += slapStep;
      if (slap >= 1) {
        slap -= 1;
        slapStep = (raspHz * some(0.75, 1.3)) / rate;
        slapDepth = raspDepth * some(0.6, 1);
      }
      const x = mix[i] * pass * voice.drive * (1 - slapDepth * 4 * slap * (1 - slap));
      const torn = x / Math.sqrt(1 + x * x);
      floor += rumble * (torn - floor);
      data[at + i] = (torn - floor) * (loudWas + ((loud - loudWas) * i) / BLOCK);
    }
    blockWas = blocked;
    loudWas = loud;
  }

  const drained = reader(SWELL);
  for (let t = 0; t < voice.seconds - 0.12;) {
    const density = bubbles(t);
    t += density > 1 ? some(0.3, 1.7) / density : 0.05;
    if (density > 1) {
      const shape = 0.5 + 0.5 * noise();
      const mm = voice.radius[0] + (voice.radius[1] - voice.radius[0]) * shape * shape;
      bubble(data, Math.floor(t * rate), rate, mm, voice.bubbleLevel * drained(t) * Math.min(1, (voice.seconds - t) * 2.2) * some(0.25, 1));
    }
  }
  level(data, rate, voice.loudness);
}

/** Sets the loudest 0.4 s to `target` dBFS, rounds off peaks above it and closes the ends. */
function level(data: Float32Array, rate: number, target: number): void {
  const hop = Math.floor(rate * 0.05), energy: number[] = [];
  for (let at = 0; at < data.length; at += hop) {
    let sum = 0;
    for (let i = at; i < Math.min(data.length, at + hop); i += 1) sum += data[i] * data[i];
    energy.push(sum);
  }
  let loudest = 1e-9;
  for (let i = 0; i + 8 <= energy.length; i += 1) loudest = Math.max(loudest, energy.slice(i, i + 8).reduce((a, b) => a + b, 0));
  const gain = Math.pow(10, target / 20) / Math.sqrt(loudest / (hop * 8));
  const fade = rate * 0.06;
  for (let i = 0; i < data.length; i += 1) {
    const x = data[i] * gain, over = Math.abs(x) - 0.4;
    const y = over > 0 ? Math.sign(x) * (0.4 + (0.32 * over) / (0.32 + over)) : x;
    data[i] = y * Math.min(1, i / 48, (data.length - i) / fade);
  }
}

/** Fills `out` with `half` at twice its rate. */
function double(half: Float32Array, out: Float32Array): void {
  const last = half.length - 1;
  for (let i = 0; i < out.length; i += 1) {
    const j = i >> 1;
    out[i] = i & 1 && j > 0 && j + 2 <= last ? (9 * (half[j] + half[j + 1]) - half[j - 1] - half[j + 2]) / 16 : half[j];
  }
}

const death = (rank: PieceKind): Cue => (kit: SfxKit, at, { weight }) => {
  const voice = VOICES[rank];
  const take = Math.min(VARIANTS - 1, Math.floor(kit.random() * VARIANTS));
  const buffer = kit.bake(`monster-death:${rank}${take}`, voice.seconds, (data, rate) => {
    // Baked at half the rate: half the work, and a throat has nothing to say above 11 kHz.
    const half = new Float32Array(Math.ceil(data.length / 2) + 1);
    speak(voice, half, rate / 2, kit.random());
    double(half, data);
  });
  const source = kit.ctx.createBufferSource();
  source.buffer = buffer;
  // Speed also moves the rupture, so it only drifts a little; the tone of the mouth varies more.
  const speed = kit.range(0.96, 1.04) * (1.03 - 0.06 * weight);
  source.playbackRate.value = speed;
  const mouth = kit.filter("peaking", kit.range(700, 2200), 0.8);
  mouth.gain.value = kit.range(-2, 2);
  source.connect(mouth);
  source.start(at);
  return at + voice.seconds / speed;
};

/** Death voices, one per rank. */
export const MONSTER_DEATHS: Partial<Record<PieceKind, Cue>> = {
  p: (kit, at, input) => playTake(kit, "monsters/p-death", { at, rate: 1.08 - 0.16 * input.weight + kit.range(-0.04, 0.04) }) ?? death("p")(kit, at, input),
  n: (kit, at, input) => playTake(kit, "monsters/n-death", { at, rate: 1.08 - 0.16 * input.weight + kit.range(-0.04, 0.04) }) ?? death("n")(kit, at, input),
  b: (kit, at, input) => playTake(kit, "monsters/b-death", { at, rate: 1.08 - 0.16 * input.weight + kit.range(-0.04, 0.04) }) ?? death("b")(kit, at, input),
  r: (kit, at, input) => playTake(kit, "monsters/r-death", { at, rate: 1.08 - 0.16 * input.weight + kit.range(-0.04, 0.04) }) ?? death("r")(kit, at, input),
  q: (kit, at, input) => playTake(kit, "monsters/q-death", { at, rate: 1.08 - 0.16 * input.weight + kit.range(-0.04, 0.04) }) ?? death("q")(kit, at, input),
  k: (kit, at, input) => playTake(kit, "monsters/k-death", { at, rate: 1.08 - 0.16 * input.weight + kit.range(-0.04, 0.04) }) ?? death("k")(kit, at, input),
};
