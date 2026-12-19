import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import type { ArenaLook } from "./arena";
import { terrainHeight } from "./battlefield";
import { fieldstone } from "./stone";
import { QUALITY_SETTINGS, type QualityPreset } from "./quality";
import { shaftTexture, sparkTexture } from "./textures";

/**
 * Old-growth woodland for the Wildwood map: the board stands on its stone
 * dais in a clearing, ringed by real-proportioned oaks and spruces.
 *
 * Realism comes from the parts a forest is actually read by, not from polygon
 * count: tapered, leaning trunks with root flare and fissured bark; crowns
 * built from hundreds of alpha-cut leaf and needle sprays whose normals point
 * out of the crown, so they shade like a mass of foliage instead of flat
 * cards; a floor of leaf litter, moss, ferns and grass; mossy rocks and fallen
 * logs; mist lying between the trunks and shafts of light through the canopy.
 *
 * Like the jungle overlay it is one group that is only shown on the map that
 * asks for it (look.wilds), everything is instanced, and the denser parts thin
 * out with the graphics preset.
 */

const MAX_OAKS = 48;
const MAX_SPRUCES = 84;
const MAX_FERNS = 300;
const MAX_GRASS = 520;
const MAX_BUSHES = 70;
const MAX_ROCKS = 44;
const MAX_LOGS = 12;
const MAX_MIST = 22;
const MAX_MOTES = 240;
const BEAM_COUNT = 7;

/** Every tree and plant stands on the war plain (battlefield.ts) at this lift. */
const PLAIN_Y = -0.7;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- textures

function canvas(w: number, h: number): { c: HTMLCanvasElement; g: CanvasRenderingContext2D } {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return { c, g: c.getContext("2d")! };
}

function texture(c: HTMLCanvasElement, srgb = true, repeat = false): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

const hsl = (h: number, s: number, l: number, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;

/** Fissured bark: deep vertical furrows, lit ridges, lichen low on the trunk. */
function barkTexture(rng: () => number): THREE.CanvasTexture {
  const { c, g } = canvas(256, 512);
  g.fillStyle = "#4b3f33";
  g.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = hsl(28 + rng() * 14, 12 + rng() * 14, 18 + rng() * 22, 0.35);
    g.fillRect(rng() * 256, rng() * 512, 2 + rng() * 10, 3 + rng() * 26);
  }
  // Furrows, wrapped across the seam so the texture tiles round the trunk.
  for (let i = 0; i < 70; i++) {
    const x0 = rng() * 256, y0 = rng() * 512, len = 50 + rng() * 260, w = 2 + rng() * 5;
    for (const shift of [-256, 0, 256]) {
      g.strokeStyle = hsl(25, 20, 7 + rng() * 6, 0.9);
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(x0 + shift, y0);
      let x = x0 + shift;
      for (let y = y0; y < y0 + len; y += 18) {
        x += (rng() - 0.5) * 7;
        g.lineTo(x, y);
      }
      g.stroke();
      // The ridge beside each furrow catches the light.
      g.strokeStyle = hsl(32, 14, 44, 0.28);
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(x0 + shift + w, y0 + 4);
      g.lineTo(x0 + shift + w + (rng() - 0.5) * 6, y0 + len * 0.8);
      g.stroke();
    }
  }
  // Lichen and moss, heavier toward the foot of the trunk (canvas bottom).
  for (let i = 0; i < 160; i++) {
    const y = 512 - Math.pow(rng(), 1.8) * 512;
    g.fillStyle = rng() < 0.7 ? hsl(78 + rng() * 20, 30, 30 + rng() * 12, 0.35) : hsl(70, 12, 62, 0.3);
    g.beginPath();
    g.ellipse(rng() * 256, y, 3 + rng() * 12, 2 + rng() * 8, rng() * 3, 0, Math.PI * 2);
    g.fill();
  }
  return texture(c, true, true);
}

/** A spray of broad leaves on transparent ground, lit from the upper left. */
function leafSprayTexture(rng: () => number): THREE.CanvasTexture {
  const { c, g } = canvas(256, 256);
  g.strokeStyle = "rgba(60,45,30,0.9)";
  g.lineWidth = 2;
  for (let i = 0; i < 6; i++) {
    g.beginPath();
    g.moveTo(128, 250);
    g.quadraticCurveTo(128 + (rng() - 0.5) * 80, 160, 40 + rng() * 176, 40 + rng() * 120);
    g.stroke();
  }
  for (let i = 0; i < 95; i++) {
    const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * 104;
    const x = 128 + Math.cos(a) * r, y = 118 + Math.sin(a) * r * 0.9;
    const len = 13 + rng() * 11, rot = rng() * Math.PI;
    const light = 20 + rng() * 22 + (1 - (x + y) / 512) * 12;
    g.save();
    g.translate(x, y);
    g.rotate(rot);
    g.fillStyle = hsl(88 + rng() * 26, 38 + rng() * 22, light);
    g.beginPath();
    g.ellipse(0, 0, len, len * 0.46, 0, 0, Math.PI * 2);
    g.fill();
    // Midrib and a lit edge.
    g.strokeStyle = hsl(80, 30, light + 14, 0.55);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(-len, 0);
    g.lineTo(len, 0);
    g.stroke();
    g.restore();
  }
  return texture(c);
}

