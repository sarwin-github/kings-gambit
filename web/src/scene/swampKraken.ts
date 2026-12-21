import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// A kraken lurking in the Hollow Mire water beside the board. Its arms rise
// through the opaque water plane (everything below `waterY` is hidden by it),
// probe, curl and slide back under, each on its own rhythm. Arms are tubes
// rebuilt on the CPU every tick along a spine integrated from two curvature
// fields, so the sucker side always stays on the inside of the curl.

export interface SwampKraken {
  readonly root: T.Group;
  tick: (time: number) => void;
  dispose: () => void;
}

export interface SwampKrakenOptions {
  /** Height of the water surface in the parent's space. */
  waterY: number;
  /** Varies the rhythm so two krakens never move alike. */
  seed?: number;
}

const TAU = Math.PI * 2;
const SEGMENTS = 20;          // rings along an arm
const SIDES = 8;              // vertices round each ring (plus a seam copy)
const RING = SIDES + 1;
const ARM_RATIO = 14;         // arm length / base radius; the sucker texture assumes it
const SPAN = ARM_RATIO / TAU; // arm length measured in base circumferences

const clamp01 = (x: number) => x < 0 ? 0 : x > 1 ? 1 : x;
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const fract = (x: number) => x - Math.floor(x);
/** Arm radius along its length, as a fraction of the base radius. */
const profile = (s: number) => 0.075 + 0.925 * Math.pow(1 - s, 0.85);

function hash(x: number, y: number, z: number, seed: number) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^
    Math.imul(z | 0, 2147483647) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const wrap = (i: number, p: number) => p ? ((i % p) + p) % p : i;

/** 2D value noise; periodic in x / y when px / py are non-zero. */
function noise2(x: number, y: number, px: number, py: number, seed: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const x0 = wrap(ix, px), x1 = wrap(ix + 1, px), y0 = wrap(iy, py), y1 = wrap(iy + 1, py);
  const a = hash(x0, y0, 0, seed), b = hash(x1, y0, 0, seed);
  const c = hash(x0, y1, 0, seed), d = hash(x1, y1, 0, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function fbm2(x: number, y: number, px: number, py: number, seed: number, octaves: number) {
  let sum = 0, norm = 0, amp = 0.5;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise2(x, y, px, py, seed + o * 31);
    norm += amp; x *= 2; y *= 2; px *= 2; py *= 2; amp *= 0.5;
  }
  return sum / norm;
}
function noise3(x: number, y: number, z: number, seed: number) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const layer = (k: number) => lerp(
    lerp(hash(ix, iy, k, seed), hash(ix + 1, iy, k, seed), ux),
    lerp(hash(ix, iy + 1, k, seed), hash(ix + 1, iy + 1, k, seed), ux), uy);
  return lerp(layer(iz), layer(iz + 1), uz);
}
function fbm3(x: number, y: number, z: number, seed: number, octaves: number) {
  let sum = 0, norm = 0, amp = 0.5;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise3(x, y, z, seed + o * 31);
    norm += amp; x *= 2; y *= 2; z *= 2; amp *= 0.5;
  }
  return sum / norm;
}

type Pixels = { width: number; height: number; color: Uint8Array; normal: Uint8Array };

/** Tangent-space normals from a height field (wraps in x and/or y). */
function heightToNormal(h: Float32Array, w: number, hh: number, strength: number, wrapX: boolean, wrapY: boolean) {
  const out = new Uint8Array(w * hh * 4);
  const at = (x: number, y: number) => {
    x = wrapX ? (x + w) % w : Math.min(w - 1, Math.max(0, x));
    y = wrapY ? (y + hh) % hh : Math.min(hh - 1, Math.max(0, y));
    return h[y * w + x];
  };
  for (let y = 0; y < hh; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 0.5 * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 0.5 * strength;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const i = (y * w + x) * 4;
      out[i] = (-dx * inv * 0.5 + 0.5) * 255;
      out[i + 1] = (-dy * inv * 0.5 + 0.5) * 255;
      out[i + 2] = (inv * 0.5 + 0.5) * 255;
      out[i + 3] = 255;
    }
  }
  return out;
}

