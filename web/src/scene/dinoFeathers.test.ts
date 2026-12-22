import { describe, expect, it } from "vitest";
import {
  coat,
  featherCard,
  flankSampler,
  legFeathers,
  newFeatherSink,
  sinkGeometry,
  sinkTriangles,
  tailFeathers,
  wing,
  type FeatherSink,
  type V3,
} from "./dinoFeathers";

// A Velociraptor-sized fake skeleton in bind-pose figure space (+z head).
const ARM = {
  shoulder: [0.045, 0.25, 0.13] as V3,
  elbow: [0.06, 0.2, 0.08] as V3,
  wrist: [0.065, 0.21, 0.16] as V3,
  fingerTip: [0.07, 0.19, 0.22] as V3,
};
// The same arm spread out sideways, for the open wing.
const ARM_OPEN = {
  shoulder: [0.045, 0.25, 0.13] as V3,
  elbow: [0.1, 0.25, 0.11] as V3,
  wrist: [0.16, 0.25, 0.12] as V3,
  fingerTip: [0.21, 0.25, 0.12] as V3,
};
const BELLY_Y = 0.15;
const TAIL: V3[] = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [0, 0.27 + 0.004 * i, -0.08 - 0.06 * i] as V3);
const TAIL_BONES = [1, 9, 10, 11, 12, 13, 14, 15];

function wingSink(folded: boolean, side: 1 | -1 = 1) {
  const s = newFeatherSink();
  const arm = folded ? ARM : ARM_OPEN;
  const mirror = (p: V3): V3 => [p[0] * side, p[1], p[2]];
  wing(s, {
    shoulder: mirror(arm.shoulder), elbow: mirror(arm.elbow), wrist: mirror(arm.wrist), fingerTip: mirror(arm.fingerTip),
    side, bones: { upper: 20, fore: 21, hand: 22 }, primaries: 10, secondaries: 14, length: 0.14,
    folded, color: 0x80603e, tip: 0x3e2c1c, seed: 3,
  });
  return s;
}

function check(s: FeatherSink) {
  const n = s.pos.length / 3;
  expect(n).toBeGreaterThan(0);
  expect(s.uv.length).toBe(n * 2);
  expect(s.color.length).toBe(n * 3);
  expect(s.flutter.length).toBe(n * 2);
  expect(s.skinIndex.length).toBe(n * 4);
  expect(s.skinWeight.length).toBe(n * 4);
  expect(s.index.length % 3).toBe(0);
  for (const i of s.index) expect(i >= 0 && i < n).toBe(true);
  for (const arr of [s.pos, s.uv, s.color, s.flutter, s.skinWeight]) for (const x of arr) expect(Number.isFinite(x)).toBe(true);
  for (let i = 0; i < s.uv.length; i++) expect(s.uv[i] >= 0 && s.uv[i] <= 1).toBe(true);
  for (let v = 0; v < n; v++) {
    const w = s.skinWeight.slice(v * 4, v * 4 + 4);
    expect(Math.abs(w[0] + w[1] + w[2] + w[3] - 1)).toBeLessThan(1e-6);
    expect(s.flutter[v * 2] >= 0 && s.flutter[v * 2] <= 1).toBe(true);
  }
  const g = sinkGeometry(s);
  for (const name of ["position", "normal", "uv", "color", "flutter", "skinIndex", "skinWeight"])
    expect(g.getAttribute(name).count).toBe(n);
  for (const x of g.getAttribute("normal").array as Float32Array) expect(Number.isFinite(x)).toBe(true);
  g.dispose();
}

