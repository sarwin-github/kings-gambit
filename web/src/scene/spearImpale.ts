import * as T from "three";
import { rng } from "../core/rng";
import { Ease, type TweenManager } from "./tween";
import type { EffectsSystem } from "./effects";
import type { Fluid } from "./captureBlood";

/**
 * The Templar knight's thrown war spear, run straight through its victim.
 *
 * Flight: the knight's own spear leaves the hand on a ballistic arc, nose
 * swinging onto its line of flight and the leaf head rolling a little about
 * the shaft as it goes.
 *
 * Impale: the head touches the chest and in one punch drives on through, so
 * the spear ends skewered through the torso with the bloodied head standing
 * out of the back and most of the shaft out of the front. The body is jolted
 * back on the blow, blood sprays out of the exit wound (a jet, a fine mist and
 * a few drops blown back out of the entry), pumps twice more, and then drips
 * off the head and both wounds onto the tile, each drop splashing into a small
 * spatter. Everything on the shaft that went through the body comes out
 * coated, wet and glossy; blood creeps a little way down the front of it.
 *
 * Death: the spear is pinned to the victim's `Torso` bone, so it rides the
 * death clip; the shaft quivers after the hit and sags under its own weight.
 * A fading body (Templars, Wizards) takes the spear with it; a body that
 * bursts apart (robots, monsters: the figure is hidden in favour of its
 * fragments) drops it to the floor, where it lies until it fades. When the
 * figure leaves the board the spear goes with it.
 *
 * The knight's held spear is hidden while its twin flies and is back in the
 * hand shortly after the hit, whatever happens to the capture.
 *
 * The thrown spear shares the held one's geometry (army-shared, never
 * disposed here) and clones its material so it can be bloodied and faded on
 * its own. Everything runs on the tween clock; a cancelled tween (new game,
 * dispose) or a figure removed mid-death clears it all.
 */

export interface ImpaleTarget {
  readonly container: T.Object3D;
  readonly visual: T.Object3D;
  readonly displayedHeight?: number;
  readonly dissolveLevel?: number;
}

export interface SpearImpaleOptions {
  scene: T.Scene;
  tweens: TweenManager;
  fx?: EffectsSystem;
  /** The spear in the knight's hand (`WarSpear`). Hidden for the throw, shown again after. */
  held: T.Mesh;
  victim: ImpaleTarget;
  /** Board surface height. */
  floor: number;
  /** What the victim bleeds (`fluidFor`). */
  fluid?: Fluid;
  /** Capture particle budget of the quality preset. */
  particles?: number;
  /** The spear leaves the hand; it strikes `seconds` later (for the flight's sound). */
  onThrow?: (at: T.Vector3, seconds: number) => void;
}

/** When the hit lands after the throw, the knight is handed its spear again. */
export const SPEAR_RETURN = 0.45;
/** The punch through the body. */
const PUNCH = 0.085;
/** Seconds the drip splashes take to soak away once the spear has gone. */
const SOAK = 1.1;
/** Longest the spear stays in a body that is neither removed nor fading. */
const LODGE_LIMIT = 9;
const MAX_DROPS = 160;
const MAX_SPLATS = 96;
/** Seconds from the death starting to the figure bursting (armyDeath: robots .33, monsters .51). */
const BURST: Record<Fluid, number> = { blood: 0.3, oil: 0.33, ichor: 0.51 };
/** Drop and film colours, as captureBlood's palette. */
const LOOK: Record<Fluid, { drop: number; film: number; coat: number }> = {
  blood: { drop: 0x4e0408, film: 0x5e070b, coat: 0x3c0306 },
  ichor: { drop: 0x1c2207, film: 0x2b300e, coat: 0x1a1f07 },
  oil: { drop: 0x0d0a07, film: 0x2a1d0c, coat: 0x0b0907 },
};

const random = rng.fork("effects:spear");
const UP = new T.Vector3(0, 1, 0);
const { smoothstep, clamp } = T.MathUtils;

// --------------------------------------------------------------- the coat

interface CoatUniforms {
  uWet: { value: number };
  uRun: { value: number };
  uCoat: { value: number };
  uBlood: { value: T.Color };
}

/**
 * The held spear's material, cloned, with a wet coat over everything above
 * `uWet` along the shaft (geometry units): ragged at its edge, with a few
 * runs creeping further down.
 */
