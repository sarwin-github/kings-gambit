/**
 * Debris shared by the monster court's summonings (fallingSpikes, rootVines,
 * spikeWalls): flat-faced chips knocked off stone, bone or bark, flying and
 * skittering in ONE instanced mesh, and the marks left on the square (a soft
 * shadow for a telegraph, a patch of torn, cracked earth).
 *
 * The chip geometry and the mark textures are built once and kept (tagged
 * __shared); each ChipSpray owns its instanced mesh and material and is
 * pooled by the effect that made it. Updating writes into preallocated
 * buffers only.
 */
import * as T from "three";
import { vnoise } from "./anatomy/templarSurfaces";
import type { RandomStream } from "../core/rng";

const { smoothstep } = T.MathUtils;
const GRAVITY = 15;

type Shared = T.DataTexture & { __shared: true };

let chipGeometry: T.BufferGeometry | null = null;

/** A sharp, flat-faced flake about 1 unit across. */
function sharedChip(): T.BufferGeometry {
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

const ZERO = new T.Matrix4().makeScale(0, 0, 0);
const sP = new T.Vector3(), sA = new T.Vector3(), sS = new T.Vector3(), sV = new T.Vector3();
const sQ = new T.Quaternion(), sM = new T.Matrix4();

/** Up to `capacity` chips in flight, ballistic, bouncing on the floor, shrinking away. */
export class ChipSpray {
  readonly mesh: T.InstancedMesh<T.BufferGeometry, T.MeshStandardMaterial>;
  private readonly p: Float32Array;
  private readonly v: Float32Array;
  private readonly axis: Float32Array;
  private readonly angle: Float32Array;
  private readonly spin: Float32Array;
  private readonly size: Float32Array;
  private readonly born: Float32Array;
  private readonly life: Float32Array;
  private next = 0;

  constructor(readonly capacity: number, color: number, name: string) {
    const material = new T.MeshStandardMaterial({ color, roughness: 0.92, metalness: 0, flatShading: true });
    material.name = name;
    this.mesh = new T.InstancedMesh(sharedChip(), material, capacity);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.p = new Float32Array(capacity * 3);
    this.v = new Float32Array(capacity * 3);
    this.axis = new Float32Array(capacity * 3);
    this.angle = new Float32Array(capacity);
    this.spin = new Float32Array(capacity);
    this.size = new Float32Array(capacity);
    this.born = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.reset();
  }

  /** Every chip gone (before a new effect starts with this spray). */
  reset(): void {
    for (let i = 0; i < this.capacity; i++) {
      this.life[i] = 0;
      this.mesh.setMatrixAt(i, ZERO);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.next = 0;
  }

  /** Throws `count` chips off `at`, upward and along `push`, at about `speed`. */
  spray(random: RandomStream, at: T.Vector3, count: number, push: T.Vector3, speed: number, now: number, size: number, spread = 0.08): void {
    for (let n = 0; n < count; n++) {
      const i = this.next++ % this.capacity, k = i * 3;
      this.p[k] = at.x + random.signed(spread);
      this.p[k + 1] = at.y + random.range(0, spread);
      this.p[k + 2] = at.z + random.signed(spread);
      sV.set(random.signed(1), random.range(0.4, 1.2), random.signed(1)).normalize();
      sV.addScaledVector(push, 0.8).normalize().multiplyScalar(speed * random.range(0.45, 1.1));
      this.v[k] = sV.x;
      this.v[k + 1] = sV.y;
      this.v[k + 2] = sV.z;
      sV.set(random.signed(1), random.signed(1), random.signed(1)).normalize();
      this.axis[k] = sV.x;
      this.axis[k + 1] = sV.y;
      this.axis[k + 2] = sV.z;
      this.angle[i] = random.range(0, 6.3);
      this.spin[i] = random.range(6, 16);
      this.size[i] = size * random.range(0.45, 1.25);
      this.born[i] = now;
      this.life[i] = random.range(0.8, 1.3);
    }
  }

  /** Steps every live chip to `now`; returns whether any is still flying. */
  update(now: number, dt: number, floor: number): boolean {
    let live = false;
    for (let i = 0; i < this.capacity; i++) {
      const life = this.life[i];
      if (life <= 0) continue;
      live = true;
      const age = now - this.born[i];
      if (age >= life) {
        this.life[i] = 0;
        this.mesh.setMatrixAt(i, ZERO);
        continue;
      }
      const k = i * 3, size = this.size[i];
      this.v[k + 1] -= GRAVITY * dt;
      this.p[k] += this.v[k] * dt;
      this.p[k + 1] += this.v[k + 1] * dt;
      this.p[k + 2] += this.v[k + 2] * dt;
      const ground = floor + size * 0.45;
      if (this.p[k + 1] < ground) {
        this.p[k + 1] = ground;
        this.v[k + 1] = Math.abs(this.v[k + 1]) > 0.6 ? -this.v[k + 1] * 0.32 : 0;
        this.v[k] *= 0.62;
        this.v[k + 2] *= 0.62;
        this.spin[i] *= 0.6;
      }
      this.angle[i] += this.spin[i] * dt;
      sP.set(this.p[k], this.p[k + 1], this.p[k + 2]);
      sA.set(this.axis[k], this.axis[k + 1], this.axis[k + 2]);
      sQ.setFromAxisAngle(sA, this.angle[i]);
      sS.setScalar(size * (1 - smoothstep(age, life - 0.3, life)));
      this.mesh.setMatrixAt(i, sM.compose(sP, sQ, sS));
    }
    if (live) this.mesh.instanceMatrix.needsUpdate = true;
    return live;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}

function markTexture(size: number, paint: (u: number, v: number, out: number[]) => void): Shared {
  const bytes = new Uint8Array(size * size * 4);
  const px = [0, 0, 0, 0];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      paint((x + 0.5) / size, (y + 0.5) / size, px);
      const i = (y * size + x) * 4;
      for (let c = 0; c < 4; c++) bytes[i + c] = Math.max(0, Math.min(255, Math.round(px[c] * 255)));
    }
  const t = new T.DataTexture(bytes, size, size);
  t.colorSpace = T.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = T.LinearMipmapLinearFilter;
  t.magFilter = T.LinearFilter;
  t.needsUpdate = true;
  return Object.assign(t, { __shared: true as const });
}

let shadow: Shared | null = null;
let torn: Shared | null = null;

/** A soft round shadow, dark in the middle: something is coming down here. */
export function shadowTexture(): Shared {
  return (shadow ??= markTexture(64, (u, v, out) => {
    const r = Math.hypot(u - 0.5, v - 0.5) * 2;
    const a = Math.pow(1 - smoothstep(r, 0.2, 1), 1.4);
    out[0] = out[1] = out[2] = 0.02;
    out[3] = a;
  }));
}

/**
 * Torn, broken earth: a ragged dark patch with fractures running out of it,
 * the clods rimmed paler where they were turned up.
 */
export function tornEarthTexture(): Shared {
  return (torn ??= markTexture(128, (u, v, out) => {
    const dx = u - 0.5, dy = v - 0.5;
    const r = Math.hypot(dx, dy) * 2, a = Math.atan2(dy, dx) / (Math.PI * 2) + 0.5;
    const edge = 0.4 + 0.22 * vnoise(a * 9, 0.5, 9, 4, 61) + 0.08 * vnoise(a * 23, 0.5, 23, 4, 67);
    const patch = 1 - smoothstep(r, edge - 0.08, edge + 0.04);
    let crack = 0;
    for (let k = 0; k < 7; k++) {
      const heading = k / 7 + 0.05 * Math.sin(k * 7.3);
      let d = Math.abs(a - heading - 0.025 * Math.sin(r * 14 + k * 2.1));
      d = Math.min(d, 1 - d) * Math.PI * 2 * r;
      const reach = 0.7 + 0.25 * Math.abs(Math.sin(k * 3.1));
      const width = 0.035 * (1 - smoothstep(r, 0.2, reach));
      crack = Math.max(crack, (1 - smoothstep(d, width * 0.4, width)) * (1 - smoothstep(r, reach - 0.1, reach)));
    }
    const grain = vnoise(u * 24, v * 24, 24, 24, 71);
    const clod = smoothstep(vnoise(u * 10, v * 10, 10, 10, 73), 0.55, 0.75) * patch;
    const rim = smoothstep(r, edge - 0.14, edge - 0.04) * patch;
    const base = 0.13 + 0.06 * grain + 0.07 * clod + 0.05 * rim;
    const dark = 1 - 0.75 * crack;
    out[0] = base * 1.18 * dark;
    out[1] = base * 0.92 * dark;
    out[2] = base * 0.62 * dark;
    out[3] = Math.max(0.88 * patch, 0.95 * crack);
  }));
}

/** A flat decal on the floor, drawn over the tiles without fighting them. */
export function floorDecal(map: T.Texture, name: string): T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial> {
  const mesh = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({
    map, transparent: true, opacity: 0, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
  mesh.name = name;
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 6;
  return mesh;
}
