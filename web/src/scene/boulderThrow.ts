/**
 * The monster rook's boulder. The brute squats, tears a rough block of
 * fieldstone out of the ground at its feet, heaves it overhead with both
 * claws, arches back and hurls it in a lob onto its victim. The rock lands on
 * the body (the victim's death starts on that frame), sheds chips, drops,
 * bounces once and rolls to a stop in its own dust before it fades.
 *
 * Everything here lives in the scene, never in the figure: the boulder is a
 * plain mesh placed every frame from the claws by a post-mixer pose hook, so
 * it rides the hands exactly. The rock's geometry, textures and the chip
 * geometry are built once and shared (__shared); the meshes are pooled and
 * reused; the per-frame work writes into preallocated buffers only.
 */
import * as T from "three";
import { Ease, type TweenManager } from "./tween";
import type { EffectsSystem } from "./effects";
import type { PoseHook } from "./handSpears";
import { rng } from "../core/rng";

const { smoothstep, clamp } = T.MathUtils;
const random = rng.fork("effects:boulder");

/**
 * Moments of the heave, as fractions of the attack clip: the claws close on
 * the rock, and the rock leaves them. The clip and the throw read both.
 */
export const HEAVE = { grab: 0.2, release: 0.68 } as const;

// ---------------------------------------------------------------------------
// The heave itself: the monster rook's attack clip.

/**
 * Squat and grab, heave to the chest, press overhead, arch back with the rock
 * behind the head, then whip both arms over and let go high in front.
 * Normalised to one second; the figure plays it over its own strike length.
 */
export function heaveClip(): T.AnimationClip {
  // rest, reach, grab, chest, overhead, cocked, drive, release, follow, recover, rest
  const t = [0, 0.1, HEAVE.grab, 0.32, 0.44, 0.56, 0.63, HEAVE.release, 0.77, 0.89, 1];
  const tracks: T.KeyframeTrack[] = [];
  const pose = (path: string, values: number[]) =>
    tracks.push(new T.NumberKeyframeTrack(path, t, values, T.InterpolateSmooth));
  // The back does the lifting: deep bow to the rock, upright under it,
  // arched back behind it, then thrown forward after it.
  pose("Torso.rotation[x]", [0.08, 0.5, 0.6, 0.26, -0.05, -0.28, -0.04, 0.36, 0.52, 0.24, 0.08]);
  pose("Head.rotation[x]", [0, -0.22, -0.26, -0.14, -0.2, -0.1, -0.02, 0.06, 0.1, 0.04, 0]);
  pose("Hips.position[y]", [0, -0.06, -0.075, -0.035, 0, -0.012, -0.02, -0.035, -0.04, -0.015, 0]);
  for (const s of ["L", "R"] as const) {
    const inward = s === "L" ? -1 : 1;
    // Upper arm: negative swings it forward and up; past -PI/2 it is overhead.
    pose(`Arm${s}.rotation[x]`, [-0.15, -0.52, -0.6, -1.1, -2.15, -2.35, -1.95, -1.45, -0.85, -0.4, -0.15]);
    // Elbow: negative folds the forearm on along the arm's swing, so overhead
    // it drops the claws (and the rock) behind the head.
    pose(`Elbow${s}.rotation[x]`, [-0.38, -0.16, -0.24, -1.1, -0.35, -0.7, -0.45, -0.1, -0.15, -0.3, -0.38]);
    // Claws drawn in toward the midline so they close on the rock's flanks.
    pose(`Arm${s}.rotation[z]`, [0, 0.14, 0.2, 0.3, 0.4, 0.4, 0.34, 0.22, 0.06, 0.02, 0].map((v) => v * inward));
    pose(`Knee${s}.rotation[x]`, [0, 0.72, 0.85, 0.42, 0.14, 0.24, 0.3, 0.36, 0.32, 0.12, 0]);
    pose(`Boot${s}.rotation[x]`, [0, -0.42, -0.5, -0.24, -0.07, -0.12, -0.16, -0.24, -0.22, -0.08, 0]);
  }
  return new T.AnimationClip("attack", 1, tracks);
}

// ---------------------------------------------------------------------------
// Shared surfaces: a weathered, cracked fieldstone with dirt and moss.

