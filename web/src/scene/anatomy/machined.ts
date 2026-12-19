import * as T from "three";
import { armorSurfaces } from "../armorSurface";

/**
 * The robots' surface atlas. Same four-column layout as armorSurfaces (so
 * finishPlate's UVs apply unchanged), but column 0 is the painted hull
 * instead of forged plate. It only carries what any weathered plate shows
 * all over; where the grime, rust and wear gather (seams, undersides, worn
 * edges, the feet) is baked per vertex from the geometry (anatomy/hide):
 *
 * - a satin paint with a fine orange-peel grain, faint mottling, and oily
 *   (glossier) versus matte patches, so it doesn't read as plastic;
 * - faint rain-wash streaks running down the plate;
 * - battle damage: many tiny nicks and a few larger gouges, each a dark
 *   primer/steel core inside a thin, raised, brighter paint rim;
 * - rust that starts in pits and in some of the chips and bleeds down in
 *   thin, fading streaks (the hull projection's v runs up the figure, so
 *   texture "down" is world down), dark brown at the source, orange below;
 * - fine scratches showing bare, metallic steel.
 *
 * Column 1 retains the sensor finish. Columns 2 and 3 are the weapons' coated
 * frame and machined steel (robotWeapon).
 */
const N = 256;
let shared: ReturnType<typeof armorSurfaces> | undefined;

