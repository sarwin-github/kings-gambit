import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { EffectsSystem } from "./effects";
import { Ease, type TweenManager } from "./tween";

/**
 * The robot knight's kill: a fan of throwing knives, flung hand over hand.
 * The clip (combatMotion) and the flights share one timetable, as fractions
 * of the clip: each knife leaves a fist on its release and lands one flight
 * later; the last one lands on the clip's impact and takes the square.
 */
export const KNIFE_THROW = {
  /** Playing length of the throwing clip. */
  seconds: 1.6,
  /** Which fist lets go of each knife: right overhand, left side-arm, alternating. */
  hands: ["R", "L", "R", "L"] as const,
  /** Release of each knife. */
  releases: [0.22, 0.34, 0.46, 0.58] as const,
  /** Time in the air, as a fraction of the clip. */
  flight: 0.1375,
  /** The killing (last) knife lands. */
  impact: 0.7175,
};

const GLOW = 0x00deff;
const up = new T.Vector3(0, 1, 0);
const smooth = T.MathUtils.smoothstep;
// Where each fist closes, in its forearm (Elbow) bone's frame: the dense
// knot of the mech hand, read off the knight's bind pose.
const FIST = new T.Vector3(0, -0.36, 0.17);
// Seconds a knife is held in the fist, materialising, before it is let go.
const DRAW = 0.11;
// Knife size against the rig: a little over a sixth of the figure, ring to
// tip, so it still reads in flight from the playing camera.
const SIZE = 1.4;

export interface KnifeHooks {
  /** Override the clip's playing length (seconds); defaults to KNIFE_THROW.seconds. */
  clip?: number;
  /** A knife starts to form in a fist, DRAW seconds before it is thrown. */
  onDraw?: (at: T.Vector3, hand: "R" | "L") => void;
  /** A knife leaves a fist. */
  onRelease?: (at: T.Vector3, hand: "R" | "L") => void;
  /** A knife strikes; `killing` is the last one, which also gets `report`. */
  onHit?: (at: T.Vector3, index: number, killing: boolean) => void;
}

