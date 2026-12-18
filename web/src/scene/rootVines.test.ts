import { expect, it, vi } from "vitest";
import { BufferGeometry, Mesh, Scene, Vector3 } from "three";
import { BIND, rootVines } from "./rootVines";
import { TweenManager } from "./tween";
import type { EffectsSystem } from "./effects";

const fx = () => ({ spawnBurst: vi.fn(), spawnSmoke: vi.fn(), spawnFlash: vi.fn() }) as unknown as EffectsSystem;

it("bursts, winds round the body, binds on time, withers and cleans up", async () => {
  const scene = new Scene(), clock = new TweenManager();
  const ground = new Vector3(-1.02, 0, 3.06);
  const jolts: number[] = [];
  let now = 0, boundAt = -1;
  const done = rootVines({ scene, tweens: clock, fx: fx(), ground, burstAt: 0.5, onImpact: (s) => jolts.push(s) })
    .then((hit) => { boundAt = now; return hit; });
  // Four draws: the torn earth, the vines, the thorns, the clods.
  expect(scene.children).toHaveLength(4);
  const vines = scene.getObjectByName("Root vines") as Mesh<BufferGeometry>;
  const step = 1 / 60;
  let hiddenBeforeBurst = true, wound = 0;
  const p = new Vector3();
  for (let frame = 0; frame < 60 * 4; frame++) {
    now += step;
    clock.update(step);
    await Promise.resolve();
    if (now < 0.48 && vines.geometry.drawRange.count !== 0) hiddenBeforeBurst = false;
    if (Math.abs(now - (0.5 + BIND + 0.02)) < step / 2) {
      // Wound tight: most of each vine's body hugs the victim's middle, up off the floor.
      const pos = vines.geometry.getAttribute("position");
      let close = 0, above = 0;
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i);
        if (Math.hypot(p.x - ground.x, p.z - ground.z) < 0.3) close++;
        if (p.y > 0.3) above++;
      }
      wound = close / pos.count;
      expect(above / pos.count).toBeGreaterThan(0.4);
    }
  }
  expect(hiddenBeforeBurst).toBe(true);
  expect(wound).toBeGreaterThan(0.6);
  expect(await done).toBe(true);
  expect(Math.abs(boundAt - (0.5 + BIND))).toBeLessThan(0.03);
  expect(jolts.length).toBeGreaterThan(3);
  expect(scene.children).toHaveLength(0);
});

it("reports a cut-short summoning as no hit and still cleans up", async () => {
  const scene = new Scene(), clock = new TweenManager();
  const done = rootVines({ scene, tweens: clock, fx: fx(), ground: new Vector3(), burstAt: 0.4 });
  clock.update(0.55);
  clock.cancelAll();
  expect(await done).toBe(false);
  expect(scene.children).toHaveLength(0);
});
