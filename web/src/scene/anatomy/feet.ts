import * as T from "three";
import type { PieceKind } from "../../core/types";
import { clip, ellipsoid, mesh, roundBox, roundCone, type Prim, type V3 } from "./sdf";

/**
 * Feet in a shared frame: Y up, toes toward +Z, sole on y = 0, the ankle
 * joint centred at `ankle`. Mirror is not needed: each foot is symmetric
 * enough, and `side` only toes it out and swaps the big toe.
 */
export type FootStyle = "claw" | "mech" | "sabaton";
export const monsterPawLength = (rank: PieceKind) => rank === "r" ? 0.178 : rank === "b" ? 0.148 : 0.162;
export const ankleHeight = (length: number) => 0.072 * (length / 0.14);

export interface FootPart {
  geometry: T.BufferGeometry;
  role: "skin" | "talon" | "pad" | "plate" | "joint" | "trim" | "leather";
}
export interface Foot {
  parts: FootPart[];
  ankle: T.Vector3;
}

const vec = (x: number, y: number, z: number): V3 => [x, y, z];

/** A heavy, padded, three-toed foot with a dew claw: apes and trolls, not birds. */
function clawFoot(s: number, side: number) {
  const flesh: Prim[] = [], talons: Prim[] = [];
  const k = 0.008 * s;
  // Heel and ankle mass, then the broad metatarsal pad that carries the weight.
  flesh.push(ellipsoid(vec(0, 0.032 * s, -0.012 * s), [0.036 * s, 0.034 * s, 0.04 * s], k));
  flesh.push(roundCone(vec(0, 0.062 * s, -0.004 * s), vec(0, 0.11 * s, -0.012 * s), 0.035 * s, 0.038 * s, 0.012 * s));
  flesh.push(ellipsoid(vec(0, 0.024 * s, 0.04 * s), [0.047 * s, 0.024 * s, 0.04 * s], k));
  // Tendon ridges over the instep.
  for (const t of [-1, 0, 1])
    flesh.push(roundCone(vec(t * 0.017 * s, 0.056 * s, 0.004 * s), vec(t * 0.026 * s, 0.035 * s, 0.062 * s), 0.0075 * s, 0.006 * s, 0.006 * s));
  // Three toes, inner one shorter, each with two knuckle pads and a hooked talon.
  const toes = [
    { x: -0.027, len: 0.05, r: 0.0125, yaw: -0.24 },
    { x: 0.0, len: 0.058, r: 0.0138, yaw: 0.0 },
    { x: 0.027, len: 0.046, r: 0.0122, yaw: 0.22 },
  ];
  for (const t of toes) {
    const dir = new T.Vector3(Math.sin(t.yaw), 0, Math.cos(t.yaw));
    const base = new T.Vector3(t.x * side * s, 0.022 * s, 0.058 * s);
    const mid = base.clone().addScaledVector(dir, t.len * 0.52 * s).setY(0.018 * s);
    const end = base.clone().addScaledVector(dir, t.len * s).setY(0.014 * s);
    const r = t.r * s;
    flesh.push(roundCone([base.x, base.y, base.z], [mid.x, mid.y, mid.z], r * 1.05, r * 0.92, 0.0045 * s));
    flesh.push(roundCone([mid.x, mid.y, mid.z], [end.x, end.y, end.z], r * 0.92, r * 0.74, 0.003 * s));
    flesh.push(ellipsoid([mid.x, mid.y + r * 0.2, mid.z], [r * 1.02, r * 0.98, r * 1.02], 0.003 * s));
    // Talon: grows from the top of the last segment and hooks down into the ground.
    const p0 = end.clone().addScaledVector(dir, r * 0.2).setY(end.y + r * 0.35);
    const p1 = p0.clone().addScaledVector(dir, 0.016 * s).setY(p0.y + 0.002 * s);
    const p2 = p1.clone().addScaledVector(dir, 0.011 * s).setY(0.007 * s);
    const p3 = p2.clone().addScaledVector(dir, 0.004 * s).setY(0.0005 * s);
    talons.push(roundCone([p0.x, p0.y, p0.z], [p1.x, p1.y, p1.z], r * 0.62, r * 0.42, 0.001 * s));
    talons.push(roundCone([p1.x, p1.y, p1.z], [p2.x, p2.y, p2.z], r * 0.42, r * 0.18, 0.0008 * s));
    talons.push(roundCone([p2.x, p2.y, p2.z], [p3.x, p3.y, p3.z], r * 0.18, 0.0005, 0.0005 * s));
  }
  // Dew claw on the inside of the heel.
  const dx = -side * 0.03 * s;
  flesh.push(roundCone(vec(dx, 0.045 * s, -0.012 * s), vec(dx * 1.25, 0.03 * s, -0.035 * s), 0.009 * s, 0.007 * s, 0.006 * s));
  talons.push(roundCone(vec(dx * 1.25, 0.03 * s, -0.035 * s), vec(dx * 1.32, 0.012 * s, -0.05 * s), 0.0055 * s, 0.0006, 0.001 * s));
  // Flat sole: nothing below y = 0.
  return { flesh: flesh.map((p) => clip(p, [0, -1, 0], 0)), talons: talons.map((p) => clip(p, [0, -1, 0], 0)) };
}