/** A drooping spruce twig: woody stem, side shoots, dense dark needles. */
function needleSprayTexture(rng: () => number): THREE.CanvasTexture {
  const { c, g } = canvas(256, 256);
  const stem = (x0: number, y0: number, x1: number, y1: number, depth: number) => {
    g.strokeStyle = "rgba(70,52,36,0.95)";
    g.lineWidth = depth ? 1.5 : 3;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
    const n = Math.hypot(x1 - x0, y1 - y0) / 2.6;
    const ang = Math.atan2(y1 - y0, x1 - x0);
    for (let i = 0; i < n; i++) {
      const t = i / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
      for (const side of [-1, 1]) {
        const a = ang + side * (0.75 + rng() * 0.4), len = 9 + rng() * 7 * (1 - t * 0.5);
        g.strokeStyle = hsl(128 + rng() * 30, 26 + rng() * 18, 13 + rng() * 17);
        g.lineWidth = 1.6;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
        g.stroke();
      }
    }
    if (!depth)
      for (let i = 1; i < 6; i++) {
        const t = i / 6, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
        for (const side of [-1, 1]) {
          const a = ang + side * (0.6 + rng() * 0.3), len = 64 * (1 - t * 0.6);
          stem(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 1);
        }
      }
  };
  stem(128, 250, 128, 12, 0);
  return texture(c);
}

/** One pinnate fern frond, stem at the bottom of the card. */
function fernTexture(rng: () => number): THREE.CanvasTexture {
  const { c, g } = canvas(128, 256);
  g.strokeStyle = "#3f5a26";
  g.lineWidth = 2.5;
  g.beginPath();
  g.moveTo(64, 256);
  g.lineTo(64, 6);
  g.stroke();
  for (let y = 236; y > 10; y -= 9) {
    const t = (256 - y) / 256;
    const reach = 56 * Math.sin(Math.min(1, t * 1.25) * Math.PI) * (1 - t * 0.2) + 4;
    for (const side of [-1, 1]) {
      for (let k = 0; k < reach; k += 4) {
        const light = 26 + rng() * 14 + t * 8;
        g.fillStyle = hsl(92 + rng() * 14, 46, light);
        g.beginPath();
        g.ellipse(64 + side * (k + 3), y - k * 0.32, 3.2, 2.2, side * 0.5, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  return texture(c);
}

/** A tuft of grass blades, some dry. */
function grassTexture(rng: () => number): THREE.CanvasTexture {
  const { c, g } = canvas(128, 128);
  for (let i = 0; i < 46; i++) {
    const x = 20 + rng() * 88, h = 50 + rng() * 74, lean = (rng() - 0.5) * 50, w = 1.5 + rng() * 2.5;
    const dry = rng() < 0.22;
    g.fillStyle = dry ? hsl(45 + rng() * 10, 35, 46 + rng() * 14) : hsl(80 + rng() * 22, 40 + rng() * 15, 24 + rng() * 18);
    g.beginPath();
    g.moveTo(x - w, 128);
    g.quadraticCurveTo(x + lean * 0.3, 128 - h * 0.5, x + lean, 128 - h);
    g.quadraticCurveTo(x + lean * 0.3 + w * 0.5, 128 - h * 0.5, x + w, 128);
    g.fill();
  }
  return texture(c);
}

/** Forest floor: dark soil under leaf litter, moss and twigs. Tiles. */
function floorTexture(rng: () => number): THREE.CanvasTexture {
  const { c, g } = canvas(512, 512);
  g.fillStyle = "#33291f";
  g.fillRect(0, 0, 512, 512);
  const wrap = (draw: (x: number, y: number) => void, x: number, y: number) => {
    for (const dx of [-512, 0, 512]) for (const dy of [-512, 0, 512]) draw(x + dx, y + dy);
  };
  for (let i = 0; i < 140; i++) {
    const x = rng() * 512, y = rng() * 512, r = 20 + rng() * 60, moss = rng() < 0.45;
    const fill = moss ? hsl(80 + rng() * 15, 28, 18 + rng() * 9, 0.45) : hsl(28, 25, 12 + rng() * 10, 0.5);
    wrap((px, py) => {
      g.fillStyle = fill;
      g.beginPath();
      g.ellipse(px, py, r, r * (0.5 + rng() * 0.5), rng() * 3, 0, Math.PI * 2);
      g.fill();
    }, x, y);
  }
  for (let i = 0; i < 1700; i++) {
    const x = rng() * 512, y = rng() * 512, len = 4 + rng() * 7, rot = rng() * Math.PI;
    const tone = rng();
    const fill = tone < 0.5 ? hsl(25 + rng() * 15, 45, 18 + rng() * 16) : tone < 0.8 ? hsl(35 + rng() * 10, 50, 28 + rng() * 14) : hsl(15, 30, 12 + rng() * 8);
    wrap((px, py) => {
      g.fillStyle = fill;
      g.beginPath();
      g.ellipse(px, py, len, len * 0.5, rot, 0, Math.PI * 2);
      g.fill();
    }, x, y);
  }
  g.lineCap = "round";
  for (let i = 0; i < 60; i++) {
    const x = rng() * 512, y = rng() * 512, a = rng() * Math.PI, len = 14 + rng() * 40;
    g.strokeStyle = hsl(28, 25, 22 + rng() * 18, 0.9);
    g.lineWidth = 1 + rng() * 2;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    g.stroke();
  }
  return texture(c, true, true);
}

/** Soft, uneven wisp for the mist banks. */
function mistTexture(rng: () => number): THREE.CanvasTexture {
  const { c, g } = canvas(256, 128);
  for (let i = 0; i < 40; i++) {
    const x = 40 + rng() * 176, y = 50 + rng() * 40, r = 18 + rng() * 34;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, "rgba(255,255,255,0.16)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 128);
  }
  return texture(c);
}

// ---------------------------------------------------------------- geometry

/**
 * A tapered tube along a polyline, with bark UVs that tile by real length
 * (u twice round, v one tile per 2.4 units) and a colour attribute so it
 * merges with foliage parts.
 */
function limb(path: THREE.Vector3[], r0: number, r1: number, radial = 7, tint = 1): THREE.BufferGeometry {
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], colors: number[] = [], index: number[] = [];
  let travelled = 0;
  let prevNormal = new THREE.Vector3(1, 0, 0);
  for (let i = 0; i < path.length; i++) {
    const p = path[i];
    const tangent = (i < path.length - 1 ? path[i + 1].clone().sub(p) : p.clone().sub(path[i - 1])).normalize();
    if (i > 0) travelled += p.distanceTo(path[i - 1]);
    // Parallel-transport the ring frame so long limbs do not twist.
    const normal = prevNormal.clone().sub(tangent.clone().multiplyScalar(prevNormal.dot(tangent)));
    if (normal.lengthSq() < 1e-6) normal.set(0, 0, 1).cross(tangent);
    normal.normalize();
    prevNormal = normal;
    const binormal = tangent.clone().cross(normal);
    const t = i / (path.length - 1);
    const r = r0 + (r1 - r0) * t;
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const n = normal.clone().multiplyScalar(Math.cos(a)).add(binormal.clone().multiplyScalar(Math.sin(a)));
      positions.push(p.x + n.x * r, p.y + n.y * r, p.z + n.z * r);
      normals.push(n.x, n.y, n.z);
      uvs.push((j / radial) * 2, travelled / 2.4);
      colors.push(tint, tint, tint);
    }
  }
  for (let i = 0; i < path.length - 1; i++)
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j, b = a + radial + 1;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(index);
  return geo;
}

/** A path that leaves `from` along `dir`, curving toward `bend` as it goes. */
function bough(from: THREE.Vector3, dir: THREE.Vector3, length: number, bend: THREE.Vector3, steps = 5, rng?: () => number): THREE.Vector3[] {
  const out = [from.clone()];
  const d = dir.clone().normalize();
  const p = from.clone();
  for (let i = 1; i <= steps; i++) {
    d.addScaledVector(bend, 1 / steps).normalize();
    if (rng) d.add(new THREE.Vector3((rng() - 0.5) * 0.25, (rng() - 0.5) * 0.15, (rng() - 0.5) * 0.25)).normalize();
    p.addScaledVector(d, length / steps);
    out.push(p.clone());
  }
  return out;
}

/**
 * One foliage card: a quad at `at`, facing `facing` (a random orientation),
 * whose normals are bent out of the crown so the whole mass shades as one
 * rounded form. Colour darkens toward the crown's heart and underside.
 */
function card(at: THREE.Vector3, w: number, h: number, quat: THREE.Quaternion, crown: THREE.Vector3, radius: number, hang = 0): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(w, h, 1, hang ? 2 : 1);
  if (hang) {
    // Droop the far edge, so sprays bow under their own weight.
    const pos = geo.getAttribute("position");
    for (let i = 0; i < pos.count; i++) {
      const v = (pos.getY(i) + h / 2) / h;
      pos.setZ(i, -hang * v * v);
    }
  }
  geo.applyQuaternion(quat);
  geo.translate(at.x, at.y, at.z);
  const pos = geo.getAttribute("position");
  const normal = geo.getAttribute("normal");
  const colors: number[] = [];
  const out = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    out.set(pos.getX(i), pos.getY(i), pos.getZ(i)).sub(crown);
    const depth = Math.min(1, out.length() / radius);
    out.y += radius * 0.45;
    out.normalize();
    normal.setXYZ(i, out.x, out.y, out.z);
    // Interior and lower foliage sits in its own shade.
    const shade = 0.42 + 0.58 * depth * (0.75 + 0.25 * Math.max(0, out.y));
    colors.push(shade, shade, shade);
  }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

function randomQuat(rng: () => number, tiltLimit = 1.2): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler((rng() - 0.5) * tiltLimit * 2 - Math.PI / 2 * 0.3, rng() * Math.PI * 2, (rng() - 0.5) * tiltLimit, "YXZ"));
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return merged;
}

