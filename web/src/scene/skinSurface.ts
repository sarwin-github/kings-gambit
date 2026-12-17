import * as T from "three";
let skin:
  | Pick<T.MeshStandardMaterialParameters, "map" | "bumpMap" | "roughnessMap">
  | undefined;

// Tileable skin detail in object space. Frequency bands separate broad
// pigmentation, branching capillaries and fine pores. Generate once.
export function skinSurface() {
  if (skin) return skin;
  const N = 512,
    color = new Uint8Array(N * N * 4),
    data = new Uint8Array(N * N * 4);
  let seed = 15243;
  function rand() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const noise = Float32Array.from({ length: N * N }, () => rand() * 2 - 1);
  function sample(x: number, y: number, f: number) {
    x *= f;
    y *= f;
    const i = Math.floor(x),
      j = Math.floor(y);
    const a = x - i,
      b = y - j;
    const u = a * a * (3 - 2 * a),
      v = b * b * (3 - 2 * b);
    const at = (x: number, y: number) =>
      noise[(x & (f - 1)) + N * (y & (f - 1))];
    return (
      (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) +
      (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v
    );
  }
  const byte = (n: number) => Math.min(255, Math.max(0, Math.round(n * 255)));
  // Small overlapping scales on a staggered, jittered grid (C across, R down;
  // R even so staggered rows tile). Returns the gap to the nearest border
  // (F2 - F1, in cell units), where in its scale the point sits (-0.5 top to
  // 0.5 bottom) and a per-scale random tone.
  const C = 46, R = 54;
  const hash = (a: number, b: number) => {
    const h = Math.sin(((a % C) + C) % C * 127.1 + (((b % R) + R) % R) * 311.7) * 43758.5453;
    return h - Math.floor(h);
  };
  function scale(x: number, y: number) {
    const row = Math.floor(y * R);
    let f1 = 9, f2 = 9, dy = 0, tone = 0;
    for (let r = row - 1; r <= row + 1; r++) {
      const shift = (((r % 2) + 2) % 2) * 0.5;
      const col = Math.floor(x * C + shift);
      for (let c = col - 1; c <= col + 1; c++) {
        const cx = c - shift + 0.5 + 0.3 * (hash(c, r) - 0.5),
          cy = r + 0.5 + 0.22 * (hash(c + 17, r + 5) - 0.5);
        const ex = x * C - cx, ey = (y * R - cy) * 1.15;
        const d = Math.sqrt(ex * ex + ey * ey);
        if (d < f1) {
          f2 = f1;
          f1 = d;
          dy = ey;
          tone = hash(c + 3, r + 11);
        } else if (d < f2) f2 = d;
      }
    }
    return { gap: f2 - f1, dy, tone };
  }
  for (let i = 0; i < N * N; i++) {
    const x = (i % N) / N,
      y = Math.floor(i / N) / N;
    const u = x + 0.044 * sample(x, y, 8) + 0.008 * sample(x, y, 32);
    const v = y + 0.038 * sample(y, x, 8) + 0.009 * sample(y, x, 32);
    const pigment =
      0.6 * sample(u, v, 16) + 0.33 * sample(x, y, 32) + 0.2 * sample(x, y, 64);
    const grain = sample(x, y, 128) * 0.65 + sample(x, y, 256) * 0.35;
    const vein =
      Math.max(
        0,
        1 - 13 * Math.abs(sample(u, v, 16) + 0.19 * sample(u, v, 64)),
      ) * Math.max(0, 0.55 + sample(x, y, 8));
    const crease = Math.pow(
      1 - Math.abs(sample(x + 0.012 * pigment, y, 64)),
      6,
    );
    const pore = Math.max(0, grain - 0.46) * 1.4;
    // Scales come in patches, fading into smoother skin between them.
    const patch = T.MathUtils.smoothstep(sample(x, y, 4) + 0.35 * sample(x, y, 16), 0.02, 0.34);
    const sc = scale(x, y);
    const groove = (1 - T.MathUtils.smoothstep(sc.gap, 0, 0.11)) * patch;
    // Overlapping, like shingles: each scale's lower lip stands proud.
    const dome = T.MathUtils.smoothstep(sc.gap, 0.02, 0.5) * (0.55 + 0.9 * Math.max(0, sc.dy)) * patch;
    const base =
      (0.72 + pigment * 0.36 + grain * 0.17 - 0.09 * crease - 0.33 * pore * (1 - patch)) *
      (1 - 0.22 * groove + 0.1 * dome + 0.1 * (sc.tone - 0.5) * patch);
    color.set(
      [
        byte(base + 0.057 * grain - 0.095 * vein),
        byte(base - 0.27 * vein),
        byte(base - 0.18 * vein - 0.092 * pigment),
        255,
      ],
      i * 4,
    );
    data.set(
      [
        byte(
          0.56 + 0.18 * pigment + 0.14 * grain * (1 - 0.6 * patch) - 0.18 * crease - 0.52 * pore * (1 - patch) +
            0.34 * dome - 0.3 * groove,
        ),
        // Scale tops are a little glossier than the skin between them.
        byte(0.78 + pigment * 0.17 + grain * 0.08 - 0.16 * dome + 0.08 * groove),
        0,
        255,
      ],
      i * 4,
    );
  }
  function texture(bytes: Uint8Array) {
    const tex = new T.DataTexture(bytes, N, N);
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.magFilter = T.LinearFilter;
    tex.minFilter = T.LinearMipmapLinearFilter;
    tex.needsUpdate = true;
    return Object.assign(tex, { __shared: true });
  }
  const relief = texture(data);
  skin = { map: texture(color), bumpMap: relief, roughnessMap: relief };
  return skin;
}