/** A jointed mechanical foot: heel block, hinged toe cap, ball ankle, toe guard. */
function mechFoot(s: number) {
  const plates: Prim[] = [], joints: Prim[] = [], trim: Prim[] = [];
  const tilt = (a: number) => new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), a);
  // Heel block with a chamfered back, instep plate sloping up into the ankle.
  plates.push(roundBox(vec(0, 0.024 * s, -0.008 * s), [0.036 * s, 0.024 * s, 0.044 * s], 0.01 * s, 0));
  plates.push(roundBox(vec(0, 0.044 * s, 0.008 * s), [0.03 * s, 0.012 * s, 0.034 * s], 0.009 * s, 0.006 * s, tilt(-0.28)));
  // Toe cap on its own hinge, nose sloping down to the ground.
  plates.push(roundBox(vec(0, 0.017 * s, 0.062 * s), [0.034 * s, 0.017 * s, 0.022 * s], 0.009 * s, 0, tilt(0.2)));
  joints.push(roundCone(vec(-0.03 * s, 0.018 * s, 0.042 * s), vec(0.03 * s, 0.018 * s, 0.042 * s), 0.0085 * s, 0.0085 * s, 0));
  // Rubber tread just inside the outline.
  trim.push(roundBox(vec(0, 0.004 * s, 0.014 * s), [0.033 * s, 0.004 * s, 0.07 * s], 0.003 * s, 0));
  // Ankle ball half sunk into the heel, a piston behind it.
  joints.push(ellipsoid(vec(0, 0.066 * s, -0.012 * s), [0.024 * s, 0.024 * s, 0.024 * s], 0));
  joints.push(roundCone(vec(0, 0.04 * s, -0.05 * s), vec(0, 0.095 * s, -0.04 * s), 0.0062 * s, 0.0055 * s, 0));
  return { plates, joints, trim };
}

/** Articulated plate sabaton over a leather shoe: for the heavy tower guardian. */
function sabaton(s: number) {
  const plates: Prim[] = [], leather: Prim[] = [];
  leather.push(ellipsoid(vec(0, 0.02 * s, 0.02 * s), [0.038 * s, 0.022 * s, 0.07 * s], 0.006 * s));
  leather.push(roundCone(vec(0, 0.03 * s, -0.02 * s), vec(0, 0.1 * s, -0.012 * s), 0.034 * s, 0.036 * s, 0.01 * s));
  // Overlapping lames from instep to toe; each overlaps the next like roof tiles.
  for (let j = 0; j < 5; j++) {
    const z = (0.004 + j * 0.017) * s;
    const r = (0.043 - j * 0.0032) * s;
    const lame = ellipsoid(vec(0, (0.008 - j * 0.001) * s, z), [r, r * (0.98 - j * 0.08), 0.021 * s], 0);
    plates.push(clip(clip(lame, [0, -1, 0], -0.006 * s), [0, 0, -1], -z + 0.004 * s));
  }
  plates.push(clip(ellipsoid(vec(0, 0.01 * s, 0.09 * s), [0.027 * s, 0.02 * s, 0.03 * s], 0), [0, -1, 0], -0.003 * s));
  // Ankle cop and heel plate.
  plates.push(clip(ellipsoid(vec(0, 0.07 * s, -0.012 * s), [0.04 * s, 0.026 * s, 0.041 * s], 0), [0, -1, 0], -0.05 * s));
  plates.push(clip(ellipsoid(vec(0, 0.035 * s, -0.026 * s), [0.038 * s, 0.033 * s, 0.03 * s], 0), [0, 0, 1], -0.012 * s));
  return { plates, leather };
}

export function buildFoot(style: FootStyle, side: 1 | -1, length = 0.14): Foot {
  const s = length / 0.14;
  const key = `${style}|${side}|${length.toFixed(4)}`;
  const parts: FootPart[] = [];
  const put = (name: string, role: FootPart["role"], prims: Prim[], cell = 0.0017 * s) => parts.push({ role, geometry: mesh(key + name, prims, cell) });
  if (style === "claw") {
    const f = clawFoot(s, side);
    put("flesh", "skin", f.flesh, 0.002 * s);
    put("talons", "talon", f.talons, 0.0013 * s);
  } else if (style === "mech") {
    const f = mechFoot(s);
    put("plates", "plate", f.plates);
    put("joints", "joint", f.joints);
    put("trim", "trim", f.trim);
  } else {
    const f = sabaton(s);
    put("leather", "leather", f.leather, 0.002 * s);
    put("plates", "plate", f.plates);
  }
  return { parts, ankle: new T.Vector3(0, ankleHeight(length), -0.01 * s) };
}
