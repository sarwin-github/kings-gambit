import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { rng } from "../core/rng";
import type { EffectsSystem } from "./effects";
import { Ease, type TweenManager } from "./tween";
import { sparkTexture } from "./textures";

/**
 * The Templar bishop's kill: a volley of fire arrows.
 *
 * Five arrows leave the bow in a fast ripple. The first is lofted highest and
 * is the killing shot; the rest go flatter and quicker, so they come down
 * before it: three thud into the stone around the victim (short, wide and
 * long), one takes it in the thigh, and the lofted one lands last, in the
 * chest, on the beat the single arrow used to land (`volleyTime`). Each arrow
 * is a real shaft: a steel broadhead on a socket, a pitch-soaked tow bundle
 * burning just behind it, an ash shaft, three shield-cut vanes (one red cock
 * feather) and a nock. In flight the fire streams back off the bundle and
 * sheds embers and smoke; stuck, the shaft quivers, the flame stands up and
 * gutters out over a second or two. Arrows in the body ride the nearest bone,
 * so they fall with it, and go out with it when the body is hidden.
 *
 * Resolves true when the killing arrow strikes (false if cancelled); the
 * stuck arrows burn on and are removed afterwards on their own.
 *
 * Cost: every arrow, head and flame shares one instanced draw per part (five
 * instanced meshes plus one ember point cloud); nothing is allocated per
 * frame apart from the throttled `fx` puffs.
 */

export interface VolleyOptions {
  scene: T.Scene;
  tweens: TweenManager;
  fx: EffectsSystem;
  /** Where the arrows leave the bow. */
  source: T.Vector3;
  /** The body point the killing arrow strikes. */
  target: T.Vector3;
  /** Board surface height. */
  floor?: number;
  /** The victim figure; arrows in the body follow its nearest bone. */
  body?: T.Object3D;
  /** What the victim bleeds (sRGB). */
  gore?: number;
  /** An arrow leaves the bow; it lands `seconds` later. The first one (index 0) is the killing shot. */
  onLoose?: (at: T.Vector3, index: number, seconds: number) => void;
  /** An arrow lands; the killing one is reported by the promise instead. */
  onHit?: (at: T.Vector3, kind: "floor" | "body") => void;
}

/** Seconds from the call to the killing arrow, as the single arrow flew it. */
export function volleyTime(source: T.Vector3, target: T.Vector3): number {
  return T.MathUtils.clamp(source.distanceTo(target) * 0.105, 0.42, 0.72);
}

/** How long the stuck arrows burn on after the kill, fade included. */
const LINGER = 2.1;
const FADE = 0.45;
/** Arc height of the killing (lofted) shot; the rest scale with flight time squared. */
const LOFT = 0.86;
const ARROW = 0.6;
/** Tow bundle, in the arrow's frame (tip at the origin, shaft down -Y). */
const BUNDLE = -0.125;
const EMBERS = 180;
const DROPS = 40;

type Kind = "floor" | "body" | "kill";
// Landing order and timing: [kind, release (s), landing (fraction of the volley)].
const PLAN: ReadonlyArray<[Kind, number, number]> = [
  ["kill", 0, 1],
  ["floor", 0.04, 0.5],
  ["floor", 0.08, 0.63],
  ["body", 0.12, 0.76],
  ["floor", 0.16, 0.88],
];

const random = rng.fork("effects:arrows");
const up = new T.Vector3(0, 1, 0);
const { smoothstep } = T.MathUtils;

interface Shot {
  kind: Kind;
  from: T.Vector3;
  to: T.Vector3;
  span: T.Vector3;
  loose: number;
  land: number;
  lift: number;
  /** Depth the tip is driven in, along the shaft. */
  depth: number;
  released: boolean;
  stuck: boolean;
  out: boolean;
  /** World (or bone-local) frame of the stuck arrow. */
  frame: T.Matrix4;
  bone: T.Object3D | null;
  burn: number;
  phase: number;
  nextSmoke: number;
  embers: number;
  /** Current world transform and readouts. */
  world: T.Matrix4;
  tip: T.Vector3;
  axis: T.Vector3;
}

// --- Geometry -------------------------------------------------------------

