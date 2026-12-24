/**
 * The recorded side of the dinosaurs and monsters: roars, snarls and death cries
 * cut from real animals (tools/bake-creatures.mjs), all in one sprite. A cue asks
 * for a take and falls back to its synthesised voice while the sprite is missing.
 */
import { CREATURE_TAKES, type CreatureTake } from "./creatureTakes";
import type { SfxKit } from "./kit";

let sprite: AudioBuffer | null = null;
let loading: Promise<void> | null = null;

/** Fetches the sprite once. A failure is only logged: the synthesised voices still play. */
export function loadCreatures(ctx: BaseAudioContext): Promise<void> {
  loading ??= (async () => {
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}audio/creatures.mp3`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      sprite = await ctx.decodeAudioData(await response.arrayBuffer());
    } catch (error) {
      loading = null;
      console.warn("[audio] creature voices failed to load", error);
    }
  })();
  return loading;
}

/** Swaps the sprite by hand (tests). */
export function setCreatures(buffer: AudioBuffer | null): void {
  sprite = buffer;
}

export interface TakeOptions {
  at: number;
  gain?: number;
  /** Playback speed: below 1 is a bigger, slower animal. */
  rate?: number;
  /** Cut the voice after this many seconds; it lets go over `release`. */
  length?: number;
  release?: number;
  out?: AudioNode;
}

/** Plays one recorded voice and returns when it has died away, or null when the sprite is not there. */
export function playTake(kit: SfxKit, name: CreatureTake, { at, gain = 1, rate = 1, length, release = 0.18, out = kit.out }: TakeOptions): number | null {
  if (!sprite) return null;
  const [from, seconds] = CREATURE_TAKES[name];
  const natural = seconds / rate, cut = length !== undefined && length + release < natural;
  const end = at + (cut ? length + release : natural);
  const source = kit.ctx.createBufferSource(), level = kit.ctx.createGain();
  source.buffer = sprite;
  source.playbackRate.value = rate;
  level.gain.setValueAtTime(gain, at);
  if (cut) {
    level.gain.setValueAtTime(gain, at + length);
    level.gain.linearRampToValueAtTime(0, end);
  }
  source.connect(level);
  level.connect(out);
  source.start(at, from, seconds);
  source.stop(end + 0.02);
  return end;
}