// Pixel data is shared by both krakens; each still owns its GPU textures.
let armPixels: Pixels | undefined;
let mantlePixels: Pixels | undefined;
let eyePixels: Uint8Array | undefined;
let ripplePixels: Uint8Array | undefined;

/**
 * Arm skin. u runs along the arm, v round it with v = 0.5 on the sucker side.
 * Patterns are laid out in "circumferences travelled" (xi), so spots and
 * suckers shrink with the arm towards the tip instead of stretching.
 */
function* armSkinSteps(): Generator<void> {
  if (armPixels) return;
  const W = 512, H = 256;
  const xi = new Float32Array(W);
  let acc = 0;
  for (let x = 0; x < W; x++) {
    const u0 = x ? (x - 0.5) / W : 0, u1 = (x + 0.5) / W;
    for (let k = 0; k < 6; k++) acc += SPAN / profile(u0 + (u1 - u0) * (k + 0.5) / 6) * (u1 - u0) / 6;
    xi[x] = acc;
  }
  const color = new Uint8Array(W * H * 4), height = new Float32Array(W * H);
  const pitch = 0.118, rowV = 0.057, radius = 0.052;
  for (let y = 0; y < H; y++) {
    if ((y & 15) === 15) yield;
    const v = (y + 0.5) / H;
    const under = Math.cos(TAU * (v - 0.5));
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W, X = xi[x];
      const mott = fbm2(X * 4, v * 4, 0, 4, 11, 4);
      const blot = fbm2(X * 7, v * 7, 0, 7, 23, 3);
      const speck = noise2(X * 38, v * 38, 0, 38, 37);
      const belly = smooth(0.05, 0.6, under + (mott - 0.5) * 0.55);
      // Dorsal skin: near-black olive brown, mottled with rusty blotches and dark specks.
      let r = 28 + 54 * mott, g = 21 + 35 * mott, b = 20 + 27 * mott;
      const rust = smooth(0.56, 0.7, blot) * 0.85;
      r += (112 - r) * rust; g += (58 - g) * rust; b += (44 - b) * rust;
      const dark = smooth(0.72, 0.85, speck) * 0.7;
      r *= 1 - dark; g *= 1 - dark; b *= 1 - dark;
      // Belly: pale, faintly pink grey.
      const pale = 0.86 + 0.22 * mott;
      r += (178 * pale - r) * belly; g += (150 * pale - g) * belly; b += (138 * pale - b) * belly;
      let h = (1 - belly) * (0.55 * smooth(0.6, 0.78, fbm2(X * 14, v * 14, 0, 14, 53, 2)) +
        0.1 * Math.sin(X * TAU * 7 + mott * 3)) + 0.12 * speck;
      // Two staggered rows of suckers down the belly.
      if (u > 0.015) {
        for (const row of [-1, 1]) {
          const offset = row > 0 ? pitch / 2 : 0;
          const k = Math.round((X - offset) / pitch);
          const size = radius * (0.62 + 0.38 * smooth(0, 0.12, u)) * (0.9 + 0.2 * hash(k, row, 1, 7));
          const dx = X - (offset + k * pitch), dv = v - (0.5 + row * rowV);
          const q = Math.sqrt(dx * dx + dv * dv) / size;
          if (q > 1.2) continue;
          const dome = 0.45 * (1 - smooth(0.85, 1.2, q));
          const rim = Math.exp(-(((q - 0.74) / 0.16) ** 2));
          const cup = 1 - smooth(0.22, 0.6, q);
          h = h * smooth(0.8, 1.2, q) + dome + 0.9 * rim - 0.75 * cup;
          const lit = rim * 0.9 + dome * 0.4;
          r += (222 - r) * lit; g += (196 - g) * lit; b += (182 - b) * lit;
          r += (118 - r) * cup; g += (78 - g) * cup; b += (80 - b) * cup;
        }
      }
      const i = (y * W + x) * 4;
      color[i] = Math.min(255, r); color[i + 1] = Math.min(255, g); color[i + 2] = Math.min(255, b); color[i + 3] = 255;
      height[y * W + x] = h;
    }
  }
  yield;
  armPixels = { width: W, height: H, color, normal: heightToNormal(height, W, H, 2.2, false, true) };
}