function tint(g: T.BufferGeometry, hex: number): T.BufferGeometry {
  const plain = g.index ? g.toNonIndexed() : g;
  if (plain !== g) g.dispose();
  plain.deleteAttribute("uv");
  const c = new T.Color(hex), n = plain.attributes.position.count, rgb = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) rgb.set([c.r, c.g, c.b], i * 3);
  plain.setAttribute("color", new T.BufferAttribute(rgb, 3));
  return plain;
}

/** One shield-cut vane standing radially out of the shaft at angle `turn`. */
function vane(turn: number, hex: number): T.BufferGeometry {
  const front = -0.43, back = -0.56, root = 0.0085, rows = 8, pos: number[] = [];
  const height = (t: number) => 0.004 + 0.024 * smoothstep(t, 0, 0.42) - 0.007 * Math.sin(Math.PI * smoothstep(t, 0.55, 1)) + 0.004 * smoothstep(t, 0.9, 1);
  for (let r = 0; r < rows; r++) {
    const t0 = r / rows, t1 = (r + 1) / rows;
    const y0 = front + (back - front) * t0, y1 = front + (back - front) * t1;
    const a = [root, y0, 0], b = [root + height(t0), y0 + 0.006, 0], c = [root, y1, 0], d = [root + height(t1), y1 + 0.006, 0];
    pos.push(...a, ...b, ...c, ...b, ...d, ...c);
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  g.rotateY(turn);
  return tint(g, hex);
}

/** Shaft, tow, bindings, vanes and nock in one vertex-coloured geometry. */
function arrowGeometry(): T.BufferGeometry {
  const shaftLength = ARROW - 0.09;
  const parts = [
    tint(new T.CylinderGeometry(0.0085, 0.0085, shaftLength, 7, 1, true).translate(0, -0.09 - shaftLength / 2, 0), 0x9a6c40),
    // The pitch-soaked tow wrapped behind the head, charred black.
    tint(new T.SphereGeometry(1, 9, 7).scale(0.022, 0.05, 0.022).translate(0, BUNDLE, 0), 0x241710),
    tint(new T.CylinderGeometry(0.0102, 0.0102, 0.018, 7, 1, true).translate(0, -0.425, 0), 0x3b2a1b),
    tint(new T.CylinderGeometry(0.0102, 0.0102, 0.014, 7, 1, true).translate(0, -0.565, 0), 0x3b2a1b),
    tint(new T.CylinderGeometry(0.0095, 0.008, 0.024, 7).translate(0, -ARROW + 0.012, 0), 0x2a2018),
    vane(0, 0xa82222),
    vane((2 * Math.PI) / 3, 0xe8e0cc),
    vane((4 * Math.PI) / 3, 0xe8e0cc),
  ];
  const merged = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  return merged;
}

/** Flattened broadhead on a socket, tip at the origin. */
function headGeometry(): T.BufferGeometry {
  const blade = new T.ConeGeometry(0.026, 0.075, 4, 1).rotateY(Math.PI / 4).scale(1, 1, 0.3).translate(0, -0.0375, 0);
  const socket = new T.CylinderGeometry(0.0105, 0.0095, 0.04, 7).translate(0, -0.088, 0);
  const merged = mergeGeometries([blade.toNonIndexed(), socket.toNonIndexed()])!;
  blade.dispose();
  socket.dispose();
  merged.deleteAttribute("uv");
  return merged;
}

/** A teardrop of fire, base at the origin, tip at +1; alpha falls to the tip. */
function flameGeometry(): T.BufferGeometry {
  const profile: T.Vector2[] = [];
  const rows = 12;
  for (let j = 0; j <= rows; j++) {
    const y = j / rows;
    const r = y < 0.22 ? 0.5 * Math.sin((y / 0.22) * Math.PI / 2) : 0.5 * Math.pow(1 - (y - 0.22) / 0.78, 1.25);
    profile.push(new T.Vector2(Math.max(r, j === 0 || j === rows ? 0 : 0.002), y));
  }
  const g = new T.LatheGeometry(profile, 10);
  const n = g.attributes.position.count, rgba = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const y = g.attributes.position.getY(i);
    const hot = 1 - smoothstep(y, 0, 0.55);
    rgba.set([1, 0.32 + 0.6 * hot, 0.06 + 0.5 * hot * hot, smoothstep(y, 0, 0.06) * Math.pow(1 - y, 1.1) + 0.12 * (1 - y)], i * 4);
  }
  g.setAttribute("color", new T.BufferAttribute(rgba, 4));
  g.deleteAttribute("uv");
  return g;
}