function coatedMaterial(source: T.Material, fluid: Fluid) {
  // Clone without the piece's userData (it may hold references back to the figure).
  const userData = source.userData;
  source.userData = {};
  let material: T.Material;
  try {
    material = source.clone();
  } finally {
    source.userData = userData;
  }
  material.name = "Impaling spear";
  material.transparent = true;
  material.depthWrite = true;
  material.forceSinglePass = true;
  const uniforms: CoatUniforms = {
    uWet: { value: 99 },
    uRun: { value: 0 },
    uCoat: { value: 1 },
    uBlood: { value: new T.Color(LOOK[fluid].coat) },
  };
  if (material instanceof T.MeshStandardMaterial) {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vSpearPos;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSpearPos = position;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>",
          "#include <common>\nvarying vec3 vSpearPos;\nuniform float uWet;\nuniform float uRun;\nuniform float uCoat;\nuniform vec3 uBlood;")
        .replace("#include <color_fragment>", `#include <color_fragment>
float spearAround = atan( vSpearPos.z, vSpearPos.x );
float spearRag = 0.008 * sin( vSpearPos.y * 170.0 + spearAround * 3.0 ) + 0.006 * sin( spearAround * 5.0 - vSpearPos.y * 64.0 );
float spearRun = uRun * max( 0.0, sin( spearAround * 3.0 + 1.3 ) ) * ( 0.55 + 0.45 * sin( spearAround * 7.0 + 0.4 ) );
float spearCoat = uCoat * smoothstep( uWet - spearRun - 0.005, uWet - spearRun + 0.005, vSpearPos.y + spearRag );
diffuseColor.rgb = mix( diffuseColor.rgb, uBlood, spearCoat );`)
        .replace("#include <roughnessmap_fragment>",
          "#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.1, spearCoat );")
        .replace("#include <metalnessmap_fragment>",
          "#include <metalnessmap_fragment>\nmetalnessFactor = mix( metalnessFactor, 0.0, spearCoat );");
    };
    material.customProgramCacheKey = () => "spear-impale-coat";
  }
  return { material, uniforms };
}

// ---------------------------------------------------------------- the gore

interface Drop {
  position: T.Vector3;
  velocity: T.Vector3;
  size: number;
  alive: boolean;
}

interface Splat {
  x: number;
  z: number;
  size: number;
  stretch: number;
  yaw: number;
  age: number;
  alive: boolean;
}