/** Sphere-mapped mantle skin, sampled in 3D so the poles don't pinch. */
function* mantleSkinSteps(): Generator<void> {
  if (mantlePixels) return;
  const W = 512, H = 256;
  const color = new Uint8Array(W * H * 4), height = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    if ((y & 7) === 7) yield;
    const theta = (1 - (y + 0.5) / H) * Math.PI;
    for (let x = 0; x < W; x++) {
      const phi = (x + 0.5) / W * TAU;
      const dx = -Math.cos(phi) * Math.sin(theta), dy = Math.cos(theta), dz = Math.sin(phi) * Math.sin(theta);
      const mott = fbm3(dx * 3 + 9, dy * 3 + 9, dz * 3 + 9, 61, 3);
      const blot = fbm3(dx * 5 + 9, dy * 5 + 9, dz * 5 + 9, 67, 3);
      const speck = noise3(dx * 30 + 9, dy * 30 + 9, dz * 30 + 9, 71);
      let r = 28 + 58 * mott, g = 21 + 36 * mott, b = 20 + 27 * mott;
      const rust = smooth(0.52, 0.72, blot) * 0.6;
      r += (104 - r) * rust; g += (54 - g) * rust; b += (42 - b) * rust;
      const dark = smooth(0.7, 0.84, speck) * 0.7;
      r *= 1 - dark; g *= 1 - dark; b *= 1 - dark;
      const fold = 1 - Math.abs(fbm3(dx * 2.2 + 3, dy * 2.2 + 3, dz * 2.2 + 3, 79, 3) - 0.5) * 2;
      const wart = smooth(0.6, 0.78, fbm3(dx * 16 + 9, dy * 16 + 9, dz * 16 + 9, 83, 2));
      const crease = 1 - Math.abs(noise3(dx * 9 + 5, dy * 9 + 5, dz * 9 + 5, 89) - 0.5) * 2;
      const i = (y * W + x) * 4;
      color[i + 3] = 255;
      const shade = 1 - 0.25 * smooth(0.82, 1, crease);
      color[i] = r * shade; color[i + 1] = g * shade; color[i + 2] = b * shade;
      height[y * W + x] = 0.9 * wart + 0.8 * smooth(0.8, 1, fold) - 0.5 * smooth(0.8, 1, crease) + 0.15 * speck;
    }
  }
  yield;
  mantlePixels = { width: W, height: H, color, normal: heightToNormal(height, W, H, 1.6, true, false) };
}

/**
 * Generates the shared skin textures in small slices. Run it from a
 * build generator before buildSwampKraken to keep map loading smooth;
 * buildSwampKraken finishes whatever is left synchronously.
 */
export function* prepareSwampKraken(): Generator<void> {
  yield* armSkinSteps();
  yield* mantleSkinSteps();
}

/** Eyeball texture: amber iris with a horizontal slit pupil, facing +z. */
function eyeSkin() {
  if (eyePixels) return eyePixels;
  const W = 128, H = 64, out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const theta = (1 - (y + 0.5) / H) * Math.PI;
    for (let x = 0; x < W; x++) {
      const phi = (x + 0.5) / W * TAU;
      const dx = -Math.cos(phi) * Math.sin(theta), dy = Math.cos(theta), dz = Math.sin(phi) * Math.sin(theta);
      const angle = Math.acos(Math.max(-1, Math.min(1, dz)));
      const streak = noise2(Math.atan2(dy, dx) / TAU * 48 + 48, angle * 6, 48, 0, 5);
      let r = 38, g = 32, b = 28;
      const iris = 1 - smooth(0.66, 0.74, angle);
      const t = angle / 0.7;
      r += (226 - 50 * t - r + 30 * streak) * iris;
      g += (168 - 90 * t - g + 22 * streak) * iris;
      b += (58 - 30 * t - b) * iris;
      const limbus = Math.exp(-(((angle - 0.66) / 0.05) ** 2)) * 0.7;
      r *= 1 - limbus; g *= 1 - limbus; b *= 1 - limbus;
      const pupil = dz > 0 ? 1 - smooth(0.85, 1.05, (dx / 0.34) ** 2 + (dy / 0.085) ** 2) : 0;
      r *= 1 - pupil; g *= 1 - pupil; b *= 1 - pupil;
      const i = (y * W + x) * 4;
      out[i] = Math.max(0, Math.min(255, r)); out[i + 1] = Math.max(0, Math.min(255, g));
      out[i + 2] = Math.max(0, Math.min(255, b)); out[i + 3] = 255;
    }
  }
  return eyePixels = out;
}