type Shared = T.DataTexture & { __shared: true };
const SIZE = 256;

export function lattice(period: number, seed: number) {
  const values = new Float32Array(period * period);
  let s = seed >>> 0;
  for (let i = 0; i < values.length; i++) {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    values[i] = (s >>> 8) / 16777216;
  }
  return values;
}

/** Tileable value noise at one period (cells across the texture). */
function noiseLayer(period: number, seed: number) {
  const values = lattice(period, seed);
  return (u: number, v: number) => {
    const x = u * period, y = v * period;
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = x - x0, fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const at = (i: number, j: number) => values[((j % period + period) % period) * period + ((i % period + period) % period)];
    const a = at(x0, y0), b = at(x0 + 1, y0), c = at(x0, y0 + 1), d = at(x0 + 1, y0 + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

export function fbm(periods: number[], seed: number) {
  const layers = periods.map((p, i) => noiseLayer(p, seed + i * 101));
  const total = periods.reduce((sum, _, i) => sum + Math.pow(0.55, i), 0);
  return (u: number, v: number) => {
    let sum = 0;
    for (let i = 0; i < layers.length; i++) sum += layers[i](u, v) * Math.pow(0.55, i);
    return sum / total;
  };
}

/** Tileable cellular noise: distance to the nearest cell border (cracks). */
export function crackField(period: number, seed: number) {
  const jitter = lattice(period, seed), jitter2 = lattice(period, seed + 7);
  return (u: number, v: number) => {
    const x = u * period, y = v * period;
    const cx = Math.floor(x), cy = Math.floor(y);
    let f1 = 9, f2 = 9;
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const gx = cx + i, gy = cy + j;
        const k = ((gy % period + period) % period) * period + ((gx % period + period) % period);
        const dx = gx + jitter[k] - x, dy = gy + jitter2[k] - y;
        const d = Math.hypot(dx, dy);
        if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
      }
    return f2 - f1;
  };
}

let surfaces: { map: Shared; normal: Shared } | null = null;

/** Albedo and tangent-space normal maps, generated once and kept. */
export function rockSurfaces() {
  if (surfaces) return surfaces;
  const lumps = fbm([4, 8, 16, 32, 64], 11);
  const grain = fbm([24, 48], 29);
  const speck = lattice(SIZE, 241);
  const dirt = fbm([3, 6, 12], 47);
  const moss = fbm([4, 8, 16, 32], 83);
  const cracks = crackField(4, 131), fine = crackField(9, 173), veins = fbm([3, 6], 211);
  const height = new Float32Array(SIZE * SIZE);
  const albedo = new Uint8Array(SIZE * SIZE * 4);
  const stone = new T.Color(), tint = new T.Color();
  const pale = new T.Color(0xa49b8c), dark = new T.Color(0x645c51);
  const earth = new T.Color(0x5e4a36), lichen = new T.Color(0xb3ad92);
  const mossy = new T.Color(0x47522c), mossLight = new T.Color(0x6a7840);
  const crackDark = new T.Color(0x2a241e);
  const earthCap = new T.Color(0x67533c), mossCap = new T.Color(0x56603a);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE, v = y / SIZE, i = y * SIZE + x;
      const body = lumps(u, v), g = grain(u, v);
      // Rows run pole to pole round the rock (v = 0 underneath). The poles get
      // no fine detail, which would pinch there: the underside is caked in the
      // earth it was torn out of, the crown is furred with moss.
      const under = 1 - smoothstep(v, 0.07, 0.3), crown = smoothstep(v, 0.74, 0.95);
      const clear = (1 - under) * (1 - 0.85 * crown);
      // Only some cell borders open into cracks, so they wander rather than tile.
      const open = smoothstep(veins(u, v), 0.45, 0.62) * clear;
      const crack = (1 - smoothstep(cracks(u, v), 0.012, 0.06)) * open;
      const hair = (1 - smoothstep(fine(u, v), 0.008, 0.03)) * smoothstep(veins(v, u), 0.5, 0.66) * clear;
      const cut = Math.max(crack, hair * 0.55 * smoothstep(lumps(v, u), 0.42, 0.62));
      height[i] = (body * 0.8 + g * 0.2) * (1 - 0.6 * under) - cut * 0.5;
      // Grey-brown fieldstone, flecked with mineral grain.
      stone.copy(dark).lerp(pale, clamp(body * 1.6 - 0.32 + (g - 0.5) * 0.4, 0, 1));
      // Single-pixel mineral grains: a few pale quartz flecks, a few dark ones.
      const h = speck[i] * clear + 0.5 * (1 - clear);
      if (h > 0.975) stone.offsetHSL(0, -0.02, 0.1);
      else if (h < 0.03) stone.offsetHSL(0, 0, -0.07);
      // Ground-in dirt in broad patches, caked thick underneath.
      const d = dirt(u, v);
      stone.lerp(earth, Math.max(0.55 * smoothstep(d, 0.5, 0.72), under * (0.7 + 0.25 * d)));
      // Moss in the hollows and over the crown; a few small lichen rosettes.
      const m = Math.max(smoothstep(moss(u, v) + (0.5 - body) * 0.35, 0.6, 0.74), crown * smoothstep(moss(u, v), 0.38, 0.6));
      tint.copy(mossy).lerp(mossLight, g);
      stone.lerp(tint, 0.75 * m);
      stone.lerp(lichen, 0.3 * smoothstep(grain(v, u), 0.74, 0.8) * clear);
      stone.lerp(crackDark, cut * 0.8);
      // The poles themselves: one even cap, so nothing pinches into a star.
      const pole = Math.max(1 - smoothstep(v, 0.04, 0.26), smoothstep(v, 0.74, 0.96));
      stone.lerp(v < 0.5 ? earthCap : mossCap, pole);
      height[i] *= 1 - pole;
      albedo[i * 4] = Math.round(clamp(stone.r, 0, 1) * 255);
      albedo[i * 4 + 1] = Math.round(clamp(stone.g, 0, 1) * 255);
      albedo[i * 4 + 2] = Math.round(clamp(stone.b, 0, 1) * 255);
      albedo[i * 4 + 3] = 255;
    }
  const normals = new Uint8Array(SIZE * SIZE * 4);
  const at = (x: number, y: number) => height[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)];
  const n = new T.Vector3();
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      n.set((at(x - 1, y) - at(x + 1, y)) * 6, (at(x, y - 1) - at(x, y + 1)) * 6, 1).normalize();
      normals[i] = Math.round((n.x * 0.5 + 0.5) * 255);
      normals[i + 1] = Math.round((n.y * 0.5 + 0.5) * 255);
      normals[i + 2] = Math.round((n.z * 0.5 + 0.5) * 255);
      normals[i + 3] = 255;
    }
  const texture = (bytes: Uint8Array, color: boolean): Shared => {
    const t = new T.DataTexture(bytes, SIZE, SIZE);
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.generateMipmaps = true;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.magFilter = T.LinearFilter;
    t.anisotropy = 4;
    if (color) t.colorSpace = T.SRGBColorSpace;
    t.needsUpdate = true;
    return Object.assign(t, { __shared: true as const });
  };
  surfaces = { map: texture(albedo, true), normal: texture(normals, false) };
  return surfaces;
}