/** A ragged disc lying on the floor, facing up: the shape of one splash. */
function splatGeometry() {
  const R = rng.fork("effects:spear:splat");
  const rim = 22;
  const positions = [0, 0, 0];
  for (let i = 0; i < rim; i++) {
    const a = (i / rim) * Math.PI * 2;
    // Mostly round with a few spikes, as a drop's crown leaves it.
    const r = 1 + 0.12 * Math.sin(a * 3 + 0.7) + (R.next() < 0.3 ? R.range(0.15, 0.45) : R.signed(0.08));
    positions.push(Math.cos(a) * r, 0, Math.sin(a) * r);
  }
  const index: number[] = [];
  for (let i = 0; i < rim; i++) index.push(0, 1 + ((i + 1) % rim), 1 + i);
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  g.setAttribute("normal", new T.Float32BufferAttribute(positions.map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(index);
  return g;
}

/** Flying drops (one instanced draw) and the splashes they leave (another). */
class Gore {
  readonly group = new T.Group();
  private readonly drops: Drop[];
  private readonly splats: Splat[];
  private readonly dropMesh: T.InstancedMesh<T.SphereGeometry, T.MeshStandardMaterial>;
  private readonly splatMesh: T.InstancedMesh<T.BufferGeometry, T.MeshStandardMaterial>;
  private readonly pose = new T.Object3D();
  private readonly direction = new T.Vector3();
  private readonly zero = new T.Matrix4().makeScale(0, 0, 0);
  private nextDrop = 0;
  private nextSplat = 0;

  constructor(fluid: Fluid, private readonly floor: number) {
    const look = LOOK[fluid];
    this.group.name = "Spear gore";
    this.dropMesh = new T.InstancedMesh(
      new T.SphereGeometry(1, 8, 6),
      new T.MeshStandardMaterial({ color: look.drop, roughness: 0.07, metalness: 0 }),
      MAX_DROPS,
    );
    this.splatMesh = new T.InstancedMesh(
      splatGeometry(),
      new T.MeshStandardMaterial({
        color: look.film, roughness: 0.1, metalness: 0, transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      }),
      MAX_SPLATS,
    );
    this.dropMesh.name = "Spear blood drops";
    this.splatMesh.name = "Spear blood splats";
    this.splatMesh.renderOrder = 3;
    this.splatMesh.receiveShadow = true;
    for (const mesh of [this.dropMesh, this.splatMesh]) {
      mesh.frustumCulled = false;
      for (let i = 0; i < mesh.count; i++) mesh.setMatrixAt(i, this.zero);
    }
    this.drops = Array.from({ length: MAX_DROPS }, () => ({
      position: new T.Vector3(), velocity: new T.Vector3(), size: 0, alive: false,
    }));
    this.splats = Array.from({ length: MAX_SPLATS }, () => ({
      x: 0, z: 0, size: 0, stretch: 1, yaw: 0, age: 0, alive: false,
    }));
    this.group.add(this.dropMesh, this.splatMesh);
  }

  /** Throws one drop (recycling the oldest when the pool is full). */
  emit(at: T.Vector3, velocity: T.Vector3, size: number) {
    // A wound dragged under the floor (the wizards' hellmouth) bleeds out of sight.
    if (at.y < this.floor + 0.03) return;
    const drop = this.drops[this.nextDrop];
    this.nextDrop = (this.nextDrop + 1) % MAX_DROPS;
    drop.position.copy(at);
    drop.velocity.copy(velocity);
    drop.size = size;
    drop.alive = true;
  }

  /**
   * A spray of `count` drops from `at` round `dir`: `cone` radians of spread,
   * `speed` a [min, max] range, `size` the largest drop.
   */
  spray(at: T.Vector3, dir: T.Vector3, count: number, speed: [number, number], cone: number, size: number) {
    const v = new T.Vector3();
    for (let i = 0; i < count; i++) {
      v.set(random.signed(1), random.signed(1), random.signed(1)).multiplyScalar(cone).add(dir).normalize()
        .multiplyScalar(random.range(speed[0], speed[1]));
      v.y += random.range(0, 0.5);
      // Skewed toward fine spray with the odd heavy drop.
      const r = random.next();
      this.emit(at, v, 0.003 + size * r * r * r);
    }
  }

  get airborne() {
    return this.drops.some((d) => d.alive);
  }

  set opacity(value: number) {
    this.splatMesh.material.opacity = 0.94 * value;
    this.splatMesh.visible = value > 0.002;
  }

  update(dt: number) {
    const t = this.pose;
    for (let i = 0; i < MAX_DROPS; i++) {
      const d = this.drops[i];
      if (!d.alive) {
        this.dropMesh.setMatrixAt(i, this.zero);
        continue;
      }
      d.velocity.y -= 9.8 * dt;
      d.velocity.multiplyScalar(1 - 0.35 * dt);
      d.position.addScaledVector(d.velocity, dt);
      if (d.position.y <= this.floor + d.size * 0.3) {
        d.alive = false;
        this.dropMesh.setMatrixAt(i, this.zero);
        this.land(d);
        continue;
      }
      const speed = d.velocity.length();
      t.position.copy(d.position);
      t.quaternion.setFromUnitVectors(UP, this.direction.copy(d.velocity).divideScalar(speed || 1));
      t.scale.set(d.size, d.size * (1 + speed * 0.5), d.size);
      t.updateMatrix();
      this.dropMesh.setMatrixAt(i, t.matrix);
    }
    this.dropMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < MAX_SPLATS; i++) {
      const s = this.splats[i];
      if (!s.alive) continue;
      s.age += dt;
      // Splashes out in an instant, then creeps a touch wider as it settles.
      const grow = 0.35 + 0.65 * Ease.outCubic(clamp(s.age / 0.09, 0, 1)) + 0.12 * smoothstep(s.age, 0.1, 1.6);
      t.position.set(s.x, this.floor + 0.0025, s.z);
      t.rotation.set(0, s.yaw, 0);
      t.scale.set(s.size * s.stretch * grow, 1, s.size * grow);
      t.updateMatrix();
      this.splatMesh.setMatrixAt(i, t.matrix);
    }
    this.splatMesh.instanceMatrix.needsUpdate = true;
  }

  private land(d: Drop) {
    const s = this.splats[this.nextSplat];
    this.nextSplat = (this.nextSplat + 1) % MAX_SPLATS;
    const across = Math.hypot(d.velocity.x, d.velocity.z);
    s.x = d.position.x;
    s.z = d.position.z;
    s.size = d.size * (1.8 + Math.min(1.6, -d.velocity.y * 0.25));
    s.stretch = 1 + Math.min(1.8, across * 0.55);
    s.yaw = -Math.atan2(d.velocity.z, d.velocity.x);
    s.age = 0;
    s.alive = true;
  }

  dispose() {
    this.group.removeFromParent();
    for (const mesh of [this.dropMesh, this.splatMesh]) {
      mesh.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}

// --------------------------------------------------------------- the throw

function findBone(root: T.Object3D, name: string): T.Object3D | null {
  let found: T.Object3D | null = null;
  root.traverse((o) => {
    if (!found && (o as T.Bone).isBone && o.name === name) found = o;
  });
  return found;
}

/** Most body vertices sampled to find where a line goes in and comes out. */
const BODY_SAMPLES = 12000;

/**
 * World positions of the figure's body as posed now: its skinned meshes (so a
 * held shield or weapon does not count), a sample of their vertices.
 */
function bodyPoints(visual: T.Object3D): Float32Array {
  visual.updateWorldMatrix(true, true);
  const shown = (o: T.Object3D) => {
    for (let n: T.Object3D | null = o; n && n !== visual; n = n.parent) if (!n.visible) return false;
    return visual.visible;
  };
  const pick = (skinned: boolean) => {
    const meshes: T.Mesh[] = [];
    visual.traverse((o) => {
      const mesh = o as T.Mesh;
      if (mesh.isMesh && (!skinned || (o as T.SkinnedMesh).isSkinnedMesh) && shown(o) && mesh.geometry.getAttribute("position")) meshes.push(mesh);
    });
    return meshes;
  };
  let meshes = pick(true);
  if (!meshes.length) meshes = pick(false);
  const total = meshes.reduce((n, m) => n + m.geometry.getAttribute("position").count, 0);
  const stride = Math.max(1, Math.ceil(total / BODY_SAMPLES));
  const out = new Float32Array(Math.ceil(total / stride + meshes.length) * 3);
  const p = new T.Vector3();
  let k = 0;
  for (const mesh of meshes) {
    const count = mesh.geometry.getAttribute("position").count;
    for (let i = 0; i < count; i += stride) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      out[k++] = p.x; out[k++] = p.y; out[k++] = p.z;
    }
  }
  return out.subarray(0, k);
}

/** How far along `dir` from `origin` the body starts and ends within `radius` of the line. */
function throughBody(points: Float32Array, origin: T.Vector3, dir: T.Vector3, radius: number): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  const r2 = radius * radius;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i] - origin.x, y = points[i + 1] - origin.y, z = points[i + 2] - origin.z;
    const along = x * dir.x + y * dir.y + z * dir.z;
    if (x * x + y * y + z * z - along * along > r2) continue;
    if (along < lo) lo = along;
    if (along > hi) hi = along;
  }
  return hi > lo ? [lo, hi] : null;
}

