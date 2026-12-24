import * as T from "three";

import { rng } from "../core/rng";
import { Ease, type TweenManager } from "./tween";
import type { EffectsSystem } from "./effects";
import { queenHorns } from "./queenHorns";

/**
 * The monster queen's impalement: the flagstone under her target cracks, then
 * a ring of horn-and-bone spikes stabs up out of the tile with one tall spine
 * through the middle, holds the body skewered for a beat and sinks back into
 * the floor in a fall of grit.
 *
 * Everything is driven off one tween on the scene clock, so it stays locked to
 * the strike clip; every mesh, material and texture made here is disposed when
 * it ends or when the tween clock is cancelled.
 */

const spikeRng = rng.fork("effects:floorSpikes");
const { smoothstep, clamp } = T.MathUtils;
const UP = new T.Vector3(0, 1, 0);

export const BONE = 0xe6d8b6;
export const GRIT = 0x8c7a62;
/** Dark where it breaks out of the stone, polished bone at the point. */
export const HORN = { root: 0x3a2a1e, mid: 0xa88e66, tip: 0xf6ecd4 };
/** Grown out of living bone rather than the floor: pale from root to point. */
export const BONE_SPEAR = { root: 0x8a7356, mid: 0xd8c9a4, tip: 0xf8f0dc };

export interface FloorSpikesOptions {
  /** Seconds from now at which the central spine runs the target through. */
  pierceAt: number;
  /** Seconds the body stays skewered before the spikes sink. Default 0.75. */
  hold?: number;
  /** Ring spikes around the central spine (clamped 5..9). Default 7. */
  count?: number;
  /** Accent glowing up out of the cracks (the army's flame). */
  glow?: number;
  /** Moments to be heard, where, and how many seconds each lasts (0: a blow). Cues "monsters/q-*". */
  onSound?: (moment: "crack" | "horn" | "pierce" | "sink", at: T.Vector3, seconds: number) => void;
}

/** A curved, faceted horn of unit radius: base on the origin, tip at y = 1, bowing toward +x. */
export function hornGeometry(palette: { root: number; mid: number; tip: number } = HORN): T.BufferGeometry {
  const geo = new T.ConeGeometry(1, 1, 7, 6, false).translate(0, 0.5, 0);
  const p = geo.getAttribute("position");
  const colors: number[] = [];
  const root = new T.Color(palette.root), mid = new T.Color(palette.mid), tip = new T.Color(palette.tip);
  const c = new T.Color();
  for (let i = 0; i < p.count; i += 1) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // Ridged, slightly knotted surface rather than a clean cone.
    const ridge = 1 + 0.12 * Math.sin(Math.atan2(z, x) * 3 + y * 9) * (1 - y);
    // The bow is in base radii: once scaled to a spike it is about a tenth of its length.
    p.setXYZ(i, x * ridge + 1.0 * y * y, y, z * ridge);
    c.copy(root).lerp(mid, smoothstep(y, 0, 0.45)).lerp(tip, smoothstep(y, 0.45, 0.95));
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Polished horn over bone, shaded by the horn geometry's vertex colours. */
export function hornMaterial(): T.MeshStandardMaterial {
  return new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.55,
    metalness: 0.04,
    emissive: 0x1e160d,
    transparent: true,
  });
}

