import garments from "./garments.json";
import { ELDER, SAGE, elderBeard } from "./anatomy/beard";
import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { finishPlate } from "./armorSurface";
import portraits from "./portraits.json";
import type { Army } from "../core/armies";
import type { PieceKind } from "../core/types";

type Portrait = keyof typeof portraits | keyof typeof garments;
const listeners = new Map<Portrait, Set<() => void>>();
const maps = new Map<Portrait, T.Texture>();
function texture(id: Portrait, repaint?: () => void) {
  if (typeof document === "undefined") return null;
  let map = maps.get(id);
  if (!map) {
    map = new T.TextureLoader().load(import.meta.env.BASE_URL + "portraits/" + id + ".webp", () => {
      listeners.get(id)?.forEach((fn) => fn());
      listeners.delete(id);
    });
    map.colorSpace = T.SRGBColorSpace;
    map.flipY = false;
    map.anisotropy = 4;
    Object.assign(map, { __shared: true });
    maps.set(id, map);
  }
  if (repaint && !map.image) {
    if (!listeners.has(id)) listeners.set(id, new Set());
    listeners.get(id)!.add(repaint);
  }
  return map;
}
/**
 * The Templar king's copy of the sage atlas, repainted where it fails him:
 * - the crown of his head, painted as a white fan of tan feathered strokes
 *   that read as gold leaf from above, becomes the same speckled grey as the
 *   hair round the back and sides (its fine strand detail kept, the broad
 *   tan strokes taken out);
 * - magenta and violet fringes at the island edges (behind the ears, along
 *   the beard and cheek) go to their own grey.
 * The scalp is found from the mesh: every triangle above the brow band and
 * behind the forehead is rasterised into a mask in texture space.
 */
let kingMap: T.Texture | null = null;
function kingTexture(geo: T.BufferGeometry, repaint?: () => void) {
  if (typeof document === "undefined") return null;
  const base = texture("sage");
  if (!base) return null;
  if (!kingMap) {
    const canvas = document.createElement("canvas");
    // No image until it is painted: uploaded blank first, the GPU copy kept
    // the blank canvas's size and the head drew black.
    const map = (kingMap = new T.Texture());
    map.colorSpace = T.SRGBColorSpace;
    map.flipY = false;
    map.anisotropy = 4;
    Object.assign(map, { __shared: true });
    const p = geo.getAttribute("position"), uv = geo.getAttribute("uv"), index = Array.from(geo.index!.array);
    const paint = () => {
      const image = base.image as CanvasImageSource & { width: number; height: number };
      const W = image.width, H = image.height;
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      const img = ctx.getImageData(0, 0, W, H), d = img.data;
      const mask = document.createElement("canvas");
      mask.width = W;
      mask.height = H;
      const mc = mask.getContext("2d")!;
      mc.fillStyle = mc.strokeStyle = "#fff";
      mc.lineWidth = 3;
      mc.lineJoin = "round";
      for (let t = 0; t < index.length; t += 3) {
        const ids = index.slice(t, t + 3);
        const cy = ids.reduce((s, i) => s + p.getY(i), 0) / 3, cz = ids.reduce((s, i) => s + p.getZ(i), 0) / 3;
        if (cy < 0.165 || cz > 0.075) continue;
        mc.beginPath();
        ids.forEach((i, k) => (k ? mc.lineTo : mc.moveTo).call(mc, uv.getX(i) * W, uv.getY(i) * H));
        mc.closePath();
        mc.fill();
        mc.stroke();
      }
      const m = mc.getImageData(0, 0, W, H).data;
      // Luminance, and its local mean (a box blur): the scalp keeps only the
      // difference, its fine strands, about a grey of its own.
      const L = new Float32Array(W * H);
      for (let i = 0; i < W * H; i++) L[i] = (0.3 * d[4 * i] + 0.59 * d[4 * i + 1] + 0.11 * d[4 * i + 2]) / 255;
      const R = 9, row = new Float32Array(W * H), mean = new Float32Array(W * H);
      const at = (a: Float32Array, x: number, y: number) => a[Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))];
      for (let y = 0; y < H; y++) {
        let s = 0;
        for (let x = -R; x <= R; x++) s += at(L, x, y);
        for (let x = 0; x < W; x++) {
          row[y * W + x] = s / (2 * R + 1);
          s += at(L, x + R + 1, y) - at(L, x - R, y);
        }
      }
      for (let x = 0; x < W; x++) {
        let s = 0;
        for (let y = -R; y <= R; y++) s += at(row, x, y);
        for (let y = 0; y < H; y++) {
          mean[y * W + x] = s / (2 * R + 1);
          s += at(row, x, y + R + 1) - at(row, x, y - R);
        }
      }
      let seed = 7;
      const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
      const tint = [1.02, 1, 0.96];
      for (let i = 0; i < W * H; i++) {
        const r = d[4 * i] / 255, g = d[4 * i + 1] / 255, b = d[4 * i + 2] / 255;
        let out: number[] | null = null;
        if (b > g + 0.02 && r > g + 0.03) out = [L[i] * 1.02, L[i], L[i] * 0.97];
        // Skin inside the mask (the hairline's islands reach onto the brow)
        // keeps its colour: it is redder than any of the hair's tans.
        const w = (m[4 * i] / 255) * (1 - T.MathUtils.smoothstep(r - g, 0.06, 0.14));
        if (w > 0) {
          const grey = T.MathUtils.clamp(0.5 + 1.3 * (L[i] - mean[i]) + 0.24 * noise(), 0.05, 1);
          const from = out ?? [r, g, b];
          out = from.map((v, j) => v * (1 - w) + grey * tint[j] * w);
        }
        if (out) for (let j = 0; j < 3; j++) d[4 * i + j] = out[j] * 255;
      }
      ctx.putImageData(img, 0, 0);
      map.image = canvas;
      map.needsUpdate = true;
    };
    if (base.image) paint();
    else {
      // Painted as the atlas arrives, ahead of the figure's own repaint.
      if (!listeners.has("sage")) listeners.set("sage", new Set());
      listeners.get("sage")!.add(paint);
    }
  }
  texture("sage", repaint);
  return kingMap;
}
function decode(data: string) {
  return Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0)).buffer;
}

// Soft baked fill. At its darkest a fold loses one quarter of its linear light.
export function foldLight(geo: T.BufferGeometry, i: number) {
  const normal = geo.getAttribute("normal");
  const facing =
    normal.getX(i) * 0.24 + normal.getY(i) * 0.88 + normal.getZ(i) * 0.35;
  return 1 - 0.25 * (1 - T.MathUtils.smoothstep(facing, -0.8, 0.51));
}
export const wizardLift = (y: number) =>
  0.174 * T.MathUtils.smoothstep(y, 0.392, 0.888);