describe("dinoFeathers", () => {
  it("builds a single tapered, cambered, two-bone card", () => {
    const s = newFeatherSink();
    featherCard(s, { root: [0, 0, 0], dir: [0, 0, -1], up: [0, 1, 0], length: 0.1, width: 0.025, color: 0xffffff, tip: 0, bones: [2, 5], blend: 0.6, phase: 1.3 });
    check(s);
    expect(sinkTriangles(s)).toBe(48);
    // One colour per card (the material shades the tip).
    expect(new Set(s.color.map((c) => c.toFixed(5))).size).toBe(1);
    // Base fully on bone a, tip carries `blend` on bone b.
    expect(s.skinWeight[0]).toBeCloseTo(1);
    expect(s.skinWeight[s.skinWeight.length - 3]).toBeCloseTo(0.6);
    // Camber: the vane edges sit below the rachis; bend: the tip sags.
    const y = (v: number) => s.pos[v * 3 + 1];
    expect(y(3 * 5 + 0)).toBeLessThan(y(3 * 5 + 2));
    expect(y(6 * 5 + 2)).toBeLessThan(0);
    // Taper: widest near the middle, narrower at the tip, yet every row is wide
    // enough to hold the sprite vane over its neighbouring spans (no cropped facets).
    const span = (row: number) => Math.abs(s.pos[(row * 5 + 4) * 3] - s.pos[row * 5 * 3]);
    expect(span(3)).toBeGreaterThan(span(6) * 1.2);
    expect(span(6)).toBeGreaterThan(0.025 * 0.33 * 1.72);
  });

  it("gives every feather its own flutter phase", () => {
    const s = wingSink(false);
    const phases = new Set<string>();
    for (let i = 1; i < s.flutter.length; i += 2) phases.add(s.flutter[i].toFixed(4));
    expect(phases.size).toBeGreaterThan(30);
  });

  for (const folded of [false, true])
    for (const side of [1, -1] as const)
      it(`builds a valid ${folded ? "folded" : "open"} wing (side ${side})`, () => check(wingSink(folded, side)));

  it("folds the wing against the flank, above the belly, primaries back over the hip", () => {
    for (const side of [1, -1] as const) {
      const s = wingSink(true, side);
      let minY = Infinity, minX = Infinity, maxX = -Infinity, minZ = Infinity;
      for (let i = 0; i < s.pos.length; i += 3) {
        const x = s.pos[i] * side;
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, s.pos[i + 1]);
        minZ = Math.min(minZ, s.pos[i + 2]);
      }
      expect(minY).toBeGreaterThan(BELLY_Y);
      expect(minX).toBeGreaterThan(0.02); // on its own side
      expect(maxX).toBeLessThan(0.13); // close to the flank
      expect(minZ).toBeLessThan(ARM.shoulder[2] - 0.1); // reaches back toward the hip
    }
  });

  it("bends folded cards out over a body given as a flank sampler", () => {
    // An ellipsoid trunk sampled the way dinosaurs.ts would: bind-pose vertex triples.
    const body: number[] = [];
    for (let i = 0; i <= 40; i++)
      for (let j = 0; j < 48; j++) {
        const th = (i / 40) * Math.PI, ph = (j / 48) * Math.PI * 2;
        body.push(0.075 * Math.sin(th) * Math.cos(ph), 0.22 + 0.06 * Math.sin(th) * Math.sin(ph), 0.18 * Math.cos(th));
      }
    const flank = flankSampler(body);
    const half = (y: number, z: number) => {
      const k = 1 - ((y - 0.22) / 0.06) ** 2 - (z / 0.18) ** 2;
      return k > 0 ? 0.075 * Math.sqrt(k) : 0;
    };
    const s = newFeatherSink();
    wing(s, { ...ARM, side: 1, bones: { upper: 20, fore: 21, hand: 22 }, primaries: 10, secondaries: 14, length: 0.14, folded: true, color: 0, tip: 0, seed: 3, flank });
    check(s);
    let inside = 0, maxX = 0;
    for (let i = 0; i < s.pos.length; i += 3) {
      if (s.pos[i] < half(s.pos[i + 1], s.pos[i + 2]) - 1e-4) inside++;
      maxX = Math.max(maxX, s.pos[i]);
    }
    expect(inside).toBe(0);
    expect(maxX).toBeLessThan(0.075 + 0.05); // still hugging the body
  });

  it("spreads the open wing outward", () => {
    const s = wingSink(false);
    let maxX = -Infinity;
    for (let i = 0; i < s.pos.length; i += 3) maxX = Math.max(maxX, s.pos[i]);
    expect(maxX).toBeGreaterThan(ARM_OPEN.fingerTip[0] + 0.05);
    let minZ = Infinity;
    for (let i = 2; i < s.pos.length; i += 3) minZ = Math.min(minZ, s.pos[i]);
    expect(minZ).toBeLessThan(ARM_OPEN.wrist[2] - 0.08);
  });

  for (const style of ["fan-tip", "frond", "streamers"] as const)
    it(`builds valid ${style} tail feathers`, () => {
      const s = newFeatherSink();
      tailFeathers(s, { points: TAIL, bones: TAIL_BONES, style, length: style === "streamers" ? 0.2 : 0.09, color: 0x222834, tip: 0, seed: 5 });
      check(s);
      for (let i = 0; i < s.skinIndex.length; i += 4)
        expect(TAIL_BONES.includes(s.skinIndex[i])).toBe(true);
    });

  it("builds valid leg feathers that clear the ground and point back", () => {
    for (const side of [1, -1] as const) {
      const s = newFeatherSink();
      legFeathers(s, { knee: [0.05 * side, 0.17, -0.03], ankle: [0.05 * side, 0.07, -0.06], toe: [0.05 * side, 0.005, -0.03], side, bones: { shin: 5, meta: 6 }, count: 8, length: 0.08, color: 0x222834, tip: 0, seed: 2 });
      check(s);
      for (let i = 0; i < s.pos.length; i += 3) expect(s.pos[i + 1]).toBeGreaterThan(0);
      let minZ = Infinity;
      for (let i = 0; i < s.pos.length; i += 3) minZ = Math.min(minZ, s.pos[i + 2]);
      expect(minZ).toBeLessThan(-0.06 - 0.05);
    }
  });

  it("lets a card take a fixed colour, a 4-bone skin and a smaller flutter", () => {
    const s = newFeatherSink();
    featherCard(s, {
      root: [0, 0, 0], dir: [0, 0, -1], up: [0, 1, 0], length: 0.05, width: 0.02, color: 0xff0000, rgb: [0.1, 0.2, 0.3],
      bones: [0, 0], skin: { index: [4, 5, 6, 7], weight: [0.4, 0.3, 0.2, 0.1] }, flutterScale: 0.35, segments: [2, 1], fullCard: true,
    });
    check(s);
    const n = s.pos.length / 3;
    for (let v = 0; v < n; v++) {
      expect(s.color.slice(v * 3, v * 3 + 3).map((x) => +x.toFixed(4))).toEqual([0.1, 0.2, 0.3]);
      expect(s.skinIndex.slice(v * 4, v * 4 + 4)).toEqual([4, 5, 6, 7]);
      expect(s.flutter[v * 2]).toBeLessThanOrEqual(0.35 + 1e-6);
    }
    expect(sinkTriangles(s)).toBe(4);
  });

  it("shingles a contour coat over a body, lying back along it", () => {
    // A UV-sphere body (radius .05, centred at y .2), skinned to bones 1 and 2.
    const pos: number[] = [], index: number[] = [], ids: number[] = [], wts: number[] = [], fuzz: number[] = [];
    const R = 0.05, rows = 16, cols = 24;
    for (let a = 0; a <= rows; a++) for (let b = 0; b <= cols; b++) {
      const th = (a / rows) * Math.PI, ph = (b / cols) * Math.PI * 2;
      pos.push(R * Math.sin(th) * Math.cos(ph), 0.2 + R * Math.cos(th), R * Math.sin(th) * Math.sin(ph));
      ids.push(1, 2, 0, 0); wts.push(0.7, 0.3, 0, 0); fuzz.push(a < 2 ? 0 : 1);
    }
    for (let a = 0; a < rows; a++) for (let b = 0; b < cols; b++) {
      const i = a * (cols + 1) + b, j = i + cols + 1;
      index.push(i, j, i + 1, i + 1, j, j + 1);
    }
    const s = newFeatherSink();
    coat(s, { pos, index, skinIndex: ids, skinWeight: wts, density: fuzz, spacing: 0.012, length: 0.03, color: 0x3050a0, seed: 4 });
    check(s);
    const tris = sinkTriangles(s);
    expect(tris).toBeGreaterThan(40);
    expect(tris).toBeLessThanOrEqual(220 * 4);
    for (const i of s.skinIndex) expect([0, 1, 2]).toContain(i);
    // Each card is rigid on its anchor vertex's main bone by default (no squash at bent joints).
    for (let v = 0; v < s.skinWeight.length / 4; v++) { expect(s.skinIndex[v * 4]).toBe(1); expect(s.skinWeight[v * 4]).toBeCloseTo(1); }
    const s2 = newFeatherSink();
    coat(s2, { pos, index, skinIndex: ids, skinWeight: wts, density: fuzz, spacing: 0.012, length: 0.03, color: 0, seed: 4, skinBones: 2 });
    expect(s2.skinWeight[0]).toBeCloseTo(0.7);
    expect(s2.skinWeight[1]).toBeCloseTo(0.3);
    // scaleAt 0 drops the cards there; a factor shortens them.
    const s3 = newFeatherSink();
    coat(s3, { pos, index, skinIndex: ids, skinWeight: wts, density: fuzz, spacing: 0.012, length: 0.03, color: 0, seed: 4, scaleAt: () => 0 });
    expect(sinkTriangles(s3)).toBe(0);
    // Cards sit on the surface: no vertex deep inside, none floating far off.
    for (let i = 0; i < s.pos.length; i += 3) {
      const r = Math.hypot(s.pos[i], s.pos[i + 1] - 0.2, s.pos[i + 2]);
      expect(r).toBeGreaterThan(R * 0.7);
      expect(r).toBeLessThan(R + 0.03);
    }
  });

  it("reports triangle budgets", () => {
    const counts: Record<string, number> = {};
    counts.card = (() => { const s = newFeatherSink(); featherCard(s, { root: [0, 0, 0], dir: [0, 0, -1], up: [0, 1, 0], length: 1, width: 0.25, color: 0, bones: [0, 0] }); return sinkTriangles(s); })();
    counts.wingOpen = sinkTriangles(wingSink(false));
    counts.wingFolded = sinkTriangles(wingSink(true));
    for (const style of ["fan-tip", "frond", "streamers"] as const) {
      const s = newFeatherSink();
      tailFeathers(s, { points: TAIL, bones: TAIL_BONES, style, length: 0.09, color: 0, tip: 0, seed: 1 });
      counts[style] = sinkTriangles(s);
    }
    const s = newFeatherSink();
    legFeathers(s, { knee: [0.05, 0.17, -0.03], ankle: [0.05, 0.07, -0.06], toe: [0.05, 0.005, -0.03], side: 1, bones: { shin: 5, meta: 6 }, count: 8, length: 0.08, color: 0, tip: 0, seed: 2 });
    counts.leg8 = sinkTriangles(s);
    console.log("dinoFeathers triangles", JSON.stringify(counts));
    expect(counts.wingFolded).toBeLessThan(3000);
  });
});
