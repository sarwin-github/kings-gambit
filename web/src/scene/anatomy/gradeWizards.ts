import * as T from "three";
import { wizardAtlas, wizardUV } from "./wizardSurfaces";
import type { PieceKind } from "../../core/types";

/**
 * Final colour and shading pass for the wizards figures, run once per build
 * after every bake (occlusion, edges, hide) in armyFigures.figure(): vertex
 * colours and materials are final here, so this is where the army's palette,
 * value range and surface finish are graded.
 *
 * The look is homespun and worn rather than clean: undyed wool and linen
 * that has gone to bone, muted woad, madder and walnut dyes, gilt that is
 * old and rubbed, skin with natural warmth instead of a fake tan, and dust
 * gathered round every hem.
 *
 * - The robe (dress(), a painted scan) gets a graded copy of its texture per
 *   side: cloth texels become aged linen or walnut-dark wool, skin and gilt
 *   texels keep their own colour (so the black side's bare arms and gold are
 *   no longer dimmed with the cloth, and its cloth no longer shows pale where
 *   the robe was marked as bare), and a roughness/metal map makes the painted
 *   gilt read as metal instead of yellow paint.
 * - The procedural cloth (hood, capelet, cloak, cords: one vertex-coloured
 *   mesh) and the king's regalia are graded per vertex.
 * - Hems and feet gather dust; plain wooden staffs replace gilt on the pawn,
 *   and the rook's stays dark wood.
 */
export function gradeWizards(scene: T.Object3D, rank: PieceKind, white: boolean) {
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    const mesh = o as T.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.name === "robes") gradeRobe(mesh, rank, white);
    else if (mesh.name === "Livery" || mesh.name === "QueenGown" || mesh.name === "QueenSleeves") gradeCloth(mesh, white);
    // The waist cord and leather shoes (anatomy/robeHem) are vertex-coloured
    // like the hood; oiled leather takes less of the floor's dust.
    else if (mesh.name === "RegaliaCord") gradeCloth(mesh, white, 0.12);
    // The sleeves (anatomy/sleeves) share the robe's material, graded with it.
    else if (mesh.name === "Sleeves") return;
    else if (mesh.name === "Regalia" || mesh.name === "RegaliaHip") gradeRegalia(mesh);
    else if (mesh.name.startsWith("Portrait-")) gradePortrait(mesh);
    else gradeProp(mesh, white);
  });
}

const smooth = T.MathUtils.smoothstep;
const canPaint = typeof document !== "undefined";

// ---------------------------------------------------------------------------
// Colour helpers (linear RGB unless stated).

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.max(0, c) ** (1 / 2.4) - 0.055);
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255));
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** Hue in degrees and HSV saturation, from linear RGB (judged in sRGB). */
function hueSat(r: number, g: number, b: number): [number, number] {
  const R = toSrgb(r), G = toSrgb(g), B = toSrgb(b);
  const max = Math.max(R, G, B), min = Math.min(R, G, B), d = max - min;
  if (d < 1e-5) return [0, 0];
  let h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return [h, d / max];
}
/** 1 inside [b, c] degrees, easing to 0 at a and d. */
const band = (h: number, a: number, b: number, c: number, d: number) => smooth(h, a, b) * (1 - smooth(h, c, d));
/** Soft shoulder: values above `knee` are compressed by `slope`. */
const shoulder = (y: number, knee: number, slope: number) => (y > knee ? knee + (y - knee) * slope : y);
const norm = (r: number, g: number, b: number): [number, number, number] => {
  const l = luma(r, g, b);
  return [r / l, g / l, b / l];
};
// Aged, undyed linen and wool (bone, not white) and the walnut-dark wool of
// the black side, as luminance-neutral tints.
const LINEN = norm(1.09, 0.99, 0.8);
const WALNUT = norm(1.12, 0.98, 0.84);
// Ground-in dust at the hems: a dry grey-brown.
const DUST: [number, number, number] = [0.2, 0.17, 0.13];

/**
 * One painted texel of the robe scan, graded for a side. Returns linear RGB
 * plus the gilt weight (for the metal map).
 */