export function addPortrait(
  scene: T.Group,
  army: Army,
  rank: PieceKind,
  repaint?: () => void,
) {
  const mage = army === "wizards";
  const lancer = !mage && rank === "n";
  if (!mage && (army !== "templars" || (!lancer && rank !== "q" && rank !== "k"))) return;
  const id: Portrait =
    rank === "q" ? "lady" :
    rank === "k" || rank === "r" ? "sage" :
    rank === "b" ? "elder" : "adept";
  const geo = unpack(portraits[id]);
  if (lancer) {
    // Remove the scanned tunic below the jaw, inside the mail collar.
    const indices = geo.index!.array, v = geo.getAttribute("position");
    const keep: number[] = [];
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i], b = indices[i + 1], c = indices[i + 2];
      if (Math.min(v.getY(a), v.getY(b), v.getY(c)) >= 0.043 &&
          [a, b, c].every((i) => v.getY(i) > 0.09 || v.getZ(i) > -0.036)) keep.push(a, b, c);
    }
    geo.setIndex(keep);
  }
  const mat = new T.MeshStandardMaterial({
    map: !mage && rank === "k" ? kingTexture(geo, repaint) : texture(id, repaint),
    roughness: 0.82,
    metalness: 0,
    side: T.DoubleSide,
  });
  mat.userData.portrait = true;
  // A shorter neck for the queen: compress the mesh below the chin (local y
  // 0.065) and drop the head by the same amount, so the base of the neck stays
  // tucked in the collar while the chin settles closer to it.
  const neckLift = id === "lady" && !mage ? -0.016 : 0;
  if (neckLift) {
    const v = geo.getAttribute("position");
    for (let i = 0; i < v.count; i++) {
      const y = v.getY(i);
      v.setY(i, y - neckLift * (1 - T.MathUtils.smoothstep(y, 0.004, 0.066)));
    }
  }
  const face = new T.Mesh(geo, mat);
  face.name = "Portrait-" + id;
  const ruler = mage && (rank === "k" || rank === "q");
  const pivot = scene.getObjectByName("Head")!;
  // The queen's head is sized against her slimmer body, not the knights'.
  const scale = lancer ? 0.89 : id === "sage" ? 0.885 : id === "lady" && !mage ? 0.9 : 0.8;
  face.scale.set(scale, scale, scale);

  const base =
    id === "sage"
      ? mage
        ? 0.929
        : 0.999
      : lancer
        ? 0.957
        : mage
          ? 0.918
          : 0.978;
  face.position.set(
    0,
    base +
      neckLift * scale +
      (mage ? wizardLift(0.9) : 0) -
      pivot.getWorldPosition(new T.Vector3()).y -
      // The wizard king's and queen's heads perched forward of the capelet on
      // a bare neck, reading as floating: seat them down and back into it.
      (ruler ? 0.022 : 0) -
      // The Templar king's neck seats down into his stand-up collar.
      (!mage && id === "sage" ? 0.008 : 0),
    // (Set forward, the Templar king's nape stood clear of the collar.)
    (mage ? 0.054 : lancer ? 0.022 : 0.037) + (mage && id === "sage" ? 0.016 : 0) - (ruler ? 0.029 : 0),
  );

  if (!lancer) neckline(face, rank === "q", rank === "k", mage);
  // The wizard bishop is an old man: a long grey beard (anatomy/beard).
  // The rook's sage wears his short scanned beard grown long.
  if (mage && id === "elder") face.add(elderBeard(ELDER));
  if (mage && rank === "r") face.add(elderBeard(SAGE));
  pivot.add(face);
  scene.updateMatrixWorld(true);
}

function unpack(source: { v: string; i: string }) {
  const { v, i } = source;
  const geo = new T.BufferGeometry();
  const buffer = new T.InterleavedBuffer(
    Float32Array.from(new Int16Array(decode(v)), (x) => x / 32000),
    8,
  );
  geo.setAttribute("position", new T.InterleavedBufferAttribute(buffer, 3, 0));
  geo.setAttribute("normal", new T.InterleavedBufferAttribute(buffer, 3, 3));
  geo.setAttribute("uv", new T.InterleavedBufferAttribute(buffer, 2, 6));
  geo.setIndex(new T.BufferAttribute(new Uint16Array(decode(i)), 1));
  return geo;
}

// Reshape the shared cuirass for the queen: smaller pauldrons, a waist, a bust
// and a little more hip, all in final figure space.
function ladyFit(x: number, y: number, z: number): [number, number, number] {
  const smooth = T.MathUtils.smoothstep;
  const ax = Math.abs(x),
    sx = Math.sign(x);
  const shoulder = smooth(y, 0.75, 0.83) * smooth(ax, 0.095, 0.15);
  if (shoulder > 0) {
    const cx = sx * 0.158,
      cy = 0.86;
    x = cx + (x - cx) * (1 - 0.5 * shoulder);
    y = cy + (y - cy) * (1 - 0.32 * shoulder);
    z *= 1 - 0.3 * shoulder;
  }
  // Narrower upper back and collar so the capelet covers them.
  const yoke = smooth(y, 0.84, 0.9) * smooth(ax, 0.07, 0.11);
  x *= 1 - 0.1 * yoke;
  z = 0.01 + (z - 0.01) * (1 - 0.12 * yoke);
  // Slimmer greaves and cuisses under the gown: shrink each leg about its axis.
  const calf = smooth(y, 0.08, 0.15) * (1 - smooth(y, 0.44, 0.5)) * smooth(ax, 0.02, 0.06);
  if (calf > 0) {
    x = sx * 0.13 + (x - sx * 0.13) * (1 - 0.2 * calf);
    z = 0.02 + (z - 0.02) * (1 - 0.18 * calf);
  }
  // Slimmer upper arms: pull the sleeve in toward the arm's own axis.
  const arm = smooth(ax, 0.125, 0.15) * smooth(y, 0.6, 0.66) * (1 - smooth(y, 0.8, 0.86));
  if (arm > 0) {
    x = sx * 0.168 + (x - sx * 0.168) * (1 - 0.2 * arm);
    z = 0.02 + (z - 0.02) * (1 - 0.2 * arm);
  }
  const core = 1 - smooth(ax, 0.12, 0.16);
  const waist = Math.exp(-((y - 0.61) ** 2) / 0.003) * core;
  x *= 1 - 0.23 * waist;
  z = 0.035 + (z - 0.035) * (1 - 0.18 * waist);
  // A slighter trunk overall: ribcage to hips, inside the arms.
  const trunk = smooth(y, 0.42, 0.5) * (1 - smooth(y, 0.8, 0.9)) * core;
  x *= 1 - 0.08 * trunk;
  if (z > 0.03 && ax < 0.13) {
    // Flatten the sculpted abdomen, then raise the bust to a third of the way
    // from shoulder to waist (a low bust reads as a belly from the side).
    // The bust sits high, just under the capelet's hem, over a flat stomach.
    const belly = Math.exp(-((y - 0.675) ** 2) / 0.0036) * core;
    z = 0.035 + (z - 0.035) * (1 - 0.4 * belly);
    const bust = Math.exp(-((ax - 0.048) ** 2) / 0.0017 - ((y - 0.795) ** 2) / 0.0012);
    z += 0.056 * bust * smooth(z, 0.03, 0.1);
  }
  // Tuck the back and side plates inside the gown (ladySkirt) between hip and shoulder blade.
  const tuck =
    smooth(y, 0.36, 0.42) * (1 - smooth(y, 0.84, 0.89)) * (1 - smooth(ax, 0.15, 0.18)) * (1 - smooth(z, 0.02, 0.09));
  x *= 1 - 0.18 * tuck;
  z = 0.03 + (z - 0.03) * (1 - 0.32 * tuck);
  // The belt's back corners sit inside the gown's gentle hip curve.
  const seat = smooth(y, 0.42, 0.46) * (1 - smooth(y, 0.61, 0.65)) * (1 - smooth(z, -0.02, 0.04));
  x *= 1 - 0.1 * seat;
  z = 0.03 + (z - 0.03) * (1 - 0.16 * seat);
  return [x, y, z];
}

