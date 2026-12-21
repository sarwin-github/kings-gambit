import * as T from "three";
import { crackField, fbm, lattice } from "./boulderThrow";

/**
 * The monster queen's impaling horns (floorSpikes): a talon of horn grown up
 * out of the floor, curved hard toward its victim, spiral-fluted and ringed
 * with growth bands, streaked along its grain and split by fine fissures.
 *
 * Same conventions as floorSpikes' hornGeometry, so it drops straight in: unit
 * base radius, base on the origin, tip at y = 1, bowing toward +x in base
 * radii. Each call builds its own geometry, material and maps; dispose them
 * with the returned `dispose`.
 */

const { smoothstep, clamp } = T.MathUtils;

const SIDES = 12;
const ROWS = 28;
/** How far the tip bows toward +x, in base radii (about a fifth of a spike's length). */
const BOW = 2.2;
/** A slight sideways sweep, so the curve is not a flat arc. */
const SWEEP = 0.7;

/** Where the horn's centreline is at height y (0..1), in base radii. */
function spine(y: number, out: T.Vector3) {
  return out.set(BOW * Math.pow(y, 1.75), y, SWEEP * y * y * (1 - y) * 2);
}

function geometry(palette: { root: number; mid: number; tip: number }) {
  const positions: number[] = [], uvs: number[] = [], colors: number[] = [], indices: number[] = [];
  const root = new T.Color(palette.root), mid = new T.Color(palette.mid), tip = new T.Color(palette.tip);
  const c = new T.Color(), centre = new T.Vector3();
  for (let j = 0; j <= ROWS; j++) {
    const y = j / ROWS;
    spine(y, centre);
    // Rings stay level (in x and z), like a cone's: the mesh is scaled by radius
    // across and by length along y, so a ring tilted to the curve would be
    // stretched to the length of the spike.
    // Thick at the root, drawn in to a thorn's concave taper, flared at the floor.
    const taper = Math.pow(1 - y, 1.2) * (1 + 0.2 * Math.exp(-y * 12));
    for (let k = 0; k <= SIDES; k++) {
      const a = (k / SIDES) * Math.PI * 2;
      // Two shallow flutes twisting up the horn.
      const flute = 1 + 0.05 * Math.sin(2 * a + y * 5) * (1 - y * 0.7);
      // A few uneven growth ridges round the lower half, canted with the angle
      // so no ring sits level, and fading out well before the point.
      const ridgeAt = y * 16 + 0.9 * Math.sin(a + 1.3) + 0.5 * Math.sin(y * 7);
      const ridges = 1 + 0.03 * Math.pow(Math.max(0, Math.sin(ridgeAt)), 4) * (1 - smoothstep(y, 0.15, 0.5));
      const r = taper * ridges * flute;
      positions.push(centre.x + Math.cos(a) * r, centre.y, centre.z - Math.sin(a) * r);
      uvs.push(k / SIDES, y);
      // Dark horn up most of the length (the lower part is often buried), pale
      // only toward the point.
      c.copy(root).lerp(mid, smoothstep(y, 0.1, 0.7)).lerp(tip, smoothstep(y, 0.72, 0.98));
      colors.push(c.r, c.g, c.b);
      if (j && k) {
        const a0 = (j - 1) * (SIDES + 1) + k - 1, a1 = a0 + 1, b0 = a0 + SIDES + 1, b1 = b0 + 1;
        // Counter-clockwise seen from outside, so the outside is the front face.
        indices.push(a0, a1, b0, a1, b1, b0);
      }
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  // Close the seam: the first and last column share a position, so share a normal.
  const n = geo.getAttribute("normal");
  const v = new T.Vector3(), w = new T.Vector3();
  for (let j = 0; j <= ROWS; j++) {
    const first = j * (SIDES + 1), last = first + SIDES;
    v.fromBufferAttribute(n, first).add(w.fromBufferAttribute(n, last)).normalize();
    n.setXYZ(first, v.x, v.y, v.z);
    n.setXYZ(last, v.x, v.y, v.z);
  }
  geo.computeBoundingSphere();
  return geo;
}

const W = 128, H = 256;

/** Grain, growth bands and fissures: a multiply map over the vertex colours, and its normal map. */
function surfaces() {
  // u runs round the horn and tiles; v runs root to tip and is squashed so
  // the grain streaks along the length.
  const streaks = fbm([24, 48, 96], 503);
  const blotch = fbm([4, 8], 521);
  const bands = fbm([6, 12], 547);
  const fissures = crackField(7, 563), fissureVeins = fbm([3, 6], 587);
  // One value per texel: lattice(n) holds n * n, and H * H covers W * H.
  const speck = lattice(H, 601);
  const height = new Float32Array(W * H);
  const albedo = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const u = x / W, v = y / H, i = y * W + x;
      const grain = streaks(u, v * 0.08);
      // A few faint growth bands near the root, wandering round the horn.
      const band = Math.pow(0.5 + 0.5 * Math.sin(v * 38 + bands(u, v * 0.3) * 9), 10) * (1 - smoothstep(v, 0.2, 0.55));
      // A few fine splits running with the grain, never at the point.
      const split = (1 - smoothstep(fissures(u, v * 0.35), 0.01, 0.045)) *
        smoothstep(fissureVeins(u, v * 0.4), 0.5, 0.64) * (1 - smoothstep(v, 0.6, 0.85));
      height[i] = grain * 0.35 + band * 0.15 - split * 0.6;
      let shade = 0.8 + 0.22 * (grain - 0.5) * 2 + 0.16 * (blotch(u, v * 0.5) - 0.5);
      shade *= 1 - 0.16 * band;
      shade *= 1 - 0.7 * split;
      if (speck[i] > 0.985) shade *= 0.8;
      shade = clamp(shade, 0.25, 1);
      // Warm, slightly yellowed horn.
      albedo[i * 4] = Math.round(shade * 255);
      albedo[i * 4 + 1] = Math.round(shade * 0.95 * 255);
      albedo[i * 4 + 2] = Math.round(shade * 0.86 * 255);
      albedo[i * 4 + 3] = 255;
    }
  const normals = new Uint8Array(W * H * 4);
  const at = (x: number, y: number) => height[clamp(y, 0, H - 1) * W + ((x + W) % W)];
  const n = new T.Vector3();
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      n.set((at(x - 1, y) - at(x + 1, y)) * 5, (at(x, y - 1) - at(x, y + 1)) * 5, 1).normalize();
      const i = (y * W + x) * 4;
      normals[i] = Math.round((n.x * 0.5 + 0.5) * 255);
      normals[i + 1] = Math.round((n.y * 0.5 + 0.5) * 255);
      normals[i + 2] = Math.round((n.z * 0.5 + 0.5) * 255);
      normals[i + 3] = 255;
    }
  const texture = (bytes: Uint8Array, color: boolean) => {
    const t = new T.DataTexture(bytes, W, H);
    t.wrapS = T.RepeatWrapping;
    t.wrapT = T.ClampToEdgeWrapping;
    t.generateMipmaps = true;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.magFilter = T.LinearFilter;
    t.anisotropy = 4;
    if (color) t.colorSpace = T.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { map: texture(albedo, true), normal: texture(normals, false) };
}

/** A curved, ringed, textured horn and its material, built for one effect. */
export function queenHorns(palette: { root: number; mid: number; tip: number }) {
  const { map, normal } = surfaces();
  const material = new T.MeshStandardMaterial({
    vertexColors: true,
    map,
    normalMap: normal,
    normalScale: new T.Vector2(0.8, 0.8),
    roughness: 0.42,
    metalness: 0.04,
    emissive: 0x1e160d,
    transparent: true,
  });
  material.name = "Queen horns";
  const geo = geometry(palette);
  return {
    geometry: geo,
    material,
    dispose() {
      geo.dispose();
      material.dispose();
      map.dispose();
      normal.dispose();
    },
  };
}
