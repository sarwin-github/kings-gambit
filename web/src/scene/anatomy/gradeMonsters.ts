import * as T from "three";
import type { PieceKind } from "../../core/types";
import { fbm } from "./hide";
import { cachedStep } from "../figureCache";
import { GLOSS_UV, TILE, monsterAtlas, monsterUV, type MonsterAtlas, type MonsterSurface } from "./monsterSurfaces";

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
  /** Wing membrane: lane = (wrist 0 to edge 1, across its panel 0..1). */
  wing: 15,
} as const;
const ROLES = 16;
const DEPTH = 0.66;

// Colours are authored as sRGB hex; T.Color stores them linear, like the
// vertex colours they replace.
const c = (h: number) => new T.Color(h);
type Ramp = [root: T.Color, mid: T.Color, tip: T.Color];
const ramp = (a: number, b: number, d: number): Ramp => [c(a), c(b), c(d)];

function palette(white: boolean) {
  return white
    ? {
        // Cold, translucent hide over bruised capillaries.
        skin: c(0x787c79),
        patch: c(0x586765),
        dorsal: c(0x393d46),
        belly: c(0xb1a392),
        flush: c(0x86424a),
        grime: c(0x3c2e22),
        mud: c(0x4a3a2a),
        scar: c(0xc6a596),
        cloth: c(0x686a46),
        hem: c(0x463726),
        stain: c(0x5e4c33),
        leather: c(0x4a3324),
        worn: c(0x7a5e44),
        rope: c(0x8a7652),
        horn: ramp(0x2a2019, 0x6a5438, 0xcbb68c),
        bone: ramp(0x5a4630, 0xa8946e, 0xd5c6a0),
        skull: c(0xada699),
        tooth: ramp(0x5e4630, 0xb4a07a, 0xd8caa6),
        talon: ramp(0x1c1611, 0x3e3226, 0x9a8866),
        gum: c(0x4a1214),
        glint: c(0xd0a83c),
      }
    : {
        // Soot-dark, bruised umber hide for the dark side.
        skin: c(0x423b43),
        patch: c(0x303a3c),
        dorsal: c(0x201e29),
        belly: c(0x66545a),
        flush: c(0x672f37),
        grime: c(0x1a1310),
        mud: c(0x2a2018),
        scar: c(0x7a5a50),
        // Rags dyed with madder long ago, now nearly black with filth.
        cloth: c(0x414130),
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
const KEEP = [1.1, 1.1, 0.6, 0.6, 0.3, 0.2, 0.7, 0.6, 0.6, 0.85, 0.8, 0.7, 0.5, 0.6, 0.6, 0.45];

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
export function gradeMonsters(scene: T.Object3D, rank: PieceKind, white: boolean, idle: T.AnimationClip) {
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    const mesh = o as T.SkinnedMesh;
    if (!mesh.isMesh || !mesh.geometry.getAttribute("tone")) return;
    const mat = mesh.material as T.MeshStandardMaterial;
    const atlas = monsterAtlas();
    // Both only write this mesh's vertex colours and UVs: on the board they
    // replay from the persistent figure cache (figureCache.ts).
    cachedStep(mesh, "grade", () => {
      grade(mesh, rank, white);
      // Real surfaces (anatomy/monsterSurfaces): hide, keratin, bone, flesh,
      // enamel, cloth and leather, each laid onto its own part.
      surfaceMonster(mesh.geometry, atlas);
    });
    animateBarbels(mesh, idle);
    mesh.geometry.deleteAttribute("bite");
    mesh.geometry.deleteAttribute("tone");
    mesh.geometry.deleteAttribute("lane");
    // Hide is a matte, slightly oily dielectric (its near-zero metalness is
    // kept), with much less of the room reflected in it than polished plate:
    // that sheen is what read as plastic. The atlas carries the roughness:
    // oily crests, dull creases, polished horn, wet mouths and tentacles.
    mat.map = atlas.map;
    mat.roughnessMap = atlas.surface;
    mat.normalMap = atlas.normal;
    mat.normalScale.setScalar(0.72);
    mat.bumpMap = null;
    mat.roughness = 1;
    mat.envMapIntensity = 0.75;
    mat.needsUpdate = true;
  });
}

