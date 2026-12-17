import * as T from "three";
import type { PieceKind } from "../../core/types";
import {
  BOARD_SENTINEL, PAINT_SENTINEL, plateSurfaces, templarAtlas, templarU, templarUV, woolNormal,
  type TemplarAtlas,
} from "./templarSurfaces";

/**
 * Final colour and shading pass for the templars figures, run once per build
 * after every bake (occlusion, edges, hide) in armyFigures.figure(): vertex
 * colours and materials are final here, so this is where the army's palette,
 * value range and surface finish are graded.
 *
 * The look is hand-forged and campaign-worn rather than polished: steel that
 * is darker and duller, mottled by the hammer and the forge, rusting brown in
 * its crevices and rubbed bright only on its edges; mail dark with oil and
 * grime; wool and linen the colour of undyed, sun-faded cloth, dirtied toward
 * the hem; leather and wood matte and earthy; the order's crosses a deep
 * madder red; brass dull and brown.
 *
 * Every part arrives flat-coloured, and the bakes only scale those colours,
 * so a vertex's hue still says what it is: brass, a red cross, wood, steel.
 * Its atlas layer (uv.x quarter, armorSurface finishPlate) says how it was
 * surfaced: plate, cloth, mail or leather. Painted crosses and wooden hafts
 * were surfaced as plate (metallic); here they move to the cloth and leather
 * layers, so they read as paint and wood rather than tinted metal.
 *
 * Only vertex colours, UVs and material constants change, and the atlas is
 * swapped for a graded copy (still a DataTexture): pieces.ts applyFactionLook
 * leaves such livery materials untouched, so the grade carries onto the board.
 */
export function gradeTemplars(scene: T.Object3D, rank: PieceKind, white: boolean) {
  const queen = rank === "q";
  // The archer and lancer wear the fine coif (armorSurfaces' "coif" atlas).
  const coif = rank === "b" || rank === "n";
  const meshes: T.Mesh[] = [];
  scene.traverse((o) => {
    if ((o as T.Mesh).isMesh) meshes.push(o as T.Mesh);
  });
  let bodyAtlas: Atlas | null = null;
  // The body first: loose kit borrows its atlas.
  meshes.sort((a, b) => Number(b.name === "Livery") - Number(a.name === "Livery"));
  for (const mesh of meshes) {
    const mat = mesh.material as T.MeshStandardMaterial;
    if (Array.isArray(mat) || !mat?.isMeshStandardMaterial) continue;
    const g = mesh.geometry;
    if (mesh.name === "Livery" || mesh.name === "Skirt") {
      gradeLivery(g, white, queen);
      bodyAtlas = gradedAtlas(mat, coif);
      useAtlas(mat, bodyAtlas);
      // One response for the whole order: the archer and lancer had their
      // own, glossier and less metallic, constants.
      mat.roughness = 1;
      mat.metalness = 1;
      mat.envMapIntensity = 0.85;
      mat.needsUpdate = true;
    } else if (mesh.name === "WarSpear" || mesh.name.endsWith("Quiver")) {
      gradeLivery(g, white, false, true);
      // Classify its parts onto the graded atlas: ash haft, iron head, brass.
      if (g.getAttribute("uv")) {
        useAtlas(mat, bodyAtlas);
        mat.roughness = 1;
        mat.metalness = 1;
        mat.envMapIntensity = 0.85;
        mat.needsUpdate = true;
      }
    } else if (mesh.name === "plate") {
      // The scanned leg and hip harness: painted texture, one finish.
      tint(g, white ? [0.86, 0.84, 0.8] : [0.9, 0.88, 0.85]);
      mud(g, false);
      const surfaces = plateSurfaces();
      if (surfaces) {
        // Graded scan (anatomy/templarSurfaces): true metal on the steel,
        // dielectric leather, varied roughness and real relief.
        mat.map = surfaces.map;
        mat.roughnessMap = surfaces.surface;
        mat.metalnessMap = surfaces.surface;
        mat.normalMap = surfaces.normal;
        mat.normalScale.set(1, 1);
        mat.roughness = 1;
        mat.metalness = 1;
        mat.needsUpdate = true;
      } else {
        mat.roughness = 0.64;
        mat.metalness = 0.62;
      }
      mat.envMapIntensity = 0.8;
    } else if (mesh.name === "plate-cape") {
      // Undyed wool: warm, a little grey, grimed toward the hem.
      wool(g, white);
      mud(g, true);
      mat.roughness = 0.96;
      mat.envMapIntensity = 0.4;
      mat.normalMap = woolNormal();
      mat.normalScale.set(0.7, 0.7);
      mat.needsUpdate = true;
    } else if (mesh.name === "Regalia" || mesh.name === "RegaliaHip") {
      // Hand-worked gold on the atlas's metal, the scabbard's leather and the
      // enamelled crosses matte: one material, so give it the atlas.
      const pos = g.getAttribute("position");
      if (!g.getAttribute("uv"))
        g.setAttribute("uv", new T.BufferAttribute(Float32Array.from({ length: 2 * pos.count }, (_, k) => (k % 2 ? 2.35 * pos.getY(k >> 1) : 0.5)), 2));
      gradeLivery(g, white, false, true, true);
      useAtlas(mat, bodyAtlas);
      mat.roughness = 1;
      mat.metalness = 1;
      mat.envMapIntensity = 0.85;
      mat.needsUpdate = true;
    } else if (mesh.name === "NeckCloth") {
      // The king's neckcloth (portraits.ts) in his side's linen: undyed for
      // white, the collar lining's soot-black for black.
      mat.color.setHex(white ? 0xc9bea6 : 0x3b393d);
    } else if (mat.userData.portrait && mat.color && !mat.map && mat.metalness > 0.3) {
      // The crown and diadem: old, softly worn gold.
      mat.roughness = Math.max(mat.roughness, 0.48);
      mat.color.multiply(new T.Color(0.88, 0.83, 0.74));
    }
  }
}

