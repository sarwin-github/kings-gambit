/**
 * The wizard knight's spell: he lifts his open tome and the sky answers. The
 * pages crackle, then a jagged, branching bolt falls on the victim while a
 * second arc leaps from the book to the body; the channel re-strikes a few
 * times, lighting the square, and leaves a scorch that cools and fades.
 *
 * Every bolt lives in ONE mesh: each strand is a camera-facing ribbon seven
 * vertices across whose vertex colours carry the profile (white-hot core,
 * tinted glow, dark rim), drawn additively with a plain MeshBasicMaterial —
 * no custom shader, so no program is compiled for it mid-fight. The buffers
 * are allocated once per strike and only rewritten while it plays; the light
 * is borrowed from the SpellLightPool, so the scene's light count never moves.
 */
import * as T from "three";
import { Ease, type TweenManager } from "./tween";
import type { EffectsSystem } from "./effects";
import type { SpellLight } from "./spells";
import { radialTexture } from "./textures";

const { smoothstep } = T.MathUtils;

/** Lightning colour per side: ice blue for the ivory, violet-blue for the dark. */
export const LIGHTNING_TINT = { w: 0x8cc6ff, b: 0xae9cff } as const;

// Across one ribbon: offsets in half-widths, and [glow tint, white core] weights.
const ACROSS = [-1, -0.45, -0.12, 0, 0.12, 0.45, 1];
const PROFILE: readonly (readonly [number, number])[] = [
  [0, 0], [0.24, 0], [0.95, 0.35], [0.6, 1.8], [0.95, 0.35], [0.24, 0], [0, 0],
];
const LANES = ACROSS.length;
/** Points across every strand of one frame (main channel, branches, arcs). */
export const MAX_BOLT_POINTS = 240;

interface Strand {
  start: number;
  count: number;
  width: number;
  heat: number;
  /** 0: even along its length; 1: thins and dims to nothing at its end. */
  taper: number;
}

const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), d = new T.Vector3(), e = new T.Vector3();

/** All the strands of the current stroke, built into one additive mesh. */
export class BoltMesh {
  readonly mesh: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>;
  private readonly path = new Float32Array(MAX_BOLT_POINTS * 3);
  private readonly strands: Strand[] = [];
  private used = 0;
  private readonly position: T.BufferAttribute;
  private readonly color: T.BufferAttribute;
  private readonly index: T.BufferAttribute;
  private readonly tint = new T.Color();

