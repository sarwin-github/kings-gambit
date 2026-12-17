import * as T from "three";

import { Ease, type TweenManager } from "./tween";
import type { EffectsSystem } from "./effects";
import { BONE, BONE_SPEAR, GRIT, hornGeometry, hornMaterial } from "./floorSpikes";

/**
 * The monster bishop's impalement: it throws both arms up, drops them to point
 * at its victim, and its claws harden into horn. Two bone spears shoot out of
 * the hands along the line to the target and run it through on the impact
 * frame, hold, then draw back into the hands before the arms ease back down.
 *
 * The arm pose is written on top of the animation mixer through a per-frame
 * hook that the engine runs after every figure has been animated. Only the
 * rotation components this effect wrote are put back afterwards, so tracks the
 * clips never key are not left bent.
 */

/** Runs once per frame, after the figures' mixers have posed their skeletons. */
export type PoseHook = (delta: number) => void;

export interface HandSpearsOptions {
  /** The attacker's rigged figure (searched for ArmL/R, ElbowL/R, WristL/R). */
  figure: T.Object3D;
  /** The point to run through, in world space; read every frame. */
  target: () => T.Vector3;
  /** Seconds from now at which the spears must land. */
  impact: number;
  /** Seconds the spears stay in the body before drawing back. Default 0.45. */
  hold?: number;
  /** The engine's post-mixer hooks; this effect adds itself and removes itself. */
  hooks: Set<PoseHook>;
}

interface Joint {
  bone: T.Object3D;
  base: T.Euler;
  written: T.Euler | null;
}

interface Hand {
  arm: Joint;
  elbow: Joint;
  wrist: Joint | null;
  wristScale: T.Vector3;
  spear: T.Mesh;
  barbs: T.Mesh[];
  twist: number;
}

const { smoothstep, clamp } = T.MathUtils;
const UP = new T.Vector3(0, 1, 0);
const IDENTITY = new T.Quaternion();

function joint(figure: T.Object3D, name: string): Joint | null {
  const bone = figure.getObjectByName(name);
  return bone ? { bone, base: bone.rotation.clone(), written: null } : null;
}

/** Put back whatever this effect left on components the mixer did not key this frame. */
function scrub(j: Joint | null): void {
  if (!j?.written) return;
  const r = j.bone.rotation;
  let x = r.x, y = r.y, z = r.z;
  if (x === j.written.x) x = j.base.x;
  if (y === j.written.y) y = j.base.y;
  if (z === j.written.z) z = j.base.z;
  if (x !== r.x || y !== r.y || z !== r.z) r.set(x, y, z, r.order);
  j.written = null;
}

function record(j: Joint | null): void {
  if (j) j.written = j.bone.rotation.clone();
}

