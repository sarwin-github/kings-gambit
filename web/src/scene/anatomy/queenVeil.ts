import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { finishPlate } from "../armorSurface";
import { foldLight } from "../portraits";

/**
 * The Templar queen's veil: a thin linen cloth laid over her head under the
 * crown, falling past her temples and down over the nape, the shoulders and
 * the back to below the shoulder blades in soft folds, with a rolled hem.
 *
 * It is draped on her final shape (after anatomy/templarQueenShape) rather
 * than sculpted ahead of it: the head, hair, neck, shoulders, bodice and
 * gown are sampled from the bound meshes and the portrait, and each column
 * of cloth hangs from the head, falling straight where it is free and lying
 * a few millimetres off whatever it comes to rest on. It is merged into the
 * body ("Livery") as cloth, skinned to the head above the nape and to the
 * torso below, so the occlusion, edge and colour bakes treat it like the
 * rest of her clothing.
 */
export function queenVeil(scene: T.Object3D, white: boolean) {
  const body = scene.getObjectByName("Livery") as T.SkinnedMesh | undefined;
  const face = scene.getObjectByName("Portrait-lady") as T.Mesh | undefined;
  if (!body?.isSkinnedMesh || !face) return;
  const bones = body.skeleton.bones;
  const torso = bones.findIndex((b) => b.name === "Torso"),
    head = bones.findIndex((b) => b.name === "Head");
  if (torso < 0 || head < 0) return;
  scene.updateMatrixWorld(true);
  const toRoot = new T.Matrix4().copy(scene.matrixWorld).invert();
  const faceToRoot = new T.Matrix4().multiplyMatrices(toRoot, face.matrixWorld);
  const headY = new T.Vector3().setFromMatrixPosition(bones[head].matrixWorld).applyMatrix4(toRoot).y;

  // The head's centre, at eye level in the portrait's own frame (where its
  // crown is built, portraits neckline): the cloth over the head is measured
  // along rays from here, the hanging cloth round the vertical through it.
  const C = new T.Vector3(0, 0.12, 0).applyMatrix4(faceToRoot);
  const v = new T.Vector3();

  // Outer envelopes of everything the cloth can rest on.
  const top = new Envelope(72, 44, 0, Math.PI / 2 + 0.3);
  const low = new Envelope(144, Math.ceil((C.y + 0.03 - 0.74) / 0.004) + 1, 0.74, C.y + 0.03);
  const fp = face.geometry.getAttribute("position");
  // The lowest of the hair at the back of the head: the cloth goes with the
  // head down to there, so a turn or a nod never pushes hair through it.
  let nape = C.y;
  for (const i of new Set(Array.from(face.geometry.index!.array))) {
    v.fromBufferAttribute(fp, i).applyMatrix4(faceToRoot);
    const dx = v.x - C.x, dy = v.y - C.y, dz = v.z - C.z;
    if (dz < -0.04) nape = Math.min(nape, v.y);
    const r = Math.hypot(dx, dy, dz);
    top.put(Math.atan2(dx, dz), Math.acos(T.MathUtils.clamp(dy / r, -1, 1)), r);
    // Loose strands of hair: a little more room.
    low.put(Math.atan2(dx, dz), v.y, Math.hypot(dx, dz) + 0.002);
  }
  for (const name of ["Livery", "plate", "Skirt"]) {
    const m = scene.getObjectByName(name) as T.Mesh | undefined;
    if (!m?.isMesh) continue;
    const g = m.geometry, p = g.getAttribute("position");
    const into = new T.Matrix4().multiplyMatrices(toRoot, m.matrixWorld);
    if (!g.index) continue;
    for (const i of new Set(Array.from(g.index.array))) {
      v.fromBufferAttribute(p, i).applyMatrix4(into);
      if (v.y < 0.7) continue;
      low.put(Math.atan2(v.x - C.x, v.z - C.z), v.y, Math.hypot(v.x - C.x, v.z - C.z));
    }
  }
  // Bridge the hair's strands and the gaps between vertices: the cloth spans
  // them, never dips between them.
  top.settle(2);
  low.settle(2);
  // The crown of the head is one point, whatever the angle.
  top.pole();

  const smooth = T.MathUtils.smoothstep;
  const NC = 80, NH = 34, NL = 46;
  // Angles are measured from the back (psi 0) round to the front (psi +-pi).
  // Over the crown of the head the cloth is closed; below the brow it opens
  // round the face, its edges falling past the temples and onto the front of
  // the shoulders.
  const brow = 1.12, side = 0.6 * Math.PI, shoulder = 0.62 * Math.PI;
  const headGap = 0.0026, bodyGap = 0.0042;
  const span = (phi: number) => Math.PI - (Math.PI - side) * smooth(phi, brow - 0.16, brow);
  // The hem: a long, rounded panel down the back to just above the waist,
  // its sides rising to end on the tops of the shoulders, clear of the arms.
  const hemAt = (u: number) => 0.83 + 0.23 * smooth(u, 0.18, 0.62) + 0.006 * Math.sin(6 * u + 0.7);

  const outer: T.Vector3[] = [];
  const row = (k: number) => k * (NC + 1);
  // The cloth over the head, by latitude from the crown.
  const phis = Array.from({ length: NH + 1 }, (_, k) => (Math.PI / 2) * (k / NH) ** 0.92);
  const radial = new Float32Array(NC + 1);
  phis.forEach((phi, k) => {
    const half = span(phi);
    for (let i = 0; i <= NC; i++) {
      const psi = (2 * i / NC - 1) * half, a = Math.PI + psi;
      const r = top.at(a, phi) + headGap;
      const d = new T.Vector3(Math.sin(phi) * Math.sin(a), Math.cos(phi), Math.sin(phi) * Math.cos(a));
      const p = C.clone().addScaledVector(d, r);
      outer.push(p);
      if (k === NH) radial[i] = Math.hypot(p.x - C.x, p.z - C.z);
    }
  });
  // Below eye level each column hangs: straight down where it is free (from
  // the back of the head over the nape), then lying on the shoulders and the
  // back, slipping in along the hollow of the back as it falls.
  const W = NC + 1, at = (k: number, i: number) => k * W + i;
  const R = new Float32Array((NL + 1) * W), floor = new Float32Array((NL + 1) * W);
  const Y = new Float32Array((NL + 1) * W), A = new Float32Array((NL + 1) * W), PSI = new Float32Array((NL + 1) * W);
  for (let i = 0; i <= NC; i++) {
    let r = radial[i], y = C.y;
    R[at(0, i)] = r;
    for (let k = 1; k <= NL; k++) {
      const t = k / NL;
      const half = side + (shoulder - side) * smooth(t, 0.3, 0.75);
      const s = 2 * i / NC - 1, psi = s * half, a = Math.PI + psi;
      const yk = C.y + (hemAt(Math.abs(s) * half / shoulder) - C.y) * t ** 0.85;
      const dy = y - yk;
      y = yk;
      const slip = 0.12 + 0.9 * (1 - smooth(yk, 0.99, 1.08));
      const body = low.at(a, yk);
      r = Math.max(body + bodyGap, r - slip * dy);
      const n = at(k, i);
      R[n] = r;
      floor[n] = body + 0.5 * bodyGap;
      Y[n] = yk;
      A[n] = a;
      PSI[n] = psi;
    }
  }
  // Cloth under tension: relax the radii toward their neighbours' mean,
  // never closer to the body than the floor, so lumps in what lies beneath
  // (hair, the bodice's edge, the shoulder blades) round off instead of
  // printing through as facets. Its weight settles it onto the shoulders and
  // the back (a light inward pull, strongest below the neck), so it lies on
  // them rather than bridging their hollows.
  const settle = new Float32Array(R.length);
  for (let n = 0; n < R.length; n++) settle[n] = 0.0001 + 0.0004 * (1 - smooth(Y[n], 1.04, 1.14));
  for (let pass = 0; pass < 120; pass++)
    for (let k = 1; k <= NL; k++)
      for (let i = 0; i <= NC; i++) {
        const up = R[at(k - 1, i)], down = R[at(Math.min(NL, k + 1), i)];
        const left = R[at(k, Math.max(0, i - 1))], right = R[at(k, Math.min(NC, i + 1))];
        const n = at(k, i);
        R[n] = Math.max(floor[n], 0.5 * R[n] + 0.125 * (up + down + left + right) - settle[n]);
      }
  for (let i = 0; i <= NC; i++)
    for (let k = 1; k <= NL; k++) {
      const n = at(k, i), psi = PSI[n], a = A[n], yk = Y[n];
      // Soft folds, broadening and deepening as the cloth falls; outward
      // only, so the valleys rest on the body and the crests stand off it.
      const fall = C.y - yk;
      const w = 5.5 * psi + 0.7 * Math.sin(2.3 * psi + 1.1) + 1.2 * fall;
      const crest = (0.5 + 0.5 * Math.sin(w)) ** 1.5 * smooth(fall, 0.05, 0.28);
      const r = R[n] + 0.013 * crest;
      // The hem rides up a little over each crest.
      const lift = 0.005 * crest * smooth(k / NL, 0.8, 1);
      outer.push(new T.Vector3(C.x + r * Math.sin(a), yk + lift, C.z + r * Math.cos(a)));
    }
  // outer[] holds the head rows row-major, then the hanging part column-major:
  // reorder the hanging part to rows.
  const rows = NH + 1 + NL;
  const grid: T.Vector3[] = outer.slice(0, (NH + 1) * (NC + 1));
  const hang = outer.slice((NH + 1) * (NC + 1));
  for (let k = 1; k <= NL; k++) for (let i = 0; i <= NC; i++) grid.push(hang[i * NL + k - 1]);

  const sheet = (points: T.Vector3[], flip: boolean) => {
    const pos = new Float32Array(points.length * 3);
    points.forEach((p, n) => pos.set([p.x, p.y, p.z], 3 * n));
    const idx: number[] = [];
    for (let k = 1; k < rows; k++)
      for (let i = 1; i <= NC; i++) {
        const a = row(k - 1) + i - 1, b = a + 1, c = row(k) + i - 1, d = c + 1;
        if (flip) idx.push(a, b, c, b, d, c);
        else idx.push(a, c, b, b, c, d);
      }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    // Where the sheet closes on itself (the crown, and the seam from the
    // crown to the brow) share one normal, so no crease shows.
    const n = g.getAttribute("normal");
    const weld = (ids: number[]) => {
      const m = new T.Vector3();
      for (const j of ids) m.add(v.fromBufferAttribute(n, j));
      m.normalize();
      for (const j of ids) n.setXYZ(j, m.x, m.y, m.z);
    };
    weld(Array.from({ length: NC + 1 }, (_, i) => i));
    phis.forEach((phi, k) => {
      if (k && span(phi) > Math.PI - 1e-3) weld([row(k), row(k) + NC]);
    });
    return g;
  };
  const shell = sheet(grid, false);
  // The lining: the same cloth a millimetre in, facing the body.
  const sn = shell.getAttribute("normal");
  const lining = sheet(grid.map((p, j) => p.clone().addScaledVector(v.fromBufferAttribute(sn, j), -0.0011)), true);
  // A rolled hem round the open edge: down one side of the face, along the
  // hem, and back up the other side to the brow.
  const mid = (k: number, i: number) => grid[row(k) + i].clone().addScaledVector(v.fromBufferAttribute(sn, row(k) + i), -0.00055);
  let open = 0;
  while (open < NH && span(phis[open + 1]) > Math.PI - 1e-3) open++;
  const edge: T.Vector3[] = [], edgeAt: number[] = [];
  const hemPoint = (k: number, i: number) => {
    edge.push(mid(k, i));
    edgeAt.push(row(k) + i);
  };
  for (let k = open; k < rows; k++) hemPoint(k, 0);
  for (let i = 1; i < NC; i++) hemPoint(rows - 1, i);
  for (let k = rows - 1; k > open; k--) hemPoint(k, NC);
  const hem = new T.TubeGeometry(new T.CatmullRomCurve3(edge, true, "centripetal"), edge.length * 2, 0.0015, 6, true);
  hem.deleteAttribute("uv");

  seatCrown(face, grid, faceToRoot.clone().invert());

  const fabric = white ? 0xf1e8d2 : 0x23232a;
  // Skin the cloth to whatever lies under it: each point takes the bones of
  // the nearby body and hair (the head, the torso, and over the shoulders a
  // share of the arm), eased across the cloth so no seam tears in a pose.
  const nb = bones.length;
  const share = transferWeights(scene, body, face, grid, toRoot, faceToRoot, head, nb);
  for (let k = 0; k < rows; k++)
    for (let i = 0; i <= NC; i++) {
      const n = row(k) + i, y = grid[n].y;
      let sum = 0;
      for (let b = 0; b < nb; b++) sum += share[n * nb + b];
      if (sum > 0) continue;
      // Nothing near (none expected): the head above the nape, the torso below.
      const h = smooth(y, Math.min(nape, headY) - 0.05, nape);
      share[n * nb + head] = h;
      share[n * nb + torso] = 1 - h;
    }
  for (let pass = 0; pass < 4; pass++) {
    const prev = share.slice();
    for (let k = 0; k < rows; k++)
      for (let i = 0; i <= NC; i++) {
        const n = row(k) + i;
        const near = [row(Math.max(0, k - 1)) + i, row(Math.min(rows - 1, k + 1)) + i, row(k) + Math.max(0, i - 1), row(k) + Math.min(NC, i + 1)];
        for (let b = 0; b < nb; b++)
          share[n * nb + b] = 0.5 * prev[n * nb + b] + 0.125 * near.reduce((s, m) => s + prev[m * nb + b], 0);
      }
  }
  const skinOf = (n: number) => {
    const list = Array.from({ length: nb }, (_, b) => [b, share[n * nb + b]]).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = list.reduce((s, [, w]) => s + w, 0) || 1;
    return { idx: list.map(([b]) => b), w: list.map(([, w]) => w / total) };
  };
  const skins = grid.map((_, n) => skinOf(n));
  // The hem tube takes the skin of the nearest point of the edge it rolls.
  const tp = hem.getAttribute("position");
  const hemSkin = Array.from({ length: tp.count }, (_, i) => {
    v.fromBufferAttribute(tp, i);
    let best = 0, d = Infinity;
    edge.forEach((e, j) => {
      const dd = e.distanceToSquared(v);
      if (dd < d) (d = dd), (best = j);
    });
    return skins[edgeAt[best]];
  });
  const parts = [shell, lining, hem].map((g, n) => {
    finishPlate(g, fabric);
    const p = g.getAttribute("position"), nn = g.getAttribute("normal");
    const c = new T.Color(fabric), rgb = new Float32Array(p.count * 3);
    const skin = new Uint16Array(p.count * 4), weight = new Float32Array(p.count * 4);
    for (let i = 0; i < p.count; i++) {
      const k = (0.79 + 0.21 * nn.getY(i)) * foldLight(g, i) * (n === 1 ? 0.88 : 1);
      rgb.set([c.r * k, c.g * k, c.b * k], 3 * i);
      const from = n < 2 ? skins[i] : hemSkin[i];
      skin.set(from.idx, 4 * i);
      weight.set(from.w, 4 * i);
    }
    g.setAttribute("color", new T.BufferAttribute(rgb, 3));
    g.setAttribute("skinIndex", new T.BufferAttribute(skin, 4));
    g.setAttribute("skinWeight", new T.BufferAttribute(weight, 4));
    return g;
  });
  const old = body.geometry;
  const merged = mergeGeometries([old, ...parts]);
  if (!merged) return;
  merged.userData = old.userData;
  body.geometry = merged;
  old.dispose();
  for (const g of parts) g.dispose();
}

