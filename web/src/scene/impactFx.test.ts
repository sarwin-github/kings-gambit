import { describe, expect, it, vi } from "vitest";
import { Group, InstancedMesh, Matrix4, Sprite, Texture, Vector3 } from "three";

// The canvas-drawn maps need a DOM; the behaviour under test does not.
vi.mock("./textures", () => ({
  radialTexture: () => new Texture(),
  shockwaveTexture: () => new Texture(),
}));

const { ImpactKit, impactStyleFor } = await import("./impactFx");

const kit = (particles = 34) => new ImpactKit({ tile: 1.02, particles, bloom: false });
const blast = { at: new Vector3(0, 0.55, 0), floor: 0, dir: new Vector3(0, 0, 1) };

function liveInstances(mesh: InstancedMesh): number {
  const m = new Matrix4();
  let live = 0;
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m);
    if (Math.abs(m.determinant()) > 1e-12) live++;
  }
  return live;
}

describe("impactFx", () => {
  it("gives every army its own material", () => {
    expect(impactStyleFor("wizards")).toBe("arcane");
    expect(impactStyleFor("templars")).toBe("steel");
    expect(impactStyleFor("monsters")).toBe("earth");
    expect(impactStyleFor("robots")).toBe("machine");
    expect(impactStyleFor(undefined)).toBe("steel");
  });

  it("hit-stop slows the simulation for its wall-clock span, then snaps back", () => {
    const k = kit();
    expect(k.clock(1 / 60)).toBe(1);
    k.freeze(0.1);
    let held = 0;
    for (let frame = 0; frame < 12; frame++) if (k.clock(1 / 60) < 0.1) held++;
    // ~6 frames at 60 Hz, never the whole run.
    expect(held).toBeGreaterThanOrEqual(5);
    expect(held).toBeLessThanOrEqual(7);
    expect(k.clock(1 / 60)).toBe(1);
  });

  it("staggered booms run on the simulation clock, so a hit-stop holds them too", () => {
    const k = kit();
    const fired: number[] = [];
    k.after(0.15, () => fired.push(1));
    k.after(0.36, () => fired.push(2));
    // Frozen: wall time passes, the booms wait.
    for (let i = 0; i < 10; i++) k.update(0.035 * 0.01, 0.01);
    expect(fired).toEqual([]);
    for (let i = 0; i < 12; i++) k.update(1 / 60, 1 / 60);
    expect(fired).toEqual([1]);
    for (let i = 0; i < 14; i++) k.update(1 / 60, 1 / 60);
    expect(fired).toEqual([1, 2]);
  });

  it("a telegraph trembles and lights the condemned, and lets go on the blow", () => {
    const k = kit();
    const runtime = new Group();
    let alarm = 0;
    k.telegraph({ runtime, setAlarm: (v) => (alarm = v) }, new Vector3(1, 0, 1));
    for (let i = 0; i < 40; i++) k.update(1 / 60, 1 / 60);
    expect(alarm).toBeGreaterThan(0.4);
    expect(Math.hypot(runtime.position.x, runtime.position.z)).toBeGreaterThan(0);
    // The hall dims while it builds.
    expect(k.exposure).toBeLessThan(1);
    k.detonate({ ...blast, style: "steel", power: 1.5 });
    expect(alarm).toBe(0);
    expect(runtime.position.x).toBe(0);
    expect(runtime.position.z).toBe(0);
    // ...and the frame goes white for an instant on contact.
    expect(k.exposure).toBeGreaterThan(1);
  });

  it("a telegraph that never lands lets go on its own", () => {
    const k = kit();
    let alarm = 0;
    k.telegraph({ runtime: new Group(), setAlarm: (v) => (alarm = v) }, new Vector3());
    for (let i = 0; i < 60 * 4; i++) k.update(1 / 60, 1 / 60);
    expect(alarm).toBe(0);
  });

  it("sparks and chips fly from the pools and are all gone again within seconds", () => {
    const k = kit(60);
    const sparks = k.group.getObjectByName("impact_sparks") as InstancedMesh;
    const chips = k.group.getObjectByName("impact_chips") as InstancedMesh;
    const before = k.group.children.length;
    k.detonate({ ...blast, style: "machine", power: 2, scorch: true });
    k.update(1 / 60, 1 / 60);
    expect(liveInstances(sparks)).toBeGreaterThan(10);
    expect(liveInstances(chips)).toBeGreaterThan(3);
    // Pooled: nothing is added to the scene graph per blast.
    expect(k.group.children.length).toBe(before);
    for (let i = 0; i < 60 * 3; i++) k.update(1 / 60, 1 / 60);
    expect(liveInstances(sparks)).toBe(0);
    expect(liveInstances(chips)).toBe(0);
    // Hidden by scale, never by visibility (the shader warm-up walks visible objects).
    k.group.traverse((node) => expect(node.visible).toBe(true));
    for (const node of k.group.children) if ((node as Sprite).isSprite) expect(node.scale.x).toBe(0);
    expect(k.exposure).toBeCloseTo(1, 5);
  });

  it("a low budget throws fewer sparks than a high one", () => {
    const count = (particles: number) => {
      const k = kit(particles);
      k.detonate({ ...blast, style: "steel", power: 1 });
      k.update(1 / 60, 1 / 60);
      return liveInstances(k.group.getObjectByName("impact_sparks") as InstancedMesh);
    };
    expect(count(18)).toBeLessThan(count(60));
  });
});