// The robe and cuirass share the figure's skeleton. Keep UVs from the
// original painted mesh, including the belt, brooch and overlapping plates.
export function dress(
  scene: T.Group,
  army: Army,
  rank: PieceKind,
  white: boolean,
  repaint?: () => void,
) {
  const mage = army === "wizards";
  if (!mage && (army !== "templars" || rank === "r")) return;
  const id = mage ? "robes" : "plate";
  const geo = unpack(garments[id]);
  const body = scene.getObjectByName("Livery") as T.SkinnedMesh;
  const bones = body.skeleton.bones;
  const joint = (name: string) => bones.findIndex((b) => b.name === name);
  const torso = joint("Torso"),
    hips = joint("Hips");
  const p = geo.getAttribute("position");

  // Separate the cape from the greaves where the source scan bridges the gap.
  // A triangle shared by both otherwise stretches across the stride.
  const isCape = (y: number, z: number, x: number) =>
    (z < -0.114 - 0.028 * T.MathUtils.smoothstep(y, 0.4, 0.61) && y < 1.25) ||
    // A folded corner of the cape crosses the depth cutoff at the left knee.
    // Weight it with the cape so it cannot travel out with the greave.
    (x < -0.26 && y > 0.25 && y < 0.41 && z < -0.08);
  if (!mage) {
    const raw = geo.index!.array,
      keep: number[] = [];
    const cloth = (i: number) => isCape(2 * p.getY(i), p.getZ(i), p.getX(i));
    for (let j = 0; j < raw.length; j += 3) {
      const a = raw[j],
        b = raw[j + 1],
        c = raw[j + 2];
      if (
        Math.max(p.getY(a), p.getY(b), p.getY(c)) < 0.3 &&
        (cloth(a) !== cloth(b) || cloth(a) !== cloth(c))
      )
        continue;
      // The queen wears a gown skirt and a veil instead of the knight's cape;
      // the pawn wears the rook's shoulder-hung mantle (templar.ts), since
      // the scan's cape stood off his mail coat like a pack.
      // The knight too: the scan's cape began mid-back in a ragged shelf
      // and never reached his shoulders.
      if ((rank === "q" || rank === "p" || rank === "n") && (cloth(a) || cloth(b) || cloth(c))) continue;
      keep.push(a, b, c);
    }
    geo.setIndex(keep);
  }
  const legWeights = mage ? new Uint8Array(decode(garments.robes.legs)) : null;
  const legs = ["BootL", "KneeL", "FootL", "BootR", "KneeR", "FootR"].map(
    joint,
  );
  const armWeights = mage ? new Uint8Array(decode(garments.robes.arms)) : null;
  const capeVertex = new Uint8Array(p.count);
  // Wizard robes: the side's cloth value and the kind of surface under each
  // vertex (0 cloth, 1 bare skin and feet, 2 gilt staff, 3 wooden staff), so
  // the final grade (anatomy/gradeWizards) can tone cloth, skin and metal apart.
  const tone = mage ? new Float32Array(p.count) : null,
    part = mage ? new Uint8Array(p.count) : null;
  const colors = new Float32Array(p.count * 3),
    indices = new Uint16Array(p.count * 4),
    weights = new Float32Array(p.count * 4);
  const smooth = T.MathUtils.smoothstep;
  const width = rank === "q" ? 0.89 : rank === "k" ? 1.06 : 1;
  // The staff's centre line, fitted to the sculpt below the hand.
  const staffAxis = (h: number) => [-0.3754 - 0.064 * h, 0.1146 + 0.018 * h];
  // A flat, plain-gold texel of the shaft in robes.webp (measured), to paint
  // a pawn's staff head: the shaft's own UVs cross a seam and grey trim.
  const shaftPaint: [number, number] = [0.83, 0.6549];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = 2 * p.getY(i),
      z = p.getZ(i),
      side = x > 0 ? "L" : "R",
      ax = Math.abs(x);
    const cape = !mage && isCape(y, z, x);
    if (cape) capeVertex[i] = 1;
    let a = torso,
      b = hips,
      c = hips,
      mix = 0,
      toe = 0;
    let px = x * (mage ? 0.696 : 0.68) * width,
      py = y * (mage ? 0.664 : 0.716),
      pz = z * 0.68;

    const staff = mage && x < -0.31 && z > 0.022 && (y < 1.06 || y > 1.379);
    if (mage) {
      px = x * 0.664 * width;
      pz = z * 0.664;

      // Draw the high shoulder folds under the mantle without shortening the arms.
      const shoulder = smooth(y, 1.17, 1.39) * (1 - smooth(ax, 0.23, 0.318));
      if (!staff) {
        py -= 0.081 * shoulder;
        pz *= 1 - 0.19 * shoulder;
        px *= 1 - 0.16 * shoulder;
        // A more grounded stance through the ankle and the hem.
        const stance = 1 - smooth(y, 0.095, 0.72);
        px += 0.018 * stance * Math.tanh(x * 11);
        pz += 0.028 * stance * Math.tanh(x * 12);
      }
      // Retain the reference's entire lower body, including ankle seams and sandals.
      if (!staff) {
        const bend = 1 - smooth(y, 0.09, 0.84);
        pz +=
          0.047 * bend * Math.tanh(x * 9) +
          0.025 * Math.exp(-((y - 0.416) ** 2) / 0.034);
        py -= 0.034 * smooth(y, 1.34, 1.48) * (1 - smooth(ax, 0.12, 0.22));
      }
    }
    if (staff && rank !== "n" && y > 1.372) {
      // A pawn carries a plain staff: fold the carved head back onto the
      // shaft's line (fitted to the sculpt below the hand) and round its end.
      // The other ranks' shafts stop short to take their own heads
      // (anatomy/staffHeads).
      const t = Math.min(1, (y - 1.372) / 0.33),
        top = 1.372 + (rank === "p" ? 0.16 : 0.11) * t;
      const [ox, oz] = staffAxis(y),
        [cx, cz] = staffAxis(top);
      const angle = Math.atan2(z - oz, x - ox);
      const cap = Math.max(0, (t - 0.75) / 0.25);
      const r = 0.0155 * Math.sqrt(1 - cap * cap);
      geo.getAttribute("uv").setXY(i, ...shaftPaint);
      // Shade it as the round shaft it now is, not as the carving it was.
      const n = new T.Vector3(Math.cos(angle) * (1 - cap), cap, Math.sin(angle) * (1 - cap)).normalize();
      geo.getAttribute("normal").setXYZ(i, n.x, n.y, n.z);
      px = (cx + r * Math.cos(angle)) * 0.664 * width;
      py = top * 0.664;
      pz = (cz + r * Math.sin(angle)) * 0.664;
    }
    if (!mage && y > 1.245 && ax < 0.124) py -= 0.013 * smooth(y, 1.245, 1.374);

    if (!mage && y > 1.19 && ax < 0.22) {
      const taper = smooth(y, 1.19, 1.29) * (1 - smooth(ax, 0.155, 0.22));
      px *= 1 - 0.29 * taper;
      pz *= 1 - 0.41 * taper;
    }
    if (cape) {
      px *= 0.78;
      // Let the cloth gather behind the mail instead of piercing the back plate.
      if (rank === "p")
        pz -= 0.073 * smooth(y, 0.59, 0.84) * (1 - smooth(y, 1.01, 1.24));
      pz *= 0.91;
    } else if (!mage && y < 0.78) {
      a = hips;
      b = joint("Boot" + side);
      c = joint("Knee" + side);
      mix = 1 - smooth(y, 0.49, 0.765);
      toe = 1 - smooth(y, 0.24, 0.42);
      if (y < 0.235) {
        b = c;
        c = joint("Foot" + side);
        toe = 1 - smooth(y, 0.086, 0.207);
      }
      const reach = 1 - smooth(y, 0.04, 0.74);
      px += Math.sign(x) * 0.016 * reach;
      pz += (0.088 - 0.047 * Math.sign(x)) * reach;
    } else if (!mage && y > 1.06 && ax > 0.12) {
      b = joint("Arm" + side);
      mix = smooth(ax, 0.13, 0.272) * smooth(y, 1.06, 1.166) * 0.72;
    } else if (mage && y < 0.65) {
      b = joint("Boot" + side);
      mix = (1 - smooth(y, 0.2, 0.65)) * 0.43 * smooth(ax, 0.01, 0.122);
    }

    let arm = 0;
    if (armWeights) {
      const offset = 4 * i + (x > 0 ? 0 : 2);
      const upper = armWeights[offset] / 255,
        lower = armWeights[offset + 1] / 255;
      arm = staff ? 1 : Math.min(1, upper + lower);
      if (arm > 0) {
        a = torso;
        b = joint("Arm" + side);
        c = joint("Elbow" + side);
        mix = arm;
        toe = staff ? 1 : lower / (upper + lower);
        // Across the shoulder blades the robe rides the back more than the
        // arm, or the swinging staff arm pushes it out through the cloak.
        if (mage && !staff) mix *= 1 - 0.75 * smooth(-pz, 0.05, 0.09) * (1 - smooth(Math.abs(px), 0.135, 0.17));
      }
    }
    if (!mage && rank === "q" && !cape) [px, py, pz] = ladyFit(px, py, pz);
    p.setXYZ(i, px, py + (mage ? wizardLift(py) : 0), pz);
    let value = mage
      ? white
        ? 1.16
        : 0.122
      : cape
        ? white
          ? 6
          : 0.56
        : white
          ? 1.26
          : 0.61;

    const exposed = mage && (staff || y < 0.146 || ax > 0.294 || arm > 0.86);
    if (exposed) value = 1;
    if (!mage && !cape && y < 0.78) value *= 1.1;

    if (tone && part) {
      tone[i] = value;
      part[i] = staff ? (rank === "r" ? 3 : 2) : exposed ? 1 : 0;
    }
    if (!exposed) value *= foldLight(geo, i);
    // The rook's staff is dark, gnarled wood rather than gilded.
    const wood = staff && rank === "r";
    if (wood) colors.set([value * 0.36, value * 0.27, value * 0.22], 3 * i);
    else if (cape && rank === "k") {
      // The king's cape is dyed the red-brown of the archers' quiver leather.
      const dye = white ? 3.4 : 1.5;
      colors.set([value / (white ? 6 : 0.56) * dye * 0.62, value / (white ? 6 : 0.56) * dye * 0.2, value / (white ? 6 : 0.56) * dye * 0.13], 3 * i);
    } else colors.set([value, value, white ? value * 0.96 : value * 1.09], 3 * i);

    if (legWeights && arm < 0.05 && y < 0.986) {
      const entries = legs
        .map((bone, j) => ({ bone, w: legWeights[6 * i + j] }))
        .filter((item) => item.w > 0);
      const sum = entries.reduce((s, e) => s + e.w, 0);
      if (sum > 0) {
        if (sum < 255) entries.push({ bone: hips, w: 255 - sum });
        const best = entries.sort((a, b) => b.w - a.w).slice(0, 4);
        const total = best.reduce((s, e) => s + e.w, 0);
        best.forEach((e, j) => {
          indices[4 * i + j] = e.bone;
          weights[4 * i + j] = e.w / total;
        });
        continue;
      }
    }
    indices.set([a, b, c, 0], 4 * i);
    weights.set([1 - mix, mix * (1 - toe), mix * toe, 0], 4 * i);
  }
  geo.setAttribute("color", new T.BufferAttribute(colors, 3));
  if (tone && part) geo.userData.wizard = { tone, part, blue: white ? 0.96 : 1.09 };
  geo.setAttribute("skinIndex", new T.BufferAttribute(indices, 4));
  geo.setAttribute("skinWeight", new T.BufferAttribute(weights, 4));
  if (!mage && rank === "q") {
    // Only the boots and greaves remain under the gown. Reject triangles
    // crossing the waist too, including the old floating shoulder fragments.
    const raw = geo.index!.array, keep: number[] = [];
    // The fauld's tassets go too: above the knee, the plates hanging between
    // the thighs, and from mid-thigh up those standing out in front of them
    // (one rode the right thigh and came through the gown's front in her
    // stride; the thigh itself stays within 0.105 of the axis).
    const knee = 0.24, thigh = 0.28;
    for (let j = 0; j < raw.length; j += 3) {
      const tri = [raw[j], raw[j + 1], raw[j + 2]];
      if (Math.max(...tri.map((v) => p.getY(v))) > 0.57) continue;
      const x = tri.reduce((s, v) => s + p.getX(v), 0) / 3, y = tri.reduce((s, v) => s + p.getY(v), 0) / 3;
      if (y > knee && Math.abs(x) < 0.035) continue;
      if (y > thigh && Math.max(...tri.map((v) => p.getZ(v))) > 0.105) continue;
      keep.push(...tri);
    }
    geo.setIndex(keep);
  }
  if (!mage && (rank === "p" || rank === "n")) {
    // The scan's pauldrons are a heap of loose leaf scales with no edge or
    // overlap order; templar.ts gives these two a lathed spaulder instead.
    // Drop every triangle centred on the shoulder (measured in the lab:
    // outboard of the collar, above the armpit), leaving cuirass and arm.
    const raw = geo.index!.array, keep: number[] = [];
    for (let j = 0; j < raw.length; j += 3) {
      const tri = [raw[j], raw[j + 1], raw[j + 2]];
      const ax = tri.reduce((s, v) => s + Math.abs(p.getX(v)), 0) / 3,
        ay = tri.reduce((s, v) => s + p.getY(v), 0) / 3;
      if ((ay > 0.85 && ax > 0.1) || (ay > 0.8 && ax > 0.13)) continue;
      keep.push(...tri);
    }
    // Then the scan's loose shards: once its duplicated vertices are welded
    // by position the suit is one piece (about 11,500 triangles); the rest
    // are slivers of under 50 (measured in the lab) that stood off the
    // cuirass, under the spaulders and along the back as pale or dark flecks.
    const parent = Int32Array.from({ length: p.count }, (_, i) => i);
    const root = (i: number) => {
      while (parent[i] !== i) i = parent[i] = parent[parent[i]];
      return i;
    };
    const join = (a: number, b: number) => {
      a = root(a);
      b = root(b);
      if (a !== b) parent[b] = a;
    };
    const at = new Map<string, number>();
    for (const v of keep) {
      const k = `${Math.round(p.getX(v) * 1e4)},${Math.round(p.getY(v) * 1e4)},${Math.round(p.getZ(v) * 1e4)}`;
      const first = at.get(k);
      if (first === undefined) at.set(k, v);
      else join(first, v);
    }
    for (let j = 0; j < keep.length; j += 3) {
      join(keep[j], keep[j + 1]);
      join(keep[j], keep[j + 2]);
    }
    const size = new Map<number, number>();
    for (let j = 0; j < keep.length; j += 3) size.set(root(keep[j]), (size.get(root(keep[j])) ?? 0) + 1);
    geo.setIndex(keep.filter((_, j) => size.get(root(keep[j - (j % 3)]))! >= 200));
  }
  // The knight's cape is wool, not steel: it gets its own matte mesh, so it
  // stops sharing the plate's gloss and metal reflections.
  let capeGeo: T.BufferGeometry | null = null;
  if (!mage && rank !== "q") {
    const raw = geo.index!.array,
      plate: number[] = [],
      cloth: number[] = [];
    for (let j = 0; j < raw.length; j += 3) {
      const tri = [raw[j], raw[j + 1], raw[j + 2]];
      // A triangle straddling the cape's edge is cloth too: left with the
      // plate it shows as a bright steel shard along the cape.
      if (tri.some((v) => capeVertex[v])) cloth.push(...tri);
      // The archer and lancer supply their own articulated shoulders.
      else if ((rank !== "b" && rank !== "n") || tri.every((v) => p.getY(v) < 0.755))
        plate.push(...tri);
    }
    if (cloth.length) {
      const remap = new Map<number, number>(),
        used: number[] = [];
      for (const v of cloth)
        if (!remap.has(v)) {
          remap.set(v, used.length);
          used.push(v);
        }
      capeGeo = new T.BufferGeometry();
      for (const [name, attr] of Object.entries(geo.attributes)) {
        const size = attr.itemSize,
          out = new Float32Array(used.length * size);
        // Metal took half the light before; matte wool takes all of it.
        const scale = name === "color" ? (white ? 0.68 : 0.6) : 1;
        used.forEach((v, k) => {
          for (let c = 0; c < size; c++) out[k * size + c] = attr.getComponent(v, c) * scale;
        });
        capeGeo.setAttribute(
          name,
          name === "skinIndex"
            ? new T.BufferAttribute(Uint16Array.from(out), size)
            : new T.BufferAttribute(out, size, attr.normalized),
        );
      }
      capeGeo.setIndex(cloth.map((v) => remap.get(v)!));
      geo.setIndex(plate);
    }
  }
  const mat = new T.MeshStandardMaterial({
    map: texture(id, repaint),
    vertexColors: true,
    // Templar plate is polished steel: glossy, with crisp reflections.
    roughness: mage ? 0.92 : 0.55,
    metalness: mage ? 0 : 0.46,
    envMapIntensity: 1,
    side: T.DoubleSide,
  });
  mat.userData.portrait = true;
  const garment = new T.SkinnedMesh(geo, mat);
  garment.name = id;
  scene.add(garment);
  garment.bind(body.skeleton, body.bindMatrix);
  if (capeGeo) {
    const wool = new T.MeshStandardMaterial({
      map: mat.map,
      vertexColors: true,
      roughness: 0.9,
      metalness: 0,
      envMapIntensity: 0.55,
      side: T.DoubleSide,
    });
    wool.userData.portrait = true;
    const cape = new T.SkinnedMesh(capeGeo, wool);
    cape.name = id + "-cape";
    scene.add(cape);
    cape.bind(body.skeleton, body.bindMatrix);
  }
  if (!mage && rank === "q") ladySkirt(body, white);
}

