import * as THREE from "three";
import { rng } from "../core/rng";
import type { Army } from "../core/armies";
import { TILE } from "./board";

/**
 * What a slain figure leaves on the board.
 *
 * A strike throws a spray of glossy drops along the blow; they arc, land and
 * flatten into beads. Where the spray meets the stone a crown-edged spatter
 * appears, its spikes and satellite drops streaking away from the hit, and
 * under the fallen figure a pool creeps outward for a few seconds, slowing as
 * it goes. Fresh, everything is dark arterial red with a wet, near-mirror
 * sheen and a raised meniscus that catches the torches; over the next
 * quarter-minute it soaks in, dulls and browns. Stains persist (the six most
 * recent, older ones easing back) until the square bleeds again or the board
 * resets.
 *
 * Robots leak black oil with an amber film at its thin edges; the ossuary
 * monsters bleed a dark bile-green ichor. Everyone else bleeds red.
 *
 * Cost: every stain shape is baked once into one data-texture atlas (plus its
 * normal map) at construction; the drops are one instanced draw; each stain is
 * two small transparent quads. Nothing is allocated per frame, and once the
 * last stain has dried and settled the per-frame work is a handful of
 * comparisons.
 */

export type Fluid = "blood" | "ichor" | "oil";

/** Which fluid a figure of this army bleeds. Classic pieces bleed blood. */
export function fluidFor(army?: Army): Fluid {
  return army === "robots" ? "oil" : army === "monsters" ? "ichor" : "blood";
}

interface Palette {
  /** Thin film colour (sRGB); thick areas are this times `deep`. */
  fresh: number;
  deep: number;
  dried: number;
  drop: number;
  wet: number;
  dry: number;
  /** Seconds until fully dried (oil barely does). */
  dryBy: number;
  /** How strongly the wet film mirrors the sky (default 1). */
  env?: number;
  /**
   * Draw the stain after the figures' additive team glow (renderOrder 3), so
   * the white side's blue disc doesn't turn the pool purple under the killer.
   */
  overGlow?: boolean;
}

const PALETTE: Record<Fluid, Palette> = {
  blood: { fresh: 0x6e080c, deep: 0.34, dried: 0x3a120b, drop: 0x4e0408, wet: 0.06, dry: 0.58, dryBy: 18 },
  ichor: { fresh: 0x2b300e, deep: 0.42, dried: 0x211f0e, drop: 0x1c2207, wet: 0.08, dry: 0.5, dryBy: 20 },
  oil: { fresh: 0x4a3414, deep: 0.16, dried: 0x1d160c, drop: 0x0d0a07, wet: 0.03, dry: 0.16, dryBy: 40 },
};

/**
 * Dinosaur blood: a dark arterial red leaning to orange, with no blue in it,
 * and a less mirror-like wet film, so the board's grading and the sky in the
 * gloss don't push the pool to purple.
 */
const DINO_BLOOD: Palette = { fresh: 0x8c1c06, deep: 0.5, dried: 0x421807, drop: 0x5c1003, wet: 0.34, dry: 0.66, dryBy: 18, env: 0.4, overGlow: true };

/** The colours one army's stain is drawn with. */
function paletteFor(army?: Army): Palette {
  return army === "dinosaurs" ? DINO_BLOOD : PALETTE[fluidFor(army)];
}

const random = rng.fork("effects:blood");
const LIMIT = 6;
/** Most drops one strike can throw (ultra). */
const DROPS = 32;
/** World size of the pool and spatter quads at size 1. */
const POOL = 0.74;
const SPATTER = 1.0;
const THRESHOLD = 0.5;
/** Fraction of a square either side of a joint where a drop falls through. */
const GAP = 0.04;
/** Kernel support (in squared radii) so a lone blob of weight 1 crosses THRESHOLD at its radius. */
const CUT = 1 / (1 - Math.cbrt(THRESHOLD));
const REACH = Math.sqrt(CUT);

// ---------------------------------------------------------------- the atlas

