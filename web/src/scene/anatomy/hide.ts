import * as T from "three";

/**
 * Colour variation baked into vertex colours, on top of the occlusion and
 * edge passes, for the two armies whose surfaces read as one flat tone.
 *
 * - Monsters get countershading (a darker back and shoulders, a paler belly
 *   and throat, as on most animals) and blotchy mottling.
 * - Robots get weathering keyed on the geometry: grime, oil and rust where
 *   the occlusion and crease bakes found shadow (seams, overlaps, the frame
 *   behind the plates), on undersides and low on the figure; dust on the
 *   feet; wear on exposed edges; sun-faded tops; a slight warm/cool drift and
 *   a panel-to-panel tone shift, so the paint isn't one flat cream. The
 *   atlas (anatomy/machined) adds the fine detail: chips, pits and runs.
 *
 * Both are driven by object-space position and normal, so they need no UVs.
 */
export function bakeHide(root: T.Object3D, army: "monsters" | "robots", paint?: Map<T.Mesh, Float32Array>) {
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
    const flat = paint?.get(m);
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
        const cr = col.getX(i), cg = col.getY(i), cb = col.getZ(i);
        // The lamps glow; leave them clean.
        if (Math.max(cr, cg, cb) > 0.95 || cb > 1.5 * cr) continue;
        // How much the occlusion and crease bakes darkened (below 1) or the
        // edge bake lifted (above 1) this vertex, against its flat paint.
        const was = flat ? flat[3 * i] + flat[3 * i + 1] + flat[3 * i + 2] : 0;
        const ratio = was > 1e-4 ? (cr + cg + cb) / was : 1;
        const shadow = T.MathUtils.smoothstep(1 - ratio, 0.06, 0.6);
        const edge = T.MathUtils.smoothstep(ratio - 1, 0.04, 0.4);
        const under = T.MathUtils.smoothstep(-n.y, 0.05, 0.75), top = T.MathUtils.smoothstep(n.y, 0.35, 0.95);
        const low = 1 - T.MathUtils.smoothstep(up, 0.02, 0.45);
        const lum = (cr + cg + cb) / 3;
        // Each region of plate takes its own slight tone, and the paint
        // drifts warm and cool. Keyed on position only: the hulls curve
        // smoothly, and a normal-keyed tone would band every curved plate
        // into stripes.
        const cell = hash(Math.floor(v.x * 7), Math.floor(v.y * 7), Math.floor(v.z * 7));
        const drift = 0.4 * Math.sin(v.x * 9.1 + 3 * Math.sin(v.y * 6.3)) * Math.sin(v.y * 7.7 + v.z * 8.3);
        // Grime is patchy and runs down in streaks.
        const streak = T.MathUtils.smoothstep(fbm(v.x * 40, v.y * 3, v.z * 40), 0.0, 0.45);
        const patch = 0.6 + 0.8 * T.MathUtils.smoothstep(fbm(v.x * 13, v.y * 13 + 5, v.z * 13), -0.3, 0.35);
        const grime = Math.min(1, (1.1 * shadow + 0.45 * under + 0.5 * low + 0.25 * streak * (1 - up)) * patch);
        // Rust where water sits: in the seams, on undersides and low down.
        // (Noise only where it can show: this runs over every vertex.)
        const wet = 0.75 * shadow + 0.5 * under + 0.35 * low;
        const rust = wet > 0.01 ? Math.min(0.65, wet * 1.6 * T.MathUtils.smoothstep(fbm(v.x * 17 + 9, v.y * 17, v.z * 17), -0.05, 0.3)) : 0;
        // Darker and dirtier toward the bottom, darker under the plates and
        // deeper in the overlaps; sun-faded on top.
        const shade = (0.95 + 0.07 * cell) * (0.74 + 0.26 * T.MathUtils.smoothstep(up, 0, 0.55)) *
          (1 - 0.2 * under) * (1 - 0.28 * shadow) * (1 - 0.38 * grime) * (1 + 0.07 * top);
        r = cr * shade * (1 + 0.035 * drift + 0.03 * grime);
        gr = cg * shade * (1 + 0.005 * drift);
        b = cb * shade * (1 - 0.04 * drift - 0.08 * grime);
        // Faded: toward a paler grey on top.
        const fade = 0.18 * top;
        const pale = lum * 1.05;
        r += (pale - r) * fade; gr += (pale - gr) * fade; b += (pale * 1.02 - b) * fade;
        // Exposed edges: chipped down to the dark steel on pale paint,
        // scuffed lighter on dark paint. Broken up, never a clean line.
        const exposed = edge * (1 - shadow);
        const wear = exposed > 0.01 ? exposed * T.MathUtils.smoothstep(fbm(v.x * 31, v.y * 31 + 2, v.z * 31), -0.1, 0.25) : 0;
        const metal = lum > 0.2 ? 0.1 : Math.max(lum * 2.2, 0.12);
        const worn = Math.min(0.7, (lum > 0.2 ? 0.65 : 0.55) * wear);
        r += (metal - r) * worn; gr += (metal - gr) * worn; b += (metal * 1.05 - b) * worn;
        // Rust: dark brown, kept in the shadow it sits in.
        const keep = 0.55 + 0.45 * (1 - shadow);
        r += (0.16 * keep - r) * rust; gr += (0.065 * keep - gr) * rust; b += (0.028 * keep - b) * rust;
        // Dust on the feet: lightens dark paint, dulls pale paint.
        const dust = (1 - T.MathUtils.smoothstep(up, 0.015, 0.16)) * (0.55 + 0.45 * patch / 1.4) * 0.34 * (1 - 0.6 * under);
        r += (0.15 - r) * dust; gr += (0.128 - gr) * dust; b += (0.095 - b) * dust;
        col.setXYZ(i, r, gr, b);
        continue;
      }
      col.setXYZ(i, col.getX(i) * r, col.getY(i) * gr, col.getZ(i) * b);
    }
    col.needsUpdate = true;
  });
}

/**
 * Each mesh's flat vertex colours, before the occlusion and edge bakes: the
 * robots' weathering reads how far those bakes shaded each vertex.
 */
export function paintOf(root: T.Object3D) {
  const out = new Map<T.Mesh, Float32Array>();
  root.traverse((o) => {
    const m = o as T.Mesh;
    const col = m.isMesh ? m.geometry?.getAttribute("color") : undefined;
    if (!col) return;
    const a = new Float32Array(col.count * 3);
    for (let i = 0; i < col.count; i++) a.set([col.getX(i), col.getY(i), col.getZ(i)], 3 * i);
    out.set(m, a);
  });
  return out;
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
