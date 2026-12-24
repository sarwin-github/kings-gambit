/**
 * The synth bench every attack sound and death voice is built on. A cue is a
 * function that schedules nodes on a kit; the same cue plays live (AudioManager)
 * and offline (tools/render-sfx.mjs), so what is measured is what is heard.
 */

export interface CueInput {
  /** Seconds the visible action lasts, when the caller knows it (flight, charge, fall). */
  duration?: number;
  /** 0..1: how heavy the thing making the sound is. */
  weight: number;
}

/** Schedules the sound from `at` (context time) and returns when it has died away. */
export type Cue = (kit: SfxKit, at: number, input: CueInput) => number;

export type NoiseColour = "white" | "pink" | "brown";

/** One value, or a sweep: [from, to] over the sound, or [[seconds, value], ...]. */
export type Sweep = number | [number, number] | [number, number][];

export interface ToneSpec {
  at: number;
  /** Seconds from the start to silence. */
  length: number;
  freq: Sweep;
  gain: number;
  type?: OscillatorType;
  attack?: number;
  /** Seconds held at full level before the decay. */
  hold?: number;
  detune?: number;
  out?: AudioNode;
}

export interface NoiseSpec {
  at: number;
  length: number;
  gain: number;
  colour?: NoiseColour;
  filter?: BiquadFilterType;
  freq?: Sweep;
  q?: number;
  attack?: number;
  hold?: number;
  /** Playback speed of the noise take; low values make it grainy and dull. */
  rate?: number;
  out?: AudioNode;
}

const SILENT = 0.0001;
const NOISE_SECONDS = 4;

const baked = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

export class SfxKit {
  constructor(
    readonly ctx: BaseAudioContext,
    /** Where the cue plays into (already panned and levelled). */
    readonly out: AudioNode,
    readonly random: () => number = Math.random,
  ) {}

