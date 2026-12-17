import { afterEach, expect, it, vi } from "vitest";
import { Vector3 } from "three";
import { CaptureBlood } from "./captureBlood";

afterEach(() => vi.unstubAllGlobals());

it("lands droplets, replaces same-square marks, bounds clutter and clears on reset", () => {
  const noop = () => {};
  const ctx = { translate: noop, beginPath: noop, lineTo: noop, ellipse: noop, fill: noop };
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => ctx }) });
  const blood = new CaptureBlood();
  const visible = () => blood.group.children.filter(child => child.visible);
  const hit = (x: number) => blood.hit(new Vector3(x, 0, 0), new Vector3(1, 0, 0));
  hit(0);
  expect(visible().map(o => o.name)).toEqual(["blood droplets"]);
  blood.update(0.7);
  expect(visible().map(o => o.name)).toEqual(["capture stain"]);
  hit(0);
  blood.update(1);
  expect(visible()).toHaveLength(1);
  for (let i = 1; i <= 7; i++) {
    hit(i);
    blood.update(1);
  }
  expect(visible()).toHaveLength(6);
  expect(visible().every(o => o.position.x > 2)).toBe(true);
  hit(7);
  blood.clear();
  blood.update(1);
  expect(visible()).toHaveLength(0);
  blood.dispose();
  expect(blood.group.children).toHaveLength(0);
});
