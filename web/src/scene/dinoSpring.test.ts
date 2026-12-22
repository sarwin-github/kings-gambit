import { describe, expect, it } from "vitest";
import * as T from "three";
import { DinoSpring } from "./dinoSpring";

function rig(names = ["Tail1", "Tail2", "Tail3", "Tail4", "Tail5", "Tail6", "Tail7", "Neck1", "Neck2", "Neck3"]) {
  const root = new T.Group();
  const hips = new T.Bone();
  hips.name = "Hips";
  root.add(hips);
  let parent: T.Object3D = hips;
  for (const name of names) {
    const b = new T.Bone();
    b.name = name;
    parent.add(b);
    parent = name === "Tail7" ? hips : b;
  }
  root.updateMatrixWorld(true);
  return root;
}

const step = (root: T.Object3D, spring: DinoSpring, frames: number, move: (f: number) => void) => {
  for (let f = 0; f < frames; f++) {
    move(f);
    root.updateMatrixWorld(true);
    spring.update(1 / 60);
  }
};

describe("DinoSpring", () => {
  it("attaches only to rigs with the dinosaur tail and neck", () => {
    expect(DinoSpring.attach(rig())).not.toBeNull();
    expect(DinoSpring.attach(rig(["Tail1", "Tail2"]))).toBeNull();
    expect(DinoSpring.attach(new T.Group())).toBeNull();
  });

  it("sleeps while the piece stands still", () => {
    const root = rig(), spring = DinoSpring.attach(root)!;
    step(root, spring, 30, () => {});
    expect(spring.active).toBe(false);
    expect(root.getObjectByName("Tail7")!.rotation.y).toBe(0);
  });

  it("swings the tail out of a turn, tip later and further than the base, then settles", () => {
    const root = rig(), spring = DinoSpring.attach(root)!;
    step(root, spring, 2, () => {});
    let peak1 = 0, peak7 = 0, at1 = 0, at7 = 0;
    for (let f = 0; f < 40; f++) {
      if (f < 12) root.rotation.y += .12; // a quick turn toward +x
      root.updateMatrixWorld(true);
      spring.update(1 / 60);
      const a = Math.abs(spring.offset("Tail1").y), b = Math.abs(spring.offset("Tail7").y);
      if (a > peak1) { peak1 = a; at1 = f; }
      if (b > peak7) { peak7 = b; at7 = f; }
    }
    expect(spring.offset("Tail7").y === 0 || spring.active).toBe(true);
    expect(peak7).toBeGreaterThan(peak1 * 1.5);
    expect(peak7).toBeGreaterThan(.03);
    expect(peak7).toBeLessThanOrEqual(.3);
    expect(at7).toBeGreaterThanOrEqual(at1);
    // Turning toward +x leaves the tail behind: a negative yaw offset on it.
    step(root, spring, 1, () => {});
    step(root, spring, 240, () => {});
    expect(spring.active).toBe(false);
    expect(Math.abs(root.getObjectByName("Tail7")!.rotation.y)).toBeLessThan(1e-6);
  });

  it("lags a sideways start and stop, and the tip whips past the rest", () => {
    const root = rig(), spring = DinoSpring.attach(root)!;
    step(root, spring, 2, () => {});
    const ys: number[] = [];
    for (let f = 0; f < 90; f++) {
      if (f < 30) root.position.x += .05 * Math.sin((Math.PI * f) / 30); // speed up, then brake
      root.updateMatrixWorld(true);
      spring.update(1 / 60);
      ys.push(spring.offset("Tail7").y);
    }
    expect(Math.max(...ys)).toBeGreaterThan(.01);
    expect(Math.min(...ys)).toBeLessThan(-.01);
  });

  it("never piles offsets onto a bone the mixer does not write", () => {
    const root = rig(), spring = DinoSpring.attach(root)!;
    const tail = root.getObjectByName("Tail5")!;
    step(root, spring, 2, () => {});
    // Nobody resets the bone between frames here, so the spring's undo must keep it equal to its offset.
    step(root, spring, 20, () => { root.rotation.y += .1; });
    expect(tail.rotation.y).toBeCloseTo(spring.offset("Tail5").y, 6);
    step(root, spring, 300, () => {});
    expect(Math.abs(tail.rotation.y)).toBeLessThan(1e-6);
  });

  it("treats a snap of a square or more in one frame as a placement, not motion", () => {
    const root = rig(), spring = DinoSpring.attach(root)!;
    step(root, spring, 2, () => {});
    root.position.x += 1; // two board squares in one frame (replay seek)
    root.updateMatrixWorld(true);
    spring.update(1 / 60);
    step(root, spring, 5, () => {});
    expect(spring.active).toBe(false);
    expect(Math.abs(spring.offset("Tail7").y)).toBe(0);
  });

  it("does not react to a teleport, and dispose leaves the bones clean", () => {
    const root = rig(), spring = DinoSpring.attach(root)!;
    step(root, spring, 2, () => {});
    root.position.set(20, 0, 0);
    root.updateMatrixWorld(true);
    spring.update(1 / 60);
    expect(spring.active).toBe(false);
    step(root, spring, 10, () => { root.rotation.y += .1; });
    spring.dispose();
    expect(root.getObjectByName("Tail7")!.rotation.y).toBeCloseTo(0, 6);
    expect(() => spring.update(1 / 60)).not.toThrow();
  });
});
