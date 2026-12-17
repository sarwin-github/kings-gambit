import * as T from "three";
import type { PieceKind } from "../../core/types";
import { settleUnderCloak } from "./cloak";
import {
  HOMESPUN_DENSITY, faceRelief, homespunNormal, strandMaps, wizardAtlas, wizardUV,
  type WizardAtlas, type WizardSurface,
} from "./wizardSurfaces";

/**
 * Real surfaces for the wizards (every rank but the queen, who is being
 * rebuilt separately and is left exactly as gradeWizards leaves her). Run
 * once per build in armyFigures.figure(), after gradeWizards and the hand
 * props, so colours are final and every mesh is present.
 *
 * The Templars' approach (anatomy/gradeTemplars), reused:
 * - Hood, capelet, cloak, trim and clasp ("Livery", vertex-coloured over
 *   finishPlate's four-layer UVs) are re-projected into the Templar atlas
 *   (anatomy/templarSurfaces) from the figure's final shape, at its fixed
 *   texel density on both axes, centred per part: wool with warp and weft
 *   slubs and stains, hammered metal for the gilt, leather for hair and
 *   straps. True normal and roughness/metalness maps replace the old bump.
 * - The scanned robe and its sleeves keep the painted scan (and its gilt
 *   map) and take a homespun normal map on a second, projected UV set, so
 *   the weave has one size everywhere (anatomy/wizardSurfaces).
 * - Cord and shoes ("RegaliaCord") take the atlas's wool and leather.
 * - Beards take strand maps; faces a relief map from their own scan.
 * - Staff heads and the tome take hammered metal, wood and leather.
 * Colour: slight dye variation, cloth darkening from the ground up, stained
 * hems, rubbed gilt; each side's palette is kept.
 */
export function finishWizard(scene: T.Object3D, rank: PieceKind, white: boolean) {
  if (rank === "q") return;
  // The robe's back hem, in the finished shape, settled under the cloak
  // (anatomy/cloak): an overlap seen while grading, fixed at its source.
  if (rank === "k" || rank === "r") settleUnderCloak(scene);
  scene.updateMatrixWorld(true);
  const atlas = wizardAtlas();
  const meshes: T.Mesh[] = [];
  scene.traverse((o) => {
    if ((o as T.Mesh).isMesh) meshes.push(o as T.Mesh);
  });
  for (const mesh of meshes) {
    const mat = mesh.material as T.MeshStandardMaterial;
    if (Array.isArray(mat) || !mat?.isMeshStandardMaterial) continue;
    const name = mesh.name;
    if (name === "Livery") livery(mesh, mat, atlas, white);
    else if (name === "robes") robe(mesh, mat, white);
    else if (name === "Sleeves") sleeves(mesh, white);
    else if (name === "RegaliaCord") cordAndShoes(mesh, mat, atlas);
    else if (name === "Beard") beard(mesh, mat);
    else if (name.startsWith("Portrait-")) face(mesh, mat);
    else if (name === "StaffKhakkhara" || name === "StaffBrazier" || name === "TomeBrass") prop(mesh, mat, atlas, "steel");
    else if (name === "StaffRoots") prop(mesh, mat, atlas, "wood");
    else if (name === "TomeCover") prop(mesh, mat, atlas, "leather");
  }
}

// ---------------------------------------------------------------------------
// Noise and helpers.

function hash(x: number, y: number, z: number) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
function noise(x: number, y: number, z: number) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const at = (i: number, j: number, k: number) => hash(ix + i, iy + j, iz + k);
  return lerp(
    lerp(lerp(at(0, 0, 0), at(1, 0, 0), u), lerp(at(0, 1, 0), at(1, 1, 0), u), v),
    lerp(lerp(at(0, 0, 1), at(1, 0, 1), u), lerp(at(0, 1, 1), at(1, 1, 1), u), v),
    w,
  );
}
const fbm = (x: number, y: number, z: number) =>
  0.6 * noise(x, y, z) + 0.3 * noise(2.1 * x + 5.3, 2.1 * y, 2.1 * z) + 0.1 * noise(4.7 * x, 4.7 * y + 1.7, 4.7 * z);
const smooth = T.MathUtils.smoothstep;