  constructor(tint: number) {
    this.tint.setHex(tint);
    const geo = new T.BufferGeometry();
    this.position = new T.BufferAttribute(new Float32Array(MAX_BOLT_POINTS * LANES * 3), 3);
    this.color = new T.BufferAttribute(new Float32Array(MAX_BOLT_POINTS * LANES * 3), 3);
    this.index = new T.BufferAttribute(new Uint16Array(MAX_BOLT_POINTS * (LANES - 1) * 6), 1);
    for (const attr of [this.position, this.color, this.index]) attr.setUsage(T.DynamicDrawUsage);
    geo.setAttribute("position", this.position);
    geo.setAttribute("color", this.color);
    geo.setIndex(this.index);
    geo.setDrawRange(0, 0);
    this.mesh = new T.Mesh(geo, new T.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: T.AdditiveBlending,
      depthWrite: false,
      side: T.DoubleSide,
      toneMapped: false,
      fog: false,
    }));
    this.mesh.name = "Lightning";
    this.mesh.frustumCulled = false;
  }

  get pointCount(): number {
    return this.used;
  }

  get strandCount(): number {
    return this.strands.length;
  }

  clear(): void {
    this.used = 0;
    this.strands.length = 0;
  }

  /**
   * A jagged strand from `from` to `to` by midpoint displacement: 2^depth
   * segments, each kink pushed sideways by up to `rough` of its span. Nothing
   * is allowed below `floor`. Returns the strand index, or -1 when full.
   */
  add(from: T.Vector3, to: T.Vector3, depth: number, rough: number, width: number, heat: number, taper: number, floor = -Infinity): number {
    const n = (1 << depth) + 1;
    if (this.used + n > MAX_BOLT_POINTS) return -1;
    const p = this.path, s = this.used;
    from.toArray(p, s * 3);
    to.toArray(p, (s + n - 1) * 3);
    d.subVectors(to, from).normalize();
    for (let step = n - 1; step > 1; step >>= 1) {
      const half = step >> 1;
      for (let i = half; i < n; i += step) {
        a.fromArray(p, (s + i - half) * 3);
        b.fromArray(p, (s + i + half) * 3);
        const span = a.distanceTo(b);
        // A random push perpendicular to the strand's overall heading.
        e.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
        e.addScaledVector(d, -e.dot(d)).normalize().multiplyScalar(span * rough * (0.4 + 0.6 * Math.random()));
        c.addVectors(a, b).multiplyScalar(0.5).add(e);
        c.y = Math.max(c.y, floor);
        c.toArray(p, (s + i) * 3);
      }
    }
    this.used += n;
    this.strands.push({ start: s, count: n, width, heat, taper });
    return this.strands.length - 1;
  }

  /** A copy of another set of points, shaken by up to `jitter` (ends held). */
  addPoints(points: Float32Array, count: number, jitter: number, width: number, heat: number, taper: number): number {
    if (this.used + count > MAX_BOLT_POINTS) return -1;
    const p = this.path, s = this.used;
    for (let i = 0; i < count; i++) {
      const k = i === 0 || i === count - 1 ? 0 : jitter;
      for (let j = 0; j < 3; j++) p[(s + i) * 3 + j] = points[i * 3 + j] + k * (Math.random() * 2 - 1);
    }
    this.used += count;
    this.strands.push({ start: s, count, width, heat, taper });
    return this.strands.length - 1;
  }

  /** Copies a strand's points out (for re-striking the same channel). */
  copyStrand(strand: number, out: Float32Array): number {
    const { start, count } = this.strands[strand];
    out.set(this.path.subarray(start * 3, (start + count) * 3));
    return count;
  }

  /** A point a fraction of the way along a strand. */
  sample(strand: number, along: number, out: T.Vector3): T.Vector3 {
    const { start, count } = this.strands[strand];
    const i = Math.min(count - 1, Math.max(0, Math.round(along * (count - 1))));
    return out.fromArray(this.path, (start + i) * 3);
  }

  /** Writes every strand as ribbons facing `eye`, at `glow` brightness. */
  build(eye: T.Vector3, glow: number): void {
    const pos = this.position.array as Float32Array, col = this.color.array as Float32Array;
    const idx = this.index.array as Uint16Array;
    const p = this.path, tint = this.tint;
    let v = 0, k = 0;
    for (const strand of this.strands) {
      const { start, count, width, heat, taper } = strand;
      const base = v;
      for (let i = 0; i < count; i++) {
        const u = i / (count - 1);
        a.fromArray(p, (start + Math.max(0, i - 1)) * 3);
        b.fromArray(p, (start + Math.min(count - 1, i + 1)) * 3);
        c.fromArray(p, (start + i) * 3);
        d.subVectors(b, a); // tangent
        e.subVectors(eye, c); // toward the eye
        e.crossVectors(d, e);
        const len = e.length();
        if (len > 1e-6) e.multiplyScalar(1 / len); else e.set(1, 0, 0);
        const w = width * (1 - 0.8 * taper * u);
        const h = heat * glow * (1 - 0.75 * taper * u * u);
        for (let j = 0; j < LANES; j++) {
          const o = (v + j) * 3, off = ACROSS[j] * w, [g, white] = PROFILE[j];
          pos[o] = c.x + e.x * off;
          pos[o + 1] = c.y + e.y * off;
          pos[o + 2] = c.z + e.z * off;
          col[o] = (tint.r * g + white) * h;
          col[o + 1] = (tint.g * g + white) * h;
          col[o + 2] = (tint.b * g + white) * h;
        }
        v += LANES;
      }
      for (let i = 0; i < count - 1; i++)
        for (let j = 0; j < LANES - 1; j++) {
          const q = base + i * LANES + j;
          idx[k++] = q; idx[k++] = q + LANES; idx[k++] = q + 1;
          idx[k++] = q + 1; idx[k++] = q + LANES; idx[k++] = q + LANES + 1;
        }
    }
    this.mesh.geometry.setDrawRange(0, k);
    this.mesh.visible = k > 0 && glow > 0.004;
    this.position.needsUpdate = this.color.needsUpdate = this.index.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

let glowMap: T.CanvasTexture | null = null;
function sharedGlowMap(): T.CanvasTexture {
  if (!glowMap) glowMap = radialTexture("rgba(255,255,255,0.9)", "rgba(255,255,255,0)");
  return glowMap;
}

/** A soft, irregular burn on the stone, darkest at the strike, with a hot core. */
function scorch(tint: T.Color) {
  const rings = 4, around = 28, radius = 0.42;
  const points: number[] = [0, 0, 0], colors: number[] = [0, 0, 0, 0.82], index: number[] = [];
  const lobes = Array.from({ length: 5 }, () => Math.random() * Math.PI * 2);
  for (let r = 1; r <= rings; r++)
    for (let i = 0; i < around; i++) {
      const angle = (i / around) * Math.PI * 2;
      const wobble = 1 + 0.16 * Math.sin(3 * angle + lobes[0]) + 0.1 * Math.sin(5 * angle + lobes[1]) + 0.07 * Math.sin(9 * angle + lobes[2]);
      const s = (r / rings) * radius * wobble;
      points.push(Math.cos(angle) * s, 0, Math.sin(angle) * s);
      colors.push(0.015, 0.014, 0.016, [0.72, 0.5, 0.22, 0][r - 1]);
    }
  for (let r = 0; r < rings; r++)
    for (let i = 0; i < around; i++) {
      const j = (i + 1) % around;
      const outer = 1 + r * around;
      if (r === 0) index.push(0, outer + j, outer + i);
      else {
        const inner = 1 + (r - 1) * around;
        index.push(inner + i, inner + j, outer + i, inner + j, outer + j, outer + i);
      }
    }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 4));
  geo.setIndex(index);
  const char = new T.Mesh(geo, new T.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
  char.name = "Lightning scorch";
  const ember = new T.Mesh(new T.CircleGeometry(0.2, 24).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({
    map: sharedGlowMap(), color: tint.clone().lerp(new T.Color(0xffffff), 0.35), transparent: true, depthWrite: false,
    blending: T.AdditiveBlending, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  }));
  ember.position.y = 0.002;
  char.add(ember);
  return { char, ember };
}

