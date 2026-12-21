import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * A Templar's passing (finishArmyDeath), after the kneel. The body withers: its
 * cloth, skin and plate darken and dull, then rot away in ragged patches with
 * an ash-grey edge (the figure's own burn-away, PieceView.setDissolve), shedding
 * dark flakes, and a skeleton shows through in the same kneeling pose. The
 * skeleton is a skinned mesh bound to the figure's bones, so it kneels exactly
 * as the body did. Then the skull drops off and rolls on the stone, the bones
 * crumble from the top down into chips and grey-brown dust that pours onto the
 * tile with a small puff, the skull crumbles where it lies, and a low ash pile
 * is left that settles and fades away.
 *
 * Everything runs on the death's own timeline: each tick gets t in 0..1.25
 * (finishArmyDeath steps u*1.25 over TEMPLAR_DEATH seconds), so it follows the
 * replay speed and hit-stop; motion is a function of t, never integrated.
 * Distances are board units and the root sits on the tile surface.
 */
type Tick = (time: number) => void;

/** The figure's burn-away uniforms (PieceView.dissolveUniforms). */
export interface BodyDissolve {
  uDissolve: { value: number };
  uDissolveEdge: { value: number };
  uDissolveScale: { value: number };
  uDissolveSpan: { value: T.Vector2 };
  uDissolveEmber: { value: T.Color };
}

/** Seconds the Templar death takes after the kneel (the others take 1.25, WIZARD_DEATH 1.9). */
export const TEMPLAR_DEATH = 2.4;
/**
 * Where the flesh rots away, on the 0..1.25 death timeline (finishArmyDeath
 * ramps setDissolve over it). The rot is patchy rather than a sweep, so the
 * body is gone well before the ramp ends (about 1.2 s in).
 */
export const FLESH_DISSOLVE: readonly [number, number] = [0.13, 0.97];

/** The timeline, in seconds after the kneel. */
const AT = {
  wither: [0, 0.85],
  bones: 0.25,
  flakes: [0.3, 1.25],
  skull: 1.28,
  crumble: [1.36, 1.9],
  skullCrumble: [1.62, 2.02],
  pile: [1.5, 1.95],
  fade: [2.02, 2.38],
} as const;

const ramp = (t: number, a: number, b: number) => T.MathUtils.smoothstep(t, a, b);
const hash = (i: number, salt = 0) => {
  const s = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return s - Math.floor(s);
};
const linear = (hex: number) => new T.Color(hex);

/** Aged, yellowed bone, its darker joint ends, the brown staining, the dark of the sockets, and teeth. */
const BONE = 0x9c8f72, JOINT = 0x6b5c43, BONE_DARK = 0x3a3023, SOCKET = 0x0e0a07, TEETH = 0xa89c7e;
/** What the flesh dries to, as a multiplier on its own colour: grey-brown, then leathery dark brown. */
const DRY = new T.Color().setRGB(0.62, 0.5, 0.38, T.LinearSRGBColorSpace);
/** The rot's edge: a faint pale ash added on the dark rim, not a glow. */
const ASH_EDGE = new T.Color(0x211f1c);

const NOISE = `
float bnHash(vec3 p){ return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453123); }
float bnNoise(vec3 p){
  vec3 i=floor(p), f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(
    mix(mix(bnHash(i),bnHash(i+vec3(1,0,0)),f.x),mix(bnHash(i+vec3(0,1,0)),bnHash(i+vec3(1,1,0)),f.x),f.y),
    mix(mix(bnHash(i+vec3(0,0,1)),bnHash(i+vec3(1,0,1)),f.x),mix(bnHash(i+vec3(0,1,1)),bnHash(i+vec3(1,1,1)),f.x),f.y),
    f.z);
}`;

interface Crumble {
  uCrumble: { value: number };
  /** (bottom, top) of the crumble in the mesh's own space. */
  uCrumbleSpan: { value: T.Vector2 };
  uCrumbleScale: { value: number };
}

/**
 * Lit, vertex-coloured bone that crumbles from the top down through a noise
 * field; the crumbling front is stained dark with ash.
 */
function boneMaterial(crumble: Crumble) {
  const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, crumble);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vBoneP;")
      .replace("#include <project_vertex>", "vBoneP = transformed;\n#include <project_vertex>");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
uniform float uCrumble;
uniform vec2 uCrumbleSpan;
uniform float uCrumbleScale;
varying vec3 vBoneP;
${NOISE}`)
      .replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>
float bnAsh = 0.0;
if (uCrumble > 0.001) {
  vec3 bnQ = vBoneP * uCrumbleScale;
  float bnN = bnNoise(bnQ) * 0.6 + bnNoise(bnQ * 2.9 + 7.1) * 0.4;
  float bnH = clamp((vBoneP.y - uCrumbleSpan.x) / max(uCrumbleSpan.y - uCrumbleSpan.x, 0.0001), 0.0, 1.0);
  float bnM = bnH * 0.7 + bnN * 0.3;
  float bnCut = 1.15 - 1.3 * uCrumble;
  if (bnM > bnCut) discard;
  bnAsh = 1.0 - smoothstep(0.0, 0.1, bnCut - bnM);
}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.045, 0.04), bnAsh * 0.85);`);
  };
  material.customProgramCacheKey = () => "templar-bone";
  return material;
}

function crumbleUniforms(bottom: number, top: number, scale: number): Crumble {
  return {
    uCrumble: { value: 0 },
    uCrumbleSpan: { value: new T.Vector2(bottom, top) },
    uCrumbleScale: { value: scale },
  };
}

interface Sample { p: T.Vector3; bone: number }

/**
 * Builds bone pieces in the figure's bind space, each weighted to one bone
 * (or blended between two), with aged-bone vertex colours.
 */
class Ossuary {
  parts: T.BufferGeometry[] = [];
  samples: Sample[] = [];
  private serial = 0;
  constructor(readonly k: number) {}

