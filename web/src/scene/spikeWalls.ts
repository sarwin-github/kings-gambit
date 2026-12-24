/**
 * The monster king's kill: an iron maiden with no coffin. The floor rumbles
 * and splits along two lines either side of the condemned, then two heavy
 * slabs of black, rust-streaked iron studded with long bone spikes on their
 * inner faces burst up out of the ground to figure height. They grind in on
 * the victim, then slam together, the spikes running it through from both
 * sides (the victim's death starts on that frame). They hold there shuddering
 * in a burst of dust and chips, pull apart, and sink back into the stone,
 * leaving the square to settle.
 *
 * Both walls are one instanced mesh, every spike on them another, the chips a
 * third: three draw calls plus the torn floor. Shapes are built once and
 * shared; the rigs are pooled; per frame only preallocated buffers and
 * matrices are written.
 */
import * as T from "three";
import { Ease, type TweenManager } from "./tween";
import type { EffectsSystem } from "./effects";
import { ChipSpray, floorDecal, tornEarthTexture } from "./groundDebris";
import { shardGeometry } from "./fallingSpikes";
import { rng } from "../core/rng";

const { smoothstep, clamp } = T.MathUtils;
const random = rng.fork("effects:spikeWalls");

/** A slab: along the board, height, thickness. */
export const WALL = { width: 0.96, height: 1.18, depth: 0.15 } as const;
/** Inner face to the victim's centre: risen, ground in, and slammed shut. */
export const GAP = { risen: 0.68, ground: 0.46, shut: 0.13 } as const;
const COLUMNS = 4, ROWS = 3, PER_WALL = COLUMNS * ROWS, SPIKES = PER_WALL * 2;
const SPIKE_LENGTH = 0.34;
const GRIT = 0x8c7a62;

// ---------------------------------------------------------------------------
// The slab: hammered black iron, rust run down from its broken top edge.

let slabGeometry: T.BufferGeometry | null = null;