// ---------------------------------------------------------------------------

type RGB = [number, number, number];

/** A smooth, cheap 3D value noise in [0, 1]: hammer and forge mottling. */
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
const LUM = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Deep madder red (linear), the order's dye. */
const MADDER = new T.Color(0x74170e);
/** Rust and grime (linear) worked into steel crevices. */
const RUST = new T.Color(0x5e4636);
/** Oily, sooty grime on mail. */
const OIL: RGB = [0.72, 0.68, 0.61];

function tint(g: T.BufferGeometry, k: RGB) {
  const c = g.getAttribute("color");
  if (!c) return;
  for (let i = 0; i < c.count; i++) c.setXYZ(i, c.getX(i) * k[0], c.getY(i) * k[1], c.getZ(i) * k[2]);
  c.needsUpdate = true;
}

/** Undyed wool or linen: off-white or a sooty brown-black, dirty at the hem. */
function wool(g: T.BufferGeometry, white: boolean) {
  const c = g.getAttribute("color"), p = g.getAttribute("position");
  if (!c) return;
  for (let i = 0; i < c.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = cloth(white, x, y, z);
    c.setXYZ(i, c.getX(i) * k[0], c.getY(i) * k[1], c.getZ(i) * k[2]);
  }
  c.needsUpdate = true;
}
/**
 * Road mud and dust caked up the legs: thick at the sabatons, ragged and
 * splashed to about the knee. On metal it is a dull, grey-brown darkening
 * (a brown tint on a metal's albedo tints its reflection and reads as
 * copper); on cloth and leather it is earthy brown.
 */
