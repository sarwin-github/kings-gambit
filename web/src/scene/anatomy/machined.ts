import * as T from "three";
import { armorSurfaces } from "../armorSurface";

/**
 * The robots' surface atlas. Same four-column layout as armorSurfaces (so
 * finishPlate's UVs apply unchanged), but column 0 is machined hull metal
 * instead of forged plate:
 *
 * - fine brushed streaks running across the panel,
 * - recessed seams on a staggered panel grid, with grime packed into them,
 * - domed rivets at the panel corners,
 * - bright scratches and scuffs where the paint has worn through.
 *
 * Columns 1-3 (cloth, mail, leather) are copied from the shared atlas.
 */
const N = 256;
let shared: ReturnType<typeof armorSurfaces> | undefined;

export function machinedSurfaces() {
  if (shared) return shared;
  const base = armorSurfaces();
  const srcAlbedo = (base.map as T.DataTexture).image.data as Uint8Array;
  const srcData = (base.bumpMap as T.DataTexture).image.data as Uint8Array;
  const albedo = new Uint8Array(srcAlbedo), data = new Uint8Array(srcData);

  let seed = 90127;
  const rng = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const lattice = Float32Array.from({ length: N * N }, () => rng() - 0.5);
  const noise = (x: number, y: number, fx: number, fy = fx) => {
    x *= fx;
    y *= fy;
    const ix = Math.floor(x), iy = Math.floor(y), u = x - ix, v = y - iy;
    const at = (i: number, j: number) => lattice[(((i % N) + N) % N) + N * (((j % N) + N) % N)];
    const a = at(ix, iy) * (1 - u) + at(ix + 1, iy) * u;
    const b = at(ix, iy + 1) * (1 - u) + at(ix + 1, iy + 1) * u;
    return a + (b - a) * v;
  };
  const byte = (n: number) => Math.max(0, Math.min(255, Math.round(n * 255)));
  const smooth = T.MathUtils.smoothstep;

  // Scratches: short straight strokes, mostly near-horizontal (wipes, scrapes).
  const scratch = new Float32Array(N * N);
  for (let i = 0; i < 260; i++) {
    let x = rng() * N, y = rng() * N;
    const angle = (rng() - 0.5) * 0.9 + (rng() < 0.25 ? Math.PI / 2 : 0);
    const dx = Math.cos(angle), dy = Math.sin(angle), length = 6 + rng() * 34, depth = 0.4 + 0.6 * rng();
    for (let j = 0; j < length; j++, x += dx, y += dy)
      scratch[(Math.floor(x) & 255) + N * (Math.floor(y) & 255)] = depth * (1 - j / length / 2);
  }

  // Panels: 2 across, 2 down per tile, alternate rows offset by half a panel.
  const across = 2, down = 2;
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N;
      const row = Math.floor(v * down);
      const pu = u * across + (row % 2) * 0.5, pv = v * down;
      const fu = pu - Math.floor(pu), fv = pv - Math.floor(pv);
      // Distance to the nearest seam, in texels.
      const seamDist = Math.min(fu, 1 - fu) * (N / across), seamDistV = Math.min(fv, 1 - fv) * (N / down);
      const edge = Math.min(seamDist, seamDistV);
      const seam = 1 - smooth(edge, 1.4, 3.2);
      const lip = smooth(edge, 3.2, 4.4) * (1 - smooth(edge, 4.4, 8)); // raised panel edge
      const grime = (1 - smooth(edge, 2, 16)) * (0.6 + 0.8 * Math.max(0, noise(u, v, 24)));
      // Rivets sit just in from each panel corner.
      const ru = Math.min(fu, 1 - fu) * (N / across) - 10, rv = Math.min(fv, 1 - fv) * (N / down) - 10;
      const rivetR = Math.hypot(ru, rv);
      const rivet = 1 - smooth(rivetR, 2.6, 4.2);
      const rivetShade = rivet * (0.55 + 0.45 * smooth(-ru - rv, -4, 4));
      // Brushed grain: stretched noise along u.
      const brushed = noise(u, v, 6, 190) * 0.65 + noise(u, v, 14, 380) * 0.35;
      const blotch = noise(u, v, 5) + 0.5 * noise(u, v, 11);
      const nick = scratch[x + N * y];
      const tone =
        (0.82 + 0.035 * brushed + 0.08 * blotch + 0.05 * lip) * (1 - 0.5 * seam) * (1 - 0.22 * grime) +
        0.28 * nick + 0.18 * rivetShade;
      const k = 4 * (x + y * N * 4);
      albedo[k] = byte(tone * (1 + 0.03 * grime));
      albedo[k + 1] = byte(tone);
      albedo[k + 2] = byte(tone * (1 - 0.05 * grime));
      albedo[k + 3] = 255;
      // Relief: seams sink, panel lips and rivets stand proud, scratches cut.
      data[k] = byte(0.55 + 0.04 * brushed - 0.38 * seam + 0.06 * lip + 0.32 * rivet - 0.14 * nick);
      // Roughness: brushed bare metal mid, grime and seams rough, scratches polished.
      data[k + 1] = byte(0.16 + 0.08 * brushed + 0.06 * blotch + 0.3 * grime + 0.22 * seam - 0.1 * nick - 0.08 * rivet);
      // Polished metal: highlights and dark reflections carry the form, as on
      // cast bronze; grime in the seams dulls it.
      data[k + 2] = byte(0.9 - 0.3 * grime);
      data[k + 3] = 255;
    }
  const make = (bytes: Uint8Array) => {
    const map = new T.DataTexture(bytes, 4 * N, N);
    map.generateMipmaps = true;
    map.minFilter = T.LinearMipmapLinearFilter;
    map.magFilter = T.LinearFilter;
    map.wrapT = T.RepeatWrapping;
    map.needsUpdate = true;
    return Object.assign(map, { __shared: true });
  };
  const surface = make(data);
  shared = { map: make(albedo), roughnessMap: surface, metalnessMap: surface, bumpMap: surface };
  return shared;
}
