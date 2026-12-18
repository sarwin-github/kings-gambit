import * as T from "three";
import type { PieceKind } from "../../core/types";
import { foldLight } from "../portraits";

/**
 * Long, wide wizard's sleeves: one per arm, from the shoulder (tucked up
 * under the capelet, with a rounded deltoid) down over the upper arm and
 * forearm to a bell opening just above the wrist, so only the hands show.
 * The bell's lower edge hangs lower than its upper edge, as gravity pulls
 * it in the resting stance, and the cloth falls in a few soft folds, with
 * a darker lining showing inside the opening.
 *
 * The scanned robe (portraits dress()) carries bare arms. The sleeve is its
 * own SkinnedMesh on the robe's skeleton: each ring of it takes the blended
 * skin weights of the robe's arm around it (shoulder rings ride the torso
 * like the robe does, the forearm the Elbow bone), so it bends with the
 * elbow exactly as the arm beneath does, and every later pass that works on
 * skinned meshes (proportions, torso warps, bakes) carries it along. It
 * shares the robe's material and samples a plain cloth texel of the robe
 * scan, so gradeWizards tones it with the robe, per side.
 *
 * The arm is measured, not guessed: the landmarks below were taken from the
 * dressed robe (shoulder, elbow and the wrist band, centres of the arm's
 * cross-sections), and at build time the arm's real radius along the sleeve
 * is measured from the robe's arm-weighted vertices, so the sleeve always
 * clears it; the arm skin under the cloth is then drawn in a little so it
 * cannot poke through in extreme poses (never the hands).
 */

const smooth = T.MathUtils.smoothstep;

/**
 * Arm landmarks on the dressed robe, in figure space after the wizard
 * proportions pass (bishop, robe width 1, ArmL bone at y REF_ARM_Y).
 */
const REF_ARM_Y = 1.124;
const LANDMARKS = {
  L: { shoulder: [0.135, 1.062, 0.005], elbow: [0.221, 0.995, 0.008], wrist: [0.262, 1.072, 0.096] },
  R: { shoulder: [-0.14, 1.058, -0.012], elbow: [-0.2, 0.99, -0.022], wrist: [-0.281, 1.047, 0.064] },
} as const;
/** A flat, plain cloth texel of robes.webp (measured: a 16 px grey patch). */
const CLOTH_TEXEL: [number, number] = [0.2656, 0.4714];

