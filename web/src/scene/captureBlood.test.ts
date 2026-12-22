import { expect, it } from "vitest";
import { Color, Vector3, type Mesh, type MeshStandardMaterial } from "three";
import { CaptureBlood, fluidFor } from "./captureBlood";

const names = (blood: CaptureBlood) => blood.group.children.filter((c) => c.visible).map((c) => c.name);
const count = (blood: CaptureBlood, name: string) => names(blood).filter((n) => n === name).length;

it("sprays, lands, spreads, replaces same-square marks, bounds clutter and clears on reset", () => {
  const started = performance.now();
  const blood = new CaptureBlood();
  const baked = performance.now() - started;
  const hit = (x: number) => blood.hit(new Vector3(x, 0, 0), new Vector3(1, 0, 0));
  hit(0);
  // Only the spray at the instant of the blow.
  expect(names(blood)).toEqual(["blood droplets"]);
  blood.update(0.3);
  blood.update(0.4);
  // Spray down, crown spattered and the pool starting under the body.
  expect(count(blood, "blood spatter")).toBe(1);
  expect(count(blood, "blood pool")).toBe(1);
  hit(0);
  blood.update(1);
  expect(count(blood, "blood spatter")).toBe(1);
  for (let i = 1; i <= 7; i++) {
    hit(i);
    blood.update(1);
  }
  expect(count(blood, "blood spatter")).toBe(6);
  expect(count(blood, "blood pool")).toBe(6);
  const stains = blood.group.children.filter((c) => c.visible && c.name !== "blood droplets");
  expect(stains.every((o) => o.position.x > 2)).toBe(true);
  hit(7);
  blood.clear();
  blood.update(1);
  expect(names(blood)).toEqual([]);
  blood.dispose();
  expect(blood.group.children).toHaveLength(0);
  // The atlas is baked once, up front; keep that cheap.
  expect(baked).toBeLessThan(1500);
});

it("bleeds per army and settles to no per-frame work once dry", () => {
  expect(fluidFor("templars")).toBe("blood");
  expect(fluidFor("wizards")).toBe("blood");
  expect(fluidFor(undefined)).toBe("blood");
  expect(fluidFor("robots")).toBe("oil");
  expect(fluidFor("monsters")).toBe("ichor");

  const blood = new CaptureBlood();
  const pool = () => blood.group.children.find((c) => c.visible && c.name === "blood pool") as Mesh<never, MeshStandardMaterial>;
  blood.hit(new Vector3(0, 0, 0), new Vector3(0, 0, 1), "templars", 90);
  blood.update(1);
  const red = pool().material.color.clone();
  expect(red.r).toBeGreaterThan(red.g * 4);
  blood.hit(new Vector3(3, 0, 0), new Vector3(0, 0, 1), "robots", 18);
  blood.update(1);
  const oil = pool().material.color;
  expect(oil.r + oil.g + oil.b).toBeLessThan(red.r);
  // Fresh blood is glossy; it dulls and browns as it dries.
  const wet = pool().material.roughness;
  for (let i = 0; i < 25; i++) blood.update(1);
  const stain = blood.group.children.find((c) => c.visible && c.name === "blood pool" && Math.abs(c.position.x) < 1) as Mesh<never, MeshStandardMaterial>;
  expect(stain.material.roughness).toBeGreaterThan(wet);
  expect(stain.material.color.equals(red)).toBe(false);
  expect(new Color().copy(stain.material.color).getHSL({ h: 0, s: 0, l: 0 }).l).toBeLessThan(red.getHSL({ h: 0, s: 0, l: 0 }).l + 0.05);
  blood.dispose();
});

it("gives dinosaurs a dark arterial red with no blue, and leaves the others' blood alone", () => {
  const blood = new CaptureBlood();
  const pool = () => blood.group.children.find((c) => c.visible && c.name === "blood pool" && c.position.x < 1) as Mesh<never, MeshStandardMaterial>;
  blood.hit(new Vector3(0, 0, 0), new Vector3(0, 0, 1), "dinosaurs", 60);
  blood.update(1);
  const dino = pool().material.color.clone();
  // Red well above green, and the blue below green: never toward purple.
  expect(dino.r).toBeGreaterThan(dino.g * 3);
  expect(dino.b).toBeLessThan(dino.g);
  blood.clear();
  blood.hit(new Vector3(0, 0, 0), new Vector3(0, 0, 1), "templars", 60);
  blood.update(1);
  expect(pool().material.color.equals(dino)).toBe(false);
  blood.dispose();
});