// One small low-poly knife in two draws, in the knight's own blade finish:
// a flat diamond blade honed bright at the edges and dark at the spine (the
// colour runs across each facet), a cyan field channel down both faces, a
// stub guard, a wrapped hex grip with a cyan band and a ring pommel.
// Knife axis +Y with the tip at +Y, edges on ±X, faces on ±Z; rig units.
function knifeGeometry() {
  const edge = new T.Color(0xe6edef), spine = new T.Color(0x262b32), metal = new T.Color(0x3b424b), bright = new T.Color(0x9aa3ad);
  const pos: number[] = [], col: number[] = [];
  const stations = [[0, 0.0105, 0.0038], [0.028, 0.0148, 0.0046], [0.074, 0.0136, 0.004], [0.104, 0.006, 0.0024]];
  const tip = 0.122;
  const ring = (y: number, w: number, t: number) => [[w, y, 0], [0, y, t], [-w, y, 0], [0, y, -t]];
  const shade = (k: number) => (k % 2 ? spine : edge);
  const face = (a: number[], b: number[], c: number[], ca: T.Color, cb: T.Color, cc: T.Color) => {
    pos.push(...a, ...b, ...c);
    col.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
  };
  for (let s = 1; s < stations.length; s++) {
    const lo = ring(...(stations[s - 1] as [number, number, number])), hi = ring(...(stations[s] as [number, number, number]));
    for (let k = 0; k < 4; k++) {
      const n = (k + 1) % 4;
      face(lo[k], lo[n], hi[n], shade(k), shade(n), shade(n));
      face(lo[k], hi[n], hi[k], shade(k), shade(n), shade(k));
    }
  }
  const last = ring(...(stations[stations.length - 1] as [number, number, number]));
  for (let k = 0; k < 4; k++) {
    const n = (k + 1) % 4;
    face(last[k], last[n], [0, tip, 0], shade(k), shade(n), edge);
  }
  const base = ring(...(stations[0] as [number, number, number]));
  face(base[0], base[2], base[1], spine, spine, spine);
  face(base[0], base[3], base[2], spine, spine, spine);
  const blade = new T.BufferGeometry();
  blade.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  blade.setAttribute("color", new T.Float32BufferAttribute(col, 3));
  blade.computeVertexNormals();
  const tint = (g: T.BufferGeometry, c: T.Color, x = 0, y = 0, z = 0) => {
    const flat = g.toNonIndexed();
    g.dispose();
    flat.deleteAttribute("uv");
    flat.translate(x, y, z);
    const n = flat.getAttribute("position").count;
    flat.setAttribute("color", new T.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, i) => [c.r, c.g, c.b][i % 3]), 3));
    flat.computeVertexNormals();
    return flat;
  };
  const steel = mergeGeometries([
    blade,
    tint(new T.BoxGeometry(0.036, 0.007, 0.012), metal, 0, -0.0035),
    tint(new T.BoxGeometry(0.012, 0.009, 0.016), bright, 0, -0.004),
    tint(new T.CylinderGeometry(0.0062, 0.0068, 0.05, 6), spine, 0, -0.033),
    tint(new T.CylinderGeometry(0.0074, 0.0074, 0.004, 6), metal, 0, -0.016),
    tint(new T.TorusGeometry(0.0105, 0.0026, 4, 10), bright, 0, -0.068),
  ])!;
  blade.dispose();
  // The cyan channel: a thin strip standing just proud of each face's ridge,
  // with the band on the grip.
  const strip = (z: number) => {
    const g = new T.PlaneGeometry(0.0034, 0.066).translate(0, 0.047, z);
    if (z < 0) g.rotateY(Math.PI);
    return g;
  };
  const channel = mergeGeometries([
    strip(0.0049), strip(-0.0049),
    new T.CylinderGeometry(0.0071, 0.0071, 0.0034, 6, 1, true).translate(0, -0.026, 0).toNonIndexed(),
  ].map((g) => {
    const flat = g.index ? g.toNonIndexed() : g;
    flat.deleteAttribute("uv");
    flat.deleteAttribute("normal");
    return flat;
  }))!;
  return { steel, channel };
}

