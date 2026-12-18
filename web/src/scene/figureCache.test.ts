import { describe, expect, it } from "vitest";
import type { Object3D, BufferGeometry, Mesh, SkinnedMesh } from "three";
import { figureCacheTesting, withFigureCache } from "./figureCache";
import { figure } from "./armyFigures";
import { clearMeshCache } from "./anatomy/sdf";
import type { Army } from "../core/armies";
import type { PieceKind } from "../core/types";

/** Every vertex attribute, index and bounding volume of a figure, hashed. */
function dump(root: Object3D) {
  const hash = (a: ArrayBufferView) => {
    const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    let h = 0x811c9dc5;
    for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
    return h >>> 0;
  };
  const out: string[] = [];
  root.traverse((o) => {
    const g = (o as Mesh).geometry as BufferGeometry | undefined;
    out.push(o.type + ":" + o.name);
    if ((o as SkinnedMesh).isSkinnedMesh) out.push("skinned bounds " + JSON.stringify((o as SkinnedMesh).boundingBox));
    if (!g) return;
    for (const [name, a] of Object.entries(g.attributes).sort(([x], [y]) => x.localeCompare(y)))
      out.push(name + " " + a.itemSize + " " + a.normalized + " " + hash(("isInterleavedBufferAttribute" in a ? a.data.array : a.array) as ArrayBufferView));
    if (g.index) out.push("index " + hash(g.index.array as ArrayBufferView));
    out.push("bounds " + JSON.stringify(g.boundingBox) + JSON.stringify(g.boundingSphere));
  });
  return out;
}

describe("figure cache", () => {
  it("replays every cached step to the same vertex data as building it", () => {
    figureCacheTesting.enable();
    const cases: [Army, "w" | "b", PieceKind][] = [
      ["monsters", "b", "q"], ["monsters", "w", "r"], ["templars", "b", "k"], ["templars", "w", "n"], ["wizards", "w", "q"], ["wizards", "b", "b"],
    ];
    const built = cases.map(([army, side, rank]) => dump(withFigureCache(army, side, rank, () => figure(army, side, rank)).scene));
    expect(figureCacheTesting.stats.skipped).toEqual([]);
    figureCacheTesting.relaunch();
    clearMeshCache();
    const hits = figureCacheTesting.stats.hits;
    const replayed = cases.map(([army, side, rank]) => dump(withFigureCache(army, side, rank, () => figure(army, side, rank)).scene));
    expect(figureCacheTesting.stats.hits - hits).toBeGreaterThan(cases.length);
    replayed.forEach((r, i) => expect(r).toEqual(built[i]));
  }, 240000);
});