/** Atlas layout: two 512px spatter cells on top, four 256px pool cells below. */
const ATLAS_W = 1024;
const ATLAS_H = 768;
interface Cell { x: number; y: number; size: number }
const SPATTER_CELLS: Cell[] = [{ x: 0, y: 0, size: 512 }, { x: 512, y: 0, size: 512 }];
const POOL_CELLS: Cell[] = [0, 1, 2, 3].map((i) => ({ x: i * 256, y: 512, size: 256 }));

/** One atlas cell's metaball field. */
class Field {
  readonly f: Float32Array;
  constructor(readonly size: number) {
    this.f = new Float32Array(size * size);
  }

  /**
   * Adds an elliptical metaball (a smooth (1 - d/c)^3 kernel, no exp) whose
   * lone iso-line at THRESHOLD sits on its radius. Coordinates span -1..1.
   */
  blob(cx: number, cy: number, rx: number, ry: number, angle: number, weight = 1) {
    const n = this.size;
    const half = n / 2;
    const extent = REACH * Math.max(rx, ry);
    const x0 = Math.max(0, Math.floor((cx - extent + 1) * half));
    const x1 = Math.min(n - 1, Math.ceil((cx + extent + 1) * half));
    const y0 = Math.max(0, Math.floor((cy - extent + 1) * half));
    const y1 = Math.min(n - 1, Math.ceil((cy + extent + 1) * half));
    const c = Math.cos(angle), s = Math.sin(angle);
    const ix = 1 / (rx * rx * CUT), iy = 1 / (ry * ry * CUT);
    const f = this.f;
    for (let j = y0; j <= y1; j++) {
      const dy = (j + 0.5) / half - 1 - cy;
      for (let i = x0; i <= x1; i++) {
        const dx = (i + 0.5) / half - 1 - cx;
        const u = dx * c + dy * s, v = dy * c - dx * s;
        const d = 1 - (u * u * ix + v * v * iy);
        if (d > 0) f[j * n + i] += weight * d * d * d;
      }
    }
  }
}

/** Pool under a fallen body: a heavy core, a few runnels, the odd stray drop. */
function poolShape(field: Field, R: typeof random) {
  const ox = R.signed(0.05), oy = R.signed(0.05);
  const core = R.int(6, 9);
  for (let i = 0; i < core; i++) {
    const a = R.range(0, Math.PI * 2), d = R.range(0, 0.27);
    const rad = R.range(0.2, 0.33);
    field.blob(ox + d * Math.cos(a), oy + d * Math.sin(a), rad * R.range(1, 1.35), rad, R.range(0, Math.PI));
  }
  const runnels = R.int(3, 6);
  for (let i = 0; i < runnels; i++) {
    let a = R.range(0, Math.PI * 2);
    const steps = R.int(3, 6);
    let d = 0.3, rad = R.range(0.11, 0.16);
    for (let k = 0; k < steps; k++) {
      field.blob(ox + d * Math.cos(a), oy + d * Math.sin(a), rad * 1.4, rad, a);
      a += R.signed(0.25);
      d += rad * 0.95;
      rad *= 0.78;
      if (d > 0.78) break;
    }
  }
  const strays = R.int(5, 11);
  for (let i = 0; i < strays; i++) {
    const a = R.range(0, Math.PI * 2), d = R.range(0.6, 0.88);
    const rad = R.range(0.014, 0.04);
    field.blob(ox + d * Math.cos(a), oy + d * Math.sin(a), rad * R.range(1, 1.6), rad, a);
  }
  return { cx: ox, cy: oy, span: 0.92 };
}

/**
 * Impact spatter thrown toward +x: a crown with spiked rim, then satellite
 * drops streaking away, each elongated along its flight with a tail ahead of
 * it, and a fine mist between.
 */