// The front panel and the gown share a continuous waist-to-shoulder profile.
function bodice(y: number) {
  const rise = T.MathUtils.smoothstep(y, 0.62, 0.86);
  return {
    rx: 0.093 + 0.047 * rise,
    rz: 0.094 - 0.004 * rise,
    cz: 0.033 - 0.015 * rise,
    exponent: 2.6 - 0.43 * rise,
  };
}

// The fabric bridges the sternum and rolls back into the ribs at the sides.
// Use the same surface for the dress, centre panel, piping and embroidery.
function bodiceDrape(x: number, y: number, uz: number) {
  if (uz <= 0) return 0;
  // A fitted upper slope with tension carrying the cloth down toward the belt.
  const smooth = T.MathUtils.smoothstep;
  const side = (dx: number) => Math.exp(-((dx / 0.049) ** 2));
  const span = side(x - 0.055) + side(x + 0.055);
  const height = 0.069 + 0.018 * smooth(y, 0.765, 0.844);
  const arc = Math.exp(-(((y - 0.81) / height) ** 2));
  const drape = 0.016 * smooth(y, 0.63, 0.78) * (1 - smooth(y, 0.815, 0.91));
  return (drape + arc * (0.009 + 0.041 * span)) * uz;
}

export function surcoatPanel() {
  const smooth = T.MathUtils.smoothstep;
  const half = (y: number) => 0.054 + 0.033 * smooth(y, 0.62, 0.81);
  const sample = (x: number, y: number) => {
    const { rx, rz, cz, exponent } = bodice(y);
    const uz = Math.max(0, 1 - Math.abs(x / rx) ** exponent) ** (1 / exponent);
    return cz + rz * uz + bodiceDrape(x, y, uz);
  };
  const surface = (t: number, y: number, lift: number) => {
    const x = t * half(y);
    // Soft vertical folds below the bust, and the edges wrap back round the flank.
    const fold = 0.0016 * Math.sin(t * 9.5 + 0.6) * (1 - smooth(y, 0.6, 0.68));
    return new T.Vector3(x, y, sample(x, y) + lift + fold - 0.003 * Math.abs(t) ** 6);
  };
  const cols = 28, rows = 46, yA = 0.6, yB = 0.869;
  const pos: number[] = [], idx: number[] = [];
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i <= cols; i++) {
      pos.push(...surface((i / cols) * 2 - 1, yA + ((yB - yA) * j) / rows, 0.0055).toArray());
      if (i && j) {
        const a = (j - 1) * (cols + 1) + i - 1, b = a + 1, c = a + cols + 1, d = c + 1;
        idx.push(a, b, c, b, d, c);
      }
    }
  const cloth = new T.BufferGeometry();
  cloth.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  cloth.setIndex(idx);
  cloth.computeVertexNormals();
  const trims: T.BufferGeometry[] = [];
  for (const sgn of [-1, 1]) {
    const edge: T.Vector3[] = [];
    for (let j = 0; j <= rows; j += 2) edge.push(surface(sgn, yA + ((yB - yA) * j) / rows, 0.0055));
    trims.push(new T.TubeGeometry(new T.CatmullRomCurve3(edge), 48, 0.0027, 5));
  }
  const girdle: T.Vector3[] = [];
  for (let i = 0; i <= 16; i++) {
    const t = (i / 16) * 2 - 1;
    girdle.push(surface(t, 0.58 - 0.012 * (1 - t * t), 0.0075));
  }
  trims.push(new T.TubeGeometry(new T.CatmullRomCurve3(girdle), 32, 0.0034, 5));
  // A slim cross on the stomacher, where it reads at board distance.
  // Each bar is a strip laid on the cloth, so it never sinks where the surface curves.
  const strip = (xa: number, xb: number, ya: number, yb: number) => {
    const pts: number[] = [], tri: number[] = [];
    for (let j = 0; j <= 6; j++)
      for (let i = 0; i <= 1; i++) {
        const x = xa + (xb - xa) * i, y = ya + ((yb - ya) * j) / 6;
        pts.push(x, y, sample(x, y) + 0.0085 + 0.0016 * Math.sin((x / half(y)) * 9.5 + 0.6) * (1 - smooth(y, 0.6, 0.68)));
        if (j && i) tri.push(2 * j - 2, 2 * j - 1, 2 * j, 2 * j - 1, 2 * j + 1, 2 * j);
      }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pts, 3));
    g.setIndex(tri);
    g.computeVertexNormals();
    return g;
  };
  const cy = 0.636;
  const mark = [strip(-0.0055, 0.0055, cy - 0.03, cy + 0.024), strip(-0.018, 0.018, cy + 0.004, cy + 0.0135)];
  // Corset straps laced across the bodice between waist and bust, each a
  // strip laid on the cloth, edge to edge of the panel.
  const laces = [0.6, 0.658, 0.716].map((y0) => {
    const pts: number[] = [], tri: number[] = [], n = 24, w = 0.0105;
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * 2 - 1;
      for (let j = 0; j <= 1; j++) {
        // A shallow curve, lower at the centre front.
        const p = surface(t, y0 - 0.006 * (1 - t * t) + w * j, 0.0085);
        pts.push(p.x, p.y, p.z);
      }
      if (i) tri.push(2 * i - 2, 2 * i, 2 * i - 1, 2 * i - 1, 2 * i, 2 * i + 1);
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pts, 3));
    g.setIndex(tri);
    g.computeVertexNormals();
    return g;
  });
  return { cloth, trims, mark, laces };
}

