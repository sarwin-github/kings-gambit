import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { foldLight } from "../portraits";

/**
 * The wizard's robe as a wizard wears it: falling straight to the floor over
 * plain leather shoes, belted at the natural waist with a cord whose two
 * tasselled ends hang to mid-thigh.
 *
 * The robe (portraits.ts dress(), a scanned toga ending at the ankle over bare,
 * sandalled feet) is changed in place, in the bind pose, before the wizard
 * proportions pass (anatomy/proportions lengthenBody) and the torso warps
 * (anatomy/torsoShape), so the skirt stretches with the legs and the belt
 * rides the reshaped trunk:
 *
 * - the skirt below the thigh is lengthened toward the floor, column by
 *   column round the body, so the scan's own folds, hem band and slant run
 *   on down to a slightly irregular hem a few millimetres above the ground,
 *   a little wider at the bottom; each vertex keeps its skin weights, so the
 *   hem swings with the shins as it did at the ankle;
 * - the bare feet and ankles are repainted as dark leather shoes (a flat
 *   texel of the robe texture, tinted per vertex), so a toe shows at the hem;
 * - the robe is drawn in a little at the waist and a rope cord is tied
 *   there, knotted at the front left, its ends tasselled ("RegaliaCord": a
 *   separate skinned mesh on the same skeleton, weighted like the robe under
 *   it).
 */

const smooth = T.MathUtils.smoothstep;
type Tag = { tone: Float32Array; part: Uint8Array; blue: number };

// A flat skin texel of robes.webp (anatomy/gradeWizards SKIN_TEXEL / SKIN_RGB):
// the shoes are painted over it, tinted from the skin's colour to leather.
const SKIN_TEXEL: [number, number] = [0.6345, 0.5758];
const SKIN_LINEAR: [number, number, number] = [0.371, 0.107, 0.0356];
/** A hex (sRGB) colour as linear RGB (T.Color converts on construction). */
const linear = (hex: number): [number, number, number] => {
  const c = new T.Color(hex);
  return [c.r, c.g, c.b];
};