/** Origin at the bottom of the inner face (+z), the slab behind it (-z). */
function sharedSlab(): T.BufferGeometry {
  if (slabGeometry) return slabGeometry;
  const { width, height, depth } = WALL;
  const geo = new T.BoxGeometry(width, height, depth, 8, 10, 1).translate(0, height / 2, -depth / 2);
  const pos = geo.getAttribute("position");
  const colors = new Float32Array(pos.count * 3);
  const iron = new T.Color(0x34302c), worn = new T.Color(0x6d675d), rust = new T.Color(0x6a3d22), c = new T.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    // A torn, uneven top edge; hammered, dented faces.
    const top = y > height - 0.01 ? 0.09 * Math.sin(x * 17 + 1.3) + 0.05 * Math.sin(x * 41) : 0;
    const dent = 0.006 * Math.sin(x * 37 + y * 23) * Math.sin(y * 29 - x * 13);
    const face = z > -depth / 2 ? 1 : -1;
    pos.setXYZ(i, x, y + top, z + dent * face);
    // Rust runs down from the top, in streaks.
    const streak = smoothstep(Math.sin(x * 23 + Math.sin(x * 7) * 2), 0.4, 0.95) * smoothstep(y, height * 0.3, height);
    const edge = Math.max(smoothstep(Math.abs(x), width * 0.44, width * 0.5), smoothstep(y + top, height - 0.05, height + 0.05));
    c.copy(iron).lerp(rust, 0.7 * streak).lerp(worn, 0.55 * edge);
    // Bands of riveted plate across the face.
    if (Math.abs(((y / height) * 3) % 1 - 0.5) > 0.46) c.lerp(worn, 0.25);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute("color", new T.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.userData.__shared = true;
  slabGeometry = geo;
  return geo;
}

// ---------------------------------------------------------------------------
// Pooled rigs.

interface Rig {
  walls: T.InstancedMesh<T.BufferGeometry, T.MeshStandardMaterial>;
  spikes: T.InstancedMesh<T.BufferGeometry, T.MeshStandardMaterial>;
  chips: ChipSpray;
  earth: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>;
  /** Each spike in its wall's frame. */
  local: T.Matrix4[];
}

const pool: Rig[] = [];

function acquire(): Rig {
  const pooled = pool.pop();
  if (pooled) return pooled;
  const wallMaterial = new T.MeshStandardMaterial({
    vertexColors: true, flatShading: true, roughness: 0.62, metalness: 0.55, transparent: true, opacity: 1,
  });
  wallMaterial.name = "Spike walls";
  const walls = new T.InstancedMesh(sharedSlab(), wallMaterial, 2);
  walls.name = "Spike walls";
  walls.frustumCulled = false;
  walls.castShadow = walls.receiveShadow = true;
  walls.instanceMatrix.setUsage(T.DynamicDrawUsage);
  const spikeMaterial = new T.MeshStandardMaterial({
    vertexColors: true, flatShading: true, roughness: 0.6, metalness: 0.04, transparent: true, opacity: 1,
  });
  spikeMaterial.name = "Wall spikes";
  const spikes = new T.InstancedMesh(shardGeometry(), spikeMaterial, SPIKES);
  spikes.name = "Wall spikes";
  spikes.frustumCulled = false;
  spikes.castShadow = true;
  spikes.instanceMatrix.setUsage(T.DynamicDrawUsage);
  return {
    walls, spikes, chips: new ChipSpray(36, 0x5d5850, "Wall chips"), earth: floorDecal(tornEarthTexture(), "Wall scar"),
    local: Array.from({ length: SPIKES }, () => new T.Matrix4()),
  };
}

function release(rig: Rig) {
  rig.walls.removeFromParent();
  rig.spikes.removeFromParent();
  rig.chips.mesh.removeFromParent();
  rig.earth.removeFromParent();
  if (pool.length < 2) pool.push(rig);
  else {
    rig.walls.material.dispose();
    rig.walls.dispose();
    rig.spikes.material.dispose();
    rig.spikes.dispose();
    rig.chips.dispose();
    rig.earth.geometry.dispose();
    rig.earth.material.dispose();
  }
}

// ---------------------------------------------------------------------------
// The crush.

export interface SpikeWallsOptions {
  scene: T.Scene;
  tweens: TweenManager;
  fx: EffectsSystem;
  /** The victim's square, on the board's surface. */
  ground: T.Vector3;
  /** Horizontal direction from the king to the victim: the walls stand either side of it. */
  across: T.Vector3;
  /** Seconds from now at which the walls slam shut. */
  slamAt: number;
  /** Seconds they stay shut before parting. Default 0.7. */
  hold?: number;
  /** Colour of what the victim bleeds, sprayed out of the seam on the slam. */
  gore?: number;
  /** Capture particle budget (quality preset). */
  particles?: number;
  /** The ground's jolts, with how hard (0..1): for the camera. */
  onImpact?: (strength: number) => void;
  /** Moments to be heard, where, and how many seconds each lasts (0: a blow). Cues "monsters/k-*". */
  onSound?: (moment: "rumble" | "rise" | "rush" | "clap" | "part", at: T.Vector3, seconds: number) => void;
}

const UP = new T.Vector3(0, 1, 0);
const sP = new T.Vector3(), sIn = new T.Vector3(), sX = new T.Vector3(), sS = new T.Vector3(), sA = new T.Vector3();
const sQ = new T.Quaternion(), sR = new T.Quaternion(), sF = new T.Matrix4(), sM = new T.Matrix4(), sB = new T.Matrix4();
const ONE = new T.Vector3(1, 1, 1);

/** The inner face's distance from the victim's centre, `now` seconds in. */
export function wallGap(now: number, t: { rise: number; grind: number; slam: number; part: number }) {
  if (now < t.grind) return GAP.risen;
  if (now < t.slam - 0.12) return GAP.risen + (GAP.ground - GAP.risen) * smoothstep(now, t.grind, t.slam - 0.12);
  if (now < t.slam) return GAP.ground + (GAP.shut - GAP.ground) * Ease.inCubic((now - (t.slam - 0.12)) / 0.12);
  if (now < t.part) return GAP.shut;
  return GAP.shut + (GAP.ground - GAP.shut) * Ease.outCubic(clamp((now - t.part) / 0.35, 0, 1));
}

/**
 * Plays the whole crush, from the rumble to the settled floor. Resolves true
 * on the frame the walls slam shut on the victim (start the death there), or
 * false if it was cut short first. The hold, the parting and the sinking
 * carry on by themselves and clean up after.
 */
export function spikeWalls(o: SpikeWallsOptions): Promise<boolean> {
  const { scene, fx, ground } = o;
  const floor = ground.y;
  const particles = o.particles ?? 24;
  const hold = o.hold ?? 0.7;
  // At least a third of a second of rumble and splitting floor before the walls break out.
  const slam = Math.max(0.85, o.slamAt);
  const rise = Math.max(0.32, slam - 0.95);
  const timing = { rise, grind: Math.min(rise + 0.38, slam - 0.2), slam, part: slam + hold };
  const sinkAt = timing.part + 0.3;
  const sunk = sinkAt + 0.5;
  const total = sunk + 0.55;
  const rig = acquire();
  const { walls, spikes, chips, earth, local } = rig;
  const wallMaterial = walls.material, spikeMaterial = spikes.material;
  wallMaterial.opacity = spikeMaterial.opacity = 1;
  wallMaterial.depthWrite = spikeMaterial.depthWrite = true;
  chips.reset();

  const along = o.across.clone().setY(0);
  if (along.lengthSq() < 1e-6) along.set(0, 0, 1);
  along.normalize();
  const side = new T.Vector3(along.z, 0, -along.x);

  // The spikes on each inner face: a staggered grid, the two walls' rows
  // offset so their points pass between each other when they meet.
  for (let w = 0; w < 2; w++)
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLUMNS; c++) {
        const i = w * PER_WALL + r * COLUMNS + c;
        const x = (c - (COLUMNS - 1) / 2) * 0.22 + (w ? 0.055 : -0.055) + random.signed(0.02);
        const y = 0.3 + r * 0.27 + (c % 2) * 0.06 + random.signed(0.02);
        const length = SPIKE_LENGTH * random.range(0.85, 1.15);
        // Point out along +z (the shard's +y runs from the point back into the plate).
        sQ.setFromAxisAngle(sA.set(1, 0, 0), -Math.PI / 2);
        sR.setFromAxisAngle(UP, random.range(0, Math.PI * 2));
        sQ.multiply(sR);
        // A slight droop and splay.
        sR.setFromAxisAngle(sA.set(random.signed(1), random.signed(1), 0).normalize(), random.range(0, 0.14));
        sQ.premultiply(sR);
        local[i].compose(sP.set(x, y, length * 0.96), sQ, sS.set(0.05, length, 0.05));
      }

  earth.position.copy(ground).setY(floor + 0.005);
  earth.rotation.z = Math.atan2(along.x, along.z);
  earth.material.opacity = 0;
  earth.scale.set(0.001, 0.001, 1);
  scene.add(earth, walls, spikes, chips.mesh);

  let now = 0, last = 0, nextRumble = 0.04, nextGrind = timing.grind;
  let broke = false, shut = false, parted = false, sinking = false;
  let rumbling = false, rushing = false;
  let resolveSlam: (hit: boolean) => void = () => undefined;
  const crush = new Promise<boolean>((resolve) => (resolveSlam = resolve));

  const lineDust = (strength: number, offset: number) => {
    for (const s of [-1, 1]) {
      sP.copy(ground).addScaledVector(side, s * offset).setY(floor + 0.04);
      fx.spawnSmoke(sP, {
        count: Math.max(2, Math.round(2 + 3 * strength)), radius: 0.3, scale: 0.22 + 0.2 * strength, growth: 2.4,
        life: 0.8 + 0.4 * strength, speed: 0.6 + 1.2 * strength, rise: 0.16, color: 0x8f8170, opacity: 0.5,
      });
      fx.spawnBurst(sP, GRIT, Math.max(3, Math.round(particles * 0.15 * strength)), {
        speed: 1 + 1.6 * strength, life: 0.5, radius: 0.35, gravity: 7, size: 0.04, rise: 1,
      });
    }
  };

  const step = () => {
    const dt = Math.min(0.05, Math.max(0, now - last));
    last = now;
    if (!rumbling) {
      rumbling = true;
      o.onSound?.("rumble", ground, Math.max(0, rise - now));
    }
    if (!rushing && now >= timing.grind && now < slam) {
      rushing = true;
      o.onSound?.("rush", ground, slam - now);
    }
    // The floor splits along both lines, and settles at the end.
    const open = smoothstep(now, 0, rise + 0.1);
    earth.scale.set(Math.max(0.001, 1.9 * open), Math.max(0.001, 1.15 * (0.4 + 0.6 * open)), 1);
    earth.material.opacity = 0.9 * open * (1 - smoothstep(now, sunk, total));
    if (now < rise && now >= nextRumble) {
      nextRumble = now + 0.07;
      sP.copy(ground).addScaledVector(side, (random.next() < 0.5 ? -1 : 1) * GAP.risen).addScaledVector(along, random.signed(0.4)).setY(floor + 0.03);
      fx.spawnBurst(sP, GRIT, 4, { speed: 0.7, life: 0.3, radius: 0.1, gravity: 5, size: 0.05 });
      o.onImpact?.(0.05);
    }

    // Height: up out of the floor, held, and back down into it.
    const up = Ease.outBack(clamp((now - rise) / 0.32, 0, 1));
    const down = Ease.inCubic(clamp((now - sinkAt) / (sunk - sinkAt), 0, 1));
    const height = (up * (1 - down) - 1) * (WALL.height + 0.12) - 0.06;
    let gap = wallGap(now, timing);
    // Grinding in: the slabs judder against the stone. Shut: they shudder.
    if (now > timing.grind && now < slam) gap += 0.006 * Math.sin(now * 70);
    if (now >= slam && now < timing.part) gap += 0.01 * Math.exp(-(now - slam) * 7) * Math.sin((now - slam) * 80);

    if (!broke && now >= rise) {
      broke = true;
      lineDust(0.8, GAP.risen + WALL.depth / 2);
      for (const s of [-1, 1]) {
        sP.copy(ground).addScaledVector(side, s * GAP.risen).setY(floor + 0.03);
        chips.spray(random, sP, 6, UP, 2.4, now, 0.045, 0.3);
      }
      o.onImpact?.(0.3);
      o.onSound?.("rise", ground, Math.max(0, timing.grind - now));
    }
    if (now >= timing.grind && now < slam - 0.12 && now >= nextGrind) {
      nextGrind = now + 0.08;
      lineDust(0.25, gap + WALL.depth / 2);
    }
    if (!shut && now >= slam) {
      shut = true;
      sP.copy(ground).setY(floor + 0.55);
      fx.spawnBurst(sP, 0x9a8c78, Math.round(particles * 0.5), { speed: 3.2, life: 0.55, radius: 0.12, gravity: 6, size: 0.06, rise: 0.6 });
      if (o.gore !== undefined) {
        // Squeezed out of the seam, both ways along it.
        for (const s of [-1, 1])
          fx.spawnBurst(sA.copy(sP).addScaledVector(along, s * 0.3), o.gore, Math.round(particles * 0.35), {
            speed: 2.6, life: 0.6, radius: 0.12, gravity: 8, size: 0.05,
          });
      }
      sX.copy(along);
      chips.spray(random, sP, 8, sX, 2.8, now, 0.05, 0.2);
      chips.spray(random, sP, 8, sX.negate(), 2.8, now, 0.05, 0.2);
      fx.spawnSmoke(sP.setY(floor + 0.1), { count: 8, radius: 0.45, scale: 0.4, growth: 2.6, life: 1.2, speed: 1.6, rise: 0.25, color: 0x8f8170, opacity: 0.55 });
      o.onImpact?.(1);
      o.onSound?.("clap", ground, 0);
      resolveSlam(true);
    }
    if (!parted && now >= timing.part) {
      parted = true;
      o.onImpact?.(0.12);
      o.onSound?.("part", ground, Math.max(0, sunk - now));
    }
    if (!sinking && now >= sinkAt) {
      sinking = true;
      lineDust(0.6, GAP.ground + WALL.depth / 2);
      o.onImpact?.(0.15);
    }

    // Always placed, buried under the floor when down: hidden by the board,
    // never by `visible` (the effect rehearsal compiles only what is visible).
    {
      for (let w = 0; w < 2; w++) {
        const s = w ? 1 : -1;
        // Each wall's frame: inner face toward the victim (+z), along the line of attack (x).
        sIn.copy(side).multiplyScalar(-s);
        sX.crossVectors(UP, sIn);
        sB.makeBasis(sX, UP, sIn);
        sQ.setFromRotationMatrix(sB);
        sP.copy(ground).addScaledVector(side, s * gap).setY(floor + height);
        sF.compose(sP, sQ, ONE);
        walls.setMatrixAt(w, sF);
        for (let i = 0; i < PER_WALL; i++) {
          const k = w * PER_WALL + i;
          spikes.setMatrixAt(k, sM.multiplyMatrices(sF, local[k]));
        }
      }
      walls.instanceMatrix.needsUpdate = true;
      spikes.instanceMatrix.needsUpdate = true;
    }
    const fade = 1 - smoothstep(now, sunk - 0.15, sunk);
    wallMaterial.opacity = spikeMaterial.opacity = fade;
    if (fade < 0.98) wallMaterial.depthWrite = spikeMaterial.depthWrite = false;
    chips.update(now, dt, floor);
  };

  step();
  void o.tweens.to({
    duration: total,
    easing: Ease.linear,
    onUpdate: (t) => {
      now = t * total;
      step();
    },
  }).finally(() => {
    resolveSlam(false);
    wallMaterial.opacity = spikeMaterial.opacity = 1;
    wallMaterial.depthWrite = spikeMaterial.depthWrite = true;
    release(rig);
  });
  return crush;
}