export async function handSpears(
  scene: T.Scene,
  tweens: TweenManager,
  fx: EffectsSystem,
  options: HandSpearsOptions,
): Promise<void> {
  const { figure, hooks } = options;
  const impact = Math.max(0.2, options.impact);
  const hold = options.hold ?? 0.45;
  const rampIn = clamp(impact * 0.55, 0.12, 0.35);
  const morphAt = impact - 0.22;
  const growAt = impact - 0.13;
  const retractAt = impact + hold;
  const retractEnd = retractAt + 0.22;
  const total = retractEnd + 0.4;

  const group = new T.Group();
  group.name = "Hand spears";
  scene.add(group);
  const geometry = hornGeometry(BONE_SPEAR);
  const material = hornMaterial();

  const hands: Hand[] = [];
  for (const side of ["L", "R"] as const) {
    const arm = joint(figure, "Arm" + side);
    const elbow = joint(figure, "Elbow" + side);
    if (!arm || !elbow) continue;
    const wrist = joint(figure, "Wrist" + side);
    const make = () => {
      const mesh = new T.Mesh(geometry, material);
      mesh.visible = false;
      mesh.castShadow = true;
      group.add(mesh);
      return mesh;
    };
    hands.push({
      arm, elbow, wrist,
      wristScale: wrist ? wrist.bone.scale.clone() : new T.Vector3(1, 1, 1),
      spear: make(),
      barbs: [make(), make(), make()],
      twist: side === "L" ? 0.6 : -0.6,
    });
  }

  let now = 0;
  let morphed = false, pierced = false, retracted = false;
  const s = new T.Vector3(), h = new T.Vector3(), e = new T.Vector3();
  const cur = new T.Vector3(), want = new T.Vector3(), dir = new T.Vector3();
  const p1 = new T.Vector3(), p2 = new T.Vector3(), barb = new T.Vector3();
  const qWorld = new T.Quaternion(), qParent = new T.Quaternion(), qDelta = new T.Quaternion();
  const qLocal = new T.Quaternion(), qTwist = new T.Quaternion();
  const aim = new T.Vector3();

  const hook: PoseHook = () => {
    const target = options.target();
    const w = Ease.outCubic(clamp(now / rampIn, 0, 1)) * (1 - smoothstep(now, retractEnd, total));
    const morph = smoothstep(now, morphAt, morphAt + 0.1) * (1 - smoothstep(now, retractAt, retractEnd));
    const grow = 1 - Math.pow(1 - clamp((now - growAt) / (impact - growAt), 0, 1), 2);
    const sheath = 1 - Ease.inCubic(clamp((now - retractAt) / (retractEnd - retractAt), 0, 1));
    const out = grow * sheath;

    for (const hand of hands) {
      scrub(hand.arm);
      scrub(hand.elbow);
      scrub(hand.wrist);
      if (hand.wrist) hand.wrist.bone.scale.copy(hand.wristScale).multiplyScalar(1 - 0.55 * morph);
      if (w <= 1e-4) {
        for (const m of [hand.spear, ...hand.barbs]) m.visible = false;
        continue;
      }

      // Straighten the elbow and wrist so the whole arm becomes one pointer...
      hand.elbow.bone.quaternion.slerp(IDENTITY, w * 0.85);
      hand.wrist?.bone.quaternion.slerp(IDENTITY, w);
      hand.arm.bone.updateWorldMatrix(true, true);
      hand.arm.bone.getWorldPosition(s);
      (hand.wrist?.bone ?? hand.elbow.bone).getWorldPosition(h);
      const reach = Math.max(1e-3, s.distanceTo(h));

      // ...then swing it from the shoulder: up over the head first, dropping
      // onto the target just before the spears fly.
      const snap = smoothstep(now, impact - 0.17, impact - 0.05);
      aim.copy(target).addScaledVector(UP, reach * 1.6 * (1 - snap));
      cur.subVectors(h, s).normalize();
      want.subVectors(aim, s).normalize();
      qDelta.setFromUnitVectors(cur, want);
      hand.arm.bone.getWorldQuaternion(qWorld);
      if (hand.arm.bone.parent) hand.arm.bone.parent.getWorldQuaternion(qParent);
      else qParent.identity();
      qLocal.copy(qParent).invert().multiply(qDelta).multiply(qWorld);
      hand.arm.bone.quaternion.slerp(qLocal, w);
      hand.arm.bone.updateWorldMatrix(false, true);
      record(hand.arm);
      record(hand.elbow);
      record(hand.wrist);

      // The spear grows out of the palm along the line to the body.
      (hand.wrist?.bone ?? hand.elbow.bone).getWorldPosition(h);
      hand.elbow.bone.getWorldPosition(e);
      const anchor = h.clone().addScaledVector(dir.subVectors(h, e).normalize(), reach * 0.12);
      dir.subVectors(target, anchor);
      const span = dir.length() + reach * 0.3;
      dir.normalize();
      const radius = reach * 0.12;
      const orient = (mesh: T.Mesh, axis: T.Vector3) =>
        mesh.quaternion.setFromUnitVectors(UP, axis).multiply(qTwist.setFromAxisAngle(UP, hand.twist));
      hand.spear.visible = out > 0.002;
      hand.spear.position.copy(anchor);
      orient(hand.spear, dir);
      hand.spear.scale.set(radius, Math.max(1e-3, span * out), radius);

      // Short horns splaying out of the hand: the claw itself turning to bone.
      p1.crossVectors(dir, Math.abs(dir.y) < 0.9 ? UP : p2.set(1, 0, 0)).normalize();
      p2.crossVectors(dir, p1).normalize();
      hand.barbs.forEach((mesh, k) => {
        const theta = hand.twist + (k / hand.barbs.length) * Math.PI * 2;
        barb.copy(dir).multiplyScalar(Math.cos(0.75))
          .addScaledVector(p1, Math.cos(theta) * Math.sin(0.75))
          .addScaledVector(p2, Math.sin(theta) * Math.sin(0.75)).normalize();
        mesh.visible = morph > 0.01;
        mesh.position.copy(anchor).addScaledVector(dir, -reach * 0.05);
        orient(mesh, barb);
        mesh.scale.set(radius * 0.6, Math.max(1e-3, reach * (0.3 + 0.08 * k) * morph), radius * 0.6);
      });

      if (!morphed && morph > 0.05) fx.spawnBurst(anchor, GRIT, 6, { speed: 0.9, life: 0.35, radius: 0.04, gravity: 4, size: 0.045 });
      if (!retracted && now >= retractAt) {
        fx.spawnBurst(anchor, BONE, 6, { speed: 0.8, life: 0.4, radius: 0.04, gravity: 4, size: 0.04 });
      }
    }

    if (!morphed && morph > 0.05) morphed = true;
    if (!pierced && now >= impact) {
      pierced = true;
      fx.spawnBurst(target, BONE, 16, { speed: 2.2, life: 0.45, radius: 0.08, gravity: 4, size: 0.055 });
    }
    if (!retracted && now >= retractAt) {
      retracted = true;
      fx.spawnBurst(target, BONE, 10, { speed: 1.2, life: 0.5, radius: 0.1, gravity: 5, size: 0.05 });
      fx.spawnBurst(target, GRIT, 8, { speed: 1, life: 0.5, radius: 0.1, gravity: 5, size: 0.05 });
    }
  };

  hooks.add(hook);
  try {
    await tweens.to({
      duration: total,
      easing: Ease.linear,
      onUpdate: (t) => {
        now = t * total;
      },
    });
  } finally {
    hooks.delete(hook);
    for (const hand of hands) {
      scrub(hand.arm);
      scrub(hand.elbow);
      scrub(hand.wrist);
      if (hand.wrist) hand.wrist.bone.scale.copy(hand.wristScale);
    }
    scene.remove(group);
    geometry.dispose();
    material.dispose();
  }
}