function gradeTexel(r: number, g: number, b: number, side: "w" | "b" | "face", out: number[]) {
  const [h, s] = hueSat(r, g, b);
  const y = luma(r, g, b);
  const gilt = band(h, 27, 34, 58, 68) * smooth(s, 0.38, 0.55) * smooth(y, 0.03, 0.08);
  const skin = (1 - smooth(h, 24, 32)) * smooth(s, 0.2, 0.36) * (1 - gilt) + (h > 340 ? smooth(s, 0.2, 0.36) : 0);
  // Natural dyes and old gilt: nothing as saturated as the paint.
  const keep = skin * 0.8 + gilt * 0.74 + Math.max(0, 1 - skin - gilt) * 0.84;
  const dim = 1 - 0.14 * gilt - 0.04 * skin;
  let R = (y + (r - y) * keep) * dim, G = (y + (g - y) * keep) * dim, B = (y + (b - y) * keep) * dim;
  // Rubbed gilt goes a little brown, not lemon.
  R *= 1 + 0.02 * gilt;
  B *= 1 - 0.08 * gilt;
  if (side === "face") {
    // Beards and hair go to bone and pewter, not paper white.
    const l = luma(R, G, B), k = shoulder(l, 0.42, 0.6) / Math.max(l, 1e-5);
    out[0] = R * k; out[1] = G * k; out[2] = B * k; out[3] = 0;
    return out;
  }
  // Cloth: the neutral grey of the scan, toned per side. White is undyed
  // linen gone to bone; black a walnut-dark wool (lifted a hair, so its
  // folds are not crushed to pure black).
  const cloth = 1 - smooth(s, 0.16, 0.32);
  const tint = side === "w" ? LINEN : WALNUT;
  const v = side === "w" ? shoulder(y * 1.1, 0.4, 0.55) : y * 0.13;
  out[0] = R + (v * tint[0] - R) * cloth;
  out[1] = G + (v * tint[1] - G) * cloth;
  out[2] = B + (v * tint[2] - B) * cloth;
  out[3] = gilt * (1 - cloth);
  return out;
}

// ---------------------------------------------------------------------------
// Graded copies of the painted textures, filled once the source loads. They
// are shared across every piece (tagged __shared so the board never disposes
// them with one piece's cloned material).

const graded = new Map<string, T.Texture>();
const sources = new Map<string, Promise<HTMLImageElement>>();
function source(id: string) {
  let p = sources.get(id);
  if (!p)
    sources.set(
      id,
      (p = new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = import.meta.env.BASE_URL + "portraits/" + id + ".webp";
      })),
    );
  return p;
}
/** A 1x1 canvas of a derived texture's rough final value (sRGB bytes). */
function standIn(key: string) {
  const rgb: Record<string, [number, number, number]> = {
    w: [204, 197, 184],
    b: [52, 50, 48],
    face: [186, 142, 120],
    // Roughness (G) ~0.94, metalness (B) 0.
    surface: [255, 240, 0],
  };
  const [r, g, b] = rgb[key] ?? [160, 160, 160];
  if (typeof document === "undefined") return undefined;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, 0, 1, 1);
  }
  return canvas;
}
function derived(
  id: string,
  key: string,
  color: boolean,
  scale: number,
  texel: (r: number, g: number, b: number, a: number, out: Uint8ClampedArray, k: number) => void,
  prepare?: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
) {
  const name = id + ":" + key;
  let tex = graded.get(name);
  if (tex) return tex;
  // Until the scan loads, a 1x1 stand-in of about the final colour (and, for
  // the surface map, rough and NOT metal): an empty texture samples as 0,
  // which with the robe's metalness 1 and roughness multipliers rendered
  // skin, cloth and staffs as black chrome for the first seconds.
  tex = new T.Texture(standIn(key));
  tex.name = "graded-" + name;
  tex.flipY = false;
  tex.anisotropy = 4;
  if (color) tex.colorSpace = T.SRGBColorSpace;
  Object.assign(tex, { __shared: true });
  graded.set(name, tex);
  const target = tex;
  source(id)
    .then((img) => {
      const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0, w, h);
      prepare?.(ctx, w, h);
      const data = ctx.getImageData(0, 0, w, h);
      const px = data.data;
      for (let k = 0; k < px.length; k += 4) texel(px[k], px[k + 1], px[k + 2], px[k + 3], px, k);
      ctx.putImageData(data, 0, 0);
      // A new source, so WebGL allocates the full-size texture afresh rather
      // than writing it into the stand-in's 1x1 storage.
      target.source = new T.Source(canvas);
      target.needsUpdate = true;
    })
    .catch(() => {});
  return tex;
}
const scratch: number[] = [0, 0, 0, 0];
const byte = (c: number) => Math.round(255 * toSrgb(Math.min(1, Math.max(0, c))));
const robeTexture = (white: boolean) =>
  derived("robes", white ? "w" : "b", true, 1, (r, g, b, _a, out, k) => {
    gradeTexel(LINEAR[r], LINEAR[g], LINEAR[b], white ? "w" : "b", scratch);
    out[k] = byte(scratch[0]);
    out[k + 1] = byte(scratch[1]);
    out[k + 2] = byte(scratch[2]);
  }, untieBelt);