// Only the flexible tissue needs morph buffers. Separate its triangles
// once, retaining the same material, bind pose and skeleton as the face.
function animateBarbels(body: T.SkinnedMesh, idle: T.AnimationClip) {
  const source = body.geometry, index = source.index;
  const tone = source.getAttribute("tone"), lane = source.getAttribute("lane");
  if (!index || !tone || !lane) return;
  const remap = new Int32Array(tone.count).fill(-1);
  const vertices: number[] = [], moving: number[] = [], fixed: number[] = [];
  const bite = source.getAttribute("bite");
  // Keep the original sweep order: a decreasing lane coordinate starts a new strand.
  for (let i = 0; i < tone.count; i++)
    if (tone.getX(i) === TONE.tendril) remap[i] = vertices.push(i) - 1;
  // Include whole triangles at the moving lip boundary. The duplicated seam
  // vertices have zero travel, so the surrounding skin remains continuous.
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
    if (tone.getX(a) === TONE.tendril || (bite && (bite.getX(a) || bite.getX(b) || bite.getX(c)))) {
      for (let j = i; j < i + 3; j++) {
        const v = index.getX(j);
        if (remap[v] < 0) remap[v] = vertices.push(v) - 1;
        moving.push(remap[v]);
      }
    } else fixed.push(a, b, c);
  }
  if (!vertices.length) return;
  const geo = new T.BufferGeometry();
  for (const name of ["position", "normal", "uv", "color", "skinIndex", "skinWeight"]) {
    const attr = source.getAttribute(name);
    const size = attr.itemSize;
    const dest = name === "skinIndex" ? new Uint16Array(vertices.length * size) : new Float32Array(vertices.length * size);
    vertices.forEach((v, i) => {
      for (let k = 0; k < size; k++) dest[i * size + k] = attr.getComponent(v, k);
    });
    geo.setAttribute(name, new T.BufferAttribute(dest, size));
  }
  source.setIndex(fixed);
  geo.setIndex(moving);
  geo.morphTargetsRelative = true;
  // Two quadrature shapes generate a travelling curl. Every vertex in
  // a ring receives the same offset so the cross section stays intact.
  geo.morphAttributes.position = [0, Math.PI / 2].map((phase, channel) => {
    const delta = new T.BufferAttribute(new Float32Array(vertices.length * 3), 3);
    let previous = 0, strand = 0;
    vertices.forEach((v, i) => {
      if (tone.getX(v) !== TONE.tendril) return;
      const t = lane.getX(v);
      if (previous > t) strand++;
      previous = t;
      const angle = phase + strand * 2.4 - 5.4 * t;
      const amp = 0.023 * T.MathUtils.smoothstep(t, 0.14, 1);
      delta.setXYZ(i, amp * Math.cos(angle), 0.55 * amp * Math.sin(angle), 0.7 * amp * Math.sin(angle + 0.65));
    });
    delta.name = channel ? "curl" : "sway";
    const times = Array.from({ length: 33 }, (_, i) => idle.duration * i / 32);
    idle.tracks.push(new T.NumberKeyframeTrack(
      "Barbels.morphTargetInfluences[" + delta.name + "]",
      times, times.map((_, i) => Math.cos(i * Math.PI / 16 - phase)),
    ));
    return delta;
  });
  if (bite) {
    const delta = new T.BufferAttribute(new Float32Array(vertices.length * 3), 3);
    vertices.forEach((v, i) => {
      // The fangs tuck behind the closing lips.
      const dx = bite.getX(v);
      delta.setXYZ(i, dx, 0, tone.getX(v) === TONE.tooth ? -0.22 * Math.abs(dx) : 0);
    });
    delta.name = "bite";
    geo.morphAttributes.position.push(delta);
    // Slow intake, a sudden bite, then a smaller reflex twitch.
    idle.tracks.push(new T.NumberKeyframeTrack(
      "Barbels.morphTargetInfluences[bite]",
      [0, 0.11, 0.28, 0.49, 0.61, 0.67, 0.72, 0.8, 0.87, 1].map(t => t * idle.duration),
      [1, 0.96, 0.51, 0.03, 0, 0.54, 1, 0.78, 0.91, 1],
    ));
  }
  const tissue = new T.SkinnedMesh(geo, body.material);
  tissue.name = "Barbels";
  tissue.bind(body.skeleton, body.bindMatrix);
  tissue.castShadow = body.castShadow;
  tissue.receiveShadow = body.receiveShadow;
  body.parent!.add(tissue);
}