/** Connected parts of a mesh (union-find over its triangles). */
function components(g: T.BufferGeometry) {
  const n = g.getAttribute("position").count;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const join = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  const index = g.index;
  if (index)
    for (let t = 0; t + 2 < index.count; t += 3) {
      join(index.getX(t), index.getX(t + 1));
      join(index.getX(t), index.getX(t + 2));
    }
  else for (let t = 0; t + 2 < n; t += 3) join(t, t + 1), join(t, t + 2);
  for (let i = 0; i < n; i++) parent[i] = find(i);
  return parent;
}

type Attr = T.BufferAttribute | T.InterleavedBufferAttribute;
/**
 * The Templars' isotropic projection (gradeTemplars), with a third axis:
 * front and back faces map (x, y), side faces (z, y), and faces turned up
 * or down (shoulders, the capelet's top, the hood's crown) map (x, z), so a
 * sloping shoulder is not one stretched texel row. Blended by a sharpened
 * facing, so the band where projections mix is as narrow as the mesh allows.
 */
function project(p: Attr, nrm: Attr | undefined, i: number): [number, number] {
  const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
  const nx = nrm ? nrm.getX(i) : 0, ny = nrm ? nrm.getY(i) : 0, nz = nrm ? nrm.getZ(i) : 1;
  const wx = nx ** 4, wy = ny ** 4, wz = nz ** 4, sum = wx + wy + wz;
  if (sum < 1e-4) return [x, y + 0.2 * z];
  const across = (x * (wz + wy) + z * Math.sign(nx) * wx) / sum;
  const up = ((y + 0.2 * z) * (wx + wz) + (y - z * Math.sign(ny)) * wy) / sum;
  return [across, up];
}

/**
 * Lay a draped part out flat as if it were a cone about a vertical axis
 * through its middle (a cylinder when the apex is far): for a cone this is an
 * exact development, so the weave keeps one size and direction everywhere,
 * near enough for a hood's crown or a capelet's slope. The apex height is
 * the one that fits the part best; the seam lies in its widest gap (a
 * cloak's open front, a hood's face opening). Returns (U, V) per vertex of
 * `list`, U centred on 0, or null for a part too small to need it.
 */
function develop(p: Attr, list: number[]): Float32Array | null {
  let cx = 0, cz = 0, top = -Infinity, lo = Infinity;
  for (const i of list) {
    cx += p.getX(i);
    cz += p.getZ(i);
    top = Math.max(top, p.getY(i));
    lo = Math.min(lo, p.getY(i));
  }
  cx /= list.length;
  cz /= list.length;
  let reach = 0;
  for (const i of list) reach = Math.max(reach, Math.hypot(p.getX(i) - cx, p.getZ(i) - cz));
  if (Math.max(reach, top - lo) < 0.08) return null;
  // The apex: the height above the part whose cone best fits it (the least
  // spread of sin(half-angle) = r / d over its vertices).
  let apex = top + 4, slope = 0, best = Infinity;
  for (const h of [0.01, 0.03, 0.06, 0.1, 0.16, 0.25, 0.4, 0.7, 1.2, 2.5, 5]) {
    let sum = 0, sum2 = 0;
    for (const i of list) {
      const r = Math.hypot(p.getX(i) - cx, p.getZ(i) - cz), d = Math.hypot(r, top + h - p.getY(i));
      const k = r / Math.max(d, 1e-6);
      sum += k;
      sum2 += k * k;
    }
    const mean = sum / list.length, spread = sum2 / list.length - mean * mean;
    if (spread < best) {
      best = spread;
      apex = top + h;
      slope = mean;
    }
  }
  // The seam: the middle of the emptiest of 36 sectors round the axis.
  const bins = new Array<number>(36).fill(0);
  const angle = (i: number) => Math.atan2(p.getX(i) - cx, p.getZ(i) - cz);
  for (const i of list) bins[Math.min(35, Math.floor(((angle(i) + Math.PI) / (2 * Math.PI)) * 36))]++;
  const empty = bins.indexOf(Math.min(...bins));
  const seam = ((empty + 0.5) / 36) * 2 * Math.PI - Math.PI;
  const out = new Float32Array(2 * list.length);
  let mean = 0;
  list.forEach((i, k) => {
    const r = Math.hypot(p.getX(i) - cx, p.getZ(i) - cz), d = Math.hypot(r, apex - p.getY(i));
    let a = angle(i) - seam - Math.PI;
    a -= 2 * Math.PI * Math.round(a / (2 * Math.PI));
    const phi = a * slope;
    out[2 * k] = d * Math.sin(phi);
    out[2 * k + 1] = -d * Math.cos(phi);
    mean += out[2 * k];
  });
  mean /= list.length;
  for (let k = 0; k < list.length; k++) out[2 * k] -= mean;
  return out;
}

