import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * The wizard queen's flowers: a cluster of blossoms in her hair beside the
 * crown, a blossom on the clasp of her cloak, and a sprig at the knot of her
 * girdle. Each blossom is real petal geometry (an outer ring of five cupped
 * petals, an inner ring of five, a gold heart) sized to read at board scale.
 * The white queen wears blush and ivory roses, the black queen crimson and
 * violet; both with gold hearts and green leaves.
 *
 * Added after the colour grade (its materials are marked portrait, so the
 * faction look leaves them as cast). The hair cluster rides on the portrait
 * (and so the head); the brooch and the sprig on the torso bone.
 */

type RGB = [number, number, number];
const lin = (hex: number): RGB => {
  const c = new T.Color(hex);
  return [c.r, c.g, c.b];
};

/** A cupped petal in the xy plane, base at the origin, tip along +y. */
function petal(length: number, width: number, cup: number, base: RGB, tip: RGB) {
  const S = 6, A = 4, pos: number[] = [], col: number[] = [], idx: number[] = [];
  for (let i = 0; i <= S; i++) {
    const s = i / S, w = width * Math.sin(Math.PI * Math.min(1, 0.12 + 0.88 * s ** 0.75)) * (s < 0.98 ? 1 : 0.6);
    for (let j = 0; j <= A; j++) {
      const t = (j / A) * 2 - 1;
      // Cupped across, curling out at the tip.
      const z = cup * (t * t * 0.6 + s * s * 0.5) - cup * 0.35 * s ** 3;
      pos.push(t * w * 0.5, s * length, z);
      const k = Math.min(1, s * 1.2);
      col.push(base[0] + (tip[0] - base[0]) * k, base[1] + (tip[1] - base[1]) * k, base[2] + (tip[2] - base[2]) * k);
      if (i && j) {
        const a = (i - 1) * (A + 1) + j - 1, b = a + 1, c = a + A + 1, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new T.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

function tint(g: T.BufferGeometry, c: RGB) {
  g.deleteAttribute("uv");
  const n = g.getAttribute("position").count, a = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) a.set(c, 3 * i);
  g.setAttribute("color", new T.BufferAttribute(a, 3));
  return g;
}

/** A blossom of radius r facing +z. */
function blossom(r: number, outer: RGB, inner: RGB, heart: RGB, spin = 0) {
  const parts: T.BufferGeometry[] = [];
  const deep = inner.map((c) => c * 0.55) as RGB;
  for (let k = 0; k < 5; k++) {
    const p = petal(r, r * 0.95, r * 0.28, deep, outer);
    // Lean out from the centre, opened wide.
    p.rotateX(-1.15).rotateZ(spin + (k / 5) * 2 * Math.PI);
    parts.push(p);
  }
  for (let k = 0; k < 5; k++) {
    const p = petal(r * 0.62, r * 0.7, r * 0.22, deep, inner);
    p.rotateX(-0.6).rotateZ(spin + ((k + 0.5) / 5) * 2 * Math.PI).translate(0, 0, r * 0.08);
    parts.push(p);
  }
  parts.push(tint(new T.SphereGeometry(r * 0.2, 10, 6).scale(1, 1, 0.7).translate(0, 0, r * 0.22), heart));
  // Stamens: a ring of gold beads round the heart.
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * 2 * Math.PI;
    parts.push(tint(new T.SphereGeometry(r * 0.06, 5, 4).translate(Math.cos(a) * r * 0.27, Math.sin(a) * r * 0.27, r * 0.24), heart));
  }
  return mergeGeometries(parts.map(clean))!;
}

function bud(r: number, c: RGB, leaf: RGB) {
  const parts: T.BufferGeometry[] = [];
  parts.push(tint(new T.SphereGeometry(r, 10, 8).scale(0.75, 0.75, 1.25), c));
  for (let k = 0; k < 3; k++) {
    const s = petal(r * 1.3, r * 0.7, r * 0.3, leaf, leaf.map((v) => v * 1.2) as RGB);
    s.rotateX(Math.PI / 2 + 0.35).rotateZ((k / 3) * 2 * Math.PI).translate(0, 0, -r * 0.8);
    parts.push(s);
  }
  return mergeGeometries(parts.map(clean))!;
}

function leafGeo(length: number, c: RGB) {
  const g = petal(length, length * 0.45, length * 0.12, c.map((v) => v * 0.7) as RGB, c);
  return g;
}

/** A single flowering vine in the crescent's local frame. */
export function staffGarland(white: boolean) {
  const green = lin(white ? 0x789353 : 0x597344);
  const petals = lin(white ? 0xffd6cb : 0xcd4056);
  const inner = lin(white ? 0xc96764 : 0x801633);
  const vine = new T.CatmullRomCurve3([
    [0, -0.078, -0.009], [-0.012, -0.055, 0], [0, -0.036, 0.012],
    [0.014, -0.012, 0.005], [0, 0.009, 0.01], [-0.028, 0.022, 0.008],
    [-0.045, 0.045, 0.005],
  ].map(([x, y, z]) => new T.Vector3(x, y, z)));
  const parts = [tint(new T.TubeGeometry(vine, 28, 0.0025, 6), green)];
  for (const [t, angle, tilt, size] of [
    [0.22, 1.1, 0.45, 0.029], [0.4, -1.48, 0, 0.034], [0.62, -0.95, -0.5, 0.04],
    [0.76, 1.95, 0.5, 0.037], [0.88, 1.17, -0.3, 0.036], [0.94, 0.47, 0, 0.032],
  ]) {
    const p = vine.getPoint(t);
    parts.push(leafGeo(size, green).rotateX(tilt).rotateZ(angle).translate(p.x, p.y, p.z));
  }
  parts.push(blossom(0.026, petals, inner, lin(0xf0bc4e), 0.3).rotateY(-0.35).translate(-0.026, 0.023, 0.016));
  parts.push(blossom(0.018, petals, inner, lin(0xf0bc4e)).rotateY(0.6).translate(0.014, -0.006, 0.014));
  parts.push(bud(0.009, petals, green).rotateX(-1).translate(-0.046, 0.047, 0.006));
  return mergeGeometries(parts.map(clean))!;
}

export function queenFlowers(scene: T.Object3D, white: boolean) {
  const face = scene.getObjectByName("Portrait-lady") as T.Mesh | undefined;
  const gown = scene.getObjectByName("QueenGown") as T.SkinnedMesh | undefined;
  if (!face) return;
  unbakeHairEdges(scene);
  const P = white
    ? { a: lin(0xf2c4c4), b: lin(0xf6eedb), heart: lin(0xd9a93a), leaf: lin(0x6f8a4e) }
    : { a: lin(0x9a2238), b: lin(0x6a4482), heart: lin(0xc9962e), leaf: lin(0x46633a) };
  const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0, side: T.DoubleSide });
  mat.userData.portrait = true;

  const place = (g: T.BufferGeometry, at: T.Vector3, facing: T.Vector3, roll = 0) => {
    const q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 0, 1), facing.clone().normalize());
    const m = new T.Matrix4().compose(at, q.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), roll)), new T.Vector3(1, 1, 1));
    return g.applyMatrix4(m);
  };

  // -- In her hair, on her left beside the crown: a rose, a smaller one
  // behind it, a bud and leaves. Placed on the hair surface measured from the
  // portrait (face-local units; the portrait is scaled ~0.744).
  {
    scene.updateMatrixWorld(true);
    const toFace = new T.Matrix4().copy(face.matrixWorld).invert();
    const s = new T.Vector3().setFromMatrixScale(face.matrixWorld).x / new T.Vector3().setFromMatrixScale(scene.matrixWorld).x;
    // The outer surface of her hair there: the portrait's own, or the long
    // locks laid over it (wizards.ts, a skinned mesh in the bind pose).
    const pts: T.Vector3[] = [];
    const fp = face.geometry.getAttribute("position");
    for (let i = 0; i < fp.count; i++) pts.push(new T.Vector3().fromBufferAttribute(fp, i));
    const hair = scene.getObjectByName("Livery") as T.SkinnedMesh | undefined;
    if (hair) {
      const hp = hair.geometry.getAttribute("position");
      const m = new T.Matrix4().multiplyMatrices(toFace, scene.matrixWorld);
      for (let i = 0; i < hp.count; i++) pts.push(new T.Vector3().fromBufferAttribute(hp, i).applyMatrix4(m));
    }
    const surf = (y0: number, z0: number) => {
      let best = -Infinity;
      for (const q of pts) if (Math.abs(q.y - y0) < 0.014 && Math.abs(q.z - z0) < 0.018) best = Math.max(best, q.x);
      return Number.isFinite(best) ? best : 0.1;
    };
    const R = 0.021 / s;
    const at1 = new T.Vector3(surf(0.16, -0.025) + 0.006 / s, 0.16, -0.025);
    const at2 = new T.Vector3(surf(0.185, -0.055) + 0.004 / s, 0.185, -0.055);
    // The bud tucked in just below and behind the rose, on the same hair.
    const at3 = new T.Vector3(at1.x - 0.004 / s, 0.142, -0.045);
    const parts = [
      place(blossom(R, P.a, P.b, P.heart, 0.3), at1, new T.Vector3(1, 0.25, 0.35)),
      place(blossom(R * 0.78, P.b, P.a, P.heart, 1.1), at2, new T.Vector3(1, 0.45, -0.2)),
      place(bud(R * 0.38, P.a, P.leaf), at3, new T.Vector3(1, -0.3, -0.4)),
      place(leafGeo(R * 1.5, P.leaf), at1.clone().add(new T.Vector3(-0.002 / s, -0.004 / s, -0.006 / s)), new T.Vector3(1, 0, 0.1), 2.6),
      place(leafGeo(R * 1.3, P.leaf), at2.clone().add(new T.Vector3(-0.002 / s, 0, -0.004 / s)), new T.Vector3(1, 0.2, -0.3), -0.6),
    ];
    const cluster = new T.Mesh(mergeGeometries(parts.map(clean))!, mat);
    cluster.name = "QueenHairFlowers";
    face.add(cluster);
  }

  // -- On the torso bone: the brooch over the cloak's clasp and a sprig at
  // the girdle's knot. Their places were measured in the bind pose.
  const info = gown?.userData.queen as { knot: number[]; clasp: number[] } | undefined;
  const torso = gown?.skeleton.bones.find((b) => b.name === "Torso");
  if (gown && info && torso) {
    const bi = gown.skeleton.bones.indexOf(torso);
    const toBone = new T.Matrix4().multiplyMatrices(gown.skeleton.boneInverses[bi], gown.bindMatrix);
    const clasp = new T.Vector3().fromArray(info.clasp), knot = new T.Vector3().fromArray(info.knot);
    const brooch = [
      place(blossom(0.0165, P.b, P.a, P.heart, 0.6), clasp.clone().add(new T.Vector3(0, -0.002, 0.007)), new T.Vector3(0, 0.15, 1)),
      place(leafGeo(0.017, P.leaf), clasp.clone().add(new T.Vector3(-0.008, -0.006, 0.003)), new T.Vector3(0, 0.1, 1), 2.3),
      place(leafGeo(0.015, P.leaf), clasp.clone().add(new T.Vector3(0.008, -0.006, 0.003)), new T.Vector3(0, 0.1, 1), -2.3),
    ];
    const sprig = [
      place(blossom(0.0095, P.a, P.b, P.heart, 0.2), knot.clone().add(new T.Vector3(0.012, 0.004, 0.006)), new T.Vector3(0.35, 0.2, 1)),
      place(bud(0.0042, P.b, P.leaf), knot.clone().add(new T.Vector3(0.022, -0.008, 0.004)), new T.Vector3(0.6, -0.4, 1)),
      place(leafGeo(0.014, P.leaf), knot.clone().add(new T.Vector3(0.018, 0.008, 0.003)), new T.Vector3(0.3, 0.2, 1), -1.0),
      place(leafGeo(0.012, P.leaf), knot.clone().add(new T.Vector3(0.006, -0.008, 0.004)), new T.Vector3(0.2, 0, 1), 2.8),
    ];
    const mesh = new T.Mesh(mergeGeometries([...brooch, ...sprig].map(clean))!.applyMatrix4(toBone), mat);
    mesh.name = "QueenBodyFlowers";
    torso.add(mesh);
  }
}