// ---------------------------------------------------------------------------
// Shared shapes.

/** Cleavage planes: a boulder is a broken block worn round, not a ball. */
const CUTS = [
  [0.62, 0.55, 0.56, 0.84], [-0.7, 0.32, 0.64, 0.86], [0.1, -0.95, 0.3, 0.8],
  [-0.4, -0.3, -0.87, 0.88], [0.85, -0.2, -0.48, 0.86], [-0.15, 0.97, -0.2, 0.9],
  [-0.92, -0.35, -0.1, 0.84],
].map(([x, y, z, d]) => ({ n: new T.Vector3(x, y, z).normalize(), d }));

function lumpNoise(x: number, y: number, z: number) {
  return 0.07 * Math.sin(3.1 * x + 1.7 * z - 2.3 * y) + 0.045 * Math.cos(5.3 * y + 3.9 * z + 1.3 * x) +
    0.025 * Math.sin(9.7 * z - 6.1 * x + 4.4 * y) + 0.012 * Math.cos(17 * x + 13 * y - 11 * z);
}

/** Radius of the unit boulder along a direction: lumpy, with worn-round cleaved faces. */
function boulderRadius(d: T.Vector3) {
  let r = 1 + lumpNoise(d.x, d.y, d.z);
  for (const { n, d: dist } of CUTS) {
    const c = d.dot(n);
    if (c <= 0.05) continue;
    const plane = dist / c;
    // Smooth minimum: the faces stay flat, their edges are worn round.
    const k = 0.09, h = clamp(0.5 + (0.5 * (plane - r)) / k, 0, 1);
    r = plane * (1 - h) + r * h - k * h * (1 - h);
  }
  return r;
}