/** Roughness (G) and metalness (B) of the robe scan: gilt is metal. */
const robeSurface = () =>
  derived("robes", "surface", false, 0.5, (r, g, b, _a, out, k) => {
    const lr = LINEAR[r], lg = LINEAR[g], lb = LINEAR[b];
    gradeTexel(lr, lg, lb, "w", scratch);
    const gilt = scratch[3];
    const [h, s] = hueSat(lr, lg, lb);
    const skin = (1 - smooth(h, 24, 32)) * smooth(s, 0.2, 0.36) * (1 - gilt);
    // Gilt is rubbed bright on the high spots and dull in the recesses.
    const worn = 0.36 + 0.34 * (1 - smooth(luma(lr, lg, lb), 0.05, 0.4));
    const rough = 1 - 0.14 * skin + (worn - 1) * gilt;
    out[k] = 255;
    out[k + 1] = Math.round(255 * rough);
    out[k + 2] = Math.round(255 * gilt);
    out[k + 3] = 255;
  }, untieBelt);
const faceTexture = (id: string) =>
  derived(id, "face", true, 1, (r, g, b, _a, out, k) => {
    gradeTexel(LINEAR[r], LINEAR[g], LINEAR[b], "face", scratch);
    out[k] = byte(scratch[0]);
    out[k + 1] = byte(scratch[1]);
    out[k + 2] = byte(scratch[2]);
  });