/**
 * A linen band round the back and sides of the Templar king's neck, shrunk
 * onto the scan (face-local space): open at the front, under the beard.
 */
function neckcloth(g: T.BufferGeometry) {
  const p = g.getAttribute("position");
  const used = Array.from(new Set(Array.from(g.index!.array)));
  const cx = 0.003, cz = -0.015;
  const rows = [-0.028, -0.008, 0.012, 0.032, 0.05, 0.058], cols = 28, arc = 2.2;
  // Radius of the neck at (angle from the nape, height), from its vertices.
  const radius = (a: number, y: number) => {
    let r = 0;
    for (const i of used) {
      const vy = p.getY(i);
      if (Math.abs(vy - y) > 0.014) continue;
      const dx = p.getX(i) - cx, dz = p.getZ(i) - cz;
      const va = Math.atan2(dx, -dz);
      if (Math.abs(Math.atan2(Math.sin(va - a), Math.cos(va - a))) > 0.2) continue;
      r = Math.max(r, Math.hypot(dx, dz));
    }
    return r;
  };
  const pos: number[] = [], idx: number[] = [];
  const last = new Float32Array(cols + 1);
  rows.forEach((y, j) => {
    // The neck's reach round this row, eased along it: taken raw from the
    // scan's few vertices the band's top edge ran ragged.
    let reach = Array.from({ length: cols + 1 }, (_, i) => radius(-arc + (2 * arc * i) / cols, y) || last[i] || 0.06);
    for (let pass = 0; pass < 3; pass++)
      reach = reach.map((r, i) => Math.max(r, (reach[Math.max(0, i - 1)] + 2 * r + reach[Math.min(cols, i + 1)]) / 4));
    for (let i = 0; i <= cols; i++) {
      const a = -arc + (2 * arc * i) / cols;
      // Hug the neck, with a fold at the top edge; the band's ends taper
      // into the beard.
      let r = reach[i];
      last[i] = r;
      const top = j === rows.length - 1;
      r += top ? 0.0005 : 0.0045 + 0.0012 * Math.sin(9 * a + j);
      pos.push(cx + r * Math.sin(a), y, cz - r * Math.cos(a));
      if (j && i) {
        const k = (j - 1) * (cols + 1) + i;
        idx.push(k - 1, k, k + cols, k, k + cols + 1, k + cols);
      }
    }
  });
  const cloth = new T.BufferGeometry();
  cloth.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  cloth.setIndex(idx);
  cloth.computeVertexNormals();
  const linen = new T.MeshStandardMaterial({ color: 0xcfc6b2, roughness: 0.95, metalness: 0, side: T.DoubleSide });
  linen.userData.portrait = true;
  const mesh = new T.Mesh(cloth, linen);
  mesh.name = "NeckCloth";
  return mesh;
}

/**
 * The open edge under the Templar king's beard (the scan's cut, pulled
 * forward by neckline) ran in a sawtooth: its points alternately high and
 * low, so the beard ended in a row of jagged teeth with the shirt's red and
 * pink showing on them. Relax the front of that edge along itself, every
 * copy of a point (the scan splits them at texture seams) moving together.
 */