// All temporary geometry belongs to one tween. Cancelling resolves the
// promise false without crossing the killing hit, even partway through.
export async function robotKnives(scene: T.Scene, clock: TweenManager, fx: EffectsSystem,
  figure: T.Object3D, fallback: T.Vector3, target: T.Vector3,
  report: (at: T.Vector3) => void, hooks: KnifeHooks = {}) {
  const group = new T.Group();
  scene.add(group);
  const geometries: T.BufferGeometry[] = [], materials: T.Material[] = [];
  const { steel, channel } = knifeGeometry();
  geometries.push(steel, channel);
  const metal = new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.88, roughness: 0.3, flatShading: true, envMapIntensity: 1.3 });
  const field = new T.MeshBasicMaterial({ color: GLOW, side: T.DoubleSide, toneMapped: false });
  const streak = new T.CylinderGeometry(1, 1, 1, 8, 1, true);
  const flare = new T.IcosahedronGeometry(1, 1);
  geometries.push(streak, flare);
  // Soften luminous volumes at grazing angles (robotVolley).
  const glow = (color: number) => {
    const m = new T.MeshBasicMaterial({ color, transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false });
    m.onBeforeCompile = (shader) => {
      shader.vertexShader = "varying float facing;\n" + shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\n facing = abs(normalize(normalMatrix * normal).z);");
      shader.fragmentShader = "varying float facing;\n" + shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        "diffuseColor.a *= pow(clamp(facing, 0.0, 1.0), 2.5);\n#include <opaque_fragment>");
    };
    materials.push(m);
    return m;
  };
  materials.push(metal, field);
  const scale = figure.getWorldScale(new T.Vector3()).x || 1;
  const clip = hooks.clip && hooks.clip > 0 ? hooks.clip : KNIFE_THROW.seconds;
  const fists = { R: figure.getObjectByName("ElbowR"), L: figure.getObjectByName("ElbowL") };
  const fist = (hand: "R" | "L") => {
    const bone = fists[hand];
    if (!bone) return fallback.clone();
    bone.updateWorldMatrix(true, false);
    return bone.localToWorld(FIST.clone());
  };
  // Lay the knives into the body in a loose cluster, each slightly lower or to
  // the side of the last, the killing one dead centre.
  const toward = target.clone().sub(fallback).setY(0);
  if (toward.lengthSq() < 1e-6) toward.set(0, 0, 1);
  toward.normalize();
  const across = toward.clone().cross(up).normalize();
  const count = KNIFE_THROW.releases.length;
  const knives = KNIFE_THROW.releases.map((release, i) => {
    const hand = KNIFE_THROW.hands[i];
    const killing = i === count - 1;
    const side = hand === "R" ? 1 : -1;
    const hit = target.clone()
      .addScaledVector(across, killing ? 0 : side * 0.07 * scale * (1 + 0.3 * (i % 3)))
      .addScaledVector(up, killing ? 0.02 * scale : (0.09 - 0.07 * i) * scale)
      .addScaledVector(toward, -0.1 * scale);
    const body = new T.Group();
    const blade = new T.Mesh(steel, metal), cell = new T.Mesh(channel, field);
    body.add(blade, cell);
    body.scale.setScalar(scale * SIZE);
    body.visible = false;
    const trail = new T.Mesh(streak, glow(GLOW));
    const sheen = new T.Mesh(streak, glow(0xd8fbff));
    const pop = new T.Mesh(flare, glow(GLOW));
    trail.visible = sheen.visible = pop.visible = false;
    group.add(body, trail, sheen, pop);
    return {
      hand, side, killing, hit, body, trail, sheen, pop,
      release: release * clip,
      flight: KNIFE_THROW.flight * clip,
      start: null as T.Vector3 | null,
      bend: new T.Vector3(),
      drawn: false,
      struck: -1,
    };
  });
  const q = new T.Quaternion(), spin = new T.Quaternion(), axis = new T.Vector3();
  const along = (k: (typeof knives)[number], u: number, out = new T.Vector3()) => {
    // A shallow arc: a little lift and a hook in from the throwing side.
    const a = k.start!, w = 1 - u;
    return out.copy(a).multiplyScalar(w * w).addScaledVector(k.bend, 2 * w * u).addScaledVector(k.hit, u * u);
  };
  const line = (m: T.Mesh, a: T.Vector3, b: T.Vector3, r: number) => {
    const d = b.clone().sub(a);
    m.position.lerpVectors(a, b, 0.5);
    m.scale.set(r, Math.max(1e-4, d.length()), r);
    if (d.lengthSq() > 1e-10) m.quaternion.setFromUnitVectors(up, d.normalize());
  };
  const total = KNIFE_THROW.impact * clip;
  let done = false;
  const update = (now: number) => {
    for (const [i, k] of knives.entries()) {
      // Drawn into the fist just before the throw, the field flickering on.
      if (now < k.release - DRAW) continue;
      if (now < k.release) {
        const grow = smooth(now, k.release - DRAW, k.release - DRAW * 0.4);
        const hand = fist(k.hand);
        if (!k.drawn) {
          k.drawn = true;
          hooks.onDraw?.(hand.clone(), k.hand);
        }
        const elbow = fists[k.hand]?.getWorldPosition(new T.Vector3()) ?? fallback;
        k.body.visible = true;
        k.body.position.copy(hand);
        // Pinched in the fist, the blade running on out along the forearm.
        k.body.quaternion.setFromUnitVectors(up, hand.clone().sub(elbow).normalize());
        k.body.scale.setScalar(scale * SIZE * (0.3 + 0.7 * grow));
        continue;
      }
      if (!k.start) {
        k.start = fist(k.hand);
        const span = k.start.distanceTo(k.hit);
        k.bend.lerpVectors(k.start, k.hit, 0.5)
          .addScaledVector(up, 0.12 * span)
          .addScaledVector(across, k.side * 0.08 * span);
        k.body.scale.setScalar(scale * SIZE);
        hooks.onRelease?.(k.start.clone(), k.hand);
      }
      const u = Math.min(1, (now - k.release) / k.flight + 1e-6);
      const at = along(k, u);
      if (u < 1) {
        // End over end, about the axis across its line of flight, finishing
        // tip first: two and a quarter turns.
        const dir = along(k, Math.min(1, u + 0.02)).sub(along(k, Math.max(0, u - 0.02))).normalize();
        axis.copy(dir).cross(up).normalize();
        if (axis.lengthSq() < 1e-6) axis.copy(across);
        q.setFromUnitVectors(up, dir);
        spin.setFromAxisAngle(axis, -(1 - u) * Math.PI * 4.5);
        k.body.quaternion.copy(spin).multiply(q);
        k.body.position.copy(at);
        k.body.visible = true;
        const tail = along(k, Math.max(0, u - 0.42));
        line(k.trail, tail, at, 0.014 * scale);
        line(k.sheen, along(k, Math.max(0, u - 0.2)), at, 0.005 * scale);
        (k.trail.material as T.MeshBasicMaterial).opacity = 0.55 * smooth(u, 0, 0.15);
        k.trail.visible = k.sheen.visible = true;
      } else if (k.struck < 0) {
        // Struck home: buried tip first a third of its length, the trail
        // gone, a cyan spit of sparks and a flare off the field channel.
        const dir = k.hit.clone().sub(along(k, 0.97)).normalize();
        k.body.quaternion.setFromUnitVectors(up, dir);
        k.body.position.copy(k.hit).addScaledVector(dir, -0.11 * scale * SIZE);
        k.trail.visible = k.sheen.visible = false;
        k.struck = now;
        fx.spawnBurst(k.hit, 0xbff6ff, k.killing ? 14 : 8, { speed: 2.4, life: 0.2, size: 0.03, gravity: 5 });
        fx.spawnBurst(k.hit, GLOW, k.killing ? 10 : 5, { speed: 1.4, life: 0.28, size: 0.04, gravity: 1 });
        hooks.onHit?.(k.hit.clone(), i, k.killing);
        if (k.killing) {
          report(k.hit.clone());
          // The kill overloads every blade already in the body: they go off
          // in a cyan burst together.
          for (const other of knives) {
            other.body.visible = other.pop.visible = false;
            fx.spawnBurst(other.hit, GLOW, 6, { speed: 1.8, life: 0.3, size: 0.045, gravity: 2 });
          }
          fx.spawnFlash(k.hit, 0.7, 0.12);
          done = true;
        }
      }
      if (k.struck >= 0 && !k.killing) {
        const age = (now - k.struck) / 0.14;
        k.pop.visible = age < 1;
        k.pop.position.copy(k.hit);
        k.pop.scale.setScalar(scale * (0.03 + 0.09 * Math.min(1, age)));
        (k.pop.material as T.MeshBasicMaterial).opacity = 0.9 * (1 - Math.min(1, age));
      }
    }
  };
  let landed = false;
  try {
    await clock.to({ duration: total, easing: Ease.linear, onUpdate: (t) => {
      update(t * total);
      landed = t >= 1;
    } });
    // A float short of the last frame still has to land the kill.
    if (landed && !done) update(total + 1e-6 + KNIFE_THROW.flight * clip);
    return landed;
  } finally {
    scene.remove(group);
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  }
}
