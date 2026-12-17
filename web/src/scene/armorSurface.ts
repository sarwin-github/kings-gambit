import * as T from "three";

// A shared linear atlas. Columns are brushed iron, woven wool, ring mail
// and leather. Bake the wear once instead of computing noise every frame.
const N = 256;
type ArmorMaps = Pick<
  T.MeshStandardMaterialParameters,
  "map" | "roughnessMap" | "metalnessMap" | "bumpMap"
>;
const atlases: Partial<Record<"standard" | "templar" | "coif", ArmorMaps>> = {};
export function armorSurfaces(templar = false, coif = false) {
  const key = coif ? "coif" : templar ? "templar" : "standard";
  const existing = atlases[key];
  if (existing) return existing;
  const albedo = new Uint8Array(N * N * 16),
    data = new Uint8Array(albedo.length);
  let seed = 7279;
  const rng = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const lattice = Float32Array.from({ length: N * N }, () => rng() - 0.5);
  function noise(x: number, y: number, f: number) {
    x *= f;
    y *= f;
    const ix = Math.floor(x),
      iy = Math.floor(y),
      u = x - ix,
      v = y - iy;
    const at = (i: number, j: number) =>
      lattice[((i + N) % N) + N * ((j + N) % N)];
    const a = at(ix, iy) * (1 - u) + at(ix + 1, iy) * u;
    const b = at(ix, iy + 1) * (1 - u) + at(ix + 1, iy + 1) * u;
    return a + (b - a) * v;
  }
  const byte = (n: number) => Math.max(0, Math.min(255, Math.round(n * 255)));
  const scratches = new Uint8Array(N * N);
  for (let i = 0; i < 600; i++) {
    const x = rng() * N,
      y = rng() * N,
      dx = rng() - 0.5,
      dy = rng() - 0.5;
    const length = rng() * 72;
    for (let j = 0; j < length; j++)
      scratches[
        (Math.floor(x + j * dx) & 255) + N * (Math.floor(y + j * dy) & 255)
      ] = rng() * 220;
  }
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = x / N,
        v = y / N;
      // Plate UVs stretch about 3x across the column, so squash v to keep the
      // wear patches round on the model (unsquashed, they read as fur streaks).
      const wear =
        noise(u, v * 0.33, 7) +
        0.58 * noise(u, v * 0.33, 18) +
        0.32 * noise(u, v * 0.33, 52) +
        0.19 * noise(u, v * 0.33, 112);
      const grit = (rng() - 0.5) * 0.22,
        nick = scratches[x + N * y] / 255;
      const weave =
        Math.sin((2 * Math.PI * x) / 4) * Math.cos((2 * Math.PI * y) / 4);
      const row = Math.floor(y / 8);
      const mail = Math.hypot(
        (((x + 6 * (row % 2)) % 12) - 6) / 5,
        ((y % 8) - 4) / 3.6,
      );
      const ring = Math.max(0, 1 - 3 * Math.abs(mail - 0.83));
      function put(
        layer: number,
        tone: number,
        relief: number,
        rough: number,
        metal: number,
      ) {
        const k = 4 * (x + N * layer + y * N * 4);
        albedo[k] = byte(tone);
        albedo[k + 1] = byte(tone * (1 + 0.045 * wear));
        albedo[k + 2] = byte(tone * (1 + 0.12 * wear));
        albedo[k + 3] = 255;
        data[k] = byte(relief);
        data[k + 1] = byte(rough);
        data[k + 2] = byte(metal);
        data[k + 3] = 255;
      }
      // Forged plate: broad, soft tarnish and a few bright scratches. Low
      // per-texel grit, or the bump map turns it into a matted pelt.
      put(
        0,
        0.74 + wear * 0.24 + grit * 0.35 + nick * 0.32,
        0.52 + wear * 0.06 + grit * 0.12 - nick * 0.3,
        (templar ? 0.55 : 0.36) - wear * 0.16 + grit * 0.4 - nick * 0.15,
        (templar ? 0.46 : 0.74) + wear * 0.12,
      );
      // Wool and linen: no visible weave (a 4px lattice read as a mesh at
      // close range). Cloth UVs stretch about 3x vertically, so sample the
      // noise squashed in v to keep the grain round on the model. Fine fibre
      // grain, warp streaks running down the cloth, and soft slubs.
      const fibre = noise(u, v * 0.33, 96) + 0.6 * noise(u, v * 0.33, 192);
      const streak = noise(u * 0.18, v * 0.33, 128) * 0.7 + noise(u * 0.35, v * 0.33, 64) * 0.3;
      const slub = noise(u, v * 0.33, 24);
      put(
        1,
        0.74 + wear * 0.3 + fibre * 0.07 + streak * 0.09 + slub * 0.05 + grit * 0.45 + weave * 0.012,
        0.5 + fibre * 0.16 + streak * 0.1 + wear * 0.16,
        0.9 + fibre * 0.05,
        0,
      );

      // Riveted 4-in-1 mail. UVs stretch down the column (about 2x on the
      // mail), so rings are drawn 2x taller than wide to come out round. Each
      // row is offset half a ring and hangs over the row above it, like
      // scales; the wire has a rounded profile, catches light on its upper
      // arc and falls into shadow underneath, and the gaps between rings
      // are dark holes. Pitches divide 256, so the column tiles seamlessly.
      {
        const px = 8, py = 8, R = 3.3, w = 0.95;
        const row0 = Math.floor(y / py);
        let hit = 0, tone = 0.035, relief = 0.08;
        // Later (lower) rows overlay earlier ones: test them last.
        for (let dr = -1; dr <= 1; dr++) {
          const r = row0 + dr, shift = (((r % 2) + 2) % 2) * (px / 2);
          const cy = r * py + py / 2;
          const col = Math.floor((x - shift) / px);
          for (let dc = -1; dc <= 1; dc++) {
            const cx = (col + dc) * px + shift + px / 2;
            // The collar's UVs follow the surface. Interleave tilted oval links
            // with alternating lean instead of stretching a flat ring projection.
            const dx = coif ? (x - cx) * 0.69 : x - cx;
            const dy = coif ? (y - cy) + (r % 2 ? 0.32 : -0.32) * dx : (y - cy) / 2;
            const d = Math.hypot(dx, dy);
            const across = (d - R) / w;
            if (Math.abs(across) >= 1) continue;
            const profile = Math.sqrt(1 - across * across);
            // Per-ring tarnish, stable across the tile.
            const id = (((r % 32) + 32) % 32) * 32 + (((col + dc) % 32) + 32) % 32;
            const tarnish = 0.82 + 0.3 * Math.abs(Math.sin(id * 12.9898) * 43758.5453 % 1);
            const lit = 0.5 + 0.5 * (-dy / R);
            hit = 1;
            tone = (0.16 + 0.62 * lit * profile + 0.1 * profile) * tarnish;
            relief = 0.3 + 0.62 * profile;
          }
        }
        // Fine mail at the throat sits in the helmet's shade. Broaden the
        // highlights so the links stay readable at grazing angles.
        put(2, coif ? 0.105 + tone * 0.62 + grit * 0.1 : tone + grit * 0.05, relief,
          hit ? (coif ? 0.58 : 0.34) - 0.08 * wear : 0.8,
          hit ? (coif ? 0.52 : 0.88) : 0.2);
      }
      put(3, 0.66 + wear * 0.32 + grit * 0.5, 0.45 + wear * 0.22 + grit * 0.4, 0.72, 0.05);
    }
  function make(bytes: Uint8Array) {
    const map = new T.DataTexture(bytes, 4 * N, N);
    map.generateMipmaps = true;
    map.minFilter = T.LinearMipmapLinearFilter;
    map.magFilter = T.LinearFilter;
    map.wrapT = T.RepeatWrapping;
    map.needsUpdate = true;
    return Object.assign(map, { __shared: true });
  }
  const surface = make(data);
  const shared = {
    map: make(albedo),
    roughnessMap: surface,
    metalnessMap: surface,
    bumpMap: surface,
  };
  atlases[key] = shared;
  return shared;
}

