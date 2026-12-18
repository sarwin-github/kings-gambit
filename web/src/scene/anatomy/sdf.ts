import * as T from "three";
import { MarchingCubes } from "three/examples/jsm/objects/MarchingCubes.js";
import { storeGeometry, storedGeometry } from "../figureCache";

/**
 * Signed-distance modelling for organic parts (hands, feet, claws).
 *
 * A part is a list of primitives (round cones, ellipsoids, rounded boxes),
 * each blended into the running field with its own smoothing radius `k`.
 * Primitives are splatted only inside their own bounds, so a 25-primitive
 * hand meshes in a few milliseconds. Results are cached by key: every
 * figure that shares a hand shares the meshing cost.
 */

export type V3 = readonly [number, number, number];

export interface Prim {
  /** Signed distance from point p to the primitive surface. */
  d: (x: number, y: number, z: number) => number;
  min: V3;
  max: V3;
  /** Smooth-union radius against everything splatted before it. */
  k: number;
  /** Subtract instead of union. */
  cut?: boolean;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Capsule whose radius tapers from ra at a to rb at b (iq's round cone). */
export function roundCone(a: V3, b: V3, ra: number, rb: number, k = 0.002): Prim {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
  const l2 = bx * bx + by * by + bz * bz;
  const rr = ra - rb;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  const r = Math.max(ra, rb);
  return {
    k,
    min: [Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.min(a[2], b[2]) - r],
    max: [Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r, Math.max(a[2], b[2]) + r],
    d(x, y, z) {
      const px = x - a[0], py = y - a[1], pz = z - a[2];
      const yv = px * bx + py * by + pz * bz;
      const zv = yv - l2;
      const qx = px * l2 - bx * yv, qy = py * l2 - by * yv, qz = pz * l2 - bz * yv;
      const x2 = qx * qx + qy * qy + qz * qz;
      const y2 = yv * yv * l2;
      const z2 = zv * zv * l2;
      const kk = Math.sign(rr) * rr * rr * x2;
      if (Math.sign(zv) * a2 * z2 > kk) return Math.sqrt(x2 + z2) * il2 - rb;
      if (Math.sign(yv) * a2 * y2 < kk) return Math.sqrt(x2 + y2) * il2 - ra;
      return (Math.sqrt(x2 * a2 * il2) + yv * rr) * il2 - ra;
    },
  };
}

/** Axis-aligned ellipsoid in a local frame given by a rotation (approximate bound). */
export function ellipsoid(c: V3, r: V3, k = 0.003, rot?: T.Quaternion): Prim {
  const inv = rot ? rot.clone().invert() : null;
  const v = new T.Vector3();
  const m = Math.max(r[0], r[1], r[2]);
  return {
    k,
    min: [c[0] - m, c[1] - m, c[2] - m],
    max: [c[0] + m, c[1] + m, c[2] + m],
    d(x, y, z) {
      v.set(x - c[0], y - c[1], z - c[2]);
      if (inv) v.applyQuaternion(inv);
      const k0 = Math.hypot(v.x / r[0], v.y / r[1], v.z / r[2]);
      const k1 = Math.hypot(v.x / (r[0] * r[0]), v.y / (r[1] * r[1]), v.z / (r[2] * r[2]));
      return k1 === 0 ? -Math.min(r[0], r[1], r[2]) : (k0 * (k0 - 1)) / k1;
    },
  };
}

/** Rounded box centred at c with half-size h and corner radius rad, optionally rotated. */
export function roundBox(c: V3, h: V3, rad: number, k = 0.003, rot?: T.Quaternion): Prim {
  const inv = rot ? rot.clone().invert() : null;
  const v = new T.Vector3();
  const m = Math.hypot(h[0], h[1], h[2]);
  return {
    k,
    min: [c[0] - m, c[1] - m, c[2] - m],
    max: [c[0] + m, c[1] + m, c[2] + m],
    d(x, y, z) {
      v.set(x - c[0], y - c[1], z - c[2]);
      if (inv) v.applyQuaternion(inv);
      const qx = Math.abs(v.x) - h[0] + rad, qy = Math.abs(v.y) - h[1] + rad, qz = Math.abs(v.z) - h[2] + rad;
      const ox = Math.max(qx, 0), oy = Math.max(qy, 0), oz = Math.max(qz, 0);
      return Math.hypot(ox, oy, oz) + Math.min(Math.max(qx, qy, qz), 0) - rad;
    },
  };
}

/** Restrict a primitive to one side of a plane (n·p <= off), e.g. a dorsal half-shell. */
export function clip(p: Prim, n: V3, off: number): Prim {
  return {
    ...p,
    d(x, y, z) {
      return Math.max(p.d(x, y, z), x * n[0] + y * n[1] + z * n[2] - off);
    },
  };
}

/** Hollow a primitive into a shell of the given thickness. */
export function shell(p: Prim, thickness: number): Prim {
  return { ...p, d: (x, y, z) => Math.abs(p.d(x, y, z) + thickness * 0.5) - thickness * 0.5 };
}

function smin(a: number, b: number, k: number) {
  if (k <= 0) return Math.min(a, b);
  const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
  return b + (a - b) * h - k * h * (1 - h);
}
function smax(a: number, b: number, k: number) {
  return -smin(-a, -b, k);
}

const cache = new Map<string, T.BufferGeometry>();

/**
 * Mesh a set of primitives. `cell` is the voxel edge in model units; detail
 * finer than about two cells is lost. The geometry is indexed, with normals
 * taken from the field gradient and a baked `cavity` occlusion term.
 */
export function mesh(key: string, prims: Prim[], cell = 0.0017): T.BufferGeometry {
  const hit = cache.get(key);
  if (hit) return hit.clone();
  // Made by an earlier launch of this build (figureCache: board figures only).
  const stored = storedGeometry("sdf", key);
  if (stored) {
    cache.set(key, stored);
    return stored.clone();
  }

  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of prims)
    if (!p.cut)
      for (let i = 0; i < 3; i++) {
        lo[i] = Math.min(lo[i], p.min[i] - p.k);
        hi[i] = Math.max(hi[i], p.max[i] + p.k);
      }
  const extent = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) + 6 * cell;
  const N = Math.min(120, Math.ceil(extent / cell));
  const center = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const step = extent / N;
  const at = (i: number, axis: number) => center[axis] + extent * (i / N - 0.5);

