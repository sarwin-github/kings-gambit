/**
 * The monster bishop's kill: the stag-horned shaman calls the old roots up
 * out of the earth. The ground under the victim splits and tears open, then
 * thick, gnarled vines burst out of it, whip up past the body, lash round and
 * coil it from the feet up (the victim's death starts as they pull tight),
 * crush it and drag it down. Then they wither, darken and slither back into
 * the broken earth, which is all that is left when they are gone.
 *
 * All the vines are ONE mesh: every frame each vine's centreline is
 * recomputed (a tube swept along an animated curve, revealed root first as it
 * grows) straight into preallocated vertex buffers; the thorns are one
 * instanced mesh riding on them, the clods of earth another. The bark and the
 * torn-earth textures are built once and shared; the rigs are pooled.
 */
import * as T from "three";
import { Ease, type TweenManager } from "./tween";
import type { EffectsSystem } from "./effects";
import { ChipSpray, floorDecal, tornEarthTexture } from "./groundDebris";
import { fbm, normalsFrom, vnoise } from "./anatomy/templarSurfaces";
import { rng } from "../core/rng";

const { smoothstep, clamp } = T.MathUtils;
const random = rng.fork("effects:rootVines");

export const VINES = 5;
/** Rings along one vine, and sides round it (plus a seam column for the bark's UVs). */
const RINGS = 40, SIDES = 7, ACROSS = SIDES + 1;
const THORNS_PER_VINE = 7, THORNS = VINES * THORNS_PER_VINE;
/** Seconds the vines take to shoot up, and to wind round the body. */
export const WHIP = 0.22, COIL = 0.28;
const RETRACT = 0.62;
const EARTH = 0x4a3826;

// ---------------------------------------------------------------------------
// Shared surfaces: rough, fissured bark with fibres along the vine.

type Shared = T.DataTexture & { __shared: true };
let bark: { map: Shared; normal: Shared } | null = null;

function barkSurfaces() {
  if (bark) return bark;
  const S = 128;
  const height = new Float32Array(S * S), albedo = new Uint8Array(S * S * 4), normal = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S, i = y * S + x;
      // Fissures run along the vine (v), wandering; plates of bark between them.
      const warp = 0.08 * fbm(u, v, 2, 3, 401, 2);
      const fissure = Math.pow(1 - Math.abs(2 * vnoise((u + warp) * 6, v * 1.5, 6, 2, 403) - 1), 6);
      const fibre = vnoise(u * 40, v * 3, 40, 3, 405);
      const knot = smoothstep(fbm(u, v, 3, 3, 407, 3), 0.62, 0.78);
      height[i] = 0.6 - 0.55 * fissure + 0.12 * fibre + 0.25 * knot;
      const moss = smoothstep(fbm(u, v, 4, 4, 409, 3), 0.56, 0.72) * (1 - fissure);
      const t = 0.82 + 0.16 * (fibre - 0.5) - 0.5 * fissure + 0.1 * knot;
      albedo[i * 4] = Math.round(clamp(t * (1 - 0.25 * moss), 0, 1) * 255);
      albedo[i * 4 + 1] = Math.round(clamp(t * (1 + 0.12 * moss), 0, 1) * 255);
      albedo[i * 4 + 2] = Math.round(clamp(t * (0.92 - 0.3 * moss), 0, 1) * 255);
      albedo[i * 4 + 3] = 255;
    }
  normalsFrom(height, S, S, normal, 8, 8, () => [0, S]);
  // The normals' x wraps with the texture too.
  const make = (bytes: Uint8Array, color: boolean): Shared => {
    const t = new T.DataTexture(bytes, S, S);
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.generateMipmaps = true;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.magFilter = T.LinearFilter;
    t.anisotropy = 4;
    if (color) t.colorSpace = T.SRGBColorSpace;
    t.needsUpdate = true;
    return Object.assign(t, { __shared: true as const });
  };
  bark = { map: make(albedo, true), normal: make(normal, false) };
  return bark;
}

let thornGeometry: T.BufferGeometry | null = null;