function mudAt(x: number, y: number, z: number) {
  if (y > 0.45) return 0;
  const n = fbm(13 * x + 2, 9 * y, 13 * z);
  const splash = smooth(noise(61 * x, 47 * y + 3, 61 * z), 0.62, 0.8) * (1 - smooth(y, 0.18, 0.42));
  return Math.min(1, (1 - smooth(y + 0.1 * (n - 0.5), 0.02, 0.26)) * (0.55 + 0.6 * n) + 0.45 * splash);
}
const MUD: RGB = [0.62, 0.52, 0.4];
function muddy(r: number, g: number, b: number, m: number, metal: boolean): RGB {
  if (metal) return [r * (1 - 0.42 * m), g * (1 - 0.45 * m), b * (1 - 0.5 * m)];
  return [r * (1 - m) + r * MUD[0] * 0.7 * m, g * (1 - m) + g * MUD[1] * 0.7 * m, b * (1 - m) + b * MUD[2] * 0.7 * m];
}
/** Mud on a whole mesh (the scanned harness, the cape). */
function mud(g: T.BufferGeometry, cloth: boolean) {
  const c = g.getAttribute("color"), p = g.getAttribute("position");
  if (!c) return;
  for (let i = 0; i < c.count; i++) {
    const m = mudAt(p.getX(i), p.getY(i), p.getZ(i));
    if (m <= 0) continue;
    const k = muddy(c.getX(i), c.getY(i), c.getZ(i), m * (cloth ? 0.8 : 0.75), !cloth);
    c.setXYZ(i, k[0], k[1], k[2]);
  }
  c.needsUpdate = true;
}

function cloth(white: boolean, x: number, y: number, z: number): RGB {
  // Mud and road dust climb the lowest hand's breadth of the cloth.
  const hem = 1 - smooth(y, 0.06, 0.4);
  const blot = fbm(9 * x, 7 * y, 9 * z);
  const dirt = hem * (0.5 + 0.5 * blot);
  const fade = 0.94 + 0.08 * blot;
  return white
    ? [0.84 * fade * (1 - 0.3 * dirt), 0.79 * fade * (1 - 0.36 * dirt), 0.67 * fade * (1 - 0.46 * dirt)]
    : [1.02 * fade * (1 - 0.15 * dirt) + 0.03 * dirt, 0.96 * fade * (1 - 0.18 * dirt) + 0.02 * dirt, 0.88 * fade * (1 - 0.22 * dirt)];
}

/**
 * Grade a vertex-coloured figure mesh by what each vertex is (hue + atlas
 * layer). `props` is for loose equipment with its own 0..1 UVs (spear,
 * quivers), which are remapped into the atlas here.
 */