/** A broadleaf (oak-like) tree about 15 units tall: wood and leaves apart. */
function oakTemplate(rng: () => number): { wood: THREE.BufferGeometry; leaves: THREE.BufferGeometry } {
  const wood: THREE.BufferGeometry[] = [];
  const leaves: THREE.BufferGeometry[] = [];
  const height = 8 + rng() * 1.6;
  const lean = new THREE.Vector3((rng() - 0.5) * 0.5, 0, (rng() - 0.5) * 0.5);
  const trunk = bough(new THREE.Vector3(0, -0.4, 0), new THREE.Vector3(0, 1, 0).add(lean.clone().multiplyScalar(0.1)), height, lean.clone().multiplyScalar(0.12), 7);
  wood.push(limb(trunk, 0.62, 0.3, 10));
  // Root flare: buttresses spreading into the ground.
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rng() * 0.6;
    const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    wood.push(limb([new THREE.Vector3(0, 1.0, 0), out.clone().multiplyScalar(0.5).setY(0.25), out.clone().multiplyScalar(1.25).setY(-0.45)], 0.34, 0.07, 5));
  }
  const crown = trunk[trunk.length - 1].clone().add(new THREE.Vector3(0, 2.6, 0));
  const crownRadius = 5.2;
  const clusters: { at: THREE.Vector3; r: number }[] = [];
  const limbs = 6 + Math.floor(rng() * 2);
  for (let i = 0; i < limbs; i++) {
    const t = 0.5 + (i / limbs) * 0.5;
    const base = trunk[Math.min(trunk.length - 1, Math.round(t * (trunk.length - 1)))].clone();
    const a = (i / limbs) * Math.PI * 2 + rng() * 0.8;
    const outward = new THREE.Vector3(Math.cos(a), 0.9 + rng() * 0.6, Math.sin(a));
    const length = 4.2 + rng() * 2.2;
    const path = bough(base, outward, length, new THREE.Vector3(0, 0.5, 0), 5, rng);
    wood.push(limb(path, 0.24, 0.07, 6));
    clusters.push({ at: path[path.length - 1], r: 1.9 + rng() * 0.6 });
    clusters.push({ at: path[3].clone().add(new THREE.Vector3(0, 0.6, 0)), r: 1.5 + rng() * 0.5 });
    for (let k = 0; k < 2; k++) {
      const from = path[2 + k];
      const twigDir = outward.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), (k ? 1 : -1) * (0.7 + rng() * 0.5));
      const twig = bough(from, twigDir, 2 + rng() * 1.2, new THREE.Vector3(0, 0.4, 0), 3, rng);
      wood.push(limb(twig, 0.08, 0.025, 4));
      clusters.push({ at: twig[twig.length - 1], r: 1.4 + rng() * 0.5 });
    }
  }
  clusters.push({ at: crown.clone().add(new THREE.Vector3(0, 1.2, 0)), r: 2.4 });
  for (const cluster of clusters) {
    const n = Math.round(9.5 * cluster.r);
    for (let i = 0; i < n; i++) {
      const offset = new THREE.Vector3(rng() - 0.5, (rng() - 0.5) * 0.8, rng() - 0.5).normalize().multiplyScalar(cluster.r * Math.cbrt(rng()));
      const at = cluster.at.clone().add(offset);
      const size = 1.5 + rng() * 0.8;
      leaves.push(card(at, size, size, randomQuat(rng), crown, crownRadius, 0.25));
    }
  }
  return { wood: merge(wood), leaves: merge(leaves) };
}

