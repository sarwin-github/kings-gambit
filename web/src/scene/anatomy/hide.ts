import * as T from "three";

/**
 * Colour variation baked into vertex colours, on top of the occlusion and
 * edge passes, for the two armies whose surfaces read as one flat tone.
 *
 * - Monsters get countershading (a darker back and shoulders, a paler belly
 *   and throat, as on most animals) and blotchy mottling.
 * - Robots get panel-to-panel tone shifts, so each machined plate reads as a
 *   separate part, and oily grime that collects low and runs in streaks.
 *
 * Both are driven by object-space position and normal, so they need no UVs.
 */
export function bakeHide(root: T.Object3D, army: "monsters" | "robots") {
  root.updateMatrixWorld(true);
  const box = new T.Box3().setFromObject(root);
  const height = Math.max(1e-3, box.max.y - box.min.y);
  const v = new T.Vector3(), n = new T.Vector3(), nm = new T.Matrix3();
  root.traverse((o) => {
    const m = o as T.Mesh;
    if (!m.isMesh || m.name.startsWith("Regalia")) return;
    const g = m.geometry;
    const pos = g.getAttribute("position"), nor = g.getAttribute("normal"), col = g.getAttribute("color");
    if (!pos || !nor || !col) return;
    nm.getNormalMatrix(m.matrixWorld);
    if (army === "monsters") soften(g, col);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      n.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
      const up = (v.y - box.min.y) / height;
      let r = 1, gr = 1, b = 1;
      if (army === "monsters") {
        // Countershading: light falls on the back, so nature darkens it.
        const dorsal = T.MathUtils.smoothstep(-n.z * 0.8 + n.y * 0.5, -0.1, 0.8);
        const belly = T.MathUtils.smoothstep(n.z, 0.2, 0.9) * T.MathUtils.smoothstep(up, 0.35, 0.55) * (1 - T.MathUtils.smoothstep(up, 0.8, 0.9));
        const blot = T.MathUtils.smoothstep(fbm(v.x * 9, v.y * 9, v.z * 9), 0.1, 0.45);
        const fleck = T.MathUtils.smoothstep(fbm(v.x * 31 + 7, v.y * 31, v.z * 31), 0.32, 0.5);
        const dark = 1 - 0.3 * dorsal - 0.2 * blot - 0.12 * fleck;
        r = dark * (1 + 0.12 * belly + 0.05 * blot);
        gr = dark * (1 + 0.1 * belly - 0.02 * blot);
        b = dark * (1 + 0.04 * belly - 0.06 * blot);
      } else {
        // Each region of plate takes its own slight tone. Keyed on position
        // only: the hulls curve smoothly, and a normal-keyed tone would
        // band every curved plate into stripes.
        const cell = hash(Math.floor(v.x * 7), Math.floor(v.y * 7), Math.floor(v.z * 7));
        const panel = 0.95 + 0.08 * cell;
        // Grime gathers low and runs down in streaks; brown-black oil.
        const streak = T.MathUtils.smoothstep(fbm(v.x * 40, v.y * 3, v.z * 40), 0.05, 0.45);
        const grime = Math.min(1, (1 - T.MathUtils.smoothstep(up, 0.05, 0.55)) * 0.7 + 0.35 * streak * (1 - up));
        const shade = panel * (1 - 0.32 * grime);
        r = shade * (1 + 0.04 * grime);
        gr = shade;
        b = shade * (1 - 0.06 * grime);
      }
      col.setXYZ(i, col.getX(i) * r, col.getY(i) * gr, col.getZ(i) * b);
    }
    col.needsUpdate = true;
  });
}

/**
 * The occlusion and edge passes read curvature off the sculpted (marching
 * cubes) skin, which is noisy at the triangle scale, so neighbouring vertices
 * can differ two- or threefold and the skin breaks into pale and dark facets.
 * Blend each vertex toward its neighbours, but only those of a similar tone
 * (a bilateral filter), so the real boundaries such as teeth, claws and
 * horn against skin stay crisp.
 */
function soften(g: T.BufferGeometry, col: T.BufferAttribute | T.InterleavedBufferAttribute) {
  const index = g.getIndex();
  if (!index) return;
  const count = col.count;
  const link: number[][] = Array.from({ length: count }, () => []);
  for (let j = 0; j < index.count; j += 3) {
    const a = index.getX(j), b = index.getX(j + 1), c = index.getX(j + 2);
    link[a].push(b, c);
    link[b].push(a, c);
    link[c].push(a, b);
  }
  let src = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) src.set([col.getX(i), col.getY(i), col.getZ(i)], 3 * i);
  for (let pass = 0; pass < 3; pass++) {
    const out = new Float32Array(src);
    for (let i = 0; i < count; i++) {
      const ri = src[3 * i], gi = src[3 * i + 1], bi = src[3 * i + 2], li = ri + gi + bi;
      let r = ri, gr = gi, b = bi, w = 1;
      for (const k of link[i]) {
        const lk = src[3 * k] + src[3 * k + 1] + src[3 * k + 2];
        // Similar tone: within about 2.6x luminance, and not a hue jump.
        const ratio = Math.abs(Math.log((lk + 1e-3) / (li + 1e-3)));
        const hue = Math.abs(src[3 * k] / (lk + 1e-3) - ri / (li + 1e-3)) + Math.abs(src[3 * k + 2] / (lk + 1e-3) - bi / (li + 1e-3));
        const wk = Math.exp(-((ratio / 0.6) ** 2) - (hue / 0.05) ** 2);
        r += src[3 * k] * wk;
        gr += src[3 * k + 1] * wk;
        b += src[3 * k + 2] * wk;
        w += wk;
      }
      out[3 * i] = r / w;
      out[3 * i + 1] = gr / w;
      out[3 * i + 2] = b / w;
    }
    src = out;
  }
  for (let i = 0; i < count; i++) col.setXYZ(i, src[3 * i], src[3 * i + 1], src[3 * i + 2]);
}

function hash(x: number, y: number, z: number) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Value noise, three octaves, roughly in [-0.6, 0.6]. */
export function fbm(x: number, y: number, z: number) {
  let sum = 0, amp = 0.5;
  for (let o = 0; o < 3; o++) {
    sum += amp * (noise(x, y, z) - 0.5) * 2;
    x *= 2.03; y *= 2.03; z *= 2.03;
    amp *= 0.5;
  }
  return sum;
}

function noise(x: number, y: number, z: number) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), w = fy * fy * (3 - 2 * fy), t = fz * fz * (3 - 2 * fz);
  const c = (a: number, b: number, d: number) => hash(ix + a, iy + b, iz + d);
  const l = (a: number, b: number, k: number) => a + (b - a) * k;
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), w),
    l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), w),
    t,
  );
}