/**
 * Real fire rather than a smooth glowing drop: noise scrolling up the flame
 * eats it into licking tongues that tear off at the tip, and the colour runs
 * from a small yellow root through orange to a dim, sooty red at the edges.
 * Each arrow's flame is offset by its own position so no two burn alike.
 */
function burnLikeFire(material: T.MeshBasicMaterial, time: { value: number }, heat: number) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.flameTime = time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vFlame;\nvarying vec3 vSeed;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFlame = position;\n#ifdef USE_INSTANCING\nvSeed = instanceMatrix[3].xyz;\n#else\nvSeed = vec3(0.0);\n#endif");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
uniform float flameTime;
varying vec3 vFlame;
varying vec3 vSeed;
float fh(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float fn(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(fh(i), fh(i + vec3(1, 0, 0)), f.x), mix(fh(i + vec3(0, 1, 0)), fh(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(fh(i + vec3(0, 0, 1)), fh(i + vec3(1, 0, 1)), f.x), mix(fh(i + vec3(0, 1, 1)), fh(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
{
  float y = clamp(vFlame.y, 0.0, 1.0);
  vec3 q = vec3(vFlame.x * 7.0, vFlame.y * 3.2 - flameTime * 5.5, vFlame.z * 7.0) + vSeed * 9.0;
  float n = 0.6 * fn(q) + 0.3 * fn(q * 2.1 + 3.7) + 0.1 * fn(q * 4.3 - 1.3);
  // Tongues: the higher up the flame, the more of it the noise eats away.
  float body = smoothstep(0.18 + 0.62 * y, 0.5 + 0.5 * y, n + 0.22 * (1.0 - y));
  float heat = clamp(1.0 - y * 1.25 + (n - 0.5) * 0.5, 0.0, 1.0) * ${heat.toFixed(2)};
  vec3 fire = mix(vec3(0.55, 0.07, 0.01), vec3(1.0, 0.36, 0.05), smoothstep(0.1, 0.55, heat));
  fire = mix(fire, vec3(1.0, 0.72, 0.28), smoothstep(0.62, 0.95, heat));
  diffuseColor.rgb = fire;
  diffuseColor.a *= body * (0.35 + 0.65 * heat);
}`);
  };
  material.customProgramCacheKey = () => "arrow-fire-" + heat;
}

// --- The volley ----------------------------------------------------------

export async function arrowVolley(o: VolleyOptions): Promise<boolean> {
  const { scene, tweens, fx, source, target } = o;
  const floor = o.floor ?? 0;
  const total = volleyTime(source, target);
  const count = PLAN.length;

  const group = new T.Group();
  group.name = "Arrow volley";
  const arrowGeo = arrowGeometry(), headGeo = headGeometry(), flameGeo = flameGeometry();
  const dropGeo = new T.SphereGeometry(1, 6, 5);
  const wood = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0, side: T.DoubleSide, transparent: true });
  const steel = new T.MeshStandardMaterial({ color: 0x8d9096, metalness: 0.85, roughness: 0.34, emissive: 0x6a2306, transparent: true });
  const flameTime = { value: 0 };
  const fire = new T.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, blending: T.AdditiveBlending,
    depthWrite: false, side: T.DoubleSide, opacity: 0.85 });
  const core = fire.clone();
  core.opacity = 0.7;
  burnLikeFire(fire, flameTime, 0.75);
  burnLikeFire(core, flameTime, 1);
  const blood = new T.MeshStandardMaterial({ color: o.gore ?? 0x5c0509, roughness: 0.22, metalness: 0.05 });
  const sparkMap = sparkTexture();
  const emberMat = new T.PointsMaterial({ size: 0.045, map: sparkMap, vertexColors: true, transparent: true,
    depthWrite: false, blending: T.AdditiveBlending, toneMapped: false });
  for (const m of [fire, core]) m.forceSinglePass = true;

  const arrows = new T.InstancedMesh(arrowGeo, wood, count);
  const heads = new T.InstancedMesh(headGeo, steel, count);
  const flames = new T.InstancedMesh(flameGeo, fire, count);
  const cores = new T.InstancedMesh(flameGeo, core, count);
  const drops = new T.InstancedMesh(dropGeo, blood, DROPS);
  arrows.name = "Volley arrows";
  const perArrow = [arrows, heads, flames, cores], instanced = [...perArrow, drops];
  for (const mesh of instanced) {
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  }
  flames.renderOrder = cores.renderOrder = 3;

  // Embers: a ring buffer of additive sparks that cool from gold to nothing.
  const emberPos = new Float32Array(EMBERS * 3), emberCol = new Float32Array(EMBERS * 3);
  const emberVel = new Float32Array(EMBERS * 3), emberAge = new Float32Array(EMBERS).fill(1), emberLife = new Float32Array(EMBERS).fill(1);
  const emberGeo = new T.BufferGeometry();
  emberGeo.setAttribute("position", new T.BufferAttribute(emberPos, 3).setUsage(T.DynamicDrawUsage));
  emberGeo.setAttribute("color", new T.BufferAttribute(emberCol, 3).setUsage(T.DynamicDrawUsage));
  const embers = new T.Points(emberGeo, emberMat);
  embers.frustumCulled = false;
  let emberCursor = 0;
  const emit = (at: T.Vector3, vx: number, vy: number, vz: number, life: number) => {
    const i = emberCursor;
    emberCursor = (emberCursor + 1) % EMBERS;
    emberPos[i * 3] = at.x; emberPos[i * 3 + 1] = at.y; emberPos[i * 3 + 2] = at.z;
    emberVel[i * 3] = vx; emberVel[i * 3 + 1] = vy; emberVel[i * 3 + 2] = vz;
    emberAge[i] = 0;
    emberLife[i] = life;
  };

  // Blood: glossy drops that arc, hit the stone and flatten into beads.
  const dropPos = new Float32Array(DROPS * 3), dropVel = new Float32Array(DROPS * 3);
  const dropAge = new Float32Array(DROPS).fill(9), dropSize = new Float32Array(DROPS);
  let dropCursor = 0;
  const bleed = (at: T.Vector3, dir: T.Vector3, n: number, speed: number) => {
    for (let k = 0; k < n; k++) {
      const i = dropCursor;
      dropCursor = (dropCursor + 1) % DROPS;
      const v = speed * random.range(0.45, 1.1);
      dropPos[i * 3] = at.x; dropPos[i * 3 + 1] = at.y; dropPos[i * 3 + 2] = at.z;
      dropVel[i * 3] = dir.x * v + random.signed(0.55);
      dropVel[i * 3 + 1] = dir.y * v + random.range(0.2, 1.1);
      dropVel[i * 3 + 2] = dir.z * v + random.signed(0.55);
      dropAge[i] = 0;
      dropSize[i] = random.range(0.007, 0.016);
    }
  };

  group.add(arrows, heads, flames, cores, drops, embers);

  // Aim points: short-left, wide-right, the thigh, long-right, the chest.
  const ground = new T.Vector3(target.x, floor, target.z);
  const ahead = target.clone().sub(source).setY(0);
  if (ahead.lengthSq() < 1e-6) ahead.set(0, 0, 1);
  ahead.normalize();
  const side = new T.Vector3().crossVectors(up, ahead);
  const jitter = () => random.signed(0.05);
  const floorSpots = [
    ground.clone().addScaledVector(ahead, -0.36 + jitter()).addScaledVector(side, 0.24 + jitter()),
    ground.clone().addScaledVector(ahead, -0.1 + jitter()).addScaledVector(side, -0.42 + jitter()),
    ground.clone().addScaledVector(ahead, 0.32 + jitter()).addScaledVector(side, 0.3 + jitter()),
  ];
  const thigh = target.clone().addScaledVector(up, -0.26).addScaledVector(side, -0.07).addScaledVector(ahead, -0.05);
  const chest = target.clone().addScaledVector(ahead, -0.04);
  let floorIndex = 0;
  const shots: Shot[] = PLAN.map(([kind, loose, landing]) => {
    const to = kind === "kill" ? chest : kind === "body" ? thigh : floorSpots[floorIndex++];
    const land = Math.max(loose + 0.14, landing * total);
    const flight = land - loose;
    return {
      kind, from: source.clone(), to: to.clone(), span: to.clone().sub(source), loose, land,
      // Even the quick ones drop in steeply enough to stand in the stone rather than skid along it.
      lift: Math.max(LOFT * (flight / total) ** 2, kind === "floor" ? 0.6 : 0.4),
      depth: kind === "floor" ? 0.09 : kind === "body" ? 0.06 : 0.05,
      released: false, stuck: false, out: false, frame: new T.Matrix4(), bone: null,
      burn: random.range(1.2, 1.9), phase: random.range(0, 40), nextSmoke: 0, embers: 0,
      world: new T.Matrix4(), tip: new T.Vector3(), axis: new T.Vector3(0, 1, 0),
    };
  });

  // Scratch, reused every frame.
  const tangent = new T.Vector3(), point = new T.Vector3(), flameAxis = new T.Vector3(), scale = new T.Vector3();
  const quat = new T.Quaternion(), turn = new T.Quaternion();
  const pin = new T.Matrix4(), wobble = new T.Matrix4(), hidden = new T.Matrix4().makeScale(0, 0, 0), inverse = new T.Matrix4();
  const pathAt = (shot: Shot, t: number, out: T.Vector3) =>
    out.copy(shot.from).addScaledVector(shot.span, t).addScaledVector(up, 4 * shot.lift * t * (1 - t));
  const tangentAt = (shot: Shot, t: number, out: T.Vector3) =>
    out.copy(shot.span).addScaledVector(up, 4 * shot.lift * (1 - 2 * t)).normalize();

  /** The figure is gone (hidden, or off the scene): what rides it goes too. */
  const gone = (node: T.Object3D) => {
    let n: T.Object3D | null = node;
    while (n) {
      if (!n.visible) return true;
      if (n === scene) return false;
      n = n.parent;
    }
    return true;
  };

  const nearestBone = (at: T.Vector3): T.Object3D | null => {
    if (!o.body) return null;
    let best: T.Object3D = o.body, bestDistance = Infinity;
    o.body.updateWorldMatrix(true, true);
    o.body.traverse(node => {
      if (!(node as T.Bone).isBone) return;
      const d = node.getWorldPosition(point).distanceToSquared(at);
      if (d < bestDistance) { bestDistance = d; best = node; }
    });
    return best;
  };

  const stick = (shot: Shot) => {
    shot.stuck = true;
    tangentAt(shot, 1, tangent);
    quat.setFromUnitVectors(up, tangent);
    shot.frame.compose(shot.to, quat, scale.set(1, 1, 1));
    const at = shot.to;
    if (shot.kind === "floor") {
      fx.spawnBurst(at, 0xffb050, 9, { speed: 1.7, life: 0.32, radius: 0.02, size: 0.045, gravity: 7 });
      fx.spawnBurst(at, 0x9c8a6a, 6, { speed: 1.1, life: 0.5, radius: 0.03, size: 0.04, gravity: 8 });
      fx.spawnSmoke(at, { count: 2, radius: 0.06, scale: 0.16, growth: 2.2, life: 0.75, speed: 0.4, rise: 0.25, color: 0x8b8175, opacity: 0.45 });
      o.onHit?.(at, "floor");
    } else {
      // Entry spurt back toward the bow; the killing shot also blows out the back.
      point.copy(tangent).negate();
      bleed(at, point, shot.kind === "kill" ? 5 : 8, 0.7);
      if (shot.kind === "kill") bleed(point.copy(at).addScaledVector(tangent, 0.16), tangent, 14, 2.2);
      fx.spawnBurst(at, 0xff8a2a, 7, { speed: 1.2, life: 0.3, radius: 0.03, size: 0.05 });
      if (shot.kind === "body") o.onHit?.(at, "body");
      shot.bone = nearestBone(at);
      if (shot.bone) {
        shot.bone.updateWorldMatrix(true, false);
        shot.frame.premultiply(inverse.copy(shot.bone.matrixWorld).invert());
      }
    }
    for (let k = 0; k < 8; k++) emit(at, random.signed(0.9), random.range(0.3, 1.4), random.signed(0.9), random.range(0.3, 0.6));
  };

  // Places shot `i` for simulated second `s`; returns false once it is out.
  const place = (shot: Shot, i: number, s: number, dt: number) => {
    if (!shot.released || shot.out) return false;
    let burning: number;
    if (!shot.stuck) {
      const t = T.MathUtils.clamp((s - shot.loose) / (shot.land - shot.loose), 0, 1);
      pathAt(shot, t, shot.tip);
      tangentAt(shot, t, tangent);
      quat.setFromUnitVectors(up, tangent);
      shot.world.compose(shot.tip, quat, scale.set(1, 1, 1));
      shot.axis.copy(tangent);
      // In flight the fire streams back off the bundle.
      flameAxis.copy(tangent).negate().addScaledVector(up, 0.3).normalize();
      burning = 1;
    } else {
      const age = s - shot.land;
      if (shot.bone) {
        if (gone(shot.bone)) {
          shot.out = true;
          fx.spawnSmoke(shot.tip, { count: 1, scale: 0.14, life: 0.5, rise: 0.4, color: 0x4a4038, opacity: 0.4 });
          return false;
        }
        shot.bone.updateWorldMatrix(true, false);
        shot.world.multiplyMatrices(shot.bone.matrixWorld, shot.frame);
      } else shot.world.copy(shot.frame);
      // Driven in: the killing shot punches on through the chest.
      const drive = shot.depth + (shot.kind === "kill" ? 0.13 * Ease.outCubic(Math.min(1, age / 0.08)) : 0);
      pin.makeTranslation(0, drive, 0);
      // The shaft quivers about the wound, dying away.
      const quiver = (shot.kind === "floor" ? 0.11 : 0.07) * Math.exp(-6.5 * age) * Math.sin(58 * age);
      wobble.makeRotationX(quiver);
      shot.world.multiply(pin).multiply(wobble);
      shot.tip.setFromMatrixPosition(shot.world);
      shot.axis.set(0, 1, 0).transformDirection(shot.world);
      // Stuck, the flame stands up and sways; it flares on the hit, then gutters out.
      flameAxis.set(0.12 * Math.sin(7 * age + shot.phase), 1, 0.12 * Math.cos(5.3 * age + shot.phase)).normalize();
      burning = (1 + 0.5 * Math.exp(-14 * age)) * (1 - smoothstep(age, shot.burn * 0.5, shot.burn));
    }
    arrows.setMatrixAt(i, shot.world);
    heads.setMatrixAt(i, shot.world);

    // The fire sits on the tow bundle.
    point.set(0, BUNDLE, 0).applyMatrix4(shot.world);
    const flicker = 1 + 0.18 * Math.sin(41 * s + shot.phase) + 0.1 * Math.sin(67 * s + 2 * shot.phase);
    const length = (shot.stuck ? 0.24 : 0.32) * burning * flicker, width = 0.09 * Math.sqrt(Math.max(0, burning));
    if (length > 0.004) {
      turn.setFromUnitVectors(up, flameAxis);
      flames.setMatrixAt(i, pin.compose(point.addScaledVector(flameAxis, -0.04), turn, scale.set(width, length, width)));
      cores.setMatrixAt(i, pin.compose(point, turn, scale.set(width * 0.6, length * 0.6, width * 0.6)));
    } else {
      flames.setMatrixAt(i, hidden);
      cores.setMatrixAt(i, hidden);
    }

    // Embers off the flame, and a thread of smoke.
    if (burning > 0.05) {
      shot.embers += dt * (shot.stuck ? 14 : 70) * burning;
      while (shot.embers >= 1) {
        shot.embers -= 1;
        point.set(0, BUNDLE, 0).applyMatrix4(shot.world);
        if (shot.stuck) emit(point, random.signed(0.15), random.range(0.3, 0.8), random.signed(0.15), random.range(0.4, 0.9));
        else emit(point, -shot.axis.x * 0.9 + random.signed(0.25), -shot.axis.y * 0.9 + random.range(0, 0.4), -shot.axis.z * 0.9 + random.signed(0.25), random.range(0.2, 0.42));
      }
      if (s >= shot.nextSmoke) {
        shot.nextSmoke = s + (shot.stuck ? 0.16 : 0.05);
        point.set(0, BUNDLE - 0.04, 0).applyMatrix4(shot.world);
        fx.spawnSmoke(point, { count: 1, radius: 0.02, scale: shot.stuck ? 0.13 : 0.1, growth: 2.4, life: shot.stuck ? 0.9 : 0.45,
          speed: 0.1, rise: 0.5, color: 0x221c18, opacity: 0.55 * Math.min(1, burning) });
      }
    }
    return true;
  };

  const updateEmbers = (dt: number) => {
    for (let i = 0; i < EMBERS; i++) {
      const life = emberLife[i], age = (emberAge[i] += dt);
      const k = i * 3;
      if (age >= life) { emberCol[k] = emberCol[k + 1] = emberCol[k + 2] = 0; continue; }
      const drag = Math.exp(-2.2 * dt);
      emberVel[k] *= drag; emberVel[k + 2] *= drag;
      emberVel[k + 1] = emberVel[k + 1] * drag + 0.9 * dt;
      emberPos[k] += emberVel[k] * dt; emberPos[k + 1] += emberVel[k + 1] * dt; emberPos[k + 2] += emberVel[k + 2] * dt;
      const heat = 1 - age / life;
      emberCol[k] = Math.sqrt(heat); emberCol[k + 1] = 0.62 * heat * heat; emberCol[k + 2] = 0.18 * heat ** 4;
    }
    emberGeo.attributes.position.needsUpdate = true;
    emberGeo.attributes.color.needsUpdate = true;
  };

  const updateDrops = (dt: number) => {
    for (let i = 0; i < DROPS; i++) {
      const age = (dropAge[i] += dt), k = i * 3, size = dropSize[i];
      if (age > 1.6) { drops.setMatrixAt(i, hidden); continue; }
      point.set(dropPos[k], dropPos[k + 1], dropPos[k + 2]);
      if (point.y > floor + 0.004) {
        dropVel[k + 1] -= 9.8 * dt;
        point.x += dropVel[k] * dt; point.y = Math.max(floor + 0.003, point.y + dropVel[k + 1] * dt); point.z += dropVel[k + 2] * dt;
        dropPos[k] = point.x; dropPos[k + 1] = point.y; dropPos[k + 2] = point.z;
        tangent.set(dropVel[k], dropVel[k + 1], dropVel[k + 2]);
        const speed = tangent.length();
        quat.setFromUnitVectors(up, speed > 1e-4 ? tangent.divideScalar(speed) : up);
        scale.set(size, size * (1 + 0.12 * speed), size);
      } else {
        // A bead on the stone, shrinking as it soaks in.
        const left = 1 - smoothstep(age, 1.1, 1.6);
        quat.identity();
        scale.set(size * 1.7 * left, size * 0.3 * left, size * 1.7 * left);
      }
      drops.setMatrixAt(i, pin.compose(point, quat, scale));
    }
  };

  for (let i = 0; i < DROPS; i++) drops.setMatrixAt(i, hidden);
  for (let i = 0; i < count; i++) for (const mesh of perArrow) mesh.setMatrixAt(i, hidden);
  scene.add(group);

  let killed = false, last = 0;
  let report: (hit: boolean) => void = () => undefined;
  const strike = new Promise<boolean>(resolve => { report = resolve; });
  const run = (async () => {
    try {
      const span = total + LINGER;
      await tweens.to({ duration: span, easing: Ease.linear, onUpdate: u => {
        const s = u * span, dt = Math.max(0, s - last);
        flameTime.value = s;
        last = s;
        for (let i = 0; i < count; i++) {
          const shot = shots[i];
          if (!shot.released && s >= shot.loose) {
            shot.released = true;
            o.onLoose?.(shot.from, i, shot.land - shot.loose);
          }
          if (shot.released && !shot.stuck && s >= shot.land) stick(shot);
          if (!place(shot, i, s, dt)) for (const mesh of perArrow) mesh.setMatrixAt(i, hidden);
        }
        updateEmbers(dt);
        updateDrops(dt);
        for (const mesh of instanced) mesh.instanceMatrix.needsUpdate = true;
        // The spent shafts fade out together at the end.
        const fade = 1 - smoothstep(s, span - FADE, span);
        wood.opacity = steel.opacity = fade;
        steel.emissiveIntensity = 0.25 + 0.75 * Math.max(0, 1 - Math.max(0, s - total) / 1.2);
        if (!killed && s >= total) {
          killed = true;
          report(true);
        }
      } });
    } finally {
      report(killed);
      scene.remove(group);
      for (const mesh of instanced) mesh.dispose();
      for (const g of [arrowGeo, headGeo, flameGeo, dropGeo, emberGeo]) g.dispose();
      for (const m of [wood, steel, fire, core, blood, emberMat]) m.dispose();
      sparkMap.dispose();
    }
  })();
  void run;
  return strike;
}