function gradeLivery(g: T.BufferGeometry, white: boolean, queen: boolean, props = false, gold = false) {
  const c = g.getAttribute("color"), p = g.getAttribute("position"), uv = g.getAttribute("uv");
  if (!c) return;
  const n = c.count;
  // Steel's brightness distribution: crevices are the dark tail, worn edges
  // the bright one (both baked by occlusion and edges).
  const steel: number[] = [];
  const kinds = new Uint8Array(n);
  const STEEL = 1, BRASS = 2, RED = 3, WOOD = 4, CLOTH = 5, MAIL = 6, LEATHER = 7, FEATHER = 8, OTHER = 0;
  // The parts' own u before any relayering: props keep theirs for the
  // atlas remap, and shield parts are tagged by a constant u.
  const own = uv ? Float32Array.from({ length: n }, (_, i) => uv.getX(i)) : null;
  // The mail collar's own surface-following UVs, tagged v + 64 (templar.ts).
  const collar = new Uint8Array(n);
  // Shield surfaces tagged in templar.ts / templarArms.ts (templarSurfaces):
  // 1 painted face and cross, 2 bare boards. Mapped flat across the shield.
  const shield = new Uint8Array(n);
  // Cloth parts long enough to have a hem: their lowest edge, for staining.
  const hemOf = new Float32Array(n).fill(-1);
  // Classify whole parts, not vertices: a small part's edges are lifted
  // toward grey by bakeEdges, and a part split between two atlas layers
  // would smear the atlas across its triangles.
  const part = components(g);
  const members = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const list = members.get(part[i]);
    if (list) list.push(i);
    else members.set(part[i], [i]);
  }
  for (const list of members.values()) {
    // The part's own hue: its most saturated tenth (edges are washed out).
    const hues = list
      .map((i) => {
        const r = Math.max(c.getX(i), 1e-4);
        return [c.getY(i) / r, c.getZ(i) / r, c.getX(i)];
      })
      .sort((a, b) => a[0] - b[0]);
    const [gr, br, r] = hues[Math.floor((hues.length - 1) * 0.1)];
    const peak = Math.max(...hues.map((h) => h[2]));
    // Red by hue angle, which bakeEdges' lift toward grey keeps: a thin
    // painted cross is all edge, and lifted to a dusty pink it no longer
    // passes a ratio test, but its green and blue stay level, unlike the
    // orange of wood and leather. Median over the part.
    const reds = list
      .map((i) => {
        const r = c.getX(i), g = c.getY(i), b = c.getZ(i), lo = Math.min(g, b);
        return r > 1e-4 && r > lo ? [(g - b) / (r - lo), (r - lo) / r] : [1, 0];
      })
      .sort((a, b) => a[0] - b[0]);
    const [hue, sat] = reds[reds.length >> 1];
    const votes = [0, 0, 0, 0];
    if (uv && !props) for (const i of list) votes[Math.min(3, Math.max(0, Math.floor(uv.getX(i) * 4)))]++;
    const layer = votes.indexOf(Math.max(...votes));
    let kind = OTHER;
    if ((r > 1e-4 && gr < 0.2 && br < 0.2) || (Math.abs(hue) < 0.13 && sat > 0.38)) kind = RED;
    else if (layer === 1) kind = CLOTH;
    else if (layer === 2) kind = MAIL;
    else if (layer === 3) kind = LEATHER;
    else if (gr > 0.44 && gr < 0.74 && br < 0.3 && peak > 0.12) kind = BRASS;
    else if (gr >= 0.2 && gr <= 0.5 && br < 0.36) kind = WOOD;
    else if (gr > 0.74) kind = STEEL;
    // Arrow fletching (quiver.ts) is flagged by its UVs: pale but never steel.
    if (props && uv && list.every((i) => Math.abs(uv.getX(i) - 0.3125) < 1e-4)) kind = FEATHER;
    const tag = !own || props ? 0
      : list.every((i) => Math.abs(own[i] - PAINT_SENTINEL) < 1e-4) ? 1
      : list.every((i) => Math.abs(own[i] - BOARD_SENTINEL) < 1e-4) ? 2 : 0;
    // Boards are wood whatever their stain (the heater's oak passes for brass).
    if (tag === 2) kind = WOOD;
    let lo = Infinity, hi = -Infinity;
    if (kind === CLOTH && !tag) for (const i of list) (lo = Math.min(lo, p.getY(i))), (hi = Math.max(hi, p.getY(i)));
    const draped = kind === MAIL && !!uv && !props && list.every((i) => uv.getY(i) >= 32);
    for (const i of list) {
      kinds[i] = kind;
      shield[i] = tag;
      collar[i] = draped ? 1 : 0;
      if (hi - lo > 0.14) hemOf[i] = lo;
      if (kind === STEEL) steel.push(LUM(c.getX(i), c.getY(i), c.getZ(i)));
      // Settle stragglers onto the part's layer before any relayering.
      if (uv && !props && kind !== OTHER) uv.setX(i, relayer(uv.getX(i), layer));
    }
  }
  steel.sort((a, b) => a - b);
  const bright = steel.length ? steel[Math.floor(steel.length * 0.9)] : 1;

  for (let i = 0; i < n; i++) {
    let r = c.getX(i), gg = c.getY(i), b = c.getZ(i);
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const kind = kinds[i];
    if (kind === STEEL) {
      const l = LUM(r, gg, b) / Math.max(bright, 1e-4);
      // Forge scale and hammer work: broad, uneven patches of darker and
      // warmer steel, so no two plates (or one plate's two sides) match.
      const mottle = fbm(11 * x + 3, 11 * y, 11 * z);
      // Loose blades and spearheads were cast brighter than the harness.
      const dim = (white ? 0.76 : 0.92) * (props ? 0.82 : 1) * (0.86 + 0.24 * mottle);
      // Crevices and undersides take rust and grime; it gathers more where
      // the mottling says the steel was left uncleaned.
      const crevice = smooth(0.62 - l, 0, 0.34) * (0.45 + 0.75 * fbm(23 * x, 23 * y + 7, 23 * z));
      // Kept faint: on a metal the albedo tints every reflection, so strong
      // rust reads as copper rather than as grime.
      const rust = Math.min(0.3, crevice * (white ? 0.32 : 0.12));
      // Worn edges rubbed back to bright, cold steel.
      const worn = smooth(l, 0.92, 1.25) * 0.14;
      const warm = 0.02 * (mottle - 0.5);
      r *= dim * (1 + worn + warm);
      gg *= dim * (1 + worn);
      b *= dim * (1 + worn - warm * 1.5);
      const lv = LUM(r, gg, b);
      const rr = RUST.r / LUM(RUST.r, RUST.g, RUST.b), rg = RUST.g / LUM(RUST.r, RUST.g, RUST.b), rb = RUST.b / LUM(RUST.r, RUST.g, RUST.b);
      r += (lv * rr * 0.7 - r) * rust;
      gg += (lv * rg * 0.7 - gg) * rust;
      b += (lv * rb * 0.7 - b) * rust;
    } else if (kind === BRASS) {
      // Dull, brown, unpolished brass: less yellow, darker, a little green
      // in its hollows.
      const l = LUM(r, gg, b);
      const mottle = fbm(17 * x, 17 * y, 17 * z);
      // Royal gold keeps its colour; only its polish goes.
      const k = (gold ? 0.92 : 0.7) * (0.88 + 0.2 * mottle);
      r = (r * 0.8 + l * 0.2) * k;
      gg = (gg * 0.8 + l * 0.2) * k * 0.97;
      b = (b * 0.8 + l * 0.2) * k * 0.9;
    } else if (kind === RED) {
      if (!queen) {
        // Madder: deep, slightly brown red, matte dye or paint.
        const v = r / MADDER.r;
        const mottle = 0.88 + 0.2 * fbm(31 * x, 31 * y, 31 * z);
        r = MADDER.r * v * 0.95 * mottle;
        gg = MADDER.g * v * 0.95 * mottle;
        b = MADDER.b * v * 0.95 * mottle;
      }
    } else if (kind === WOOD) {
      // Oiled ash and oak, darkened by handling: matte, never metallic.
      const l = LUM(r, gg, b);
      const grain = 0.85 + 0.25 * noise(4 * x, 90 * y, 4 * z);
      // Toward a weathered grey-brown: the dyed orange of fresh timber goes.
      r = (r * 0.6 + l * 0.4) * 0.78 * grain;
      gg = (gg * 0.6 + l * 0.4) * 0.8 * grain;
      b = (b * 0.6 + l * 0.4) * 0.8 * grain;
    } else if (kind === CLOTH) {
      // Whites and blacks only: the queen's dyes and skin are her own.
      const gr = gg / Math.max(r, 1e-4);
      if (gr > 0.7) {
        const k = cloth(white, x, y, z);
        r *= k[0];
        gg *= k[1];
        b *= k[2];
      }
    } else if (kind === MAIL) {
      // Dark, oiled mail with soot in the rings.
      const grime = 0.82 + 0.26 * fbm(19 * x, 19 * y, 19 * z);
      r *= OIL[0] * grime * (white ? 1 : 1.1);
      gg *= OIL[1] * grime * (white ? 1 : 1.1);
      b *= OIL[2] * grime * (white ? 1 : 1.1);
    } else if (kind === LEATHER) {
      // Earthy, matte, scuffed.
      const l = LUM(r, gg, b);
      const scuff = 0.86 + 0.24 * fbm(27 * x, 27 * y, 27 * z);
      r = (r * 0.85 + l * 0.15) * 0.9 * scuff;
      gg = (gg * 0.85 + l * 0.15) * 0.88 * scuff;
      b = (b * 0.85 + l * 0.15) * 0.82 * scuff;
    }
    // Mud up the legs (props ride in the hands and on the back: spared).
    if (!props && kind !== FEATHER && !shield[i]) {
      const m = mudAt(x, y, z) * (kind === CLOTH ? 0.85 : 0.7);
      if (m > 0) [r, gg, b] = muddy(r, gg, b, m, kind === STEEL || kind === MAIL || kind === BRASS);
    }
    // Stained, worn hems: a ragged, darker band along each garment's foot.
    if (hemOf[i] >= 0 && y - hemOf[i] < 0.06) {
      const ragged = 0.022 + 0.03 * noise(70 * x, 9 * y, 70 * z);
      const hem = 1 - smooth(y - hemOf[i], 0, ragged);
      r *= 1 - 0.3 * hem;
      gg *= 1 - 0.34 * hem;
      b *= 1 - 0.4 * hem;
    }
    c.setXYZ(i, r, gg, b);
  }
  c.needsUpdate = true;
  if (!uv || !own) return;
  // Place every part in its column of the Templar atlas (templarSurfaces):
  // re-projected from the final shape at one texel density on both axes,
  // centred on each part so it stays inside its column. Loose props (spear,
  // quivers) keep their own wrap-around UVs, narrowed into the column.
  const flat = shieldFrame(p, shield);
  // A black-painted shield face (the dark side's): lift its vertex colours
  // to a light neutral, keeping their baked shading, and let the atlas's
  // sooty column carry the black, so chips and dust can show lighter.
  const soot = new Uint8Array(n);
  {
    const sum = new Map<number, [number, number]>();
    for (let i = 0; i < n; i++)
      if (shield[i] === 1 && kinds[i] !== RED) {
        const e = sum.get(part[i]) ?? [0, 0];
        e[0] += LUM(c.getX(i), c.getY(i), c.getZ(i));
        e[1]++;
        sum.set(part[i], e);
      }
    for (const [id, [l, count]] of sum) {
      const mean = l / count;
      if (mean > 0.12) continue;
      for (let i = 0; i < n; i++)
        if (part[i] === id) {
          soot[i] = 1;
          const k = 0.85 / Math.max(mean, 1e-3);
          const v = LUM(c.getX(i), c.getY(i), c.getZ(i)) * k;
          c.setXYZ(i, v, v * 0.98, v * 0.95);
        }
    }
    c.needsUpdate = true;
  }
  const nrm = g.getAttribute("normal");
  const across = new Float32Array(n), up = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // Front and back faces map x across, side faces z (blended by facing,
    // as finishPlate does); up is height, sheared a little by depth so tops
    // are not one texel row. v never depends on the normals: on low-poly
    // parts with smoothed normals a facing blend in v stretches whole
    // triangles into streaks.
    const nx = nrm ? nrm.getX(i) : 0, nz = nrm ? nrm.getZ(i) : 1;
    // Sharpened, so the band where the two projections mix (and the
    // texture shears) is as narrow as the mesh allows.
    const wx = nx ** 4, wz = nz ** 4;
    across[i] = wx + wz > 1e-3 ? (x * wz + z * Math.sign(nx) * wx) / (wx + wz) : x;
    up[i] = y + 0.2 * z;
  }
  const centre = new Map<number, [number, number]>();
  for (let i = 0; i < n; i++) {
    const e = centre.get(part[i]) ?? [0, 0];
    e[0] += across[i];
    e[1]++;
    centre.set(part[i], e);
  }
  const surfaceOf = (kind: number, layer: number) =>
    kind === WOOD ? "wood"
    : kind === RED ? "cloth"
    : (["steel", "cloth", "mail", "leather"] as const)[layer];
  for (let i = 0; i < n; i++) {
    const kind = kinds[i];
    if (shield[i] && flat) {
      const [a, b] = flat(i);
      uv.setXY(i, templarU(shield[i] === 1 ? (soot[i] ? "soot" : "paint") : "wood", a), b);
    } else if (collar[i]) {
      // Fine rings (about 1000 texels per unit) following the drape.
      uv.setXY(i, templarU("mail", own[i] * 4 - 2), uv.getY(i) - 64);
    } else if (props && !gold) {
      const o = 0.02 * (own[i] - 0.5);
      if (kind === FEATHER) uv.setX(i, 0.3125);
      else if (kind === RED) uv.setX(i, templarU("cloth", 0.5));
      else if (kind === WOOD) uv.setX(i, templarU("wood", 0.5 + 9 * o));
      else if (kind === STEEL || kind === BRASS) uv.setX(i, templarU("steel", 0.5 + 4.5 * o));
      else uv.setX(i, templarU("leather", 0.5 + 4.5 * o));
    } else {
      // The old four layers (finishPlate): 0 plate, 1 cloth, 2 mail, 3 leather.
      const layer = props ? (kind === STEEL || kind === BRASS ? 0 : 3) : Math.min(3, Math.max(0, Math.floor(uv.getX(i) * 4)));
      const [cs, cn] = centre.get(part[i])!;
      uv.setXY(i, ...templarUV(surfaceOf(kind, layer), across[i] - cs / cn, up[i]));
    }
  }
  uv.needsUpdate = true;
}