  private push(geometry: T.BufferGeometry, bone: number, hex: number, other = bone, blend = 0) {
    geometry.deleteAttribute("uv");
    const position = geometry.attributes.position;
    const count = position.count;
    const color = new Float32Array(count * 3), index = new Uint16Array(count * 4), weight = new Float32Array(count * 4);
    const base = linear(hex), stain = linear(BONE_DARK), c = new T.Color();
    const dark = hex === SOCKET, part = this.serial++;
    for (let i = 0; i < count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      const n = hash(x * 311.7 + y * 173.3 + z * 271.9, part);
      const grime = dark ? 0 : hash(x * 97.1 + y * 211.9 + z * 53.7, part + 7) ** 2.2 * 0.7;
      c.copy(base).multiplyScalar(0.78 + 0.26 * n).lerp(stain, grime);
      c.toArray(color, i * 3);
      index[i * 4] = bone;
      index[i * 4 + 1] = other;
      weight[i * 4] = 1 - blend;
      weight[i * 4 + 1] = blend;
    }
    geometry.setAttribute("color", new T.BufferAttribute(color, 3));
    geometry.setAttribute("skinIndex", new T.Uint16BufferAttribute(index, 4));
    geometry.setAttribute("skinWeight", new T.Float32BufferAttribute(weight, 4));
    this.parts.push(geometry);
  }

  /** A shaft from a to b, tapering r0 to r1. */
  rod(a: T.Vector3, b: T.Vector3, r0: number, r1: number, bone: number, hex = BONE, radial = 6, other = bone, blend = 0) {
    const axis = b.clone().sub(a);
    const length = Math.max(axis.length(), 1e-4);
    const geometry = new T.CylinderGeometry(r1 * this.k, r0 * this.k, length, radial, 1);
    geometry.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), axis.normalize()));
    geometry.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    this.push(geometry, bone, hex, other, blend);
    for (const f of [0.2, 0.5, 0.8]) this.samples.push({ p: a.clone().lerp(b, f), bone });
  }

  /** A rounded lump: a sphere of radius r, scaled per axis and turned by q. */
  knob(c: T.Vector3, r: number, scale: [number, number, number], bone: number, hex = JOINT, q?: T.Quaternion,
    other = bone, blend = 0) {
    const geometry = new T.SphereGeometry(r * this.k, 8, 6);
    geometry.scale(...scale);
    if (q) geometry.applyQuaternion(q);
    geometry.translate(c.x, c.y, c.z);
    this.push(geometry, bone, hex, other, blend);
    if (hex !== SOCKET) this.samples.push({ p: c.clone(), bone });
  }

  /** A curved bone (a rib) through the given points. */
  tube(points: T.Vector3[], r: number, bone: number) {
    const curve = new T.CatmullRomCurve3(points);
    this.push(new T.TubeGeometry(curve, 12, r * this.k, 4, false), bone, BONE);
    for (const f of [0.15, 0.5, 0.85]) this.samples.push({ p: curve.getPoint(f), bone });
  }

  /** A ring of bone (the pelvic inlet), tilted forward by tilt. */
  ring(c: T.Vector3, radius: number, tilt: number, bone: number) {
    const geometry = new T.TorusGeometry(radius * this.k, 0.011 * this.k, 5, 14);
    geometry.rotateX(Math.PI / 2 - tilt);
    geometry.translate(c.x, c.y, c.z);
    this.push(geometry, bone, BONE);
  }

  /** The jaw: a U of bone opening backward. */
  jaw(c: T.Vector3, bone: number) {
    const geometry = new T.TorusGeometry(0.031 * this.k, 0.0075 * this.k, 5, 10, Math.PI);
    geometry.rotateX(Math.PI / 2);
    geometry.translate(c.x, c.y, c.z);
    this.push(geometry, bone, BONE);
  }

  build() {
    const merged = mergeGeometries(this.parts, false);
    for (const part of this.parts) part.dispose();
    this.parts = [];
    return merged;
  }
}

/** Where the rig's joints sit in its bind pose, by bone name. */
function bindJoints(skeleton: T.Skeleton) {
  const joints = new Map<string, { at: T.Vector3; index: number }>();
  const m = new T.Matrix4();
  skeleton.bones.forEach((bone, index) => {
    joints.set(bone.name, { at: new T.Vector3().setFromMatrixPosition(m.copy(skeleton.boneInverses[index]).invert()), index });
  });
  return joints;
}

/**
 * The skeleton (skinned, everything below the skull) and the skull (built in
 * the same bind space, carried on the Head bone until it falls), sized from the
 * rig's own joints so every rank fits inside its body.
 */