// ---------------------------------------------------------------------------
// The scan's painted belt sat high, under the ribs; the wizards are now
// corded at the natural waist (anatomy/robeHem), so the old braided belt and
// its hanging end are painted out to plain cloth in the graded textures. The
// robe's texture is an atlas of small islands (each a connected piece of the
// mesh): the belt's are the islands round the old belt line with the braid's
// tan in them, and only their saturated texels are replaced, so
// any cloth sharing an island keeps its weave. Noted from the first robe
// graded (every rank shares the scan's UV layout), used once the image loads.
let beltScan: { index: Uint32Array; uv: Float32Array; pos: Float32Array; part: Uint8Array } | null = null;
function noteBelt(geo: T.BufferGeometry, part: Uint8Array) {
  if (beltScan || !geo.index) return;
  // Copied through the accessors: the unpacked scan's arrays may be views
  // with a stride, not packed.
  const uv = geo.getAttribute("uv"), p = geo.getAttribute("position");
  beltScan = {
    index: Uint32Array.from(geo.index.array.slice(0, geo.index.count)),
    uv: Float32Array.from({ length: 2 * uv.count }, (_, k) => (k % 2 ? uv.getY(k >> 1) : uv.getX(k >> 1))),
    pos: Float32Array.from({ length: 3 * p.count }, (_, k) => p.getComponent(Math.floor(k / 3), k % 3)),
    part: part.slice(),
  };
}
function untieBelt(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const scan = beltScan;
  if (!scan) return;
  const image = ctx.getImageData(0, 0, w, h), px = image.data;
  const at = (u: number, v: number) =>
    4 * (Math.min(h - 1, Math.max(0, Math.floor(v * h))) * w + Math.min(w - 1, Math.max(0, Math.floor(u * w))));
  const sat = (k: number) => {
    const mx = Math.max(px[k], px[k + 1], px[k + 2]), mn = Math.min(px[k], px[k + 1], px[k + 2]);
    return mx ? (mx - mn) / mx : 0;
  };
  const n = scan.uv.length / 2;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const tri = scan.index;
  for (let j = 0; j < tri.length; j += 3) {
    const a = find(tri[j]);
    parent[find(tri[j + 1])] = a;
    parent[find(tri[j + 2])] = a;
  }
  const islands = new Map<number, { n: number; braid: number; x: number; y0: number; y1: number; cloth: boolean }>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    let s = islands.get(r);
    if (!s) islands.set(r, (s = { n: 0, braid: 0, x: 0, y0: Infinity, y1: -Infinity, cloth: true }));
    const k = at(scan.uv[2 * i], scan.uv[2 * i + 1]);
    const [hue] = hueSat(LINEAR[px[k]], LINEAR[px[k + 1]], LINEAR[px[k + 2]]);
    s.n++;
    if (sat(k) > 0.3 && hue < 50) s.braid++;
    s.x = Math.max(s.x, Math.abs(scan.pos[3 * i]));
    s.y0 = Math.min(s.y0, scan.pos[3 * i + 1]);
    s.y1 = Math.max(s.y1, scan.pos[3 * i + 1]);
    if (scan.part[i] !== 0) s.cloth = false;
  }
  const belt = new Set<number>();
  for (const [r, s] of islands)
    if (s.cloth && s.n >= 3 && s.braid > 0.15 * s.n && s.y0 > 0.58 && s.y1 < 0.985 && s.x < 0.17) belt.add(r);
    // Below the hips the robe is all cloth: stray patches of the scan's skin
    // paint there (orange on the dark robe) showed once the skirt was
    // lengthened to the floor.
    else if (s.cloth && s.braid && s.y1 < 0.5) belt.add(r);
  if (!belt.size) return;
  const mask = document.createElement("canvas");
  mask.width = w;
  mask.height = h;
  const m = mask.getContext("2d", { willReadFrequently: true })!;
  m.fillStyle = m.strokeStyle = "#fff";
  m.lineWidth = 2;
  m.lineJoin = "round";
  for (let j = 0; j < tri.length; j += 3) {
    if (!belt.has(find(tri[j]))) continue;
    m.beginPath();
    for (let e = 0; e < 3; e++) {
      const i = tri[j + e];
      if (e) m.lineTo(scan.uv[2 * i] * w, scan.uv[2 * i + 1] * h);
      else m.moveTo(scan.uv[2 * i] * w, scan.uv[2 * i + 1] * h);
    }
    m.closePath();
    m.fill();
    m.stroke();
  }
  const md = m.getImageData(0, 0, w, h).data;
  // The cloth's own grey under the mask, for the painted-out texels.
  let sum = 0, count = 0;
  for (let k = 0; k < px.length; k += 4)
    if (md[k] > 0 && sat(k) < 0.12) {
      sum += px[k] + px[k + 1] + px[k + 2];
      count += 3;
    }
  const grey = count ? sum / count : 150;
  for (let k = 0; k < px.length; k += 4) {
    if (md[k] === 0 || sat(k) < 0.14) continue;
    const l = 0.65 * grey + 0.35 * (0.3 * px[k] + 0.59 * px[k + 1] + 0.11 * px[k + 2]);
    px[k] = px[k + 1] = px[k + 2] = l;
  }
  ctx.putImageData(image, 0, 0);
}

// A flat, plain-gold texel of the shaft (anatomy/staffHeads SHAFT_GOLD) and a
// flat skin texel, both measured in robes.webp. A wooden staff is painted
// over the skin texel: it is neither cloth (toned per side) nor gilt (metal).
const SHAFT_GOLD: [number, number] = [0.83, 0.6549];
const SKIN_TEXEL: [number, number] = [0.6345, 0.5758];
const SKIN_RGB: [number, number, number] = [164, 92, 53];
// Dark walnut for the rook's gnarled staff, seasoned ash for the pawn's.
const WOOD = { r: [0.05, 0.029, 0.017], p: [0.16, 0.098, 0.05] } as const;