  const far = 4 * step + 0.02;
  const dist = new Float32Array(N * N * N).fill(far);
  for (const p of prims) {
    const pad = p.k + 2 * step;
    const s = [0, 1, 2].map((a) => clamp(Math.floor(N * (0.5 + (p.min[a] - pad - center[a]) / extent)), 0, N - 1));
    const e = [0, 1, 2].map((a) => clamp(Math.ceil(N * (0.5 + (p.max[a] + pad - center[a]) / extent)), 0, N - 1));
    for (let iz = s[2]; iz <= e[2]; iz++) {
      const z = at(iz, 2);
      for (let iy = s[1]; iy <= e[1]; iy++) {
        const y = at(iy, 1);
        let idx = s[0] + N * (iy + N * iz);
        for (let ix = s[0]; ix <= e[0]; ix++, idx++) {
          const d = p.d(at(ix, 0), y, z);
          dist[idx] = p.cut ? smax(dist[idx], -d, p.k) : smin(dist[idx], d, p.k);
        }
      }
    }
  }

  const material = new T.MeshBasicMaterial();
  const mc = new MarchingCubes(N, material, false, false, 200000);
  mc.isolation = 0;
  // Positive inside; keep the outermost layer empty so every surface closes.
  for (let iz = 0; iz < N; iz++)
    for (let iy = 0; iy < N; iy++)
      for (let ix = 0; ix < N; ix++) {
        const i = ix + N * (iy + N * iz);
        const edge = ix < 2 || iy < 2 || iz < 2 || ix > N - 3 || iy > N - 3 || iz > N - 3;
        mc.field[i] = edge ? -far : -dist[i];
      }
  mc.update();

  const ids = new Map<string, number>();
  const pos: number[] = [], nor: number[] = [], cav: number[] = [], idx: number[] = [];
  const P = mc.geometry.attributes.position, Nn = mc.geometry.attributes.normal;
  const v = new T.Vector3(), n = new T.Vector3();
  for (let i = 0; i < mc.count; i++) {
    v.fromBufferAttribute(P, i);
    const id = `${Math.round(v.x * 1e5)},${Math.round(v.y * 1e5)},${Math.round(v.z * 1e5)}`;
    let j = ids.get(id);
    if (j === undefined) {
      j = ids.size;
      ids.set(id, j);
      n.fromBufferAttribute(Nn, i).normalize();
      const wx = v.x * extent * 0.5 + center[0], wy = v.y * extent * 0.5 + center[1], wz = v.z * extent * 0.5 + center[2];
      pos.push(wx, wy, wz);
      nor.push(n.x, n.y, n.z);
      // Occlusion: how much of a small hemisphere above the surface is solid.
      let solid = 0;
      for (let s = 0; s < 12; s++) {
        const a = s * 2.39996, b = (s + 0.5) / 12, c = Math.sqrt(1 - b * b);
        const r = (s % 2 ? 2.5 : 4.5) * step;
        const dx = n.x * b + c * Math.cos(a) * (Math.abs(n.y) < 0.9 ? n.z : 1) * 0.7;
        const dy = n.y * b + c * Math.sin(a) * 0.7;
        const dz = n.z * b - c * Math.cos(a) * (Math.abs(n.y) < 0.9 ? n.x : 0) * 0.7;
        const gx = Math.round((wx + dx * r - center[0]) / extent * N + N / 2);
        const gy = Math.round((wy + dy * r - center[1]) / extent * N + N / 2);
        const gz = Math.round((wz + dz * r - center[2]) / extent * N + N / 2);
        if (gx >= 0 && gy >= 0 && gz >= 0 && gx < N && gy < N && gz < N && dist[gx + N * (gy + N * gz)] < 0) solid++;
      }
      // Calibrated to surface.ts, whose open areas bake to about 0.8.
      cav.push(Math.max(0.3, 0.84 - solid * 0.075));
    }
    idx.push(j);
  }
  mc.geometry.dispose();
  material.dispose();

  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new T.Float32BufferAttribute(nor, 3));
  g.setAttribute("cavity", new T.Float32BufferAttribute(cav, 1));
  g.setIndex(idx);
  cache.set(key, g);
  storeGeometry("sdf", key, g);
  return g.clone();
}

/** Forget cached meshes (tests and hot reload). */
export function clearMeshCache() {
  cache.forEach((g) => g.dispose());
  cache.clear();
}