/** A spruce about 19 units tall: bare lower bole, then drooping whorls. */
function spruceTemplate(rng: () => number): { wood: THREE.BufferGeometry; leaves: THREE.BufferGeometry } {
  const wood: THREE.BufferGeometry[] = [];
  const leaves: THREE.BufferGeometry[] = [];
  const height = 18 + rng() * 3;
  const sway = new THREE.Vector3((rng() - 0.5) * 0.06, 1, (rng() - 0.5) * 0.06);
  const trunk = bough(new THREE.Vector3(0, -0.4, 0), sway, height, new THREE.Vector3(), 8);
  wood.push(limb(trunk, 0.42, 0.04, 8));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + rng();
    const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    wood.push(limb([new THREE.Vector3(0, 0.6, 0), out.clone().multiplyScalar(0.7).setY(-0.45)], 0.2, 0.05, 4));
  }
  const crownBase = 2.6 + rng() * 1.2;
  const top = height - 0.4;
  const axis = new THREE.Vector3(0, top * 0.55, 0);
  // Dead stubs on the shaded lower bole.
  for (let i = 0; i < 7; i++) {
    const y = 1.2 + rng() * (crownBase - 1);
    const a = rng() * Math.PI * 2;
    wood.push(limb(bough(new THREE.Vector3(0, y, 0), new THREE.Vector3(Math.cos(a), -0.1, Math.sin(a)), 0.6 + rng() * 1.1, new THREE.Vector3(0, -0.3, 0), 2), 0.04, 0.01, 3, 0.8));
  }
  let spin = rng() * 6;
  for (let y = crownBase; y < top; y += 0.5 + rng() * 0.12) {
    const t = (y - crownBase) / (top - crownBase);
    const reach = 0.5 + 4.1 * Math.pow(1 - t, 0.95);
    const count = t > 0.85 ? 4 : 6;
    for (let i = 0; i < count; i++) {
      spin += 2.39996;
      const a = spin;
      const dir = new THREE.Vector3(Math.cos(a), 0.25 - t * 0.1, Math.sin(a));
      const from = new THREE.Vector3(0, y, 0);
      const path = bough(from, dir, reach, new THREE.Vector3(0, -0.55, 0), 3);
      if (reach > 1.6) wood.push(limb(path, 0.06, 0.015, 3, 0.85));
      // Sprays along the bough: one lying flat, one tipped across it.
      const along = Math.max(1, Math.round(reach / 1.5));
      for (let k = 0; k < along; k++) {
        const p = path[Math.min(path.length - 1, 1 + Math.round((k / along) * (path.length - 2)))];
        const yaw = Math.atan2(dir.x, dir.z);
        const size = Math.min(2.2, 0.8 + reach * 0.42);
        for (const roll of reach > 2 ? [0, 1] : [0]) {
          const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2 + 0.35 + (rng() - 0.5) * 0.3, yaw, roll ? 0.9 + (rng() - 0.5) * 0.4 : (rng() - 0.5) * 0.3, "YXZ"));
          leaves.push(card(p.clone().add(new THREE.Vector3(0, -0.05, 0)), size, size * 1.1, q, axis.clone().setY(y + 1), 4.6, 0.35));
        }
      }
    }
  }
  // Leader at the very top.
  const tipQ = new THREE.Quaternion();
  for (let k = 0; k < 2; k++) {
    tipQ.setFromEuler(new THREE.Euler(0, k * Math.PI / 2, 0));
    leaves.push(card(new THREE.Vector3(0, top + 0.3, 0), 0.8, 1.6, tipQ, axis.clone().setY(top - 1), 3));
  }
  return { wood: merge(wood), leaves: merge(leaves) };
}

