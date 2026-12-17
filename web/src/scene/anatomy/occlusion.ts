import * as T from "three";

/**
 * Whole-figure ambient occlusion, baked into vertex colours once per build.
 *
 * Every part of a figure is modelled separately, so nothing darkens where an
 * arm meets the ribs, under a cape, between the legs or where the boots meet
 * the board. This voxelises the assembled figure in its bind pose, then marches
 * a fixed set of hemisphere rays from every vertex through the grid. Rays that
 * dip below the soles count the board as an occluder.
 *
 * Cost is linear in vertices (about 100 grid reads each), a few tens of
 * milliseconds per figure; figures are built once per army and rank.
 */
export interface OcclusionOptions {
  /** Voxel edge in model units. */
  cell?: number;
  /** How far rays travel, in model units. */
  reach?: number;
  /** 0 disables; 1 lets a fully enclosed vertex go to `floor`. */
  strength?: number;
  /** Darkest multiplier applied to a vertex colour. */
  floor?: number;
}

const DIRS = (() => {
  // Cosine-weighted hemisphere around +Z (golden-angle spiral).
  const out: T.Vector3[] = [];
  const n = 14;
  for (let i = 0; i < n; i++) {
    const r = Math.sqrt((i + 0.5) / n);
    const a = i * 2.39996323;
    out.push(new T.Vector3(r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)));
  }
  return out;
})();
const STEPS = [1.6, 2.6, 3.8, 5.3, 7.2, 9.6, 12.5];

export function bakeOcclusion(root: T.Object3D, options: OcclusionOptions = {}) {
  const cell = options.cell ?? 0.009;
  const reach = options.reach ?? 0.11;
  const strength = options.strength ?? 0.85;
  const floor = options.floor ?? 0.38;
  root.updateMatrixWorld(true);

  const meshes: T.Mesh[] = [];
  root.traverse((o) => {
    const m = o as T.Mesh;
    if (m.isMesh && m.geometry?.getAttribute("position")) meshes.push(m);
  });
  if (!meshes.length) return;

  // Bounds over everything (bind pose: skinning is identity until a bone moves).
  const box = new T.Box3();
  const v = new T.Vector3();
  for (const m of meshes) {
    const p = m.geometry.getAttribute("position");
    for (let i = 0; i < p.count; i++) box.expandByPoint(v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld));
  }
  const pad = reach + cell * 2;
  const min = box.min.clone().subScalar(pad);
  const size = box.getSize(new T.Vector3()).addScalar(2 * pad);
  const nx = Math.ceil(size.x / cell), ny = Math.ceil(size.y / cell), nz = Math.ceil(size.z / cell);
  const grid = new Uint8Array(nx * ny * nz);
  const ground = box.min.y + 0.004;
  const mark = (x: number, y: number, z: number) => {
    const i = Math.floor((x - min.x) / cell), j = Math.floor((y - min.y) / cell), k = Math.floor((z - min.z) / cell);
    if (i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz) grid[i + nx * (j + ny * k)] = 1;
  };

  // Rasterise every triangle into the grid by sampling it at sub-cell spacing.
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), q = new T.Vector3();
  for (const m of meshes) {
    const p = m.geometry.getAttribute("position");
    const index = m.geometry.index;
    const count = index ? index.count : p.count;
    for (let t = 0; t + 2 < count; t += 3) {
      const ia = index ? index.getX(t) : t, ib = index ? index.getX(t + 1) : t + 1, ic = index ? index.getX(t + 2) : t + 2;
      a.fromBufferAttribute(p, ia).applyMatrix4(m.matrixWorld);
      b.fromBufferAttribute(p, ib).applyMatrix4(m.matrixWorld);
      c.fromBufferAttribute(p, ic).applyMatrix4(m.matrixWorld);
      const longest = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
      const n = Math.min(24, Math.ceil(longest / (cell * 0.7)));
      for (let u = 0; u <= n; u++)
        for (let w = 0; w <= n - u; w++) {
          const s = u / Math.max(1, n), r = w / Math.max(1, n);
          q.copy(a).multiplyScalar(1 - s - r).addScaledVector(b, s).addScaledVector(c, r);
          mark(q.x, q.y, q.z);
        }
    }
  }

  const occupied = (x: number, y: number, z: number) => {
    if (y < ground) return true;
    const i = Math.floor((x - min.x) / cell), j = Math.floor((y - min.y) / cell), k = Math.floor((z - min.z) / cell);
    if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return false;
    return grid[i + nx * (j + ny * k)] === 1;
  };
  const scale = reach / STEPS[STEPS.length - 1];
  const basis = new T.Matrix4();
  const tangent = new T.Vector3(), bitangent = new T.Vector3(), normal = new T.Vector3(), dir = new T.Vector3();
  const normalMatrix = new T.Matrix3();

  const lift = cell * 1.25;
  const occlusion = (x: number, y: number, z: number, n: T.Vector3) => {
    // Start just off the surface so grazing rays do not hit their own voxel.
    const px = x + n.x * lift, py = y + n.y * lift, pz = z + n.z * lift;
    tangent.set(Math.abs(n.y) < 0.9 ? 0 : 1, Math.abs(n.y) < 0.9 ? 1 : 0, 0).cross(n).normalize();
    bitangent.crossVectors(n, tangent);
    basis.makeBasis(tangent, bitangent, n);
    let blocked = 0;
    for (const d of DIRS) {
      dir.copy(d).applyMatrix4(basis);
      for (const s of STEPS) {
        const dist = s * scale;
        if (occupied(px + dir.x * dist, py + dir.y * dist, pz + dir.z * dist)) {
          // Near hits darken more than distant ones: soft contact shading.
          blocked += 1 - 0.55 * (dist / reach);
          break;
        }
      }
    }
    return blocked / DIRS.length;
  };

  for (const m of meshes) {
    const g = m.geometry;
    const color = g.getAttribute("color") as T.BufferAttribute | undefined;
    const normals = g.getAttribute("normal");
    if (!color || !normals) continue;
    const material = (Array.isArray(m.material) ? m.material[0] : m.material) as T.Material;
    const twoSided = material?.side === T.DoubleSide;
    // A mesh may ask for a lighter bake (userData.occlusion, default 1).
    const soften = typeof m.userData.occlusion === "number" ? m.userData.occlusion : 1;
    normalMatrix.getNormalMatrix(m.matrixWorld);
    const p = g.getAttribute("position");
    // Colours can be interleaved or shared; write into a fresh attribute.
    const out = new Float32Array(color.count * 3);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
      normal.fromBufferAttribute(normals, i).applyMatrix3(normalMatrix).normalize();
      let occ = occlusion(v.x, v.y, v.z, normal);
      // Thin cloth is seen from both sides: keep the more open one.
      if (twoSided && occ > 0.2) occ = Math.min(occ, occlusion(v.x, v.y, v.z, normal.negate()));
      const k = 1 - (1 - floor) * Math.min(1, occ * strength * soften * 1.35);
      out[i * 3] = color.getX(i) * k;
      out[i * 3 + 1] = color.getY(i) * k;
      out[i * 3 + 2] = color.getZ(i) * k;
    }
    g.setAttribute("color", new T.BufferAttribute(out, 3));
  }
}