/**
 * For each point of the cloth, the bones of the body and hair within a few
 * centimetres, weighted by nearness: a row of `nb` shares per point.
 */
function transferWeights(
  scene: T.Object3D,
  body: T.SkinnedMesh,
  face: T.Mesh,
  cloth: T.Vector3[],
  toRoot: T.Matrix4,
  faceToRoot: T.Matrix4,
  head: number,
  nb: number,
) {
  const cell = 0.02, reach = 0.035;
  const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  const grid = new Map<string, number[]>();
  // Donor records: x, y, z, then four bone/weight pairs.
  const donors: number[] = [];
  const v = new T.Vector3();
  const donate = (p: T.Vector3, idx: number[], w: number[]) => {
    const id = donors.length / 11;
    donors.push(p.x, p.y, p.z, idx[0], w[0], idx[1], w[1], idx[2], w[2], idx[3], w[3]);
    const k = key(p.x, p.y, p.z);
    const list = grid.get(k);
    if (list) list.push(id);
    else grid.set(k, [id]);
  };
  for (const m of [body, scene.getObjectByName("Skirt") as T.SkinnedMesh | undefined]) {
    if (!m?.isSkinnedMesh || !m.geometry.index) continue;
    const g = m.geometry, p = g.getAttribute("position"), si = g.getAttribute("skinIndex"), sw = g.getAttribute("skinWeight");
    const into = new T.Matrix4().multiplyMatrices(toRoot, m.matrixWorld);
    for (const i of new Set(Array.from(g.index.array))) {
      v.fromBufferAttribute(p, i).applyMatrix4(into);
      if (v.y < 0.7) continue;
      donate(v, [0, 1, 2, 3].map((c) => si.getComponent(i, c)), [0, 1, 2, 3].map((c) => sw.getComponent(i, c)));
    }
  }
  const fp = face.geometry.getAttribute("position");
  for (const i of new Set(Array.from(face.geometry.index!.array)))
    donate(v.fromBufferAttribute(fp, i).applyMatrix4(faceToRoot), [head, 0, 0, 0], [1, 0, 0, 0]);
  const share = new Float32Array(cloth.length * nb);
  cloth.forEach((p, n) => {
    const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell), cz = Math.floor(p.z / cell);
    for (let a = -2; a <= 2; a++)
      for (let b = -2; b <= 2; b++)
        for (let c = -2; c <= 2; c++) {
          const list = grid.get(`${cx + a},${cy + b},${cz + c}`);
          if (!list) continue;
          for (const id of list) {
            const o = id * 11;
            const d = Math.hypot(donors[o] - p.x, donors[o + 1] - p.y, donors[o + 2] - p.z);
            if (d >= reach) continue;
            const f = (1 - d / reach) ** 2;
            for (let j = 0; j < 4; j++) {
              const w = donors[o + 4 + 2 * j];
              if (w) share[n * nb + donors[o + 3 + 2 * j]] += f * w;
            }
          }
        }
    let sum = 0;
    for (let b = 0; b < nb; b++) sum += share[n * nb + b];
    if (sum) for (let b = 0; b < nb; b++) share[n * nb + b] /= sum;
  });
  return share;
}