/**
 * Picks the line the spear takes through the body: a few heights over the
 * torso are tried along the throw's final slope, and the one crossing the
 * least body (but a real thickness of it) wins, so a hunched creature is run
 * through its back rather than lengthwise down its spine. Returns where the
 * head meets the body and the depth on either side of the line's middle.
 */
function aimThrough(victim: ImpaleTarget, frame: T.Object3D, from: T.Vector3, lift: number, height: number) {
  const base = frame.getWorldPosition(new T.Vector3());
  const bone = frame !== victim.container;
  const points = bodyPoints(victim.visual);
  const dir = new T.Vector3(), at = new T.Vector3();
  let best: { entry: T.Vector3; front: number; back: number; thickness: number } | null = null;
  // Mid-chest first, then a little higher or lower; the first that crosses a
  // torso's worth of body wins, else the thinnest real crossing.
  for (const k of bone ? [0.14, 0.2, 0.08, 0.26] : [0.55, 0.45, 0.65]) {
    at.copy(base).addScaledVector(UP, k * height);
    // The flight's slope where it lands: straight line plus the arc coming down.
    dir.copy(at).sub(from).addScaledVector(UP, -4 * lift).normalize();
    const hit = points.length ? throughBody(points, at, dir, 0.055) : null;
    if (!hit) continue;
    const thickness = hit[1] - hit[0];
    if (thickness < 0.12 * height || thickness > 0.75 * height) continue;
    if (!best || thickness < best.thickness) {
      best = { entry: at.clone().addScaledVector(dir, hit[0]), front: thickness / 2, back: thickness / 2, thickness };
    }
    if (thickness <= 0.45 * height) break;
  }
  if (best) return best;
  // Nothing measured (no mesh, or nothing in the way): the chest, a nominal body deep.
  at.copy(base).addScaledVector(UP, (bone ? 0.12 : 0.55) * height);
  dir.copy(at).sub(from).addScaledVector(UP, -4 * lift).normalize();
  const depth = 0.1 * height;
  return { entry: at.clone().addScaledVector(dir, -depth), front: depth, back: depth, thickness: 2 * depth };
}

