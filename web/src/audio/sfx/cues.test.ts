import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CUES, DEATH_VOICES } from ".";
import { setCreatures } from "./creatures";
import { CREATURE_TAKES } from "./creatureTakes";
import { SfxKit, type Cue, type CueInput } from "./kit";

/**
 * Plays every cue into a Web Audio stand-in that records what was scheduled and
 * complains wherever a real browser would throw, click or stay silent. It says
 * nothing about how a cue sounds: tools/render-sfx.mjs and sound-lab.html do.
 */

const RATE = 48000;
const NOW = 3;
/** Later than the context clock, so a cue that schedules from "now" is caught. */
const AT = 3.25;
const MAX_NODES = 90;
const MAX_SAMPLE = 1.2;
/** The kit's shared pink noise peaks between 1.4 and 2.1; that is the kit's level, not a cue's mistake. */
const MAX_NOISE_SAMPLE = 2.5;
const SEEDS = [1, 2, 3, 4];
const WEIGHTS = [0, 0.5, 1];
const DURATIONS = [undefined, 0.3, 2];
const RANKS = ["p", "n", "b", "r", "q", "k"];

/** What one play did. Starts afresh for each run; the baked buffers outlive it. */
interface Run {
  nodes: FakeNode[];
  problems: Set<string>;
}

class FakeParam {
  private events: { time: number; value: number }[] = [];
  private curves: { from: number; to: number }[] = [];

  constructor(private readonly run: Run, private readonly name: string, private current: number) {}

  get value(): number {
    return this.current;
  }

  set value(value: number) {
    this.finite("value", value);
    this.current = value;
  }

  setValueAtTime(value: number, time: number): this {
    return this.schedule("setValueAtTime", value, time);
  }

  linearRampToValueAtTime(value: number, time: number): this {
    return this.schedule("linearRampToValueAtTime", value, time);
  }

  exponentialRampToValueAtTime(value: number, time: number): this {
    if (value <= 0) this.run.problems.add(`${this.name}: exponential ramp to ${value}`);
    const before = this.events.filter((event) => event.time <= time).pop()?.value ?? this.current;
    if (before <= 0) this.run.problems.add(`${this.name}: exponential ramp starting from ${before} (it jumps instead of ramping)`);
    return this.schedule("exponentialRampToValueAtTime", value, time);
  }

  setTargetAtTime(value: number, time: number, constant: number): this {
    this.finite("setTargetAtTime constant", constant);
    if (constant < 0) this.run.problems.add(`${this.name}: negative time constant`);
    return this.schedule("setTargetAtTime", value, time);
  }

  setValueCurveAtTime(values: Iterable<number>, time: number, length: number): this {
    const curve = [...values];
    this.finite("setValueCurveAtTime length", length);
    if (curve.length < 2 || !(length > 0)) this.run.problems.add(`${this.name}: a value curve needs two points and a length`);
    for (const value of curve) this.finite("setValueCurveAtTime", value);
    if (this.events.some((event) => event.time > time && event.time < time + length)) {
      this.run.problems.add(`${this.name}: value curve overlaps other automation (browsers throw)`);
    }
    this.schedule("setValueCurveAtTime", curve[curve.length - 1] ?? 0, time);
    this.curves.push({ from: time, to: time + length });
    return this;
  }

  cancelScheduledValues(time: number): this {
    this.finite("cancelScheduledValues", time);
    this.events = this.events.filter((event) => event.time < time);
    this.curves = this.curves.filter((curve) => curve.from < time);
    return this;
  }

  cancelAndHoldAtTime(time: number): this {
    return this.cancelScheduledValues(time);
  }

  private schedule(call: string, value: number, time: number): this {
    this.finite(call, value);
    this.finite(`${call} time`, time);
    if (time < AT - 1e-6) this.run.problems.add(`${this.name}: ${call} ${(AT - time).toFixed(3)}s before the cue starts`);
    if (this.curves.some((curve) => time > curve.from && time < curve.to)) {
      this.run.problems.add(`${this.name}: ${call} inside a value curve (browsers throw)`);
    }
    this.events.push({ time, value });
    this.events.sort((a, b) => a.time - b.time);
    return this;
  }

  private finite(call: string, value: number): void {
    if (!Number.isFinite(value)) this.run.problems.add(`${this.name}: ${call} got ${value}`);
  }
}

class FakeNode {
  readonly outputs: unknown[] = [];

  constructor(readonly run: Run, readonly kind: string, params: Record<string, number> = {}) {
    run.nodes.push(this);
    for (const [name, value] of Object.entries(params)) {
      // Read-only like the real thing: `node.gain = 1` is a mistake.
      Object.defineProperty(this, name, { value: new FakeParam(run, `${kind}.${name}`, value), enumerable: true });
    }
  }