function gradeRobe(mesh: T.Mesh, rank: PieceKind, white: boolean) {
  const geo = mesh.geometry;
  const mat = mesh.material as T.MeshStandardMaterial;
  const tag = geo.userData.wizard as { tone: Float32Array; part: Uint8Array; blue: number } | undefined;
  const color = geo.getAttribute("color") as T.BufferAttribute;
  const pos = geo.getAttribute("position");
  const uv = geo.getAttribute("uv") as T.BufferAttribute;
  if (!color || !tag) return;
  const repaint = canPaint;
  if (repaint) {
    noteBelt(geo, tag.part);
    mat.map = robeTexture(white);
    const surface = robeSurface();
    mat.roughnessMap = surface;
    mat.metalnessMap = surface;
    mat.roughness = 0.94;
    mat.metalness = 1;
    mat.envMapIntensity = 0.9;
    mat.needsUpdate = true;
  }
  const skin = [0, 0, 0, 0];
  gradeTexel(LINEAR[SKIN_RGB[0]], LINEAR[SKIN_RGB[1]], LINEAR[SKIN_RGB[2]], white ? "w" : "b", skin);
  const wood = rank === "r" ? WOOD.r : rank === "p" ? WOOD.p : null;
  // The stretch of shaft inside the fist is not marked as staff by dress():
  // find it on the staff's line (as staffHeads.polishShaft does), riding the
  // forearm, so a wooden staff is wood right through the hand.
  const skinned = mesh as T.SkinnedMesh;
  const forearm = skinned.isSkinnedMesh ? skinned.skeleton.bones.findIndex((bone) => bone.name === "ElbowR") : -1;
  const si = geo.getAttribute("skinIndex"), sw = geo.getAttribute("skinWeight");
  const inFist = (i: number, x: number, y: number, z: number) => {
    if (!wood || forearm < 0 || !si || !sw || y < 0.6 || y > 1.1) return false;
    let w = 0;
    for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === forearm) w += sw.getComponent(i, k);
    const h = y / 0.664;
    return w > 0.5 && Math.hypot(x - (-0.3754 - 0.064 * h) * 0.664, z - (0.1146 + 0.018 * h) * 0.664) < 0.0135;
  };
  for (let i = 0; i < pos.count; i++) {
    let r = color.getX(i), g = color.getY(i), b = color.getZ(i);
    const part = tag.part[i];
    const shaft = Math.abs(uv.getX(i) - SHAFT_GOLD[0]) < 1e-4 && Math.abs(uv.getY(i) - SHAFT_GOLD[1]) < 1e-4;
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (repaint) {
      if (wood && (part === 3 || (part === 2 && rank === "p") || (part !== 3 && inFist(i, x, y, z)))) {
        // Undo dress()'s stain, keep the baked light, and paint the wood over
        // a skin texel, with a lengthwise grain.
        const lit = part === 3 ? r / 0.36 : shaft ? r : r / tag.tone[i];
        const grain = 0.8 + 0.2 * Math.sin(260 * x + 13 * y) * Math.sin(250 * z - 9 * y) + 0.08 * Math.sin(97 * y);
        uv.setXY(i, SKIN_TEXEL[0], SKIN_TEXEL[1]);
        r = (lit * grain * wood[0]) / skin[0];
        g = (lit * grain * wood[1]) / skin[1];
        b = (lit * grain * wood[2]) / skin[2];
      } else if (!shaft) {
        // The side's tone now lives in the graded texture: keep only the
        // baked light and folds.
        const t = tag.tone[i];
        r /= t;
        g /= t;
        b /= t * tag.blue;
      }
    }
    // Dust ground into the hem and over the feet, and a little grime in the
    // lower skirt. On the dark side it lifts the cloth toward a dry grey.
    const dust = (1 - smooth(y, 0.015, 0.2)) * (part === 0 ? 1 : 0.6) + 0.25 * (1 - smooth(y, 0.15, 0.45)) * (part === 0 ? 1 : 0);
    if (dust > 0) {
      const lift = part === 0 && !white;
      const m = lift ? [1.55, 1.42, 1.25] : part === 0 ? [0.72, 0.66, 0.56] : [0.86, 0.8, 0.72];
      const k = Math.min(1, dust) * (lift ? 0.8 : 1);
      r *= 1 + (m[0] - 1) * k;
      g *= 1 + (m[1] - 1) * k;
      b *= 1 + (m[2] - 1) * k;
    }
    color.setXYZ(i, r, g, b);
  }
  color.needsUpdate = true;
  uv.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// The procedural cloth: hood, capelet, cloak and their cords and clasps, one