/** A hooked thorn: base on the origin, point at y = 1, dark at the root, pale at the point. */
function sharedThorn(): T.BufferGeometry {
  if (thornGeometry) return thornGeometry;
  const geo = new T.ConeGeometry(1, 1, 5, 3, true).translate(0, 0.5, 0);
  const pos = geo.getAttribute("position");
  const colors = new Float32Array(pos.count * 3);
  const root = new T.Color(0x3a2c1c), tip = new T.Color(0xcfc09a), c = new T.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    // Hooked toward the vine's tip (+z in the thorn's frame).
    pos.setZ(i, pos.getZ(i) + 0.9 * y * y);
    c.copy(root).lerp(tip, smoothstep(y, 0.2, 0.95));
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute("color", new T.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.userData.__shared = true;
  thornGeometry = geo;
  return geo;
}

// ---------------------------------------------------------------------------
// Pooled rigs.

interface Vine {
  /** Root, on a ring round the victim, below the floor. */
  rootX: number;
  rootZ: number;
  /** Where its coil starts round the body, which way it winds, and how far. */
  phase: number;
  turns: number;
  wind: number;
  /** Coil heights and radius, and the vine's own thickness at the root. */
  low: number;
  high: number;
  coil: number;
  thick: number;
  /** How high it whips before it lashes in, and its sway. */
  whip: number;
  sway: number;
  delay: number;
  seed: number;
}

interface Rig {
  vines: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
  thorns: T.InstancedMesh<T.BufferGeometry, T.MeshStandardMaterial>;
  clods: ChipSpray;
  earth: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>;
  position: T.BufferAttribute;
  normal: T.BufferAttribute;
  uv: T.BufferAttribute;
  /** One vine's centreline and frame, rebuilt per vine per frame. */
  line: Float32Array;
  frameN: Float32Array;
  frameB: Float32Array;
  radius: Float32Array;
  vine: Vine[];
}

const pool: Rig[] = [];

function acquire(): Rig {
  const pooled = pool.pop();
  if (pooled) return pooled;
  const verts = VINES * RINGS * ACROSS;
  const geo = new T.BufferGeometry();
  const position = new T.BufferAttribute(new Float32Array(verts * 3), 3);
  const normal = new T.BufferAttribute(new Float32Array(verts * 3), 3);
  const uv = new T.BufferAttribute(new Float32Array(verts * 2), 2);
  const color = new Float32Array(verts * 3);
  const index: number[] = [];
  const root = new T.Color(0x6a4f33), mid = new T.Color(0x7c6a3c), tip = new T.Color(0x86a046), c = new T.Color();
  for (let v = 0; v < VINES; v++)
    for (let j = 0; j < RINGS; j++) {
      const s = j / (RINGS - 1);
      c.copy(root).lerp(mid, smoothstep(s, 0, 0.5)).lerp(tip, smoothstep(s, 0.55, 1));
      for (let k = 0; k < ACROSS; k++) {
        const i = (v * RINGS + j) * ACROSS + k;
        color[i * 3] = c.r;
        color[i * 3 + 1] = c.g;
        color[i * 3 + 2] = c.b;
        if (j < RINGS - 1 && k < SIDES) {
          const a = i, b = i + ACROSS;
          index.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
    }
  for (const attr of [position, normal, uv]) attr.setUsage(T.DynamicDrawUsage);
  geo.setAttribute("position", position);
  geo.setAttribute("normal", normal);
  geo.setAttribute("uv", uv);
  geo.setAttribute("color", new T.BufferAttribute(color, 3));
  geo.setIndex(index);
  const { map, normal: normalMap } = barkSurfaces();
  const material = new T.MeshStandardMaterial({
    map, normalMap, normalScale: new T.Vector2(1.2, 1.2), vertexColors: true,
    roughness: 0.9, metalness: 0, transparent: true, opacity: 1,
  });
  material.name = "Root vines";
  const vines = new T.Mesh(geo, material);
  vines.name = "Root vines";
  vines.frustumCulled = false;
  vines.castShadow = true;
  const thornMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0, transparent: true, opacity: 1 });
  thornMaterial.name = "Vine thorns";
  const thorns = new T.InstancedMesh(sharedThorn(), thornMaterial, THORNS);
  thorns.name = "Vine thorns";
  thorns.frustumCulled = false;
  thorns.instanceMatrix.setUsage(T.DynamicDrawUsage);
  return {
    vines, thorns, clods: new ChipSpray(30, EARTH, "Earth clods"), earth: floorDecal(tornEarthTexture(), "Torn earth"),
    position, normal, uv,
    line: new Float32Array(RINGS * 3), frameN: new Float32Array(RINGS * 3), frameB: new Float32Array(RINGS * 3),
    radius: new Float32Array(RINGS),
    vine: Array.from({ length: VINES }, () => ({
      rootX: 0, rootZ: 0, phase: 0, turns: 1, wind: 1, low: 0, high: 1, coil: 0.2, thick: 0.04, whip: 1.2, sway: 0, delay: 0, seed: 0,
    })),
  };
}

function release(rig: Rig) {
  rig.vines.removeFromParent();
  rig.thorns.removeFromParent();
  rig.clods.mesh.removeFromParent();
  rig.earth.removeFromParent();
  if (pool.length < 2) pool.push(rig);
  else {
    rig.vines.geometry.dispose();
    rig.vines.material.dispose();
    rig.thorns.material.dispose();
    rig.thorns.dispose();
    rig.clods.dispose();
    rig.earth.geometry.dispose();
    rig.earth.material.dispose();
  }
}

// ---------------------------------------------------------------------------
// The summoning.

export interface RootVinesOptions {
  scene: T.Scene;
  tweens: TweenManager;
  fx: EffectsSystem;
  /** The victim's square, on the board's surface. */
  ground: T.Vector3;
  /** Seconds from now at which the vines burst out of the ground. */
  burstAt: number;
  /** Seconds they keep their grip after the kill, dragging the body down. Default 1. */
  hold?: number;
  /** Capture particle budget (quality preset). */
  particles?: number;
  /** The earth's jolts, with how hard (0..1): for the camera. */
  onImpact?: (strength: number) => void;
  /** Moments to be heard, where, and how many seconds each lasts (0: a blow). Cues "monsters/b-*". */
  onSound?: (moment: "crack" | "burst" | "coil" | "grip" | "drag", at: T.Vector3, seconds: number) => void;
}

const UP = new T.Vector3(0, 1, 0);
const ZERO = new T.Matrix4().makeScale(0, 0, 0);
const sP = new T.Vector3(), sW = new T.Vector3(), sT = new T.Vector3(), sN = new T.Vector3(), sB = new T.Vector3();
const sV = new T.Vector3(), sS = new T.Vector3(), sQ = new T.Quaternion(), sM = new T.Matrix4(), sX = new T.Matrix4();
const WITHERED = new T.Color(0x77685a), FRESH = new T.Color(0xffffff);

/** Seconds from the burst to the kill: the vines are up and wound tight. */
export const BIND = WHIP + COIL;

/**
 * A point on vine `v` at `s` (0 root, 1 tip), given how far it has wound
 * round the body (`wound`, 0..1 travelling root to tip) and how hard it is
 * pulling down (`drag`). Written into `out`.
 */
function vinePoint(v: Vine, ground: T.Vector3, s: number, now: number, wound: number, drag: number, out: T.Vector3) {
  const floor = ground.y;
  // Standing: straight up out of the root, bowed out, swaying.
  const sway = Math.sin(now * 9 + v.seed * 5 + s * 3) * v.sway * s;
  sW.set(
    v.rootX + (v.rootX - ground.x) * 0.5 * Math.sin(Math.PI * s * 0.8) + sway * Math.cos(v.seed),
    floor - 0.12 + s * v.whip,
    v.rootZ + (v.rootZ - ground.z) * 0.5 * Math.sin(Math.PI * s * 0.8) + sway * Math.sin(v.seed),
  );
  // Wound: along the floor in to the body, then a helix up round it.
  const lead = 0.22;
  const coil = v.coil * (1 - 0.22 * drag);
  const low = v.low * (1 - 0.5 * drag), high = v.high * (1 - 0.5 * drag);
  if (s < lead) {
    const u = s / lead, w = smoothstep(u, 0, 1);
    const sx = ground.x + Math.cos(v.phase) * coil, sz = ground.z + Math.sin(v.phase) * coil;
    out.set(v.rootX + (sx - v.rootX) * w, floor - 0.12 + (low + 0.12) * u + 0.08 * Math.sin(Math.PI * u), v.rootZ + (sz - v.rootZ) * w);
  } else {
    const u = (s - lead) / (1 - lead);
    const a = v.phase + v.wind * v.turns * Math.PI * 2 * u;
    // Pulling tighter toward the tip, where it has the body by the chest.
    const r = coil * (1 - 0.2 * u);
    out.set(ground.x + Math.cos(a) * r, floor + low + (high - low) * u, ground.z + Math.sin(a) * r);
  }
  // A knotted, gnarled line rather than a clean spiral.
  out.x += 0.012 * Math.sin(s * 23 + v.seed * 7);
  out.z += 0.012 * Math.cos(s * 19 + v.seed * 3);
  // Root first: the coil runs up the vine as it winds.
  const b = smoothstep(wound * 1.5 - s * 0.5, 0, 1);
  return out.lerpVectors(sW, out, b);
}

/**
 * Plays the whole summoning, from the cracks to the fade. Resolves true on
 * the frame the vines pull tight round the victim (start the death there), or
 * false if it was cut short first. The drag, the withering and the fade carry
 * on by themselves and clean up after.
 */
export function rootVines(o: RootVinesOptions): Promise<boolean> {
  const { scene, fx, ground } = o;
  const floor = ground.y;
  const particles = o.particles ?? 24;
  const hold = o.hold ?? 1;
  const burstAt = Math.max(0.12, o.burstAt);
  const crackAt = Math.max(0, burstAt - 0.36);
  const killAt = burstAt + BIND;
  const retractAt = killAt + hold;
  const end = retractAt + RETRACT;
  const total = end + 0.65;
  const rig = acquire();
  const { vines, thorns, clods, earth } = rig;
  const material = vines.material, thornMaterial = thorns.material;
  material.opacity = thornMaterial.opacity = 1;
  material.depthWrite = thornMaterial.depthWrite = true;
  material.color.copy(FRESH);
  clods.reset();
  for (let i = 0; i < THORNS; i++) thorns.setMatrixAt(i, ZERO);
  thorns.instanceMatrix.needsUpdate = true;

  const phase = random.range(0, Math.PI * 2);
  const wind = random.next() < 0.5 ? 1 : -1;
  rig.vine.forEach((v, i) => {
    const a = phase + (i / VINES) * Math.PI * 2 + random.signed(0.3);
    const r = random.range(0.3, 0.44);
    v.rootX = ground.x + Math.cos(a) * r;
    v.rootZ = ground.z + Math.sin(a) * r;
    v.phase = a + random.signed(0.4);
    v.turns = random.range(1.05, 1.5);
    v.wind = wind;
    v.low = random.range(0.06, 0.2);
    v.high = random.range(0.62, 0.98);
    v.coil = random.range(0.18, 0.23);
    v.thick = random.range(0.052, 0.072);
    v.whip = random.range(1.05, 1.45);
    v.sway = random.range(0.05, 0.11);
    v.delay = random.range(0, 0.09);
    v.seed = random.range(0, 6.3);
  });

  earth.position.copy(ground).setY(floor + 0.005);
  earth.rotation.z = random.range(0, Math.PI * 2);
  earth.material.opacity = 0;
  earth.scale.setScalar(0.001);
  scene.add(earth, vines, thorns, clods.mesh);

  let now = 0, last = 0, nextRumble = crackAt;
  let burst = false, bound = false, withering = false;
  let cracking = false, coiling = false, dragging = false;
  let resolveBound: (hit: boolean) => void = () => undefined;
  const bind = new Promise<boolean>((resolve) => (resolveBound = resolve));
  const { line, frameN, frameB, radius, position, normal, uv } = rig;

  const buildVine = (index: number, v: Vine) => {
    const local = now - burstAt - v.delay;
    const grown = Ease.outCubic(clamp(local / WHIP, 0, 1));
    const wound = clamp((local - WHIP * 0.55) / COIL, 0, 1);
    const drag = smoothstep(now, killAt, retractAt);
    const back = Ease.inCubic(clamp((now - retractAt - v.delay) / RETRACT, 0, 1));
    // Revealed root first while it grows; drawn back in the same way.
    const reach = Math.max(0.0001, grown * (1 - back));
    const sink = back * (v.high + 0.25);
    const wither = 1 - 0.55 * back;
    // Centreline and radius.
    for (let j = 0; j < RINGS; j++) {
      const s = (reach * j) / (RINGS - 1);
      vinePoint(v, ground, s, now, wound, drag, sP);
      sP.y -= sink * (0.4 + 0.6 * s);
      line[j * 3] = sP.x;
      line[j * 3 + 1] = sP.y;
      line[j * 3 + 2] = sP.z;
      const f = j / (RINGS - 1);
      const taper = Math.pow(1 - f, 0.8) * (1 - 0.3 * s);
      const knot = 1 + 0.16 * Math.sin(s * 37 + v.seed * 11) + 0.1 * Math.sin(s * 71 + v.seed);
      // Swells where it squeezes.
      radius[j] = v.thick * taper * knot * wither * (1 + 0.12 * drag * (1 - back)) * Math.min(1, 0.4 + reach);
    }
    // Rotation-minimising frames along the line.
    for (let j = 0; j < RINGS; j++) {
      const a = Math.max(0, j - 1), b = Math.min(RINGS - 1, j + 1);
      sT.set(line[b * 3] - line[a * 3], line[b * 3 + 1] - line[a * 3 + 1], line[b * 3 + 2] - line[a * 3 + 2]);
      if (sT.lengthSq() < 1e-12) sT.set(0, 1, 0);
      sT.normalize();
      if (j === 0) {
        sN.set(1, 0, 0);
        if (Math.abs(sT.x) > 0.9) sN.set(0, 0, 1);
      } else sN.set(frameN[(j - 1) * 3], frameN[(j - 1) * 3 + 1], frameN[(j - 1) * 3 + 2]);
      sN.addScaledVector(sT, -sN.dot(sT)).normalize();
      sB.crossVectors(sT, sN);
      frameN[j * 3] = sN.x;
      frameN[j * 3 + 1] = sN.y;
      frameN[j * 3 + 2] = sN.z;
      frameB[j * 3] = sB.x;
      frameB[j * 3 + 1] = sB.y;
      frameB[j * 3 + 2] = sB.z;
    }
    // Rings into the shared buffers.
    const length = 1.6 + v.whip;
    for (let j = 0; j < RINGS; j++) {
      const s = (reach * j) / (RINGS - 1);
      for (let k = 0; k < ACROSS; k++) {
        const angle = (k / SIDES) * Math.PI * 2;
        const c = Math.cos(angle), n = Math.sin(angle);
        const nx = frameN[j * 3] * c + frameB[j * 3] * n;
        const ny = frameN[j * 3 + 1] * c + frameB[j * 3 + 1] * n;
        const nz = frameN[j * 3 + 2] * c + frameB[j * 3 + 2] * n;
        const i = (index * RINGS + j) * ACROSS + k;
        position.setXYZ(i, line[j * 3] + nx * radius[j], line[j * 3 + 1] + ny * radius[j], line[j * 3 + 2] + nz * radius[j]);
        normal.setXYZ(i, nx, ny, nz);
        uv.setXY(i, (k / SIDES) * 2, s * length * 3);
      }
    }
    // Thorns: hooked out of the bark at fixed places along it, once grown past.
    for (let t = 0; t < THORNS_PER_VINE; t++) {
      const slot = index * THORNS_PER_VINE + t;
      const at = 0.3 + (0.62 * (t + 0.5)) / THORNS_PER_VINE;
      if (at >= reach * 0.97) {
        thorns.setMatrixAt(slot, ZERO);
        continue;
      }
      const f = (at / reach) * (RINGS - 1), j = Math.min(RINGS - 2, Math.floor(f)), w = f - j;
      sP.set(line[j * 3], line[j * 3 + 1], line[j * 3 + 2]).lerp(sV.set(line[j * 3 + 3], line[j * 3 + 4], line[j * 3 + 5]), w);
      sT.set(line[j * 3 + 3] - line[j * 3], line[j * 3 + 4] - line[j * 3 + 1], line[j * 3 + 5] - line[j * 3 + 2]).normalize();
      const angle = v.seed * 3 + t * 2.4;
      sN.set(frameN[j * 3], frameN[j * 3 + 1], frameN[j * 3 + 2]).multiplyScalar(Math.cos(angle));
      sN.addScaledVector(sB.set(frameB[j * 3], frameB[j * 3 + 1], frameB[j * 3 + 2]), Math.sin(angle)).normalize();
      const r = radius[j] + (radius[j + 1] - radius[j]) * w;
      sP.addScaledVector(sN, r * 0.7);
      // Thorn frame: +y out of the bark, +z hooked on toward the tip.
      sB.crossVectors(sN, sT).normalize();
      sV.crossVectors(sB, sN);
      sX.makeBasis(sB, sN, sV);
      sQ.setFromRotationMatrix(sX);
      const size = clamp(r * 1.1, 0.004, 0.06);
      sS.set(size * 0.45, size * 1.9, size * 0.45);
      thorns.setMatrixAt(slot, sM.compose(sP, sQ, sS));
    }
  };

  const step = () => {
    const dt = Math.min(0.05, Math.max(0, now - last));
    last = now;
    // The earth: splits and tears open before anything comes out of it.
    const open = smoothstep(now, crackAt, burstAt + 0.08);
    earth.scale.setScalar(Math.max(0.001, 1.15 * (0.3 + 0.7 * Ease.outCubic(open))));
    earth.material.opacity = 0.92 * open * (1 - smoothstep(now, end, total));
    if (!cracking && now >= crackAt && now < burstAt) {
      cracking = true;
      o.onSound?.("crack", ground, burstAt - now);
    }
    // The vines have whipped up and begin to wind.
    if (!coiling && now >= burstAt + WHIP * 0.55 && now < killAt) {
      coiling = true;
      o.onSound?.("coil", ground, killAt - now);
    }
    // The grip has bitten; what is left is the long haul under.
    if (!dragging && now >= killAt + 0.3) {
      dragging = true;
      o.onSound?.("drag", ground, Math.max(0, end - now));
    }
    if (now < burstAt && now >= nextRumble) {
      nextRumble = now + 0.08;
      sP.copy(ground).setY(floor + 0.03);
      fx.spawnBurst(sP, EARTH, 4, { speed: 0.7, life: 0.3, radius: 0.32, gravity: 5, size: 0.05 });
      o.onImpact?.(0.04);
    }
    if (!burst && now >= burstAt) {
      burst = true;
      for (const v of rig.vine) {
        sP.set(v.rootX, floor + 0.03, v.rootZ);
        clods.spray(random, sP, 4, UP, 2.2, now, 0.04, 0.06);
        fx.spawnBurst(sP, EARTH, Math.max(4, Math.round(particles * 0.15)), { speed: 1.8, life: 0.5, radius: 0.06, gravity: 7, size: 0.05, rise: 1.2 });
      }
      fx.spawnSmoke(sP.copy(ground).setY(floor + 0.06), {
        count: 6, radius: 0.36, scale: 0.32, growth: 2.4, life: 1.1, speed: 1.2, rise: 0.2, color: 0x6e5e4a, opacity: 0.5,
      });
      o.onImpact?.(0.22);
      o.onSound?.("burst", ground, 0);
    }
    if (!bound && now >= killAt) {
      bound = true;
      // Pulled tight: bark creaks, splinters fly.
      sP.copy(ground).setY(floor + 0.55);
      fx.spawnBurst(sP, 0x6d5a3c, Math.round(particles * 0.35), { speed: 1.8, life: 0.45, radius: 0.18, gravity: 5, size: 0.04 });
      o.onImpact?.(0.35);
      o.onSound?.("grip", ground, 0);
      resolveBound(true);
    }
    if (!withering && now >= retractAt) {
      withering = true;
      for (const v of rig.vine) {
        sP.set(v.rootX, floor + 0.03, v.rootZ);
        clods.spray(random, sP, 2, UP, 1.2, now, 0.035, 0.05);
        fx.spawnBurst(sP, EARTH, 5, { speed: 0.9, life: 0.45, radius: 0.06, gravity: 5, size: 0.045 });
      }
    }
    if (now >= burstAt) {
      for (let i = 0; i < VINES; i++) buildVine(i, rig.vine[i]);
      position.needsUpdate = normal.needsUpdate = uv.needsUpdate = true;
      thorns.instanceMatrix.needsUpdate = true;
    }
    // Hidden by drawing nothing, never by `visible`: the effect rehearsal
    // compiles only what is visible.
    vines.geometry.setDrawRange(0, now >= burstAt && now < end + 0.05 ? Infinity : 0);
    // Drying out as they go: greyed, then gone.
    material.color.copy(FRESH).lerp(WITHERED, smoothstep(now, retractAt - 0.1, retractAt + RETRACT * 0.6));
    material.opacity = thornMaterial.opacity = 1 - smoothstep(now, end - RETRACT * 0.4, end);
    if (material.opacity < 0.98) material.depthWrite = thornMaterial.depthWrite = false;
    clods.update(now, dt, floor);
  };

  vines.geometry.setDrawRange(0, 0);
  void o.tweens.to({
    duration: total,
    easing: Ease.linear,
    onUpdate: (t) => {
      now = t * total;
      step();
    },
  }).finally(() => {
    resolveBound(false);
    material.opacity = thornMaterial.opacity = 1;
    material.depthWrite = thornMaterial.depthWrite = true;
    material.color.copy(FRESH);
    release(rig);
  });
  return bind;
}