const SQUASH = new T.Vector3(1.1, 0.84, 0.97);
const shapeAt = (d: T.Vector3, out: T.Vector3) =>
  out.copy(d).multiplyScalar(boulderRadius(d)).multiply(SQUASH);

let boulderGeometry: T.BufferGeometry | null = null;

/** The unit boulder (radius about 1). Seam-free normals straight from the shape. */
export function sharedBoulder() {
  if (boulderGeometry) return boulderGeometry;
  const geo = new T.SphereGeometry(1, 40, 28);
  const pos = geo.getAttribute("position");
  const normals = geo.getAttribute("normal");
  const colors = new Float32Array(pos.count * 3);
  const d = new T.Vector3(), p = new T.Vector3(), t1 = new T.Vector3(), t2 = new T.Vector3();
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), e = new T.Vector3(), q = new T.Vector3();
  const h = 0.02;
  for (let i = 0; i < pos.count; i++) {
    d.fromBufferAttribute(pos, i).normalize();
    shapeAt(d, p);
    pos.setXYZ(i, p.x, p.y, p.z);
    t1.set(Math.abs(d.y) > 0.9 ? 1 : 0, Math.abs(d.y) > 0.9 ? 0 : 1, 0).cross(d).normalize();
    t2.crossVectors(d, t1);
    shapeAt(q.copy(d).addScaledVector(t1, h).normalize(), a);
    shapeAt(q.copy(d).addScaledVector(t1, -h).normalize(), b);
    shapeAt(q.copy(d).addScaledVector(t2, h).normalize(), c);
    shapeAt(q.copy(d).addScaledVector(t2, -h).normalize(), e);
    a.sub(b);
    c.sub(e);
    q.crossVectors(a, c).normalize();
    if (q.dot(d) < 0) q.negate();
    normals.setXYZ(i, q.x, q.y, q.z);
    // Contact shading: hollows and the cleaved faces' edges go darker.
    const r = boulderRadius(d);
    const shade = clamp(0.72 + (r - 0.86) * 1.8, 0.62, 1.05) * (0.93 + 0.07 * d.y);
    colors[i * 3] = shade;
    colors[i * 3 + 1] = shade * 0.98;
    colors[i * 3 + 2] = shade * 0.95;
  }
  geo.setAttribute("color", new T.BufferAttribute(colors, 3));
  // Repeat the stone a few times round the rock so the grain stays fine.
  const uv = geo.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i));
  geo.userData.__shared = true;
  boulderGeometry = geo;
  return geo;
}

let chipGeometry: T.BufferGeometry | null = null;

/** A sharp, flat-faced flake knocked off the boulder. */
function sharedChip() {
  if (chipGeometry) return chipGeometry;
  const geo = new T.IcosahedronGeometry(1, 0);
  const pos = geo.getAttribute("position");
  const v = new T.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Keyed on the position, so the faces sharing a corner stay closed.
    const k = 0.7 + 0.45 * Math.abs(Math.sin(v.x * 12.9 + v.y * 78.2 + v.z * 37.7));
    pos.setXYZ(i, v.x * k * 1.2, v.y * k * 0.55, v.z * k);
  }
  geo.computeVertexNormals();
  geo.userData.__shared = true;
  chipGeometry = geo;
  return geo;
}

let rockMaterial: T.MeshStandardMaterial | null = null;
let chipMaterial: T.MeshStandardMaterial | null = null;