const wool = [0xf1e8d2, 0x23232a, 0xb3ac99, 0x41414a, 0x29272b, 0xe2dace, 0xece0b2, 0x56452a, 0xbca974, 0x6c5834,
  // The wizards' cloak and its embroidered band (anatomy/cloak).
  0x8d97a6, 0x6c7482, 0x1c2433, 0x2a3242, 0xb8bfca, 0x2f3a4f, 0xe8e0c8, 0x5a1f24,
  // The wizards' dyed hoods (bishop, knight, queen) and their linings.
  0xc3cedd, 0x1d2738, 0xd9b5a8, 0x33234a, 0xeee3bb, 0x3e3724, 0x8792a4, 0x2f3c52, 0x9c6f66, 0x4c3868, 0xb9a774, 0x5b4f2e,
  // The Templar queen's red-brown skirt and its lining.
  0x9a5032, 0x5a2a1c, 0x6e3522, 0x3a1b12,
  // The Templar queen's red bodice and its cream and tan lacing.
  0x8c2f24, 0x4a1b16, 0xe8dcc0, 0xb89a6a, 0xe7b4a2,
  // The Templar queen's candle: wax, wick and the wick marker (anatomy/candle).
  0xefe6dc, 0x2a2018, 0xfff4c0,
  // The Templar queen's bare skin: shoulders, arms and hands (anatomy/ladyBodice).
  0xcf8a6f];