/**
 * A flat mapping across a shield's tagged parts: u across its width, v up
 * its length from the foot (0) to the top, filling the column. Principal
 * axes of the tagged vertices, so a shield held at an angle maps square.
 */
function shieldFrame(p: T.BufferAttribute | T.InterleavedBufferAttribute, tags: Uint8Array) {
  const at: number[] = [];
  for (let i = 0; i < tags.length; i++) if (tags[i]) at.push(i);
  if (at.length < 8) return null;
  const mean = new T.Vector3();
  for (const i of at) mean.add(new T.Vector3(p.getX(i), p.getY(i), p.getZ(i)));
  mean.divideScalar(at.length);
  const cov = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const d = new T.Vector3();
  for (const i of at) {
    d.set(p.getX(i), p.getY(i), p.getZ(i)).sub(mean);
    const v = [d.x, d.y, d.z];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cov[3 * r + c] += v[r] * v[c];
  }
  const m = new T.Matrix3().fromArray(cov);
  const principal = (seed: T.Vector3, not?: T.Vector3) => {
    const e = seed.clone();
    for (let k = 0; k < 40; k++) {
      e.applyMatrix3(m);
      if (not) e.addScaledVector(not, -e.dot(not));
      e.normalize();
    }
    return e;
  };
  const long = principal(new T.Vector3(0.1, 1, 0.05));
  if (long.y < 0) long.negate();
  const across = principal(new T.Vector3(1, 0.05, 0.2), long);
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  for (const i of at) {
    d.set(p.getX(i), p.getY(i), p.getZ(i));
    const a = d.dot(across), b = d.dot(long);
    a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
  }
  // Fill the paint column both ways, so its rim chips land on the rim.
  const sa = 0.98 / Math.max(a1 - a0, 1e-4), sb = 0.98 / Math.max(b1 - b0, 1e-4);
  return (i: number): [number, number] => {
    d.set(p.getX(i), p.getY(i), p.getZ(i));
    return [0.01 + sa * (d.dot(across) - a0), sb * (d.dot(long) - b0)];
  };
}