  /** A value between `lo` and `hi`. */
  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.random();
  }

  /** A buffer filled once per context and reused: for sample-level synthesis (throats, grains). */
  bake(key: string, seconds: number, fill: (data: Float32Array, sampleRate: number) => void): AudioBuffer {
    let store = baked.get(this.ctx);
    if (!store) baked.set(this.ctx, (store = new Map()));
    let buffer = store.get(key);
    if (!buffer) {
      buffer = this.ctx.createBuffer(1, Math.max(1, Math.ceil(seconds * this.ctx.sampleRate)), this.ctx.sampleRate);
      fill(buffer.getChannelData(0), this.ctx.sampleRate);
      store.set(key, buffer);
    }
    return buffer;
  }

  /** Follows a sweep on any audio parameter. */
  sweep(param: AudioParam, value: Sweep, at: number, length: number): void {
    if (typeof value === "number") {
      param.setValueAtTime(value, at);
      return;
    }
    const points = (Array.isArray(value[0]) ? value : [[0, value[0]], [length, value[1]]]) as [number, number][];
    param.setValueAtTime(points[0][1], at + points[0][0]);
    for (const [t, v] of points.slice(1)) {
      if (v > 0 && points[0][1] > 0) param.exponentialRampToValueAtTime(v, at + t);
      else param.linearRampToValueAtTime(v, at + t);
    }
  }

  /** A gain that rises over `attack`, holds, then dies at `length`. */
  envelope(at: number, length: number, gain: number, attack = 0.004, hold = 0, out: AudioNode = this.out): GainNode {
    const node = this.ctx.createGain();
    const top = Math.max(SILENT, gain);
    const rise = Math.min(attack, length * 0.9);
    node.gain.setValueAtTime(SILENT, at);
    node.gain.exponentialRampToValueAtTime(top, at + rise);
    if (hold > 0) node.gain.setValueAtTime(top, at + Math.min(length * 0.95, rise + hold));
    node.gain.exponentialRampToValueAtTime(SILENT, at + length);
    node.connect(out);
    return node;
  }

  tone(spec: ToneSpec): OscillatorNode {
    const osc = this.ctx.createOscillator();
    osc.type = spec.type ?? "sine";
    if (spec.detune) osc.detune.value = spec.detune;
    this.sweep(osc.frequency, spec.freq, spec.at, spec.length);
    osc.connect(this.envelope(spec.at, spec.length, spec.gain, spec.attack, spec.hold, spec.out));
    osc.start(spec.at);
    osc.stop(spec.at + spec.length + 0.02);
    return osc;
  }

  noise(spec: NoiseSpec): AudioBufferSourceNode {
    const source = this.ctx.createBufferSource();
    source.buffer = this.noiseTake(spec.colour ?? "white");
    source.loop = true;
    source.playbackRate.value = spec.rate ?? 1;
    const envelope = this.envelope(spec.at, spec.length, spec.gain, spec.attack, spec.hold, spec.out);
    if (spec.freq !== undefined || spec.filter) {
      const filter = this.ctx.createBiquadFilter();
      filter.type = spec.filter ?? "bandpass";
      filter.Q.value = spec.q ?? 0.8;
      this.sweep(filter.frequency, spec.freq ?? 1000, spec.at, spec.length);
      source.connect(filter);
      filter.connect(envelope);
    } else source.connect(envelope);
    source.start(spec.at, this.random() * (NOISE_SECONDS - 0.5));
    source.stop(spec.at + spec.length + 0.02);
    return source;
  }

  /** A struck solid: inharmonic partials [hz, gain, decay seconds]. Metal rings long, stone barely. */
  strike(at: number, partials: readonly (readonly [number, number, number])[], gain = 1, out?: AudioNode): void {
    const pitch = this.range(0.96, 1.04);
    for (const [hz, level, decay] of partials) this.tone({ at, length: decay, freq: hz * pitch, gain: gain * level, attack: 0.001, out });
  }

  /** Scattered short grains: fire crackle, gravel, sparks. `density` is grains a second. */
  grains(at: number, length: number, density: number, each: (at: number, progress: number) => void): void {
    const count = Math.min(60, Math.round(length * density));
    for (let i = 0; i < count; i += 1) {
      const progress = this.random();
      each(at + progress * length, progress);
    }
  }

  filter(type: BiquadFilterType, freq: number, q = 0.7, out: AudioNode = this.out): BiquadFilterNode {
    const node = this.ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = freq;
    node.Q.value = q;
    node.connect(out);
    return node;
  }

  /** Soft saturation: `amount` 1 is warm, 10 is torn. */
  drive(amount: number, out: AudioNode = this.out): WaveShaperNode {
    const node = this.ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i += 1) curve[i] = Math.tanh((i / 511.5 - 1) * amount) / Math.tanh(amount);
    node.curve = curve;
    node.connect(out);
    return node;
  }

  /** Echo send into a stone hall of `seconds`; connect what should ring in the room to it. */
  hall(seconds: number, level: number, out: AudioNode = this.out): AudioNode {
    const node = this.ctx.createConvolver();
    node.buffer = this.hallTake(seconds);
    const gain = this.ctx.createGain();
    gain.gain.value = level;
    node.connect(gain);
    gain.connect(out);
    return node;
  }

  /** A gain to group layers under one level. */
  group(level = 1, out: AudioNode = this.out): GainNode {
    const node = this.ctx.createGain();
    node.gain.value = level;
    node.connect(out);
    return node;
  }

  private noiseTake(colour: NoiseColour): AudioBuffer {
    return this.bake(`noise:${colour}`, NOISE_SECONDS, (data) => {
      let brown = 0, a = 0, b = 0, c = 0;
      for (let i = 0; i < data.length; i += 1) {
        const white = Math.random() * 2 - 1;
        if (colour === "white") data[i] = white;
        else if (colour === "brown") data[i] = (brown = (brown + 0.02 * white) / 1.02) * 3.5;
        else {
          a = 0.99765 * a + white * 0.099046;
          b = 0.963 * b + white * 0.2965164;
          c = 0.57 * c + white * 1.0526913;
          data[i] = (a + b + c + white * 0.1848) * 0.22;
        }
      }
    });
  }

  private hallTake(seconds: number): AudioBuffer {
    return this.bake(`hall:${seconds}`, seconds, (data) => {
      let low = 0;
      for (let i = 0; i < data.length; i += 1) {
        const t = i / data.length;
        // The room swallows its top end first.
        low += (Math.random() * 2 - 1 - low) * (0.6 - 0.5 * t);
        data[i] = low * Math.pow(1 - t, 3);
      }
    });
  }
}