export function finishPlate(g: T.BufferGeometry, color: number) {
  const p = g.getAttribute("position");
  const layer =
    wool.includes(color) || color === 0x00deff || color === 0xa25aff
      ? 1
      : [0x3e3c39, 0xb7b8b7, 0x646771].includes(color)
        ? 2
        : [
              0x79716a, 0x625b5a, 0xbcae94, 0x827878, 0x574e53, 0x504242,
              0x69595a, 0x65555b, 0xb8ada0, 0xcfc1a6, 0x473328, 0x757060,
              0x574e46, 0x362b29, 0xd5bd94, 0x9d815c,
            ].includes(color)
          ? 3
          : 0;
  const uv = new Float32Array(p.count * 2);
  const normals = g.getAttribute("normal");
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);

    if (layer === 2) {
      uv[i * 2] = (2.5 + 1.56 * x + 0.074 * z) / 4;
      uv[i * 2 + 1] = y * 1.94;
      continue;
    }
    // Blend the horizontal projection by facing: front/back faces map x,
    // side faces map z. A fixed x projection collapses on side faces and
    // smears one texel column into stripes.
    let across = 0.76 * x + 0.14 * z;
    if (normals) {
      const nx = normals.getX(i) ** 2, nz = normals.getZ(i) ** 2;
      if (nx + nz > 1e-4) across = (0.76 * x * nz + 0.76 * z * nx) / (nx + nz) + 0.14 * z * (nz / (nx + nz));
    }
    uv[i * 2] = (layer + 0.5 + across) / 4;
    uv[i * 2 + 1] = y * 2.35 + 0.47 * z;
  }
  g.setAttribute("uv", new T.BufferAttribute(uv, 2));
}

// Fit the armor to a wider stance, with the leading foot and shield forward.
// This transform is baked before binding the idle, walk and attack tracks.
export function fitPlate(g: T.BufferGeometry, part: string, rook: boolean) {
  const p = g.getAttribute("position");
  const boot = part.startsWith("Boot");
  const side = part.endsWith("L") ? 1 : -1;
  const leg = rook ? 1.09 : 1.29;
  const width = rook ? 1 : 0.795;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    if (boot) {
      const reach = Math.max(0, 1 - y / 0.43);
      x += side * reach * (rook ? 0.067 : 0.063);
      z -= side * reach * 0.085;
    }
    if (part === "Torso" && !rook && y > 0.864) {
      x *= 0.9;
      z = z * 0.85 + 0.024;
      y = 0.864 + (y - 0.864) * 0.82;
    }
    const length = Math.min(0.45, y) * (leg - 1);
    p.setXYZ(i, x * width, y + length, z * (rook ? 1 : 0.9));
  }
  g.computeVertexNormals();
}