function grade(mesh: T.SkinnedMesh, rank: PieceKind, white: boolean) {
  const g = mesh.geometry;
  const pos = g.getAttribute("position"),
    nor = g.getAttribute("normal"),
    col = g.getAttribute("color"),
    tone = g.getAttribute("tone"),
    lane = g.getAttribute("lane");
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
  const thigh = weight("Boot"), shin = weight("Knee");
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
  // A mouth in the face and, on the brute, a second one in the belly: each
  // gets its own lips (split at the collarbones: the brute's slung head is
  // only part head-weighted).
  const mouths = [0, 1].map(() => ({ at: new T.Vector3(), n: 0, lip: 0, lipY: 0 }));
  let lowY = Infinity, highY = -Infinity;
  for (let i = 0; i < n; i++) {
    lowY = Math.min(lowY, pos.getY(i));
    highY = Math.max(highY, pos.getY(i));
  }
  const which = (i: number) => (head[i] > 0.5 || pos.getY(i) > lowY + 0.7 * (highY - lowY) ? 0 : 1);
  const eye = [new T.Vector3(), new T.Vector3()];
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
      const m = mouths[which(i)];
      m.at.add(v);
      m.n++;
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
  for (const m of mouths) if (m.n) m.at.divideScalar(m.n);
  const eyes = eye.flatMap((e, k) => (eyeN[k] ? [e.divideScalar(eyeN[k])] : []));
  // Each mouth's half-width and half-height, for the lips round it.
  for (let i = 0; i < n; i++)
    if (role(i) === TONE.gum || role(i) === TONE.tooth) {
      const m = mouths[which(i)];
      m.lip = Math.max(m.lip, Math.abs(pos.getX(i) - m.at.x));
      m.lipY = Math.max(m.lipY, Math.abs(pos.getY(i) - m.at.y));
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
      target.lerp(P.belly, 0.26 * belly);
      // The legs: no pale stockings. Blotched and a shade darker than the
      // trunk, like the dorsal hide.
      const leg = Math.min(1, thigh[i] + shin[i]);
      if (leg > 0) {
        target.lerp(P.patch, leg * (0.12 + 0.3 * smooth(noise(7, 23), -0.25, 0.3)));
        // Dark, stringy sinew showing through down the shins and thighs.
        const cord = Math.abs(fbm(v.x * 34, v.y * 5, v.z * 34));
        target.lerp(P.dorsal, 0.32 * leg * (1 - smooth(cord, 0.02, 0.12)));
        target.multiplyScalar(1 - 0.08 * leg);
      }
      // Thin skin shows the blood under it.
      let flush = 0.14 * hand[i] + 0.08 * foot[i];
      for (const m of mouths)
        if (m.n && m.lip && v.z > m.at.z - 0.04) {
          // The rolled lip round the mouth's rim, not the whole muzzle.
          const e = Math.hypot((v.x - m.at.x) / m.lip, (v.y - m.at.y) / Math.max(0.02, m.lipY));
          flush += 0.6 * (1 - smooth(Math.abs(e - 1.05), 0.08, 0.4));
        }
      for (const e of eyes) flush += 0.55 * (1 - smooth(v.distanceTo(e), 0.018, 0.04));
      target.lerp(P.flush, Math.min(0.75, flush));
      // Branching capillaries under the throat and over the temples.
      const thin = Math.max(flush, head[i] * 0.68, hand[i] * 0.42);
      if (thin > 0.05) {
        const vein = Math.abs(noise(13, 43) + 0.28 * noise(34, 12));
        target.lerp(P.flush, thin * 0.46 * (1 - smooth(vein, 0.01, 0.075)));
      }
      // Long grain follows the rib fan. The belly is warmer and smoother
      // than the hide under the arms, with a cool shadow beneath each rib.
      if (r === TONE.skin && a > 0.49 && a < 0.84 && v.z > 0.04) {
        const front = smooth(v.z, 0.04, 0.115) * smooth(a, 0.49, 0.57) * (1 - smooth(a, 0.76, 0.84));
        const fibre = fbm(v.x * 19, (a - 0.42 * Math.abs(v.x)) * 43, v.z * 11);
        target.lerp(P.dorsal, front * 0.2 * smooth(-nv.y, 0.04, 0.72));
        target.multiplyScalar(1 + 0.16 * fibre * front);
      }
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
        if (t > 0) {
          // Pigment runs with the muscle fibres. Keep the spine cooler,
          // with a broken pale crest and darker hollows under the blades.
          const x = Math.abs(v.x), y = a;
          const grain = fbm(x * 42 - y * 14, y * 7, v.z * 19);
          const stripe = 1 - smooth(x + 0.014 * grain, 0.014, 0.069);
          const ridge = (1 - smooth(x, 0, 0.019)) * smooth(y, 0.51, 0.68);
          const knot = 0.5 + 0.5 * Math.cos(105 * (y - 0.72));
          const socket = smooth(-nv.y, 0.05, 0.7);
          const mottling = smooth(noise(18, 47) + grain * 0.43, 0.06, 0.38);
          out.lerp(P.dorsal, t * (0.23 * stripe + 0.23 * mottling));
          out.lerp(P.belly, t * ridge * knot * 0.28);
          out.multiplyScalar(1 + t * (0.14 * grain - 0.23 * socket - 0.11 * stripe + 0.09 * nv.y));
        }
        break;
      case TONE.tendril:
        // Darker and wetter at the mouth, flushing toward the thin tips,
        // paler on the underside.
        hide(out, false)
          .lerp(P.belly, 0.35 * smooth(-nv.y - 0.3 * nv.z, 0.0, 0.7))
          .lerp(P.flush, 0.55 * t ** 1.5)
          .multiplyScalar(0.59 + 0.38 * smooth(t, 0, 0.36));
        // Transverse grooves and a mottled underside.
        out.multiplyScalar(0.88 + 0.12 * Math.cos(94 * t + 8 * t * t));
        out.lerp(P.scar, 0.32 * smooth(-nv.y, 0.35, 0.95) * smooth(noise(24, 5), -0.08, 0.25));
        if (t > 0.11 && t < 0.87) {
          const rim = Math.hypot(Math.min(a, 1 - a) * 16, Math.round(t * 48) % 6 - 3);
          if (rim < 0.5) out.lerp(P.gum, 0.9).multiplyScalar(0.38);
          else if (rim < 1.5) out.lerp(P.scar, 0.38);
        }
        break;
      case TONE.fin:
        hide(out, false).lerp(P.flush, 0.4 * smooth(t, 0.2, 1));
        break;
      case TONE.wing: {
        // Thin, dark membrane: the blood shows through where it is
        // stretched thinnest between the fingers, dark veins branch out from
        // the wrist, and the ragged trailing edge is dried and blackened.
        hide(out, false).lerp(P.dorsal, 0.62);
        const thin = Math.sin(Math.PI * a) * smooth(t, 0.12, 0.6);
        out.lerp(P.flush, 0.42 * thin * (0.7 + 0.3 * smooth(noise(9, 31), -0.3, 0.3)));
        const wobble = a + 0.035 * Math.sin(13 * t + 5 * a) + 0.02 * noise(18, 7);
        let vein = 0;
        for (const at of [0.22, 0.5, 0.78]) vein = Math.max(vein, 1 - smooth(Math.abs(wobble - at), 0.006, 0.03 + 0.02 * (1 - t)));
        out.multiplyScalar(1 - 0.5 * vein * (1 - 0.5 * t));
        out.multiplyScalar(1 - 0.35 * smooth(t, 0.82, 1));
        break;
      }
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
        out.lerp(P.grime, 0.65 * smooth(1 - shade, 0.1, 0.55));
        for (const eye of eyes) out.multiplyScalar(0.32 + 0.68 * smooth(v.distanceTo(eye), 0.021, 0.066));
        break;
      }
      case TONE.tooth: {
        // Stained at the gum, yellowed through, a few teeth rotten.
        const mouth = mouths[which(i)].at;
        const id = Math.round((v.x - mouth.x) / 0.0112) * 2 + (v.y > mouth.y ? 1 : 0) + Math.round(v.y * 300) * which(i);
        along(P.tooth, t, out);
        if (hash(id + rank.charCodeAt(0)) < 0.18) out.lerp(P.tooth[0], 0.6);
        out.multiplyScalar(0.92 + 0.16 * hash(id * 3.1));
        break;
      }
      case TONE.gum:
        out.copy(P.gum);
        if (rank === "r" && which(i) === 1) {
          const m = mouths[1];
          const depth = Math.hypot((v.x - m.at.x) / m.lip, (v.y - m.at.y) / m.lipY);
          out.multiplyScalar(0.09 + 1.5 * smooth(depth, 0.23, 0.96));
        }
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
        // A lighter central vein, translucent margins and dried tips.
        const midrib = 1 - smooth(Math.abs(a - 0.5), 0, 0.15);
        out.lerp(P.hem, 0.68 * smooth(t, 0.66, 1));
        out.multiplyScalar((0.84 + 0.51 * midrib + 0.17 * Math.abs(2 * a - 1)) *
          (1 - 0.52 * smooth(rel, 0.76, 0.98)) * (0.77 + 0.23 * smooth(t, 0.04, 0.48)));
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

    col.setXYZ(i, Math.min(1, out.r), Math.min(1, out.g), Math.min(1, out.b));
  }
  col.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// Laying each part onto its surface in the atlas (anatomy/monsterSurfaces).