function buildSkeleton(skeleton: T.Skeleton) {
  const J = bindJoints(skeleton);
  const need = ["Hips", "Torso", "Head", "ArmL", "ArmR", "ElbowL", "ElbowR", "BootL", "BootR", "KneeL", "KneeR", "FootL", "FootR"];
  if (need.some((name) => !J.has(name))) return null;
  const at = (name: string) => J.get(name)!.at.clone();
  const id = (name: string) => J.get(name)!.index;
  const V = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
  const head = at("Head"), torso = at("Torso");
  // The pawn's rig is the reference: its neck sits at 1.084.
  const k = T.MathUtils.clamp(head.y / 1.084, 0.7, 1.4);
  const body = new Ossuary(k), skull = new Ossuary(k);
  const hips = id("Hips"), chest = id("Torso"), crown = id("Head");
  const hipY = (at("BootL").y + at("BootR").y) / 2;
  const shoulderY = (at("ArmL").y + at("ArmR").y) / 2;
  const X = (x: number, y: number, z: number) => V(x * k, y * k, z * k);

  // Pelvis: the two iliac blades, the sacrum, the ring of the inlet and the sit bones.
  for (const s of [1, -1]) {
    body.knob(V(s * 0.068 * k, hipY + 0.055 * k, -0.012 * k), 0.04, [0.8, 0.85, 0.36], hips,
      BONE, new T.Quaternion().setFromEuler(new T.Euler(0.25, s * 0.55, s * 0.2)));
    body.knob(V(s * 0.038 * k, hipY - 0.035 * k, 0.005 * k), 0.014, [1, 1.3, 1], hips, BONE);
  }
  body.knob(V(0, hipY + 0.035 * k, -0.045 * k), 0.025, [1, 1.35, 0.55], hips, BONE);
  body.ring(V(0, hipY + 0.005 * k, 0.004 * k), 0.046, 0.55, hips);

  // Legs.
  for (const [side, s] of [["L", 1], ["R", -1]] as const) {
    const boot = id("Boot" + side), knee = id("Knee" + side), foot = id("Foot" + side);
    const B = at("Boot" + side), K = at("Knee" + side), F = at("Foot" + side);
    const ball = B.clone().add(X(-s * 0.026, 0.012, 0));
    body.knob(ball, 0.024, [1, 1, 1], boot);
    body.rod(ball, B.clone().add(X(s * 0.006, -0.03, 0)), 0.014, 0.016, boot);
    body.knob(B.clone().add(X(s * 0.01, -0.012, -0.005)), 0.02, [1, 1.2, 1], boot);
    body.rod(B.clone().add(X(s * 0.008, -0.025, 0)), K.clone().add(X(0, 0.025, 0)), 0.013, 0.014, boot);
    body.knob(K.clone().add(X(0, 0.014, 0)), 0.026, [1.15, 0.8, 1], boot);
    body.knob(K.clone().add(X(0, 0.006, 0.03)), 0.015, [1, 1.25, 0.6], knee);
    body.knob(K.clone().add(X(0, -0.018, 0)), 0.024, [1.15, 0.7, 1], knee);
    body.rod(K.clone().add(X(0, -0.02, 0.004)), F.clone().add(X(0, 0.022, 0)), 0.015, 0.011, knee);
    body.rod(K.clone().add(X(s * 0.022, -0.03, -0.01)), F.clone().add(X(s * 0.022, 0.016, -0.004)), 0.0075, 0.007, knee);
    body.knob(F.clone(), 0.018, [1.2, 1, 1], foot);
    // Foot: heel, the arch of the metatarsals and short toes.
    const sole = Math.max(0.012, F.y * 0.15);
    body.knob(V(F.x, sole + 0.012 * k, F.z - 0.03 * k), 0.02, [1, 1, 1.4], foot);
    for (let j = 0; j < 4; j++) {
      const off = s * (0.018 - 0.013 * j) * k;
      const root = V(F.x + off * 0.5, F.y - 0.012 * k, F.z + 0.012 * k);
      const ball = V(F.x + off, sole + 0.004 * k, F.z + 0.105 * k);
      body.rod(root, ball, 0.0075, 0.006, foot);
      body.rod(ball, ball.clone().add(X(off / k * 0.15, -0.002, 0.035)), 0.005, 0.004, foot);
    }
  }

  // Spine: an S of vertebrae from the sacrum up to the skull, lumbar forward,
  // thorax back, neck forward again.
  const spineTop = head.y + 0.012 * k, spineBottom = hipY + 0.075 * k;
  const backZ = (f: number) => (-0.028 - 0.03 * Math.sin(Math.PI * T.MathUtils.clamp((f - 0.18) / 0.62, 0, 1))
    + 0.018 * T.MathUtils.smoothstep(f, 0.78, 1)) * k;
  const vertebrae = 17;
  for (let i = 0; i < vertebrae; i++) {
    const f = i / (vertebrae - 1);
    const y = T.MathUtils.lerp(spineBottom, spineTop, f);
    const z = backZ(f);
    const size = (f < 0.3 ? 0.016 : f < 0.78 ? 0.013 : 0.0095);
    const neck = T.MathUtils.smoothstep(y, shoulderY, head.y);
    body.knob(V(0, y, z), size, [1.25, 0.62, 1], chest, BONE, undefined, crown, neck);
    body.rod(V(0, y, z - size * 0.7 * k), V(0, y - 0.012 * k, z - size * 1.9 * k), 0.006, 0.004, chest, BONE, 4, crown, neck);
  }

  // Ribcage: a barrel narrow at the top, widest low down, the ribs sloping down
  // to the front; the lowest pairs float short of the breastbone.
  const ribTop = shoulderY - 0.035 * k, ribBottom = Math.max(torso.y + 0.09 * k, hipY + 0.17 * k);
  const centreZ = -0.004 * k;
  const pairs = 9;
  for (let i = 0; i < pairs; i++) {
    const f = i / (pairs - 1);
    const y0 = T.MathUtils.lerp(ribTop, ribBottom + 0.035 * k, f);
    const w = (0.046 + 0.054 * Math.sin(Math.PI * (0.1 + 0.75 * f))) * k;
    const d = w * 0.78;
    const end = f > 0.8 ? 0.45 : Math.PI / 2 - 0.42;
    for (const s of [1, -1]) {
      const points: T.Vector3[] = [];
      const start = -Math.PI / 2 - 0.12;
      for (let j = 0; j <= 6; j++) {
        const a = T.MathUtils.lerp(start, end, j / 6);
        const slope = (0.055 + 0.02 * f) * k * (j / 6);
        points.push(V(s * (0.012 * k + w * Math.cos(a)), y0 - slope, centreZ + d * Math.sin(a)));
      }
      body.tube(points, 0.0062, chest);
    }
  }
  const front = centreZ + 0.084 * k;
  body.rod(V(0, ribTop - 0.012 * k, front - 0.018 * k), V(0, ribBottom + 0.05 * k, front + 0.006 * k), 0.012, 0.009, chest, BONE, 4);
  // Collarbones and shoulder blades.
  const shoulder = (side: "L" | "R", s: number) => {
    const A = at("Arm" + side);
    return V(s * Math.min(Math.abs(A.x), 0.19 * k), A.y, A.z);
  };
  for (const [side, s] of [["L", 1], ["R", -1]] as const) {
    const S = shoulder(side, s);
    body.rod(V(s * 0.016 * k, ribTop + 0.004 * k, front - 0.022 * k), S.clone().add(X(-s * 0.012, 0.012, 0.012)), 0.0085, 0.0075, chest);
    body.knob(V(s * 0.068 * k, ribTop - 0.045 * k, centreZ - 0.07 * k), 0.048, [0.85, 1.05, 0.16], chest, BONE,
      new T.Quaternion().setFromEuler(new T.Euler(0.15, s * 0.35, 0)));
  }

  // Arms.
  for (const [side, s] of [["L", 1], ["R", -1]] as const) {
    const arm = id("Arm" + side), elbow = id("Elbow" + side);
    const S = shoulder(side, s);
    const E0 = at("Elbow" + side);
    const E = V(s * Math.min(Math.abs(E0.x), 0.23 * k), E0.y, E0.z);
    const grip = side === "L" && J.has("ElbowGrip") ? J.get("ElbowGrip")! : null;
    // The sword hand closes round the grip; the other hand mirrors it.
    const G = grip ? grip.at.clone() : E.clone().add(X(s * 0.038, -0.112, 0.152));
    const hand = grip ? grip.index : elbow;
    body.knob(S, 0.026, [1, 1, 1], arm);
    body.rod(S.clone().add(X(0, -0.015, 0)), E.clone().add(X(0, 0.016, 0)), 0.012, 0.011, arm);
    body.knob(E.clone().add(X(0, 0.006, 0)), 0.02, [1.3, 0.8, 1], arm);
    const W = E.clone().lerp(G, 0.78);
    body.rod(E.clone().add(X(s * 0.008, -0.004, 0)), W.clone().add(X(s * 0.008, 0, 0)), 0.009, 0.01, elbow);
    body.rod(E.clone().add(X(-s * 0.008, -0.004, -0.006)), W.clone().add(X(-s * 0.007, 0, 0)), 0.01, 0.007, elbow);
    // Hand: wrist, metacarpals, fingers curled round, thumb.
    const a = G.clone().sub(E).normalize();
    const across = V(s, 0, 0).addScaledVector(a, -a.x * s).normalize();
    const palm = new T.Vector3().crossVectors(a, across).normalize();
    body.knob(W, 0.016, [1.2, 1, 1], hand);
    for (let j = 0; j < 4; j++) {
      const spread = (-0.016 + 0.011 * j) * k;
      const base = W.clone().addScaledVector(across, spread * 0.7);
      const knuckle = W.clone().addScaledVector(a, 0.055 * k).addScaledVector(across, spread);
      body.rod(base, knuckle, 0.0055, 0.005, hand, BONE, 4);
      const bend1 = a.clone().multiplyScalar(Math.cos(0.7)).addScaledVector(palm, -Math.sin(0.7));
      const mid = knuckle.clone().addScaledVector(bend1, 0.03 * k);
      body.rod(knuckle, mid, 0.0048, 0.0042, hand, BONE, 4);
      const bend2 = a.clone().multiplyScalar(Math.cos(1.6)).addScaledVector(palm, -Math.sin(1.6));
      body.rod(mid, mid.clone().addScaledVector(bend2, 0.022 * k), 0.0042, 0.0035, hand, BONE, 4);
    }
    const thumbRoot = W.clone().addScaledVector(across, -0.016 * k);
    const thumbMid = thumbRoot.clone().addScaledVector(a, 0.03 * k).addScaledVector(across, -0.012 * k).addScaledVector(palm, -0.01 * k);
    body.rod(thumbRoot, thumbMid, 0.0058, 0.005, hand, BONE, 4);
    body.rod(thumbMid, thumbMid.clone().addScaledVector(a, 0.022 * k).addScaledVector(palm, -0.014 * k), 0.0048, 0.0038, hand, BONE, 4);
  }

  // Skull: cranium, face, brow, cheekbones, the dark of the eye sockets and
  // nose, teeth and jaw.
  const c = head.clone().add(X(0, 0.088, 0.012));
  skull.knob(c.clone().add(X(0, 0.016, -0.012)), 0.058, [0.9, 0.94, 1.1], crown, BONE);
  skull.knob(c.clone().add(X(0, -0.034, 0.038)), 0.04, [1, 0.95, 0.75], crown, BONE);
  for (const s of [1, -1]) {
    skull.knob(c.clone().add(X(s * 0.035, -0.026, 0.05)), 0.014, [1.25, 0.8, 0.85], crown, BONE);
    skull.knob(c.clone().add(X(s * 0.022, -0.012, 0.068)), 0.0165, [1, 0.88, 0.55], crown, SOCKET);
    skull.rod(c.clone().add(X(s * 0.032, -0.07, 0.028)), c.clone().add(X(s * 0.04, -0.032, 0.004)), 0.0085, 0.008, crown);
  }
  skull.rod(c.clone().add(X(-0.04, 0.007, 0.063)), c.clone().add(X(0.04, 0.007, 0.063)), 0.0085, 0.0085, crown);
  skull.knob(c.clone().add(X(0, -0.041, 0.076)), 0.0095, [0.8, 1.3, 0.5], crown, SOCKET);
  skull.knob(c.clone().add(X(0, -0.058, 0.057)), 0.028, [1.1, 0.6, 0.8], crown, BONE);
  skull.rod(c.clone().add(X(-0.022, -0.066, 0.068)), c.clone().add(X(0.022, -0.066, 0.068)), 0.0068, 0.0068, crown, TEETH);
  skull.rod(c.clone().add(X(-0.02, -0.077, 0.066)), c.clone().add(X(0.02, -0.077, 0.066)), 0.006, 0.006, crown, TEETH);
  skull.jaw(c.clone().add(X(0, -0.083, 0.034)), crown);
  skull.knob(c.clone().add(X(0, -0.086, 0.064)), 0.012, [1.4, 0.8, 0.8], crown, BONE);

  const skullCentre = c.clone().add(X(0, -0.01, 0.01));
  return {
    body: body.build(), skull: skull.build(), samples: body.samples, skullSamples: skull.samples,
    skullCentre, skullBottom: head.y - 0.01 * k, skullTop: head.y + 0.165 * k, skullRadius: 0.075 * k, crown, k,
  };
}