export function wizardSleeves(scene: T.Object3D, rank: PieceKind, idle?: T.AnimationClip) {
  const robe = scene.getObjectByName("robes") as T.SkinnedMesh | undefined;
  if (!robe?.isSkinnedMesh) return;
  const livery = scene.getObjectByName("Livery") as T.SkinnedMesh | undefined;
  scene.updateMatrixWorld(true);
  const bones = robe.skeleton.bones;
  const boneIndex = (name: string) => bones.findIndex((b) => b.name === name);
  const toRoot = new T.Matrix4().copy(scene.matrixWorld).invert();
  const worldOf = (name: string) =>
    new T.Vector3().setFromMatrixPosition(bones[boneIndex(name)].matrixWorld).applyMatrix4(toRoot);
  const width = rank === "q" ? 0.89 : rank === "k" ? 1.06 : 1;
  const queen = rank === "q";
  const trunk = boneIndex("Torso");
  const gravity = idleGravity(scene, bones, idle);
  const staff = staffLine(robe);
  const capelet = livery ? capeletField(livery) : null;

  const pos: number[] = [], col: number[] = [], uv: number[] = [], skinI: number[] = [], skinW: number[] = [], index: number[] = [];
  for (const side of ["L", "R"] as const) {
    const s = side === "L" ? 1 : -1;
    const arm = boneIndex("Arm" + side), elbow = boneIndex("Elbow" + side);
    if (arm < 0 || elbow < 0) continue;
    const dy = worldOf("Arm" + side).y - REF_ARM_Y;
    const mark = (p: readonly number[]) => new T.Vector3(p[0] * width, p[1] + dy, p[2]);
    const S = mark(LANDMARKS[side].shoulder), E = mark(LANDMARKS[side].elbow), W = mark(LANDMARKS[side].wrist);
    // The sleeve's head starts inside the shoulder, up toward the neck.
    const P0 = S.clone().addScaledVector(S.clone().sub(E).normalize(), 0.03);
    const curve = new T.CatmullRomCurve3([P0, S, E, W], false, "centripetal");
    const N = 60, M = 40;
    const centre = curve.getSpacedPoints(N);
    const tangent = centre.map((_, i) => curve.getTangentAt(i / N).normalize());
    const nearest = (p: T.Vector3) => centre.reduce((best, c, i) => (c.distanceToSquared(p) < centre[best].distanceToSquared(p) ? i : best), 0);
    const iS = nearest(S), iE = nearest(E), iW = N;
    // Ring frames by parallel transport, starting from "up".
    const normal: T.Vector3[] = [], binormal: T.Vector3[] = [];
    {
      let n = new T.Vector3(0, 1, 0);
      for (let i = 0; i <= N; i++) {
        const t = tangent[i];
        n = n.clone().addScaledVector(t, -t.dot(n)).normalize();
        normal.push(n);
        binormal.push(new T.Vector3().crossVectors(t, n));
      }
    }
    const tW = tangent[iW];

    // Measure the arm round the sleeve's axis: its radius per ring, and the
    // skin weights the robe carries there.
    const p = robe.geometry.getAttribute("position"),
      si = robe.geometry.getAttribute("skinIndex"),
      sw = robe.geometry.getAttribute("skinWeight");
    const part = (robe.geometry.userData.wizard as { part: Uint8Array } | undefined)?.part;
    const cover = new Float32Array(N + 1);
    const ringWeights = Array.from({ length: N + 1 }, () => new Float32Array(bones.length));
    const ringCount = new Float32Array(N + 1);
    const under: { i: number; ring: number; along: number; radial: number; dir: T.Vector3; before: number }[] = [];
    // The robe's own high shoulder folds and bare shoulder round the sleeve's head.
    const folds: { i: number; ring: number; along: number; radial: number; dir: T.Vector3 }[] = [];
    const v = new T.Vector3(), rel = new T.Vector3();
    for (let j = 0; j < p.count; j++) {
      if (part && part[j] >= 2) continue;
      v.fromBufferAttribute(p, j);
      if (v.x * s < 0.05) continue;
      if (side === "R" && staff && staff.distance(v) < staff.radius + 0.004) continue;
      const i = nearest(v);
      rel.copy(v).sub(centre[i]);
      const along = rel.dot(tangent[i]);
      const radialVec = rel.clone().addScaledVector(tangent[i], -along);
      const radial = radialVec.length();
      if (radial > 0.075) continue;
      let wArm = 0;
      for (let k = 0; k < 4; k++) {
        const b = si.getComponent(j, k), w = sw.getComponent(j, k);
        if (b === arm || b === elbow) wArm += w;
        if (radial < 0.07) ringWeights[i][b] += w;
      }
      if (radial < 0.07) ringCount[i]++;
      const before = -v.clone().sub(W).dot(tW);
      if (wArm > 0.5 && i >= iS - 1 && before > 0.004) {
        if (radial < (i <= iE ? 0.066 : 0.06)) cover[i] = Math.max(cover[i], radial);
        under.push({ i: j, ring: i, along, radial, dir: radialVec.multiplyScalar(1 / Math.max(radial, 1e-6)), before });
      } else if (!queen && i <= iE && (part?.[j] ?? 0) <= 1)
        folds.push({ i: j, ring: i, along, radial, dir: radialVec.clone().multiplyScalar(1 / Math.max(radial, 1e-6)) });
    }
    // Fill and smooth the per-ring weights, then keep the four strongest.
    for (let i = 0; i <= N; i++)
      if (!ringCount[i]) {
        let k = 1;
        while (k <= N && !ringCount[Math.min(N, i + k)] && !ringCount[Math.max(0, i - k)]) k++;
        const from = ringCount[Math.min(N, i + k)] ? Math.min(N, i + k) : Math.max(0, i - k);
        ringWeights[i].set(ringWeights[from]);
        ringCount[i] = ringCount[from];
      }
    const ringSkin = ringWeights.map((_, i) => {
      const sum = new Float32Array(bones.length);
      for (let k = -2; k <= 2; k++) {
        const r = Math.min(N, Math.max(0, i + k));
        const w = ringWeights[r], c = Math.max(1, ringCount[r]);
        for (let b = 0; b < sum.length; b++) sum[b] += w[b] / c;
      }
      const top = Array.from(sum, (w, b) => [b, w] as const).sort((a, b) => b[1] - a[1]).slice(0, 4);
      const total = top.reduce((t, e) => t + e[1], 0) || 1;
      return { idx: top.map((e) => e[0]), wt: top.map((e) => e[1] / total) };
    });
    const reach = (i: number) => {
      let m = 0;
      for (let k = -2; k <= 2; k++) m = Math.max(m, cover[Math.min(N, Math.max(0, i + k))]);
      return m;
    };
    // The wrist: the forearm's measured radius over its last third (the
    // median, so the wrist band and the fist do not count).
    const lowerArm = Array.from(cover.slice(Math.round(iE + 0.6 * (iW - iE)), iW)).filter((c) => c > 0).sort((a, b) => a - b);
    const wristR = T.MathUtils.clamp(lowerArm[lowerArm.length >> 1] ?? 0.028, 0.024, 0.032);

    // The sleeve's shape: a full shoulder, an easy upper arm and a forearm
    // that opens into the bell. The queen's are slimmer and longer-hanging.
    const slim = queen ? 0.86 : 1;
    const rS = queen ? 0.06 * slim : 0.074, rE = 0.05 * slim, rBell = Math.max(2.2 * wristR, 0.062) * (queen ? 0.96 : 1);
    const radius = (i: number) => {
      let r: number;
      if (i <= iS) r = rS * (0.5 + 0.5 * Math.sin(((i / Math.max(1, iS)) * Math.PI) / 2));
      else if (i <= iE) {
        const f = (i - iS) / Math.max(1, iE - iS);
        // A rounded deltoid just under the capelet, easing toward the elbow.
        r = (rS + (rE - rS) * smooth(f, 0, 1)) * (1 + (queen ? 0.06 : 0.105) * Math.sin(Math.PI * Math.min(1, f * 1.8)));
      } else {
        const u = (i - iE) / Math.max(1, iW - iE);
        r = rE + (rBell - rE) * smooth(u, 0.05, 1) ** 1.25;
      }
      // A little more room round the elbow, where the arm folds inside it.
      return Math.max(r, reach(i) + 0.007) + 0.006 * Math.exp(-(((i - iE) / 4) ** 2));
    };
    // Gravity in the forearm's bind frame, as it hangs in the resting stance.
    const g = gravity.get(side) ?? new T.Vector3(0, -1, 0);
    const sag = (side === "L" ? 0.03 : 0.022) * (queen ? 1.6 : 1);
    const ext = (side === "L" ? 0.02 : 0.008) * (queen ? 1.8 : 1);
    const forearm = (i: number) => (i <= iE ? 0 : (i - iE) / Math.max(1, iW - iE));

    const shell = (inset: number, lining: boolean) => {
      const base = pos.length / 3;
      for (let i = 0; i <= N; i++) {
        const c = centre[i], t = tangent[i], n = normal[i], b = binormal[i];
        const u = forearm(i);
        const r0 = radius(i);
        const gAlong = t.dot(g);
        const gPerp = g.clone().addScaledVector(t, -gAlong);
        const hangDir = gPerp.lengthSq() > 1e-6 ? gPerp.clone().normalize() : n.clone().negate();
        const k = smooth(u, 0.35, 1) ** 2, kEnd = smooth(u, 0.6, 1);
        // Folds: a few soft ones on the upper arm, deepening into the bell,
        // their spacing wandering along the sleeve.
        const amp = 0.003 + (0.0065 * slim) * smooth(u, 0.2, 1);
        const phase = 1.7 * Math.sin(i * 0.11 + (side === "L" ? 0 : 2)) + i * 0.02;
        const skin = ringSkin[i];
        for (let jj = 0; jj <= M; jj++) {
          const a = (2 * Math.PI * jj) / M;
          const dir = n.clone().multiplyScalar(Math.cos(a)).addScaledVector(b, Math.sin(a));
          const wave = 0.7 * Math.sin(5 * a + phase) + 0.3 * Math.sin(9 * a + 2.1 * phase + 1.3);
          // Elbow creases: shallow rings on the inside of the bend.
          const inner = Math.max(0, -dir.dot(tangent[Math.min(N, iE + 3)]));
          const crease = 0.0025 * Math.sin(i * 1.9) * inner * Math.exp(-(((i - iE) / 5) ** 2));
          const fold = amp * wave + crease;
          const hang = (0.5 + 0.5 * dir.dot(hangDir)) ** 1.6;
          // The back of the sleeve's head is drawn in a little (not the
          // queen's): riding the raised staff arm, it came out through the
          // back edge of the capelet and the cloak.
          const backHead = queen ? 0 : smooth(-dir.z, 0.15, 0.75) * (1 - smooth(i, iS + 0.5 * (iE - iS), iE));
          const point = c.clone().addScaledVector(dir, Math.max(Math.min(r0, reach(i) + 0.005), r0 * (1 - 0.14 * backHead)) + fold - inset);
          if (!queen && i < iE) {
            // The deltoid wraps forward and back from the shoulder joint.
            const cap = smooth(i, 0, iS + 2) * (1 - smooth(i, iS + 2, iE));
            point.z += 0.009 * dir.z * cap;
            point.y += 0.012 * cap;
          }
          point.addScaledVector(gPerp, sag * k * hang).addScaledVector(t, gAlong * 0.35 * sag * k * hang);
          // The opening slants: the hanging edge reaches past the wrist, the
          // upper edge stops a little short of it.
          point.addScaledVector(t, kEnd * (ext * hang - 0.01 * (1 - hang)));
          // Tuck the head of the sleeve up under the capelet: never above its lining.
          if (capelet && i <= iE + 2) {
            const roof = capelet(point.x, point.z, c.y);
            if (roof !== null && point.y > roof - 0.004) point.y = Math.max(c.y + 0.2 * r0, roof - 0.004);
          }
          // Keep clear of the staff in the fist (rigid with the forearm).
          if (side === "R" && staff && i > iE) {
            const [sx, sz] = staff.at(point.y);
            const dx = point.x - sx, dz = point.z - sz, h = Math.hypot(dx, dz), need = staff.radius + 0.006 + (lining ? 0.004 : 0);
            if (h < need && h > 1e-6) {
              point.x = sx + (dx / h) * need;
              point.z = sz + (dz / h) * need;
            }
          }
          pos.push(point.x, point.y, point.z);
          const trough = Math.max(0, -wave) * smooth(u, 0.05, 0.6) + Math.max(0, -wave) * 0.4;
          // A touch above the robe's own fill: the plain texel lacks the
          // scan's painted highlights.
          const shade = (1 - 0.22 * trough) * (lining ? 0.62 : 1.1);
          col.push(shade, shade, shade);
          uv.push(CLOTH_TEXEL[0], CLOTH_TEXEL[1]);
          if (backHead > 0 && trunk >= 0) {
            // ...and rides the trunk more than the arm there, as the capelet
            // and cloak over it do, so the arm's idle lift cannot carry it
            // out through them.
            const k = 0.55 * backHead, mix = new Map<number, number>([[trunk, k]]);
            skin.idx.forEach((b, n) => mix.set(b, (mix.get(b) ?? 0) + skin.wt[n] * (1 - k)));
            const top = [...mix].sort((x, y) => y[1] - x[1]).slice(0, 4);
            const total = top.reduce((t, e) => t + e[1], 0) || 1;
            for (let n = 0; n < 4; n++) {
              skinI.push(top[n]?.[0] ?? 0);
              skinW.push((top[n]?.[1] ?? 0) / total);
            }
          } else {
            skinI.push(...skin.idx, ...Array(4 - skin.idx.length).fill(0));
            skinW.push(...skin.wt, ...Array(4 - skin.wt.length).fill(0));
          }
          if (i && jj) {
            const p0 = base + (i - 1) * (M + 1) + jj - 1, p1 = p0 + 1, p2 = p0 + M + 1, p3 = p2 + 1;
            if (lining) index.push(p0, p1, p2, p1, p3, p2);
            else index.push(p0, p2, p1, p1, p2, p3);
          }
        }
      }
      return base;
    };
    const outer = shell(0, false), inner = shell(0.0035, true);
    // The rim joins the cloth to its lining round the opening.
    for (let jj = 1; jj <= M; jj++) {
      const a0 = outer + N * (M + 1) + jj - 1, a1 = a0 + 1, b0 = inner + N * (M + 1) + jj - 1, b1 = b0 + 1;
      index.push(a0, a1, b0, a1, b1, b0);
    }

    // Whatever of the robe lies under the sleeve (the arm, and the drape
    // tucked behind the elbow) is drawn in a little and handed the sleeve's
    // own skin weights, so it moves with the cloth over it and cannot come
    // through it in a hard bend. Both fade out at the shoulder and toward
    // the wrist (the hand is never touched).
    for (const q of under) {
      if (q.ring < iS || q.radial > radius(q.ring) - 0.002) continue;
      const fade = smooth(q.ring, iS, iS + 4) * smooth(q.before, 0.004, 0.03);
      if (fade <= 0) continue;
      const limit = 0.8 * (radius(q.ring) - 0.0035);
      const draw = 0.1 + 0.1 * Math.exp(-(((q.ring - iE) / 4) ** 2));
      const target = Math.min(q.radial * (1 - draw * fade), q.radial + (limit - q.radial) * fade);
      if (target < q.radial) {
        const c = centre[q.ring], t = tangent[q.ring];
        const out = c.clone().addScaledVector(t, q.along).addScaledVector(q.dir, target);
        p.setXYZ(q.i, out.x, out.y, out.z);
      }
      const follow = smooth(q.ring, iS, iS + 2) * smooth(q.before, 0.004, 0.02);
      if (follow <= 0) continue;
      const mix = new Map<number, number>();
      for (let k = 0; k < 4; k++) {
        const b = si.getComponent(q.i, k), w = sw.getComponent(q.i, k);
        if (w) mix.set(b, (mix.get(b) ?? 0) + w * (1 - follow));
      }
      const ring = ringSkin[q.ring];
      ring.idx.forEach((b, k) => mix.set(b, (mix.get(b) ?? 0) + ring.wt[k] * follow));
      const top = [...mix].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const total = top.reduce((sum, e) => sum + e[1], 0) || 1;
      for (let k = 0; k < 4; k++) {
        si.setComponent(q.i, k, top[k]?.[0] ?? 0);
        sw.setComponent(q.i, k, (top[k]?.[1] ?? 0) / total);
      }
    }
    // Those shoulder folds stood out over the sleeve's head as a ragged edge
    // just below the capelet: draw any lying at or just outside the sleeve
    // in under it, riding the sleeve.
    // (So do bits of the bare upper arm the arm pass above leaves outside.)
    for (const q of [...folds, ...(queen ? [] : under.filter((u) => u.ring <= iS + 2))]) {
      const r = radius(q.ring);
      if (q.radial < r - 0.006 || q.radial > r + 0.02) continue;
      const out = centre[q.ring].clone().addScaledVector(tangent[q.ring], q.along).addScaledVector(q.dir, r - 0.006);
      p.setXYZ(q.i, out.x, out.y, out.z);
      const ring = ringSkin[q.ring];
      for (let k = 0; k < 4; k++) {
        si.setComponent(q.i, k, ring.idx[k] ?? 0);
        sw.setComponent(q.i, k, ring.wt[k] ?? 0);
      }
    }
    // The sleeve's head is flattened under the capelet (the roof above);
    // the bare shoulder of the scan under it was not, and showed between the
    // capelet's edge and the sleeve: flatten it just under the sleeve's top.
    if (capelet && !queen)
      for (const q of [...under, ...folds]) {
        if (q.ring > iE + 2) continue;
        const c = centre[q.ring], y = p.getY(q.i);
        const roof = capelet(p.getX(q.i), p.getZ(q.i), c.y);
        if (roof !== null && y > roof - 0.009) p.setY(q.i, Math.max(c.y + 0.1 * radius(q.ring), roof - 0.009));
      }
    si.needsUpdate = true;
    sw.needsUpdate = true;
    p.needsUpdate = true;
  }
  if (!pos.length) return;

  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geo.setAttribute("skinIndex", new T.Uint16BufferAttribute(skinI, 4));
  geo.setAttribute("skinWeight", new T.Float32BufferAttribute(skinW, 4));
  geo.setIndex(index);
  geo.computeVertexNormals();
  // Soft baked fill, as the robe has (portraits foldLight), over the fold shading.
  for (let i = 0; i < col.length / 3; i++) {
    const f = foldLight(geo, i);
    col[3 * i] *= f;
    col[3 * i + 1] *= f;
    col[3 * i + 2] *= f;
  }
  geo.setAttribute("color", new T.Float32BufferAttribute(col, 3));
  const sleeves = new T.SkinnedMesh(geo, robe.material);
  sleeves.name = "Sleeves";
  scene.add(sleeves);
  sleeves.bind(robe.skeleton, robe.bindMatrix);
}