const SURFACE: (MonsterSurface | "gloss")[] = [];
SURFACE[TONE.skin] = "hide";
SURFACE[TONE.skull] = "bone";
SURFACE[TONE.tooth] = "enamel";
SURFACE[TONE.gum] = "gloss";
SURFACE[TONE.eye] = "gloss";
SURFACE[TONE.glint] = "gloss";
SURFACE[TONE.horn] = "keratin";
SURFACE[TONE.bone] = "bone";
SURFACE[TONE.talon] = "keratin";
SURFACE[TONE.cloth] = "kelp";
SURFACE[TONE.leather] = "leather";
SURFACE[TONE.rope] = "cloth";
SURFACE[TONE.tendril] = "flesh";
SURFACE[TONE.spine] = "keratin";
SURFACE[TONE.fin] = "membrane";
SURFACE[TONE.wing] = "membrane";
/** Swept parts laid out along their own length (tip at the top of the tile). */
const SWEPT = new Set<number>([TONE.horn, TONE.spine, TONE.bone, TONE.fin, TONE.tendril]);

type Attr = T.BufferAttribute | T.InterleavedBufferAttribute;

/** Connected parts of a mesh (union-find over its triangles). */
function components(g: T.BufferGeometry) {
  const n = g.getAttribute("position").count;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const index = g.index;
  const join = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  if (index)
    for (let t = 0; t + 2 < index.count; t += 3) {
      join(index.getX(t), index.getX(t + 1));
      join(index.getX(t), index.getX(t + 2));
    }
  for (let i = 0; i < n; i++) parent[i] = find(i);
  return parent;
}

