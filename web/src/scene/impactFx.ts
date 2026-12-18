/**
 * The weight of a kill.
 *
 * Every capture already has its own signature effect (the fireball, the falling
 * spikes, the hammer's ground wave...). This module is the layer underneath
 * that makes any of them land: a tense wind-up on the condemned, a hit-stop on
 * the frame of contact, and staggered detonations - the blow, the burst through
 * the body, the floor answering - each with a white-hot core, a shock front
 * thrown through the air, streaking sparks, stone chips bouncing off the board,
 * and a cracked, glowing scorch left on the square.
 *
 * Everything is pooled and built once: one instanced mesh of sparks, one of
 * chips, a handful of sprites and floor decals, all hidden by scaling to zero
 * (never `.visible`, so the shader warm-up sees them). Updating writes into
 * preallocated buffers only. Timing runs on two clocks: the simulation clock
 * (frozen by the hit-stop, so debris hangs in the air with the figures) and the
 * wall clock (the flash and the shock front, which must stay brief whatever the
 * simulation is doing).
 */
import * as T from "three";

import { rng, type RandomStream } from "../core/rng";
import type { Army } from "../core/armies";
import { ChipSpray, floorDecal, tornEarthTexture } from "./groundDebris";
import type { SpellLight } from "./spells";
import { radialTexture, shockwaveTexture } from "./textures";

const { smoothstep, clamp } = T.MathUtils;

/** How a blow breaks: the attacking army's material. */
export type ImpactStyle = "arcane" | "steel" | "earth" | "machine";

export function impactStyleFor(army?: Army): ImpactStyle {
  if (army === "wizards") return "arcane";
  if (army === "robots") return "machine";
  if (army === "monsters") return "earth";
  return "steel";
}

interface StyleLook {
  /** The two spark colours, alternated. */
  spark: number;
  spark2: number;
  /** Heat left in the cracks of the scorch. */
  glow: number;
  /** Tint of the scorch itself. */
  scorch: number;
  /** Shock front colour. */
  ring: number;
  /** Share of the particle budget spent on sparks / chips per detonation. */
  sparks: number;
  chips: number;
  /** Launch speed of the sparks. */
  sparkSpeed: number;
  /** Spark streak length per unit of speed. */
  streak: number;
}

/**
 * Wizards break in arcane light, Templars in steel and hot iron, monsters tear
 * the earth up, robots short out in electric sparks.
 */
export const IMPACT_LOOKS: Record<ImpactStyle, StyleLook> = {
  arcane: { spark: 0xc99bff, spark2: 0xf3e6ff, glow: 0xa060ff, scorch: 0x8d7f98, ring: 0xd8b8ff, sparks: 0.5, chips: 0.3, sparkSpeed: 6.5, streak: 0.022 },
  steel: { spark: 0xffc777, spark2: 0xfff1d6, glow: 0xff6a1c, scorch: 0xa08b76, ring: 0xffe2b0, sparks: 0.75, chips: 0.35, sparkSpeed: 8.5, streak: 0.028 },
  earth: { spark: 0xff8a3a, spark2: 0xffc26a, glow: 0xff4a10, scorch: 0x8a7558, ring: 0xd9c39c, sparks: 0.22, chips: 0.8, sparkSpeed: 5.5, streak: 0.02 },
  machine: { spark: 0x8ff4ff, spark2: 0xffd27a, glow: 0x20d4ff, scorch: 0x6b7280, ring: 0xa8f4ff, sparks: 0.9, chips: 0.3, sparkSpeed: 9.5, streak: 0.03 },
};

/** One detonation. */
export interface Detonation {
  /** Centre of the blast (usually the victim's chest). */
  at: T.Vector3;
  /** Board surface height under it. */
  floor: number;
  /** Direction the blow travelled, flat. */
  dir: T.Vector3;
  style: ImpactStyle;
  /** 0.6 (a footsoldier's stab) .. 2.4 (the checkmating blow). */
  power: number;
  /** Chips torn off the square. */
  ground?: boolean;
  /** A cracked scorch left on the square, its cracks glowing. */
  scorch?: boolean;
  /** Shock front through the air. */
  ring?: boolean;
  /** White core flash (keep for the main blow only). */
  core?: boolean;
}