function materials() {
  if (!rockMaterial || !chipMaterial) {
    const { map, normal } = rockSurfaces();
    rockMaterial = new T.MeshStandardMaterial({
      map, normalMap: normal, normalScale: new T.Vector2(1.1, 1.1), vertexColors: true,
      roughness: 0.93, metalness: 0, transparent: true, opacity: 1,
    });
    rockMaterial.name = "Boulder";
    chipMaterial = new T.MeshStandardMaterial({ map, color: 0xd0c8ba, roughness: 0.95, metalness: 0, flatShading: true });
    chipMaterial.name = "Boulder chips";
  }
  return { rock: rockMaterial, chip: chipMaterial };
}

// ---------------------------------------------------------------------------
// Pooled meshes.

const CHIPS = 28;

interface Rig {
  rock: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
  chips: T.InstancedMesh;
  /** Per chip: position, velocity, spin axis (3 each); angle, spin, size, born, life (1 each). */
  p: Float32Array;
  v: Float32Array;
  axis: Float32Array;
  angle: Float32Array;
  spin: Float32Array;
  size: Float32Array;
  born: Float32Array;
  life: Float32Array;
  next: number;
}

const pool: Rig[] = [];

function acquire(): Rig {
  const pooled = pool.pop();
  if (pooled) return pooled;
  const { rock: shared, chip } = materials();
  // Its own copy of the shared surface, so its fade never touches another throw.
  const rock = new T.Mesh(sharedBoulder(), shared.clone());
  rock.name = "Thrown boulder";
  rock.castShadow = true;
  rock.receiveShadow = true;
  const chips = new T.InstancedMesh(sharedChip(), chip, CHIPS);
  chips.name = "Boulder chips";
  chips.frustumCulled = false;
  chips.instanceMatrix.setUsage(T.DynamicDrawUsage);
  return {
    rock, chips,
    p: new Float32Array(CHIPS * 3), v: new Float32Array(CHIPS * 3), axis: new Float32Array(CHIPS * 3),
    angle: new Float32Array(CHIPS), spin: new Float32Array(CHIPS), size: new Float32Array(CHIPS),
    born: new Float32Array(CHIPS), life: new Float32Array(CHIPS), next: 0,
  };
}

function release(rig: Rig) {
  rig.rock.removeFromParent();
  rig.chips.removeFromParent();
  if (pool.length < 2) pool.push(rig);
  else {
    rig.rock.material.dispose();
    rig.chips.dispose();
  }
}

// ---------------------------------------------------------------------------
// The throw.

export interface BoulderThrowOptions {
  scene: T.Scene;
  tweens: TweenManager;
  fx: EffectsSystem;
  /** The engine's post-mixer hooks; the boulder follows the claws from there. */
  hooks: Set<PoseHook>;
  /** The thrower's rigged figure (searched for WristL/R and ElbowL/R). */
  figure: T.Object3D;
  /** Where the thrower stands, on the board. */
  root: T.Vector3;
  /** The point on the victim's body the rock must hit. */
  target: T.Vector3;
  /** Height of the board's surface. */
  floor: number;
  /** Length of the attack clip now playing, in seconds; 0 when there is none. */
  clip: number;
  /** Capture particle budget (quality preset). */
  particles?: number;
  /** Moments to be heard, where, and how many seconds each lasts (0: a blow). Cues "monsters/r-*". */
  onSound?: (moment: "heave" | "flight" | "hit" | "roll", at: T.Vector3, seconds: number) => void;
}

const UP = new T.Vector3(0, 1, 0);
const GRAVITY = 15;
const s1 = new T.Vector3(), s2 = new T.Vector3(), s3 = new T.Vector3(), s4 = new T.Vector3();
const sQ = new T.Quaternion(), sM = new T.Matrix4(), sS = new T.Vector3(), sP = new T.Vector3(), sA = new T.Vector3();
const ZERO = new T.Matrix4().makeScale(0, 0, 0);

/** Seconds the rock takes in the air over a horizontal distance, and how high it lobs. */
export function boulderArc(distance: number) {
  // Point blank it is slammed down from overhead; across the board it is lobbed.
  const flight = clamp(0.12 + 0.12 * distance, 0.14, 0.86);
  const height = clamp(0.06 + 0.17 * distance, 0.05, 1.3);
  return { flight, height };
}