/**
 * Widen the crown (portraits neckline) where it meets the veil, so its band
 * sits on the cloth all round instead of sinking into it. The circlet is an
 * ellipse in the portrait's frame: half widths 0.098 and 0.119, centred
 * 0.002 back, its lower edge at h(a); its inner face is at 0.914 of that.
 */
function seatCrown(face: T.Mesh, veil: T.Vector3[], toFace: T.Matrix4) {
  const crown = face.getObjectByName("Crown") as T.Mesh | undefined;
  if (!crown) return;
  const bins = 48, need = new Float32Array(bins);
  const angle = (x: number, z: number) => Math.atan2(x / 0.098, (z + 0.002) / 0.119);
  const bin = (a: number) => ((Math.round((a / (2 * Math.PI)) * bins) % bins) + bins) % bins;
  const v = new T.Vector3();
  for (const p of veil) {
    v.copy(p).applyMatrix4(toFace);
    const a = angle(v.x, v.z), front = Math.max(0, Math.cos(a));
    const h = 0.188 + 0.009 * Math.cos(a) - 0.018 * front ** 10;
    if (v.y < h - 0.006 || v.y > h + 0.05) continue;
    const k = bin(a);
    need[k] = Math.max(need[k], Math.hypot(v.x / 0.098, (v.z + 0.002) / 0.119));
  }
  // Fill gaps and ease the outline: no corner where one bin stands proud.
  const wide = need.map((_, k) => Math.max(need[(k + bins - 1) % bins], need[k], need[(k + 1) % bins]));
  const ease = wide.map((_, k) => (wide[(k + bins - 1) % bins] + 2 * wide[k] + wide[(k + 1) % bins]) / 4);
  const scaleAt = (a: number) => {
    const f = ((a / (2 * Math.PI)) * bins + bins) % bins, k = Math.floor(f), t = f - k;
    const n = ease[k] * (1 - t) + ease[(k + 1) % bins] * t;
    return Math.max(1, (n + 0.02) / 0.914);
  };
  const p = crown.geometry.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), s = scaleAt(angle(x, z));
    p.setXYZ(i, x * s, p.getY(i), (z + 0.002) * s - 0.002);
  }
  p.needsUpdate = true;
  crown.geometry.computeVertexNormals();
  crown.geometry.computeBoundingSphere();
  const jewel = face.getObjectByName("CrownJewel");
  if (jewel) jewel.position.z = (jewel.position.z + 0.002) * scaleAt(0) - 0.002;
}