/** Position, normal and colour only, indexed, so the pieces merge. */
function clean(g: T.BufferGeometry) {
  for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "color") g.deleteAttribute(name);
  const out = g.index ? g : g.setIndex([...Array(g.getAttribute("position").count).keys()]);
  out.computeVertexNormals();
  return out;
}

/**
 * The edge bake (anatomy/edges) lifts thin convex rims toward grey, which on
 * the queen's hair (anatomy/queenGown) catches the soft tips and side edges
 * as pale streaks. Keep its shading and the grade, but cap each vertex at its
 * own cast colour times the grade's typical gain.
 */
function unbakeHairEdges(scene: T.Object3D) {
  const hair = scene.getObjectByName("Livery") as T.Mesh | undefined;
  const cast = hair?.geometry.userData.queenHair as Float32Array | undefined;
  const col = hair?.geometry.getAttribute("color");
  if (!hair || !cast || !col || col.count * 3 !== cast.length) return;
  const g = hair.geometry;
  if (g.userData.hairUV) {
    g.setAttribute("uv", new T.BufferAttribute(g.userData.hairUV, 2));
    delete g.userData.hairUV;
  }
  const gains: number[] = [];
  for (let i = 0; i < col.count; i += 7) {
    const a = cast[3 * i] + cast[3 * i + 1] + cast[3 * i + 2];
    if (a > 1e-4) gains.push((col.getX(i) + col.getY(i) + col.getZ(i)) / a);
  }
  gains.sort((a, b) => a - b);
  const gain = gains[Math.floor(gains.length * 0.6)] ?? 1;
  for (let i = 0; i < col.count; i++) {
    const r = col.getX(i), g = col.getY(i), b = col.getZ(i);
    const cap = (cast[3 * i] + cast[3 * i + 1] + cast[3 * i + 2]) * gain, now = r + g + b;
    if (now > cap && now > 0) col.setXYZ(i, (r * cap) / now, (g * cap) / now, (b * cap) / now);
  }
  col.needsUpdate = true;
}