function useAtlas(mat: T.MeshStandardMaterial, atlas: WizardAtlas, relief = 1) {
  mat.map = atlas.map;
  mat.roughnessMap = atlas.surface;
  mat.metalnessMap = atlas.surface;
  mat.normalMap = atlas.normal;
  mat.normalScale.set(relief, relief);
  mat.bumpMap = null;
  mat.roughness = 1;
  mat.metalness = 1;
  mat.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// Hood, capelet, cloak, trim, clasp: the vertex-coloured body mesh.

const LAYER_SURFACE: WizardSurface[] = ["steel", "wool", "steel", "leather"];

function livery(mesh: T.Mesh, mat: T.MeshStandardMaterial, atlas: WizardAtlas, white: boolean) {
  const g = mesh.geometry;
  const uv = g.getAttribute("uv") as T.BufferAttribute | undefined;
  const c = g.getAttribute("color") as T.BufferAttribute | undefined;
  const p = g.getAttribute("position"), nrm = g.getAttribute("normal");
  // Only the finishPlate layout (the shared armour atlas) is re-projected.
  if (!uv || !c || !(mat.map instanceof T.DataTexture)) return;
  const n = p.count;
  const part = components(g);
  type Part = { votes: number[]; across: number; count: number; lo: number; hi: number };
  const parts = new Map<number, Part>();
  const projected = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) {
    let s = parts.get(part[i]);
    if (!s) parts.set(part[i], (s = { votes: [0, 0, 0, 0], across: 0, count: 0, lo: Infinity, hi: -Infinity }));
    s.votes[Math.min(3, Math.max(0, Math.floor(uv.getX(i) * 4)))]++;
    const [a, b] = project(p, nrm, i);
    projected[2 * i] = a;
    projected[2 * i + 1] = b;
    s.across += a;
    s.count++;
    s.lo = Math.min(s.lo, p.getY(i));
    s.hi = Math.max(s.hi, p.getY(i));
  }
  // Large cloth parts (hood, capelet, cloak) are developed like cones
  // instead (develop()): no shear where the planar projections would blend.
  const lists = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const list = lists.get(part[i]);
    if (list) list.push(i);
    else lists.set(part[i], [i]);
  }
  for (const [id, list] of lists) {
    const s = parts.get(id)!;
    if (s.votes.indexOf(Math.max(...s.votes)) !== 1 || list.length < 60) continue;
    const flat = develop(p, list);
    if (!flat) continue;
    list.forEach((i, k) => {
      projected[2 * i] = flat[2 * k];
      projected[2 * i + 1] = flat[2 * k + 1];
    });
    s.across = 0;
  }
  for (let i = 0; i < n; i++) {
    const s = parts.get(part[i])!;
    const layer = s.votes.indexOf(Math.max(...s.votes));
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    let r = c.getX(i), gg = c.getY(i), b = c.getZ(i);
    if (layer === 1) {
      // Wool: uneven dye from one dip to the next, darker and dustier from
      // the ground up, and a ragged, stained band along each long hem.
      const dye = (0.88 + 0.2 * fbm(7 * x + 1.3, 5 * y, 7 * z)) * (0.95 + 0.1 * fbm(23 * x, 23 * y + 5, 23 * z));
      const ground = 0.84 + 0.16 * smooth(y, 0.02, 0.85);
      let k = dye * ground;
      if (s.hi - s.lo > 0.14 && y - s.lo < 0.06) {
        const ragged = 0.02 + 0.03 * noise(70 * x, 9 * y, 70 * z);
        k *= 1 - (white ? 0.26 : 0.12) * (1 - smooth(y - s.lo, 0, ragged));
      }
      // The pale side's wool yellows a touch where it is handled and dirty.
      r *= k;
      gg *= k * (white ? 0.985 : 1);
      b *= k * (white ? 0.95 : 1);
    } else if (layer === 0) {
      // Gilt on the hammered-metal column (whose albedo is darker than the
      // old atlas's): lifted back, then rubbed unevenly.
      const rub = 1.04 + 0.14 * fbm(19 * x, 19 * y + 3, 19 * z);
      r *= rub;
      gg *= rub;
      b *= rub * 0.97;
    }
    c.setXYZ(i, r, gg, b);
    const [cs, cn] = [s.across, s.count];
    uv.setXY(i, ...wizardUV(LAYER_SURFACE[layer], projected[2 * i] - cs / cn, projected[2 * i + 1]));
  }
  c.needsUpdate = true;
  uv.needsUpdate = true;
  useAtlas(mat, atlas, 1.2);
  mat.envMapIntensity = 0.9;
}