/** Camera-facing soft dust in one draw; the CPU places each mote every tick. */
class Dust {
  readonly mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
  private position: T.BufferAttribute;
  private size: T.BufferAttribute;
  private look: T.BufferAttribute;
  constructor(readonly count: number) {
    const geometry = new T.BufferGeometry();
    const corner = new Float32Array(count * 8), index: number[] = [];
    const quad = [-1, -1, 1, -1, 1, 1, -1, 1];
    for (let i = 0; i < count; i++) {
      // A turned quad per mote, so the soft discs don't line up.
      const a = hash(i, 3) * Math.PI;
      for (let v = 0; v < 4; v++) {
        const x = quad[v * 2], y = quad[v * 2 + 1];
        corner[(i * 4 + v) * 2] = x * Math.cos(a) - y * Math.sin(a);
        corner[(i * 4 + v) * 2 + 1] = x * Math.sin(a) + y * Math.cos(a);
      }
      const b = i * 4;
      index.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    this.position = new T.BufferAttribute(new Float32Array(count * 12), 3).setUsage(T.DynamicDrawUsage);
    this.size = new T.BufferAttribute(new Float32Array(count * 4), 1).setUsage(T.DynamicDrawUsage);
    this.look = new T.BufferAttribute(new Float32Array(count * 16), 4).setUsage(T.DynamicDrawUsage);
    geometry.setAttribute("position", this.position);
    geometry.setAttribute("corner", new T.BufferAttribute(corner, 2));
    geometry.setAttribute("size", this.size);
    geometry.setAttribute("look", this.look);
    geometry.setIndex(index);
    const material = new T.ShaderMaterial({
      transparent: true, depthWrite: false,
      vertexShader: `
        attribute vec2 corner; attribute float size; attribute vec4 look;
        varying vec2 vC; varying vec4 vLook;
        void main(){
          vec4 mv=modelViewMatrix*vec4(position,1.0);
          mv.xy+=corner*size;
          vC=corner; vLook=look;
          gl_Position=projectionMatrix*mv;
        }`,
      fragmentShader: `
        varying vec2 vC; varying vec4 vLook;
        void main(){
          float d=length(vC);
          // Lumpy rather than a clean disc.
          float lump=0.8+0.2*sin(vC.x*7.0+vC.y*5.0)*sin(vC.y*9.0-vC.x*3.0);
          float a=vLook.a*(1.0-smoothstep(0.25,1.0,d/lump));
          if(a<0.003) discard;
          gl_FragColor=vec4(vLook.rgb,a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new T.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.name = "TemplarDust";
  }
  set(i: number, p: T.Vector3, size: number, color: T.Color, alpha: number) {
    for (let v = 0; v < 4; v++) {
      this.position.setXYZ(i * 4 + v, p.x, p.y, p.z);
      this.size.setX(i * 4 + v, alpha > 0.002 ? size : 0);
      this.look.setXYZW(i * 4 + v, color.r, color.g, color.b, alpha);
    }
  }
  flush() {
    this.position.needsUpdate = this.size.needsUpdate = this.look.needsUpdate = true;
  }
}

/** Saved looks of the figure's lit materials, so a cancelled death can give them back. */
interface Saved { material: T.MeshStandardMaterial; color: T.Color; roughness: number; metalness: number; emissive: T.Color }

function figureMaterials(figure: T.Object3D) {
  const saved: Saved[] = [];
  const seen = new Set<T.Material>();
  figure.traverse((node) => {
    const mesh = node as T.Mesh;
    if (!mesh.isMesh) return;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const lit = material as T.MeshStandardMaterial;
      if (seen.has(material) || !lit.isMeshStandardMaterial) continue;
      // Only the figure's own burn-away materials (pieces.ts installDissolve).
      if (!(material.customProgramCacheKey?.() ?? "").startsWith("dissolve-")) continue;
      seen.add(material);
      saved.push({ material: lit, color: lit.color.clone(), roughness: lit.roughness, metalness: lit.metalness, emissive: lit.emissive.clone() });
    }
  });
  return saved;
}

/** Ballistic fall to the floor with a little slide on landing; analytic in dt. */
function fall(out: T.Vector3, p0: T.Vector3, v: T.Vector3, g: number, floor: number, dt: number) {
  const h = Math.max(0, p0.y - floor);
  const land = (v.y + Math.sqrt(v.y * v.y + 2 * g * h)) / g;
  if (dt < land) {
    out.set(p0.x + v.x * dt, p0.y + v.y * dt - 0.5 * g * dt * dt, p0.z + v.z * dt);
    return -1;
  }
  const slide = 0.18 * (1 - Math.exp(-7 * (dt - land)));
  out.set(p0.x + v.x * (land + slide), floor, p0.z + v.z * (land + slide));
  return dt - land;
}

/** Drifting with drag under gravity to a terminal speed, coming to rest on the floor. */
function drift(out: T.Vector3, p0: T.Vector3, v: T.Vector3, g: number, drag: number, floor: number, dt: number) {
  const e = (1 - Math.exp(-drag * dt)) / drag;
  out.set(p0.x + v.x * e, p0.y + (v.y + g / drag) * e - (g / drag) * dt, p0.z + v.z * e);
  if (out.y < floor) out.y = floor;
  return out;
}

/**
 * Builds the decay under `root` and pushes its ticks. With no figure (the
 * effect rehearsal) it builds stand-ins of each part, so every program it uses
 * compiles: the skinned and plain bone, the chips, the dust and the ash pile.
 * Call the returned release when the death ends, finished or cancelled: it
 * takes the skeleton off the figure, frees what it made, and gives the figure
 * back its own colours and burn-away settings.
 */
export function templarDust(root: T.Group, ticks: Tick[], figure?: T.Object3D, dissolve?: BodyDissolve): () => void {
  const owned: Array<{ dispose(): void }> = [];
  const own = <O extends { dispose(): void }>(o: O) => (owned.push(o), o);

  // The rig: the figure's skinned body and its skeleton.
  let livery: T.SkinnedMesh | null = null;
  figure?.traverse((node) => {
    const mesh = node as T.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.skeleton?.bones.some((b) => b.name === "Head")) return;
    if (!livery || mesh.name === "Livery") livery = mesh;
  });
  const rig = livery as T.SkinnedMesh | null;
  const built = rig ? buildSkeleton(rig.skeleton) : null;

  root.updateWorldMatrix(true, false);
  figure?.updateWorldMatrix(true, true);
  const toRoot = root.matrixWorld.clone().invert();

  // --- the skeleton -------------------------------------------------------
  let bones: T.Mesh | null = null;
  let skull: T.Mesh | null = null;
  let crumble: Crumble, skullCrumble: Crumble;
  /** Where each bone sample is now, in the root's space, and its height up the kneeling skeleton (0..1). */
  const points: Array<{ at: T.Vector3; h: number }> = [];
  const skullPoints: T.Vector3[] = [];
  const skullFrame = new T.Matrix4();
  const skullStart = new T.Vector3();
  const skullQuat = new T.Quaternion(), skullScale = new T.Vector3();
  let skullRadius = 0.07;
  const focus = new T.Vector3();
  const lean = new T.Vector3(0, 0, 1);

  if (rig && built) {
    const skeleton = rig.skeleton;
    const world = new T.Matrix4(), toLivery = rig.matrixWorld.clone().invert();
    const placed = (s: Sample) => s.p.clone().applyMatrix4(rig.bindMatrix)
      .applyMatrix4(world.multiplyMatrices(skeleton.bones[s.bone].matrixWorld, skeleton.boneInverses[s.bone]));
    let top = 0;
    const local = built.samples.map((s) => {
      const w = placed(s);
      top = Math.max(top, w.clone().applyMatrix4(toLivery).y);
      return w;
    });
    for (const w of local) {
      const y = w.clone().applyMatrix4(toLivery).y;
      points.push({ at: w.applyMatrix4(toRoot), h: T.MathUtils.clamp(y / Math.max(top, 1e-3), 0, 1) });
    }
    crumble = crumbleUniforms(0, top + 0.02, 22 / built.k);
    const material = own(boneMaterial(crumble));
    const mesh = new T.SkinnedMesh(own(built.body), material);
    mesh.bindMode = rig.bindMode;
    mesh.bind(skeleton, rig.bindMatrix);
    mesh.name = "TemplarBones";
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.visible = false;
    rig.add(mesh);
    bones = mesh;

    // The skull rides the Head bone (bind space to root space) until it falls.
    skullCrumble = crumbleUniforms(built.skullBottom, built.skullTop, 30 / built.k);
    skull = new T.Mesh(own(built.skull), own(boneMaterial(skullCrumble)));
    skull.name = "TemplarSkull";
    skull.matrixAutoUpdate = false;
    skull.frustumCulled = false;
    skull.receiveShadow = true;
    skull.visible = false;
    skullFrame.multiplyMatrices(toRoot, world.multiplyMatrices(skeleton.bones[built.crown].matrixWorld, skeleton.boneInverses[built.crown]))
      .multiply(rig.bindMatrix);
    skull.matrix.copy(skullFrame);
    root.add(skull);
    skullFrame.decompose(skullStart, skullQuat, skullScale);
    skullStart.copy(built.skullCentre).applyMatrix4(skullFrame);
    skullRadius = built.skullRadius * skullScale.x;
    for (const s of built.skullSamples) skullPoints.push(s.p.clone().applyMatrix4(skullFrame).sub(skullStart));

    // The pile gathers under the body; the skull rolls off the way the body leans.
    const low = points.filter((p) => p.h < 0.55);
    for (const p of low) focus.add(p.at);
    focus.divideScalar(Math.max(1, low.length));
    focus.x = T.MathUtils.clamp(focus.x, -0.28, 0.28);
    focus.z = T.MathUtils.clamp(focus.z, -0.28, 0.28);
    lean.set(skullStart.x - focus.x, 0, skullStart.z - focus.z);
    if (lean.lengthSq() < 1e-5) lean.set(0, 0, 1);
    lean.normalize();
  } else {
    // Rehearsal stand-ins: one skinned, one plain bone, both under root.
    crumble = crumbleUniforms(0, 1, 20);
    skullCrumble = crumbleUniforms(0, 1, 20);
    const kit = new Ossuary(1);
    kit.rod(new T.Vector3(), new T.Vector3(0, 0.1, 0), 0.01, 0.01, 0);
    kit.knob(new T.Vector3(), 0.02, [1, 1, 1], 0, SOCKET);
    const geometry = own(kit.build());
    const bone = new T.Bone();
    const skeleton = own(new T.Skeleton([bone]));
    const skinned = new T.SkinnedMesh(geometry, own(boneMaterial(crumble)));
    skinned.add(bone);
    skinned.bind(skeleton);
    skinned.receiveShadow = true;
    skull = new T.Mesh(geometry, own(boneMaterial(skullCrumble)));
    skull.receiveShadow = true;
    for (const mesh of [skinned, skull]) { mesh.frustumCulled = false; root.add(mesh); }
  }
  focus.y = 0;

  // --- chips of bone and ash: one instanced draw --------------------------
  const chipCount = 130, skullChips = 26;
  const chips = new T.InstancedMesh(own(new T.IcosahedronGeometry(1, 0)),
    own(new T.MeshStandardMaterial({ roughness: 0.95, metalness: 0, flatShading: true })), chipCount + skullChips);
  chips.name = "TemplarChips";
  chips.frustumCulled = false;
  chips.receiveShadow = true;
  root.add(chips);
  const chipLooks = [0x9c8f72, 0x7d756b, 0x5e574f, 0x6b5c43].map(linear);
  const dummy = new T.Object3D();
  for (let i = 0; i < chipCount + skullChips; i++) {
    chips.setColorAt(i, chipLooks[Math.floor(hash(i, 1) * 4)]);
    dummy.scale.setScalar(figure ? 0 : 0.01);
    dummy.updateMatrix();
    chips.setMatrixAt(i, dummy.matrix);
  }

  // --- dust: flakes off the rotting body, the pour, the puff --------------
  const flakeCount = 56, pourCount = 120, puffCount = 30;
  const dust = new Dust(flakeCount + pourCount + puffCount);
  own(dust.mesh.geometry);
  own(dust.mesh.material);
  root.add(dust.mesh);
  const ashLooks = [0x8a8178, 0x5e574f, 0x6f665c, 0x9c8f78].map(linear);
  const flakeLooks = [0x2e2620, 0x3e352c, 0x4c4238].map(linear);

  // --- the ash pile ---------------------------------------------------------
  // A poured heap: peaked, with concave slopes, a lumpy outline and a rim that
  // thins to nothing (vertex alpha), so it sits in the tile instead of on it.
  const moundGeometry = own(new T.SphereGeometry(1, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2));
  {
    const p = moundGeometry.attributes.position;
    const tone = new Float32Array(p.count * 4), light = linear(0x6a6156), dark = linear(0x3f3932), mix = new T.Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      const r = Math.min(1, Math.hypot(x, z)), a = Math.atan2(z, x);
      const lump = 1 + 0.14 * Math.sin(a * 3 + 1.3) + 0.08 * Math.sin(a * 7 - 0.4) + 0.05 * Math.sin(a * 13 + 2.1);
      const crest = 1 + 0.18 * Math.sin(a * 5 + r * 9) * r;
      p.setXYZ(i, x * lump, (1 - r) ** 1.7 * crest, z * lump);
      mix.copy(dark).lerp(light, 0.35 + 0.45 * (1 - r) + 0.2 * Math.sin(a * 11 + r * 17));
      mix.toArray(tone, i * 4);
      tone[i * 4 + 3] = T.MathUtils.smoothstep(1 - r, 0, 0.4);
    }
    moundGeometry.setAttribute("color", new T.BufferAttribute(tone, 4));
    moundGeometry.computeVertexNormals();
  }
  const ash = own(new T.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, transparent: true, depthWrite: false }));
  const pile = new T.Mesh(moundGeometry, ash), heap = new T.Mesh(moundGeometry, ash);
  for (const mound of [pile, heap]) {
    mound.name = "TemplarAsh";
    mound.receiveShadow = true;
    mound.scale.setScalar(figure ? 0 : 0.1);
    mound.visible = !figure;
    root.add(mound);
  }
  pile.position.copy(focus).setY(0.004);
  pile.rotation.y = 1.3;

  // --- the body withers -----------------------------------------------------
  const saved = figure ? figureMaterials(figure) : [];
  const uniforms = dissolve;
  const keep = uniforms ? {
    ember: uniforms.uDissolveEmber.value.clone(),
    span: uniforms.uDissolveSpan.value.clone(),
    scale: uniforms.uDissolveScale.value,
  } : null;
  if (uniforms && keep && figure) {
    // Ragged patches of rot over the whole body rather than a sweep from the
    // soles, finer than the usual burn, with a pale ash rim instead of a glow.
    uniforms.uDissolveEmber.value.copy(ASH_EDGE);
    uniforms.uDissolveSpan.value.set(keep.span.x, keep.span.y * 2.4);
    uniforms.uDissolveScale.value = keep.scale * 1.7;
  }

  // Where the skull lands and how it tumbles.
  const skullV = lean.clone().multiplyScalar(0.32).setY(0.15);
  const spinAxis = new T.Vector3(lean.z, 0, -lean.x).normalize();
  if (spinAxis.lengthSq() < 0.5) spinAxis.set(1, 0, 0);
  const skullLand = new T.Vector3();
  {
    const tmp = new T.Vector3();
    fall(tmp, skullStart, skullV, 6, skullRadius * 0.8, 9);
    skullLand.copy(tmp);
    heap.position.set(T.MathUtils.clamp(tmp.x, -0.4, 0.4), 0.004, T.MathUtils.clamp(tmp.z, -0.4, 0.4));
  }

  const p = new T.Vector3(), q = new T.Quaternion(), c = new T.Color();
  const sec = (t: number) => (t / 1.25) * TEMPLAR_DEATH;
  const [c0, c1] = AT.crumble;
  /** When the crumbling front reaches height h (0..1) up the skeleton. */
  const crumbleAt = (h: number) => c0 + T.MathUtils.clamp((1 - 0.7 * h) / 1.3, 0, 1) * (c1 - c0);
  const fade = (s: number) => 1 - ramp(s, AT.fade[0], AT.fade[1]);
  const pick = <V>(list: V[], i: number, salt: number) => list[Math.floor(hash(i, salt) * list.length) % list.length];

  ticks.push((t) => {
    const s = sec(t);
    // Wither: grey-brown, then leathery; the plate loses its shine.
    const dry = ramp(s, AT.wither[0], AT.wither[1]);
    for (const m of saved) {
      m.material.color.copy(m.color).multiply(c.setRGB(1, 1, 1).lerp(DRY, dry).multiplyScalar(1 - 0.45 * dry * dry));
      m.material.roughness = T.MathUtils.lerp(m.roughness, 0.95, dry);
      m.material.metalness = m.metalness * (1 - 0.75 * dry);
      m.material.emissive.copy(m.emissive).multiplyScalar(1 - dry);
    }

    // The skeleton shows through as the flesh goes, then crumbles top down.
    const cr = ramp(s, c0, c1);
    crumble.uCrumble.value = cr;
    if (bones) bones.visible = s >= AT.bones && cr < 0.999;

    // The skull falls, rolls a little, then crumbles where it lies.
    if (skull && built) {
      const scr = ramp(s, AT.skullCrumble[0], AT.skullCrumble[1]);
      skullCrumble.uCrumble.value = scr;
      skull.visible = s >= AT.bones && scr < 0.999;
      const dt = s - AT.skull;
      if (dt > 0) {
        const rest = fall(p, skullStart, skullV, 6, skullRadius * 0.8, dt);
        let angle = 5.5 * Math.min(dt, rest < 0 ? dt : dt - rest);
        if (rest >= 0) {
          // A short hop off the stone, then a roll to a stop.
          const air = rest / 0.2;
          if (air < 1) p.y += 0.022 * 4 * air * (1 - air);
          angle += 2.2 * (1 - Math.exp(-4 * rest));
        }
        q.setFromAxisAngle(spinAxis, angle).multiply(skullQuat);
        // Turn about the skull's centre, not the bind origin.
        const offset = built.skullCentre.clone().multiply(skullScale).applyQuaternion(q);
        skull.matrix.compose(p.clone().sub(offset), q, skullScale);
      }
    }

    // Chips: bone breaks off at the crumbling front and falls; skull chips spray where it lies.
    for (let i = 0; i < chipCount + skullChips; i++) {
      const ofSkull = i >= chipCount;
      let start: number, size: number, from: T.Vector3;
      if (ofSkull || !points.length) {
        if (!skullPoints.length && !points.length) break;
        start = AT.skullCrumble[0] + hash(i, 4) * (AT.skullCrumble[1] - AT.skullCrumble[0]) * 0.8;
        from = skullLand.clone();
        if (skullPoints.length) from.addScaledVector(pick(skullPoints, i, 5), 0.6);
        from.y = Math.max(from.y, 0.02);
        size = 0.006 + 0.01 * hash(i, 6);
      } else {
        const point = points[Math.floor(hash(i, 7) * points.length)];
        start = crumbleAt(point.h) + 0.04 * hash(i, 8);
        from = point.at;
        size = 0.005 + 0.014 * hash(i, 6) ** 2;
      }
      const dt = s - start;
      if (dt <= 0) {
        dummy.scale.setScalar(0);
      } else {
        const a = hash(i, 10) * Math.PI * 2, out = 0.06 + 0.22 * hash(i, 11);
        const v = new T.Vector3(Math.cos(a) * out, (ofSkull ? 0.5 : 0.08) * hash(i, 12), Math.sin(a) * out);
        const rest = fall(dummy.position, from, v, 6.5, size * 0.4, dt);
        const tumble = rest < 0 ? dt : dt - rest;
        dummy.rotation.set(a + tumble * 9, a * 2 + tumble * 7, tumble * 5);
        const gone = fade(s);
        dummy.scale.set(size * gone, size * (0.45 + 0.4 * hash(i, 13)) * gone, size * 0.8 * gone);
        dummy.position.y -= size * (1 - gone);
      }
      dummy.updateMatrix();
      chips.setMatrixAt(i, dummy.matrix);
    }
    chips.instanceMatrix.needsUpdate = true;

    // Dark flakes shed by the rotting body.
    let n = 0;
    for (let i = 0; i < flakeCount; i++, n++) {
      const start = AT.flakes[0] + hash(i, 20) * (AT.flakes[1] - AT.flakes[0]);
      const dt = s - start;
      if (dt <= 0 || !points.length) { dust.set(n, p.set(0, 0, 0), 0, c, 0); continue; }
      const point = points[Math.floor(hash(i, 21) * points.length)];
      const a = hash(i, 22) * Math.PI * 2, r = 0.04 + 0.06 * hash(i, 23);
      const from = point.at.clone().add(p.set(Math.cos(a) * r, 0, Math.sin(a) * r));
      drift(p, from, new T.Vector3(Math.cos(a) * 0.12, 0.05, Math.sin(a) * 0.12), 0.9, 2.2, 0.01, dt);
      const life = 1 - ramp(dt, 0.6, 1.3);
      dust.set(n, p, 0.008 + 0.01 * hash(i, 24), pick(flakeLooks, i, 25), 0.75 * ramp(dt, 0, 0.08) * life * fade(s));
    }
    // The pour: dust slides off the crumbling bones and settles on the tile.
    for (let i = 0; i < pourCount; i++, n++) {
      const point = points.length ? points[Math.floor(hash(i, 30) * points.length)] : null;
      const start = point ? crumbleAt(point.h) + 0.05 * hash(i, 31) : 9;
      const dt = s - start;
      if (dt <= 0 || !point) { dust.set(n, p.set(0, 0, 0), 0, c, 0); continue; }
      const a = hash(i, 32) * Math.PI * 2, out = 0.05 + 0.12 * hash(i, 33);
      drift(p, point.at, new T.Vector3(Math.cos(a) * out, 0.02, Math.sin(a) * out), 2.6, 1.8, 0.015, dt);
      const grow = 0.028 + 0.055 * hash(i, 34) + 0.07 * Math.min(dt, 1);
      dust.set(n, p, grow, pick(ashLooks, i, 35), 0.62 * ramp(dt, 0, 0.08) * (1 - ramp(dt, 0.5, 0.95)) * fade(s));
    }
    // The puff as the bulk of it reaches the stone.
    for (let i = 0; i < puffCount; i++, n++) {
      const start = (AT.pile[0] + 0.08) + 0.22 * hash(i, 40);
      const dt = s - start;
      if (dt <= 0 || !figure) { dust.set(n, p.set(0, 0, 0), 0, c, 0); continue; }
      const a = (i / puffCount) * Math.PI * 2 + hash(i, 41);
      const r = 0.05 + (0.18 + 0.12 * hash(i, 42)) * (1 - Math.exp(-3.5 * dt));
      p.set(focus.x + Math.cos(a) * r, 0.03 + 0.07 * (1 - Math.exp(-2 * dt)) * hash(i, 43), focus.z + Math.sin(a) * r);
      dust.set(n, p, 0.06 + 0.11 * Math.min(dt, 0.8), pick(ashLooks, i, 44), 0.45 * ramp(dt, 0, 0.08) * (1 - ramp(dt, 0.3, 0.7)) * fade(s));
    }
    dust.flush();

    // The ash pile builds as the dust lands, then settles and fades away.
    if (figure) {
      const grow = ramp(s, AT.pile[0], AT.pile[1]), gone = fade(s);
      const heapGrow = ramp(s, AT.skullCrumble[0] + 0.1, AT.skullCrumble[1] + 0.1);
      pile.visible = grow > 0.01 && gone > 0.01;
      heap.visible = heapGrow > 0.01 && gone > 0.01;
      const width = 0.17 * (built?.k ?? 1);
      pile.scale.set(width * (0.55 + 0.45 * grow), 0.075 * grow * (0.35 + 0.65 * gone), width * 0.85 * (0.55 + 0.45 * grow));
      heap.scale.set(0.075 * heapGrow, 0.035 * heapGrow * (0.35 + 0.65 * gone), 0.065 * heapGrow);
      ash.opacity = gone;
    }
  });

  return () => {
    bones?.removeFromParent();
    for (const o of owned) o.dispose();
    for (const m of saved) {
      m.material.color.copy(m.color);
      m.material.roughness = m.roughness;
      m.material.metalness = m.metalness;
      m.material.emissive.copy(m.emissive);
    }
    if (uniforms && keep) {
      uniforms.uDissolveEmber.value.copy(keep.ember);
      uniforms.uDissolveSpan.value.copy(keep.span);
      uniforms.uDissolveScale.value = keep.scale;
    }
  };
}
