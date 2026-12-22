import { describe, expect, it } from "vitest";
import { ROAR_FIRST_MIN_S, ROAR_MAX_S, ROAR_MIN_S, RoarScheduler } from "./roarScheduler";

/** Small deterministic generator for the tests. */
const lcg = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

describe("RoarScheduler", () => {
  it("waits a random 8-20 s between roars, and the first wait is random and never immediate", () => {
    const rng = lcg(7);
    const firsts = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const s = new RoarScheduler(5.2, rng);
      expect(s.untilNext).toBeGreaterThanOrEqual(ROAR_FIRST_MIN_S);
      expect(s.untilNext).toBeLessThanOrEqual(ROAR_MAX_S);
      firsts.add(Math.round(s.untilNext));
      const gap = s.interval();
      expect(gap).toBeGreaterThanOrEqual(ROAR_MIN_S);
      expect(gap).toBeLessThanOrEqual(ROAR_MAX_S);
    }
    expect(firsts.size).toBeGreaterThan(10); // spread out, not in sync
  });

  it("starts while idle, ends a fade before the clip does, then waits a fresh interval", () => {
    const s = new RoarScheduler(5.2, lcg(3));
    const dt = 1 / 60;
    let t = 0, started = -1, ended = -1;
    while (t < 60 && ended < 0) {
      const e = s.tick(dt, true);
      if (e === "start") started = t;
      if (e === "end") ended = t;
      t += dt;
    }
    expect(started).toBeGreaterThanOrEqual(ROAR_FIRST_MIN_S - dt);
    expect(ended - started).toBeCloseTo(5.2 - .3, 1);
    expect(s.roaring).toBe(false);
    expect(s.untilNext).toBeGreaterThanOrEqual(ROAR_MIN_S);
    expect(s.untilNext).toBeLessThanOrEqual(ROAR_MAX_S);
  });

  it("cancels mid-roar when the piece moves or the clip is stopped, and holds its clock while busy", () => {
    const s = new RoarScheduler(5.2, () => 0); // first wait = 3 s
    for (let i = 0; i < 200 && !s.roaring; i++) s.tick(1 / 60, true);
    expect(s.roaring).toBe(true);
    expect(s.tick(1 / 60, false)).toBe("cancel");
    expect(s.roaring).toBe(false);
    // Busy for a long while: no roar fires, and it waits at least the first gap once idle again.
    for (let i = 0; i < 2000; i++) expect(s.tick(1 / 60, false)).toBeNull();
    expect(s.untilNext).toBeGreaterThanOrEqual(ROAR_FIRST_MIN_S);
    const t = new RoarScheduler(5.2, () => 0);
    for (let i = 0; i < 200 && !t.roaring; i++) t.tick(1 / 60, true);
    expect(t.tick(1 / 60, true, false)).toBe("cancel");
  });
});