// ---------------------------------------------------------------------------
// The scanned robe (arms, hands and staff included) and its sleeves.

/** A projected second UV set (uv1) for the homespun normal map. */
function weaveUV(g: T.BufferGeometry, cloth: (i: number) => boolean) {
  const p = g.getAttribute("position"), nrm = g.getAttribute("normal");
  const k = HOMESPUN_DENSITY / 256;
  const uv1 = new Float32Array(2 * p.count);
  for (let i = 0; i < p.count; i++) {
    // Skin, staffs and shoes get one constant texel: zero UV gradient, so
    // three.js leaves their normal unperturbed.
    if (!cloth(i)) continue;
    const [a, b] = project(p, nrm, i);
    uv1[2 * i] = a * k;
    uv1[2 * i + 1] = b * k;
  }
  g.setAttribute("uv1", new T.BufferAttribute(uv1, 2));
}

function robe(mesh: T.Mesh, mat: T.MeshStandardMaterial, white: boolean) {
  const g = mesh.geometry;
  const tag = g.userData.wizard as { part: Uint8Array } | undefined;
  const c = g.getAttribute("color") as T.BufferAttribute | undefined;
  const p = g.getAttribute("position");
  if (!tag || !c) return;
  weaveUV(g, (i) => tag.part[i] === 0);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    let r = c.getX(i), gg = c.getY(i), b = c.getZ(i);
    if (tag.part[i] === 0) {
      // Dye and fulling vary across the cloth; it darkens from the ground up.
      const k = (0.93 + 0.12 * fbm(6 * x + 4, 4 * y, 6 * z)) * (0.86 + 0.14 * smooth(y, 0.05, 0.9));
      r *= k;
      gg *= k;
      b *= k * (white ? 0.98 : 1);
    } else if (tag.part[i] >= 2) {
      // Staffs: gilt tarnished unevenly and darkened where it is gripped,
      // wood weathered in long streaks along the grain.
      const streak = fbm(5 * x, 38 * y, 5 * z);
      const k = 0.74 + 0.3 * streak;
      r *= k;
      gg *= k * 0.98;
      b *= k * 0.94;
    } else if (tag.part[i] === 1 && y > 0.3) {
      // Skin: weathered and uneven, ruddier over the knuckles and backs of
      // the hands, never one smooth tone.
      const m = fbm(40 * x, 40 * y + 7, 40 * z);
      const ruddy = smooth(fbm(18 * x + 2, 18 * y, 18 * z), 0.45, 0.8);
      const k = 0.9 + 0.16 * m;
      r *= k * (1 + 0.06 * ruddy);
      gg *= k * (1 - 0.04 * ruddy);
      b *= k * (1 - 0.06 * ruddy);
    }
    c.setXYZ(i, r, gg, b);
  }
  c.needsUpdate = true;
  mat.normalMap = homespunNormal();
  mat.normalScale.set(1, 1);
  mat.needsUpdate = true;
}