export function floorLengthRobe(scene: T.Object3D, white: boolean, drapedBack = false) {
  const robe = scene.getObjectByName("robes") as T.SkinnedMesh | undefined;
  if (!robe?.isSkinnedMesh) return;
  const geo = robe.geometry;
  const tag = geo.userData.wizard as Tag | undefined;
  if (!tag) return;
  scene.updateMatrixWorld(true);
  const bones = robe.skeleton.bones;
  const toRoot = new T.Matrix4().copy(scene.matrixWorld).invert();
  const at = (name: string) => {
    const b = bones.find((bone) => bone.name === name);
    return b ? new T.Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(toRoot) : null;
  };
  const hipL = at("BootL"), hipR = at("BootR"), kneeL = at("KneeL"), kneeR = at("KneeR"),
    footL = at("FootL"), footR = at("FootR"), armL = at("ArmL"), armR = at("ArmR");
  if (!hipL || !hipR || !kneeL || !kneeR || !footL || !footR || !armL || !armR) return;

  const pos = geo.getAttribute("position") as T.BufferAttribute;
  const nor = geo.getAttribute("normal") as T.BufferAttribute;
  const uv = geo.getAttribute("uv") as T.BufferAttribute;
  const col = geo.getAttribute("color") as T.BufferAttribute;
  const si = geo.getAttribute("skinIndex") as T.BufferAttribute;
  const sw = geo.getAttribute("skinWeight") as T.BufferAttribute;
  const n = pos.count;
  const boneKind = bones.map((b) =>
    /^(Arm|Elbow|Wrist)/.test(b.name) ? 1 : b.name.startsWith("Foot") ? 2 : 0,
  );
  const armW = new Float32Array(n), footW = new Float32Array(n);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < 4; j++) {
      const w = sw.getComponent(i, j);
      if (!w) continue;
      const k = boneKind[si.getComponent(i, j)];
      if (k === 1) armW[i] += w;
      else if (k === 2) footW[i] += w;
    }

  // -- Which vertices are what. dress() marks everything under its ankle
  // line as bare skin (part 1), the lowest scraps of hem included: tell the
  // feet and ankles (on the shin's line, or carried by a foot) from the cloth.
  const shinDistance = (x: number, y: number, z: number) => {
    let best = Infinity;
    for (const [knee, foot] of [[kneeL, footL], [kneeR, footR]] as const) {
      const t = T.MathUtils.clamp((y - foot.y) / (knee.y - foot.y), 0, 1);
      const ax = foot.x + (knee.x - foot.x) * t, az = foot.z + (knee.z - foot.z) * t;
      best = Math.min(best, Math.hypot(x - ax, z - az));
    }
    return best;
  };
  const clothValue = white ? 1.16 : 0.122;
  const shoe = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (tag.part[i] !== 1 || armW[i] > 0.5) continue;
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (y > 0.2) continue;
    if (footW[i] > 0.15 || y < 0.03 || shinDistance(x, y, z) < 0.045) shoe[i] = 1;
    else {
      // A scrap of hem: cloth again, toned and lit as dress() does cloth.
      tag.part[i] = 0;
      tag.tone[i] = clothValue;
      const v = clothValue * foldLight(geo, i);
      col.setXYZ(i, v, v, v * tag.blue);
    }
  }
  // The bare shins above the ankle line were painted skin but marked cloth:
  // hidden in the skirt, they would be stretched with it and show through it
  // as orange patches in a kneel. Each is a small tube of the mesh round its
  // shin (an island: the scan splits its UV pieces apart): leather boot legs.
  {
    const idx = geo.index!;
    const parent = Int32Array.from({ length: n }, (_, i) => i);
    const find = (i: number) => {
      while (parent[i] !== i) i = parent[i] = parent[parent[i]];
      return i;
    };
    for (let j = 0; j < idx.count; j += 3) {
      const a = find(idx.getX(j));
      parent[find(idx.getX(j + 1))] = a;
      parent[find(idx.getX(j + 2))] = a;
    }
    const knee = Math.max(kneeL.y, kneeR.y) + 0.04;
    const stats = new Map<number, { n: number; sum: number; max: number; ok: boolean }>();
    for (let i = 0; i < n; i++) {
      const r = find(i);
      let s = stats.get(r);
      if (!s) stats.set(r, (s = { n: 0, sum: 0, max: 0, ok: true }));
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const d = shinDistance(x, y, z);
      s.n++;
      s.sum += d;
      s.max = Math.max(s.max, d);
      if (y > knee || armW[i] > 0.3 || tag.part[i] >= 2) s.ok = false;
    }
    for (let i = 0; i < n; i++) {
      if (shoe[i]) continue;
      const s = stats.get(find(i))!;
      if (!s.ok || s.sum / s.n > 0.05 || s.max > 0.072) continue;
      shoe[i] = 1;
      tag.part[i] = 1;
      tag.tone[i] = 1;
      col.setXYZ(i, 1, 1, tag.blue);
    }
  }
  const cloth = (i: number) => tag.part[i] === 0 && armW[i] < 0.3;

  lengthenSkirt();
  paintShoes();
  const shoes = buildShoes();
  const belt = cinchWaist();
  pos.needsUpdate = true;
  nor.needsUpdate = true;
  uv.needsUpdate = true;
  col.needsUpdate = true;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  const kit = mergeGeometries([...shoes, ...(belt ? [belt] : [])]);
  if (kit) {
    const mesh = new T.SkinnedMesh(kit, beltMaterial());
    // "Regalia*": the edge bake leaves it as cast (a thin cord is all edge,
    // and the shoes are smooth leather).
    mesh.name = "RegaliaCord";
    scene.add(mesh);
    mesh.bind(robe.skeleton, robe.bindMatrix);
  }

  // ---------------------------------------------------------------------------
  // The skirt, from mid-thigh down, lengthened to the floor.
  function lengthenSkirt() {
    const top = 0.5 * (hipL!.y + kneeL!.y + hipR!.y + kneeR!.y) / 2 + 0.03;
    // The skirt's centre at the shins.
    let cx = 0, cz = 0, cn = 0;
    for (let i = 0; i < n; i++) {
      const y = pos.getY(i);
      if (!cloth(i) || y > top || y < 0.1) continue;
      cx += pos.getX(i);
      cz += pos.getZ(i);
      cn++;
    }
    if (!cn) return;
    cx /= cn;
    cz /= cn;
    const N = 64;
    const sector = (x: number, z: number) => ((Math.atan2(x - cx, z - cz) / (2 * Math.PI) + 1) % 1) * N;
    // The hem's height round the body: the lowest cloth in each column.
    const low = new Float32Array(N).fill(Infinity);
    for (let i = 0; i < n; i++) {
      if (!cloth(i)) continue;
      const y = pos.getY(i);
      if (y > top) continue;
      const s = Math.floor(sector(pos.getX(i), pos.getZ(i))) % N;
      low[s] = Math.min(low[s], y);
    }
    // Fill empty columns from their neighbours, then soften the profile.
    for (let pass = 0; pass < N && low.some((v) => !Number.isFinite(v)); pass++)
      for (let s = 0; s < N; s++)
        if (!Number.isFinite(low[s])) {
          const a = low[(s + N - 1) % N], b = low[(s + 1) % N];
          if (Number.isFinite(a) || Number.isFinite(b)) low[s] = Math.min(a, b);
        }
    if (!low.every(Number.isFinite)) return;
    let hem: Float32Array = low;
    for (let pass = 0; pass < 3; pass++) {
      const next = new Float32Array(N);
      for (let s = 0; s < N; s++) next[s] = (hem[(s + N - 1) % N] + 2 * hem[s] + hem[(s + 1) % N]) / 4;
      hem = next;
    }
    const hemAt = (u: number) => {
      const s = Math.floor(u) % N, t = u - Math.floor(u);
      return hem[s] + (hem[(s + 1) % N] - hem[s]) * t;
    };
    // The new hem: a few millimetres off the floor, with an uneven fall;
    // lower behind (where it pools) than in front (where the toes show). The
    // stance bends the knees, which carry the skirt: the back of the hem
    // rises off the floor a little and the front settles onto it.
    const target = (u: number) => {
      const a = (u / N) * 2 * Math.PI;
      return Math.max(0.0012, 0.0045 + 0.0032 * Math.cos(a) + 0.0011 * Math.sin(5 * a + 0.7) + 0.0007 * Math.sin(11 * a + 2.3));
    };
    const ramp = 0.12;
    for (let i = 0; i < n; i++) {
      if (shoe[i] || tag.part[i] === 2 || tag.part[i] === 3 || armW[i] > 0.3) continue;
      const y = pos.getY(i);
      if (y >= top) continue;
      const x = pos.getX(i), z = pos.getZ(i);
      const u = sector(x, z);
      const d0 = Math.max(0.02, top - hemAt(u));
      const k = ((top - target(u)) / d0 - 1) / smooth(d0, 0, ramp);
      if (k <= 0) continue;
      const d = top - y;
      const q = smooth(d, 0, ramp);
      const y2 = Math.max(0.002, top - d * (1 + k * q));
      // Slope of the map, for the normals (a vertical stretch flattens them).
      const dq = d > 0 && d < ramp ? (6 * (d / ramp) * (1 - d / ramp)) / ramp : 0;
      const slope = 1 + k * q + k * d * dq;
      // A little fuller toward the floor, as heavy cloth falls.
      const fall = 1 - smooth(y2, 0, top);
      const r = Math.hypot(x - cx, z - cz) || 1;
      const out = 0.02 * fall * fall * Math.min(1, (y - y2) / 0.05);
      pos.setXYZ(i, x + ((x - cx) / r) * out, y2, z + ((z - cz) / r) * out);
      const nx = nor.getX(i), ny = nor.getY(i) / slope, nz = nor.getZ(i);
      const l = Math.hypot(nx, ny, nz) || 1;
      nor.setXYZ(i, nx / l, ny / l, nz / l);
    }
  }

  // ---------------------------------------------------------------------------
  // Plain leather shoes for the bare, sandalled feet.
  function paintShoes() {
    // Dark, oiled leather; a little darker on the black side.
    const leather = linear(white ? 0x2e1e13 : 0x251a14);
    const tint = leather.map((c, k) => c / SKIN_LINEAR[k]);
    for (let i = 0; i < n; i++) {
      if (!shoe[i]) continue;
      uv.setXY(i, SKIN_TEXEL[0], SKIN_TEXEL[1]);
      // Keep the baked light; gradeWizards divides blue by tag.blue again.
      const lit = Math.max(col.getX(i), 0.0001);
      // A faint sheen on the toe cap and a darker welt at the sole.
      const welt = 0.75 + 0.25 * smooth(pos.getY(i), 0.002, 0.012);
      col.setXYZ(i, lit * tint[0] * welt, lit * tint[1] * welt, lit * tint[2] * welt * tag.blue);
    }
  }

  // ---------------------------------------------------------------------------
  // The scan's feet are sandalled toes and straps: too fine to read as a shoe
  // once painted. Each foot gets a smooth leather shell over the same
  // footprint (sole on the floor, rounded toe, heel and instep high enough to
  // take the ankle), weighted like the foot it covers; the scan's toes and
  // sole inside it are cut away, its ankle stays as the shoe's leather top.
  function buildShoes(): T.BufferGeometry[] {
    const shells: T.BufferGeometry[] = [];
    const leather = linear(white ? 0x2e1e13 : 0x251a14);
    const inside = new Uint8Array(n);
    for (const foot of [footL!, footR!]) {
      const other = foot === footL ? footR! : footL!;
      const ids: number[] = [];
      for (let i = 0; i < n; i++) {
        if (!shoe[i] || pos.getY(i) > 0.06) continue;
        const x = pos.getX(i), z = pos.getZ(i);
        if (Math.hypot(x - foot.x, z - foot.z) < Math.hypot(x - other.x, z - other.z)) ids.push(i);
      }
      if (ids.length < 20) continue;
      // Toward the toe: the far end of the footprint from the ankle.
      let far = 0;
      for (const i of ids) if (pos.getY(i) < 0.03) far = Math.max(far, Math.hypot(pos.getX(i) - foot.x, pos.getZ(i) - foot.z));
      let dx = 0, dz = 0;
      for (const i of ids) {
        const ox = pos.getX(i) - foot.x, oz = pos.getZ(i) - foot.z;
        if (pos.getY(i) < 0.03 && Math.hypot(ox, oz) > 0.85 * far) {
          dx += ox;
          dz += oz;
        }
      }
      const dl = Math.hypot(dx, dz);
      if (!dl) continue;
      dx /= dl;
      dz /= dl;
      // Right-handed (toe, up, side), so the shell keeps its outward winding.
      const px = -dz, pz = dx;
      let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
      for (const i of ids) {
        if (pos.getY(i) > 0.035) continue;
        const ox = pos.getX(i) - foot.x, oz = pos.getZ(i) - foot.z;
        const s = ox * dx + oz * dz, t = ox * px + oz * pz;
        s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, t); t1 = Math.max(t1, t);
      }
      const sc = (s0 + s1) / 2, tc = (t0 + t1) / 2;
      const half = (s1 - s0) / 2 + 0.004, wide = (t1 - t0) / 2 + 0.003;
      const g = new T.SphereGeometry(1, 32, 20);
      g.deleteAttribute("uv");
      const p = g.getAttribute("position");
      for (let k = 0; k < p.count; k++) {
        const along = p.getX(k), up = p.getY(k), side = p.getZ(k);
        // Broad at the ball of the foot, rounded at the toe, narrower heel.
        const taper = 1 - 0.5 * Math.max(0, along) ** 1.6 - 0.18 * Math.max(0, -along) ** 2;
        const s = sc + along * half, t = tc + side * wide * taper;
        // High at the instep and heel (over the ankle), low at the toe cap.
        const h = 0.05 * (1 - 0.64 * smooth(along, -0.25, 0.9));
        const y = 0.0006 + h * Math.max(0, (up + 0.3) / 1.3) ** 0.65;
        p.setXYZ(k, foot.x + dx * s + px * t, y, foot.z + dz * s + pz * t);
      }
      g.computeVertexNormals();
      paint(g, leather);
      // A darker sole and welt along the floor.
      const c = g.getAttribute("color");
      for (let k = 0; k < p.count; k++) {
        const w = 0.55 + 0.45 * smooth(p.getY(k), 0.003, 0.008);
        c.setXYZ(k, c.getX(k) * w, c.getY(k) * w, c.getZ(k) * w);
      }
      shells.push(g);
      // The scan's foot inside the shell.
      for (const i of ids) if (pos.getY(i) < 0.044) inside[i] = 1;
    }
    if (!shells.length) return shells;
    const raw = geo.index!.array, keep: number[] = [];
    for (let j = 0; j < raw.length; j += 3)
      if (!(inside[raw[j]] && inside[raw[j + 1]] && inside[raw[j + 2]])) keep.push(raw[j], raw[j + 1], raw[j + 2]);
    geo.setIndex(keep);
    for (const g of shells) skinLike(g, (i) => shoe[i] === 1, 0.012);
    return shells;
  }

  // ---------------------------------------------------------------------------
  // The robe drawn in at the natural waist, and the cord tied round it.
  function cinchWaist(): T.BufferGeometry | null {
    const hip = (hipL!.y + hipR!.y) / 2, shoulder = (armL!.y + armR!.y) / 2;
    // The natural waist sits about a third of the way from hip joint to shoulder.
    const waist = hip + 0.34 * (shoulder - hip);
    const band = 0.016;
    let z0 = Infinity, z1 = -Infinity, cn = 0;
    for (let i = 0; i < n; i++) {
      if (!cloth(i) || Math.abs(pos.getY(i) - waist) > band) continue;
      z0 = Math.min(z0, pos.getZ(i));
      z1 = Math.max(z1, pos.getZ(i));
      cn++;
    }
    if (!cn) return null;
    const cx = 0, cz = (z0 + z1) / 2;
    const N = 48;
    const angle = (x: number, z: number) => Math.atan2(x - cx, z - cz);
    const sectorOf = (a: number) => ((a / (2 * Math.PI) + 1) % 1) * N;
    const outer = new Float32Array(N);
    for (let i = 0; i < n; i++) {
      if (!cloth(i) || Math.abs(pos.getY(i) - waist) > band) continue;
      const x = pos.getX(i), z = pos.getZ(i);
      const s = Math.floor(sectorOf(angle(x, z))) % N;
      outer[s] = Math.max(outer[s], Math.hypot(x - cx, z - cz));
    }
    // Empty sectors take their neighbours'; a median then a mean, so a fold
    // of the drape standing proud does not kink the belt line.
    for (let pass = 0; pass < N && outer.some((v) => !v); pass++)
      for (let s = 0; s < N; s++) if (!outer[s]) outer[s] = Math.max(outer[(s + N - 1) % N], outer[(s + 1) % N]);
    const med = Float32Array.from(outer, (_, s) => {
      const w = [-2, -1, 0, 1, 2].map((d) => outer[(s + d + N) % N]).sort((a, b) => a - b);
      return w[2];
    });
    let line: Float32Array = med;
    for (let pass = 0; pass < 4; pass++)
      line = Float32Array.from(line, (_, s) => (line[(s + N - 1) % N] + 2 * line[s] + line[(s + 1) % N]) / 4);
    // Drawn in a little: the belt is tied snug.
    const belt = Float32Array.from(line, (r) => r * 0.95);
    const beltAt = (a: number) => {
      const u = sectorOf(a), s = Math.floor(u) % N, t = u - Math.floor(u);
      return belt[s] + (belt[(s + 1) % N] - belt[s]) * t;
    };
    // Leave the back drape free and run the cord under it around the hips.
    const covered = (a: number) => drapedBack ? smooth(-Math.cos(a), -0.12, 0.32) : 0;
    // Gather the cloth under the belt: everything standing outside the belt
    // line is drawn in to just under it, easing off above and below.
    for (let i = 0; i < n; i++) {
      if (!cloth(i)) continue;
      const y = pos.getY(i), dy = Math.abs(y - waist);
      if (dy > 0.05) continue;
      const x = pos.getX(i), z = pos.getZ(i);
      const a = angle(x, z), r = Math.hypot(x - cx, z - cz);
      const limit = beltAt(a) - 0.002;
      if (r <= limit) continue;
      const k = (1 - covered(a)) * (1 - smooth(dy, 0.005, 0.05));
      const r2 = r + (limit - r) * k;
      pos.setX(i, cx + Math.sin(a) * r2);
      pos.setZ(i, cz + Math.cos(a) * r2);
    }

    // -- The cord.
    const cordR = 0.0066;
    const ring: T.Vector3[] = [];
    const M = 96;
    for (let k = 0; k < M; k++) {
      const a = (k / M) * 2 * Math.PI;
      const r = beltAt(a) + cordR * 0.8 - 0.045 * covered(a);
      ring.push(new T.Vector3(cx + Math.sin(a) * r, waist + 0.0015 * Math.sin(3 * a), cz + Math.cos(a) * r));
    }
    const cordColor = linear(white ? 0x6e4b2c : 0x8c6c45);
    const parts: T.BufferGeometry[] = [rope(new T.CatmullRomCurve3(ring, true), 240, cordR, true, cordColor, 70)];
    // The knot, front left (away from the staff hand).
    const ka = 0.5;
    const kr = beltAt(ka) + cordR * 1.6;
    const knot = new T.Vector3(cx + Math.sin(ka) * kr, waist - 0.002, cz + Math.cos(ka) * kr);
    const lump = new T.SphereGeometry(0.0125, 14, 10).scale(1.15, 0.95, 0.75);
    lump.rotateY(ka).translate(knot.x, knot.y, knot.z);
    parts.push(paint(lump, cordColor, 0.92));
    const loop = new T.TorusGeometry(0.0105, 0.0043, 6, 20).rotateY(ka + 0.4).rotateZ(0.5);
    loop.translate(knot.x - 0.004, knot.y + 0.006, knot.z + 0.002);
    parts.push(paint(loop, cordColor, 0.85));

    // The front of the robe, as the hanging ends will drape over it.
    const front = frontSurface(waist);
    const ends: [number, number, number][] = [
      // x drift, length, tassel length
      [-0.012, 0.262, 0.046],
      [0.02, 0.236, 0.042],
    ];
    for (const [drift, length, tassel] of ends) {
      const pts: T.Vector3[] = [];
      const steps = 28;
      const zs: number[] = [];
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const x = knot.x + drift * smooth(t, 0, 0.6) + 0.004 * Math.sin(5 * t);
        const y = knot.y - 0.008 - length * t;
        zs.push(Math.max(front(x, y) + 0.0042 + 0.003 * (1 - t), k === 0 ? knot.z : -Infinity));
        pts.push(new T.Vector3(x, y, 0));
      }
      // Hang free of the cloth: a cord bridges hollows, it does not dip into them.
      for (let k = 0; k <= steps; k++) {
        let z = zs[k];
        for (let d = -3; d <= 3; d++) if (zs[k + d] !== undefined) z = Math.max(z, zs[k + d] - Math.abs(d) * 0.002);
        pts[k].z = z;
      }
      pts[0].copy(knot).add(new T.Vector3(0, -0.004, 0.002));
      const curve = new T.CatmullRomCurve3(pts);
      parts.push(rope(curve, 80, 0.0049, false, cordColor, 60));
      const end = pts[pts.length - 1];
      parts.push(tasselAt(end, tassel, cordColor));
    }
    const merged = mergeGeometries(parts);
    if (!merged) return null;
    skinLike(merged);
    return merged;
  }

  /** The robe's front surface height (largest z) near (x, y). */
  function frontSurface(waist: number) {
    const cell = 0.006, x0 = -0.25, y0 = 0.2, nx = Math.ceil(0.5 / cell), ny = Math.ceil((waist + 0.05 - y0) / cell);
    const grid = new Float32Array(nx * ny).fill(-Infinity);
    for (let i = 0; i < n; i++) {
      if (!cloth(i)) continue;
      const gx = Math.floor((pos.getX(i) - x0) / cell), gy = Math.floor((pos.getY(i) - y0) / cell);
      if (gx < 0 || gy < 0 || gx >= nx || gy >= ny) continue;
      grid[gy * nx + gx] = Math.max(grid[gy * nx + gx], pos.getZ(i));
    }
    return (x: number, y: number) => {
      const gx = Math.floor((x - x0) / cell), gy = Math.floor((y - y0) / cell);
      let z = -Infinity;
      for (let a = -2; a <= 2; a++)
        for (let b = -2; b <= 2; b++) {
          const X = gx + a, Y = gy + b;
          if (X >= 0 && Y >= 0 && X < nx && Y < ny) z = Math.max(z, grid[Y * nx + X]);
        }
      return Number.isFinite(z) ? z : 0.1;
    };
  }

  /**
   * Skin the belt like the robe beneath it: each vertex takes the inverse-
   * distance blend of the nearest robe cloth vertices' weights (four largest).
   */
  function skinLike(g: T.BufferGeometry, source: (i: number) => boolean = (i) => cloth(i) && pos.getY(i) > 0.25, cell = 0.02) {
    const grid = new Map<string, number[]>();
    const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
    for (let i = 0; i < n; i++) {
      if (!source(i)) continue;
      const y = pos.getY(i);
      const k = key(pos.getX(i), y, pos.getZ(i));
      let list = grid.get(k);
      if (!list) grid.set(k, (list = []));
      list.push(i);
    }
    const p = g.getAttribute("position");
    const count = p.count;
    const index = new Uint16Array(count * 4), weight = new Float32Array(count * 4);
    const near: { i: number; d: number }[] = [];
    for (let v = 0; v < count; v++) {
      const x = p.getX(v), y = p.getY(v), z = p.getZ(v);
      near.length = 0;
      const gx = Math.floor(x / cell), gy = Math.floor(y / cell), gz = Math.floor(z / cell);
      for (let reach = 1; reach <= 3 && near.length < 6; reach++) {
        near.length = 0;
        for (let a = -reach; a <= reach; a++)
          for (let b = -reach; b <= reach; b++)
            for (let c = -reach; c <= reach; c++)
              for (const i of grid.get(`${gx + a},${gy + b},${gz + c}`) ?? [])
                near.push({ i, d: Math.hypot(pos.getX(i) - x, pos.getY(i) - y, pos.getZ(i) - z) });
      }
      near.sort((a, b) => a.d - b.d);
      const acc = new Map<number, number>();
      for (const { i, d } of near.slice(0, 8)) {
        const f = 1 / (d + 0.004);
        for (let j = 0; j < 4; j++) {
          const w = sw.getComponent(i, j);
          if (w) acc.set(si.getComponent(i, j), (acc.get(si.getComponent(i, j)) ?? 0) + w * f);
        }
      }
      const best = [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const total = best.reduce((s, e) => s + e[1], 0);
      if (!total) {
        index[4 * v] = bones.findIndex((b) => b.name === "Torso");
        weight[4 * v] = 1;
        continue;
      }
      best.forEach(([bone, w], j) => {
        index[4 * v + j] = bone;
        weight[4 * v + j] = w / total;
      });
    }
    g.setAttribute("skinIndex", new T.BufferAttribute(index, 4));
    g.setAttribute("skinWeight", new T.BufferAttribute(weight, 4));
  }
}