function spatterShape(field: Field, R: typeof random) {
  const cx = -0.46 + R.signed(0.04), cy = R.signed(0.05);
  const at = (a: number, d: number): [number, number] => [cx + d * Math.cos(a), cy + d * Math.sin(a)];
  const inside = (x: number, y: number) => Math.abs(x) < 0.93 && Math.abs(y) < 0.93;
  // The body of the splash.
  const body = R.int(3, 5);
  for (let i = 0; i < body; i++) {
    const [x, y] = at(R.range(0, Math.PI * 2), R.range(0, 0.07));
    const rad = R.range(0.1, 0.16);
    field.blob(x, y, rad * R.range(1, 1.3), rad, R.range(0, Math.PI));
  }
  // Crown spikes, longer and denser along the blow.
  const spikes = R.int(20, 28);
  for (let i = 0; i < spikes; i++) {
    const forward = i % 2 === 0;
    const a = forward ? (R.next() + R.next() - 1) * 1.0 : R.range(0, Math.PI * 2);
    const ahead = Math.max(0, Math.cos(a));
    const length = R.range(0.05, 0.14) * (1 + 1.6 * ahead * ahead);
    let rad = R.range(0.03, 0.045);
    const steps = 4;
    for (let k = 0; k < steps; k++) {
      const d = 0.12 + (length * k) / (steps - 1);
      const [x, y] = at(a, d);
      field.blob(x, y, rad * 1.7, rad, a);
      rad *= 0.72;
    }
    if (R.next() < 0.45) {
      const [x, y] = at(a, 0.15 + length + R.range(0.03, 0.08));
      const r = R.range(0.012, 0.026);
      if (inside(x, y)) field.blob(x, y, r * 1.3, r, a);
    }
  }
  // Satellite drops: exclamation marks pointing the way they flew.
  const drops = R.int(28, 40);
  for (let i = 0; i < drops; i++) {
    const back = R.next() < 0.12;
    const a = back ? R.range(1.6, 4.7) : (R.next() + R.next() + R.next() - 1.5) * 0.9;
    const d = back ? R.range(0.25, 0.45) : R.range(0.3, 1.3);
    const [x, y] = at(a, d);
    if (!inside(x, y)) continue;
    // Mostly fine, the odd fat drop; further out, smaller and more drawn out.
    const fat = R.next();
    const rad = Math.max(0.007, (0.01 + 0.032 * fat * fat) * (1.15 - 0.55 * d));
    const stretch = 1 + d * R.range(0.8, 2.2);
    field.blob(x, y, rad * stretch, rad, a);
    if (d > 0.45 && R.next() < 0.7) {
      const [tx, ty] = at(a, d + rad * (stretch + 1.4));
      if (inside(tx, ty)) field.blob(tx, ty, rad * 0.75, rad * 0.32, a, 0.9);
    }
  }
  // Mist.
  const mist = R.int(60, 90);
  for (let i = 0; i < mist; i++) {
    const a = (R.next() + R.next() - 1) * 1.4;
    const [x, y] = at(a, R.range(0.2, 1.3));
    if (!inside(x, y)) continue;
    const rad = R.range(0.005, 0.011);
    field.blob(x, y, rad * R.range(1, 1.8), rad, a);
  }
  return { cx, cy, span: 1.4 };
}

/**
 * Bakes every stain shape. Albedo RGBA: R = thickness, G = arrival (when the
 * spreading front reaches it, 1 first .. 0 last), A = antialiased coverage.
 * The normal map carries the meniscus: steep at the rim, flat on top.
 */
