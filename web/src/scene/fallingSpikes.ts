/**
 * The monster knight's kill: it hauls the sky down on its victim. A shadow
 * gathers on the square and grit starts to dance at its edge, then jagged
 * spikes of bone and stone rain down one after another, a few at a time,
 * stab into the floor all round the victim at hard angles, and the biggest
 * drives straight down through the body (the victim's death starts on that
 * frame). Each landing kicks up dust and chips and jolts the camera. The
 * spikes stand there quivering a moment, then crumble, sink back into the
 * stone in a fall of grit, and fade.
 *
 * Every spike is one instance of ONE mesh, the chips another: two draw calls
 * plus the shadow. Shapes and textures are built once and shared; the rigs
 * are pooled; per frame only preallocated buffers are written.
 */
import * as T from "three";
import { Ease, type TweenManager } from "./tween";
import type { EffectsSystem } from "./effects";
import { ChipSpray, floorDecal, shadowTexture } from "./groundDebris";
import { rng } from "../core/rng";

const { smoothstep, clamp } = T.MathUtils;
const random = rng.fork("effects:fallingSpikes");

export const MAX_SPIKES = 12;
/** Height above the floor a spike falls from, and how fast. */
const DROP = 4.4, V0 = 3, GRAVITY = 24;
/** Seconds a spike takes to fall the whole way. */
export const FALL = (-V0 + Math.sqrt(V0 * V0 + 2 * GRAVITY * DROP)) / GRAVITY;
const SINK = 0.42;
const GRIT = 0x8c7a62;

// ---------------------------------------------------------------------------
// The spike: a broken shard of bone and stone, point down.

let spikeGeometry: T.BufferGeometry | null = null;

