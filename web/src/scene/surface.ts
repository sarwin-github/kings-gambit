import * as T from "three";
import { MarchingCubes } from "three/examples/jsm/objects/MarchingCubes.js";
import { storeGeometry, storedGeometry } from "./figureCache";

// Build a single surface from the overlapping volumes of each anatomical group.
// Limit each brush to its bounding box and cache the unpainted surface across sides.
const cache = new Map<string, T.BufferGeometry>();
type Vec = [number, number, number];
type Stamp = (
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  blend?: number,
  tilt?: number,
) => void;
export function surface(
  key: string,
  center: Vec,
  extent: Vec,
  N: number,
  draw: (fill: Stamp, cut: Stamp) => void,
) {
  const existing = cache.get(key);
  if (existing) return existing.clone();
  // Made by an earlier launch of this build (figureCache: board figures only).
  const stored = storedGeometry("surface", key);
  if (stored) {
    cache.set(key, stored);
    return stored.clone();
  }
  const material = new T.MeshBasicMaterial();
  const field = new MarchingCubes(N, material, false, false, 32000);
  field.isolation = 0;
  field.field.fill(-1);
  const brush =
    (remove: boolean): Stamp =>
    (x, y, z, w, h, d, blend = 0.02, tilt = 0) => {
      const q = [x, y, z],
        cos = Math.cos(tilt),
        sin = Math.sin(tilt);
      const span = [w + Math.abs(h * sin), h + Math.abs(w * sin), d];
      const start = q.map((v, i) =>
        Math.max(
          0,
          Math.floor(
            N * (0.5 + (v - center[i] - (span[i] + blend) * 1.3) / extent[i]),
          ),
        ),
      );
      const end = q.map((v, i) =>
        Math.min(
          N,
          Math.ceil(
            N * (0.5 + (v - center[i] + (span[i] + blend) * 1.3) / extent[i]),
          ),
        ),
      );
      const k = Math.min(w, h, d);
      for (let iz = start[2]; iz < end[2]; iz++)
        for (let iy = start[1]; iy < end[1]; iy++) {
          const dz = (center[2] + extent[2] * (iz / N - 0.5) - z) / d,
            dy = center[1] + extent[1] * (iy / N - 0.5) - y;
          for (let ix = start[0]; ix < end[0]; ix++) {
            const dx = center[0] + extent[0] * (ix / N - 0.5) - x,
              a = (dx * cos + dy * sin) / w,
              b = (dy * cos - dx * sin) / h;
            const index = ix + N * (iy + N * iz);
            const value = (1 - Math.sqrt(a * a + b * b + dz * dz)) * k;
            const old = field.field[index] * (remove ? -1 : 1);
            const r = Math.max(0, blend - Math.abs(old - value));
            field.field[index] =
              (remove ? -1 : 1) *
              (Math.max(old, value) + (r * r) / (4 * blend));
          }
        }
    };
  draw(brush(false), brush(true));
  field.update();
  const g = new T.BufferGeometry(),
    ids = new Map<string, number>(),
    idx: number[] = [],
    vert: number[] = [],
    norm: number[] = [],
    cavity: number[] = [];
  const attr = field.geometry.attributes;
  for (let i = 0; i < field.count; i++) {
    const v = new T.Vector3().fromBufferAttribute(attr.position, i);
    const id = [v.x, v.y, v.z].map((x) => Math.round(x * 100000)).join(",");
    if (!ids.has(id)) {
      ids.set(id, ids.size);
      const n = new T.Vector3().fromBufferAttribute(attr.normal, i).normalize();
      const ripple =
        0.0011 *
          Math.sin(v.y * 54 + Math.sin(v.z * 18) * 2) *
          Math.cos(v.x * 32 + v.z * 11) +
        0.00055 * Math.sin(v.x * 75 + v.y * 37);
      vert.push(
        v.x * extent[0] * 0.5 + center[0] + ripple * n.x,
        v.y * extent[1] * 0.5 + center[1] + ripple * n.y,
        v.z * extent[2] * 0.5 + center[2] + ripple * n.z,
      );

      // Sample the surrounding volume for baked crevice shading, independent of screen size.
      let occupied = 0;
      for (let step = 0; step < 16; step++) {
        const a = step * 2.39996,
          b = (step + 0.5) / 8 - 1,
          c = Math.sqrt(1 - b * b);
        // Radius in voxels, scaled so a finer grid probes the same distance.
        const r = (step % 2 ? 2.2 : 4) * Math.max(1, N / 44);
        const ix = Math.round((v.x + 1) * N * 0.5 + n.x + r * c * Math.cos(a));
        const iy = Math.round((v.y + 1) * N * 0.5 + n.y + r * b);
        const iz = Math.round((v.z + 1) * N * 0.5 + n.z + r * c * Math.sin(a));
        if (
          ix >= 0 &&
          iy >= 0 &&
          iz >= 0 &&
          ix < N &&
          iy < N &&
          iz < N &&
          field.field[ix + N * (iy + N * iz)] > 0
        )
          occupied++;
      }
      cavity.push(Math.max(0.14, 1.37 - occupied * 0.114));
      norm.push(n.x, n.y, n.z);
    }
    idx.push(ids.get(id)!);
  }
  g.setAttribute("position", new T.Float32BufferAttribute(vert, 3));
  g.setAttribute("normal", new T.Float32BufferAttribute(norm, 3));
  g.setAttribute("cavity", new T.Float32BufferAttribute(cavity, 1));
  g.setIndex(idx);
  // The field's gradient normals jump where one brush's bounding box cuts off
  // and between overlapping blends, which breaks the skin into facets; take
  // smooth normals from the finished (rippled) mesh instead.
  g.computeVertexNormals();
  field.geometry.dispose();
  material.dispose();
  cache.set(key, g);
  storeGeometry("surface", key, g);
  return g.clone();
}