// vertex-coloured mesh over the shared surface atlas (armorSurface: u picks
// plate, cloth, mail or leather by quarter).

/** Natural-dye grade of one linear albedo, in place. */
function gradeAlbedo(c: T.Color, metal: boolean) {
  const [h, s] = hueSat(c.r, c.g, c.b);
  const y = luma(c.r, c.g, c.b);
  // Woad and lichen purples fade most; madder and gilt keep a little more.
  const keep =
    0.86 - 0.2 * band(h, 170, 200, 300, 330) - 0.06 * smooth(s, 0.4, 0.8) - (metal ? 0.04 : 0);
  let r = y + (c.r - y) * keep, g = y + (c.g - y) * keep, b = y + (c.b - y) * keep;
  // Everything a little warm, as if lit by tallow and smoke; undyed pale
  // cloth most of all (linen yellows as it ages). Dyed hoods keep their hue,
  // so the ranks still read apart.
  const pale = smooth(y, 0.08, 0.55) * (1 - smooth(s, 0.06, 0.2));
  r *= 1.02 + 0.04 * pale;
  b *= 0.95 - 0.1 * pale;
  // No paper whites: the palest cloth sits at bone.
  const l = luma(r, g, b), k = shoulder(l, 0.4, 0.5) / Math.max(l, 1e-5);
  // Old gilt is darker and browner than new.
  const dim = metal ? 0.86 : 1;
  c.setRGB(r * k * dim, g * k * dim, b * k * dim * (metal ? 0.93 : 1));
  return c;
}

function gradeCloth(mesh: T.Mesh, white: boolean, dusty = 1) {
  const geo = mesh.geometry;
  const color = geo.getAttribute("color") as T.BufferAttribute;
  const uv = geo.getAttribute("uv") as T.BufferAttribute | undefined;
  const pos = geo.getAttribute("position");
  if (!color) return;
  const c = new T.Color();
  for (let i = 0; i < color.count; i++) {
    c.setRGB(color.getX(i), color.getY(i), color.getZ(i));
    let layer = uv ? Math.floor(uv.getX(i) * 4) : 1;
    const [h] = hueSat(c.r, c.g, c.b);
    // Hair (and the dark cap under a hood) was cast as plate: matte it.
    if (uv && layer === 0 && luma(c.r, c.g, c.b) > 1e-4 && (h < 26 || h > 340) && hueSat(c.r, c.g, c.b)[1] < 0.6) {
      uv.setX(i, uv.getX(i) + 3 / 4);
      layer = 3;
      // The edge bake lifts the thin tips of the queen's locks to a pale
      // grey; dark brown hair stays dark brown.
      const l = luma(c.r, c.g, c.b);
      if (l > 0.055) c.multiplyScalar(0.055 / l);
    }
    gradeAlbedo(c, layer === 0);
    const y = pos.getY(i);
    const dust = 0.42 * dusty * (1 - smooth(y, 0.02, 0.24));
    if (dust > 0) c.lerp(new T.Color().setRGB(...DUST), white ? dust : dust * 0.55);
    color.setXYZ(i, c.r, c.g, c.b);
  }
  color.needsUpdate = true;
  if (uv) uv.needsUpdate = true;
  const mat = mesh.material as T.MeshStandardMaterial;
  if (mesh.name === "QueenGown" || mesh.name === "QueenSleeves") {
    // A fine weave for the silk panels, without weathering the gilt trim.
    const atlas = wizardAtlas();
    const coords = new T.BufferAttribute(new Float32Array(pos.count * 2), 2);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      coords.setXY(i, ...wizardUV("wool", 1.28 * x + 0.35 * z, 1.3 * pos.getY(i) - 0.26 * z));
    }
    geo.setAttribute("uv", coords);
    mat.map = atlas.map;
    mat.normalMap = atlas.normal;
    mat.normalScale.setScalar(0.56);
    mat.roughnessMap = atlas.surface;
    mat.roughness = 0.92;
  }
  // Wool and linen take the room light; they do not mirror it.
  mat.envMapIntensity = 1;
  mat.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// The king's chain, amulet, clasps and grimoire: one vertex-coloured mesh per