/**
 * Throws the knight's spear through `victim`. Resolves true the moment the
 * head touches the body (the caller lands the hit then), or false if the
 * throw was cancelled; the impalement, the blood and the spear's return to
 * the knight play on by themselves.
 */
export async function spearImpale(o: SpearImpaleOptions): Promise<boolean> {
  const { scene, tweens, held, victim } = o;
  const fluid = o.fluid ?? "blood";
  const height = o.victim.displayedHeight ?? 1;
  const { material, uniforms } = coatedMaterial(held.material as T.Material, fluid);
  const spear = new T.Mesh(held.geometry, material);
  spear.name = "Impaling spear";
  spear.castShadow = true;
  spear.frustumCulled = false;
  held.updateWorldMatrix(true, false);
  held.matrixWorld.decompose(spear.position, spear.quaternion, spear.scale);
  if (!held.geometry.boundingBox) held.geometry.computeBoundingBox();
  // The point (the WarSpear's tip sits at y 0.81) and the world size of a geometry unit.
  const tip = held.geometry.boundingBox!.max.y;
  const unit = spear.scale.y;
  const start = spear.quaternion.clone();
  const tipStart = new T.Vector3(0, tip * unit, 0).applyQuaternion(start).add(spear.position);
  const frame = findBone(victim.visual, "Torso") ?? victim.container;
  const span = victim.container.getWorldPosition(new T.Vector3()).setY(tipStart.y).distanceTo(tipStart);
  const duration = clamp(span / 7, 0.28, 0.5);
  // A real lob for the time aloft, flattened a little so it reads as a throw, not a lob.
  const lift = (0.6 * 9.81 * duration * duration) / 8;
  const line = aimThrough(victim, frame, tipStart, lift, height);
  const { front, back } = line;
  spear.userData.debugLine = { front, back, entry: line.entry.toArray(), tipStart: tipStart.toArray(), lift, duration };
  // The entry point rides the torso, so the spear meets the body wherever it sways.
  const entryLocal = frame.worldToLocal(line.entry.clone());
  const entry = (out: T.Vector3) => frame.localToWorld(out.copy(entryLocal));
  const target = entry(new T.Vector3());
  const tangent = new T.Vector3(), aim = new T.Quaternion(), roll = new T.Quaternion(), point = new T.Vector3();
  const axis = new T.Vector3();
  const rollAxis = new T.Vector3(0, 1, 0);
  const spin = random.range(0.7, 1.1) * Math.PI * (random.next() < 0.5 ? -1 : 1);
  let landed = false;
  held.visible = false;
  scene.add(spear);
  o.onThrow?.(tipStart, duration);
  try {
    await tweens.to({
      duration,
      easing: Ease.linear,
      onUpdate: (t) => {
        entry(target);
        tangent.copy(target).sub(tipStart);
        tangent.y += 4 * lift * (1 - 2 * t);
        aim.setFromUnitVectors(UP, tangent.normalize());
        // Rolls a little about the shaft as it flies.
        aim.multiply(roll.setFromAxisAngle(rollAxis, spin * t));
        spear.quaternion.slerpQuaternions(start, aim, smoothstep(t, 0, 0.2));
        point.lerpVectors(tipStart, target, t);
        point.y += 4 * lift * t * (1 - t);
        axis.set(0, 1, 0).applyQuaternion(spear.quaternion);
        spear.position.copy(point).addScaledVector(axis, -tip * unit);
        landed = t >= 1;
      },
    });
  } finally {
    if (!landed) {
      spear.removeFromParent();
      material.dispose();
      held.visible = true;
    }
  }
  if (!landed) return false;
  void lodge(o, spear, material, uniforms, { tip, unit, front, back, fluid });
  return true;
}

