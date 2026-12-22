/**
 * When a royal dinosaur roars. Each piece owns one: it waits a random 8-20 s
 * (the first wait is random too, so pieces built together never roar in sync),
 * plays the roar only while the piece stands idle, and drops it the moment the
 * piece is asked to do anything else.
 *
 * Pure logic (no three.js): PieceView maps the events onto its mixer.
 *  - "start": crossfade the roar in over the idle;
 *  - "end": the roar is about to finish, crossfade back to the idle;
 *  - "cancel": the piece stopped being idle mid-roar (its new clip has already
 *    faded the roar out), so only the clock is reset.
 * Randomness comes from Math.random like the rest of the idle variation in
 * pieces.ts; tests pass their own generator.
 */
export const ROAR_MIN_S = 8;
export const ROAR_MAX_S = 20;
/** The first roar never comes sooner than this, so a rebuild (undo, replay seek) is quiet. */
export const ROAR_FIRST_MIN_S = 3;
export const ROAR_FADE_S = .3;

export type RoarEvent = "start" | "end" | "cancel" | null;

export class RoarScheduler {
  private wait: number;
  private left = 0;

  /** @param length playing length of the roar clip (s) */
  constructor(private readonly length: number, private readonly rng: () => number = Math.random) {
    this.wait = ROAR_FIRST_MIN_S + rng() * (ROAR_MAX_S - ROAR_FIRST_MIN_S);
  }

  get roaring(): boolean {
    return this.left > 0;
  }

  /** Seconds until the next roar (while waiting). */
  get untilNext(): number {
    return this.wait;
  }

  /** A fresh random wait between roars. */
  interval(): number {
    return ROAR_MIN_S + this.rng() * (ROAR_MAX_S - ROAR_MIN_S);
  }

  /**
   * Advance by dt seconds. `idle` is true while the piece stands in its idle
   * loop and nothing else wants it; `playing` is whether the roar clip is
   * still running (false if something else stopped it).
   */
  tick(dt: number, idle: boolean, playing = true): RoarEvent {
    if (this.left > 0) {
      if (!idle || !playing) {
        this.left = 0;
        this.wait = this.interval();
        return "cancel";
      }
      this.left -= dt;
      if (this.left <= ROAR_FADE_S) {
        this.left = 0;
        this.wait = this.interval();
        return "end";
      }
      return null;
    }
    // The clock only runs while the piece stands idle; after a move it waits a beat.
    if (!idle) {
      this.wait = Math.max(this.wait, ROAR_FIRST_MIN_S);
      return null;
    }
    this.wait -= dt;
    if (this.wait > 0) return null;
    this.left = this.length;
    return "start";
  }
}