// bone. Gilt is metal; leather, parchment and stones are not.

let regaliaSurface: T.DataTexture | null = null;
function gradeRegalia(mesh: T.Mesh) {
  const geo = mesh.geometry;
  const color = geo.getAttribute("color") as T.BufferAttribute;
  if (!color) return;
  const n = color.count, uv = new Float32Array(n * 2), c = new T.Color();
  for (let i = 0; i < n; i++) {
    c.setRGB(color.getX(i), color.getY(i), color.getZ(i));
    const [h, s] = hueSat(c.r, c.g, c.b);
    const gilt = h > 28 && h < 62 && s > 0.3 && luma(c.r, c.g, c.b) > 0.08;
    gradeAlbedo(c, gilt);
    color.setXYZ(i, c.r, c.g, c.b);
    uv[2 * i] = gilt ? 0.25 : 0.75;
    uv[2 * i + 1] = 0.5;
  }
  color.needsUpdate = true;
  geo.setAttribute("uv", new T.BufferAttribute(uv, 2));
  if (!regaliaSurface) {
    // Two texels: worn gilt (metal, satin) and leather/parchment (matte).
    regaliaSurface = new T.DataTexture(new Uint8Array([255, 112, 255, 255, 255, 178, 0, 255]), 2, 1);
    regaliaSurface.magFilter = T.NearestFilter;
    regaliaSurface.minFilter = T.NearestFilter;
    regaliaSurface.needsUpdate = true;
    Object.assign(regaliaSurface, { __shared: true });
  }
  const mat = (mesh.material as T.MeshStandardMaterial).clone();
  mat.roughness = 1;
  mat.metalness = 1;
  mat.roughnessMap = regaliaSurface;
  mat.metalnessMap = regaliaSurface;
  mesh.material = mat;
}

// ---------------------------------------------------------------------------
// Faces and the separately cast metal: crowns, staff heads.

function gradePortrait(mesh: T.Mesh) {
  const mat = mesh.material as T.MeshStandardMaterial;
  const id = mesh.name.slice("Portrait-".length);
  if (canPaint && mat.map) {
    mat.map = faceTexture(id);
    mat.needsUpdate = true;
  }
  // Skin is not waxy: a soft, broad sheen at most.
  mat.roughness = 0.78;
}

function gradeProp(mesh: T.Mesh, white: boolean) {
  const mat = mesh.material as T.MeshStandardMaterial;
  if (!mat?.isMeshStandardMaterial) return;
  // Glowing stones and spell lights keep their colour; the board must not
  // repaint them in its ivory or steel either.
  if (mat.emissiveIntensity > 0 && mat.emissive.getHex() !== 0) {
    mat.userData.portrait = true;
    return;
  }
  const c = mat.color;
  const [h, s] = hueSat(c.r, c.g, c.b);
  const metal = mat.metalness > 0.5;
  if (mesh.name === "StaffRoots") {
    gradeAlbedo(c, false);
    mat.roughness = 0.92;
    return;
  }
  if (metal && h > 25 && h < 65 && s > 0.3) {
    // Crowns, the khakkhara and the brazier: old, rubbed gold and bronze.
    gradeAlbedo(c, true);
    mat.metalness = 1;
    mat.roughness = Math.max(mat.roughness, mesh.name === "StaffBrazier" ? 0.55 : 0.42);
  } else if (metal) {
    // The queen's silver moon: tarnished, not chrome.
    gradeAlbedo(c, true);
    c.multiplyScalar(white ? 1 : 0.95);
    mat.metalness = 1;
    mat.roughness = Math.max(mat.roughness, 0.34);
  } else {
    // Cut stones: deep, not candy.
    gradeAlbedo(c, false);
    mat.roughness = Math.max(mat.roughness, 0.24);
  }
  mat.needsUpdate = true;
}