export interface LightningCall {
  scene: T.Scene;
  tweens: TweenManager;
  fx: EffectsSystem;
  /** A pooled light for the flash, or null when the budget has none. */
  light: SpellLight | null;
  /** The camera position (read live, so ribbons keep facing it). */
  eye: T.Vector3;
  /** Where the open tome is right now (it moves with the casting arm). */
  tome: () => T.Vector3;
  /** The victim's square, on the board surface. */
  ground: T.Vector3;
  /** The victim's body, where the arc from the book lands. */
  body: T.Vector3;
  white: boolean;
  /** Called as each stroke lands: 0 is the bolt that kills, 1 to 3 the re-strikes. */
  onStroke?: (index: number, brightness: number) => void;
}

/** Re-strokes down the same channel, in seconds after the first, and their brightness. */
const STROKES = [
  { at: 0, peak: 1 },
  { at: 0.1, peak: 0.7 },
  { at: 0.21, peak: 0.9 },
  { at: 0.33, peak: 0.55 },
];
const AFTER = 0.56;
const CRACKLE = 0.16;

/**
 * Calls the lightning. Resolves `true` the instant the first bolt lands (the
 * kill), or `false` if the fight was cancelled while the tome was charging.
 * The re-strokes, sparks and scorch then play out on their own and clean up.
 */