/** The figure a telegraph is aimed at: what it needs from a PieceView. */
export interface Condemned {
  readonly runtime: T.Object3D;
  setAlarm(value: number): void;
}

interface Timed {
  /** Seconds left (simulation clock) before it fires. */
  delay: number;
  fire: (() => void) | null;
}

interface SpriteFx {
  sprite: T.Sprite;
  material: T.SpriteMaterial;
  age: number;
  life: number;
  from: number;
  to: number;
  peak: number;
}

interface DecalFx {
  scorch: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>;
  glow: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>;
  age: number;
  life: number;
  size: number;
}

const HIDDEN = new T.Matrix4().makeScale(0, 0, 0);
const UP = new T.Vector3(0, 1, 0);
const sP = new T.Vector3(), sV = new T.Vector3(), sS = new T.Vector3(), sD = new T.Vector3();
const sQ = new T.Quaternion(), sM = new T.Matrix4(), sC = new T.Color();
const SPARK_GRAVITY = 9;
const FREEZE_SCALE = 0.035;
const MAX_TELEGRAPH = 3.2;

type Shared = T.DataTexture & { __shared: true };
let crackMap: Shared | null = null;

/** Bright fractures running out from the centre, on black: heat left in the stone. */
function crackGlowTexture(): Shared {
  if (crackMap) return crackMap;
  const size = 128;
  const bytes = new Uint8Array(size * size * 4);
  const hash = (k: number) => {
    const s = Math.sin(k * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const branches = 9;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5, dy = (y + 0.5) / size - 0.5;
      const r = Math.hypot(dx, dy) * 2;
      const a = Math.atan2(dy, dx) / (Math.PI * 2) + 0.5;
      let crack = 0;
      for (let k = 0; k < branches; k++) {
        const heading = (k + hash(k) * 0.6) / branches;
        let d = Math.abs(a - heading - 0.03 * Math.sin(r * 17 + k * 2.3) - 0.015 * Math.sin(r * 41 + k));
        d = Math.min(d, 1 - d) * Math.PI * 2 * r;
        const reach = 0.55 + 0.4 * hash(k + 17);
        const width = 0.03 * (1 - smoothstep(r, 0.05, reach)) + 0.004;
        crack = Math.max(crack, (1 - smoothstep(d, width * 0.3, width)) * (1 - smoothstep(r, reach * 0.8, reach)));
      }
      // The molten heart where the blow went in.
      const heart = 1 - smoothstep(r, 0.04, 0.2);
      const v = Math.max(crack, heart * 0.9);
      const i = (y * size + x) * 4;
      bytes[i] = bytes[i + 1] = bytes[i + 2] = Math.round(255 * v);
      bytes[i + 3] = Math.round(255 * v);
    }
  const texture = new T.DataTexture(bytes, size, size);
  texture.colorSpace = T.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.needsUpdate = true;
  crackMap = Object.assign(texture, { __shared: true as const });
  return crackMap;
}

/**
 * Streaking sparks: thin additive slivers stretched along their velocity, one
 * instanced mesh, per-instance colour. Ballistic, skipping off the floor once.
 */
class SparkStreaks {
  readonly mesh: T.InstancedMesh<T.BoxGeometry, T.MeshBasicMaterial>;
  private readonly p: Float32Array;
  private readonly v: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly width: Float32Array;
  private readonly stretch: Float32Array;
  private next = 0;
  private live = false;

  constructor(readonly capacity: number) {
    const material = new T.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
    });
    material.name = "impact_sparks";
    this.mesh = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), material, capacity);
    this.mesh.name = "impact_sparks";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9;
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.p = new Float32Array(capacity * 3);
    this.v = new Float32Array(capacity * 3);
    this.age = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.width = new Float32Array(capacity);
    this.stretch = new Float32Array(capacity);
    // Colour attribute from the start, so the warm-up compiles the same program.
    for (let i = 0; i < capacity; i++) {
      this.mesh.setMatrixAt(i, HIDDEN);
      this.mesh.setColorAt(i, sC.setHex(0xffffff));
    }
  }

  emit(random: RandomStream, at: T.Vector3, count: number, dir: T.Vector3, speed: number, streak: number, a: number, b: number): void {
    for (let n = 0; n < count; n++) {
      const i = this.next++ % this.capacity, k = i * 3;
      this.p[k] = at.x + random.signed(0.06);
      this.p[k + 1] = at.y + random.signed(0.06);
      this.p[k + 2] = at.z + random.signed(0.06);
      // A hemisphere thrown up and out, biased down the line of the blow.
      sV.set(random.signed(1), random.range(-0.15, 1), random.signed(1)).normalize();
      sV.addScaledVector(dir, 0.9).normalize().multiplyScalar(speed * random.range(0.4, 1.15));
      this.v[k] = sV.x;
      this.v[k + 1] = sV.y + random.range(0.5, 2);
      this.v[k + 2] = sV.z;
      this.age[i] = 0;
      this.life[i] = random.range(0.22, 0.55);
      this.width[i] = random.range(0.012, 0.024);
      this.stretch[i] = streak;
      this.mesh.setColorAt(i, sC.setHex(random.next() < 0.6 ? a : b));
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.live = true;
  }

  update(dt: number, floor: number): void {
    if (!this.live) return;
    let live = false;
    for (let i = 0; i < this.capacity; i++) {
      const life = this.life[i];
      if (life <= 0) continue;
      this.age[i] += dt;
      if (this.age[i] >= life) {
        this.life[i] = 0;
        this.mesh.setMatrixAt(i, HIDDEN);
        continue;
      }
      live = true;
      const k = i * 3;
      this.v[k + 1] -= SPARK_GRAVITY * dt;
      this.p[k] += this.v[k] * dt;
      this.p[k + 1] += this.v[k + 1] * dt;
      this.p[k + 2] += this.v[k + 2] * dt;
      if (this.p[k + 1] < floor + 0.01 && this.v[k + 1] < 0) {
        // Skips off the stone once, losing most of its fire.
        this.p[k + 1] = floor + 0.01;
        this.v[k + 1] *= -0.35;
        this.v[k] *= 0.55;
        this.v[k + 2] *= 0.55;
      }
      sV.set(this.v[k], this.v[k + 1], this.v[k + 2]);
      const speed = sV.length();
      if (speed > 1e-4) sQ.setFromUnitVectors(UP, sD.copy(sV).divideScalar(speed));
      const fade = 1 - smoothstep(this.age[i], life * 0.45, life);
      const w = this.width[i] * fade;
      sS.set(w, Math.max(w, speed * this.stretch[i] * fade), w);
      sP.set(this.p[k], this.p[k + 1], this.p[k + 2]);
      this.mesh.setMatrixAt(i, sM.compose(sP, sQ, sS));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.live = live;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}

export interface ImpactKitOptions {
  /** One board square, in world units. */
  tile: number;
  /** Capture particle budget of the preset. */
  particles: number;
  /** Bloom is on: flashes are held back so they do not blow out. */
  bloom: boolean;
  /** Seeded stream; defaults to a fork of the root generator. */
  random?: RandomStream;
}

export class ImpactKit {
  readonly group = new T.Group();

  private readonly random: RandomStream;
  private readonly tile: number;
  private particles: number;
  private bloom: boolean;

  private readonly sparks: SparkStreaks;
  private readonly chips: ChipSpray;
  private readonly cores: SpriteFx[] = [];
  private readonly rings: SpriteFx[] = [];
  private readonly decals: DecalFx[] = [];
  private coreCursor = 0;
  private ringCursor = 0;
  private decalCursor = 0;
  private readonly timers: Timed[] = [];
  private readonly coreMap: T.CanvasTexture;
  private readonly ringMap: T.CanvasTexture;
  private readonly warnMap: T.CanvasTexture;

  // Hit-stop, on the wall clock.
  private frozen = 0;
  // Exposure kick: the frame goes white for an instant, then settles.
  private flash = 0;
  private flashAge = 1;
  // The impact light.
  private light: SpellLight | null = null;
  private lightAt = new T.Vector3();
  private lightPeak = 0;
  private lightAge = 0;
  private lightLife = 0.4;

  // The wind-up on the condemned.
  private target: Condemned | null = null;
  private readonly targetHome = new T.Vector3();
  private tension = 0;
  private tensionAge = 0;
  private warnPhase = 0;
  private readonly warnRing: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>;
  private readonly warnGlow: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>;

  private now = 0;
  private floor = 0;

  constructor(options: ImpactKitOptions) {
    this.group.name = "impact_fx";
    this.random = options.random ?? rng.fork("scene:impact");
    this.tile = options.tile;
    this.particles = options.particles;
    this.bloom = options.bloom;

    this.sparks = new SparkStreaks(112);
    this.group.add(this.sparks.mesh);
    this.chips = new ChipSpray(72, 0x6c6257, "impact_chips");
    this.group.add(this.chips.mesh);

    this.coreMap = radialTexture("rgba(255,255,255,1)", "rgba(255,255,255,0)");
    this.ringMap = shockwaveTexture();
    this.warnMap = shockwaveTexture();

    for (let i = 0; i < 3; i++) this.cores.push(this.sprite(this.coreMap, `impact_core_${i}`, 12));
    for (let i = 0; i < 5; i++) this.rings.push(this.sprite(this.ringMap, `impact_ring_${i}`, 8));

    const scorchMap = tornEarthTexture();
    const glowMap = crackGlowTexture();
    for (let i = 0; i < 3; i++) {
      const scorch = floorDecal(scorchMap, `impact_scorch_${i}`);
      const glow = floorDecal(glowMap, `impact_crack_${i}`);
      glow.material.blending = T.AdditiveBlending;
      glow.renderOrder = 7;
      scorch.scale.setScalar(0);
      glow.scale.setScalar(0);
      this.group.add(scorch, glow);
      this.decals.push({ scorch, glow, age: 0, life: 0, size: 1 });
    }

    // The target lock: a red ring closing on the condemned, and a glow beneath.
    this.warnRing = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({
      map: this.warnMap, color: 0xff2414, transparent: true, opacity: 0, depthWrite: false,
      blending: T.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    }));
    this.warnRing.name = "impact_warn_ring";
    this.warnRing.rotation.x = -Math.PI / 2;
    this.warnRing.renderOrder = 7;
    this.warnRing.scale.setScalar(0);
    this.warnGlow = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({
      map: this.coreMap, color: 0xb0100a, transparent: true, opacity: 0, depthWrite: false,
      blending: T.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    }));
    this.warnGlow.name = "impact_warn_glow";
    this.warnGlow.rotation.x = -Math.PI / 2;
    this.warnGlow.renderOrder = 6;
    this.warnGlow.scale.setScalar(0);
    this.group.add(this.warnRing, this.warnGlow);

    for (let i = 0; i < 8; i++) this.timers.push({ delay: 0, fire: null });
  }

  private sprite(map: T.Texture, name: string, order: number): SpriteFx {
    const material = new T.SpriteMaterial({
      map, transparent: true, depthWrite: false, blending: T.AdditiveBlending, opacity: 0,
    });
    const sprite = new T.Sprite(material);
    sprite.name = name;
    sprite.renderOrder = order;
    sprite.frustumCulled = false;
    sprite.scale.setScalar(0);
    this.group.add(sprite);
    return { sprite, material, age: 0, life: 0, from: 0, to: 0, peak: 0 };
  }

  /** The preset changed: particle counts and flash strength follow it. */
  configure(particles: number, bloom: boolean): void {
    this.particles = particles;
    this.bloom = bloom;
  }

  // ------------------------------------------------------------------ clock

  /**
   * Hit-stop: the simulation all but stops for `seconds` of wall time, then
   * snaps back. Overlapping stops do not stack, the longer one wins.
   */
  freeze(seconds: number): void {
    this.frozen = Math.max(this.frozen, seconds);
  }

  /** Consumes wall time and returns the factor to scale this frame's simulation by. */
  clock(raw: number): number {
    if (this.frozen <= 0) return 1;
    this.frozen -= raw;
    return FREEZE_SCALE;
  }

  get freezing(): boolean {
    return this.frozen > 0;
  }

  /** Runs `fire` after `delay` seconds of simulation time (so a hit-stop holds it too). */
  after(delay: number, fire: () => void): void {
    if (delay <= 0) {
      fire();
      return;
    }
    let slot = this.timers.find((timer) => timer.fire === null);
    if (!slot) {
      // Full: the soonest one goes off now rather than any being lost.
      slot = this.timers.reduce((a, b) => (a.delay <= b.delay ? a : b));
      const early = slot.fire;
      slot.fire = null;
      early?.();
    }
    slot.delay = delay;
    slot.fire = fire;
  }

  /** Drops every pending detonation (new game, a beat cut short). */
  cancel(): void {
    for (const timer of this.timers) timer.fire = null;
  }

  /** Multiplier on the renderer's exposure this frame (darkening wind-up, white flash). */
  get exposure(): number {
    const dim = 1 - 0.14 * this.tension;
    const kick = this.flashAge < 0.035 ? this.flash : this.flash * Math.exp(-(this.flashAge - 0.035) * 16);
    return dim * (1 + kick);
  }

  /** The impact lights the hall: a point light spiking and dying at the blast. */
  setLight(light: SpellLight | null, at: T.Vector3, peak: number, life = 0.4): void {
    this.light?.release();
    this.light = light;
    this.lightAt.copy(at);
    this.lightPeak = peak;
    this.lightAge = 0;
    this.lightLife = life;
    light?.set(at, peak);
  }

  // -------------------------------------------------------------- telegraph

  /**
   * The wind-up: the condemned's square is locked by a red ring closing in on
   * it faster and faster, the figure glows and trembles, and the hall dims.
   * Ends when the blow lands ({@link release}), or on its own after a few
   * seconds if it never does.
   */
  telegraph(target: Condemned, ground: T.Vector3): void {
    this.release();
    this.target = target;
    this.targetHome.copy(target.runtime.position);
    this.tension = 0;
    this.tensionAge = 0;
    this.warnPhase = 0;
    this.warnRing.position.set(ground.x, ground.y + 0.012, ground.z);
    this.warnGlow.position.set(ground.x, ground.y + 0.01, ground.z);
  }

  /** The blow has landed (or the beat was cut short): the wind-up lets go. */
  release(): void {
    const target = this.target;
    if (!target) return;
    target.runtime.position.x = this.targetHome.x;
    target.runtime.position.z = this.targetHome.z;
    target.setAlarm(0);
    this.target = null;
    this.tension = 0;
    this.warnRing.scale.setScalar(0);
    this.warnGlow.scale.setScalar(0);
    this.warnRing.material.opacity = 0;
    this.warnGlow.material.opacity = 0;
  }

  // ------------------------------------------------------------- detonation

  /** One blast. Cheap to call; all of it comes out of the pools. */
  detonate(d: Detonation): void {
    const look = IMPACT_LOOKS[d.style];
    const power = clamp(d.power, 0.3, 2.6);
    this.floor = d.floor;
    const budget = this.particles;

    if (d.core !== false) {
      const core = this.cores[this.coreCursor++ % this.cores.length];
      // Bloom multiplies anything this bright: there it is a hot pinpoint, not a sun.
      this.start(core, d.at, 0.07, (this.bloom ? 0.3 : 0.5) * power, (this.bloom ? 0.7 : 1.15) * power, this.bloom ? 0.28 : 0.85);
      core.material.color.setHex(look.spark2);
      this.flash = Math.max(this.flash, (this.bloom ? 0.06 : 0.22) * Math.min(1.4, power));
      this.flashAge = 0;
    }
    if (d.ring !== false) {
      const ring = this.rings[this.ringCursor++ % this.rings.length];
      this.start(ring, d.at, 0.3 + 0.05 * power, 0.25 * power, 2.1 * power, this.bloom ? 0.5 : 0.8);
      ring.material.color.setHex(look.ring);
      ring.material.rotation = this.random.range(0, Math.PI * 2);
    }

    const sparkCount = Math.round(clamp(budget * look.sparks * 0.45 * power, 3, 40));
    this.sparks.emit(this.random, d.at, sparkCount, d.dir, look.sparkSpeed * (0.8 + 0.2 * power),
      look.streak, look.spark, look.spark2);

    if (d.ground !== false) {
      const chipCount = Math.round(clamp(budget * look.chips * 0.4 * power, 3, 30));
      sP.set(d.at.x, d.floor + 0.04, d.at.z);
      sD.copy(d.dir).multiplyScalar(0.35).setY(0.6);
      this.chips.spray(this.random, sP, chipCount, sD, 3.6 + 1.1 * power, this.now, 0.045 + 0.012 * power, 0.18);
    }

    if (d.scorch) {
      const decal = this.decals[this.decalCursor++ % this.decals.length];
      decal.age = 0;
      decal.life = 2.6;
      decal.size = this.tile * clamp(0.75 + 0.3 * power, 0.8, 1.6);
      decal.scorch.position.set(d.at.x, d.floor + 0.006, d.at.z);
      decal.glow.position.set(d.at.x, d.floor + 0.008, d.at.z);
      const spin = this.random.range(0, Math.PI * 2);
      decal.scorch.rotation.z = spin;
      decal.glow.rotation.z = spin;
      decal.scorch.material.color.setHex(look.scorch);
      decal.glow.material.color.setHex(look.glow);
    }

    this.release();
  }

  private start(fx: SpriteFx, at: T.Vector3, life: number, from: number, to: number, peak: number): void {
    fx.sprite.position.copy(at);
    fx.age = 0;
    fx.life = life;
    fx.from = from;
    fx.to = to;
    fx.peak = peak;
    fx.sprite.scale.setScalar(from);
    fx.material.opacity = peak;
  }

  // ----------------------------------------------------------------- update

  /**
   * @param sim simulation step (slowed by the hit-stop)
   * @param raw wall-clock step
   */
  update(sim: number, raw: number): void {
    this.now += sim;

    for (const timer of this.timers) {
      if (!timer.fire) continue;
      timer.delay -= sim;
      if (timer.delay > 0) continue;
      const fire = timer.fire;
      timer.fire = null;
      fire();
    }

    // The flash and the shock front are wall-clock: a hit-stop must never
    // hold a white frame on screen.
    this.flashAge += raw;
    if (this.flashAge > 0.4) this.flash = 0;
    for (const core of this.cores) this.stepSprite(core, raw, 2.4);
    for (const ring of this.rings) this.stepSprite(ring, raw, 1.6);

    if (this.light) {
      this.lightAge += raw;
      const t = this.lightAge / this.lightLife;
      if (t >= 1) {
        this.light.release();
        this.light = null;
      } else {
        this.light.set(this.lightAt, this.lightPeak * Math.pow(1 - t, 2.2));
      }
    }

    this.sparks.update(sim, this.floor);
    this.chips.update(this.now, sim, this.floor);

    for (const decal of this.decals) {
      if (decal.life <= 0) continue;
      decal.age += sim;
      const t = decal.age / decal.life;
      if (t >= 1) {
        decal.life = 0;
        decal.scorch.scale.setScalar(0);
        decal.glow.scale.setScalar(0);
        continue;
      }
      // Punched in at once, the cracks cooling first, then the mark fading out.
      const grow = 0.7 + 0.3 * smoothstep(decal.age, 0, 0.08);
      decal.scorch.scale.setScalar(decal.size * grow);
      decal.glow.scale.setScalar(decal.size * grow * 0.92);
      decal.scorch.material.opacity = 0.85 * (1 - smoothstep(t, 0.55, 1));
      decal.glow.material.opacity = (this.bloom ? 0.7 : 1) * Math.pow(1 - smoothstep(decal.age, 0.05, 1.3), 1.5);
    }

    this.stepTelegraph(raw);
  }

  private stepSprite(fx: SpriteFx, dt: number, curve: number): void {
    if (fx.life <= 0) return;
    fx.age += dt;
    const t = fx.age / fx.life;
    if (t >= 1) {
      fx.life = 0;
      fx.sprite.scale.setScalar(0);
      fx.material.opacity = 0;
      return;
    }
    const eased = 1 - Math.pow(1 - t, 2.4);
    fx.sprite.scale.setScalar(fx.from + (fx.to - fx.from) * eased);
    fx.material.opacity = fx.peak * Math.pow(1 - t, curve);
  }

  private stepTelegraph(dt: number): void {
    const target = this.target;
    if (!target) return;
    this.tensionAge += dt;
    if (this.tensionAge > MAX_TELEGRAPH) {
      this.release();
      return;
    }
    this.tension = smoothstep(this.tensionAge, 0, 1.1);
    // The lock tightens: each pass of the ring is quicker than the last.
    this.warnPhase += dt * (1.3 + 3.2 * this.tension);
    const phase = this.warnPhase - Math.floor(this.warnPhase);
    const span = this.tile * (1.9 - 1.25 * phase);
    this.warnRing.scale.setScalar(span);
    this.warnRing.material.opacity = (this.bloom ? 0.45 : 0.7) * Math.sin(Math.PI * phase) * (0.35 + 0.65 * this.tension);
    this.warnGlow.scale.setScalar(this.tile * (0.9 + 0.35 * this.tension));
    this.warnGlow.material.opacity = (this.bloom ? 0.35 : 0.55) * this.tension * (0.75 + 0.25 * Math.sin(this.tensionAge * 14));
    // The condemned shakes where it stands, and burns red.
    const tremble = 0.004 + 0.014 * this.tension;
    target.runtime.position.x = this.targetHome.x + Math.sin(this.tensionAge * 71) * tremble;
    target.runtime.position.z = this.targetHome.z + Math.cos(this.tensionAge * 59) * tremble;
    target.setAlarm(0.2 + 0.4 * this.tension);
  }

  /** Everything off at once (new game). */
  reset(): void {
    this.cancel();
    this.release();
    this.frozen = 0;
    this.flash = 0;
    this.light?.release();
    this.light = null;
    this.chips.reset();
    for (const fx of [...this.cores, ...this.rings]) {
      fx.life = 0;
      fx.sprite.scale.setScalar(0);
    }
    for (const decal of this.decals) {
      decal.life = 0;
      decal.scorch.scale.setScalar(0);
      decal.glow.scale.setScalar(0);
    }
  }

  dispose(): void {
    this.reset();
    this.sparks.dispose();
    this.chips.dispose();
    for (const fx of [...this.cores, ...this.rings]) fx.material.dispose();
    for (const decal of this.decals) {
      decal.scorch.geometry.dispose();
      decal.scorch.material.dispose();
      decal.glow.geometry.dispose();
      decal.glow.material.dispose();
    }
    this.warnRing.geometry.dispose();
    this.warnRing.material.dispose();
    this.warnGlow.geometry.dispose();
    this.warnGlow.material.dispose();
    this.coreMap.dispose();
    this.ringMap.dispose();
    this.warnMap.dispose();
    this.group.clear();
  }
}