  connect<T>(target: T): T {
    if (!target) this.run.problems.add(`${this.kind} connected to ${target}`);
    if (target === DESTINATION) this.run.problems.add(`${this.kind} plays straight to the speakers, past the cue's volume and pan`);
    this.outputs.push(target);
    return target;
  }

  disconnect(): void {
    this.outputs.length = 0;
  }
}

class FakeSource extends FakeNode {
  buffer: FakeBuffer | null = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  type = "sine";
  onended: (() => void) | null = null;
  private startedAt: number | null = null;
  private stoppedAt: number | null = null;

  start(when = 0, offset = 0, length?: number): void {
    if (this.startedAt !== null) this.run.problems.add(`${this.kind} started twice`);
    if (![when, offset, length ?? 0].every((v) => Number.isFinite(v) && v >= 0)) {
      this.run.problems.add(`${this.kind}: start(${when}, ${offset}, ${length})`);
    }
    if (when < AT - 1e-6) this.run.problems.add(`${this.kind} starts ${(AT - when).toFixed(3)}s before the cue`);
    this.startedAt = when;
    if (length !== undefined) this.stoppedAt = when + length;
  }

  stop(when = 0): void {
    if (this.startedAt === null) this.run.problems.add(`${this.kind} stopped before it was started`);
    if (!Number.isFinite(when) || when < 0) this.run.problems.add(`${this.kind}: stop(${when})`);
    else if (when <= (this.startedAt ?? 0)) this.run.problems.add(`${this.kind} stops before it starts`);
    this.stoppedAt = when;
  }

  setPeriodicWave(): void {
    this.type = "custom";
  }

  /** Called when the cue has returned. */
  check(): void {
    const { problems } = this.run;
    if (this.startedAt === null) problems.add(`${this.kind} never started`);
    else if (this.kind === "bufferSource" && !this.buffer) problems.add("bufferSource has no buffer");
    // A take that does not loop ends by itself.
    else if (this.stoppedAt === null && (this.kind !== "bufferSource" || this.loop)) problems.add(`${this.kind} never stopped`);
  }
}

class FakeBuffer {
  private readonly channels: Float32Array[];
  readonly duration: number;
  bakeKey: string | null = null;

  constructor(readonly numberOfChannels: number, readonly length: number, readonly sampleRate: number) {
    if (!(Number.isInteger(length) && length > 0)) throw new Error(`createBuffer with length ${length}`);
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
    this.duration = length / sampleRate;
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel];
  }

  copyToChannel(source: Float32Array, channel: number, offset = 0): void {
    this.channels[channel].set(source, offset);
  }

  /** The first sample a speaker should not be given, if any. */
  fault(): string | null {
    const limit = this.bakeKey?.startsWith("noise:") ? MAX_NOISE_SAMPLE : MAX_SAMPLE;
    for (const data of this.channels) {
      for (let i = 0; i < data.length; i += 1) {
        // Written so NaN fails too.
        if (!(Math.abs(data[i]) <= limit)) return `sample ${i} of ${data.length} is ${data[i]}`;
      }
    }
    return null;
  }
}

const DESTINATION = { kind: "destination" };

class FakeContext {
  run: Run = { nodes: [], problems: new Set() };
  readonly currentTime = NOW;
  readonly sampleRate = RATE;
  readonly destination = DESTINATION;
  readonly state = "running";
  private fresh: FakeBuffer[] = [];

  createBuffer(channels: number, length: number, sampleRate: number): FakeBuffer {
    const buffer = new FakeBuffer(channels, length, sampleRate);
    this.fresh.push(buffer);
    return buffer;
  }

  /** Reads through the buffers made since the last call. */
  checkBuffers(): void {
    for (const buffer of this.fresh.splice(0)) {
      const fault = buffer.fault();
      if (fault) this.run.problems.add(`${buffer.bakeKey ? `bake "${buffer.bakeKey}"` : "buffer"}: ${fault}`);
    }
  }

  createOscillator() { return new FakeSource(this.run, "oscillator", { frequency: 440, detune: 0 }); }
  createBufferSource() { return new FakeSource(this.run, "bufferSource", { playbackRate: 1, detune: 0 }); }
  createConstantSource() { return new FakeSource(this.run, "constantSource", { offset: 1 }); }
  createGain() { return new FakeNode(this.run, "gain", { gain: 1 }); }
  createBiquadFilter() { return new FakeNode(this.run, "biquadFilter", { frequency: 350, Q: 1, gain: 0, detune: 0 }); }
  createDelay() { return new FakeNode(this.run, "delay", { delayTime: 0 }); }
  createStereoPanner() { return new FakeNode(this.run, "stereoPanner", { pan: 0 }); }
  createDynamicsCompressor() {
    return new FakeNode(this.run, "compressor", { threshold: -24, knee: 30, ratio: 12, attack: 0.003, release: 0.25 });
  }
  createConvolver() { return new FakeNode(this.run, "convolver"); }
  createWaveShaper() { return new FakeNode(this.run, "waveShaper"); }
  createIIRFilter() { return new FakeNode(this.run, "iirFilter"); }
  createChannelSplitter() { return new FakeNode(this.run, "splitter"); }
  createChannelMerger() { return new FakeNode(this.run, "merger"); }
  createPeriodicWave() { return {}; }
}