function smoothBeardTip(g: T.BufferGeometry) {
  const p = g.getAttribute("position"), index = g.index!.array;
  const key = (i: number) => `${Math.round(p.getX(i) * 1e5)},${Math.round(p.getY(i) * 1e5)},${Math.round(p.getZ(i) * 1e5)}`;
  const first = new Map<string, number>(), weld = new Int32Array(p.count);
  const copies = new Map<number, number[]>();
  for (let i = 0; i < p.count; i++) {
    const k = key(i);
    if (!first.has(k)) first.set(k, i);
    weld[i] = first.get(k)!;
    const list = copies.get(weld[i]);
    if (list) list.push(i);
    else copies.set(weld[i], [i]);
  }
  // Edges used by one triangle only are the open edge.
  const uses = new Map<string, number>();
  for (let t = 0; t < index.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = weld[index[t + e]], b = weld[index[t + ((e + 1) % 3)]];
      const k = a < b ? `${a}_${b}` : `${b}_${a}`;
      uses.set(k, (uses.get(k) ?? 0) + 1);
    }
  const next = new Map<number, number[]>();
  for (const [k, n] of uses) {
    if (n !== 1) continue;
    const [a, b] = k.split("_").map(Number);
    for (const [u, w] of [[a, b], [b, a]]) {
      const list = next.get(u);
      if (list) list.push(w);
      else next.set(u, [w]);
    }
  }
  // Only the front, under the beard: the nape's edge sits in the collar.
  const edge = [...next.keys()].filter((v) => p.getZ(v) > 0 && next.get(v)!.length === 2);
  for (let pass = 0; pass < 8; pass++) {
    const moved = edge.map((v) => {
      const [a, b] = next.get(v)!;
      return [0, 1, 2].map((c) => 0.5 * p.getComponent(v, c) + 0.25 * (p.getComponent(a, c) + p.getComponent(b, c)));
    });
    edge.forEach((v, j) => copies.get(v)!.forEach((i) => p.setXYZ(i, moved[j][0], moved[j][1], moved[j][2])));
  }
}

// Measure the neckline and the circlet from the same local origin as the jaw.
// Both travel with the Head bone when the figure looks around.
function neckline(face: T.Mesh, queen: boolean, king: boolean, mage: boolean) {
  // The source already includes the neck. Exclude disconnected remnants of its shoulder garment.
  const g = face.geometry,
    p = g.getAttribute("position"),
    raw = g.index!.array;
  const clean: number[] = [];
  for (let j = 0; j < raw.length; j += 3) {
    const ids = [raw[j], raw[j + 1], raw[j + 2]];
    if (
      ids.every(
        (i) =>
          p.getY(i) < 0.048 &&
          p.getZ(i) < 0.042 &&
          (Math.abs(p.getX(i)) > 0.051 || p.getZ(i) < -0.05),
      )
    )
      continue;
    // The Templar queen's off-the-shoulder gown supplies the base of her neck
    // (anatomy/ladyBodice); the scan's collar remnant there showed as a pale V.
    if (queen && !mage && ids.every((i) => p.getY(i) < 0.04)) continue;
    clean.push(...ids);
  }

  g.setIndex(clean);
  if (king)
    for (let i = 0; i < p.count; i++) {
      const lift = 1 - T.MathUtils.smoothstep(p.getY(i), -0.043, 0.043);
      p.setZ(
        i,
        p.getZ(i) +
          0.036 * lift * T.MathUtils.smoothstep(p.getZ(i), 0.02, 0.05),
      );
    }
  // The Templar king's nape: the scan's neck is cut off at the top of his
  // stand-up collar, so from above and behind the cut edge and a gap round
  // the neck showed. Flare the back and sides of the neck down and out into
  // the collar, so the neck fills its opening and the cut sits inside it.
  if (king && !mage) {
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i), z = p.getZ(i), x = p.getX(i);
      const low = 1 - T.MathUtils.smoothstep(y, 0.02, 0.07);
      const back = 1 - T.MathUtils.smoothstep(z, -0.06, 0.02);
      if (!low || !back) continue;
      const dx = x - 0.003, dz = z + 0.015, r = Math.hypot(dx, dz) || 1;
      // Most at the nape, a little at the sides (the collar is narrower there).
      const push = low * back * (0.008 + 0.014 * Math.max(0, -dz / r));
      p.setXYZ(i, x + (dx / r) * push, y - 0.038 * low * back, z + (dz / r) * push);
    }
    // The scan paints the cut red (its shirt), and stretched it showed as a
    // raw band: wrap the nape in a linen neckcloth, tucked into the collar.
    // It rides on the head; gradeTemplars dyes it to the king's side.
    face.add(neckcloth(g));
    smoothBeardTip(g);
  }

  if (!queen && !king) return;
  const gold = new T.MeshStandardMaterial({
    color: mage ? 0xc09954 : 0xe4ba68,
    metalness: 0.62,
    roughness: 0.38,
    side: T.DoubleSide,
  });
  gold.userData.portrait = true;
  // A continuous scalloped band follows the brow, with a lower centre for the queen.
  const v: number[] = [],
    tris: number[] = [];
  const count = 96;
  // The Templar king's crown sits on his hair all round: at the back of the
  // head the hair stands out past the band's oval (to 1.09 of it), and the
  // band sank into it. Measure the head's reach round the band's height in
  // each direction and let the band out to clear it.
  const seat = (() => {
    if (!king || mage) return () => 1;
    const bins = 48, reach = new Float32Array(bins);
    for (const i of new Set(Array.from(g.index!.array))) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const a = Math.atan2(x, z + 0.011), h = 0.173 + 0.009 * Math.cos(a);
      if (y < h - 0.004 || y > h + 0.04) continue;
      const k = Math.floor(((a + Math.PI) / (2 * Math.PI)) * bins) % bins;
      reach[k] = Math.max(reach[k], Math.hypot(x / 0.079, (z + 0.011) / 0.102));
    }
    // Its widest within a bin either side, then eased round the ring.
    const wide = reach.map((_, k) => Math.max(reach[(k + bins - 1) % bins], reach[k], reach[(k + 1) % bins]));
    const soft = wide.map((_, k) => (wide[(k + bins - 1) % bins] + 2 * wide[k] + wide[(k + 1) % bins]) / 4);
    return (a: number) => {
      const f = (((a + Math.PI) / (2 * Math.PI)) * bins - 0.5 + bins) % bins;
      const k = Math.floor(f), t = f - k;
      const r = soft[k] * (1 - t) + soft[(k + 1) % bins] * t;
      // The inner face (0.914 of the oval) clears the hair by a few millimetres.
      return Math.max(1, (r + 0.04) / 0.914);
    };
  })();
  for (let i = 0; i <= count; i++) {
    const a = (i * 2 * Math.PI) / count,
      front = Math.max(0, Math.cos(a)),
      out = seat(a);
    const h =
      (queen ? 0.188 : 0.173) +
      0.009 * Math.cos(a) -
      (queen ? 0.018 * front ** 10 : 0);
    const peak = (0.5 + 0.5 * Math.cos(a * (queen ? 6 : 8))) ** 3;
    const rise = queen
      ? 0.019 + peak * (0.035 + 0.049 * front)
      : 0.036 + peak * (i % 24 === 0 ? 0.067 : 0.051);
    for (const [dh, r] of [
      [0, 1],
      [0.006, 1.045],
      [0.011, 1],
      [rise, 1 + 0.07 * peak],
      [rise, 0.924 + 0.07 * peak],
      [0, 0.914],
      [0, 1],
    ]) {
      v.push(
        Math.sin(a) * (queen ? 0.098 : 0.079) * r * out,
        h + dh,
        Math.cos(a) * (queen ? 0.119 : 0.102) * r * out - (queen ? 0.002 : 0.011),
      );
      const n = v.length / 3 - 1;
      if (i && n % 7) tris.push(n - 8, n - 1, n, n - 8, n, n - 7);
    }
  }
  const crown = new T.BufferGeometry();
  crown.setAttribute("position", new T.Float32BufferAttribute(v, 3));
  crown.setIndex(tris);
  crown.computeVertexNormals();
  const circlet = new T.Mesh(crown, gold);
  // Named so the queen's veil (anatomy/queenVeil) can seat it on the cloth.
  circlet.name = "Crown";
  face.add(circlet);
  const gem = new T.MeshStandardMaterial({
    color: mage ? 0x86649c : 0xa12925,
    roughness: 0.21,
  });
  gem.userData.portrait = true;
  const jewel = new T.Mesh(new T.OctahedronGeometry(0.016), gem);
  jewel.position.set(0, queen ? 0.203 : 0.205, queen ? 0.124 : 0.108 * seat(0) - 0.011);
  jewel.scale.set(0.86, 1.33, 0.63);
  jewel.name = "CrownJewel";
  face.add(jewel);
}

