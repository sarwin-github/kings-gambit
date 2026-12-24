import { AUDIO_URLS, DEATH_CRY_URLS } from "../assets/generated";
import type { Faction, PieceKind } from "../core/types";
import { CUES, DEATH_VOICES, type AttackCue, loadCreatures } from "./sfx";
import { SfxKit } from "./sfx/kit";

type SfxName = "place" | "capture" | "check" | "fanfare";
type BedName = "ambience" | "score" | "tension";

/** How a figure's dying voice is placed in the mix. */
export interface DeathCryOptions {
  /** -1 hard left … 1 hard right — where the body is on screen. */
  pan?: number;
  /** Relative loudness (heavier figures die louder). */
  volume?: number;
  /** Playback-rate jitter so the same figure never dies twice identically. */
  rate?: number;
  /** Seconds to wait before the voice starts, so the blow lands first. */
  delay?: number;
}

/**
 * The material voice of one footfall. Drives the noise band, the body mode and
 * the ring, so the ear can tell a barefoot footsoldier from a plated guardian.
 */
export type FootstepTimbre = "scuff" | "leather" | "plate" | "regal";

/** One foot meeting the stone. */
export interface FootstepOptions {
  /** -1 hard left … 1 hard right — where the figure is on screen. */
  pan?: number;
  /** Relative loudness. */
  volume?: number;
  /** How the boot is built — see {@link FootstepTimbre}. */
  timbre?: FootstepTimbre;
  /** Seconds to wait before it sounds. */
  delay?: number;
  /** Slight per-step detune so a march never turns into a metronome. */
  jitter?: number;
}

/** Placement of one spell sound in the mix. */
export interface SpellOptions {
  /** -1 hard left … 1 hard right — where the caster or the blast is on screen. */
  pan?: number;
  /** Relative loudness. */
  volume?: number;
  /** Seconds to wait before it sounds. */
  delay?: number;
  /** How long the charge takes to reach full power (charge only). */
  duration?: number;
}

/** Placement of one attack cue (audio/sfx) in the mix. */
export interface CueOptions {
  /** -1 hard left … 1 hard right — where it happens on screen. */
  pan?: number;
  /** Relative loudness. */
  volume?: number;
  /** Seconds to wait before it sounds. */
  delay?: number;
  /** Seconds the visible action lasts (a flight, a charge). */
  duration?: number;
  /** 0..1: how heavy it is. */
  weight?: number;
}

/** Placement of one melee-strike sound in the mix. */
export interface StrikeSoundOptions {
  /** -1 hard left … 1 hard right — where the blow is on screen. */
  pan?: number;
  /** Relative loudness. */
  volume?: number;
  /** Seconds to wait before it sounds. */
  delay?: number;
  /** 0 = a light blade cutting air, 1 = a siege hammer being hauled round. */
  weight?: number;
}

/** A wooden piece being lifted from or set down on the board. */
export interface WoodTapOptions {
  /** -1 hard left … 1 hard right — where the square is on screen. */
  pan?: number;
  /** Relative loudness. */
  volume?: number;
  /** 0 = light footsoldier tick, 1 = heavy king set-down (lower, longer ring). */
  weight?: number;
  /** Softer, brighter tick used when a figure is picked up rather than placed. */
  lift?: boolean;
  /** Seconds to wait before it sounds. */
  delay?: number;
}

/** Head-room for the voices so a scream never clips over the score. */
const CRY_VOLUME = 0.85;
/** Simultaneous voices — beyond this the mix turns to mush. */
const MAX_VOICES = 3;
/** Attack cues allowed to overlap; a volley's extra hits are dropped past this. */
/**
 * The capture sample is a 1.6 s bass thud, 14 dB over everything else in a kill
 * at its own level. Each army has its own blows now, so it only sits under them.
 */
const SAMPLE_LEVEL: Partial<Record<SfxName, number>> = { capture: 0.16 };

const MAX_CUES = 18;
/**
 * The cries are generated as one-second takes, so nothing is time-stretched on
 * playback. This is only a safety net for a clip that comes back slightly long.
 */
const MAX_CRY_SECONDS = 1.15;
/** Ramp-out at the tail so a trimmed clip never clicks. */
const CRY_FADE = 0.1;

interface FootstepVoice {
  /** Overall loudness of this boot. */
  level: number;
  /** Low body mode — the weight going into the floor, in Hz. */
  body: number;
  /** Peak of the body thump. */
  weight: number;
  /** How long the thump takes to die away. */
  decay: number;
  /** Centre of the noise band — grit, cloth or steel. */
  noise: number;
  /** Sharpness of that band. */
  q: number;
  /** Level of the noise transient. */
  hiss: number;
  /** Length of the scuff in seconds. */
  scuff: number;
  /** Envelope exponent — higher is a shorter, snappier scrape. */
  grit: number;
  /** Level of the metallic afterring (0 for unarmoured feet). */
  ring: number;
  /** Pitch of that ring, in Hz. */
  ringHz: number;
}

/**
 * The four boots that walk this board. Footsoldiers scuff, the clergy creak in
 * leather, the tower guardians clank in full plate, and the crown puts a slow,
 * deep, deliberate weight through every step.
 */
const FOOTSTEP_VOICES: Record<FootstepTimbre, FootstepVoice> = {
  scuff: {
    level: 0.82,
    body: 108,
    weight: 0.2,
    decay: 0.09,
    noise: 1650,
    q: 0.8,
    hiss: 0.5,
    scuff: 0.055,
    grit: 3.2,
    ring: 0,
    ringHz: 0,
  },
  leather: {
    level: 0.9,
    body: 96,
    weight: 0.24,
    decay: 0.11,
    noise: 1180,
    q: 0.7,
    hiss: 0.42,
    scuff: 0.075,
    grit: 2.4,
    ring: 0.03,
    ringHz: 2350,
  },
  plate: {
    level: 1.12,
    body: 72,
    weight: 0.34,
    decay: 0.17,
    noise: 820,
    q: 0.55,
    hiss: 0.34,
    scuff: 0.09,
    grit: 2,
    ring: 0.09,
    ringHz: 3120,
  },
  regal: {
    level: 1.05,
    body: 62,
    weight: 0.32,
    decay: 0.2,
    noise: 940,
    q: 0.6,
    hiss: 0.3,
    scuff: 0.1,
    grit: 2.2,
    ring: 0.055,
    ringHz: 2680,
  },
};