/**
 * Plays the whole boulder, from the rip out of the ground to the fade.
 * Resolves true on the frame the rock strikes the victim (start the death
 * there), or false if the throw was cut short first. The roll, chips and
 * dust carry on by themselves and clean up after.
 */
export function boulderThrow(o: BoulderThrowOptions): Promise<boolean> {
  const { scene, fx, hooks, figure, root, floor } = o;
  const target = o.target.clone();
  const rig = acquire();
  const { rock, chips } = rig;
  const material = rock.material;
  material.opacity = 1;
  material.depthWrite = true;
  const wristL = figure.getObjectByName("WristL"), wristR = figure.getObjectByName("WristR");
  const elbowL = figure.getObjectByName("ElbowL"), elbowR = figure.getObjectByName("ElbowR");
  const held = o.clip > 0 && !!(wristL && wristR && elbowL && elbowR);
  // Rig units to world: the claws' own scale on this board.
  const unit = wristL ? wristL.getWorldScale(new T.Vector3()).x : 0.9;
  const radius = 0.19 * unit;
  const particles = o.particles ?? 24;

  // The thrower faces its victim: the rock is torn up just in front of its feet.
  const toward = target.clone().sub(root).setY(0);
  if (toward.lengthSq() < 1e-6) toward.set(0, 0, 1);
  toward.normalize();
  const side = new T.Vector3(toward.z, 0, -toward.x);
  const spot = root.clone().addScaledVector(toward, 0.34 * unit).setY(floor);
  const top = held ? 0 : new T.Box3().setFromObject(figure).max.y;

  const clip = held ? o.clip : 0.95;
  const grabAt = clip * HEAVE.grab;
  const releaseAt = clip * HEAVE.release;
  const lift = new T.Vector3(), from = new T.Vector3(), velocity = new T.Vector3();
  let flight = 0.6, arc = 0.6, impactAt = Infinity, end = Infinity;
  const restY = floor + radius * 0.8;

  rock.scale.setScalar(radius);
  rock.quaternion.setFromEuler(new T.Euler(random.range(0, 6.3), random.range(0, 6.3), random.range(0, 6.3)));
  rock.position.copy(spot).setY(floor - radius * 1.2);
  rock.visible = false;
  for (let i = 0; i < CHIPS; i++) {
    rig.life[i] = 0;
    chips.setMatrixAt(i, ZERO);
  }
  chips.instanceMatrix.needsUpdate = true;
  rig.next = 0;
  scene.add(rock, chips);

  const spray = (at: T.Vector3, count: number, push: T.Vector3, speed: number, now: number, size: number) => {
    for (let n = 0; n < count; n++) {
      const i = rig.next++ % CHIPS;
      rig.p[i * 3] = at.x + random.signed(radius * 0.4);
      rig.p[i * 3 + 1] = at.y + random.range(0, radius * 0.4);
      rig.p[i * 3 + 2] = at.z + random.signed(radius * 0.4);
      s1.set(random.signed(1), random.range(0.35, 1.2), random.signed(1)).normalize();
      s1.addScaledVector(push, 0.8).normalize().multiplyScalar(speed * random.range(0.45, 1.1));
      rig.v[i * 3] = s1.x;
      rig.v[i * 3 + 1] = s1.y;
      rig.v[i * 3 + 2] = s1.z;
      s1.set(random.signed(1), random.signed(1), random.signed(1)).normalize();
      rig.axis[i * 3] = s1.x;
      rig.axis[i * 3 + 1] = s1.y;
      rig.axis[i * 3 + 2] = s1.z;
      rig.angle[i] = random.range(0, 6.3);
      rig.spin[i] = random.range(6, 16);
      rig.size[i] = size * random.range(0.45, 1.25);
      rig.born[i] = now;
      rig.life[i] = random.range(0.9, 1.4);
    }
  };

  const dust = (at: T.Vector3, strength: number) => {
    fx.spawnSmoke(s4.copy(at).setY(floor + 0.06), {
      count: Math.max(3, Math.round(3 + 5 * strength)), radius: 0.12 + 0.25 * strength, scale: 0.22 + 0.25 * strength,
      growth: 2.6, life: 0.9 + 0.5 * strength, speed: 0.8 + 1.4 * strength, rise: 0.14, color: 0x8f8170, opacity: 0.5,
    });
    fx.spawnBurst(s4.setY(floor + 0.05), 0x5f5448, Math.round(particles * 0.35 * strength), {
      speed: 1.4 + 1.6 * strength, life: 0.55, radius: 0.08 + 0.12 * strength, gravity: 7, size: 0.035 + 0.02 * strength, rise: 0.9,
    });
  };

  let now = 0, last = 0;
  let ripped = false, gripped = false, thrown = false, struck = false, bounces = 0;
  let resolveImpact: (hit: boolean) => void = () => undefined;
  const impact = new Promise<boolean>((resolve) => (resolveImpact = resolve));

  const holdPoint = (out: T.Vector3) => {
    if (!held) return out.copy(root).setY(top + radius * 0.9).addScaledVector(toward, -0.04 * unit);
    wristL!.getWorldPosition(s1);
    wristR!.getWorldPosition(s2);
    elbowL!.getWorldPosition(s3);
    elbowR!.getWorldPosition(s4);
    out.addVectors(s1, s2).multiplyScalar(0.5);
    s3.add(s4).multiplyScalar(0.5);
    // On along the forearms, past the claws' grip, to the rock's middle.
    s3.subVectors(out, s3).normalize();
    return out.addScaledVector(s3, 0.3 * unit);
  };

  const hook: PoseHook = () => {
    const dt = Math.min(0.05, Math.max(0, now - last));
    last = now;
    // 1. Torn out of the ground in front of the brute, under its reaching claws.
    if (now < grabAt + 0.08 && !thrown) {
      const rise = smoothstep(now, grabAt * 0.25, grabAt);
      if (!ripped && now >= grabAt * 0.25) {
        ripped = true;
        o.onSound?.("heave", spot, Math.max(0, releaseAt - now));
        dust(spot, 0.55);
        spray(s2.copy(spot).setY(floor + 0.02), 7, UP, 1.6, now, radius * 0.22);
      }
      rock.visible = rise > 0;
      lift.copy(spot).setY(floor - radius * 1.15 + (radius * 1.95) * rise);
      if (now < grabAt) rock.position.copy(lift);
      else {
        // Wrenched up into the claws.
        holdPoint(s2);
        rock.position.lerpVectors(lift, s2, smoothstep(now, grabAt, grabAt + 0.08));
      }
    } else if (now < releaseAt) {
      // 2. Carried in the claws, overhead and back.
      if (!gripped) {
        gripped = true;
        rock.visible = true;
      }
      holdPoint(rock.position);
    } else if (!struck) {
      // 3. In the air: a lob whose height grows with the distance.
      if (!thrown) {
        thrown = true;
        rock.visible = true;
        from.copy(rock.position);
        const across = Math.hypot(target.x - from.x, target.z - from.z);
        target.addScaledVector(toward, -radius * 0.7);
        ({ flight, height: arc } = boulderArc(across));
        impactAt = releaseAt + flight;
        end = impactAt + 1.55;
        o.onSound?.("flight", from, flight);
      }
      const s = Math.min(1, (now - releaseAt) / flight);
      rock.position.lerpVectors(from, target, s);
      rock.position.y += 4 * arc * s * (1 - s);
      // Tumbling end over end, forward.
      sA.crossVectors(UP, toward).normalize();
      rock.quaternion.premultiply(sQ.setFromAxisAngle(sA, 7.5 * dt));
      if (s >= 1) {
        struck = true;
        o.onSound?.("hit", rock.position, 0);
        resolveImpact(true);
        // On the body: chips burst off the face, dust bursts off the victim.
        spray(rock.position, Math.min(14, 6 + Math.round(particles / 6)), s1.copy(toward).negate().setY(0.4), 2.6, now, radius * 0.3);
        fx.spawnBurst(rock.position, 0x6d6355, Math.round(particles * 0.6), { speed: 2.8, life: 0.6, radius: 0.12, gravity: 8, size: 0.05, rise: 0.8 });
        fx.spawnSmoke(rock.position, { count: 5, radius: 0.18, scale: 0.28, growth: 2.4, life: 1, speed: 1.4, rise: 0.25, color: 0x8f8170, opacity: 0.5 });
        // It drops off the body, a little on and a little aside.
        velocity.copy(toward).multiplyScalar(0.55).addScaledVector(side, random.signed(0.5)).setY(0.9);
      }
    } else {
      // 4. Falls, bounces once, rolls to a stop in its own dust, fades.
      velocity.y -= GRAVITY * dt;
      rock.position.addScaledVector(velocity, dt);
      if (rock.position.y <= restY) {
        rock.position.y = restY;
        if (velocity.y < -0.8 && bounces < 2) {
          bounces += 1;
          dust(rock.position, bounces === 1 ? 1 : 0.4);
          if (bounces === 1) {
            spray(rock.position, 8, UP, 1.8, now, radius * 0.26);
            o.onSound?.("roll", rock.position, Math.max(0, end - 0.45 - now));
          }
          velocity.y *= -0.26;
          velocity.x *= 0.8;
          velocity.z *= 0.8;
        } else velocity.y = 0;
      }
      const grounded = rock.position.y <= restY + 1e-4;
      const speed = Math.hypot(velocity.x, velocity.z);
      if (grounded && speed > 0) {
        const slower = Math.max(0, speed - 1.1 * dt) / speed;
        velocity.x *= slower;
        velocity.z *= slower;
        // Rolling, not sliding.
        sA.set(velocity.z, 0, -velocity.x).normalize();
        rock.quaternion.premultiply(sQ.setFromAxisAngle(sA, (speed * dt) / radius));
      } else if (!grounded) {
        sA.crossVectors(UP, toward).normalize();
        rock.quaternion.premultiply(sQ.setFromAxisAngle(sA, 4 * dt));
      }
      material.opacity = 1 - smoothstep(now, end - 0.45, end);
      if (material.opacity < 0.98) material.depthWrite = false;
    }

    // Chips: ballistic, skittering on the stone, shrinking away.
    let live = false;
    for (let i = 0; i < CHIPS; i++) {
      const life = rig.life[i];
      if (life <= 0) continue;
      const age = now - rig.born[i];
      if (age >= life) {
        rig.life[i] = 0;
        chips.setMatrixAt(i, ZERO);
        live = true;
        continue;
      }
      live = true;
      const k = i * 3, size = rig.size[i];
      rig.v[k + 1] -= GRAVITY * dt;
      rig.p[k] += rig.v[k] * dt;
      rig.p[k + 1] += rig.v[k + 1] * dt;
      rig.p[k + 2] += rig.v[k + 2] * dt;
      const ground = floor + size * 0.45;
      if (rig.p[k + 1] < ground) {
        rig.p[k + 1] = ground;
        rig.v[k + 1] = Math.abs(rig.v[k + 1]) > 0.6 ? -rig.v[k + 1] * 0.32 : 0;
        rig.v[k] *= 0.62;
        rig.v[k + 2] *= 0.62;
        rig.spin[i] *= 0.6;
      }
      rig.angle[i] += rig.spin[i] * dt;
      sP.set(rig.p[k], rig.p[k + 1], rig.p[k + 2]);
      sA.set(rig.axis[k], rig.axis[k + 1], rig.axis[k + 2]);
      sQ.setFromAxisAngle(sA, rig.angle[i]);
      sS.setScalar(size * (1 - smoothstep(age, life - 0.35, life)));
      chips.setMatrixAt(i, sM.compose(sP, sQ, sS));
    }
    if (live) chips.instanceMatrix.needsUpdate = true;
  };

  hooks.add(hook);
  // The clock: generous enough for the longest lob; ends early once faded.
  const total = releaseAt + 0.86 + 1.6;
  void o.tweens.to({
    duration: total,
    easing: Ease.linear,
    onUpdate: (t) => {
      now = t * total;
    },
  }).finally(() => {
    hooks.delete(hook);
    resolveImpact(false);
    material.opacity = 1;
    material.depthWrite = true;
    release(rig);
  });
  return impact;
}
