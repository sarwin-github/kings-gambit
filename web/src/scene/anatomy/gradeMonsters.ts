import * as T from "three";
import type { PieceKind } from "../../core/types";
import { fbm } from "./hide";

/**
 * What each part of a monster is made of. monsters.ts tags every vertex with
 * one of these (a "tone" attribute) and, for swept parts such as horns, teeth,
 * claws and cords, where it sits along the sweep, root 0 to tip 1, and around
 * it (a "lane" attribute). Both are consumed and removed here.
 */
export const TONE = {
  skin: 0,
  skull: 1,
  tooth: 2,
  gum: 3,
  eye: 4,
  glint: 5,
  horn: 6,
  bone: 7,
  talon: 8,
  cloth: 9,
  leather: 10,
  rope: 11,
  tendril: 12,
  spine: 13,
  fin: 14,
} as const;
const ROLES = 15;
const DEPTH = 0.66;

// Colours are authored as sRGB hex; T.Color stores them linear, like the
// vertex colours they replace.
const c = (h: number) => new T.Color(h);
type Ramp = [root: T.Color, mid: T.Color, tip: T.Color];
const ramp = (a: number, b: number, d: number): Ramp => [c(a), c(b), c(d)];

function palette(white: boolean) {
  return white
    ? {
        // Sallow, ash-ochre hide: pale for the light side, but living skin
        // rather than grey clay.
        skin: c(0x8b745d),
        patch: c(0x7a785a),
        dorsal: c(0x5e554b),
        belly: c(0xa88f74),
        flush: c(0xa8665a),
        grime: c(0x3c2e22),
        mud: c(0x4a3a2a),
        scar: c(0xc6a596),
        cloth: c(0x7f7461),
        hem: c(0x463726),
        stain: c(0x5e4c33),
        leather: c(0x4a3324),
        worn: c(0x7a5e44),
        rope: c(0x8a7652),
        horn: ramp(0x2a2019, 0x6a5438, 0xcbb68c),
        bone: ramp(0x5a4630, 0xa8946e, 0xd5c6a0),
        skull: c(0xc0ab84),
        tooth: ramp(0x5e4630, 0xb4a07a, 0xd8caa6),
        talon: ramp(0x1c1611, 0x3e3226, 0x9a8866),
        gum: c(0x4a1214),
        glint: c(0xd0a83c),
      }
    : {
        // Soot-dark, bruised umber hide for the dark side.
        skin: c(0x483d37),
        patch: c(0x3f393b),
        dorsal: c(0x2c2627),
        belly: c(0x5e4a3c),
        flush: c(0x5e2e2a),
        grime: c(0x1a1310),
        mud: c(0x2a2018),
        scar: c(0x7a5a50),
        // Rags dyed with madder long ago, now nearly black with filth.
        cloth: c(0x3c2a27),
        hem: c(0x1e1612),
        stain: c(0x2a1d19),
        leather: c(0x2c1e16),
        worn: c(0x4e3828),
        rope: c(0x5a4b36),
        horn: ramp(0x1e1712, 0x4a3a28, 0x8f7b5c),
        bone: ramp(0x3a2c1f, 0x7a6a50, 0xa89878),
        skull: c(0x8e7c60),
        tooth: ramp(0x4e3a28, 0x9a8868, 0xbcae8e),
        talon: ramp(0x161210, 0x2e261e, 0x6a5a46),
        gum: c(0x3a0c0e),
        // Ember-red eyes on the dark side, yellow on the light.
        glint: c(0xd04a1c),
      };
}

// How much of the baked shading (occlusion, edges, mottling) each material
// keeps, as an exponent on its brightness relative to the material's mean.
// Parts built from mixed source colours (tentacles, spines) keep less.
const KEEP = [1.1, 1.1, 0.6, 0.6, 0.3, 0.2, 0.7, 0.6, 0.6, 0.85, 0.8, 0.7, 0.5, 0.6, 0.6];

/**
 * Two spots on the shared skin texture for parts that should not take its
 * scales: its glossiest texel, for wet mouths and eyes, a smooth,
 * moderately rough one for teeth, and its roughest, for cloth. Their colour is divided out of the vertex
 * colour, so the texel's tint does not shift the part.
 */