/**
 * The direction of gravity in each forearm's bind frame while the figure
 * stands in its resting stance (the first key of the idle clip), so the
 * bell hangs down on the board rather than in the sculpt's T-pose.
 */
function idleGravity(scene: T.Object3D, bones: T.Bone[], idle?: T.AnimationClip) {
  const out = new Map<string, T.Vector3>();
  if (!idle) return out;
  const rest = bones.map((b) => [b.position.clone(), b.quaternion.clone(), b.scale.clone()] as const);
  const bind = new Map(["L", "R"].map((s) => [s, bones.find((b) => b.name === "Elbow" + s)!.matrixWorld.clone()]));
  const mixer = new T.AnimationMixer(scene);
  mixer.clipAction(idle).play();
  mixer.setTime(0);
  scene.updateMatrixWorld(true);
  for (const s of ["L", "R"]) {
    const bone = bones.find((b) => b.name === "Elbow" + s);
    if (!bone) continue;
    const m = bone.matrixWorld.clone().multiply(bind.get(s)!.clone().invert());
    const q = new T.Quaternion();
    m.decompose(new T.Vector3(), q, new T.Vector3());
    out.set(s, new T.Vector3(0, -1, 0).applyQuaternion(q.invert()));
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(scene);
  bones.forEach((b, i) => {
    b.position.copy(rest[i][0]);
    b.quaternion.copy(rest[i][1]);
    b.scale.copy(rest[i][2]);
  });
  scene.updateMatrixWorld(true);
  return out;
}

/** The staff's centre line (fitted to the robe's staff vertices) and radius. */
function staffLine(robe: T.SkinnedMesh) {
  const part = (robe.geometry.userData.wizard as { part: Uint8Array } | undefined)?.part;
  if (!part) return null;
  const p = robe.geometry.getAttribute("position");
  const pts: T.Vector3[] = [];
  for (let i = 0; i < p.count; i++) {
    if (part[i] < 2) continue;
    const y = p.getY(i);
    if (y > 0.35 && y < 1.15 && p.getX(i) < 0) pts.push(new T.Vector3().fromBufferAttribute(p, i));
  }
  if (pts.length < 20) return null;
  // Least squares x(y), z(y).
  const n = pts.length;
  let sy = 0, syy = 0, sx = 0, sxy = 0, sz = 0, szy = 0;
  for (const q of pts) {
    sy += q.y; syy += q.y * q.y; sx += q.x; sxy += q.x * q.y; sz += q.z; szy += q.z * q.y;
  }
  const den = n * syy - sy * sy || 1;
  const bx = (n * sxy - sx * sy) / den, ax = (sx - bx * sy) / n;
  const bz = (n * szy - sz * sy) / den, az = (sz - bz * sy) / n;
  const at = (y: number): [number, number] => [ax + bx * y, az + bz * y];
  const d = pts.map((q) => Math.hypot(q.x - at(q.y)[0], q.z - at(q.y)[1])).sort((a, b) => a - b);
  const radius = d[Math.floor(d.length * 0.9)];
  return { at, radius, distance: (q: T.Vector3) => Math.hypot(q.x - at(q.y)[0], q.z - at(q.y)[1]) };
}

/**
 * The underside of the capelet over the shoulders, from the cowl in the
 * Livery: for a point (x, z), the lowest cloth above height `above`, or null.
 * Only surfaces that lie more flat than upright count (the cloak's falling
 * sides and the collar do not).
 */
function capeletField(livery: T.SkinnedMesh) {
  const p = livery.geometry.getAttribute("position"), nrm = livery.geometry.getAttribute("normal");
  const cell = 0.01;
  const grid = new Map<string, number[]>();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (Math.abs(x) < 0.08 || y < 0.8 || Math.abs(nrm.getY(i)) < 0.3) continue;
    const key = Math.round(x / cell) + "," + Math.round(z / cell);
    let list = grid.get(key);
    if (!list) grid.set(key, (list = []));
    list.push(y);
  }
  return (x: number, z: number, above: number) => {
    let roof: number | null = null;
    const cx = Math.round(x / cell), cz = Math.round(z / cell);
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++)
        for (const y of grid.get(cx + a + "," + (cz + b)) ?? []) if (y > above && (roof === null || y < roof)) roof = y;
    return roof;
  };
}