/** A fern clump: arching fronds fanned round a crown. */
function fernGeometry(rng: () => number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const fronds = 9;
  for (let i = 0; i < fronds; i++) {
    const geo = new THREE.PlaneGeometry(0.42, 1.15, 1, 5);
    geo.translate(0, 0.575, 0);
    const pos = geo.getAttribute("position");
    const lift = 0.75 + rng() * 0.4;
    for (let v = 0; v < pos.count; v++) {
      const y = pos.getY(v);
      const t = y / 1.15;
      // Arch: rise, then curl over and down.
      const ang = t * (1.6 + rng() * 0.1) * lift;
      pos.setXYZ(v, pos.getX(v), Math.sin(ang) * 0.72 * 1.15 / 1.6 * 1.3, (1 - Math.cos(ang)) * 0.6);
    }
    geo.computeVertexNormals();
    const n = geo.getAttribute("normal");
    for (let v = 0; v < n.count; v++) n.setXYZ(v, 0, 1, 0.2);
    geo.rotateY((i / fronds) * Math.PI * 2 + rng() * 0.4);
    const colors: number[] = [];
    for (let v = 0; v < pos.count; v++) colors.push(0.75 + rng() * 0.25, 0.75 + rng() * 0.25, 0.75 + rng() * 0.25);
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    parts.push(geo);
  }
  return merge(parts);
}

/** A grass tuft: three crossed blades cards. */
function grassGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const geo = new THREE.PlaneGeometry(0.7, 0.55);
    geo.translate(0, 0.27, 0);
    geo.rotateY((i / 3) * Math.PI);
    const n = geo.getAttribute("normal");
    for (let v = 0; v < n.count; v++) n.setXYZ(v, 0, 1, 0);
    // Darker at the roots, where the blades crowd each other.
    const pos = geo.getAttribute("position");
    const colors: number[] = [];
    for (let v = 0; v < pos.count; v++) {
      const shade = 0.55 + 0.45 * Math.min(1, pos.getY(v) / 0.55);
      colors.push(shade, shade, shade);
    }
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    parts.push(geo);
  }
  return merge(parts);
}

/** A low bush / sapling: a few leaf clusters on a short stem. */
function bushGeometry(rng: () => number): { wood: THREE.BufferGeometry; leaves: THREE.BufferGeometry } {
  const leaves: THREE.BufferGeometry[] = [];
  const centre = new THREE.Vector3(0, 0.9, 0);
  for (let c = 0; c < 4; c++) {
    const at = new THREE.Vector3((rng() - 0.5) * 1.1, 0.5 + rng() * 0.9, (rng() - 0.5) * 1.1);
    for (let i = 0; i < 12; i++) {
      const p = at.clone().add(new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).multiplyScalar(0.9));
      leaves.push(card(p, 0.9, 0.9, randomQuat(rng), centre, 1.3, 0.12));
    }
  }
  const wood = limb([new THREE.Vector3(0, -0.2, 0), new THREE.Vector3(0.05, 0.7, 0), new THREE.Vector3(-0.05, 1.2, 0.04)], 0.06, 0.02, 4);
  return { wood, leaves: merge(leaves) };
}

/** Fallen trunk: a long, slightly crooked log with a snapped end. */
function logGeometry(rng: () => number): THREE.BufferGeometry {
  const path: THREE.Vector3[] = [];
  for (let i = 0; i <= 6; i++) path.push(new THREE.Vector3(-3 + i, (rng() - 0.5) * 0.06, (rng() - 0.5) * 0.25));
  const log = limb(path, 0.42, 0.33, 9, 0.85);
  const stub = limb(bough(path[2], new THREE.Vector3(0.4, 0.8, 0.3), 1.2, new THREE.Vector3(0, 0, 0), 2), 0.1, 0.04, 4, 0.85);
  return merge([log, stub]);
}

// ---------------------------------------------------------------- shading

/**
 * Wind in the vertex stage: everything bends from its base, more toward the
 * top, each instance on its own phase; foliage also flutters a little.
 */
function addWind(material: THREE.Material, time: { value: number }, amount: number, flutter: number): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader = `uniform float uTime;\n${shader.vertexShader}`.replace(
      "#include <begin_vertex>",
      /* glsl */ `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 windOrigin = instanceMatrix[3].xyz;
        #else
          vec3 windOrigin = vec3(0.0);
        #endif
        float windPhase = uTime * 0.9 + windOrigin.x * 0.13 + windOrigin.z * 0.11;
        float windReach = max(0.0, position.y);
        float gust = 0.6 + 0.4 * sin(uTime * 0.31 + windOrigin.x * 0.02);
        transformed.x += sin(windPhase) * ${amount.toFixed(4)} * windReach * gust;
        transformed.z += cos(windPhase * 0.83) * ${(amount * 0.6).toFixed(4)} * windReach * gust;
        transformed += normal * sin(uTime * 3.7 + position.x * 2.3 + position.z * 1.9 + windOrigin.x) * ${flutter.toFixed(4)};
      `,
    );
    // Foliage cards are two-sided, but their normals already point out of
    // the crown: flipping them on back faces turned half of every crown
    // black. Light both faces of a card the same.
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <normal_fragment_begin>",
      "#include <normal_fragment_begin>\n  normal = normalize(vNormal);",
    );
  };
  material.customProgramCacheKey = () => `wind-${amount}-${flutter}`;
  material.needsUpdate = true;
}