export async function lightningStrike(call: LightningCall): Promise<boolean> {
  const { scene, tweens, fx, light, eye, ground, body, white } = call;
  const tint = new T.Color(white ? LIGHTNING_TINT.w : LIGHTNING_TINT.b);
  const bolts = new BoltMesh(tint.getHex());
  scene.add(bolts.mesh);
  const halo = (size: number) => {
    const sprite = new T.Sprite(new T.SpriteMaterial({
      map: sharedGlowMap(), color: tint, transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false, opacity: 0,
    }));
    sprite.scale.setScalar(size);
    scene.add(sprite);
    return sprite;
  };
  const bookGlow = halo(0.3);
  const strikeGlow = halo(1.3);
  strikeGlow.position.copy(ground).setY(ground.y + 0.55);
  const burn = scorch(tint);
  burn.char.position.copy(ground).setY(ground.y + 0.004);
  burn.char.rotation.y = Math.random() * Math.PI * 2;
  burn.char.visible = false;
  scene.add(burn.char);

  let boltsGone = false, burnGone = false;
  const releaseBolts = () => {
    if (boltsGone) return;
    boltsGone = true;
    bolts.dispose();
    for (const s of [bookGlow, strikeGlow]) {
      s.removeFromParent();
      s.material.dispose();
    }
    light?.release();
  };
  const releaseBurn = () => {
    if (burnGone) return;
    burnGone = true;
    burn.char.removeFromParent();
    burn.char.geometry.dispose();
    burn.char.material.dispose();
    burn.ember.geometry.dispose();
    burn.ember.material.dispose();
  };

  // --- The tome crackles: short arcs off the pages, a rising glow. ---------
  const at = new T.Vector3(), out = new T.Vector3();
  let next = 0, charged = false;
  try {
    await tweens.to({ duration: CRACKLE, easing: Ease.linear, onUpdate: (t) => {
      at.copy(call.tome());
      if (t >= next) {
        next = t + 0.22;
        bolts.clear();
        for (let i = 0; i < 3; i++) {
          out.set(Math.random() - 0.5, Math.random() * 0.9 + 0.1, Math.random() - 0.5).normalize().multiplyScalar(0.1 + 0.12 * Math.random() + 0.1 * t);
          bolts.add(at, out.add(at), 2, 0.45, 0.022, 0.7, 1);
        }
        if (t === 0 || Math.random() < 0.5) fx.spawnBurst(at, 0xdcecff, 3, { speed: 0.7, life: 0.22, gravity: 1.5, size: 0.035, radius: 0.03 });
      }
      bolts.build(eye, 0.5 + 0.5 * t);
      bookGlow.position.copy(at);
      bookGlow.material.opacity = 0.35 + 0.5 * t;
      bookGlow.scale.setScalar(0.22 + 0.16 * t);
      light?.set(at, 3 * t);
      charged = t >= 1;
    } });
  } finally {
    if (!charged) {
      releaseBolts();
      releaseBurn();
    }
  }
  if (!charged) return false;

  // --- The strike, and the channel re-striking. ---------------------------
  const top = new T.Vector3(), floor = ground.y + 0.03;
  const channel = new Float32Array(64 * 3);
  let channelPoints = 0;
  const lateral = new T.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5).normalize();
  top.copy(ground).addScaledVector(lateral, 0.55).setY(ground.y + 6.2);
  const strike = new T.Vector3().copy(ground).setY(ground.y + 0.02);
  const stroke = (n: number) => {
    call.onStroke?.(n, STROKES[n].peak);
    bolts.clear();
    const main = n === 0
      ? bolts.add(top, strike, 5, 0.2, 0.11, 1, 0)
      : bolts.addPoints(channel, channelPoints, 0.035, 0.11, 1, 0);
    if (n === 0) channelPoints = bolts.copyStrand(main, channel);
    // Forks off the channel, reaching down and out.
    const forks = n === 0 ? 5 : 3;
    for (let i = 0; i < forks; i++) {
      const along = 0.12 + 0.68 * Math.random();
      bolts.sample(main, along, a);
      d.set(Math.random() - 0.5, -0.55 - 0.5 * Math.random(), Math.random() - 0.5).normalize();
      b.copy(a).addScaledVector(d, (0.45 + 0.8 * Math.random()) * (1.1 - along * 0.6));
      bolts.add(a, b, 3, 0.35, 0.065, 0.7, 1, floor);
    }
    // Crawlers across the stone from the point of contact.
    if (n % 2 === 0)
      for (let i = 0; i < 3; i++) {
        const angle = Math.random() * Math.PI * 2;
        b.set(Math.cos(angle), 0, Math.sin(angle)).multiplyScalar(0.28 + 0.3 * Math.random()).add(strike);
        bolts.add(strike, b, 3, 0.3, 0.035, 0.6, 1, floor);
      }
    // The arc that leaps from the book to the body.
    if (n === 0 || n === 2) bolts.add(call.tome(), body, 4, 0.22, 0.065, 0.85, 0);
    fx.spawnBurst(strike, 0xe4f0ff, n === 0 ? 26 : 10, { speed: n === 0 ? 2.8 : 1.8, life: 0.42, gravity: 5, size: 0.055, radius: 0.08, rise: 0.6 });
  };

  stroke(0);
  fx.spawnFlash(body, 1.5, 0.18);
  fx.spawnBurst(body, 0xffffff, 16, { speed: 2.2, life: 0.32, size: 0.05, radius: 0.12, gravity: 2 });
  fx.spawnSmoke(ground.clone().setY(ground.y + 0.06), { count: 5, radius: 0.22, scale: 0.26, growth: 2.3, life: 1.1, speed: 0.7, rise: 0.45, color: 0x3d3f47, opacity: 0.5 });
  burn.char.visible = true;

  let struck = 0;
  void tweens.to({ duration: AFTER, easing: Ease.linear, onUpdate: (t) => {
    const s = t * AFTER;
    while (struck < STROKES.length - 1 && s >= STROKES[struck + 1].at) stroke(++struck);
    // Each stroke flares and decays fast, leaving a dim channel between flares.
    let glow = 0;
    for (const k of STROKES) if (s >= k.at) glow = Math.max(glow, k.peak * (0.22 + 0.78 * Math.exp(-(s - k.at) / 0.04)));
    glow *= 1 - smoothstep(s, 0.4, AFTER);
    bolts.build(eye, glow);
    strikeGlow.material.opacity = 0.6 * glow;
    strikeGlow.scale.setScalar(0.9 + 0.7 * glow);
    bookGlow.position.copy(call.tome());
    bookGlow.material.opacity = 0.85 * (1 - smoothstep(s, 0, 0.3));
    light?.set(strikeGlow.position, 22 * glow * glow);
  } }).finally(releaseBolts);

  // The burn cools from blue-white to char, then wears away.
  void tweens.to({ duration: 1.9, easing: Ease.linear, onUpdate: (t) => {
    burn.char.material.opacity = smoothstep(t, 0, 0.05) * (1 - smoothstep(t, 0.55, 1));
    burn.ember.material.opacity = 0.85 * (1 - smoothstep(t, 0.03, 0.4));
    burn.ember.scale.setScalar(1 + 0.4 * t);
  } }).finally(releaseBurn);
  return true;
}

/** The middle of the knight's open tome in world space, or null if he has none. */
export function tomePoint(figure: T.Object3D, out = new T.Vector3()): T.Vector3 | null {
  // The death clip (lastStand) renames held props to bind each one apart:
  // "TomePages" becomes "TomePagesRelease<n>".
  let pages: T.Mesh | undefined;
  figure.traverse((node) => {
    if (!pages && node.name.startsWith("TomePages") && (node as T.Mesh).isMesh) pages = node as T.Mesh;
  });
  if (!pages) return null;
  const geo = pages.geometry;
  if (!geo.boundingSphere) geo.computeBoundingSphere();
  pages.updateWorldMatrix(true, false);
  return out.copy(geo.boundingSphere!.center).applyMatrix4(pages.matrixWorld);
}