/** Radial fractures with a faint glow down in the gaps. Null without a DOM. */
function crackTexture(glow: number): T.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const c = size / 2;
  const accent = new T.Color(glow);
  const rgb = `${Math.round(accent.r * 255)},${Math.round(accent.g * 255)},${Math.round(accent.b * 255)}`;
  // Scorched, broken stone right under the spines.
  const pit = ctx.createRadialGradient(c, c, 0, c, c, c * 0.5);
  pit.addColorStop(0, "rgba(18,11,7,0.9)");
  pit.addColorStop(0.55, "rgba(30,20,12,0.45)");
  pit.addColorStop(1, "rgba(30,20,12,0)");
  ctx.fillStyle = pit;
  ctx.fillRect(0, 0, size, size);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // One jagged fracture, tapering as it runs out from `from`.
  const fracture = (x0: number, y0: number, heading: number, reach: number, width: number, seed: number, depth: number) => {
    const steps = 6;
    let angle = heading, x = x0, y = y0;
    for (let s = 1; s <= steps; s += 1) {
      angle += Math.sin(seed * 5.7 + s * 2.3) * 0.38;
      const nx = x + Math.cos(angle) * reach / steps;
      const ny = y + Math.sin(angle) * reach / steps;
      const taper = 1 - (s - 1) / steps;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(nx, ny);
      ctx.strokeStyle = "rgba(12,8,5,0.95)";
      ctx.lineWidth = Math.max(1, width * taper);
      ctx.stroke();
      // Faint heat down in the deepest part of the split, nearest the hole.
      if (depth === 0 && s <= 3) {
        ctx.strokeStyle = `rgba(${rgb},${0.32 * taper})`;
        ctx.lineWidth = Math.max(0.8, width * taper * 0.25);
        ctx.stroke();
      }
      if (depth === 0 && s === 3) fracture(nx, ny, angle + (seed % 2 ? 0.7 : -0.7), reach * 0.4, width * taper * 0.7, seed + 3.1, 1);
      x = nx;
      y = ny;
    }
  };
  const arms = 9;
  for (let a = 0; a < arms; a += 1) {
    const heading = (a / arms) * Math.PI * 2 + Math.sin(a * 7.3) * 0.25;
    const reach = c * (0.55 + 0.33 * Math.abs(Math.sin(a * 3.1)));
    fracture(c + Math.cos(heading) * c * 0.12, c + Math.sin(heading) * c * 0.12, heading, reach, 9, a + 1, 0);
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

interface Spike {
  mesh: T.Mesh;
  /** Where the base meets the floor. */
  base: T.Vector3;
  /** Unit axis the spike stabs along. */
  axis: T.Vector3;
  length: number;
  /** Seconds (from the start of the effect) the stab begins and its duration. */
  start: number;
  rise: number;
  sinkStart: number;
  erupted: boolean;
  sunk: boolean;
}

export async function floorSpikes(
  scene: T.Scene,
  tweens: TweenManager,
  fx: EffectsSystem,
  ground: T.Vector3,
  options: FloorSpikesOptions,
): Promise<void> {
  const glow = options.glow ?? 0x8cef40;
  const hold = options.hold ?? 0.75;
  const ringCount = clamp(Math.round(options.count ?? 7), 5, 9);
  // The cracks open a moment before the first spine breaks the surface.
  const lead = Math.max(0, options.pierceAt - 0.28);
  const pierce = options.pierceAt - lead;

  const group = new T.Group();
  group.name = "Floor spikes";
  scene.add(group);
  // Curved, ringed and textured talons of horn (queenHorns.ts).
  const horns = queenHorns(HORN);
  const { geometry, material } = horns;

  const map = crackTexture(glow);
  const crackMaterial = new T.MeshBasicMaterial({
    map,
    color: map ? 0xffffff : 0x140c08,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const crackGeometry = new T.PlaneGeometry(1, 1);
  const crack = new T.Mesh(crackGeometry, crackMaterial);
  crack.rotation.set(-Math.PI / 2, 0, spikeRng.next() * Math.PI * 2);
  crack.position.copy(ground).setY(ground.y + 0.006);
  crack.renderOrder = 6;
  crack.scale.setScalar(0.001);
  group.add(crack);

  const spikes: Spike[] = [];
  const add = (base: T.Vector3, axis: T.Vector3, length: number, radius: number, start: number, rise: number, sinkStart: number) => {
    const mesh = new T.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.visible = false;
    mesh.scale.set(radius, length, radius);
    // Lay the horn's local +y along the stab axis, its bow turned inward.
    const along = new T.Quaternion().setFromUnitVectors(UP, axis);
    const inward = new T.Vector3(ground.x - base.x, 0, ground.z - base.z);
    const twist = inward.lengthSq() > 1e-6 ? Math.atan2(-inward.z, inward.x) : spikeRng.next() * Math.PI * 2;
    mesh.quaternion.copy(along).multiply(new T.Quaternion().setFromAxisAngle(UP, twist));
    group.add(mesh);
    spikes.push({ mesh, base, axis, length, start, rise, sinkStart, erupted: false, sunk: false });
  };

  // The ring: staggered so the stabs ripple round the body, landing either side
  // of the central spine's pierce.
  const phase = spikeRng.next() * Math.PI * 2;
  for (let i = 0; i < ringCount; i += 1) {
    const angle = phase + (i / ringCount) * Math.PI * 2 + spikeRng.signed(0.22);
    const r = 0.3 + spikeRng.next() * 0.14;
    const base = new T.Vector3(ground.x + Math.cos(angle) * r, ground.y, ground.z + Math.sin(angle) * r);
    // Lean in toward the body so the tips converge on it.
    const lean = 0.22 + spikeRng.next() * 0.2;
    const axis = new T.Vector3(-Math.cos(angle) * Math.sin(lean), Math.cos(lean), -Math.sin(angle) * Math.sin(lean)).normalize();
    const length = 0.65 + spikeRng.next() * 0.4;
    const rise = 0.15 + spikeRng.next() * 0.08;
    const arrive = pierce - 0.1 + (i / ringCount) * 0.16;
    add(base, axis, length, 0.07 + spikeRng.next() * 0.03, Math.max(0, arrive - rise), rise,
      pierce + hold + (i / ringCount) * 0.12);
  }
  // The spine: straight up through the body, the one that does the killing.
  const spineRise = 0.17;
  add(
    ground.clone().add(new T.Vector3(spikeRng.signed(0.03), 0, spikeRng.signed(0.03))),
    new T.Vector3(spikeRng.signed(0.08), 1, spikeRng.signed(0.08)).normalize(),
    1.7, 0.12, Math.max(0, pierce - spineRise), spineRise, pierce + hold + 0.08,
  );

  const sinkTime = 0.34;
  const lastSink = Math.max(...spikes.map((s) => s.sinkStart)) + sinkTime;
  const total = lastSink + 0.45;

  let pierced = false, cracking = false, sinking = false;
  let rumble = 0;
  const v = new T.Vector3();

  try {
    await tweens.to({
      duration: total,
      delay: lead,
      easing: Ease.linear,
      onUpdate: (t) => {
        const now = t * total;

        if (!cracking && now < pierce) {
          cracking = true;
          options.onSound?.("crack", ground, pierce - now);
        }
        // The stone splits open, then closes up again once the spikes are gone.
        const open = smoothstep(now, 0, 0.22);
        const close = 1 - smoothstep(now, lastSink - 0.1, total);
        crack.scale.setScalar(Math.max(0.001, 0.96 * (0.35 + 0.65 * Ease.outCubic(open))));
        crackMaterial.opacity = 0.9 * open * close;
        if (now < pierce && now >= rumble) {
          // Grit jittering on the tile as something comes up underneath.
          rumble = now + 0.07;
          fx.spawnBurst(ground.clone().setY(ground.y + 0.04), GRIT, 4, { speed: 0.7, life: 0.3, radius: 0.3, gravity: 5, size: 0.05 });
        }

        for (const s of spikes) {
          if (now < s.start) continue;
          const up = Ease.outBack(clamp((now - s.start) / s.rise, 0, 1));
          const down = Ease.inCubic(clamp((now - s.sinkStart) / sinkTime, 0, 1));
          const out = up * (1 - down);
          s.mesh.visible = out > 0.002;
          // Slide along its own axis out of (and back into) the floor; the
          // buried part is hidden inside the tile. A shiver before it sinks.
          const shiver = now > s.sinkStart - 0.08 && down < 1 ? Math.sin(now * 90) * 0.012 : 0;
          v.copy(s.axis).multiplyScalar(-s.length * (1 - out));
          s.mesh.position.copy(s.base).add(v);
          s.mesh.position.x += shiver;
          if (!s.erupted) {
            s.erupted = true;
            // The spine (added last) is heard as it runs the body through.
            if (s !== spikes[spikes.length - 1]) options.onSound?.("horn", s.base, 0);
            fx.spawnBurst(s.base.clone().setY(ground.y + 0.05), GRIT, 7, { speed: 1.6, life: 0.45, radius: 0.05, gravity: 6, size: 0.05, rise: 1.2 });
          }
          if (!s.sunk && now >= s.sinkStart) {
            s.sunk = true;
            if (!sinking) {
              sinking = true;
              options.onSound?.("sink", ground, Math.max(0, lastSink - now));
            }
            // Crumbling: bone chips shed off the spike as it goes back down.
            const top = s.base.clone().addScaledVector(s.axis, s.length * 0.6);
            fx.spawnBurst(top, BONE, 8, { speed: 0.8, life: 0.55, radius: 0.08, gravity: 5, size: 0.045 });
            fx.spawnBurst(s.base.clone().setY(ground.y + 0.05), GRIT, 5, { speed: 0.9, life: 0.5, radius: 0.06, gravity: 4, size: 0.05 });
          }
        }
        material.opacity = 1 - smoothstep(now, lastSink - sinkTime * 0.5, lastSink);

        if (!pierced && now >= pierce) {
          pierced = true;
          options.onSound?.("pierce", ground, 0);
          const chest = ground.clone().setY(ground.y + 0.5);
          fx.spawnBurst(chest, BONE, 18, { speed: 2.4, life: 0.5, radius: 0.12, gravity: 4, size: 0.06 });
          fx.spawnSmoke(ground.clone().setY(ground.y + 0.08), {
            count: 7, radius: 0.36, scale: 0.36, growth: 2.4, life: 1.1, speed: 1.3, rise: 0.22, color: 0x9c8f7d, opacity: 0.55,
          });
        }
      },
    });
  } finally {
    scene.remove(group);
    horns.dispose();
    crackGeometry.dispose();
    crackMaterial.dispose();
    map?.dispose();
  }
}