interface Spot {
  x: number;
  z: number;
  r: number;
}

export class ForestOverlay {
  readonly group = new THREE.Group();

  private rng = mulberry32(0x0a77f0e5);
  private disposables: { dispose: () => void }[] = [];
  private time = { value: 0 };
  private elapsed = 0;

  private instanced: { mesh: THREE.InstancedMesh; max: number; floor: number }[] = [];
  private ground: THREE.Mesh | null = null;
  private beams: THREE.Mesh[] = [];
  private beamMaterials: THREE.MeshBasicMaterial[] = [];
  private mist: THREE.Sprite[] = [];
  private motes: THREE.Points | null = null;
  private moteDrift = new Float32Array(0);
  private beamsAllowed = true;
  private mistAllowed = true;
  private staged = false;

  constructor(quality: QualityPreset, look: ArenaLook) {
    this.group.name = "forest";
    this.group.visible = false;
    this.build();
    this.applyQuality(quality);
    this.applyArena(look);
  }

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  private add(geometry: THREE.BufferGeometry, material: THREE.Material, max: number, floor = 0.3): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.track(geometry), material, max);
    mesh.frustumCulled = false;
    if ((material as THREE.MeshStandardMaterial).alphaTest > 0) mesh.userData.noAO = true;
    mesh.count = 0;
    this.instanced.push({ mesh, max, floor });
    this.group.add(mesh);
    return mesh;
  }

  private build(): void {
    const rng = this.rng;

    // --- materials -------------------------------------------------------
    const bark = this.track(barkTexture(rng));
    const woodMat = this.track(new THREE.MeshStandardMaterial({
      map: bark, bumpMap: bark, bumpScale: 2.2, color: 0xb0a090, roughness: 0.96, metalness: 0, vertexColors: true,
    }));
    const foliage = (map: THREE.Texture, color: number, amount: number, flutter: number) => {
      const m = this.track(new THREE.MeshStandardMaterial({
        map, color, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.82, metalness: 0, vertexColors: true,
      }));
      addWind(m, this.time, amount, flutter);
      return m;
    };
    const oakLeaf = foliage(this.track(leafSprayTexture(rng)), 0xe6f0d8, 0.0035, 0.025);
    const needles = foliage(this.track(needleSprayTexture(rng)), 0xd7e2d2, 0.0022, 0.012);
    const fernMat = foliage(this.track(fernTexture(rng)), 0xffffff, 0.035, 0.01);
    const grassMat = foliage(this.track(grassTexture(rng)), 0xf0f0e0, 0.08, 0);
    const bushMat = foliage(this.track(leafSprayTexture(rng)), 0xd8e6c6, 0.03, 0.02);
    const rockMat = this.track(new THREE.MeshStandardMaterial({ color: 0x6f7462, roughness: 0.95, metalness: 0, vertexColors: true }));
    const mossMat = this.track(new THREE.MeshStandardMaterial({ color: 0x4f6630, roughness: 1, metalness: 0 }));

    // --- ground ----------------------------------------------------------
    const floorMap = this.track(floorTexture(rng));
    floorMap.repeat.set(9, 9);
    const ground = new THREE.Mesh(
      this.track(new THREE.RingGeometry(7.9, 21, 96, 2)),
      this.track(new THREE.MeshStandardMaterial({ map: floorMap, bumpMap: floorMap, bumpScale: 1.4, color: 0xc4b8a4, roughness: 1, metalness: 0 })),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.615;
    ground.receiveShadow = true;
    this.ground = ground;
    this.group.add(ground);

    // --- trees -----------------------------------------------------------
    const spots: Spot[] = [];
    const free = (x: number, z: number, gap: number) => spots.every((s) => (s.x - x) ** 2 + (s.z - z) ** 2 > gap * gap);
    const scatter = (count: number, inner: number, outer: number, gap: number, bias: number): Spot[] => {
      const out: Spot[] = [];
      for (let tries = 0; out.length < count && tries < count * 40; tries++) {
        const a = rng() * Math.PI * 2;
        const r = inner + Math.pow(rng(), bias) * (outer - inner);
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (!free(x, z, gap)) continue;
        const spot = { x, z, r };
        spots.push(spot);
        out.push(spot);
      }
      return out.sort((p, q) => p.r - q.r);
    };
    const place = (meshes: THREE.InstancedMesh[], list: Spot[], scale: (s: Spot) => number, tint: () => THREE.Color | null, sink = 0.15) => {
      const dummy = new THREE.Object3D();
      list.forEach((s, i) => {
        const k = scale(s);
        dummy.position.set(s.x, terrainHeight(s.x, s.z) + PLAIN_Y - sink, s.z);
        dummy.rotation.set((rng() - 0.5) * 0.04, rng() * Math.PI * 2, (rng() - 0.5) * 0.04);
        dummy.scale.setScalar(k);
        dummy.updateMatrix();
        const c = tint();
        for (const m of meshes) {
          if (i >= m.instanceMatrix.count) continue;
          m.setMatrixAt(i, dummy.matrix);
          if (c && m.material !== woodMat) m.setColorAt(i, c);
        }
      });
      for (const m of meshes) {
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
      }
    };
    const leafTint = (h: number, spread: number) => () => new THREE.Color().setHSL(h + (rng() - 0.5) * spread, 0.3 + rng() * 0.25, 0.42 + rng() * 0.14);

    // Several variants of each species, instanced, so no two neighbours match.
    const oakSpots = scatter(MAX_OAKS, 15, 70, 5.2, 1.5);
    const spruceSpots = scatter(MAX_SPRUCES, 14.5, 88, 3.6, 1.25);
    const variants = 3;
    for (let v = 0; v < variants; v++) {
      const oak = oakTemplate(rng);
      const mine = oakSpots.filter((_, i) => i % variants === v);
      const wood = this.add(oak.wood, woodMat, mine.length, 0.4);
      const leaves = this.add(oak.leaves, oakLeaf, mine.length, 0.4);
      place([wood, leaves], mine, (s) => 0.95 + rng() * 0.45 + Math.max(0, s.r - 30) * 0.004, leafTint(0.25, 0.06));
      const spruce = spruceTemplate(rng);
      const theirs = spruceSpots.filter((_, i) => i % variants === v);
      const sw = this.add(spruce.wood, woodMat, theirs.length, 0.4);
      const sl = this.add(spruce.leaves, needles, theirs.length, 0.4);
      place([sw, sl], theirs, (s) => 0.85 + rng() * 0.4 + Math.max(0, s.r - 25) * 0.005, () => new THREE.Color().setHSL(0.36 + (rng() - 0.5) * 0.05, 0.24 + rng() * 0.2, 0.43 + rng() * 0.12));
    }

    // --- understory ------------------------------------------------------
    const bush = bushGeometry(rng);
    const bushSpots = scatter(MAX_BUSHES, 10.5, 40, 1.6, 1.3);
    const bushWood = this.add(bush.wood, woodMat, bushSpots.length, 0.2);
    const bushLeaves = this.add(bush.leaves, bushMat, bushSpots.length, 0.2);
    place([bushWood, bushLeaves], bushSpots, () => 0.7 + rng() * 0.9, leafTint(0.24, 0.08), 0.05);

    const ferns = this.add(fernGeometry(rng), fernMat, MAX_FERNS, 0.25);
    const grass = this.add(grassGeometry(), grassMat, MAX_GRASS, 0.2);
    const groundSpots = (count: number, inner: number, outer: number): Spot[] => {
      const out: Spot[] = [];
      for (let i = 0; i < count; i++) {
        const a = rng() * Math.PI * 2;
        const r = inner + Math.pow(rng(), 1.6) * (outer - inner);
        out.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, r });
      }
      return out.sort((p, q) => p.r - q.r);
    };
    place([ferns], groundSpots(MAX_FERNS, 8.6, 46), (s) => 0.7 + rng() * 0.7 + (s.r < 10 ? -0.25 : 0), () => new THREE.Color().setHSL(0.24 + (rng() - 0.5) * 0.05, 0.4, 0.42 + rng() * 0.12), 0.02);
    place([grass], groundSpots(MAX_GRASS, 8.15, 34), () => 0.6 + rng() * 0.9, () => new THREE.Color().setHSL(0.2 + rng() * 0.06, 0.35, 0.5 + rng() * 0.12), 0.02);

    // Mossy boulders and fallen trunks.
    const rocks = this.add(fieldstone(1, 10), rockMat, MAX_ROCKS, 0.4);
    const mossCaps = this.add(new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.42), mossMat, MAX_ROCKS, 0.4);
    const rockSpots = scatter(MAX_ROCKS, 9.2, 50, 1.8, 1.4);
    const dummy = new THREE.Object3D();
    rockSpots.forEach((s, i) => {
      const k = 0.35 + rng() * 0.9;
      const flat = 0.55 + rng() * 0.25;
      dummy.position.set(s.x, terrainHeight(s.x, s.z) + PLAIN_Y + k * flat * 0.25, s.z);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      dummy.scale.set(k * (1 + rng() * 0.4), k * flat, k);
      dummy.updateMatrix();
      rocks.setMatrixAt(i, dummy.matrix);
      dummy.position.y += k * flat * 0.06;
      dummy.scale.multiplyScalar(1.03);
      dummy.updateMatrix();
      mossCaps.setMatrixAt(i, dummy.matrix);
    });
    rocks.instanceMatrix.needsUpdate = mossCaps.instanceMatrix.needsUpdate = true;

    const logs = this.add(logGeometry(rng), woodMat, MAX_LOGS, 0.5);
    const logSpots = scatter(MAX_LOGS, 12, 45, 4, 1.2);
    logSpots.forEach((s, i) => {
      const k = 0.8 + rng() * 0.5;
      dummy.position.set(s.x, terrainHeight(s.x, s.z) + PLAIN_Y + 0.22 * k, s.z);
      dummy.rotation.set(0, Math.atan2(s.x, s.z) + Math.PI / 2 + (rng() - 0.5) * 1.2, (rng() - 0.5) * 0.06);
      dummy.scale.setScalar(k);
      dummy.updateMatrix();
      logs.setMatrixAt(i, dummy.matrix);
    });
    logs.instanceMatrix.needsUpdate = true;

    // --- atmosphere ------------------------------------------------------
    const shaft = this.track(shaftTexture());
    const beamGeo = this.track(new THREE.PlaneGeometry(3.4, 26));
    for (let i = 0; i < BEAM_COUNT; i++) {
      const material = this.track(new THREE.MeshBasicMaterial({
        map: shaft, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide, opacity: 0.2, fog: false, color: 0xfff0c8,
      }));
      this.beamMaterials.push(material);
      const beam = new THREE.Mesh(beamGeo, material);
      const a = (i / BEAM_COUNT) * Math.PI * 2 + rng() * 0.6;
      const r = 10 + rng() * 9;
      beam.position.set(Math.cos(a) * r, 9.5, Math.sin(a) * r);
      beam.rotation.order = "YXZ";
      beam.scale.set(0.6 + rng() * 0.9, 1, 1);
      beam.userData.tilt = 0.32 + rng() * 0.12;
      beam.renderOrder = 2;
      this.beams.push(beam);
      this.group.add(beam);
    }

    const wisp = this.track(mistTexture(rng));
    for (let i = 0; i < MAX_MIST; i++) {
      const material = this.track(new THREE.SpriteMaterial({ map: wisp, color: 0xdfe6dc, transparent: true, depthWrite: false, opacity: 0.5 + rng() * 0.4 }));
      const sprite = new THREE.Sprite(material);
      const a = rng() * Math.PI * 2, r = 15 + rng() * 32;
      sprite.position.set(Math.cos(a) * r, 0.6 + rng() * 2.2, Math.sin(a) * r);
      sprite.scale.set(14 + rng() * 12, 4 + rng() * 3, 1);
      sprite.userData.drift = (rng() - 0.5) * 0.25;
      sprite.userData.angle = a;
      sprite.userData.radius = r;
      this.mist.push(sprite);
      this.group.add(sprite);
    }

    const positions = new Float32Array(MAX_MOTES * 3);
    this.moteDrift = new Float32Array(MAX_MOTES);
    for (let i = 0; i < MAX_MOTES; i++) {
      positions[i * 3] = (rng() - 0.5) * 36;
      positions[i * 3 + 1] = rng() * 10;
      positions[i * 3 + 2] = (rng() - 0.5) * 36;
      this.moteDrift[i] = 0.05 + rng() * 0.2;
    }
    const moteGeo = this.track(new THREE.BufferGeometry());
    moteGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const motes = new THREE.Points(moteGeo, this.track(new THREE.PointsMaterial({
      size: 0.08, map: this.track(sparkTexture()), color: 0xfff2cc, transparent: true, opacity: 0.4,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
    })));
    motes.frustumCulled = false;
    this.motes = motes;
    this.group.add(motes);
  }

  /** Shown only on maps that are staged in the woods. */
  applyArena(look: ArenaLook): void {
    this.staged = !!look.wilds;
    this.group.visible = this.staged;
  }

  applyQuality(preset: QualityPreset): void {
    const settings = QUALITY_SETTINGS[preset];
    const density = preset === "low" ? 0.42 : preset === "medium" ? 0.7 : preset === "high" ? 0.9 : 1;
    for (const { mesh, max, floor } of this.instanced) mesh.count = Math.min(max, Math.round(max * Math.max(floor, density)));
    this.beamsAllowed = settings.lightShafts;
    for (const beam of this.beams) beam.visible = this.beamsAllowed;
    this.mistAllowed = preset !== "low";
    for (const sprite of this.mist) sprite.visible = this.mistAllowed;
    if (this.motes) {
      const count = Math.min(MAX_MOTES, Math.round(settings.dustCount * 0.3));
      this.motes.visible = count > 0;
      this.motes.geometry.setDrawRange(0, count);
    }
  }

  update(delta: number, camera: THREE.Camera): void {
    if (!this.group.visible) return;
    this.elapsed += delta;
    this.time.value = this.elapsed;

    this.beams.forEach((beam, i) => {
      if (!beam.visible) return;
      beam.rotation.y = Math.atan2(camera.position.x - beam.position.x, camera.position.z - beam.position.z);
      beam.rotation.z = beam.userData.tilt;
      this.beamMaterials[i].opacity = 0.17 * (0.7 + Math.sin(this.elapsed * 0.4 + i * 1.7) * 0.3);
    });

    if (this.mistAllowed)
      for (const sprite of this.mist) {
        sprite.userData.angle += sprite.userData.drift * delta * 0.05;
        sprite.position.x = Math.cos(sprite.userData.angle) * sprite.userData.radius;
        sprite.position.z = Math.sin(sprite.userData.angle) * sprite.userData.radius;
      }

    if (this.motes?.visible) {
      const attribute = this.motes.geometry.getAttribute("position") as THREE.BufferAttribute;
      const array = attribute.array as Float32Array;
      const count = this.motes.geometry.drawRange.count;
      for (let i = 0; i < count; i++) {
        array[i * 3] += Math.sin(this.elapsed * 0.4 + i) * 0.003;
        array[i * 3 + 1] += (this.moteDrift[i] - 0.1) * delta * 0.5;
        array[i * 3 + 2] += Math.cos(this.elapsed * 0.35 + i * 0.7) * 0.003;
        if (array[i * 3 + 1] > 10 || array[i * 3 + 1] < 0) array[i * 3 + 1] = array[i * 3 + 1] < 0 ? 9.5 : 0.3;
      }
      attribute.needsUpdate = true;
    }
  }

  /** True while the woods are the staged map. */
  get active(): boolean {
    return this.staged;
  }

  dispose(): void {
    for (const { mesh } of this.instanced) mesh.dispose();
    for (const item of this.disposables) item.dispose();
    this.disposables = [];
    this.instanced = [];
    this.beams = [];
    this.mist = [];
    this.group.clear();
  }
}