/** Soft double ring for the ripples where arms break the surface. */
function rippleSkin() {
  if (ripplePixels) return ripplePixels;
  const S = 64, out = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const d = Math.hypot((x + 0.5) / S * 2 - 1, (y + 0.5) / S * 2 - 1);
      const a = Math.exp(-(((d - 0.82) / 0.07) ** 2)) + 0.4 * Math.exp(-(((d - 0.6) / 0.06) ** 2));
      const i = (y * S + x) * 4;
      out[i] = out[i + 1] = out[i + 2] = 255;
      out[i + 3] = d < 1 ? Math.min(255, a * 255) : 0;
    }
  }
  return ripplePixels = out;
}

function texture(data: Uint8Array, w: number, h: number, srgb: boolean, wrapS: T.Wrapping, wrapT: T.Wrapping) {
  const tex = new T.DataTexture(data, w, h, T.RGBAFormat);
  tex.wrapS = wrapS; tex.wrapT = wrapT;
  tex.magFilter = T.LinearFilter;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  if (srgb) tex.colorSpace = T.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

interface Arm {
  x: number; z: number; length: number; radius: number;
  yaw: number; tilt: number; roll: number; arch: number; curl: number;
  dives: boolean; speed: number; phase: Float32Array;
  sub: number; present: number;
  crossX: number; crossZ: number; crossR: number; crossed: boolean;
}

export function buildSwampKraken({ waterY, seed = 1 }: SwampKrakenOptions): SwampKraken {
  let state = (seed * 9301 + 49297) % 233280 || 1;
  const rand = () => (state = state * 16807 % 2147483647) / 2147483647;
  const root = new T.Group();
  root.name = "swampKraken";

  // --- materials ---------------------------------------------------------------------------
  for (const pending = prepareSwampKraken(); !pending.next().done;);
  const armData = armPixels!, mantleData = mantlePixels!;
  const armMap = texture(armData.color, armData.width, armData.height, true, T.ClampToEdgeWrapping, T.RepeatWrapping);
  const armNormal = texture(armData.normal, armData.width, armData.height, false, T.ClampToEdgeWrapping, T.RepeatWrapping);
  const mantleMap = texture(mantleData.color, mantleData.width, mantleData.height, true, T.RepeatWrapping, T.ClampToEdgeWrapping);
  const mantleNormal = texture(mantleData.normal, mantleData.width, mantleData.height, false, T.RepeatWrapping, T.ClampToEdgeWrapping);
  const eyeMap = texture(eyeSkin(), 128, 64, true, T.RepeatWrapping, T.ClampToEdgeWrapping);
  const rippleMap = texture(rippleSkin(), 64, 64, false, T.ClampToEdgeWrapping, T.ClampToEdgeWrapping);
  // Wet skin: low roughness under a glossy clear coat.
  const armMat = new T.MeshPhysicalMaterial({
    map: armMap, normalMap: armNormal, normalScale: new T.Vector2(1.1, 1.1),
    roughness: 0.44, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.28, envMapIntensity: 0.35,
  });
  const mantleMat = new T.MeshPhysicalMaterial({
    map: mantleMap, normalMap: mantleNormal, normalScale: new T.Vector2(0.9, 0.9),
    roughness: 0.52, metalness: 0, clearcoat: 0.45, clearcoatRoughness: 0.3, envMapIntensity: 0.18,
  });
  const eyeMat = new T.MeshPhysicalMaterial({
    map: eyeMap, emissiveMap: eyeMap, emissive: 0xffffff, emissiveIntensity: 0.45,
    roughness: 0.1, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 0.5,
  });
  const rippleMat = new T.MeshBasicMaterial({
    map: rippleMap, color: 0x9ed8cf, transparent: true, depthWrite: false, blending: T.AdditiveBlending,
  });

  // --- mantle: a lumpy sac leaning back out of the water, eyes low on its front ------------
  const mantleCenter = new T.Vector3(0, waterY - 0.2, -1.05);
  const mantleScale = new T.Vector3(0.8, 1.6, 0.68);
  const lean = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -1.32);
  const sac = new T.SphereGeometry(1, 20, 13);
  {
    const p = sac.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const bump = 1 + 0.07 * (fbm3(x * 1.6 + 4, y * 1.6 + 4, z * 1.6 + 4, 91, 2) - 0.5) * 2;
      // Taper the front (−y) end into the head where the eyes sit.
      const head = 1 - 0.12 * smooth(0, -1, y);
      // ...and bend that end down into the water, so the sac rises behind the eyes.
      const droop = y < 0 ? 0.32 * y * y : 0;
      p.setXYZ(i, x * mantleScale.x * bump * head, y * mantleScale.y * bump,
        z * mantleScale.z * bump * head - droop);
    }
    sac.applyQuaternion(lean);
  }
  // Seat the eyes where the sac meets a ray cast from the board side.
  const probe = new T.Mesh(sac);
  const caster = new T.Raycaster();
  const eyeRadius = 0.074;
  const eyes: { ball: T.Mesh; lid: T.Mesh; yaw: number }[] = [];
  const eyeGeo = new T.SphereGeometry(eyeRadius, 12, 9);
  const lidGeo = new T.SphereGeometry(eyeRadius * 1.16, 12, 4, 0, TAU, 0, Math.PI / 2);
  const sockets: T.BufferGeometry[] = [sac];
  const mantle = new T.Mesh(undefined, mantleMat);
  mantle.position.copy(mantleCenter);
  for (const side of [-1, 1]) {
    caster.set(new T.Vector3(side * 0.34, waterY + 0.17 - mantleCenter.y, 3), new T.Vector3(0, 0, -1));
    const hit = caster.intersectObject(probe)[0];
    const surface = hit ? hit.point.clone() : new T.Vector3(side * 0.34, 0.37, 0.6);
    const out = (hit?.face ? hit.face.normal.clone() : new T.Vector3(0, 0, 1))
      .add(new T.Vector3(0, 0.1, 0.7)).normalize();
    const socket = eyeRadius * 1.7;
    sockets.push(new T.SphereGeometry(socket, 10, 7).scale(1, 0.88, 1)
      .translate(surface.x, surface.y, surface.z));
    const ball = new T.Mesh(eyeGeo, eyeMat);
    ball.position.copy(surface).addScaledVector(out, socket * 0.72);
    ball.rotation.order = "YXZ";
    const lid = new T.Mesh(lidGeo, mantleMat);
    lid.position.copy(ball.position);
    lid.rotation.order = "YXZ";
    mantle.add(ball, lid);
    eyes.push({ ball, lid, yaw: side * 0.42 });
  }
  (probe.material as T.Material).dispose();
  mantle.geometry = mergeGeometries(sockets);
  sockets.forEach(g => g.dispose());
  {
    // Weld normals across the sphere seam so the sac shades smoothly.
    const g = mantle.geometry;
    g.computeVertexNormals();
    const p = g.attributes.position, n = g.attributes.normal;
    const seen = new Map<string, number[]>();
    for (let i = 0; i < p.count; i++) {
      const key = `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
      const list = seen.get(key);
      if (list) list.push(i); else seen.set(key, [i]);
    }
    for (const list of seen.values()) {
      if (list.length < 2) continue;
      let x = 0, y = 0, z = 0;
      for (const i of list) { x += n.getX(i); y += n.getY(i); z += n.getZ(i); }
      const l = Math.hypot(x, y, z) || 1;
      for (const i of list) n.setXYZ(i, x / l, y / l, z / l);
    }
  }
  root.add(mantle);

  // --- arms --------------------------------------------------------------------------------
  // Base spots round the front of the mantle, out to the old creature's span.
  const layout: [number, number, number, number][] = [
    // angle from +z, distance from mantle centre, length, heading bias
    [-0.5, 1.28, 1.45, 0.1], [0.55, 1.3, 1.55, -0.1],
    [-1.12, 1.5, 2.15, 0.25], [1.1, 1.48, 2.05, -0.2],
    [-1.8, 1.55, 2.65, 0.35], [1.86, 1.52, 2.5, -0.3],
  ];
  const arms: Arm[] = layout.map(([angle, distance, length, bias], i) => {
    const phase = new Float32Array(14);
    for (let k = 0; k < phase.length; k++) phase[k] = rand() * TAU;
    return {
      x: Math.sin(angle) * distance, z: mantleCenter.z + Math.cos(angle) * distance * 0.92,
      length: length * (0.94 + rand() * 0.12), radius: 0, yaw: angle * 0.55 + bias,
      tilt: 0.12 + rand() * 0.16, roll: (rand() - 0.5) * 0.9, arch: 0.12 + rand() * 0.4, curl: 6 + rand() * 5,
      dives: i === 1 || i === 4, speed: 0.8 + rand() * 0.45, phase,
      sub: 0, present: 0, crossX: 0, crossZ: 0, crossR: 0, crossed: false,
    };
  });
  for (const arm of arms) arm.radius = arm.length / ARM_RATIO;

  // Rings crowd towards the tip, where the curl is tightest.
  const stations = new Float32Array(SEGMENTS + 1);
  for (let i = 0; i <= SEGMENTS; i++) stations[i] = 1 - Math.pow(1 - i / SEGMENTS, 1.35);
  const ringCos = new Float32Array(RING), ringSin = new Float32Array(RING);
  for (let j = 0; j < RING; j++) {
    const a = TAU * (j / SIDES - 0.5);
    ringCos[j] = Math.cos(a); ringSin[j] = Math.sin(a);
  }
  const perArm = (SEGMENTS + 1) * RING;
  const positions = new Float32Array(arms.length * perArm * 3);
  const normals = new Float32Array(arms.length * perArm * 3);
  const uvs = new Float32Array(arms.length * perArm * 2);
  const index: number[] = [];
  for (let a = 0; a < arms.length; a++) {
    for (let i = 0; i <= SEGMENTS; i++) {
      for (let j = 0; j < RING; j++) {
        const v = a * perArm + i * RING + j;
        uvs[v * 2] = stations[i]; uvs[v * 2 + 1] = j / SIDES;
        if (i < SEGMENTS && j < SIDES) {
          const b = v + 1, c = v + RING, d = c + 1;
          index.push(v, b, c, b, d, c);
        }
      }
    }
  }
  const armGeo = new T.BufferGeometry();
  const positionAttr = new T.BufferAttribute(positions, 3).setUsage(T.DynamicDrawUsage);
  const normalAttr = new T.BufferAttribute(normals, 3).setUsage(T.DynamicDrawUsage);
  armGeo.setAttribute("position", positionAttr);
  armGeo.setAttribute("normal", normalAttr);
  armGeo.setAttribute("uv", new T.BufferAttribute(uvs, 2));
  armGeo.setIndex(index);
  armGeo.boundingSphere = new T.Sphere(new T.Vector3(0, waterY + 0.6, -0.5), 4);
  const armMesh = new T.Mesh(armGeo, armMat);
  root.add(armMesh);

  // --- ripples: two staggered rings per arm where it breaks the surface, two round the head --
  const rippleGeo = new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const ripples = new T.InstancedMesh(rippleGeo, rippleMat, arms.length * 2 + 2);
  ripples.instanceMatrix.setUsage(T.DynamicDrawUsage);
  ripples.frustumCulled = false;
  ripples.renderOrder = 1;
  const tint = new T.Color();
  for (let i = 0; i < ripples.count; i++) ripples.setColorAt(i, tint.setScalar(0));
  root.add(ripples);

  // --- animation ---------------------------------------------------------------------------
  const spine = new Float32Array((SEGMENTS + 1) * 9); // P, N, B per station
  const matrix = new T.Matrix4();
  let last = -1;

  const tick = (time: number) => {
    const dt = last < 0 ? 0 : Math.min(0.1, Math.max(0, time - last));
    last = time;
    for (let a = 0; a < arms.length; a++) {
      const arm = arms[a], p = arm.phase, t = time * arm.speed, L = arm.length;
      // Slow, unsynchronised drivers.
      const yaw = arm.yaw + 0.26 * Math.sin(0.13 * t + p[0]) + 0.12 * Math.sin(0.29 * t + p[1]);
      const tilt = arm.tilt + 0.1 * Math.sin(0.19 * t + p[2]);
      const roll = arm.roll + 0.55 * Math.sin(0.083 * t + p[3]);
      let dive = 0, sub: number;
      if (arm.dives) {
        const cycle = fract(t * 0.034 + p[4] / TAU);
        dive = smooth(0.5, 0.66, cycle) * (1 - smooth(0.8, 0.97, cycle));
        sub = 0.08 + dive * 1.0;
      } else {
        sub = 0.06 + 0.16 * (0.5 + 0.5 * Math.sin(0.15 * t + p[4]));
      }
      const swing = 0.5 + 0.5 * Math.sin(0.21 * t + p[5]);
      const reach = 0.5 + 0.5 * Math.sin(0.47 * t + p[6]);
      const curl = 0.6 + arm.curl * (0.62 * swing * swing + 0.38 * reach) + dive * 5;
      const wave1 = 0.9 + 0.5 * Math.sin(0.11 * t + p[7]);
      const wave2 = 1.3 + 0.6 * Math.sin(0.17 * t + p[8]);
      const flick = 1.4 * Math.sin(1.9 * t + p[9]) + 0.6 * Math.sin(3.1 * t + p[10]);
      const w1 = 0.72 * t + p[11], w2 = 0.58 * t + p[12];

      // Base frame: T rises, leaning toward the heading; N (sucker side) faces the heading.
      const hx = Math.sin(yaw), hz = Math.cos(yaw), ct = Math.cos(tilt), st = Math.sin(tilt);
      let tx = hx * st, ty = ct, tz = hz * st;
      let nx = hx * ct, ny = -st, nz = hz * ct;
      let bx = ty * nz - tz * ny, by = tz * nx - tx * nz, bz = tx * ny - ty * nx;
      {
        const cr = Math.cos(roll), sr = Math.sin(roll);
        const nx2 = nx * cr + bx * sr, ny2 = ny * cr + by * sr, nz2 = nz * cr + bz * sr;
        bx = bx * cr - nx * sr; by = by * cr - ny * sr; bz = bz * cr - nz * sr;
        nx = nx2; ny = ny2; nz = nz2;
      }
      const anchorY = waterY - 0.22;
      let px = arm.x - tx * sub * L, py = anchorY - ty * sub * L, pz = arm.z - tz * sub * L;
      arm.crossed = false;
      for (let i = 0; i <= SEGMENTS; i++) {
        const o = i * 9;
        spine[o] = px; spine[o + 1] = py; spine[o + 2] = pz;
        spine[o + 3] = nx; spine[o + 4] = ny; spine[o + 5] = nz;
        spine[o + 6] = bx; spine[o + 7] = by; spine[o + 8] = bz;
        if (i === SEGMENTS) break;
        const ds = stations[i + 1] - stations[i], s = (stations[i] + stations[i + 1]) * 0.5;
        const tipward = Math.pow(smooth(0.4, 1, s), 1.4);
        const k1 = arm.arch * (0.5 + 0.9 * s) + wave1 * Math.sin(TAU * 0.8 * s - w1) * s +
          curl * 1.9 * tipward + flick * s * s * s * s;
        const k2 = wave2 * Math.sin(TAU * 0.9 * s - w2) * (0.25 + s);
        // Bend toward N (about B), then sideways toward B (about N).
        let c = Math.cos(k1 * ds), d = Math.sin(k1 * ds);
        let ntx = tx * c + nx * d, nty = ty * c + ny * d, ntz = tz * c + nz * d;
        nx = nx * c - tx * d; ny = ny * c - ty * d; nz = nz * c - tz * d;
        tx = ntx; ty = nty; tz = ntz;
        c = Math.cos(k2 * ds); d = Math.sin(k2 * ds);
        ntx = tx * c + bx * d; nty = ty * c + by * d; ntz = tz * c + bz * d;
        bx = bx * c - tx * d; by = by * c - ty * d; bz = bz * c - tz * d;
        tx = ntx; ty = nty; tz = ntz;
        const step = ds * L, qy = py + ty * step;
        if (!arm.crossed && py < waterY && qy >= waterY) {
          const f = (waterY - py) / (qy - py);
          arm.crossed = true;
          arm.crossX = px + tx * step * f; arm.crossZ = pz + tz * step * f;
          arm.crossR = arm.radius * profile(stations[i] + ds * f);
        }
        px += tx * step; py = qy; pz += tz * step;
      }
      // Skin the spine.
      for (let i = 0; i <= SEGMENTS; i++) {
        const o = i * 9;
        const r = arm.radius * profile(stations[i]) * (i === SEGMENTS ? 0.3 : 1);
        for (let j = 0; j < RING; j++) {
          const cj = ringCos[j], sj = ringSin[j];
          const ox = spine[o + 3] * cj + spine[o + 6] * sj;
          const oy = spine[o + 4] * cj + spine[o + 7] * sj;
          const oz = spine[o + 5] * cj + spine[o + 8] * sj;
          const flat = r * (1 - (cj > 0 ? 0.14 * cj * cj : 0)); // belly a touch flatter
          const v = (a * perArm + i * RING + j) * 3;
          positions[v] = spine[o] + ox * flat;
          positions[v + 1] = spine[o + 1] + oy * flat;
          positions[v + 2] = spine[o + 2] + oz * flat;
          normals[v] = ox; normals[v + 1] = oy; normals[v + 2] = oz;
        }
      }
      // Ripples swell while an arm is sliding through the surface.
      const speed = dt > 0 ? Math.abs(sub - arm.sub) * L / dt : 0;
      arm.sub = sub;
      const target = arm.crossed ? 1 : 0;
      arm.present += (target - arm.present) * Math.min(1, dt * 2.5);
      for (let k = 0; k < 2; k++) {
        const ring = fract(time * 0.3 * (0.85 + 0.1 * a) + p[13] / TAU + k * 0.5);
        const size = arm.crossR * 1.5 + 0.05 + ring * (0.45 + speed * 0.6);
        const glow = (1 - ring) * (1 - ring) * arm.present * (0.2 + Math.min(0.45, speed * 1.5));
        matrix.makeScale(size, 1, size).setPosition(arm.crossX, waterY + 0.014 + k * 0.001, arm.crossZ);
        ripples.setMatrixAt(a * 2 + k, matrix);
        ripples.setColorAt(a * 2 + k, tint.setScalar(glow));
      }
    }
    for (let k = 0; k < 2; k++) {
      const ring = fract(time * 0.11 + k * 0.5 + seed * 0.13);
      const size = 0.95 + ring * 0.75;
      matrix.makeScale(size * 0.85, 1, size * 1.05).setPosition(0, waterY + 0.012, mantleCenter.z + 0.2);
      ripples.setMatrixAt(arms.length * 2 + k, matrix);
      ripples.setColorAt(arms.length * 2 + k, tint.setScalar((1 - ring) * (1 - ring) * 0.2 * smooth(0, 0.08, ring)));
    }
    positionAttr.needsUpdate = true;
    normalAttr.needsUpdate = true;
    ripples.instanceMatrix.needsUpdate = true;
    if (ripples.instanceColor) ripples.instanceColor.needsUpdate = true;

    // Mantle breathes and settles; eyes wander and blink.
    const breath = Math.sin(0.8 * time + seed);
    mantle.scale.set(1 + 0.022 * breath, 1 + 0.035 * breath, 1 + 0.022 * breath);
    mantle.position.y = mantleCenter.y + 0.035 * Math.sin(0.31 * time + seed) + 0.012 * breath;
    const period = 5.3, beat = Math.floor(time / period);
    const into = time - beat * period - hash(beat, seed, 3, 13) * 3.6;
    const blink = into > 0 && into < 0.32 ? Math.sin(Math.PI * into / 0.32) : 0;
    const look = 0.22 * Math.sin(0.19 * time + seed) + 0.12 * Math.sin(0.53 * time);
    const pitch = 0.1 + 0.07 * Math.sin(0.27 * time + seed * 2);
    for (const eye of eyes) {
      eye.ball.rotation.set(pitch, eye.yaw + look, 0);
      eye.lid.rotation.set(-0.32 + 1.75 * blink, eye.yaw + look * 0.5, 0);
    }
  };
  tick(0);

  const dispose = () => {
    for (const g of [armGeo, mantle.geometry, eyeGeo, lidGeo, rippleGeo]) g.dispose();
    for (const m of [armMat, mantleMat, eyeMat, rippleMat]) m.dispose();
    for (const t of [armMap, armNormal, mantleMap, mantleNormal, eyeMap, rippleMap]) t.dispose();
    ripples.dispose();
    root.clear();
  };
  return { root, tick, dispose };
}