function beltMaterial() {
  const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, envMapIntensity: 1 });
  // Graded with the army (anatomy/gradeWizards); the board leaves it alone.
  mat.userData.portrait = true;
  return mat;
}

/** Give a plain geometry a flat vertex colour, dropping its UVs. */
function paint(g: T.BufferGeometry, color: [number, number, number], shade = 1) {
  g.deleteAttribute("uv");
  const n = g.getAttribute("position").count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set([color[0] * shade, color[1] * shade, color[2] * shade], 3 * i);
  g.setAttribute("color", new T.BufferAttribute(c, 3));
  return g;
}

/**
 * A two-strand twisted rope along a curve: the strands' groove spirals round
 * the cord (`twist` turns per unit length), cut into the surface and darkened.
 */
export function rope(curve: T.Curve<T.Vector3>, segments: number, radius: number, closed: boolean, color: [number, number, number], twist: number) {
  const radial = 10;
  const frames = curve.computeFrenetFrames(segments, closed);
  const length = curve.getLength();
  const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = [];
  const p = new T.Vector3(), d = new T.Vector3();
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    curve.getPointAt(u, p);
    const N = frames.normals[i], B = frames.binormals[i];
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * 2 * Math.PI;
      d.copy(N).multiplyScalar(Math.cos(a)).addScaledVector(B, Math.sin(a));
      const groove = (0.5 + 0.5 * Math.cos(2 * a - 2 * Math.PI * twist * u * length)) ** 4;
      const r = radius * (1 - 0.16 * groove);
      pos.push(p.x + d.x * r, p.y + d.y * r, p.z + d.z * r);
      nor.push(d.x, d.y, d.z);
      const s = 1 - 0.38 * groove;
      col.push(color[0] * s, color[1] * s, color[2] * s);
      if (i && j) {
        const a0 = (i - 1) * (radial + 1) + j - 1, a1 = a0 + 1, b0 = a0 + radial + 1, b1 = b0 + 1;
        idx.push(a0, a1, b0, a1, b1, b0);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new T.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new T.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/** A tassel hanging from `top`: a bound head over a fringe of loose strands. */
export function tasselAt(top: T.Vector3, length: number, color: [number, number, number]) {
  // Radius against depth below the top, as a lathe.
  const profile: [number, number][] = [
    [0.005, 0], [0.0082, -0.004], [0.0086, -0.008], [0.0066, -0.0115], [0.0068, -0.0145],
    [0.0074, -0.017], [0.0094, -0.024], [0.0118, -length * 0.75], [0.013, -length + 0.002], [0.007, -length], [0, -length],
  ];
  const radial = 28;
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  profile.forEach(([r, y], i) => {
    const fringe = y < -0.018 ? smooth(-y, 0.018, 0.028) : 0;
    const binding = y <= -0.011 && y >= -0.0155;
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * 2 * Math.PI;
      // Loose strands: deep, uneven grooves running down the fringe.
      const strand = 0.5 + 0.5 * Math.cos(14 * a + 0.4 * Math.sin(3 * a));
      const rr = r * (1 - 0.22 * fringe * (1 - strand));
      pos.push(top.x + Math.sin(a) * rr, top.y + y - (fringe ? 0.002 * Math.sin(5 * a) * fringe : 0), top.z + Math.cos(a) * rr);
      const s = binding ? 0.62 : 1 - 0.3 * fringe * (1 - strand);
      col.push(color[0] * s * 1.08, color[1] * s * 1.08, color[2] * s * 1.08);
      if (i && j) {
        const a0 = (i - 1) * (radial + 1) + j - 1, a1 = a0 + 1, b0 = a0 + radial + 1, b1 = b0 + 1;
        idx.push(a0, b0, a1, a1, b0, b1);
      }
    }
  });
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new T.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