/** Unit spike: point at the origin, butt at y = 1, butt radius about 1. Jagged and kinked. */
export function shardGeometry(): T.BufferGeometry {
  if (spikeGeometry) return spikeGeometry;
  // Open-ended cone flipped point-down, butt capped by a broken, ragged end.
  const geo = new T.ConeGeometry(1, 1, 7, 7, false).rotateX(Math.PI).translate(0, 0.5, 0);
  const pos = geo.getAttribute("position");
  const colors = new Float32Array(pos.count * 3);
  const point = new T.Color(0xeee2c6), mid = new T.Color(0xb09a76), butt = new T.Color(0x4f4132), streak = new T.Color(0x6e5d48);
  const c = new T.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const a = Math.atan2(z, x);
    // Broken bands and facets, keyed on the position so shared corners stay closed.
    const band = Math.sin(Math.round(y * 7) * 12.9898) * 0.5 + 0.5;
    const facet = 1 + 0.2 * Math.sin(a * 3 + y * 11) + 0.16 * (band - 0.5);
    // A kink: shards are never straight.
    const kink = 0.22 * Math.sin(y * 4.2) * y;
    // The butt is snapped off, not flat.
    const snap = y > 0.98 ? 0.1 * Math.sin(a * 5 + 1.3) : 0;
    pos.setXYZ(i, x * facet + kink, y + snap, z * facet);
    c.copy(point).lerp(mid, smoothstep(y, 0.08, 0.45)).lerp(butt, smoothstep(y, 0.55, 1));
    c.lerp(streak, 0.35 * smoothstep(Math.sin(a * 4 + y * 3), 0.55, 0.95));
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute("color", new T.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.userData.__shared = true;
  spikeGeometry = geo;
  return geo;
}

// ---------------------------------------------------------------------------
// Pooled rigs.

interface Rig {
  spikes: T.InstancedMesh<T.BufferGeometry, T.MeshStandardMaterial>;
  chips: ChipSpray;
  shadow: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>;
  /** Per spike: where the point comes to rest (3), the fall direction (3), the quiver axis (3), its resting turn (4). */
  rest: Float32Array;
  dir: Float32Array;
  wobble: Float32Array;
  turn: Float32Array;
  length: Float32Array;
  radius: Float32Array;
  land: Float32Array;
  crumble: Float32Array;
  landed: Uint8Array;
  crumbled: Uint8Array;
}

const pool: Rig[] = [];

function acquire(): Rig {
  const pooled = pool.pop();
  if (pooled) return pooled;
  const material = new T.MeshStandardMaterial({
    vertexColors: true, flatShading: true, roughness: 0.78, metalness: 0.02, transparent: true, opacity: 1,
  });
  material.name = "Falling spikes";
  const spikes = new T.InstancedMesh(shardGeometry(), material, MAX_SPIKES);
  spikes.name = "Falling spikes";
  spikes.frustumCulled = false;
  spikes.castShadow = true;
  spikes.instanceMatrix.setUsage(T.DynamicDrawUsage);
  return {
    spikes,
    chips: new ChipSpray(36, 0xc6b796, "Spike chips"),
    shadow: floorDecal(shadowTexture(), "Spike shadow"),
    rest: new Float32Array(MAX_SPIKES * 3), dir: new Float32Array(MAX_SPIKES * 3),
    wobble: new Float32Array(MAX_SPIKES * 3), turn: new Float32Array(MAX_SPIKES * 4),
    length: new Float32Array(MAX_SPIKES), radius: new Float32Array(MAX_SPIKES),
    land: new Float32Array(MAX_SPIKES), crumble: new Float32Array(MAX_SPIKES),
    landed: new Uint8Array(MAX_SPIKES), crumbled: new Uint8Array(MAX_SPIKES),
  };
}

function release(rig: Rig) {
  rig.spikes.removeFromParent();
  rig.chips.mesh.removeFromParent();
  rig.shadow.removeFromParent();
  if (pool.length < 2) pool.push(rig);
  else {
    rig.spikes.material.dispose();
    rig.spikes.dispose();
    rig.chips.dispose();
    rig.shadow.geometry.dispose();
    rig.shadow.material.dispose();
  }
}

// ---------------------------------------------------------------------------
// The rain.

export interface FallingSpikesOptions {
  scene: T.Scene;
  tweens: TweenManager;
  fx: EffectsSystem;
  /** The victim's square, on the board's surface. */
  ground: T.Vector3;
  /** Seconds from now at which the killing spike drives through the body. */
  impactAt: number;
  /** Spikes in all (clamped 6..12). Default 9. */
  count?: number;
  /** Seconds the spikes stand after the kill before they crumble. Default 0.9. */
  hold?: number;
  /** Capture particle budget (quality preset). */
  particles?: number;
  /** Each landing, with how hard it hit (0..1): for the camera. */
  onImpact?: (strength: number) => void;
  /** Moments to be heard, where, and how many seconds each lasts (0: a blow). Cues "monsters/n-*". */
  onSound?: (moment: "fall" | "stab" | "hit" | "crumble", at: T.Vector3, seconds: number) => void;
}

const UP = new T.Vector3(0, 1, 0);
const ZERO = new T.Matrix4().makeScale(0, 0, 0);
const sP = new T.Vector3(), sD = new T.Vector3(), sA = new T.Vector3(), sS = new T.Vector3(), sT = new T.Vector3();
const sQ = new T.Quaternion(), sR = new T.Quaternion(), sM = new T.Matrix4();

/** How far above its resting point a spike is, `left` seconds before it lands. */
export function fallDistance(left: number) {
  return left <= 0 ? 0 : V0 * left + 0.5 * GRAVITY * left * left;
}

/**
 * Plays the whole rain, from the shadow to the fade. Resolves true on the
 * frame the killing spike runs the victim through (start the death there),
 * or false if it was cut short first. The hold, the crumble and the fade
 * carry on by themselves and clean up after.
 */
export function fallingSpikes(o: FallingSpikesOptions): Promise<boolean> {
  const { scene, fx, ground } = o;
  const floor = ground.y;
  const count = clamp(Math.round(o.count ?? 9), 6, MAX_SPIKES);
  const hold = o.hold ?? 0.9;
  const particles = o.particles ?? 24;
  const impactAt = Math.max(0.3, o.impactAt);
  const rig = acquire();
  const { spikes, chips, shadow } = rig;
  const material = spikes.material;
  material.opacity = 1;
  material.depthWrite = true;
  chips.reset();
  spikes.count = count;

  // The killing spike first: near-vertical, through the middle of the body.
  // The rest ring it, raking in at hard angles, landing either side of it.
  const phase = random.range(0, Math.PI * 2);
  let firstLand = impactAt, lastCrumble = 0;
  for (let i = 0; i < count; i++) {
    const kill = i === 0;
    const angle = phase + (i / count) * Math.PI * 2 + random.signed(0.35);
    // Two of them land tight against the body, the rest further out.
    const r = kill ? 0 : i <= 2 ? random.range(0.1, 0.17) : random.range(0.24, 0.5);
    const tilt = kill ? random.range(0.03, 0.1) : random.range(0.18, 0.5);
    const cx = Math.cos(angle), cz = Math.sin(angle);
    // Falling in from outside, so they stand leaning out from the victim.
    sD.set(-cx * Math.sin(tilt), -Math.cos(tilt), -cz * Math.sin(tilt));
    if (kill) sD.set(random.signed(0.08), -1, random.signed(0.08)).normalize();
    const k = i * 3;
    rig.dir[k] = sD.x;
    rig.dir[k + 1] = sD.y;
    rig.dir[k + 2] = sD.z;
    // The point buries itself in the stone.
    const depth = kill ? 0.16 : random.range(0.08, 0.18);
    rig.rest[k] = ground.x + cx * r + sD.x * depth;
    rig.rest[k + 1] = floor + sD.y * depth;
    rig.rest[k + 2] = ground.z + cz * r + sD.z * depth;
    // Shaft up behind the point, given a random roll about its own length.
    sQ.setFromUnitVectors(UP, sT.copy(sD).negate());
    sR.setFromAxisAngle(UP, random.range(0, Math.PI * 2));
    sQ.multiply(sR);
    rig.turn[i * 4] = sQ.x;
    rig.turn[i * 4 + 1] = sQ.y;
    rig.turn[i * 4 + 2] = sQ.z;
    rig.turn[i * 4 + 3] = sQ.w;
    sA.crossVectors(sD, UP);
    if (sA.lengthSq() < 1e-4) sA.set(1, 0, 0);
    sA.normalize();
    rig.wobble[k] = sA.x;
    rig.wobble[k + 1] = sA.y;
    rig.wobble[k + 2] = sA.z;
    rig.length[i] = kill ? 1.55 : random.range(0.7, 1.15);
    rig.radius[i] = kill ? 0.115 : random.range(0.065, 0.095);
    rig.land[i] = kill ? impactAt : impactAt + random.range(-0.26, 0.16);
    rig.crumble[i] = impactAt + hold + (kill ? 0.12 : random.range(-0.08, 0.1));
    rig.landed[i] = 0;
    rig.crumbled[i] = 0;
    firstLand = Math.min(firstLand, rig.land[i]);
    lastCrumble = Math.max(lastCrumble, rig.crumble[i]);
    spikes.setMatrixAt(i, ZERO);
  }
  spikes.instanceMatrix.needsUpdate = true;
  const end = lastCrumble + SINK;
  const total = end + 0.35;

  shadow.position.copy(ground).setY(floor + 0.004);
  shadow.material.opacity = 0;
  shadow.scale.setScalar(0.001);
  scene.add(shadow, spikes, chips.mesh);

  let now = 0, last = 0, nextGrit = 0.08;
  let struck = false, falling = false, crumbling = false;
  let resolveImpact: (hit: boolean) => void = () => undefined;
  const impact = new Promise<boolean>((resolve) => (resolveImpact = resolve));

  const dust = (at: T.Vector3, strength: number) => {
    fx.spawnSmoke(sS.copy(at).setY(floor + 0.05), {
      count: Math.max(2, Math.round(2 + 4 * strength)), radius: 0.08 + 0.2 * strength, scale: 0.18 + 0.22 * strength,
      growth: 2.4, life: 0.8 + 0.4 * strength, speed: 0.7 + 1.2 * strength, rise: 0.16, color: 0x8f8170, opacity: 0.5,
    });
    fx.spawnBurst(sS.setY(floor + 0.04), GRIT, Math.max(3, Math.round(particles * 0.18 * strength)), {
      speed: 1.2 + 1.6 * strength, life: 0.5, radius: 0.05 + 0.08 * strength, gravity: 7, size: 0.035 + 0.02 * strength, rise: 1,
    });
  };

  const step = () => {
    const dt = Math.min(0.05, Math.max(0, now - last));
    last = now;

    if (!falling) {
      falling = true;
      o.onSound?.("fall", ground, Math.max(0, impactAt - now));
    }

    // The telegraph: a shadow gathering on the square, grit dancing at its rim.
    const gather = smoothstep(now, 0, Math.max(0.05, firstLand));
    const lift = 1 - smoothstep(now, impactAt + 0.05, impactAt + 0.5);
    shadow.material.opacity = 0.72 * gather * lift;
    shadow.scale.setScalar(Math.max(0.001, 1.45 - 0.45 * Ease.outCubic(gather)));
    if (now < firstLand && now >= nextGrit) {
      nextGrit = now + 0.09;
      const a = random.range(0, Math.PI * 2);
      sS.set(ground.x + Math.cos(a) * 0.5, floor + 0.03, ground.z + Math.sin(a) * 0.5);
      fx.spawnBurst(sS, GRIT, 3, { speed: 0.5, life: 0.35, radius: 0.12, gravity: 4, size: 0.04, rise: 0.8 });
    }

    for (let i = 0; i < count; i++) {
      const k = i * 3, q = i * 4;
      const left = rig.land[i] - now;
      if (left > FALL) continue;
      sD.set(rig.dir[k], rig.dir[k + 1], rig.dir[k + 2]);
      sP.set(rig.rest[k], rig.rest[k + 1], rig.rest[k + 2]).addScaledVector(sD, -fallDistance(left));
      sQ.set(rig.turn[q], rig.turn[q + 1], rig.turn[q + 2], rig.turn[q + 3]);
      let shrink = 1;
      if (left <= 0) {
        if (!rig.landed[i]) {
          rig.landed[i] = 1;
          const kill = i === 0;
          sT.set(rig.rest[k], floor + 0.02, rig.rest[k + 2]);
          dust(sT, kill ? 1 : 0.45);
          sA.set(-sD.x, 0.6, -sD.z);
          chips.spray(random, sT, kill ? 7 : 3, sA, kill ? 2.4 : 1.7, now, kill ? 0.05 : 0.035);
          o.onImpact?.(kill ? 0.45 : 0.12);
          o.onSound?.(kill ? "hit" : "stab", ground, 0);
          if (kill && !struck) {
            struck = true;
            sT.set(ground.x, floor + 0.55, ground.z);
            fx.spawnBurst(sT, 0xeee2c6, Math.round(particles * 0.4), { speed: 2.2, life: 0.45, radius: 0.1, gravity: 5, size: 0.05 });
            resolveImpact(true);
          }
        }
        // Quivering from the blow, dying away.
        const age = -left;
        sR.setFromAxisAngle(sA.set(rig.wobble[k], rig.wobble[k + 1], rig.wobble[k + 2]), 0.07 * Math.exp(-age * 9) * Math.sin(age * 55));
        sQ.premultiply(sR);
        // Crumbling: it sinks back into the stone along its own length and thins.
        const sunk = Ease.inCubic(clamp((now - rig.crumble[i]) / SINK, 0, 1));
        if (sunk > 0) {
          if (!rig.crumbled[i]) {
            rig.crumbled[i] = 1;
            if (!crumbling) {
              crumbling = true;
              o.onSound?.("crumble", ground, Math.max(0, end - now));
            }
            sT.set(rig.rest[k], floor, rig.rest[k + 2]).addScaledVector(sD, -rig.length[i] * 0.45);
            chips.spray(random, sT, 3, UP, 1.1, now, 0.03, 0.12);
            fx.spawnBurst(sT, 0xd8c9a4, 6, { speed: 0.8, life: 0.5, radius: 0.08, gravity: 5, size: 0.04 });
            sT.set(rig.rest[k], floor + 0.04, rig.rest[k + 2]);
            fx.spawnBurst(sT, GRIT, 5, { speed: 0.9, life: 0.5, radius: 0.06, gravity: 4, size: 0.05 });
          }
          sP.addScaledVector(sD, rig.length[i] * 0.95 * sunk);
          shrink = 1 - 0.45 * sunk;
        }
      }
      sS.set(rig.radius[i] * shrink, rig.length[i], rig.radius[i] * shrink);
      spikes.setMatrixAt(i, sM.compose(sP, sQ, sS));
    }
    spikes.instanceMatrix.needsUpdate = true;
    material.opacity = 1 - smoothstep(now, end - SINK * 0.5, end);
    if (material.opacity < 0.98) material.depthWrite = false;
    chips.update(now, dt, floor);
  };

  void o.tweens.to({
    duration: total,
    easing: Ease.linear,
    onUpdate: (t) => {
      now = t * total;
      step();
    },
  }).finally(() => {
    resolveImpact(false);
    material.opacity = 1;
    material.depthWrite = true;
    release(rig);
  });
  return impact;
}