/**
 * The Templars' isotropic projection (as in anatomy/wizardFinish), taken
 * about the centre of the part at that height: front faces map (x, y), side
 * faces (z, y), back faces (-x, y), faces turned up or down (x, z), blended
 * by a sharpened facing. About the centre, the projections nearly agree
 * where they meet on a rounded body (a limb, a head), so the blend does not
 * smear the hide the way absolute coordinates would. World units.
 */
function project(x: number, y: number, z: number, nrm: Attr, i: number): [number, number] {
  const nx = nrm.getX(i), ny = nrm.getY(i), nz = nrm.getZ(i);
  const wx = nx ** 4, wy = ny ** 4, wz = nz ** 4, sum = wx + wy + wz;
  if (sum < 1e-4) return [x, y];
  const across = (x * Math.sign(nz || 1) * wz + x * wy + z * Math.sign(nx) * wx) / sum;
  const up = (y * (wx + wz) + (y - z * Math.sign(ny)) * wy) / sum;
  return [across, up];
}

/**
 * UVs into the monster atlas for every vertex, by what it is made of, from
 * the final shape; and the colour divided back to the old texture's mean, so
 * only the surface changes, not the palette.
 */
function surfaceMonster(g: T.BufferGeometry, atlas: MonsterAtlas) {
  const pos = g.getAttribute("position"),
    nor = g.getAttribute("normal"),
    col = g.getAttribute("color"),
    tone = g.getAttribute("tone"),
    lane = g.getAttribute("lane");
  if (!pos || !nor || !col || !tone || !lane) return;
  const n = pos.count;
  const role = (i: number) => Math.round(tone.getX(i));
  const part = components(g);

  // Swept parts: each part's rings (one t per ring), their centres, the
  // path length root to tip and the root's radius.
  type Sweep = { rings: Map<number, [number, number, number, number]>; lo: number; hi: number; length: number; radius: number };
  const sweeps = new Map<number, Sweep>();
  for (let i = 0; i < n; i++) {
    if (!SWEPT.has(role(i))) continue;
    let s = sweeps.get(part[i]);
    if (!s) sweeps.set(part[i], (s = { rings: new Map(), lo: Infinity, hi: -Infinity, length: 0, radius: 0 }));
    const t = lane.getX(i), key = Math.round(t * 1000);
    const r = s.rings.get(key) ?? [0, 0, 0, 0];
    r[0] += pos.getX(i);
    r[1] += pos.getY(i);
    r[2] += pos.getZ(i);
    r[3]++;
    s.rings.set(key, r);
    s.lo = Math.min(s.lo, t);
    s.hi = Math.max(s.hi, t);
  }
  for (const s of sweeps.values()) {
    const keys = [...s.rings.keys()].sort((a, b) => a - b);
    const centre = (k: number) => {
      const r = s.rings.get(k)!;
      return new T.Vector3(r[0] / r[3], r[1] / r[3], r[2] / r[3]);
    };
    for (let k = 1; k < keys.length; k++) s.length += centre(keys[k]).distanceTo(centre(keys[k - 1]));
  }
  // Root radius: the mean distance of the first ring from its centre.
  const v = new T.Vector3();
  const rootCount = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const s = sweeps.get(part[i]);
    if (!s || !SWEPT.has(role(i)) || Math.round(lane.getX(i) * 1000) !== Math.round(s.lo * 1000)) continue;
    const r = s.rings.get(Math.round(s.lo * 1000))!;
    s.radius += v.fromBufferAttribute(pos, i).distanceTo(new T.Vector3(r[0] / r[3], r[1] / r[3], r[2] / r[3]));
    rootCount.set(part[i], (rootCount.get(part[i]) ?? 0) + 1);
  }
  for (const [id, s] of sweeps) s.radius = Math.max(0.004, s.radius / Math.max(1, rootCount.get(id) ?? 1));

  // Everything else is projected, centred per part and surface so it sits
  // in the middle of its column.
  const flat = new Float32Array(2 * n);
  const isSwept = (i: number) => {
    const s = SWEPT.has(role(i)) ? sweeps.get(part[i]) : undefined;
    return s && s.hi - s.lo > 0.5 && s.length > 0.005 ? s : undefined;
  };
  // Each part's centre, slice by slice up the figure (interpolated between
  // slices, so it moves smoothly), so a leaning limb is projected about its
  // own axis.
  const STEP = 0.03;
  const axis = new Map<string, [number, number, number]>();
  for (let i = 0; i < n; i++) {
    const key = part[i] + ":" + Math.floor(pos.getY(i) / STEP);
    const e = axis.get(key) ?? [0, 0, 0];
    e[0] += pos.getX(i);
    e[1] += pos.getZ(i);
    e[2]++;
    axis.set(key, e);
  }
  const axisAt = (i: number): [number, number] => {
    const k = pos.getY(i) / STEP - 0.5, k0 = Math.floor(k), f = k - k0;
    const a = axis.get(part[i] + ":" + k0), b = axis.get(part[i] + ":" + (k0 + 1));
    const ca = a ?? b!, cb = b ?? a!;
    return [
      (1 - f) * (ca[0] / ca[2]) + f * (cb[0] / cb[2]),
      (1 - f) * (ca[1] / ca[2]) + f * (cb[1] / cb[2]),
    ];
  };
  const centre = new Map<string, [number, number]>();
  for (let i = 0; i < n; i++) {
    const [sx, sz] = axisAt(i);
    const [a, b] = project(pos.getX(i) - sx, pos.getY(i), pos.getZ(i) - sz, nor, i);
    // Keep a continuous hide projection over the shoulder blades. Blending
    // by the local normal alone reverses the grain at every raised ridge.
    const torso = role(i) === TONE.skin && lane.getY(i) > 0;
    const back = torso ? lane.getX(i) : 0;
    flat[2 * i] = T.MathUtils.lerp(a, -pos.getX(i) * 1.1, back);
    flat[2 * i + 1] = T.MathUtils.lerp(b, pos.getY(i), back);
    if (torso && pos.getZ(i) > 0) {
      const front = smooth(pos.getZ(i), 0.04, 0.12) * (1 - smooth(Math.abs(pos.getX(i)), 0.11, 0.2));
      flat[2 * i] = T.MathUtils.lerp(a, pos.getX(i) * 1.12, front);
      flat[2 * i + 1] = T.MathUtils.lerp(b, pos.getY(i), front);
    }
    if (isSwept(i)) continue;
    const key = part[i] + ":" + SURFACE[role(i)];
    const e = centre.get(key) ?? [0, 0];
    e[0] += a;
    e[1]++;
    centre.set(key, e);
  }

  const uv = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) {
    const surface = SURFACE[role(i)] ?? "hide";
    let u: number, w: number;
    const s = isSwept(i);
    if (surface === "gloss") [u, w] = GLOSS_UV;
    else if (role(i) === TONE.cloth) {
      [u, w] = monsterUV(surface, (lane.getY(i) - 0.5) * 0.94 / TILE, 0.95 - 0.89 * lane.getX(i));
    } else if (s) {
      // Round the part (mirrored, so there is no seam) at the root's
      // circumference, converging toward the tip as horn does; along it
      // from the tip, which sits at the top of the tile.
      const t = (lane.getX(i) - s.lo) / (s.hi - s.lo), a = lane.getY(i);
      [u, w] = monsterUV(surface, (Math.abs(2 * a - 1) - 0.5) * Math.PI * s.radius, 255.5 / 256 - (1 - t) * s.length * TILE);
    } else {
      const [sum, count] = centre.get(part[i] + ":" + surface)!;
      [u, w] = monsterUV(surface, flat[2 * i] - sum / count, flat[2 * i + 1] * TILE);
    }
    uv[2 * i] = u;
    uv[2 * i + 1] = w;
    const k = atlas.tint[surface];
    col.setXYZ(i, col.getX(i) * k[0], col.getY(i) * k[1], col.getZ(i) * k[2]);
  }
  g.setAttribute("uv", new T.BufferAttribute(uv, 2));
  col.needsUpdate = true;
}