function bakeAtlas() {
  const R = rng.fork("effects:blood:stains");
  const albedo = new Uint8Array(ATLAS_W * ATLAS_H * 4);
  const normal = new Uint8Array(ATLAS_W * ATLAS_H * 4);
  new Uint32Array(normal.buffer).fill(0xffff8080);
  const bake = (cell: Cell, shape: (f: Field, R: typeof random) => { cx: number; cy: number; span: number }) => {
    const n = cell.size;
    const field = new Field(n);
    const { cx, cy, span } = shape(field, R);
    const f = field.f;
    const height = new Float32Array(n * n);
    // Meniscus: steep at the rim, flattening over the top.
    for (let p = 0; p < n * n; p++) {
      const over = f[p] - THRESHOLD;
      height[p] = over > 0 ? over / (over + 0.32) : 0;
    }
    const half = n / 2;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const p = j * n + i;
        if (f[p] === 0) continue;
        const l = f[j * n + Math.max(0, i - 1)], r = f[j * n + Math.min(n - 1, i + 1)];
        const d = f[Math.max(0, j - 1) * n + i], u = f[Math.min(n - 1, j + 1) * n + i];
        const gx = r - l, gy = u - d;
        const grad = Math.sqrt(gx * gx + gy * gy) * 0.5 + 1e-4;
        const cover = THREE.MathUtils.clamp((f[p] - THRESHOLD) / grad + 0.5, 0, 1);
        const x = (i + 0.5) / half - 1 - cx, y = (j + 0.5) / half - 1 - cy;
        const arrival = THREE.MathUtils.clamp(0.88 * (1 - Math.sqrt(x * x + y * y) / span) + 0.12 * height[p], 0.02, 1);
        const hl = height[j * n + Math.max(0, i - 1)], hr = height[j * n + Math.min(n - 1, i + 1)];
        const hd = height[Math.max(0, j - 1) * n + i], hu = height[Math.min(n - 1, j + 1) * n + i];
        // Slope per pixel, scaled so a small cell's rim is as steep as a big one's.
        const k = 1.1 * (n / 512 + 0.5);
        const nx = -(hr - hl) * k, ny = -(hu - hd) * k;
        const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
        const q = ((cell.y + j) * ATLAS_W + cell.x + i) * 4;
        albedo[q] = height[p] * 255 + 0.5;
        albedo[q + 1] = arrival * 255 + 0.5;
        albedo[q + 3] = cover * 255 + 0.5;
        normal[q] = (nx * inv * 0.5 + 0.5) * 255 + 0.5;
        normal[q + 1] = (ny * inv * 0.5 + 0.5) * 255 + 0.5;
        normal[q + 2] = (inv * 0.5 + 0.5) * 255 + 0.5;
      }
    }
  };
  for (const cell of SPATTER_CELLS) bake(cell, spatterShape);
  for (const cell of POOL_CELLS) bake(cell, poolShape);
  const texture = (data: Uint8Array) => {
    const t = new THREE.DataTexture(data, ATLAS_W, ATLAS_H, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.colorSpace = THREE.NoColorSpace;
    t.needsUpdate = true;
    // Never part of a figure, but tagged like the other shared surfaces so a
    // scene-wide sweep leaves it to its owner.
    return Object.assign(t, { __shared: true as const });
  };
  return { albedo: texture(albedo), normal: texture(normal) };
}

/** A unit-size quad whose UVs cover one atlas cell. */
function cellQuad(cell: Cell, size: number) {
  const g = new THREE.PlaneGeometry(size, size);
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (cell.x + uv.getX(i) * cell.size) / ATLAS_W, (cell.y + uv.getY(i) * cell.size) / ATLAS_H);
  }
  return g;
}

// ------------------------------------------------------------- the stains

interface StainUniforms {
  uSpread: { value: number };
  uDeep: { value: number };
  uDry: { value: number };
}