/**
 * The outermost radius seen along each direction of a (wrapped angle,
 * second coordinate) grid: a max over the points that land in each cell.
 */
class Envelope {
  readonly data: Float32Array;
  constructor(
    readonly nA: number,
    readonly nB: number,
    readonly b0: number,
    readonly b1: number,
  ) {
    this.data = new Float32Array(nA * nB);
  }
  private cell(a: number, b: number): [number, number] {
    const u = ((a / (2 * Math.PI)) % 1 + 1) % 1;
    return [u * this.nA, ((b - this.b0) / (this.b1 - this.b0)) * (this.nB - 1)];
  }
  put(a: number, b: number, r: number) {
    const [fa, fb] = this.cell(a, b);
    const i = Math.round(fa) % this.nA, j = Math.round(fb);
    if (j < 0 || j >= this.nB) return;
    const k = j * this.nA + i;
    if (r > this.data[k]) this.data[k] = r;
  }
  /**
   * Fill empty cells from their row, then dilate by `reach` cells and blur
   * within the same reach: the smoothed surface still clears every point.
   */
  settle(reach: number) {
    const { nA, nB } = this;
    // Empty cells take the largest of their filled neighbours, ring by ring.
    for (let pass = 0; pass < 8; pass++) {
      const d = this.data.slice();
      let empty = 0;
      for (let j = 0; j < nB; j++)
        for (let i = 0; i < nA; i++) {
          if (d[j * nA + i]) continue;
          let m = 0;
          for (let dj = -1; dj <= 1; dj++)
            for (let di = -1; di <= 1; di++) {
              const jj = j + dj;
              if (jj >= 0 && jj < nB) m = Math.max(m, d[jj * nA + ((i + di + nA) % nA)]);
            }
          this.data[j * nA + i] = m;
          if (!m) empty++;
        }
      if (!empty) break;
    }
    const pass = (combine: (vals: number[]) => number, d: Float32Array) => {
      const out = new Float32Array(d.length);
      for (let j = 0; j < nB; j++)
        for (let i = 0; i < nA; i++) {
          const vals: number[] = [];
          for (let dj = -reach; dj <= reach; dj++) {
            const jj = j + dj;
            if (jj < 0 || jj >= nB) continue;
            for (let di = -reach; di <= reach; di++) vals.push(d[jj * nA + ((i + di + nA) % nA)]);
          }
          out[j * nA + i] = combine(vals);
        }
      return out;
    };
    const dilated = pass((vals) => Math.max(...vals), this.data);
    this.data.set(pass((vals) => vals.reduce((s, x) => s + x, 0) / vals.length, dilated));
  }
  /** Rows near b0 converge on a pole: give them one radius. */
  pole(rows = 3) {
    const { nA, data } = this;
    let m = 0;
    for (let i = 0; i < nA; i++) m = Math.max(m, data[i]);
    for (let j = 0; j < rows; j++) {
      const t = j / rows;
      let rowMax = 0;
      for (let i = 0; i < nA; i++) rowMax = Math.max(rowMax, data[j * nA + i]);
      for (let i = 0; i < nA; i++) {
        const k = j * nA + i;
        data[k] = Math.max(data[k], (1 - t) * Math.max(m, rowMax) + t * data[k]);
      }
    }
  }
  /** Bilinear lookup. */
  at(a: number, b: number) {
    const [fa, fb] = this.cell(a, b);
    const j = T.MathUtils.clamp(fb, 0, this.nB - 1.0001);
    const i0 = Math.floor(fa), j0 = Math.floor(j), ta = fa - i0, tb = j - j0;
    const { nA, data } = this;
    const get = (i: number, jj: number) => data[jj * nA + (((i % nA) + nA) % nA)];
    return (
      (get(i0, j0) * (1 - ta) + get(i0 + 1, j0) * ta) * (1 - tb) +
      (get(i0, j0 + 1) * (1 - ta) + get(i0 + 1, j0 + 1) * ta) * tb
    );
  }
}