function sleeves(mesh: T.Mesh, white: boolean) {
  const g = mesh.geometry;
  const c = g.getAttribute("color") as T.BufferAttribute | undefined;
  const p = g.getAttribute("position");
  weaveUV(g, () => true);
  if (!c) return;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // The sleeves sample one flat texel of the scan: give them the robe's
    // uneven dye, and grime at the cuffs, where hands work.
    const k = 0.92 + 0.14 * fbm(6 * x + 4, 4 * y, 6 * z);
    c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k * (white ? 0.98 : 1));
  }
  c.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// The waist cord (wool) and the shoes (leather).

function cordAndShoes(mesh: T.Mesh, mat: T.MeshStandardMaterial, atlas: WizardAtlas) {
  const g = mesh.geometry;
  const p = g.getAttribute("position"), nrm = g.getAttribute("normal");
  const c = g.getAttribute("color") as T.BufferAttribute | undefined;
  if (!c) return;
  const n = p.count;
  const part = components(g);
  const top = new Map<number, number>(), centre = new Map<number, [number, number]>();
  const projected = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) {
    top.set(part[i], Math.max(top.get(part[i]) ?? -Infinity, p.getY(i)));
    const [a, b] = project(p, nrm, i);
    projected[2 * i] = a;
    projected[2 * i + 1] = b;
    const e = centre.get(part[i]) ?? [0, 0];
    e[0] += a;
    e[1]++;
    centre.set(part[i], e);
  }
  const uv = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) {
    // Shoes sit at the floor; everything else is the cord and its tassels.
    const shoe = top.get(part[i])! < 0.2;
    const [cs, cn] = centre.get(part[i])!;
    const [u, v] = wizardUV(shoe ? "leather" : "wool", projected[2 * i] - cs / cn, projected[2 * i + 1]);
    uv[2 * i] = u;
    uv[2 * i + 1] = v;
    // The atlas's wool and leather are pale-ish multipliers: keep the cord's
    // and the shoes' own colour about where it was.
    const k = shoe ? 1.3 : 1.02;
    c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k);
  }
  c.needsUpdate = true;
  g.setAttribute("uv", new T.BufferAttribute(uv, 2));
  useAtlas(mat, atlas, 1.2);
}

// ---------------------------------------------------------------------------
// Hair and skin.

function beard(mesh: T.Mesh, mat: T.MeshStandardMaterial) {
  if (!mesh.geometry.getAttribute("uv")) return;
  const s = strandMaps();
  mat.map = s.map;
  mat.roughnessMap = s.surface;
  mat.normalMap = s.normal;
  mat.normalScale.set(1, 1);
  mat.roughness = 1;
  mat.envMapIntensity = 0.7;
  mat.userData.portrait = true;
  mat.needsUpdate = true;
}

function face(mesh: T.Mesh, mat: T.MeshStandardMaterial) {
  const id = mesh.name.slice("Portrait-".length);
  const relief = faceRelief(id);
  if (!relief || !mat.map) return;
  mat.normalMap = relief;
  mat.normalScale.set(0.8, 0.8);
  // Skin: a soft sheen on the high spots, never wax.
  mat.roughness = 0.7;
  mat.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// Small cast and carved props: staff heads, the tome.

function prop(mesh: T.Mesh, mat: T.MeshStandardMaterial, atlas: WizardAtlas, surface: WizardSurface) {
  const g = mesh.geometry;
  const p = g.getAttribute("position"), nrm = g.getAttribute("normal");
  if (!nrm) return;
  // Each face projected along its own dominant axis (these are flat-shaded
  // or boxy), so no face is smeared.
  const uv = new Float32Array(2 * p.count);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const ax = Math.abs(nrm.getX(i)), ay = Math.abs(nrm.getY(i)), az = Math.abs(nrm.getZ(i));
    const [a, b] = ax >= ay && ax >= az ? [z, y] : ay >= az ? [x, z] : [x, y];
    [uv[2 * i], uv[2 * i + 1]] = wizardUV(surface, a, b);
  }
  g.setAttribute("uv", new T.BufferAttribute(uv, 2));
  const metal = surface === "steel";
  // The atlas albedo multiplies the material colour: lift it back.
  mat.color.multiplyScalar(metal ? 1.35 : surface === "leather" ? 1.3 : 1.2);
  useAtlas(mat, atlas, 1);
  mat.userData.portrait = true;
}