interface Bed {
  gain: GainNode;
  source: AudioBufferSourceNode | null;
  target: number;
}

const BED_VOLUME: Record<BedName, number> = {
  ambience: 0.32,
  score: 0.34,
  tension: 0.0,
};

/**
 * Web Audio mixer: three looping beds (ambience / score / tension stem) that
 * crossfade with game intensity, plus one-shot SFX. UI blips are synthesised so
 * every hover does not cost a network asset.
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  /** Music/ambience sub-bus, ducked underneath death cries. */
  private bedBus: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  /** Per-figure death cries keyed `${faction}${kind}`, streamed on demand. */
  private voices = new Map<string, AudioBuffer>();
  private voiceLoads = new Map<string, Promise<void>>();
  private activeVoices = 0;
  private activeCues = 0;
  private cuesPrimed = false;
  private beds = new Map<BedName, Bed>();
  private noiseCache = new Map<string, AudioBuffer>();
  private muted = true;
  private volume = 1;
  private started = false;
  private loading: Promise<void> | null = null;

  get isMuted(): boolean {
    return this.muted;
  }

  /** Must be called from a user gesture (browser autoplay policy). */
  async unlock(): Promise<void> {
    if (!this.ctx) {
      const Ctor: typeof AudioContext =
        window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      // Kills stack a dozen layers. The limiter holds the peaks, and the gain
      // before it takes back the make-up level the compressor adds.
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.12;
      const trim = this.ctx.createGain();
      trim.gain.value = 0.82;
      this.master.connect(limiter);
      limiter.connect(trim);
      trim.connect(this.ctx.destination);
      this.bedBus = this.ctx.createGain();
      this.bedBus.gain.value = 1;
      this.bedBus.connect(this.master);
    }
    if (this.ctx.state === "suspended") await this.ctx.resume();
    if (!this.loading) this.loading = this.preload();
    await this.loading;
    this.startBeds();
    // Voices only matter on a capture, so they stream in behind the music
    // rather than holding up the first frame of the game.
    void this.primeDeathCries();
    void loadCreatures(this.ctx);
    this.primeCues();
  }

  /**
   * Plays every cue once into nothing, one per idle moment. The first run of a
   * cue bakes its samples and compiles its code (up to 27 ms), which would
   * otherwise land on the frame of the first kill.
   */
  private primeCues(): void {
    if (this.cuesPrimed) return;
    this.cuesPrimed = true;
    const cues = [...CUES.values()];
    const idle = (job: () => void) =>
      typeof requestIdleCallback === "function" ? requestIdleCallback(job, { timeout: 4000 }) : setTimeout(job, 60);
    const next = () => {
      const cue = cues.shift();
      const ctx = this.ctx;
      if (!cue || !ctx) return;
      try {
        cue(new SfxKit(ctx, ctx.createGain()), ctx.currentTime, { weight: 0.5 });
      } catch (error) {
        console.warn("[audio] a cue failed to warm up", error);
      }
      idle(next);
    };
    idle(next);
  }

  private async preload(): Promise<void> {
    const entries = Object.entries(AUDIO_URLS).filter(([, url]) => url.length > 0);
    await Promise.all(
      entries.map(async ([key, url]) => {
        try {
          const response = await fetch(url);
          const raw = await response.arrayBuffer();
          const ctx = this.ctx;
          if (!ctx) return;
          const buffer = await ctx.decodeAudioData(raw);
          this.buffers.set(key, buffer);
        } catch (error) {
          console.warn(`[audio] could not load "${key}"`, error);
        }
      }),
    );
  }

  private startBeds(): void {
    if (this.started || !this.ctx || !this.master) return;
    this.started = true;
    const layers: { name: BedName; key: keyof typeof AUDIO_URLS }[] = [
      { name: "ambience", key: "ambience" },
      { name: "score", key: "score" },
      { name: "tension", key: "tension" },
    ];
    for (const layer of layers) {
      const buffer = this.buffers.get(layer.key);
      const gain = this.ctx.createGain();
      gain.gain.value = BED_VOLUME[layer.name];
      gain.connect(this.bedBus ?? this.master);
      let source: AudioBufferSourceNode | null = null;
      if (buffer) {
        source = this.ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.connect(gain);
        source.start(0);
      }
      this.beds.set(layer.name, { gain, source, target: BED_VOLUME[layer.name] });
    }
  }

  /** 0 = calm, 1 = check / endgame. Crossfades the tension stem. */
  setIntensity(intensity: number): void {
    if (!this.ctx) return;
    const clamped = Math.max(0, Math.min(1, intensity));
    this.fadeBed("tension", clamped * 0.5, 1.8);
    this.fadeBed("score", 0.34 - clamped * 0.12, 1.8);
  }

  private fadeBed(name: BedName, value: number, seconds: number): void {
    const bed = this.beds.get(name);
    if (!bed || !this.ctx) return;
    bed.target = value;
    const now = this.ctx.currentTime;
    bed.gain.gain.cancelScheduledValues(now);
    bed.gain.gain.setValueAtTime(bed.gain.gain.value, now);
    bed.gain.gain.linearRampToValueAtTime(value, now + seconds);
  }

  play(name: SfxName, volume = 1): void {
    if (!this.ctx || !this.master || this.muted) return;
    const buffer = this.buffers.get(name);
    if (!buffer) return;
    const source = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    gain.gain.value = volume * (SAMPLE_LEVEL[name] ?? 1);
    source.buffer = buffer;
    source.connect(gain);
    gain.connect(this.master);
    source.start(0);
  }

  /**
   * One attack sound (audio/sfx). Returns a stop that fades it out, for a beat
   * cut short by an undo or a new game.
   */
  cue(name: AttackCue, options: CueOptions = {}): () => void {
    return this.playCue(name, options);
  }

  /** True when this army dies in its own voice rather than a human cry. */
  hasDeathVoice(army: string | undefined): army is keyof typeof DEATH_VOICES {
    return !!army && army in DEATH_VOICES;
  }

  /** The dying voice of a robot, monster or dinosaur. */
  deathVoice(army: keyof typeof DEATH_VOICES, kind: PieceKind, options: CueOptions = {}): () => void {
    if (this.activeVoices >= MAX_VOICES) return () => undefined;
    return this.playCue(`${army}/death-${kind}`, options, true);
  }

  private playCue(name: string, options: CueOptions, voice = false): () => void {
    const cue = CUES.get(name);
    if (!cue || !this.ctx || !this.master || this.muted || (!voice && this.activeCues >= MAX_CUES)) return () => undefined;
    const ctx = this.ctx;
    const bus = this.spellBus(options.pan ?? 0, 0.6);
    bus.gain.value = options.volume ?? 1;
    const at = ctx.currentTime + Math.max(0, options.delay ?? 0);
    const end = cue(new SfxKit(ctx, bus), at, { duration: options.duration, weight: options.weight ?? 0.5 });
    if (!voice) this.activeCues += 1;
    if (voice) this.activeVoices += 1;
    if (voice) this.duckBeds(0.55, Math.max(0, end - ctx.currentTime));
    let live = true;
    const release = () => {
      if (!live) return;
      live = false;
      if (!voice) this.activeCues = Math.max(0, this.activeCues - 1);
      if (voice) this.activeVoices = Math.max(0, this.activeVoices - 1);
      bus.disconnect();
    };
    const timer = setTimeout(release, Math.max(0, end - ctx.currentTime) * 1000 + 200);
    return () => {
      if (!live) return;
      clearTimeout(timer);
      const now = ctx.currentTime;
      bus.gain.setValueAtTime(bus.gain.value, now);
      bus.gain.linearRampToValueAtTime(0, now + 0.06);
      setTimeout(release, 120);
    };
  }

  /** Pulls score and ambience down for a beat so a voice cuts through. */
  private duckBeds(amount: number, seconds: number): void {
    if (!this.bedBus || !this.ctx) return;
    const now = this.ctx.currentTime;
    const gain = this.bedBus.gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(amount, now + 0.08);
    gain.linearRampToValueAtTime(1, now + 0.08 + Math.max(0.2, seconds));
  }

  /** Warms every cry in the background once the mixer is alive. */
  private async primeDeathCries(): Promise<void> {
    const factions: Faction[] = ["w", "b"];
    const kinds: PieceKind[] = ["k", "q", "b", "n", "r", "p"];
    for (const faction of factions) {
      await Promise.all(kinds.map((kind) => this.loadDeathCry(faction, kind)));
    }
  }

  private loadDeathCry(faction: Faction, kind: PieceKind): Promise<void> {
    const key = `${faction}${kind}`;
    const pending = this.voiceLoads.get(key);
    if (pending) return pending;
    const url = DEATH_CRY_URLS[faction]?.[kind];
    if (!url) return Promise.resolve();
    const job = (async () => {
      try {
        const response = await fetch(url);
        const raw = await response.arrayBuffer();
        const ctx = this.ctx;
        if (!ctx) {
          // Mixer went away mid-flight — let a later capture try again.
          this.voiceLoads.delete(key);
          return;
        }
        this.voices.set(key, await ctx.decodeAudioData(raw));
      } catch (error) {
        console.warn(`[audio] death cry "${key}" failed to load`, error);
      }
    })();
    this.voiceLoads.set(key, job);
    return job;
  }

  /**
   * The dying voice of one figure: its own recorded cry, panned to where the
   * body is on screen, pitch-jittered, with a short stone-hall tail behind it
   * and the music ducked underneath. Stays silent (and warms the clip for next
   * time) if the sample has not finished streaming in yet.
   */
  deathCry(faction: Faction, kind: PieceKind, options: DeathCryOptions = {}): void {
    if (!this.ctx || !this.master || this.muted) return;
    const buffer = this.voices.get(`${faction}${kind}`);
    if (!buffer) {
      void this.loadDeathCry(faction, kind);
      return;
    }
    if (this.activeVoices >= MAX_VOICES) return;

    const ctx = this.ctx;
    const master = this.master;
    // Played at its natural speed — the sample itself is a one-second take, so
    // the only rate change is the per-rank pitch jitter.
    const rate = options.rate ?? 1;
    const played = Math.min(MAX_CRY_SECONDS, buffer.duration / rate);
    const when = ctx.currentTime + Math.max(0, options.delay ?? 0);
    const level = CRY_VOLUME * (options.volume ?? 1);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;

    // Trim the rumble so the voice sits above the body-fall thump.
    const body = ctx.createBiquadFilter();
    body.type = "highpass";
    body.frequency.value = 165;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(level, when);
    const fade = Math.min(CRY_FADE, played * 0.4);
    gain.gain.setValueAtTime(level, when + played - fade);
    gain.gain.linearRampToValueAtTime(0.0001, when + played);

    let tail: AudioNode = gain;
    if (typeof ctx.createStereoPanner === "function") {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, options.pan ?? 0)) * 0.7;
      gain.connect(panner);
      tail = panner;
    }
    source.connect(body);
    body.connect(gain);
    tail.connect(master);

    // Cheap slap-back so the scream reads as happening in a big space.
    const echoTone = ctx.createBiquadFilter();
    echoTone.type = "lowpass";
    echoTone.frequency.value = 1900;
    const echo = ctx.createDelay(0.5);
    echo.delayTime.value = 0.13;
    const echoGain = ctx.createGain();
    echoGain.gain.value = level * 0.26;
    gain.connect(echoTone);
    echoTone.connect(echo);
    echo.connect(echoGain);
    echoGain.connect(master);

    this.activeVoices += 1;
    source.onended = () => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
    };
    source.start(when);
    source.stop(when + played + 0.02);

    this.duckBeds(0.55, played + 0.25);
  }

  /**
   * Synthesised body-fall: a low thump under a short burst of filtered noise,
   * played when a struck figure hits the stone.
   */
  bodyFall(volume = 1): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = "sine";
    thump.frequency.setValueAtTime(120, now);
    thump.frequency.exponentialRampToValueAtTime(42, now + 0.22);
    thumpGain.gain.setValueAtTime(0.34 * volume, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
    thump.connect(thumpGain);
    thumpGain.connect(this.master);
    thump.start(now);
    thump.stop(now + 0.4);

    const length = Math.floor(ctx.sampleRate * 0.25);
    const noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 2.5);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = "lowpass";
    noiseFilter.frequency.value = 900;
    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.16 * volume;
    noise.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(this.master);
    noise.start(now);
  }

  /**
   * A chess piece meeting the board: the dry click of the base on the surface
   * plus three damped wooden body modes underneath it. Heavier ranks sit lower
   * and ring a touch longer; every tap is pitch-jittered so a game never turns
   * metronomic. Fully synthesised — no asset, no latency.
   */
  woodTap(options: WoodTapOptions = {}): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx;
    const lift = options.lift === true;
    const weight = Math.max(0, Math.min(1, options.weight ?? 0.5));
    const level = 0.5 * (options.volume ?? 1) * (lift ? 0.55 : 1);
    const when = ctx.currentTime + Math.max(0, options.delay ?? 0);

    // Bus for the whole knock so panning and level happen in one place.
    const bus = ctx.createGain();
    bus.gain.value = level;
    // Wood is warm, not clicky-bright — roll the very top off the whole thing.
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = lift ? 5200 : 4200;
    bus.connect(tone);
    if (typeof ctx.createStereoPanner === "function") {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, options.pan ?? 0)) * 0.55;
      tone.connect(panner);
      panner.connect(this.master);
    } else {
      tone.connect(this.master);
    }

    // Body modes: a fundamental with two inharmonic partials, as a struck block.
    const jitter = 0.94 + Math.random() * 0.12;
    const root = (lift ? 620 : 430 - weight * 165) * jitter;
    const ring = (lift ? 0.085 : 0.13 + weight * 0.075);
    const modes: { ratio: number; gain: number; decay: number }[] = [
      { ratio: 1, gain: 1, decay: 1 },
      { ratio: 2.06, gain: 0.42, decay: 0.62 },
      { ratio: 3.41, gain: 0.19, decay: 0.38 },
    ];
    for (const mode of modes) {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      const frequency = root * mode.ratio;
      osc.frequency.setValueAtTime(frequency, when);
      // Tiny downward glide — the pitch of a knock drops as the strike settles.
      osc.frequency.exponentialRampToValueAtTime(frequency * 0.94, when + ring * mode.decay);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(mode.gain, when + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + ring * mode.decay);
      osc.connect(gain);
      gain.connect(bus);
      osc.start(when);
      osc.stop(when + ring + 0.05);
    }

    // The contact itself: a few milliseconds of filtered noise for the "tock".
    const clickLength = Math.max(1, Math.floor(ctx.sampleRate * 0.02));
    const noiseBuffer = ctx.createBuffer(1, clickLength, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < clickLength; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / clickLength, 6);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const click = ctx.createBiquadFilter();
    click.type = "bandpass";
    click.frequency.value = lift ? 2600 : 1750 - weight * 350;
    click.Q.value = 0.9;
    const clickGain = ctx.createGain();
    clickGain.gain.value = lift ? 0.5 : 0.72;
    noise.connect(click);
    click.connect(clickGain);
    clickGain.connect(bus);
    noise.start(when);

    // Only a real set-down puts weight into the table.
    if (!lift) {
      const body = ctx.createOscillator();
      const bodyGain = ctx.createGain();
      body.type = "sine";
      body.frequency.setValueAtTime(150 - weight * 45, when);
      body.frequency.exponentialRampToValueAtTime(78 - weight * 20, when + 0.1);
      bodyGain.gain.setValueAtTime(0.0001, when);
      bodyGain.gain.exponentialRampToValueAtTime(0.22 + weight * 0.2, when + 0.006);
      bodyGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.13 + weight * 0.05);
      body.connect(bodyGain);
      bodyGain.connect(bus);
      body.start(when);
      body.stop(when + 0.25);
    }
  }

  /**
   * One footfall on stone: a short low body thump for the weight, a burst of
   * band-passed noise for the grit under the sole, and — for armour — a thin
   * metallic ring of harness and plate riding on top. Fully synthesised, so a
   * whole march costs nothing to stream and lands exactly on the frame the
   * stride clock asks for.
   */
  footstep(options: FootstepOptions = {}): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx;
    const timbre = options.timbre ?? "scuff";
    const voice = FOOTSTEP_VOICES[timbre];
    const when = ctx.currentTime + Math.max(0, options.delay ?? 0);
    const jitter = 1 + (options.jitter ?? (Math.random() - 0.5) * 0.16);
    const level = 0.42 * voice.level * (options.volume ?? 1);

    const bus = ctx.createGain();
    bus.gain.value = level;
    if (typeof ctx.createStereoPanner === "function") {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, options.pan ?? 0)) * 0.6;
      bus.connect(panner);
      panner.connect(this.master);
    } else {
      bus.connect(this.master);
    }

    // Weight going through the sole into the floor.
    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = "sine";
    thump.frequency.setValueAtTime(voice.body * jitter, when);
    thump.frequency.exponentialRampToValueAtTime(voice.body * 0.55 * jitter, when + voice.decay);
    thumpGain.gain.setValueAtTime(0.0001, when);
    thumpGain.gain.exponentialRampToValueAtTime(voice.weight, when + 0.006);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, when + voice.decay);
    thump.connect(thumpGain);
    thumpGain.connect(bus);
    thump.start(when);
    thump.stop(when + voice.decay + 0.05);

    // Grit and leather: a fast noise transient shaped by the sole material.
    const length = Math.max(1, Math.floor(ctx.sampleRate * voice.scuff));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, voice.grit);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = voice.noise * jitter;
    band.Q.value = voice.q;
    const noiseGain = ctx.createGain();
    noiseGain.gain.value = voice.hiss;
    noise.connect(band);
    band.connect(noiseGain);
    noiseGain.connect(bus);
    noise.start(when);

    // Harness, mail and greaves answering the step.
    if (voice.ring > 0) {
      const ring = ctx.createOscillator();
      const ringGain = ctx.createGain();
      ring.type = "triangle";
      ring.frequency.setValueAtTime(voice.ringHz * jitter, when);
      ringGain.gain.setValueAtTime(0.0001, when);
      ringGain.gain.setValueAtTime(0.0001, when + 0.008);
      ringGain.gain.exponentialRampToValueAtTime(voice.ring, when + 0.016);
      ringGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.16);
      ring.connect(ringGain);
      ringGain.connect(bus);
      ring.start(when);
      ring.stop(when + 0.2);
    }
  }

  /**
   * Fire gathering at the head of a staff: two detuned saw voices climbing an
   * octave under a band of noise that opens as the charge builds, so the ear
   * hears the power being pulled in before the bolt leaves.
   */
  spellCharge(options: SpellOptions = {}): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx;
    const when = ctx.currentTime + Math.max(0, options.delay ?? 0);
    const span = Math.max(0.18, options.duration ?? 0.5);
    const level = 0.2 * (options.volume ?? 1);
    const bus = this.spellBus(options.pan ?? 0, 0.6);

    for (const detune of [1, 1.008, 0.5]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = detune === 0.5 ? "triangle" : "sawtooth";
      osc.frequency.setValueAtTime(96 * detune, when);
      osc.frequency.exponentialRampToValueAtTime(340 * detune, when + span);
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(level * (detune === 0.5 ? 0.7 : 1), when + span * 0.92);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + span + 0.06);
      osc.connect(gain);
      gain.connect(bus);
      osc.start(when);
      osc.stop(when + span + 0.12);
    }

    // Air being dragged into the crystal.
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer(span + 0.1, 0.35);
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.Q.value = 1.4;
    band.frequency.setValueAtTime(420, when);
    band.frequency.exponentialRampToValueAtTime(2600, when + span);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, when);
    noiseGain.gain.exponentialRampToValueAtTime(level * 1.5, when + span * 0.95);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, when + span + 0.08);
    noise.connect(band);
    band.connect(noiseGain);
    noiseGain.connect(bus);
    noise.start(when);
  }

  /** The bolt leaving the staff: a bright snap into a falling whoosh. */
  spellCast(options: SpellOptions = {}): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx;
    const when = ctx.currentTime + Math.max(0, options.delay ?? 0);
    const level = 0.42 * (options.volume ?? 1);
    const bus = this.spellBus(options.pan ?? 0, 0.7);

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer(0.42, 1.6);
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.Q.value = 0.9;
    band.frequency.setValueAtTime(3200, when);
    band.frequency.exponentialRampToValueAtTime(380, when + 0.36);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(level, when);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.4);
    noise.connect(band);
    band.connect(noiseGain);
    noiseGain.connect(bus);
    noise.start(when);

    // The kick of it leaving the hand.
    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = "sine";
    thump.frequency.setValueAtTime(220, when);
    thump.frequency.exponentialRampToValueAtTime(58, when + 0.24);
    thumpGain.gain.setValueAtTime(0.0001, when);
    thumpGain.gain.exponentialRampToValueAtTime(level * 0.7, when + 0.01);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.3);
    thump.connect(thumpGain);
    thumpGain.connect(bus);
    thump.start(when);
    thump.stop(when + 0.36);
  }

  /**
   * The bolt landing on a body: a hard crack, a low boom that drops away under
   * it, and a long crackle of fire eating what is left.
   */
  spellImpact(options: SpellOptions = {}): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx;
    const when = ctx.currentTime + Math.max(0, options.delay ?? 0);
    const level = 0.5 * (options.volume ?? 1);
    const bus = this.spellBus(options.pan ?? 0, 0.45);

    const boom = ctx.createOscillator();
    const boomGain = ctx.createGain();
    boom.type = "sine";
    boom.frequency.setValueAtTime(140, when);
    boom.frequency.exponentialRampToValueAtTime(32, when + 0.5);
    boomGain.gain.setValueAtTime(0.0001, when);
    boomGain.gain.exponentialRampToValueAtTime(level, when + 0.008);
    boomGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.6);
    boom.connect(boomGain);
    boomGain.connect(bus);
    boom.start(when);
    boom.stop(when + 0.7);

    // The crack of the shell breaking open.
    const crack = ctx.createBufferSource();
    crack.buffer = this.noiseBuffer(0.12, 5);
    const snap = ctx.createBiquadFilter();
    snap.type = "highpass";
    snap.frequency.value = 1400;
    const crackGain = ctx.createGain();
    crackGain.gain.value = level * 0.55;
    crack.connect(snap);
    snap.connect(crackGain);
    crackGain.connect(bus);
    crack.start(when);

    // Fire left burning on the stone.
    const fire = ctx.createBufferSource();
    fire.buffer = this.noiseBuffer(0.85, 1.1);
    const body = ctx.createBiquadFilter();
    body.type = "lowpass";
    body.frequency.setValueAtTime(2600, when);
    body.frequency.exponentialRampToValueAtTime(520, when + 0.8);
    const fireGain = ctx.createGain();
    fireGain.gain.setValueAtTime(0.0001, when);
    fireGain.gain.setValueAtTime(level * 0.5, when + 0.02);
    fireGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.9);
    fire.connect(body);
    body.connect(fireGain);
    fireGain.connect(bus);
    fire.start(when);
  }

  /**
   * Steel moving through air: a band of noise sweeping down as the swing comes
   * round, with a low gust under it for anything heavy enough to shift weight.
   * `weight` runs from a light blade to a two-handed siege hammer.
   */
  bladeWhoosh(options: StrikeSoundOptions = {}): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx;
    const when = ctx.currentTime + Math.max(0, options.delay ?? 0);
    const weight = Math.max(0, Math.min(1, options.weight ?? 0.5));
    const level = 0.3 * (options.volume ?? 1);
    const span = 0.22 + weight * 0.16;
    const bus = this.spellBus(options.pan ?? 0, 0.55);

    // The air being cut. A heavier weapon sweeps a lower, longer band.
    const air = ctx.createBufferSource();
    air.buffer = this.noiseBuffer(span + 0.08, 1.4);
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.Q.value = 1.1 + weight * 0.6;
    band.frequency.setValueAtTime(2600 - weight * 900, when);
    band.frequency.exponentialRampToValueAtTime(380 - weight * 180, when + span);
    const airGain = ctx.createGain();
    airGain.gain.setValueAtTime(0.0001, when);
    airGain.gain.exponentialRampToValueAtTime(level, when + span * 0.62);
    airGain.gain.exponentialRampToValueAtTime(0.0001, when + span + 0.06);
    air.connect(band);
    band.connect(airGain);
    airGain.connect(bus);
    air.start(when);

    if (weight <= 0.2) return;
    // Mass being hauled round: a short low gust trailing the swing.
    const gust = ctx.createOscillator();
    const gustGain = ctx.createGain();
    gust.type = "sine";
    gust.frequency.setValueAtTime(150 - weight * 60, when + span * 0.3);
    gust.frequency.exponentialRampToValueAtTime(62 - weight * 18, when + span);
    gustGain.gain.setValueAtTime(0.0001, when + span * 0.3);
    gustGain.gain.exponentialRampToValueAtTime(level * 0.55 * weight, when + span * 0.55);
    gustGain.gain.exponentialRampToValueAtTime(0.0001, when + span + 0.1);
    gust.connect(gustGain);
    gustGain.connect(bus);
    gust.start(when + span * 0.3);
    gust.stop(when + span + 0.16);
  }

  /**
   * A blow that goes through the body and into the floor: a sub-bass drop, the
   * crack of stone giving, and a tail of rubble settling. What the tower
   * guardians and the crown leave behind — never a footsoldier.
   */
  groundSlam(options: StrikeSoundOptions = {}): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx;
    const when = ctx.currentTime + Math.max(0, options.delay ?? 0);
    const level = 0.46 * (options.volume ?? 1);
    const bus = this.spellBus(options.pan ?? 0, 0.4);

    // The floor taking it.
    for (const [start, end, gain, span] of [
      [96, 26, 1, 0.62],
      [58, 19, 0.55, 0.9],
    ] as const) {
      const sub = ctx.createOscillator();
      const subGain = ctx.createGain();
      sub.type = "sine";
      sub.frequency.setValueAtTime(start, when);
      sub.frequency.exponentialRampToValueAtTime(end, when + span);
      subGain.gain.setValueAtTime(0.0001, when);
      subGain.gain.exponentialRampToValueAtTime(level * gain, when + 0.012);
      subGain.gain.exponentialRampToValueAtTime(0.0001, when + span);
      sub.connect(subGain);
      subGain.connect(bus);
      sub.start(when);
      sub.stop(when + span + 0.08);
    }

    // Stone splitting under the head of the weapon.
    const crack = ctx.createBufferSource();
    crack.buffer = this.noiseBuffer(0.16, 4.5);
    const shape = ctx.createBiquadFilter();
    shape.type = "bandpass";
    shape.Q.value = 0.7;
    shape.frequency.setValueAtTime(900, when);
    shape.frequency.exponentialRampToValueAtTime(240, when + 0.15);
    const crackGain = ctx.createGain();
    crackGain.gain.value = level * 0.7;
    crack.connect(shape);
    shape.connect(crackGain);
    crackGain.connect(bus);
    crack.start(when);

    // Grit and chips coming back down.
    const rubble = ctx.createBufferSource();
    rubble.buffer = this.noiseBuffer(0.55, 2.2);
    const grit = ctx.createBiquadFilter();
    grit.type = "highpass";
    grit.frequency.value = 1800;
    const rubbleGain = ctx.createGain();
    rubbleGain.gain.setValueAtTime(0.0001, when + 0.05);
    rubbleGain.gain.exponentialRampToValueAtTime(level * 0.3, when + 0.1);
    rubbleGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.6);
    rubble.connect(grit);
    grit.connect(rubbleGain);
    rubbleGain.connect(bus);
    // Not before its gain is scheduled: until then the noise plays at full level.
    rubble.start(when + 0.05);

    this.duckBeds(0.7, 0.7);
  }

  /**
   * One detonation of a kill, built in layers: a sub-bass punch felt more than
   * heard, a hard transient crack, a body of filtered noise and a tail of
   * debris - then the army's own voice on top (`timbre`): steel rings, arcane
   * fire shimmers, earth rumbles, machines spit an electric snarl.
   * `weight` 0..1 deepens and lengthens everything.
   */
  impactBoom(options: StrikeSoundOptions & { timbre?: "arcane" | "steel" | "earth" | "machine" } = {}): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx;
    const when = ctx.currentTime + Math.max(0, options.delay ?? 0);
    const weight = Math.max(0, Math.min(1, options.weight ?? 0.5));
    const level = 0.55 * (options.volume ?? 1);
    const bus = this.spellBus(options.pan ?? 0, 0.5);
    const timbre = options.timbre ?? "steel";

    // The punch: a sine dropped fast through the sub range.
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = "sine";
    sub.frequency.setValueAtTime(120 - weight * 40, when);
    sub.frequency.exponentialRampToValueAtTime(30 - weight * 8, when + 0.35 + weight * 0.3);
    subGain.gain.setValueAtTime(0.0001, when);
    subGain.gain.exponentialRampToValueAtTime(level * 1.15, when + 0.006);
    subGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.45 + weight * 0.4);
    sub.connect(subGain);
    subGain.connect(bus);
    sub.start(when);
    sub.stop(when + 0.9 + weight * 0.4);

    // The crack: a few milliseconds of bright noise, the edge of the hit.
    const crack = ctx.createBufferSource();
    crack.buffer = this.cachedNoise(0.09, 6);
    const snap = ctx.createBiquadFilter();
    snap.type = "highpass";
    snap.frequency.value = 1800 - weight * 700;
    const crackGain = ctx.createGain();
    crackGain.gain.value = level * 0.8;
    crack.connect(snap);
    snap.connect(crackGain);
    crackGain.connect(bus);
    crack.start(when);

    // The body: the air moving, a lowpassed roar closing down.
    const body = ctx.createBufferSource();
    body.buffer = this.cachedNoise(0.7, 2.2);
    const roar = ctx.createBiquadFilter();
    roar.type = "lowpass";
    roar.frequency.setValueAtTime(3200, when);
    roar.frequency.exponentialRampToValueAtTime(260, when + 0.5 + weight * 0.3);
    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(level * 0.7, when);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.6 + weight * 0.3);
    body.connect(roar);
    roar.connect(bodyGain);
    bodyGain.connect(bus);
    body.start(when + 0.004);

    // Debris coming back down.
    const grit = ctx.createBufferSource();
    grit.buffer = this.cachedNoise(0.5, 1.6);
    const sift = ctx.createBiquadFilter();
    sift.type = "bandpass";
    sift.Q.value = 0.9;
    sift.frequency.value = timbre === "earth" ? 900 : 2600;
    const gritGain = ctx.createGain();
    gritGain.gain.setValueAtTime(0.0001, when + 0.06);
    gritGain.gain.exponentialRampToValueAtTime(level * (timbre === "earth" ? 0.5 : 0.28), when + 0.12);
    gritGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.62);
    grit.connect(sift);
    sift.connect(gritGain);
    gritGain.connect(bus);
    grit.start(when + 0.06);

    // The army's own voice.
    if (timbre === "steel") {
      // Struck plate: short inharmonic partials.
      for (const [hz, gain, decay] of [[523, 0.22, 0.5], [1187, 0.14, 0.35], [2093, 0.08, 0.22]] as const) {
        const ring = ctx.createOscillator();
        const ringGain = ctx.createGain();
        ring.type = "triangle";
        ring.frequency.value = hz * (0.94 + Math.random() * 0.12);
        ringGain.gain.setValueAtTime(0.0001, when);
        ringGain.gain.exponentialRampToValueAtTime(level * gain, when + 0.004);
        ringGain.gain.exponentialRampToValueAtTime(0.0001, when + decay);
        ring.connect(ringGain);
        ringGain.connect(bus);
        ring.start(when);
        ring.stop(when + decay + 0.05);
      }
    } else if (timbre === "arcane") {
      // Fire tearing open: a bright tone swept down through a resonant band.
      const tone = ctx.createOscillator();
      const toneGain = ctx.createGain();
      tone.type = "sawtooth";
      tone.frequency.setValueAtTime(1400, when);
      tone.frequency.exponentialRampToValueAtTime(140, when + 0.45);
      const band = ctx.createBiquadFilter();
      band.type = "bandpass";
      band.Q.value = 6;
      band.frequency.setValueAtTime(2400, when);
      band.frequency.exponentialRampToValueAtTime(400, when + 0.45);
      toneGain.gain.setValueAtTime(0.0001, when);
      toneGain.gain.exponentialRampToValueAtTime(level * 0.3, when + 0.01);
      toneGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.5);
      tone.connect(band);
      band.connect(toneGain);
      toneGain.connect(bus);
      tone.start(when);
      tone.stop(when + 0.55);
    } else if (timbre === "machine") {
      // A short-circuit: a buzzing square snarl, crushed and falling.
      const zap = ctx.createOscillator();
      const zapGain = ctx.createGain();
      zap.type = "square";
      zap.frequency.setValueAtTime(220, when);
      zap.frequency.exponentialRampToValueAtTime(55, when + 0.3);
      const bite = ctx.createBiquadFilter();
      bite.type = "lowpass";
      bite.frequency.value = 2400;
      zapGain.gain.setValueAtTime(0.0001, when);
      zapGain.gain.exponentialRampToValueAtTime(level * 0.22, when + 0.005);
      zapGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.32);
      zap.connect(bite);
      bite.connect(zapGain);
      zapGain.connect(bus);
      zap.start(when);
      zap.stop(when + 0.36);
    } else {
      // The ground giving way: a second, lower drop under the first.
      const drop = ctx.createOscillator();
      const dropGain = ctx.createGain();
      drop.type = "sine";
      drop.frequency.setValueAtTime(64, when + 0.03);
      drop.frequency.exponentialRampToValueAtTime(22, when + 0.9);
      dropGain.gain.setValueAtTime(0.0001, when + 0.03);
      dropGain.gain.exponentialRampToValueAtTime(level * 0.8, when + 0.05);
      dropGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.95);
      drop.connect(dropGain);
      dropGain.connect(bus);
      drop.start(when + 0.03);
      drop.stop(when + 1);
    }

    this.duckBeds(0.55, 0.5 + weight * 0.5);
  }

  /**
   * The danger before a kill: a low pulse that quickens, over a swelling band
   * of air. Runs until the returned stop is called (the blow landing), or for
   * `duration` seconds at most.
   */
  dangerRumble(options: SpellOptions = {}): () => void {
    if (!this.ctx || !this.master || this.muted) return () => undefined;
    const ctx = this.ctx;
    const when = ctx.currentTime + Math.max(0, options.delay ?? 0);
    const span = Math.max(0.3, Math.min(3, options.duration ?? 1.5));
    const level = 0.32 * (options.volume ?? 1);
    const bus = this.spellBus(options.pan ?? 0, 0.3);
    const out = ctx.createGain();
    out.gain.value = 1;
    out.connect(bus);

    // A heartbeat: a low tone gated by a quickening LFO.
    const tone = ctx.createOscillator();
    tone.type = "sine";
    tone.frequency.setValueAtTime(48, when);
    tone.frequency.linearRampToValueAtTime(62, when + span);
    const gate = ctx.createGain();
    gate.gain.value = 0;
    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.setValueAtTime(2.2, when);
    lfo.frequency.exponentialRampToValueAtTime(7.5, when + span);
    const depth = ctx.createGain();
    depth.gain.value = 0.5;
    const bias = ctx.createConstantSource();
    bias.offset.value = 0.5;
    lfo.connect(depth);
    depth.connect(gate.gain);
    bias.connect(gate.gain);
    const toneGain = ctx.createGain();
    toneGain.gain.setValueAtTime(0.0001, when);
    toneGain.gain.exponentialRampToValueAtTime(level, when + span * 0.8);
    tone.connect(gate);
    gate.connect(toneGain);
    toneGain.connect(out);

    // Air drawn in toward the blow.
    const air = ctx.createBufferSource();
    air.buffer = this.cachedNoise(3.2, 0);
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.Q.value = 1.4;
    band.frequency.setValueAtTime(260, when);
    band.frequency.exponentialRampToValueAtTime(1500, when + span);
    const airGain = ctx.createGain();
    airGain.gain.setValueAtTime(0.0001, when);
    airGain.gain.exponentialRampToValueAtTime(level * 0.45, when + span);
    air.connect(band);
    band.connect(airGain);
    airGain.connect(out);

    const end = when + span + 0.1;
    for (const node of [tone, lfo, bias, air]) {
      node.start(when);
      node.stop(end);
    }
    let stopped = false;
    return () => {
      if (stopped || !this.ctx) return;
      stopped = true;
      const now = this.ctx.currentTime;
      out.gain.cancelScheduledValues(now);
      out.gain.setValueAtTime(out.gain.value, now);
      out.gain.linearRampToValueAtTime(0, now + 0.04);
      for (const node of [tone, lfo, bias, air]) {
        try {
          node.stop(now + 0.06);
        } catch {
          // Already stopped on its own.
        }
      }
    };
  }

  /** A few fixed noise takes, reused: the kill layers fire often and close together. */
  private cachedNoise(seconds: number, falloff: number): AudioBuffer {
    const key = `${seconds}:${falloff}`;
    let buffer = this.noiseCache.get(key);
    if (!buffer) {
      buffer = this.noiseBuffer(seconds, falloff);
      this.noiseCache.set(key, buffer);
    }
    return buffer;
  }

  /**
   * The sentence being passed: a struck bell built from inharmonic partials with
   * a slow bloom of air under it. Only the crown gets to ring this.
   */
  judgementToll(options: StrikeSoundOptions = {}): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx;
    const when = ctx.currentTime + Math.max(0, options.delay ?? 0);
    const level = 0.26 * (options.volume ?? 1);
    const bus = this.spellBus(options.pan ?? 0, 0.35);
    const root = 196;

    // A real bell is not a harmonic series — these ratios are what make it metal.
    const partials: { ratio: number; gain: number; decay: number }[] = [
      { ratio: 0.5, gain: 0.7, decay: 2.6 },
      { ratio: 1, gain: 1, decay: 2.2 },
      { ratio: 2.02, gain: 0.5, decay: 1.6 },
      { ratio: 2.98, gain: 0.28, decay: 1.1 },
      { ratio: 4.07, gain: 0.15, decay: 0.7 },
    ];
    for (const partial of partials) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = root * partial.ratio;
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(level * partial.gain, when + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + partial.decay);
      osc.connect(gain);
      gain.connect(bus);
      osc.start(when);
      osc.stop(when + partial.decay + 0.1);
    }

    // Air pulled up around the light.
    const swell = ctx.createBufferSource();
    swell.buffer = this.noiseBuffer(0.9, 0.6);
    const body = ctx.createBiquadFilter();
    body.type = "bandpass";
    body.Q.value = 0.8;
    body.frequency.setValueAtTime(520, when);
    body.frequency.exponentialRampToValueAtTime(2200, when + 0.7);
    const swellGain = ctx.createGain();
    swellGain.gain.setValueAtTime(0.0001, when);
    swellGain.gain.exponentialRampToValueAtTime(level * 0.55, when + 0.5);
    swellGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.95);
    swell.connect(body);
    body.connect(swellGain);
    swellGain.connect(bus);
    swell.start(when);

    this.duckBeds(0.6, 1.1);
  }

  /** Panned input bus shared by the spell voices. */
  private spellBus(pan: number, width: number): GainNode {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) throw new Error("mixer not started");
    const bus = ctx.createGain();
    bus.gain.value = 1;
    if (typeof ctx.createStereoPanner === "function") {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan)) * width;
      bus.connect(panner);
      panner.connect(master);
    } else {
      bus.connect(master);
    }
    return bus;
  }

  /**
   * Decaying white noise of a given length.
   *
   * @param falloff envelope exponent — 1 fades evenly, higher is a sharper burst
   */
  private noiseBuffer(seconds: number, falloff: number): AudioBuffer {
    const ctx = this.ctx;
    if (!ctx) throw new Error("mixer not started");
    const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, falloff);
    }
    return buffer;
  }

  /** Synthesised UI feedback — cheap, instant, no assets. */
  blip(kind: "hover" | "press" | "deny" = "press"): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = kind === "deny" ? 700 : 2400;

    if (kind === "hover") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(880, now);
      gain.gain.setValueAtTime(0.035, now);
    } else if (kind === "press") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(320, now);
      osc.frequency.exponentialRampToValueAtTime(180, now + 0.09);
      gain.gain.setValueAtTime(0.09, now);
    } else {
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(150, now);
      osc.frequency.exponentialRampToValueAtTime(80, now + 0.16);
      gain.gain.setValueAtTime(0.1, now);
    }
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (kind === "hover" ? 0.09 : 0.22));
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  setMuted(muted: boolean, volume = this.volume): void {
    this.volume = Math.max(0, Math.min(volume, 1));
    this.muted = muted;
    if (!this.master || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setValueAtTime(this.master.gain.value, now);
    this.master.gain.linearRampToValueAtTime(muted ? 0 : this.volume, now + 0.04);
  }

  dispose(): void {
    for (const bed of this.beds.values()) bed.source?.stop();
    this.beds.clear();
    this.voices.clear();
    this.voiceLoads.clear();
    this.activeVoices = 0;
    this.activeCues = 0;
    this.cuesPrimed = false;
    this.bedBus = null;
    void this.ctx?.close();
    this.ctx = null;
  }
}

export const audio = new AudioManager();