/**
 * The queen's gown skirt, after the Galaad queen miniature: fitted over the
 * hips, then falling in a few broad, soft, irregular folds to a wide A-line
 * flare that pools on the floor and trails a little behind. A wrap panel
 * crosses the front from her left hip to a high slit over her right thigh,
 * its overlapping edge stepped and gilt. A wide leather belt with a buckle
 * and a hanging strap end closes the waist.
 *
 * It is skinned to the hips and, increasingly toward the hem, to the thigh
 * bones on its own side, so the cloth swings with the stride instead of
 * being pierced by the knees.
 */
function ladySkirt(body: T.SkinnedMesh, white: boolean) {
  const bones = body.skeleton.bones;
  const bone = (name: string) => bones.findIndex((b) => b.name === name);
  const hips = bone("Hips"), torso = bone("Torso"), left = bone("BootL"), right = bone("BootR");
  const kneeL = bone("KneeL"), kneeR = bone("KneeR");
  const smooth = T.MathUtils.smoothstep;
  const TAU = 2 * Math.PI;
  // t runs from the shoulder blades (negative: the back bodice) through the
  // waist (0) to the hem (1).
  // The back bodice stops under the off-shoulder band (anatomy/ladyBodice).
  const top = 0.61, hem = 0.055, rows = 88, cols = 168, start = -0.472;
  // The slit opens high on her right thigh (x < 0) and widens to the floor.
  const slitTop = 0.2, A0 = -0.34;
  const centre = (t: number) => A0 * smooth(t, 0, slitTop);
  // Above the waist the bodice wraps forward to tuck under the surcoat's edges.
  const slit = (t: number) => (t < 0 ? 0 : 0.22 * smooth(t, slitTop, 1) ** 0.75);
  // The wrap panel's edge: from the left hip under the belt, diagonally down
  // to the top of the slit.
  const wrapFrom = 0.03;
  const wrapAt = (t: number) => T.MathUtils.lerp(0.42, A0, T.MathUtils.clamp((t - wrapFrom) / (slitTop - wrapFrom), 0, 1));
  const ring = (t: number, a: number, inset: number) => {
    const d = Math.max(0, t);
    const yb = top - (top - hem) * t;
    // Heavy wool: fitted over the hips, then one continuous fall that widens
    // a little faster toward the hem (no knee break, no bell).
    const hip = smooth(d, 0, 0.17);
    const fall = d ** 1.6;
    const profile = bodice(yb);
    const rx = t < 0 ? profile.rx : 0.093 + 0.05 * hip + 0.012 * d + 0.1 * fall;
    const rz = t < 0 ? profile.rz : 0.094 + 0.042 * hip + 0.01 * d + 0.1 * fall;
    // A few deep, soft, irregular folds (five or so), their spacing warped so
    // none repeats and each with its own depth; they start narrow under the
    // belt, broaden and deepen toward the hem, with a second set of shallower
    // folds appearing only lower down between them.
    const w = a + 0.35 * Math.sin(2 * a + 0.8) + 0.2 * Math.sin(3 * a + 2.1);
    let f = 0.75 * Math.sin(5 * w + 1.3 + 0.6 * d) + 0.25 * smooth(d, 0.2, 0.7) * Math.sin(9 * w + 0.4 - 1.5 * d);
    // Heavy cloth bulges out over its folds; the valleys stay shallow so the
    // shins never show through them in a stride.
    f = f > 0 ? f : -0.45 * (-f) ** 1.25;
    const vary = 0.6 + 0.4 * Math.sin(3 * a + 1.7 + 0.8 * Math.sin(a));
    const depth = t < 0 ? 0 : (0.003 + 0.045 * smooth(d, 0.1, 1) + 0.016 * d * d) * vary;
    // Only a few soft secondary creases that wander as they fall, and a light
    // gathering right under the belt (fine regular pleats read as ruled lines).
    const wander = 1.6 * Math.sin(5 * a + 3 * d) + 0.6 * Math.sin(11 * a - 4 * d);
    const crease = (0.5 + 0.5 * Math.sin(13 * a + 3 * d + wander)) ** 3;
    const gather = (0.5 + 0.5 * Math.sin(29 * a + 2 * Math.sin(7 * a))) ** 2 * smooth(d, 0, 0.03) * (1 - smooth(d, 0.04, 0.12));
    // The slit's edges: a soft rolled hem a few centimetres in, the very
    // edge turning under, so the opening reads as cloth, not a cut.
    let roll = 0;
    const h0 = slit(t);
    if (h0 > 0.001) {
      const rel = (((a - centre(t)) % TAU) + TAU) % TAU;
      const dist = Math.min(Math.abs(rel - h0), Math.abs(TAU - h0 - rel));
      roll = (0.0045 * Math.exp(-(((dist - 0.05) / 0.03) ** 2)) - 0.004 * Math.exp(-((dist / 0.012) ** 2))) * smooth(h0, 0, 0.05);
    }
    const wrinkle = t < 0 ? 0 : 0.0015 * crease * smooth(d, 0.15, 0.9) + 0.003 * gather + roll;
    // The wrap: the panel under the overlapping edge sits a few millimetres in.
    let lap = 0;
    if (t > 0.02 && t < slitTop) {
      const u = (((a - centre(t)) % TAU) + TAU) % TAU, span = wrapAt(t) - centre(t);
      lap = 0.0045 * smooth(t, 0.02, 0.05) * smooth(u, 0, 0.1) * (1 - smooth(u, span - 0.025, span + 0.005));
    }
    const e = 2 / (t < 0 ? profile.exponent : T.MathUtils.lerp(2.6, 2.1, d));
    const sa = Math.sin(a), ca = Math.cos(a);
    const ux = Math.sign(sa) * Math.abs(sa) ** e, uz = Math.sign(ca) * Math.abs(ca) ** e;
    // Ease over the front of the thighs so a striding knee stays under the cloth.
    const ease = uz > 0 ? 0.016 * uz * smooth(d, 0.04, 0.3) : 0;
    // A short train: the back of the skirt reaches further and lies lower.
    const train = uz < 0 ? 0.045 * d ** 3 * -uz : 0;
    const out = depth * f + wrinkle - inset - lap;
    // An uneven hem that pools: shorter in front (her shoes show), lower behind,
    // lifted on the crests of the folds.
    const y = Math.max(
      0.014,
      yb - 0.004 * d ** 4 * Math.sin(7 * a + 2.2 + 1.5 * Math.sin(3 * a)) + 0.012 * d ** 4 * f + 0.012 * d ** 4 * Math.max(0, uz) - 0.032 * d ** 4 * Math.max(0, -uz) +
        // Lifted a little over the forward (right) foot.
        0.014 * d ** 4 * Math.max(0, uz) * smooth(-ux, 0.1, 0.7),
    );
    // Her weight is on her left leg: the skirt hangs a touch that way.
    const sway = 0.012 * d * d;
    // Above the waist the bodice centres on the ribcage, hugging the back.
    const cz = t < 0 ? profile.cz : 0.033 + 0.02 * d * d;
    return new T.Vector3((rx + out) * ux + sway, y, cz + (rz + out + ease + train) * uz + (t < 0 ? bodiceDrape(rx * ux, yb, uz) : 0));
  };
  const sheet = (inset: number, flip: boolean, from = start, to = 1, count = rows, open = true) => {
    const pos: number[] = [], idx: number[] = [];
    for (let j = 0; j <= count; j++) {
      const t = from + ((to - from) * j) / count, h = open ? slit(t) : 0, c = open ? centre(t) : 0;
      for (let i = 0; i <= cols; i++) {
        const a = c + h + (i / cols) * (TAU - 2 * h);
        pos.push(...ring(t, a, inset).toArray());
        if (i && j) {
          const p0 = (j - 1) * (cols + 1) + i - 1, p1 = p0 + 1, p2 = p0 + cols + 1, p3 = p2 + 1;
          if (flip) idx.push(p0, p1, p2, p1, p3, p2);
          else idx.push(p0, p2, p1, p1, p2, p3);
        }
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  const edge = (points: T.Vector3[], r: number) =>
    new T.TubeGeometry(new T.CatmullRomCurve3(points), points.length * 3, r, 5);
  const hemLine: T.Vector3[] = [], leftEdge: T.Vector3[] = [], rightEdge: T.Vector3[] = [];
  for (let i = 0; i <= 96; i++) {
    const h = slit(1);
    hemLine.push(ring(1, centre(1) + h + (i / 96) * (TAU - 2 * h), -0.001));
  }
  const bodiceL: T.Vector3[] = [], bodiceR: T.Vector3[] = [];
  for (let j = 0; j <= rows; j++) {
    const t = start + ((1 - start) * j) / rows;
    if (slit(t) <= 0.001 && j < rows - 1) continue;
    (t < 0 ? bodiceL : leftEdge).push(ring(t, centre(t) + slit(t), -0.001));
    (t < 0 ? bodiceR : rightEdge).push(ring(t, centre(t) + TAU - slit(t), -0.001));
  }
  // The wrap panel's overlapping edge, from under the belt to the slit.
  const wrapEdge: T.Vector3[] = [];
  for (let j = 0; j <= 16; j++) {
    const t = wrapFrom + 0.012 + ((slitTop - wrapFrom - 0.012) * j) / 16;
    wrapEdge.push(ring(t, wrapAt(t) - 0.006, -0.0012));
  }
  wrapEdge.push(leftEdge[0]);
  // The skirt is the red-brown of the archers' quiver leather.
  const fabric = white ? 0x9a5032 : 0x5a2a1c, lining = white ? 0x6e3522 : 0x3a1b12, gold = 0xc49852;
  // A wide leather belt at the natural waist, a buckle a little to her left
  // and the strap's end hanging from it down the skirt.
  const leather = 0x473328;
  const belt = sheet(-0.0075, false, -0.04, 0.05, 6, false);
  const beltRim = (t: number) => {
    const line: T.Vector3[] = [];
    for (let i = 0; i <= 72; i++) line.push(ring(t, (i / 72) * TAU, -0.0085));
    return line;
  };
  const buckleA = 0.16, buckleT = 0.005;
  const bp = ring(buckleT, buckleA, -0.011);
  const facing = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 0, 1), new T.Vector3(Math.sin(buckleA), 0, Math.cos(buckleA)));
  const buckle = new T.TorusGeometry(0.021, 0.0042, 6, 4).rotateZ(Math.PI / 4).scale(0.85, 1.25, 1).applyQuaternion(facing).translate(bp.x, bp.y, bp.z);
  const prong = new T.CylinderGeometry(0.0022, 0.0022, 0.03, 6).rotateZ(Math.PI / 2).applyQuaternion(facing).translate(bp.x, bp.y, bp.z);
  // The strap end: tucked through the buckle, hanging to mid-thigh, tapering
  // to a point capped in brass.
  const strap = (() => {
    const pos: number[] = [], idx: number[] = [], n = 14, end = 0.27;
    for (let j = 0; j <= n; j++) {
      const t = 0.02 + ((end - 0.02) * j) / n;
      const half = 0.055 * (j === n ? 0.15 : 1) * (1 - 0.15 * (t / end));
      for (let i = 0; i <= 2; i++) {
        pos.push(...ring(t, buckleA - 0.02 + (i - 1) * half, -0.0105).toArray());
        if (i && j) {
          const p0 = (j - 1) * 3 + i - 1, p1 = p0 + 1, p2 = p0 + 3, p3 = p2 + 1;
          idx.push(p0, p2, p1, p1, p2, p3);
        }
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  })();
  // The kirtle under the gown: a panel of plain linen behind the slit, so
  // the opening shows an underdress, not the gown's lining or a bare greave.
  // It follows the same folds a little further in, so it never shows through.
  const kirtle = (() => {
    const pos: number[] = [], idx: number[] = [], n = 40, m = 24, from = slitTop - 0.04;
    for (let j = 0; j <= n; j++) {
      const t = from + ((1 - from) * j) / n, span = slit(t) + 0.14;
      for (let i = 0; i <= m; i++) {
        pos.push(...ring(t, centre(t) - span + (2 * span * i) / m, 0.02).toArray());
        if (i && j) {
          const p0 = (j - 1) * (m + 1) + i - 1, p1 = p0 + 1, p2 = p0 + m + 1, p3 = p2 + 1;
          idx.push(p0, p2, p1, p1, p2, p3);
        }
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  })();
  const tipAt = ring(0.255, buckleA - 0.02, -0.012);
  const chape = new T.SphereGeometry(0.009, 8, 6).scale(1, 1.5, 0.5).applyQuaternion(facing).translate(tipAt.x, tipAt.y, tipAt.z);
  const parts: [T.BufferGeometry, number][] = [
    [sheet(0, false), fabric],
    // Inset enough that the deep fold valleys never push the lining through.
    [sheet(0.0065, true), lining],
    [kirtle, white ? 0xb3ac99 : 0x3e3724],
    [belt, leather],
    [edge(beltRim(-0.04), 0.0024), gold],
    [edge(beltRim(0.05), 0.0024), gold],
    [buckle, gold],
    [prong, gold],
    [strap, leather],
    [chape, gold],
    [edge(hemLine, 0.0032), gold],
    [edge(leftEdge, 0.003), gold],
    [edge(rightEdge, 0.003), gold],
    [edge(wrapEdge, 0.0028), gold],
  ];
  const baked = parts.map(([g, color]) => {
    const geo = g.index ? g : g.toNonIndexed();
    geo.deleteAttribute("uv");
    finishPlate(geo, color);
    const c = new T.Color(color), n = geo.getAttribute("normal");
    const rgb = new Float32Array(n.count * 3);
    for (let i = 0; i < n.count; i++) {
      const k = (0.79 + 0.21 * n.getY(i)) * (color === gold ? 1 : foldLight(geo, i));
      rgb.set([c.r * k, c.g * k, c.b * k], 3 * i);
    }
    geo.setAttribute("color", new T.BufferAttribute(rgb, 3));
    return geo;
  });
  const geo = mergeGeometries(baked)!;
  const p = geo.getAttribute("position");
  const skin = new Uint16Array(p.count * 4), weight = new Float32Array(p.count * 4);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    const t = (top - y) / (top - hem);
    // The waist and hips ride the torso, as the bodice and the body under
    // them do: on the (never moving) hips bone the gown stood upright as a
    // hollow cone while she fell back in death.
    if (t < 0) {
      skin.set([torso, 0, 0, 0], 4 * i);
      weight.set([1, 0, 0, 0], 4 * i);
      continue;
    }
    // From just under the belt the cloth hangs from the thighs (their hinge
    // is right there, so a stride barely pulls at it), so it stays over
    // them whatever the waist does.
    const leg = 0.94 * smooth(t, 0.02, 0.4);
    const share = 0.5 + 0.5 * T.MathUtils.clamp(x / 0.09, -1, 1);
    // Below the knee, part of the nearer leg's pull comes from the shin, so a
    // bent knee carries the hem back with the calf.
    const shin = 0.5 * smooth(t, 0.55, 0.85);
    const l = leg * share, r = leg * (1 - share);
    if (share >= 0.5) {
      skin.set([torso, left, right, kneeL], 4 * i);
      weight.set([1 - leg, l * (1 - shin), r, l * shin], 4 * i);
    } else {
      skin.set([torso, left, right, kneeR], 4 * i);
      weight.set([1 - leg, l, r * (1 - shin), r * shin], 4 * i);
    }
  }
  geo.setAttribute("skinIndex", new T.BufferAttribute(skin, 4));
  geo.setAttribute("skinWeight", new T.BufferAttribute(weight, 4));
  const skirt = new T.SkinnedMesh(geo, body.material);
  skirt.name = "Skirt";
  body.parent!.add(skirt);
  skirt.bind(body.skeleton, body.bindMatrix);
}