type Spot = { uv: [number, number]; tint: T.Color };
let spots: { wet: Spot; enamel: Spot; matte: Spot } | null | undefined;
function findSpots(mat: T.MeshStandardMaterial) {
  if (spots !== undefined) return spots;
  const rough = mat.roughnessMap as T.DataTexture | null,
    map = mat.map as T.DataTexture | null;
  const r = rough?.image?.data as Uint8Array | undefined,
    m = map?.image?.data as Uint8Array | undefined;
  if (!r || !m || !rough || !map || rough.image.width !== map.image.width) return (spots = null);
  const N = rough.image.width as number;
  let mean = [0, 0, 0];
  for (let i = 0; i < N * N; i++) for (let k = 0; k < 3; k++) mean[k] += m[4 * i + k];
  mean = mean.map((v) => v / (N * N));
  // A 2x2 block, sampled at its shared corner, is what bilinear filtering
  // returns for a collapsed UV.
  const block = (x: number, y: number, ch: number, d: Uint8Array) =>
    (d[4 * (y * N + x) + ch] + d[4 * (y * N + x + 1) + ch] + d[4 * ((y + 1) * N + x) + ch] + d[4 * ((y + 1) * N + x + 1) + ch]) / 4;
  let wet = [0, 0],
    wetG = 1e9,
    enamel = [0, 0],
    enamelScore = 1e9,
    matte = [0, 0],
    matteG = -1;
  for (let y = 0; y < N - 1; y++)
    for (let x = 0; x < N - 1; x++) {
      const g = block(x, y, 1, r);
      if (g > matteG) {
        matteG = g;
        matte = [x, y];
      }
      if (g < wetG) {
        wetG = g;
        wet = [x, y];
      }
      const spread = Math.abs(r[4 * (y * N + x) + 1] - r[4 * (y * N + x + 1) + 1]) + Math.abs(r[4 * (y * N + x) + 1] - r[4 * ((y + 1) * N + x) + 1]);
      const score = Math.abs(g - 160) + 2 * spread;
      if (score < enamelScore) {
        enamelScore = score;
        enamel = [x, y];
      }
    }
  const spot = ([x, y]: number[]): Spot => ({
    uv: [(x + 1) / N, (y + 1) / N],
    tint: new T.Color(block(x, y, 0, m) / mean[0], block(x, y, 1, m) / mean[1], block(x, y, 2, m) / mean[2]),
  });
  return (spots = { wet: spot(wet), enamel: spot(enamel), matte: spot(matte) });
}

const smooth = T.MathUtils.smoothstep;
const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};
function along(r: Ramp, t: number, out: T.Color) {
  return t < 0.4 ? out.copy(r[0]).lerp(r[1], smooth(t, 0, 0.4)) : out.copy(r[1]).lerp(r[2], smooth(t, 0.4, 1));
}

/**
 * Final colour and shading pass for the monsters figures, run once per build
 * after every bake (occlusion, edges, hide) in armyFigures.figure(): vertex
 * colours and materials are final here, so this is where the army's palette,
 * value range and surface finish are graded.
 *
 * Living hide: countershaded (cool, dark back; warm, pale belly), blotched
 * with pigment, flushed where the skin is thin (lips, eyelids, knuckles,
 * fins), scarred, and filthy on the hands, knees and feet. Bone and horn
 * yellow with age and darken toward the root; mouths are wet; cloth, rawhide
 * and cord are matte, dirty and darkest at the hem.
 */
export function gradeMonsters(scene: T.Object3D, rank: PieceKind, white: boolean) {
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    const mesh = o as T.SkinnedMesh;
    if (!mesh.isMesh || !mesh.geometry.getAttribute("tone")) return;
    const mat = mesh.material as T.MeshStandardMaterial;
    grade(mesh, rank, white, findSpots(mat));
    mesh.geometry.deleteAttribute("tone");
    mesh.geometry.deleteAttribute("lane");
    // Hide is a matte, slightly oily dielectric (its near-zero metalness is
    // kept), with much less of the room reflected in it than polished plate:
    // that sheen is what read as plastic. Wet mouths and eyes get their gloss
    // from the texture spot.
    mat.roughness = 0.97;
    mat.envMapIntensity = 0.72;
    mat.needsUpdate = true;
  });
}