/** Connected parts of an indexed mesh (union-find over its triangles). */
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

/** Move an atlas u coordinate into another layer, keeping its offset. */
function relayer(u: number, layer: number) {
  const from = Math.min(3, Math.max(0, Math.floor(u * 4)));
  return u + (layer - from) / 4;
}

// ---------------------------------------------------------------------------
// The Templar atlas (anatomy/templarSurfaces): albedo, roughness/metalness
// and a normal map per surface, built once and shared by every templar. It
// replaces the shared armour atlas (whose bump map is dropped: the normal
// map carries all the relief) on the body and the loose kit that borrows it.

type Atlas = TemplarAtlas;

function useAtlas(mat: T.MeshStandardMaterial, graded: Atlas | null) {
  if (!graded) return;
  mat.map = graded.map;
  mat.roughnessMap = graded.surface;
  mat.metalnessMap = graded.surface;
  mat.normalMap = graded.normal;
  mat.normalScale.set(1, 1);
  mat.bumpMap = null;
  mat.needsUpdate = true;
}

function gradedAtlas(mat: T.MeshStandardMaterial, coif: boolean): Atlas | null {
  // Only figures built on the shared atlas (finishPlate's UV layout).
  if (!(mat.map instanceof T.DataTexture)) return null;
  return templarAtlas(coif);
}