function stainMaterial(albedo: THREE.Texture, normal: THREE.Texture) {
  const uniforms: StainUniforms = { uSpread: { value: 1 }, uDeep: { value: 0.4 }, uDry: { value: 0 } };
  const material = new THREE.MeshStandardMaterial({
    map: albedo,
    normalMap: normal,
    roughness: 0.1,
    metalness: 0,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uSpread;\nuniform float uDeep;\nuniform float uDry;")
      .replace(
        "#include <map_fragment>",
        `vec4 stain = texture2D( map, vMapUv );
float stainFront = max( fwidth( stain.g ) * 1.5, 0.008 );
float stainShown = stain.a * smoothstep( uSpread - stainFront, uSpread + stainFront, stain.g );
// Thick blood reads near black, the thin rim and fine drops show the red;
// drying, the rim darkens first.
diffuseColor.rgb *= mix( 1.0, uDeep, stain.r ) * ( 1.0 - 0.3 * uDry * ( 1.0 - stain.r ) );
diffuseColor.a *= stainShown;
if ( diffuseColor.a < 0.004 ) discard;`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        "#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor + 0.2, roughnessFactor, stain.r );",
      );
  };
  material.customProgramCacheKey = () => "capture-blood-stain";
  return { material, uniforms };
}

interface Stain {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  uniforms: StainUniforms;
}

interface Drop {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  size: number;
  landed: boolean;
  yaw: number;
  splash: number;
  shade: number;
}

interface Mark {
  pool: Stain;
  spatter: Stain;
  drops: Drop[];
  count: number;
  age: number;
  x: number;
  z: number;
  floor: number;
  size: number;
  fluid: Fluid;
  /** The colours this stain is drawn with (`paletteFor`). */
  look: Palette;
  fade: number;
  /** Nothing left to animate on this mark. */
  settled: boolean;
  /** Its fixed run of instances in the spray. */
  slot: number;
}

export class CaptureBlood {
  readonly group = new THREE.Group();
  private readonly atlas = bakeAtlas();
  private readonly poolQuads = POOL_CELLS.map((c) => cellQuad(c, POOL));
  private readonly spatterQuads = SPATTER_CELLS.map((c) => cellQuad(c, SPATTER));
  private readonly spray = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 10, 7),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.07, metalness: 0 }),
    LIMIT * DROPS,
  );
  private readonly marks: Mark[];
  private readonly direction = new THREE.Vector3();
  private readonly transform = new THREE.Object3D();
  private readonly tint = new THREE.Color();
  private readonly color = new THREE.Color();
  private readonly dried = new THREE.Color();
  private readonly zero = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor() {
    this.group.name = "capture blood";
    this.spray.name = "blood droplets";
    this.spray.frustumCulled = false;
    this.spray.receiveShadow = true;
    for (let i = 0; i < LIMIT * DROPS; i++) {
      this.spray.setMatrixAt(i, this.zero);
      this.spray.setColorAt(i, this.tint.setRGB(0, 0, 0));
    }
    const stain = (name: string, geometry: THREE.PlaneGeometry, order: number): Stain => {
      const { material, uniforms } = stainMaterial(this.atlas.albedo, this.atlas.normal);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = name;
      mesh.visible = false;
      mesh.receiveShadow = true;
      mesh.renderOrder = order;
      mesh.rotation.x = -Math.PI / 2;
      return { mesh, uniforms };
    };
    this.marks = Array.from({ length: LIMIT }, (_, m) => ({
      // The pool draws over the spatter so the two read as one wet mass.
      pool: stain("blood pool", this.poolQuads[0], 2),
      spatter: stain("blood spatter", this.spatterQuads[0], 1),
      drops: Array.from({ length: DROPS }, () => ({
        position: new THREE.Vector3(), velocity: new THREE.Vector3(),
        size: 0, landed: true, yaw: 0, splash: 1, shade: 1,
      })),
      count: 0, age: -1, x: 0, z: 0, floor: 0, size: 1, fluid: "blood" as Fluid, look: PALETTE.blood, fade: 0, settled: true,
      slot: m,
    }));
    this.group.add(this.spray, ...this.marks.flatMap((m) => [m.pool.mesh, m.spatter.mesh]));
    this.clear();
  }

  /**
   * A figure is struck down at `at` (on the board top) by a blow travelling
   * along `blow`. `army` picks the fluid; `particles` is the quality preset's
   * capture particle budget, which bounds the spray.
   */
  hit(at: THREE.Vector3, blow: THREE.Vector3, army?: Army, particles = 60) {
    // Replace an existing stain on this tile; otherwise recycle the oldest.
    const index = this.marks.findIndex((m) => m.age >= 0 && Math.hypot(at.x - m.x, at.z - m.z) < 0.5);
    const mark = this.marks.splice(index < 0 ? LIMIT - 1 : index, 1)[0];
    this.marks.unshift(mark);
    mark.age = 0;
    mark.x = at.x;
    mark.z = at.z;
    mark.floor = at.y;
    mark.fluid = fluidFor(army);
    mark.look = paletteFor(army);
    mark.spatter.mesh.renderOrder = mark.look.overGlow ? 3.5 : 1;
    mark.pool.mesh.renderOrder = mark.look.overGlow ? 3.6 : 2;
    mark.fade = 1;
    mark.settled = false;
    // Every kill bleeds differently: mostly modest, now and then heavy.
    const heavy = random.next();
    mark.size = 0.78 + 0.55 * heavy * heavy;
    const angle = Math.atan2(blow.z, blow.x) + random.signed(0.25);
    const ux = Math.cos(angle), uz = Math.sin(angle);

    // Spatter: the crown sits just past the victim, spray streaking on along the blow.
    const spatter = mark.spatter.mesh;
    spatter.geometry = this.spatterQuads[random.int(0, this.spatterQuads.length)];
    const throwDistance = 0.06 + 0.23 * SPATTER * mark.size;
    spatter.position.set(at.x + throwDistance * ux, at.y + 0.0045, at.z + throwDistance * uz);
    spatter.rotation.z = -angle;
    spatter.scale.set(mark.size, mark.size * (random.next() < 0.5 ? -1 : 1), 1);

    // Pool: under where the body comes down, a little along the blow.
    const pool = mark.pool.mesh;
    pool.geometry = this.poolQuads[random.int(0, this.poolQuads.length)];
    const fall = 0.14 + random.range(0, 0.06);
    pool.position.set(at.x + fall * ux + random.signed(0.03), at.y + 0.003, at.z + fall * uz + random.signed(0.03));
    pool.rotation.z = random.range(0, Math.PI * 2);
    const spread = mark.size * random.range(0.9, 1.1);
    pool.scale.set(spread * random.range(0.85, 1.15), spread, 1);

    mark.count = THREE.MathUtils.clamp(Math.round(particles * 0.4), 8, DROPS);
    for (let i = 0; i < DROPS; i++) {
      const d = mark.drops[i];
      if (i >= mark.count) {
        d.size = 0;
        d.landed = true;
        continue;
      }
      // Bunched about the line of the blow, the odd one flung wide.
      const a = angle + (random.next() + random.next() - 1) * 1.15;
      const speed = random.range(0.6, 1.9);
      d.position.set(at.x + random.signed(0.05), at.y + random.range(0.4, 0.58), at.z + random.signed(0.05));
      d.velocity.set(speed * Math.cos(a), random.range(-0.3, 1.15), speed * Math.sin(a));
      // Skewed toward fine spray, with the odd heavy drop among it.
      const r = random.next();
      d.size = 0.004 + 0.017 * r * r * r;
      d.landed = false;
      d.yaw = a;
      d.splash = 1;
      d.shade = random.range(0.75, 1.1);
    }
    this.spray.visible = true;
    this.update(0);
  }

  update(dt: number) {
    let busy = false;
    for (let i = 0; i < LIMIT; i++) {
      const mark = this.marks[i];
      if (mark.age < 0) continue;
      // Older stains ease back; the one about to be recycled is all but gone.
      const target = i < LIMIT - 2 ? 1 : i === LIMIT - 2 ? 0.55 : 0.22;
      if (mark.settled && Math.abs(mark.fade - target) < 1e-3) continue;
      busy = true;
      mark.age += dt;
      mark.fade += (target - mark.fade) * Math.min(1, dt * 2.5);
      const airborne = this.animate(mark, dt);
      mark.settled = airborne === 0 && mark.age > mark.look.dryBy + 1;
    }
    if (busy) {
      this.spray.visible = true;
      this.spray.instanceMatrix.needsUpdate = true;
      if (this.spray.instanceColor) this.spray.instanceColor.needsUpdate = true;
    }
  }

  /** Poses one mark's stains and drops; returns how many drops are still in the air. */
  private animate(mark: Mark, dt: number) {
    const { smoothstep, lerp } = THREE.MathUtils;
    const look = mark.look;
    const age = mark.age;
    const dry = smoothstep(age, 2.5, look.dryBy);
    this.dried.setHex(look.dried);
    this.tint.setHex(look.fresh).lerp(this.dried, dry);

    // Spatter lands with the spray; the pool creeps out once the body is down,
    // fast at first, then slowing as it thickens.
    const thrown = smoothstep(age, 0.16, 0.42);
    const crept = THREE.MathUtils.clamp((age - 0.5) / 3.8, 0, 1);
    const creep = 1 - Math.pow(1 - crept, 2.4);
    for (const [stain, shown] of [[mark.spatter, thrown], [mark.pool, creep]] as const) {
      const m = stain.mesh.material;
      stain.mesh.visible = shown > 0;
      stain.uniforms.uSpread.value = 0.9 * (1 - shown);
      stain.uniforms.uDeep.value = look.deep;
      stain.uniforms.uDry.value = dry;
      m.color.copy(this.tint);
      m.roughness = lerp(look.wet, look.dry, dry);
      m.envMapIntensity = look.env ?? 1;
      m.normalScale.setScalar(lerp(1.1, 0.35, dry));
      m.opacity = lerp(0.97, 0.86, dry) * mark.fade;
    }

    // The spray: in flight, drops stretch along their path; landed, they
    // flatten into beads that slowly soak flat and dull with the stain.
    const base = mark.slot * DROPS;
    let airborne = 0;
    for (let i = 0; i < DROPS; i++) {
      const d = mark.drops[i];
      const t = this.transform;
      if (i >= mark.count || d.size === 0) {
        this.spray.setMatrixAt(base + i, this.zero);
        continue;
      }
      if (!d.landed && dt > 0) {
        d.velocity.y -= 9.8 * dt;
        d.velocity.multiplyScalar(1 - 0.5 * dt);
        d.position.addScaledVector(d.velocity, dt);
        if (d.position.y <= mark.floor + d.size * 0.3) {
          d.landed = true;
          const across = Math.hypot(d.velocity.x, d.velocity.z);
          d.yaw = Math.atan2(d.velocity.z, d.velocity.x);
          d.splash = 1 + Math.min(1.4, across * 0.6);
          d.position.y = mark.floor;
          // Into the joint between two squares: gone, not hovering over it.
          const fx = d.position.x / TILE, fz = d.position.z / TILE;
          if (Math.abs(fx - Math.round(fx)) < GAP || Math.abs(fz - Math.round(fz)) < GAP) d.size = 0;
        }
      }
      if (!d.landed) {
        airborne++;
        const speed = d.velocity.length();
        t.position.copy(d.position);
        t.quaternion.setFromUnitVectors(UP, this.direction.copy(d.velocity).divideScalar(speed || 1));
        t.scale.set(d.size, d.size * (1 + speed * 0.45), d.size);
      } else {
        const s = d.size * mark.fade;
        const flat = s * lerp(0.17, 0.06, dry);
        t.position.set(d.position.x, mark.floor + flat * 0.3, d.position.z);
        t.rotation.set(0, -d.yaw, 0);
        t.scale.set(s * 1.35 * d.splash, flat, s * 1.15);
      }
      t.updateMatrix();
      this.spray.setMatrixAt(base + i, t.matrix);
      this.color.setHex(look.drop).lerp(this.dried, dry * 0.8).multiplyScalar(d.shade);
      this.spray.setColorAt(base + i, this.color);
    }
    return airborne;
  }

  clear() {
    for (const m of this.marks) {
      m.age = -1;
      m.settled = true;
      m.pool.mesh.visible = false;
      m.spatter.mesh.visible = false;
      for (const d of m.drops) {
        d.size = 0;
        d.landed = true;
      }
    }
    for (let i = 0; i < LIMIT * DROPS; i++) this.spray.setMatrixAt(i, this.zero);
    this.spray.instanceMatrix.needsUpdate = true;
    this.spray.visible = false;
  }

  dispose() {
    this.spray.dispose();
    this.spray.geometry.dispose();
    this.spray.material.dispose();
    for (const g of [...this.poolQuads, ...this.spatterQuads]) g.dispose();
    this.atlas.albedo.dispose();
    this.atlas.normal.dispose();
    for (const m of this.marks) {
      m.pool.mesh.material.dispose();
      m.spatter.mesh.material.dispose();
    }
    this.group.clear();
  }
}

const UP = new THREE.Vector3(0, 1, 0);