function grade(mesh: T.SkinnedMesh, rank: PieceKind, white: boolean, spot: ReturnType<typeof findSpots>) {
  const g = mesh.geometry;
  const pos = g.getAttribute("position"),
    nor = g.getAttribute("normal"),
    col = g.getAttribute("color"),
    tone = g.getAttribute("tone"),
    lane = g.getAttribute("lane"),
    uv = g.getAttribute("uv");
  if (!pos || !nor || !col || !tone || !lane) return;
  const n = pos.count;
  const P = palette(white);
  const role = (i: number) => Math.round(tone.getX(i));

  // Skin weights name the region: hands hang from the wrists, feet from the
  // ankles, the head from the neck.
  const bones = mesh.skeleton?.bones ?? [];
  const si = g.getAttribute("skinIndex"),
    sw = g.getAttribute("skinWeight");
  const weight = (prefix: string) => {
    const ids = new Set(bones.flatMap((b, i) => (b.name.startsWith(prefix) ? [i] : [])));
    const out = new Float32Array(n);
    if (si && sw && ids.size)
      for (let i = 0; i < n; i++)
        for (let k = 0; k < 4; k++) if (ids.has(si.array[4 * i + k])) out[i] += sw.array[4 * i + k];
    return out;
  };
  const hand = weight("Wrist"),
    foot = weight("Foot"),
    head = weight("Head");
  const knees = bones.flatMap((b, i) =>
    b.name.startsWith("Knee") ? [new T.Vector3().setFromMatrixPosition(mesh.skeleton.boneInverses[i].clone().invert())] : [],
  );

  // Extents, anchors and each material's mean brightness.
  const v = new T.Vector3(),
    nv = new T.Vector3();
  let minY = Infinity,
    maxY = -Infinity;
  const sum = new Float64Array(ROLES),
    count = new Float64Array(ROLES);
  const mouth = new T.Vector3(),
    eye = [new T.Vector3(), new T.Vector3()];
  let mouthN = 0;
  const eyeN = [0, 0];
  let clothLo = Infinity,
    clothHi = -Infinity;
  const lum = (i: number) => 0.2126 * col.getX(i) + 0.7152 * col.getY(i) + 0.0722 * col.getZ(i);
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pos, i);
    minY = Math.min(minY, v.y);
    maxY = Math.max(maxY, v.y);
    const r = role(i);
    sum[r] += lum(i);
    count[r]++;
    if (r === TONE.gum || r === TONE.tooth) {
      mouth.add(v);
      mouthN++;
    }
    if (r === TONE.eye) {
      eye[v.x > 0 ? 1 : 0].add(v);
      eyeN[v.x > 0 ? 1 : 0]++;
    }
    if (r === TONE.cloth) {
      clothLo = Math.min(clothLo, v.y);
      clothHi = Math.max(clothHi, v.y);
    }
  }
  const H = Math.max(1e-3, maxY - minY);
  const hasMouth = mouthN > 0;
  if (hasMouth) mouth.divideScalar(mouthN);
  const eyes = eye.flatMap((e, k) => (eyeN[k] ? [e.divideScalar(eyeN[k])] : []));
  // The mouth's half-width and half-height, for the lips round it.
  let lip = 0,
    lipY = 0;
  if (hasMouth)
    for (let i = 0; i < n; i++)
      if (role(i) === TONE.gum || role(i) === TONE.tooth) {
        lip = Math.max(lip, Math.abs(pos.getX(i) - mouth.x));
        lipY = Math.max(lipY, Math.abs(pos.getY(i) - mouth.y));
      }
  const mean = Array.from(sum, (s, k) => (count[k] ? s / count[k] : 1));

  // A few healed wounds on the torso and upper arms: pale, puckered welts
  // with a shadowed rim, and the brutes carry a three-clawed rake.
  type Scar = { at: T.Vector3; dir: T.Vector3; up: T.Vector3; half: number; wide: number };
  const scars: Scar[] = [];
  {
    let seed = rank.charCodeAt(0) * 7919 + (white ? 13 : 71);
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const pool: number[] = [];
    for (let i = 0; i < n; i += 7) {
      const up = (pos.getY(i) - minY) / H;
      if (role(i) === TONE.skin && up > 0.42 && up < 0.74 && head[i] < 0.2 && hand[i] < 0.05) pool.push(i);
    }
    const many = rank === "r" || rank === "k" ? 5 : 3;
    for (let k = 0; k < many && pool.length; k++) {
      const i = pool[Math.floor(rand() * pool.length)];
      const at = new T.Vector3().fromBufferAttribute(pos, i),
        up = new T.Vector3().fromBufferAttribute(nor, i).normalize();
      const dir = new T.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).cross(up).normalize();
      const half = 0.03 + 0.03 * rand(),
        wide = 0.007 + 0.003 * rand();
      if (k === 0 && (rank === "r" || rank === "k" || rank === "n")) {
        const step = new T.Vector3().crossVectors(dir, up).normalize().multiplyScalar(0.02);
        for (const o of [-1, 0, 1]) scars.push({ at: at.clone().addScaledVector(step, o), dir, up, half: half * 1.2, wide });
      } else scars.push({ at, dir, up, half, wide });
    }
  }

  const out = new T.Color(),
    tmp = new T.Color(),
    d = new T.Vector3();
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pos, i);
    nv.fromBufferAttribute(nor, i).normalize();
    const r = role(i),
      t = lane.getX(i),
      a = lane.getY(i);
    const up = (v.y - minY) / H;
    const shade = T.MathUtils.clamp(lum(i) / Math.max(1e-4, mean[r]), 0.2, 1.8) ** KEEP[r];
    const noise = (f: number, o = 0) => fbm(v.x * f + o, v.y * f, v.z * f);

    // Living hide, shared by the skin and the fleshy roots of spines, fins
    // and tentacles.
    const hide = (target: T.Color, dirt: boolean) => {
      target.copy(P.skin);
      target.lerp(P.patch, 0.5 * smooth(noise(4.3, 3), -0.05, 0.3));
      const dorsal = smooth(-nv.z * 0.8 + nv.y * 0.5, -0.1, 0.8);
      target.lerp(P.dorsal, 0.6 * dorsal);
      // Darker blotches and freckling through the pigment.
      target.multiplyScalar(0.8 + 0.3 * smooth(noise(9, 17), -0.35, 0.35));
      const belly = smooth(nv.z, 0.2, 0.9) * smooth(up, 0.35, 0.5) * (1 - smooth(up, 0.72, 0.85));
      target.lerp(P.belly, 0.4 * belly);
      // Thin skin shows the blood under it.
      let flush = 0.14 * hand[i] + 0.08 * foot[i];
      if (hasMouth && lip && v.z > mouth.z - 0.04) {
        // The rolled lip round the mouth's rim, not the whole muzzle.
        const e = Math.hypot((v.x - mouth.x) / lip, (v.y - mouth.y) / Math.max(0.02, lipY));
        flush += 0.6 * (1 - smooth(Math.abs(e - 1.05), 0.08, 0.4));
      }
      for (const e of eyes) flush += 0.55 * (1 - smooth(v.distanceTo(e), 0.018, 0.04));
      target.lerp(P.flush, Math.min(0.75, flush));
      if (!dirt) return target;
      // Ground-in dirt: feet and shins, knees, and the hands.
      let knee = 0;
      for (const k of knees) knee = Math.max(knee, (1 - smooth(v.distanceTo(k), 0.035, 0.085)) * smooth(nv.z, -0.1, 0.6));
      const mud =
        Math.max(0.9 * foot[i], 0.95 * (1 - smooth(up, 0.03, 0.22)), 0.6 * knee, 0.5 * hand[i]) *
        (0.55 + 0.45 * smooth(noise(14, 9), -0.3, 0.3));
      target.lerp(P.mud, 0.8 * mud);
      // Scars.
      for (const s of scars) {
        if (nv.dot(s.up) < 0.35) continue;
        d.subVectors(v, s.at);
        if (Math.abs(d.dot(s.up)) > 0.03) continue;
        const l = d.dot(s.dir),
          clamped = T.MathUtils.clamp(l, -s.half, s.half);
        const across = d.addScaledVector(s.dir, -clamped).length();
        const w = s.wide * Math.sqrt(Math.max(0.05, 1 - (clamped / s.half) ** 2));
        const welt = 1 - smooth(across, w * 0.5, w * 1.4);
        const rim = smooth(across, w * 0.9, w * 1.5) * (1 - smooth(across, w * 1.5, w * 2.6));
        target.lerp(P.scar, 0.65 * welt).multiplyScalar(1 - 0.3 * rim);
      }
      return target;
    };

    switch (r) {
      case TONE.skin:
        hide(out, true);
        break;
      case TONE.tendril:
        // Darker and wetter at the mouth, flushing toward the thin tips,
        // paler on the underside.
        hide(out, false)
          .lerp(P.belly, 0.35 * smooth(-nv.y - 0.3 * nv.z, 0.0, 0.7))
          .lerp(P.flush, 0.55 * t ** 1.5)
          .multiplyScalar(0.8 + 0.2 * smooth(t, 0, 0.3));
        break;
      case TONE.fin:
        hide(out, false).lerp(P.flush, 0.4 * smooth(t, 0.2, 1));
        break;
      case TONE.spine:
        // Keratin breaking out of the hide: flesh at the root, dark horn,
        // then a worn, paler point.
        hide(tmp, false);
        along(P.horn, smooth(t, 0.1, 1), out).lerp(tmp, 1 - smooth(t, 0.05, 0.25));
        break;
      case TONE.horn:
        along(P.horn, t, out).multiplyScalar(0.9 + 0.2 * smooth(fbm(a * 9, t * 4, 3), -0.3, 0.3));
        break;
      case TONE.bone:
        along(P.bone, t, out).multiplyScalar(0.88 + 0.2 * smooth(noise(16, 5), -0.3, 0.3));
        break;
      case TONE.talon:
        along(P.talon, t, out);
        break;
      case TONE.skull: {
        // Old bone: yellowed, blotched with stains and dirt packed into
        // every hollow.
        out.copy(P.skull).lerp(P.bone[0], 0.4 * smooth(noise(7, 2), 0.0, 0.4));
        out.lerp(P.grime, 0.55 * smooth(1 - shade, 0.1, 0.55));
        break;
      }
      case TONE.tooth: {
        // Stained at the gum, yellowed through, a few teeth rotten.
        const id = Math.round((v.x - mouth.x) / 0.0112) * 2 + (v.y > mouth.y ? 1 : 0);
        along(P.tooth, t, out);
        if (hash(id + rank.charCodeAt(0)) < 0.18) out.lerp(P.tooth[0], 0.6);
        out.multiplyScalar(0.92 + 0.16 * hash(id * 3.1));
        break;
      }
      case TONE.gum:
        out.copy(P.gum);
        break;
      case TONE.eye:
        out.setRGB(0.004, 0.002, 0.002);
        break;
      case TONE.glint:
        out.copy(P.glint);
        break;
      case TONE.cloth: {
        const rel = (v.y - clothLo) / Math.max(1e-3, clothHi - clothLo);
        out.copy(P.cloth);
        out.lerp(P.stain, 0.75 * smooth(noise(6.5, 21), -0.05, 0.3));
        // Drips and streaks running down the weave.
        out.multiplyScalar(0.78 + 0.3 * smooth(fbm(v.x * 38, v.y * 3, v.z * 38), -0.2, 0.25));
        // Mud wicked up from the hem; sweat-dark at the waistband.
        out.lerp(P.hem, 0.75 * (1 - smooth(rel, 0.0, 0.5)) * (0.7 + 0.3 * smooth(noise(11, 4), -0.3, 0.3)));
        out.multiplyScalar(1 - 0.25 * smooth(rel, 0.85, 1));
        break;
      }
      case TONE.leather:
        out.copy(P.leather).lerp(P.worn, 0.45 * smooth(shade, 1.02, 1.3) + 0.25 * smooth(noise(18, 6), 0.1, 0.4));
        break;
      case TONE.rope:
        out.copy(P.rope).multiplyScalar(0.78 + 0.22 * (0.5 + 0.5 * Math.sin(2 * Math.PI * (a + t * 56))));
        out.lerp(P.hem, 0.3 * smooth(noise(20, 8), 0.0, 0.4));
        break;
    }
    // The palette is albedo for a lit, unoccluded surface; the bakes left
    // the average hide about this much darker, so keep that depth.
    out.multiplyScalar(shade * (r === TONE.glint ? 1 : DEPTH));

    // Where the part samples the skin texture.
    if (uv) {
      const u0 = uv.getX(i),
        v0 = uv.getY(i);
      const wet = r === TONE.gum || r === TONE.eye || r === TONE.glint;
      if (spot && (wet || r === TONE.tooth || r === TONE.cloth)) {
        // Cloth takes no scales: its weave and filth are in the colour.
        const s = wet ? spot.wet : r === TONE.cloth ? spot.matte : spot.enamel;
        uv.setXY(i, s.uv[0], s.uv[1]);
        out.r /= s.tint.r;
        out.g /= s.tint.g;
        out.b /= s.tint.b;
      } else if (r === TONE.horn || r === TONE.bone || r === TONE.spine || r === TONE.fin)
        // Stretched along the sweep: growth lines and striations.
        uv.setXY(i, a * 1.5 + 0.37 * r, t * 0.22);
      else if (r === TONE.talon) uv.setXY(i, (v.x + v.z) * 26 + v.y * 4, t * 0.2);
      else if (r === TONE.rope) uv.setXY(i, a * 0.5 + t * 14, t * 1.5 - a * 0.25);
      else if (r === TONE.leather) uv.setXY(i, u0 * 1.6, v0 * 1.6);
      else if (r === TONE.skull) uv.setXY(i, u0 * 2.2, v0 * 2.2);
    }
    col.setXYZ(i, Math.min(1, out.r), Math.min(1, out.g), Math.min(1, out.b));
  }
  col.needsUpdate = true;
  if (uv) uv.needsUpdate = true;
}