// Project in the bind pose. Bevels share the same coordinates as the
// adjacent broad faces, regardless of their split normals.
export function mapHull(g: T.BufferGeometry) {
  const p = g.getAttribute("position");
  const uv = new Float32Array(2*p.count);
  let lo = Infinity, hi = -Infinity;
  for (let i=0; i<p.count; i++) {
    const u = p.getX(i) + 0.73*p.getZ(i);
    lo = Math.min(lo,u);
    hi = Math.max(hi,u);
    uv[2*i] = u;
    uv[2*i+1] = 2.6*p.getY(i) - 1.48*p.getZ(i);
  }
  const scale = Math.min(2.35, 0.94/Math.max(0.001,hi-lo));
  const centre = (hi+lo)/2;
  const offset = 0.5 + (0.46 - (hi-lo)*scale/2)*0.8*Math.sin(centre*18);
  for (let i=0; i<p.count; i++) uv[2*i] = (offset + (uv[2*i]-centre)*scale)/4;
  g.setAttribute("uv",new T.BufferAttribute(uv,2));
}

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

  // Tileable value noise for the hull: the lattice wraps every fx cells
  // across and fy up, so the hull's vertical repeat (wrapT) has no seam.
  const tile = (u: number, v: number, fx: number, fy = fx) => {
    const x = u * fx, y = v * fy, ix = Math.floor(x), iy = Math.floor(y);
    let s = x - ix, t = y - iy;
    s = s * s * (3 - 2 * s);
    t = t * t * (3 - 2 * t);
    const at = (i: number, j: number) => lattice[(((i % fx) + fx) % fx) + N * (((j % fy) + fy) % fy)];
    const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * s;
    const b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * s;
    return a + (b - a) * t;
  };

  // Chips, rust pits and their runs, stamped into wrapping buffers. Own
  // generator, so the weapon columns' random sequence is untouched.
  let seed2 = 51713;
  const rng2 = () => (seed2 = (Math.imul(seed2, 1664525) + 1013904223) >>> 0) / 4294967296;
  const chips = new Float32Array(N * N), rims = new Float32Array(N * N);
  const pits = new Float32Array(N * N), runs = new Float32Array(N * N);
  const put = (buf: Float32Array, x: number, y: number, a: number) => {
    const i = (x & 255) + N * (y & 255);
    if (a > buf[i]) buf[i] = a;
  };
  // A ragged blob, stretched along `angle` by `stretch`. Calls back with
  // the normalised distance (1 at the blob's edge) of every texel near it.
  const blob = (cx: number, cy: number, r: number, stretch: number, angle: number, reach: number, at: (x: number, y: number, d: number) => void) => {
    const c = Math.cos(angle), sn = Math.sin(angle), span = Math.ceil(reach * r * stretch) + 1;
    for (let dy = -span; dy <= span; dy++)
      for (let dx = -span; dx <= span; dx++) {
        const x = Math.floor(cx) + dx, y = Math.floor(cy) + dy;
        const along = (dx * c + dy * sn) / stretch, across = -dx * sn + dy * c;
        const ragged = 0.55 + 0.5 * (tile((x & 255) / N, (y & 255) / N, 32) + 0.5) + 0.35 * (tile((x & 255) / N, (y & 255) / N, 128) + 0.5);
        at(x, y, Math.hypot(along, across) / (r * ragged));
      }
  };
  // A rust run bleeding down from (cx, cy): tapering, wandering a little,
  // broken up along its length.
  const bleed = (cx: number, cy: number, length: number, width: number, strength: number) => {
    let x = cx;
    for (let j = 0; j < length; j++) {
      x += (rng2() - 0.5) * 0.45;
      const fade = strength * Math.pow(1 - j / length, 1.4) * (0.75 + 0.5 * (tile(cx / N, (cy - j) / N, 64) + 0.5));
      const w = width * (1 - 0.45 * j / length);
      for (let dx = -3; dx <= 3; dx++) {
        const across = Math.abs(Math.floor(x) + dx + 0.5 - x) / w;
        if (across < 1) put(runs, Math.floor(x) + dx, Math.floor(cy - j), fade * (1 - across * across));
      }
    }
  };
  const chip = (cx: number, cy: number, r: number, stretch: number) => {
    const angle = rng2() * Math.PI;
    blob(cx, cy, r, stretch, angle, 1.9, (x, y, d) => {
      if (d < 1) put(chips, x, y, Math.min(1, 2.2 * (1 - d)));
      else if (d < 1 + 1.1 / r + 0.12) put(rims, x, y, 1);
    });
    // Bigger chips have had time to rust: some bleed a streak.
    if (r > 1.5 && rng2() < 0.5) bleed(cx, cy - r * 0.6, 10 + rng2() * 45, 0.5 + 0.25 * r, 0.8);
  };
  // Battered patches, where hits landed: a few chips amid a spray of nicks.
  for (let i = 0; i < 18; i++) {
    const cx = rng2() * N, cy = rng2() * N, spread = 6 + rng2() * 12;
    const at = () => [cx + (rng2() + rng2() - 1) * spread, cy + (rng2() + rng2() - 1) * spread];
    for (let j = 0, n = 1 + Math.floor(rng2() * 3); j < n; j++) { const [x, y] = at(); chip(x, y, 1.4 + rng2() * 2.4, 1 + rng2() * 1.3); }
    for (let j = 0, n = 6 + Math.floor(rng2() * 9); j < n; j++) { const [x, y] = at(); chip(x, y, 0.5 + rng2() * 0.8, 1 + rng2()); }
  }
  for (let i = 0; i < 45; i++) chip(rng2() * N, rng2() * N, 0.4 + rng2() * 0.6, 1 + rng2()); // stray nicks
  for (let i = 0; i < 6; i++) chip(rng2() * N, rng2() * N, 1.8 + rng2() * 1.4, 2.6 + rng2() * 1.6); // gouges
  for (let i = 0; i < 52; i++) {
    const cx = rng2() * N, cy = rng2() * N, r = 1 + rng2() * 2.4;
    blob(cx, cy, r, 1, 0, 2.2, (x, y, d) => {
      if (d < 1) put(pits, x, y, 1 - d * d);
      if (d < 2.1) put(runs, x, y, 0.65 * (1 - d / 2.1)); // halo
    });
    bleed(cx, cy, 20 + rng2() * 80 * (0.4 + r / 3), 0.7 + 0.45 * r, 1);
  }

  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N;
      const grain = noise(u,v,112);
      const blotch = noise(u, v, 5) + 0.5 * noise(u, v, 11);
      const nick = scratch[x + N * y];
      const k = 4 * (x + y * N * 4);

      // Column 0: the painted hull. Vertex colour gives the paint its hue
      // (and the bakes their grime); this is the paint's own surface.
      const at = x + N * y;
      const peel = tile(u, v, 128) + 0.5 * tile(u, v, 64);
      const mottle = tile(u, v, 4, 3) + 0.6 * tile(u, v, 9, 7) + 0.3 * tile(u, v, 19, 15);
      const sheen = smooth(tile(u, v, 5, 4) + 0.45 * tile(u, v, 13, 10), 0.08, 0.36);
      // Rain wash: thin vertical streaks, in loose groups.
      const wash = smooth(tile(u, v, 48, 2) + 0.5 * tile(u, v, 96, 3), 0.12, 0.42) *
        smooth(tile(u, v, 6, 2), -0.12, 0.25);
      const scratchMark = 0.35 * nick;
      const core = chips[at], rim = rims[at] * (1 - core);
      const bare = Math.min(1, core + scratchMark);
      const pit = pits[at], run = runs[at] * (0.7 + 0.6 * (tile(u, v, 128) + 0.5));
      const rust = Math.min(1, run + pit);
      const paint = 0.9 + 0.035 * mottle + 0.03 * peel - 0.04 * sheen - 0.12 * wash + 0.1 * rim;
      // Chip cores: dark primer and steel, mottled; scratches brighter steel.
      const steel = core > scratchMark ? 0.36 + 0.1 * (grain + 0.5) + 0.06 * tile(u, v, 32) : 0.7 + 0.15 * nick;
      const base = paint + (steel - paint) * bare;
      // Oxide: dark brown scale at the source, orange where it thins out.
      const thin = 1 - Math.min(1, 1.6 * pit + 0.5 * runs[at]);
      const scale = 0.8 + 0.45 * (grain + 0.5);
      const oxide = [(0.34 + 0.34 * thin) * scale, (0.13 + 0.18 * thin) * scale, (0.06 + 0.07 * thin) * scale];
      const cover = Math.min(1, 0.9 * rust);
      albedo[k] = byte(base + (oxide[0] - base) * cover);
      albedo[k+1] = byte(base * (1 - 0.012 * wash) + (oxide[1] - base) * cover);
      albedo[k+2] = byte(base * (1 - 0.03 * wash) + (oxide[2] - base) * cover);
      albedo[k+3] = 255;
      // Bump: the paint's peel, a raised rim and a step down into each chip,
      // pitted, scaly rust.
      data[k] = byte(0.55 + 0.03 * peel + 0.01 * mottle + 0.05 * rim - 0.12 * core - 0.06 * nick - 0.12 * pit + 0.04 * rust * grain);
      // Roughness: satin paint, glossier where oily, matte in the wash and
      // rust, smoother on bare steel.
      data[k+1] = byte(0.43 + 0.05 * mottle + 0.04 * peel - 0.17 * sheen + 0.12 * wash + 0.38 * rust - 0.12 * bare);
      // Metalness (x the material's 0.78): the paint mostly dielectric, bare
      // steel fully metallic, rust not at all.
      data[k+2] = byte((0.58 + 0.42 * bare) * (1 - 0.9 * rust));
      data[k+3] = 255;

      // Weapon tiles run along the barrel or blade (robotWeapon).
      // Column 2: the ceramic-coated frame. A fine, even blasted grain with
      // a satin sheen; the coating is non-metallic, and bare metal shows
      // only in the scratches and scuffs worn through it.
      // Column 3: machined steel and brass. Lathe/brush lines along the
      // part, a low, streaky roughness, fully metallic.
      const brush = noise(u,v,5,124);
      const lathe = noise(u,v,3,260)*0.6 + noise(u,v,9,520)*0.4;
      const speck = noise(u,v,150) + 0.6*noise(u,v,61);
      const scuff = smooth(grain + noise(u,v,35)*0.6,0.4,0.66);
      const oil = smooth(blotch + 0.35*grain,0.12,0.51);
      for (const column of [2,3]) {
        const steel = column === 3;
        const q = k + 4*N*column;
        const worn = Math.min(1, 0.85*nick + 0.45*scuff);
        if (steel) {
          const value = 0.95 + 0.12*lathe + 0.05*grain + 0.2*nick - 0.06*oil;
          albedo[q] = byte(value*0.97);
          albedo[q+1] = byte(value);
          albedo[q+2] = byte(value*1.03);
          data[q] = byte(0.52 + 0.04*lathe - 0.1*nick);
          data[q+1] = byte(0.25 + 0.14*lathe + 0.08*oil - 0.08*nick);
          data[q+2] = byte(0.98);
        } else {
          const value = 0.9 + 0.07*speck + 0.035*blotch + 0.32*worn - 0.05*oil;
          albedo[q] = byte(value*0.98);
          albedo[q+1] = byte(value);
          albedo[q+2] = byte(value*1.025);
          data[q] = byte(0.53 + 0.05*speck - 0.12*nick - 0.04*scuff);
          data[q+1] = byte(0.6 + 0.1*speck + 0.05*brush - 0.34*worn);
          data[q+2] = byte(0.32 + 0.66*worn);
        }
        albedo[q+3] = data[q+3] = 255;
      }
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