/** Who filled each bake key: two cues sharing a key by accident would play each other's sound. */
const bakes = new Map<string, { fill: string; seconds: number; owner: string }>();

class WatchedKit extends SfxKit {
  constructor(private readonly fake: FakeContext, private readonly owner: string, random: () => number) {
    super(fake as unknown as BaseAudioContext, new FakeNode({ nodes: [], problems: new Set() }, "out") as unknown as AudioNode, random);
  }

  override bake(key: string, seconds: number, fill: (data: Float32Array, sampleRate: number) => void): AudioBuffer {
    const known = bakes.get(key);
    if (!known) bakes.set(key, { fill: fill.toString(), seconds, owner: this.owner });
    else if (known.fill !== fill.toString() || known.seconds !== seconds) {
      this.fake.run.problems.add(`bake key "${key}" already holds a different sound from ${known.owner}`);
    }
    const buffer = super.bake(key, seconds, fill);
    (buffer as unknown as FakeBuffer).bakeKey = key;
    return buffer;
  }
}

/** Mulberry32: the same dice for the same seed, so a failure repeats. */
function dice(seed: number): () => number {
  let a = seed * 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// One context for the whole file, as in the game, so each bake runs once.
const context = new FakeContext();

function play(cue: Cue, input: CueInput, seed: number, owner: string): string[] {
  const run: Run = { nodes: [], problems: new Set() };
  context.run = run;
  const random = dice(seed);
  Math.random = random;
  try {
    const end = cue(new WatchedKit(context, owner, random), AT, input);
    if (!Number.isFinite(end)) run.problems.add(`returned ${end} as its end time`);
    else if (end <= AT) run.problems.add(`returned an end ${(AT - end).toFixed(3)}s before its start`);
    else for (const node of run.nodes) if (node instanceof FakeSource) node.check();
  } catch (error) {
    run.problems.add(`threw ${error}`);
  }
  if (run.nodes.length > MAX_NODES) run.problems.add(`${run.nodes.length} nodes (limit ${MAX_NODES})`);
  if (!run.nodes.some((node) => node instanceof FakeSource)) run.problems.add("made no sound at all");
  context.checkBuffers();
  return [...run.problems];
}

const VOICE_FILES: Record<string, string> = { robots: "robotVoices.ts", monsters: "monsterVoices.ts", dinosaurs: "dinoVoices.ts" };

function ownerFile(name: string): string {
  const [army, cue] = name.split("/");
  return cue.startsWith("death-") ? VOICE_FILES[army] ?? `the ${army} death voices` : `${army}.ts`;
}

const originalRandom = Math.random;
beforeAll(() => bakes.clear());
afterAll(() => { Math.random = originalRandom; });

/** The recorded voices' sprite, silent but as long as the real one. */
const recordings = new FakeBuffer(1, Math.ceil((Math.max(...Object.values(CREATURE_TAKES).map(([at, length]) => at + length)) + 0.1) * 1000), 1000);
afterEach(() => setCreatures(null));

describe.each([...CUES].map(([name, cue]) => ({ name, cue, file: ownerFile(name) })))("$name ($file)", ({ name, cue, file }) => {
  // The creatures play recordings, or a synthesised voice while those are missing.
  it.each(/^(dinosaurs|monsters)\//.test(name) ? ["with recordings", "without recordings"] : ["on its own"])("schedules a clean, finite sound %s", (mode) => {
    if (mode === "with recordings") setCreatures(recordings as unknown as AudioBuffer);
    // Grouped by problem: one mistake shows once, with the first settings that hit it.
    const found = new Map<string, string>();
    for (const seed of SEEDS) for (const weight of WEIGHTS) for (const duration of DURATIONS) {
      for (const problem of play(cue, { weight, duration }, seed, file)) {
        const kind = problem.replace(/-?\d+(\.\d+)?/g, "#");
        if (!found.has(kind)) found.set(kind, `${file} ${name}: ${problem} [weight ${weight}, duration ${duration}, seed ${seed}]`);
      }
    }
    expect([...found.values()]).toEqual([]);
  });
});

