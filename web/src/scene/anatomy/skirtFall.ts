import * as T from "three";

/**
 * The Templar queen's gown when she falls: a "fallen" morph target on her
 * skirt (portraits ladySkirt), which the death clip turns up as she goes
 * down (armyFigures).
 *
 * Standing, the gown is a round tube of heavy wool around her legs. Lying on
 * her back that tube would keep its round shape, its hem gaping open at her
 * feet; real cloth slumps. The morph flattens the skirt below the hips onto
 * the legs: front and back (up and down once she lies on her back) close in
 * on the legs, a few millimetres off them, and where there is no leg inside
 * the two layers meet, while the width eases out a little, so the hem lies
 * as a flat double layer over her shins instead of an open ring.
 *
 * It is a relative morph built in bind space after every shape pass, so it
 * follows the finished gown and costs nothing until the clip turns it up.
 */
export const FALLEN = "fallen";

export function skirtFall(scene: T.Object3D) {
  const body = scene.getObjectByName("Livery") as T.SkinnedMesh | undefined;
  const skirt = scene.getObjectByName("Skirt") as T.SkinnedMesh | undefined;
  if (!body?.isSkinnedMesh || !skirt?.isSkinnedMesh) return;
  const bones = body.skeleton.bones;
  const torso = bones.findIndex((b) => b.name === "Torso");
  if (torso < 0) return;
  const smooth = T.MathUtils.smoothstep;
  // The waist's height at bind, from the torso bone's bind matrix.
  const waist = new T.Matrix4().copy(body.skeleton.boneInverses[torso]).invert().elements[13];
  const legBone = new Set(bones.flatMap((b, i) => (/^(Boot|Knee|Foot)/.test(b.name) ? [i] : [])));

  // Envelopes on a grid of height (rows) and width (columns): the legs'
  // front and back, and the gown's own front and back.
  const NY = 72, NX = 64, Y1 = waist, X0 = -0.32, X1 = 0.32;
  const row = (y: number) => T.MathUtils.clamp(Math.floor((y / Y1) * NY), 0, NY - 1);
  const col = (x: number) => T.MathUtils.clamp(Math.floor(((x - X0) / (X1 - X0)) * NX), 0, NX - 1);
  const grid = () => ({ hi: new Float32Array(NY * NX).fill(-Infinity), lo: new Float32Array(NY * NX).fill(Infinity) });
  const legs = grid(), gown = grid();
  const v = new T.Vector3();
  const add = (g: ReturnType<typeof grid>, p: T.Vector3) => {
    if (p.y < 0 || p.y >= Y1) return;
    const k = row(p.y) * NX + col(p.x);
    g.hi[k] = Math.max(g.hi[k], p.z);
    g.lo[k] = Math.min(g.lo[k], p.z);
  };
  // Her legs: the body's and the greaves' (dress "plate") vertices that ride
  // a thigh, shin or foot.
  scene.traverse((o) => {
    const m = o as T.SkinnedMesh;
    if (!m.isSkinnedMesh || m === skirt || m.skeleton !== body.skeleton) return;
    const p = m.geometry.getAttribute("position"),
      si = m.geometry.getAttribute("skinIndex"),
      sw = m.geometry.getAttribute("skinWeight");
    if (!si || !sw) return;
    for (let i = 0; i < p.count; i++) {
      let best = 0, w = -1;
      for (let c = 0; c < 4; c++) if (sw.getComponent(i, c) > w) (w = sw.getComponent(i, c)), (best = si.getComponent(i, c));
      if (!legBone.has(best)) continue;
      add(legs, v.fromBufferAttribute(p, i).applyMatrix4(m.bindMatrix));
    }
  });
  const sp = skirt.geometry.getAttribute("position");
  for (let i = 0; i < sp.count; i++) add(gown, v.fromBufferAttribute(sp, i).applyMatrix4(skirt.bindMatrix));
  // Cloth drapes a little past each leg: widen the legs' envelope sideways,
  // then soften both in height.
  const spread = (g: ReturnType<typeof grid>, reach: number) => {
    const hi = g.hi.slice(), lo = g.lo.slice();
    for (let r = 0; r < NY; r++)
      for (let c = 0; c < NX; c++)
        for (let d = -reach; d <= reach; d++) {
          const cc = c + d;
          if (cc < 0 || cc >= NX) continue;
          const k = r * NX + c, n = r * NX + cc;
          hi[k] = Math.max(hi[k], g.hi[n]);
          lo[k] = Math.min(lo[k], g.lo[n]);
        }
    for (let pass = 0; pass < 2; pass++)
      for (let r = 0; r < NY; r++)
        for (let c = 0; c < NX; c++) {
          const k = r * NX + c;
          for (const n of [k - NX, k + NX]) {
            if (n < 0 || n >= NY * NX) continue;
            hi[k] = Math.max(hi[k], hi[n]);
            lo[k] = Math.min(lo[k], lo[n]);
          }
        }
    g.hi.set(hi);
    g.lo.set(lo);
  };
  spread(legs, 2);
  spread(gown, 1);
  // The legs' middle at each height: the plane the two layers close on.
  const mid = new Float32Array(NY).fill(NaN);
  for (let r = 0; r < NY; r++) {
    let s = 0, n = 0;
    for (let c = 0; c < NX; c++) {
      const k = r * NX + c;
      if (legs.hi[k] > -Infinity) (s += 0.5 * (legs.hi[k] + legs.lo[k])), n++;
    }
    if (n) mid[r] = s / n;
  }
  for (let r = 1; r < NY; r++) if (Number.isNaN(mid[r])) mid[r] = mid[r - 1];
  for (let r = NY - 2; r >= 0; r--) if (Number.isNaN(mid[r])) mid[r] = mid[r + 1];
  if (Number.isNaN(mid[0])) mid.fill(0.03);

  // Continuous fields over the grid, so neighbouring layers (shell, lining,
  // kirtle) always move alike: each face's outer surface now (shell) and
  // where it comes to rest (outer: a gap off the legs, or just off the
  // middle where no leg is inside), front and back.
  const gap = 0.016, sep = 0.02;
  const field = () => new Float32Array(NY * NX);
  const shellF = field(), shellB = field(), outerF = field(), outerB = field(), midF = field();
  for (let r = 0; r < NY; r++)
    for (let c = 0; c < NX; c++) {
      const k = r * NX + c, m = mid[r];
      const sf = Number.isFinite(gown.hi[k]) ? Math.max(gown.hi[k], m + sep) : m + sep;
      const sb = Number.isFinite(gown.lo[k]) ? Math.min(gown.lo[k], m - sep) : m - sep;
      const tf = Number.isFinite(legs.hi[k]) ? Math.max(legs.hi[k] + gap, m + sep) : m + sep;
      const tb = Number.isFinite(legs.lo[k]) ? Math.min(legs.lo[k] - gap, m - sep) : m - sep;
      shellF[k] = sf;
      shellB[k] = sb;
      outerF[k] = Math.min(sf, tf);
      outerB[k] = Math.max(sb, tb);
      midF[k] = m;
    }
  const blur = (f: Float32Array, passes: number) => {
    for (let pass = 0; pass < passes; pass++) {
      const g = f.slice();
      for (let r = 0; r < NY; r++)
        for (let c = 0; c < NX; c++) {
          let s = 0, n = 0;
          for (let dr = -1; dr <= 1; dr++)
            for (let dc = -1; dc <= 1; dc++) {
              const rr = r + dr, cc = c + dc;
              if (rr < 0 || rr >= NY || cc < 0 || cc >= NX) continue;
              (s += g[rr * NX + cc]), n++;
            }
          f[r * NX + c] = s / n;
        }
    }
  };
  for (const f of [shellF, shellB, outerF, outerB, midF]) blur(f, 3);
  // Bilinear lookup between bin centres.
  const at = (f: Float32Array, x: number, y: number) => {
    const fy = T.MathUtils.clamp((y / Y1) * NY - 0.5, 0, NY - 1), fx = T.MathUtils.clamp(((x - X0) / (X1 - X0)) * NX - 0.5, 0, NX - 1);
    const r0 = Math.floor(fy), c0 = Math.floor(fx), r1 = Math.min(r0 + 1, NY - 1), c1 = Math.min(c0 + 1, NX - 1);
    const ty = fy - r0, tx = fx - c0;
    const a = f[r0 * NX + c0] * (1 - tx) + f[r0 * NX + c1] * tx, b = f[r1 * NX + c0] * (1 - tx) + f[r1 * NX + c1] * tx;
    return a * (1 - ty) + b * ty;
  };

  const delta = new Float32Array(sp.count * 3);
  const into = new T.Matrix3().setFromMatrix4(skirt.bindMatrixInverse);
  const d = new T.Vector3();
  for (let i = 0; i < sp.count; i++) {
    v.fromBufferAttribute(sp, i).applyMatrix4(skirt.bindMatrix);
    // Only from the thighs down, where the cloth rides the legs: the waist
    // and the seat keep their shape.
    const m = 1 - smooth(v.y / waist, 0.4, 0.75);
    if (m <= 0 || v.y < 0) continue;
    const c = at(midF, v.x, v.y);
    const front = v.z >= c;
    const shell = at(front ? shellF : shellB, v.x, v.y), outer = at(front ? outerF : outerB, v.x, v.y);
    const span = shell - c;
    if (Math.abs(span) < 1e-4) continue;
    // The outer face comes to rest; what lies under it (the lining, the
    // kirtle behind the slit, the fold valleys) keeps at least half its depth
    // under that face, easing into the room left above the middle, so deeper
    // stays deeper and nothing crosses the middle.
    const k2 = T.MathUtils.clamp((outer - c) / span, 0.04, 1);
    const room = Math.max(1e-3, Math.abs(outer - c) - 0.3 * sep);
    // (A fold's crest standing out past the smoothed face stays out past it.)
    const depth = (shell - v.z) * Math.sign(span) * Math.max(k2, 0.5);
    const z = outer - Math.sign(span) * (depth > 0 ? room * (1 - Math.exp(-depth / room)) : depth);
    d.set(v.x * 0.22, 0, z - v.z).multiplyScalar(m).applyMatrix3(into);
    delta.set([d.x, d.y, d.z], 3 * i);
  }
  const morph = new T.BufferAttribute(delta, 3);
  morph.name = FALLEN;
  // Normals for the flattened shape, as a relative morph too.
  const flat = skirt.geometry.clone();
  const fp = flat.getAttribute("position");
  for (let i = 0; i < fp.count; i++) fp.setXYZ(i, fp.getX(i) + delta[3 * i], fp.getY(i) + delta[3 * i + 1], fp.getZ(i) + delta[3 * i + 2]);
  flat.computeVertexNormals();
  const n0 = skirt.geometry.getAttribute("normal"), n1 = flat.getAttribute("normal");
  const dn = new Float32Array(n0.count * 3);
  for (let i = 0; i < n0.count; i++)
    dn.set([n1.getX(i) - n0.getX(i), n1.getY(i) - n0.getY(i), n1.getZ(i) - n0.getZ(i)], 3 * i);
  flat.dispose();
  const normals = new T.BufferAttribute(dn, 3);
  normals.name = FALLEN;
  skirt.geometry.morphAttributes.position = [morph];
  skirt.geometry.morphAttributes.normal = [normals];
  skirt.geometry.morphTargetsRelative = true;
  skirt.updateMorphTargets();
}