// --------------------------------------------------------- in the body

interface Fit {
  tip: number;
  unit: number;
  front: number;
  back: number;
  fluid: Fluid;
}

async function lodge(o: SpearImpaleOptions, spear: T.Mesh, material: T.Material, coat: CoatUniforms, fit: Fit) {
  const { scene, tweens, held, victim, fx } = o;
  const { tip, unit, front, back, fluid } = fit;
  const particles = o.particles ?? 60;
  const gore = new Gore(fluid, o.floor);
  scene.add(gore.group);

  // Pin the spear to the torso as it touches: the anchor carries its pose at
  // contact in the bone's frame, and the spear is drawn from the anchor.
  const bone = findBone(victim.visual, "Torso") ?? victim.container;
  bone.updateWorldMatrix(true, false);
  spear.updateMatrixWorld(true);
  const anchor = new T.Object3D();
  anchor.name = "SpearAnchor";
  new T.Matrix4().copy(bone.matrixWorld).invert().multiply(spear.matrixWorld)
    .decompose(anchor.position, anchor.quaternion, anchor.scale);
  bone.add(anchor);
  anchor.updateMatrixWorld(true);
  const host = victim.container;
  host.add(spear);
  spear.matrixAutoUpdate = false;

  // The flight's line in the spear's own frame is +y. Through the body is
  // `depth` world units; the head ends a blade and a hand clear of the back.
  const blade = 0.27;
  const depth = front + back + blade;
  const through = (front + back) / unit;
  const centre = new T.Vector3(0, tip + front / unit, 0);
  const d = new T.Vector3(0, 1, 0).applyQuaternion(spear.getWorldQuaternion(new T.Quaternion())).normalize();
  // Sag and quiver turn the shaft about the horizontal across it (positive lifts the head).
  const across = new T.Vector3().crossVectors(d, UP);
  if (across.lengthSq() < 1e-6) across.set(1, 0, 0);
  across.normalize().applyQuaternion(spear.getWorldQuaternion(new T.Quaternion()).invert());
  const side = new T.Vector3(0, 1, 0).cross(across).normalize();
  const blowDir = d.clone().setY(0);
  if (blowDir.lengthSq() > 1e-6) blowDir.normalize();

  const local = new T.Matrix4(), turn = new T.Matrix4(), step = new T.Matrix4(), q = new T.Quaternion();
  const world = new T.Matrix4(), hostInverse = new T.Matrix4();
  const wound = new T.Vector3(), out = new T.Vector3(), v = new T.Vector3();
  const base = victim.visual.position.clone();
  let age = 0, slide = 0, sprayed = false, returned = false, jolting = true;
  let phase: "lodged" | "dropping" | "gone" = "lodged";
  let fade = 1, endFade = 1, ending = -1, soak = -1;
  let dripTip = 0.22, dripExit = 0.4, dripEntry = 0.3;
  const pulses = [0.3, 0.62, 0.95];
  // Dropped: the pose it fell from, and where it lies.
  const fall = { at: 0, from: new T.Vector3(), rest: new T.Quaternion(), flat: new T.Quaternion(), scale: new T.Vector3(), down: false, drift: new T.Vector3() };
  const pos = new T.Vector3(), rot = new T.Quaternion(), scl = new T.Vector3();

  /** The spear's pose relative to the anchor at the current slide and sway. */
  const pose = () => {
    const settle = Math.max(0, age - PUNCH);
    const sag = 0.075 * (1 - Math.exp(-2.4 * settle));
    const quiver = settle > 0 ? 0.06 * Math.exp(-5.5 * settle) * Math.sin(2 * Math.PI * 8.5 * settle) : 0;
    const wobble = settle > 0 ? 0.035 * Math.exp(-6 * settle) * Math.sin(2 * Math.PI * 6.2 * settle + 1.1) : 0;
    q.setFromAxisAngle(across, sag + quiver).multiply(new T.Quaternion().setFromAxisAngle(side, wobble));
    local.makeTranslation(centre.x, centre.y, centre.z)
      .multiply(turn.makeRotationFromQuaternion(q))
      .multiply(step.makeTranslation(-centre.x, -centre.y + slide / unit, -centre.z));
    return world.multiplyMatrices(anchor.matrixWorld, local);
  };
  /** A body-fixed point on the line of the spear (spear units from the contact pose). */
  const onLine = (y: number) => out.set(0, y, 0).applyMatrix4(anchor.matrixWorld);
  const lineDir = () => v.set(0, 1, 0).transformDirection(anchor.matrixWorld);

  const place = () => {
    if (phase !== "lodged") return;
    spear.matrixWorld.copy(pose());
    // Kept in the host's frame too, so next frame's shadow pass is near enough.
    hostInverse.copy(host.matrixWorld).invert();
    spear.matrix.multiplyMatrices(hostInverse, spear.matrixWorld);
  };
  spear.onBeforeRender = place;

  const fadeTo = (value: number) => {
    material.opacity = value;
    spear.visible = value > 0.003;
  };

  const tick = (dt: number) => {
    age += dt;
    gore.update(dt);
    if (!returned && age >= SPEAR_RETURN) {
      returned = true;
      held.visible = true;
      if (fx && held.parent) {
        held.getWorldPosition(wound);
        fx.spawnFlash(wound.addScaledVector(UP, 0.3), 0.22, 0.14);
      }
    }
    // The knock back through the body: out on the blow, eased home.
    if (jolting) {
      const k = age < 0.05 ? Ease.outCubic(age / 0.05) : Math.exp(-(age - 0.05) * 9);
      if (age > 0.7) {
        jolting = false;
        victim.visual.position.copy(base);
      } else victim.visual.position.copy(base).addScaledVector(blowDir, 0.075 * k);
    }

    if (phase === "lodged") {
      slide = depth * Ease.outCubic(clamp(age / PUNCH, 0, 1));
      // Wet where it has been through: from the front of the body up to the point.
      coat.uWet.value = tip - slide / unit;
      coat.uRun.value = 0.05 * smoothstep(age, 0.2, 2.2) / unit;
      if (!sprayed && slide >= front + back) {
        sprayed = true;
        const exit = onLine(tip + through).clone();
        const dir = lineDir().clone();
        gore.spray(exit, dir, clamp(Math.round(particles * 0.45), 14, 40), [1.4, 3.4], 0.38, 0.016);
        gore.spray(exit, dir, clamp(Math.round(particles * 0.4), 10, 34), [2.2, 4.2], 0.6, 0.004);
        gore.spray(onLine(tip).clone(), dir.clone().negate(), clamp(Math.round(particles * 0.1), 3, 8), [0.5, 1.3], 0.5, 0.01);
      }
      if (sprayed && pulses.length && age >= pulses[0]) {
        const strength = 1 - 0.25 * (3 - pulses.length);
        pulses.shift();
        gore.spray(onLine(tip + through).clone(), lineDir().clone(), Math.round(7 * strength), [0.7 * strength, 1.7 * strength], 0.35, 0.012);
      }
      // Dripping off the head and out of both wounds.
      if (sprayed && age < LODGE_LIMIT) {
        if ((dripTip -= dt) <= 0) {
          dripTip = random.range(0.16, 0.34);
          pose();
          gore.emit(wound.set(0, tip - 0.01, 0).applyMatrix4(world), v.set(random.signed(0.04), -0.1, random.signed(0.04)), random.range(0.006, 0.012));
        }
        if ((dripExit -= dt) <= 0) {
          dripExit = random.range(0.25, 0.5);
          gore.emit(onLine(tip + through).addScaledVector(UP, -0.02), v.set(random.signed(0.05), -0.05, random.signed(0.05)), random.range(0.006, 0.013));
        }
        if ((dripEntry -= dt) <= 0) {
          dripEntry = random.range(0.22, 0.45);
          gore.emit(onLine(tip - 0.03 / unit).addScaledVector(UP, -0.025), v.set(random.signed(0.05), -0.05, random.signed(0.05)), random.range(0.006, 0.012));
        }
      }
      fade = 1 - smoothstep(victim.dissolveLevel ?? 0, 0.3, 0.75);
      if (age > LODGE_LIMIT) endFade = Math.max(0, endFade - dt / 0.4);
      fadeTo(fade * endFade);
      if (!host.parent || fade * endFade <= 0.003) phase = "gone";
      else if (!victim.visual.visible) {
        if (fade > 0.3) {
          // The body bursts apart: the spear hangs where it was, then falls.
          phase = "dropping";
          place();
          spear.matrixWorld.decompose(fall.from, fall.rest, fall.scale);
          const shaft = new T.Vector3(0, 1, 0).applyQuaternion(fall.rest);
          const flatAxis = shaft.clone().setY(0);
          if (flatAxis.lengthSq() < 1e-6) flatAxis.copy(blowDir).setY(0);
          if (flatAxis.lengthSq() < 1e-6) flatAxis.set(1, 0, 0);
          // Lying flat along the line it flew, still rolled as it was.
          fall.flat.setFromUnitVectors(shaft, flatAxis.normalize()).multiply(fall.rest);
          fall.at = age + BURST[fluid];
          fall.drift.copy(blowDir).multiplyScalar(0.18);
          fall.down = false;
          spear.matrixAutoUpdate = true;
          spear.onBeforeRender = () => undefined;
        } else phase = "gone";
      }
    } else if (phase === "dropping") {
      if (!host.parent) phase = "gone";
      else {
        const t = Math.max(0, age - fall.at);
        // The middle of the shaft (spear units y 0.24) falls to a shaft's radius off the floor.
        const mid = new T.Vector3(0, 0.24 * unit, 0);
        const midStart = mid.clone().applyQuaternion(fall.rest).add(fall.from);
        const drop = Math.max(0.01, midStart.y - (o.floor + 0.022));
        const time = Math.sqrt((2 * drop) / 9.8);
        const f = clamp(t / time, 0, 1);
        const bounce = t > time ? 0.03 * Math.sin(Math.PI * clamp((t - time) / 0.16, 0, 1)) : 0;
        rot.slerpQuaternions(fall.rest, fall.flat, Ease.inCubic(f) * 0.85 + 0.15 * f);
        pos.copy(midStart).addScaledVector(fall.drift, f);
        pos.y = midStart.y - drop * f * f + bounce;
        // Back from the middle of the shaft to the spear's origin.
        pos.sub(mid.applyQuaternion(rot));
        if (t > time && !fall.down) {
          fall.down = true;
          if (fx) fx.spawnBurst(pos.clone().setY(o.floor + 0.04), 0x8c7a5e, 6, { speed: 0.7, life: 0.35, radius: 0.15 });
        }
        world.compose(pos, rot, fall.scale);
        hostInverse.copy(host.matrixWorld).invert();
        world.premultiply(hostInverse).decompose(spear.position, spear.quaternion, scl);
        spear.scale.copy(scl);
        if (t > time + 0.45) endFade = Math.max(0, endFade - dt / 0.45);
        fadeTo(endFade);
        if (endFade <= 0) phase = "gone";
      }
    }
    if (phase === "gone" && ending < 0) {
      ending = age;
      spear.removeFromParent();
    }
    // Once the spear is gone and the last drop is down, the splashes soak away.
    if (ending >= 0 && soak < 0 && !gore.airborne) soak = age;
    if (soak >= 0) gore.opacity = 1 - smoothstep(age - soak, 0.2, SOAK);
  };

  try {
    // Driven in short steps on the tween clock, so the whole effect can end
    // early (figure removed) or be cancelled (tweens.cancelAll) cleanly.
    for (;;) {
      let last = 0, done = false;
      const chunk = 0.25;
      await tweens.to({
        duration: chunk, easing: Ease.linear, onUpdate: (u) => {
          const now = u * chunk;
          tick(now - last);
          last = now;
          done = u >= 1;
        },
      });
      if (!done || (soak >= 0 && age - soak > SOAK) || age > LODGE_LIMIT + 6) break;
    }
  } finally {
    held.visible = true;
    if (jolting) victim.visual.position.copy(base);
    spear.onBeforeRender = () => undefined;
    spear.removeFromParent();
    anchor.removeFromParent();
    material.dispose();
    gore.dispose();
  }
}