describe.each(Object.entries(DEATH_VOICES))("%s death voices", (army, voices) => {
  it("cover every rank", () => {
    const missing = RANKS.filter((rank) => typeof (voices as Record<string, unknown>)[rank] !== "function");
    expect(missing, `${VOICE_FILES[army] ?? army} has no voice for these ranks`).toEqual([]);
  });
});

describe("the recorded voices", () => {
  it("do not overlap in the sprite", () => {
    const spans = Object.values(CREATURE_TAKES).map(([at, length]) => [at, at + length]).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < spans.length; i += 1) expect(spans[i][0]).toBeGreaterThan(spans[i - 1][1]);
  });

  it("carry every creature's death and attack voice", () => {
    for (const rank of RANKS) {
      expect(CREATURE_TAKES).toHaveProperty([`dinosaurs/${rank}-death`]);
      expect(CREATURE_TAKES).toHaveProperty([`dinosaurs/${rank}-roar`]);
      expect(CREATURE_TAKES).toHaveProperty([`monsters/${rank}-death`]);
      expect(CREATURE_TAKES).toHaveProperty([`monsters/${rank}-cry`]);
    }
  });
});

describe("the stand-in", () => {
  const problems = (cue: Cue) => play(cue, { weight: 0.5 }, 1, "self-check").join("\n");

  it("passes a sound built from every tool in the kit", () => {
    expect(problems((kit, at) => {
      const room = kit.hall(0.3, 0.2);
      kit.tone({ at, length: 0.3, freq: [400, 100], gain: 0.5, out: room });
      for (const colour of ["white", "pink", "brown"] as const) {
        kit.noise({ at, length: 0.4, gain: 0.3, colour, filter: "lowpass", freq: [[0, 200], [0.2, 900], [0.4, 100]], hold: 0.1, out: kit.drive(3) });
      }
      kit.strike(at, [[800, 0.4, 0.2], [1310, 0.2, 0.1]], 1, kit.filter("highpass", 200, 0.7, kit.group(0.5)));
      kit.grains(at, 0.4, 20, (when) => { kit.noise({ at: when, length: 0.03, gain: 0.1 }); });
      return at + 0.5;
    })).toBe("");
  });

  it.each<[string, Cue, RegExp]>([
    ["a throw", () => { throw new Error("boom"); }, /threw Error: boom/],
    ["a bad end time", (kit, at) => { kit.tone({ at, length: 0.1, freq: 200, gain: 1 }); return NaN; }, /returned NaN/],
    ["an end before the start", (kit, at) => { kit.tone({ at, length: 0.1, freq: 200, gain: 1 }); return at - 1; }, /before its start/],
    ["a ramp to zero", (kit, at) => { kit.group().gain.exponentialRampToValueAtTime(0, at + 1); return at + 1; }, /exponential ramp to 0/],
    ["a ramp from zero", (kit, at) => { kit.group(0).gain.exponentialRampToValueAtTime(1, at + 1); return at + 1; }, /starting from 0/],
    ["a pitch that is not a number", (kit, at) => { kit.tone({ at, length: 0.1, freq: NaN, gain: 1 }); return at + 1; }, /frequency: setValueAtTime got NaN/],
    ["sound before the cue", (kit, at) => { kit.tone({ at: at - 0.1, length: 0.5, freq: 200, gain: 1 }); return at + 1; }, /starts 0\.100s before the cue/],
    ["a source left running", (kit, at) => { kit.ctx.createOscillator().start(at); return at + 1; }, /never stopped/],
    ["playing past the mixer", (kit, at) => { kit.group(1, kit.ctx.destination); return at + 1; }, /straight to the speakers/],
    ["too many nodes", (kit, at) => { for (let i = 0; i < 50; i += 1) kit.tone({ at, length: 0.1, freq: 200, gain: 0.1 }); return at + 1; }, /100 nodes/],
    ["silence", (_kit, at) => at + 1, /no sound at all/],
    ["an overloud bake", (kit, at) => { kit.bake("self:loud", 0.01, (data) => data.fill(1.5)); return at + 1; }, /bake "self:loud": sample 0 .* is 1\.5/],
    ["a broken bake", (kit, at) => { kit.bake("self:nan", 0.01, (data) => { data[7] = NaN; }); return at + 1; }, /bake "self:nan": sample 7 .* is NaN/],
    ["two sounds under one bake key", (kit, at) => {
      kit.bake("self:twice", 0.01, (data) => data.fill(0.1));
      kit.bake("self:twice", 0.01, (data) => data.fill(0.2));
      return at + 1;
    }, /already holds a different sound/],
  ])("catches %s", (_name, cue, message) => {
    expect(problems(cue)).toMatch(message);
  });
});
