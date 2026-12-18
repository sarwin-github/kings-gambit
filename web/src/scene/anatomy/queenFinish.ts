import * as T from "three";

const smooth = T.MathUtils.smoothstep;
const clamp = T.MathUtils.clamp;
const LUM = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Smooth 3D value noise in [0, 1]. */
function noise(x: number, y: number, z: number) {
  const h = (i: number, j: number, k: number) => {
    const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const u = (t: number) => t * t * (3 - 2 * t);
  const fx = u(x - xi), fy = u(y - yi), fz = u(z - zi);
  const L = T.MathUtils.lerp;
  const a = L(L(h(xi, yi, zi), h(xi + 1, yi, zi), fx), L(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), fx), fy);
  const b = L(L(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), fx), L(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), fx), fy);
  return L(a, b, fz);
}
const fbm = (x: number, y: number, z: number) => 0.55 * noise(x, y, z) + 0.3 * noise(2.1 * x, 2.1 * y, 2.1 * z) + 0.15 * noise(4.3 * x, 4.3 * y, 4.3 * z);

/**
 * The Templar queen's last pass, after gradeTemplars: light and dye baked
 * into her vertex colours (they survive pieces.ts's material clones, where a
 * shader patch would not).
 *
 * - Cavity: the hollows of folds, creases and seams darken, their crests
 *   lift a little, so the gown's drape and the bodice's wrinkles read.
 * - Occlusion: surfaces turned to the floor (under the bust, the belly's
 *   underside, below the belt, the undersides of folds) and a contact shadow
 *   above and below the belt.
 * - Dye: the gown's terracotta becomes a deep madder red with a slow wool
 *   mottle; the velvet reads in the contrast between crest and hollow.
 * - Skin: fine grain and pores, a faint fleck, a tone a little less orange
 *   and rosier (nearer her face), warmer knuckles and elbows; shadow where
 *   skin meets skin or cloth (the armpits and inner arms, the bodice's top
 *   edge, the hollows above the collarbones, under the jaw) and creases
 *   (the elbows' inner folds and the neck's faint rings).
 * - Head: her portrait gets the same shadow under the jaw and in its
 *   hollows, baked into vertex colours over its painted map.
 */
export function queenFinish(scene: T.Object3D, white: boolean) {
  scene.updateMatrixWorld(true);
  const toRoot = new T.Matrix4().copy(scene.matrixWorld).invert();
  const meshes: T.SkinnedMesh[] = [];
  scene.traverse((o) => {
    if ((o.name === "Skirt" || o.name === "Livery") && (o as T.SkinnedMesh).isSkinnedMesh) meshes.push(o as T.SkinnedMesh);
  });
  const skirt = meshes.find((m) => m.name === "Skirt");
  if (!skirt) return;

  // The belt: the dark, unsaturated band of the skirt mesh at the waist.
  let beltLo = Infinity, beltHi = -Infinity;
  {
    const into = new T.Matrix4().copy(skirt.matrixWorld).premultiply(toRoot);
    const p = skirt.geometry.getAttribute("position"), c = skirt.geometry.getAttribute("color");
    const v = new T.Vector3();
    const ys: number[] = [];
    for (let i = 0; i < p.count; i++) {
      const r = c.getX(i), g = c.getY(i), b = c.getZ(i);
      if (LUM(r, g, b) > 0.09 || r > 2.2 * g) continue;
      v.fromBufferAttribute(p, i).applyMatrix4(into);
      if (v.y > 0.6 && v.y < 0.95) ys.push(v.y);
    }
    ys.sort((a, b) => a - b);
    if (ys.length > 20) {
      beltLo = ys[Math.floor(0.05 * ys.length)];
      beltHi = ys[Math.floor(0.95 * ys.length)];
      // A strap end hangs below the belt: keep only the band itself.
      beltLo = Math.max(beltLo, beltHi - 0.07);
    }
  }

  // Per unit of the old red: a deeper, cooler madder (the terracotta read
  // as clay, not wool).
  const dye = white ? [0.88, 0.12, 0.075] : [0.8, 0.11, 0.08];

  for (const mesh of meshes) {
    const geo = mesh.geometry;
    const p = geo.getAttribute("position"), n = geo.getAttribute("normal"), c = geo.getAttribute("color");
    const si = geo.getAttribute("skinIndex"), sw = geo.getAttribute("skinWeight");
    if (!p || !n || !c || !geo.index) continue;
    const into = new T.Matrix4().copy(mesh.matrixWorld).premultiply(toRoot);
    const turn = new T.Matrix3().getNormalMatrix(into);
    const count = p.count;
    const P = new Float32Array(3 * count), N = new Float32Array(3 * count);
    const v = new T.Vector3();
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(into);
      P.set([v.x, v.y, v.z], 3 * i);
      v.fromBufferAttribute(n, i).applyMatrix3(turn).normalize();
      N.set([v.x, v.y, v.z], 3 * i);
    }
    // Weld split vertices (UV seams) so the cavity runs across them.
    const weld = new Int32Array(count);
    {
      const keys = new Map<string, number>();
      for (let i = 0; i < count; i++) {
        const k = `${Math.round(P[3 * i] * 4000)},${Math.round(P[3 * i + 1] * 4000)},${Math.round(P[3 * i + 2] * 4000)}`;
        const at = keys.get(k);
        if (at === undefined) keys.set(k, (weld[i] = i));
        else weld[i] = at;
      }
    }
    // Cavity: how far a vertex sits behind the mean of its neighbours, along
    // its normal, relative to the edge length (positive in a hollow).
    const sum = new Float32Array(3 * count), deg = new Float32Array(count), len = new Float32Array(count);
    const idx = geo.index.array;
    for (let t = 0; t < idx.length; t += 3) {
      for (let e = 0; e < 3; e++) {
        const a = weld[idx[t + e]], b = weld[idx[t + ((e + 1) % 3)]];
        if (a === b) continue;
        const d = Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);
        for (const [x, y] of [[a, b], [b, a]]) {
          sum[3 * x] += P[3 * y];
          sum[3 * x + 1] += P[3 * y + 1];
          sum[3 * x + 2] += P[3 * y + 2];
          deg[x]++;
          len[x] += d;
        }
      }
    }
    let cav = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const w = weld[i];
      if (!deg[w]) continue;
      const k = 1 / deg[w];
      const dx = sum[3 * w] * k - P[3 * w], dy = sum[3 * w + 1] * k - P[3 * w + 1], dz = sum[3 * w + 2] * k - P[3 * w + 2];
      cav[i] = (dx * N[3 * i] + dy * N[3 * i + 1] + dz * N[3 * i + 2]) / Math.max(1e-4, len[w] * k);
    }
    // Soften it over the neighbourhood, twice: the light falls into a fold,
    // not onto single vertices.
    for (let pass = 0; pass < 2; pass++) {
      const acc = new Float32Array(count), cnt = new Float32Array(count);
      for (let i = 0; i < count; i++) (acc[weld[i]] += cav[i]), cnt[weld[i]]++;
      const node = new Float32Array(count);
      for (let i = 0; i < count; i++) if (cnt[i]) node[i] = acc[i] / cnt[i];
      const next = new Float32Array(count), nn = new Float32Array(count);
      for (let t = 0; t < idx.length; t += 3)
        for (let e = 0; e < 3; e++) {
          const a = weld[idx[t + e]], b = weld[idx[t + ((e + 1) % 3)]];
          next[a] += node[b];
          nn[a]++;
          next[b] += node[a];
          nn[b]++;
        }
      cav = Float32Array.from(cav, (_, i) => {
        const w = weld[i];
        return nn[w] ? 0.5 * node[w] + (0.5 * next[w]) / nn[w] : cav[i];
      });
    }

    const bones = mesh.skeleton.bones;
    const joint = (name: string) => {
      const b = scene.getObjectByName(name);
      return b ? new T.Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(toRoot) : null;
    };
    const head = joint("Head"), torso = joint("Torso");
    const cx = torso?.x ?? 0, cz0 = (torso?.z ?? 0) + 0.04;
    // Each arm's elbow, the axis through it and the side its fold opens to.
    const elbows = (["L", "R"] as const).flatMap((sd) => {
      const sh = joint("Arm" + sd), el = joint("Elbow" + sd), wr = joint("Wrist" + sd);
      if (!sh || !el || !wr) return [];
      const up = sh.clone().sub(el).normalize(), down = wr.clone().sub(el).normalize();
      const fold = up.clone().add(down);
      // A nearly straight arm still folds to the front.
      if (fold.length() < 0.25) fold.set(0, 0, 1);
      return [{ el, axis: down.clone().sub(up).normalize(), fold: fold.normalize(), shoulderY: sh.y }];
    });
    const shoulderY = elbows.length ? Math.max(...elbows.map((e) => e.shoulderY)) : 1;
    // The bodice's top edge, per 2 cm across, front and back.
    const edge = new Map<number, number>();
    for (let i = 0; i < count; i++) {
      const r = c.getX(i), g = c.getY(i), b = c.getZ(i), y = P[3 * i + 1];
      if (!(r > 3.2 * g && r > 6 * b && r > 0.02) || y < shoulderY - 0.25) continue;
      const key = Math.round((P[3 * i] - cx) / 0.02) * 2 + (P[3 * i + 2] > cz0 ? 1 : 0);
      edge.set(key, Math.max(edge.get(key) ?? -1, y));
    }
    // The chest's bare skin was lofted in rows that left faint ripples in
    // its normals, lit as horizontal ribs: smooth the normals of that skin
    // (not the arms, not cloth) over its neighbours a few times.
    {
      const chest = new Uint8Array(count);
      for (let i = 0; i < count; i++) {
        const r = c.getX(i), g = c.getY(i), b = c.getZ(i);
        const isSkin = !(r > 3.2 * g && r > 6 * b) && r > 1.75 * g && r < 3.05 * g && r > 2.2 * b && r > 0.04;
        if (!isSkin || P[3 * i + 1] < shoulderY - 0.25) continue;
        let top = 0, wt = -1;
        for (let j = 0; j < 4; j++) if (sw.getComponent(i, j) > wt) (wt = sw.getComponent(i, j)), (top = si.getComponent(i, j));
        if (!/^(Arm|Elbow|Wrist|Hand|Finger|Thumb)/.test(bones[top]?.name ?? "")) chest[i] = 1;
      }
      const back = new T.Matrix3().copy(turn).invert();
      for (let pass = 0; pass < 6; pass++) {
        const acc = new Float32Array(3 * count);
        for (let t = 0; t < idx.length; t += 3)
          for (let e = 0; e < 3; e++) {
            const a = idx[t + e], b = idx[t + ((e + 1) % 3)];
            if (!chest[a] || !chest[b]) continue;
            for (const [x, y] of [[a, b], [b, a]]) {
              acc[3 * x] += N[3 * y];
              acc[3 * x + 1] += N[3 * y + 1];
              acc[3 * x + 2] += N[3 * y + 2];
            }
          }
        for (let i = 0; i < count; i++) {
          if (!chest[i]) continue;
          const x = N[3 * i] + 0.5 * acc[3 * i], y = N[3 * i + 1] + 0.5 * acc[3 * i + 1], z = N[3 * i + 2] + 0.5 * acc[3 * i + 2];
          const l = Math.hypot(x, y, z) || 1;
          N[3 * i] = x / l;
          N[3 * i + 1] = y / l;
          N[3 * i + 2] = z / l;
        }
      }
      // The earlier bakes (bakeEdges, bakeOcclusion) read the same rows as
      // hollows and wrote them into the colour as stripes: blur them out.
      for (let pass = 0; pass < 8; pass++) {
        const acc = new Float32Array(3 * count), cnt = new Float32Array(count);
        for (let t = 0; t < idx.length; t += 3)
          for (let e = 0; e < 3; e++) {
            const a = idx[t + e], b = idx[t + ((e + 1) % 3)];
            if (!chest[a] || !chest[b]) continue;
            for (const [x, y] of [[a, b], [b, a]]) {
              acc[3 * x] += c.getX(y);
              acc[3 * x + 1] += c.getY(y);
              acc[3 * x + 2] += c.getZ(y);
              cnt[x]++;
            }
          }
        for (let i = 0; i < count; i++)
          if (chest[i] && cnt[i])
            c.setXYZ(i, 0.4 * c.getX(i) + (0.6 * acc[3 * i]) / cnt[i], 0.4 * c.getY(i) + (0.6 * acc[3 * i + 1]) / cnt[i], 0.4 * c.getZ(i) + (0.6 * acc[3 * i + 2]) / cnt[i]);
      }
      const nv = new T.Vector3();
      for (let i = 0; i < count; i++) {
        if (!chest[i]) continue;
        nv.set(N[3 * i], N[3 * i + 1], N[3 * i + 2]).applyMatrix3(back).normalize();
        n.setXYZ(i, nv.x, nv.y, nv.z);
      }
      n.needsUpdate = true;
    }
    for (let i = 0; i < count; i++) {
      let r = c.getX(i), g = c.getY(i), b = c.getZ(i);
      const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2], ny = N[3 * i + 1];
      const l = LUM(r, g, b);
      // Linear colours: the gown's madder runs four times as red as green,
      // her skin (LADY_SKIN) about two and a half.
      const red = r > 3.2 * g && r > 6 * b && r > 0.02;
      const skin = !red && r > 1.75 * g && r < 3.05 * g && r > 2.2 * b && r > 0.04;
      const linen = !red && !skin && l > 0.3 && Math.abs(r - b) < 0.12 * l + 0.02;
      // Its main bone, for the joints' warmth.
      let top = 0, wt = -1;
      for (let j = 0; j < 4; j++) if (sw.getComponent(i, j) > wt) (wt = sw.getComponent(i, j)), (top = si.getComponent(i, j));
      const bone = bones[top]?.name ?? "";

      if (red) {
        // Madder in heavy wool: the old value kept, the hue deepened, with a
        // slow mottle of uneven dyeing.
        const k = r * (0.9 + 0.2 * fbm(9 * x, 9 * y, 9 * z));
        r = dye[0] * k;
        g = dye[1] * k;
        b = dye[2] * k;
      } else if (skin) {
        // Uneven, living skin: blotches of warmth and a fainter cool mottle.
        const blush = fbm(23 * x + 3, 23 * y, 23 * z);
        r *= 0.97 + 0.07 * blush;
        g *= 0.98 + 0.03 * blush;
        b *= 1.0 - 0.03 * blush;
        // Grain and pores, and a faint fleck of darker pigment.
        const pore = noise(260 * x, 260 * y, 260 * z) - 0.5;
        const fleck = smooth(noise(70 * x + 7, 70 * y, 70 * z), 0.74, 0.92);
        r *= 1 + 0.06 * pore - 0.05 * fleck;
        g *= 1 + 0.06 * pore - 0.08 * fleck;
        b *= 1 + 0.06 * pore - 0.1 * fleck;
        // A little less orange, rosier, at the same value: nearer her face.
        {
          const l0 = LUM(r, g, b);
          g *= 1.05;
          b *= 1.13;
          const s = l0 / Math.max(1e-4, LUM(r, g, b));
          r *= s;
          g *= s;
          b *= s;
        }
        // Warmer, ruddier knuckles and elbows.
        if (/^(Wrist|Hand|Finger|Thumb|Elbow)/.test(bone)) {
          const warm = /^Elbow/.test(bone) ? 0.5 : 1;
          r *= 1 + 0.05 * warm;
          g *= 1 - 0.02 * warm;
          b *= 1 - 0.04 * warm;
        }
      }

      // Cavity and crest, scaled for cloth and gentler on skin.
      const cv = cav[i];
      // On skin, the arms' and hands' hollows in full; the chest's loft leaves
      // faint ripples in its rows, which a full cavity would draw as ribs.
      const limb = /^(Arm|Elbow|Wrist|Hand|Finger|Thumb)/.test(bone);
      const amount = red ? 1 : skin ? (limb ? 0.85 : 0.2) : linen ? 0.7 : 0.8;
      let k = 1 - amount * 0.55 * smooth(cv, 0.004, 0.06) + amount * 0.1 * smooth(-cv, 0.004, 0.05);
      // Turned to the floor: the hollow under the bust, the folds' undersides.
      if (red || linen) k *= 1 - 0.28 * smooth(-ny, 0.05, 0.75);
      else if (skin) k *= 1 - 0.22 * smooth(-ny, 0.1, 0.8);
      if (skin) {
        const nx = N[3 * i], nz = N[3 * i + 2];
        const side = Math.sign(x - cx), ax = Math.abs(x - cx);
        // The armpit and the inner arm turned to the body, near the shoulder.
        if (/^(Arm|Elbow)/.test(bone)) {
          const inward = -side * nx;
          k *= 1 - 0.26 * smooth(inward, 0.1, 0.75) * (1 - smooth(ax, 0.14, 0.22)) * smooth(y, shoulderY - 0.22, shoulderY - 0.06);
        } else if (y > shoulderY - 0.16 && y < shoulderY + 0.02) {
          // The chest's side under the arm, turned to it.
          k *= 1 - 0.18 * smooth(side * nx, 0.3, 0.85) * smooth(ax, 0.08, 0.12);
        }
        // Contact shadow along the bodice's top edge.
        const top = edge.get(Math.round((x - cx) / 0.02) * 2 + (z > cz0 ? 1 : 0));
        if (top !== undefined && y > top - 0.004) k *= 1 - 0.24 * (1 - smooth(y - top, 0, 0.028));
        // The hollows above the collarbones, and a soft lift along the bone.
        if (z > cz0) {
          const hollow = Math.exp(-(((ax - 0.06) / 0.022) ** 2) - ((y - (shoulderY + 0.03)) / 0.014) ** 2);
          const ridge = Math.exp(-(((y - (shoulderY + 0.012 + 0.05 * Math.max(0, 0.1 - ax))) / 0.006) ** 2)) * (1 - smooth(ax, 0.1, 0.13));
          k *= (1 - 0.14 * hollow) * (1 + 0.05 * ridge);
        }
        // Under the jaw, and the neck's two faint rings.
        if (head && ax < 0.06) {
          const jaw = Math.exp(-(((y - (head.y - 0.02)) / 0.018) ** 2));
          const ring = Math.max(Math.exp(-(((y - (head.y - 0.048)) / 0.0018) ** 2)), 0.7 * Math.exp(-(((y - (head.y - 0.066)) / 0.0018) ** 2)));
          k *= (1 - 0.18 * jaw * smooth(-ny, -0.2, 0.5)) * (1 - 0.1 * ring * smooth(nz, 0, 0.6));
        }
        // The elbow: a soft fold with fine creases inside it, crinkles over the point.
        for (const e of elbows) {
          const dx = x - e.el.x, dy = y - e.el.y, dz = z - e.el.z;
          const near = 1 - smooth(Math.hypot(dx, dy, dz), 0.025, 0.055);
          if (near <= 0) continue;
          const along = dx * e.axis.x + dy * e.axis.y + dz * e.axis.z;
          const facing = nx * e.fold.x + ny * e.fold.y + nz * e.fold.z;
          const lines = Math.pow(0.5 + 0.5 * Math.cos((along / 0.0065) * 2 * Math.PI), 6) * (0.7 + 0.6 * noise(400 * x, 400 * y, 400 * z));
          if (facing > 0) k *= 1 - near * smooth(facing, -0.1, 0.5) * (0.22 + 0.3 * lines);
          else k *= 1 - near * smooth(-facing, 0.2, 0.8) * 0.14 * lines;
        }
      }
      // Contact shadow on the gown just above and below the belt.
      if (red && isFinite(beltLo)) {
        const below = 1 - smooth(beltLo - y, 0, 0.045);
        const above = 1 - smooth(y - beltHi, 0, 0.03);
        if (y < beltLo) k *= 1 - 0.3 * below;
        else if (y > beltHi) k *= 1 - 0.22 * above;
      }
      // Velvet: the hollows go deeper in hue, not just darker.
      if (red && k < 1) {
        const d = 1 - k;
        g *= 1 - 0.25 * d;
        b *= 1 - 0.1 * d;
      }
      k = clamp(k, 0.35, 1.15);
      c.setXYZ(i, r * k, g * k, b * k);
    }
    c.needsUpdate = true;
  }
  portraitShade(scene, toRoot);
}

/**
 * Her painted portrait carries its own light; over it, soft shadow where the
 * jaw overhangs the neck, in the hollows (eyes, ears, nostrils, lips), and
 * a gentle falloff down the neck to meet the bodice's skin.
 */
function portraitShade(scene: T.Object3D, toRoot: T.Matrix4) {
  const face = scene.getObjectByName("Portrait-lady") as T.Mesh | undefined;
  const head = scene.getObjectByName("Head");
  if (!face || !head || !face.geometry.index) return;
  // Its own copy: the portrait may be shared with another figure.
  const geo = (face.geometry = face.geometry.clone());
  const p = geo.getAttribute("position"), n = geo.getAttribute("normal");
  if (!p || !n) return;
  const into = new T.Matrix4().copy(face.matrixWorld).premultiply(toRoot);
  const turn = new T.Matrix3().getNormalMatrix(into);
  const hy = new T.Vector3().setFromMatrixPosition(head.matrixWorld).applyMatrix4(toRoot).y;
  const count = p.count, P = new Float32Array(3 * count), N = new Float32Array(3 * count);
  const v = new T.Vector3();
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(p, i).applyMatrix4(into);
    P.set([v.x, v.y, v.z], 3 * i);
    v.fromBufferAttribute(n, i).applyMatrix3(turn).normalize();
    N.set([v.x, v.y, v.z], 3 * i);
  }
  const sum = new Float32Array(3 * count), deg = new Float32Array(count), len = new Float32Array(count);
  const idx = geo.index!.array;
  for (let t = 0; t < idx.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = idx[t + e], b = idx[t + ((e + 1) % 3)];
      const d = Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);
      for (const [x, y] of [[a, b], [b, a]]) {
        sum[3 * x] += P[3 * y];
        sum[3 * x + 1] += P[3 * y + 1];
        sum[3 * x + 2] += P[3 * y + 2];
        deg[x]++;
        len[x] += d;
      }
    }
  const colors = new Float32Array(3 * count);
  for (let i = 0; i < count; i++) {
    let k = 1;
    if (deg[i]) {
      const q = 1 / deg[i];
      const cv = ((sum[3 * i] * q - P[3 * i]) * N[3 * i] + (sum[3 * i + 1] * q - P[3 * i + 1]) * N[3 * i + 1] + (sum[3 * i + 2] * q - P[3 * i + 2]) * N[3 * i + 2]) / Math.max(1e-4, len[i] * q);
      k *= 1 - 0.3 * smooth(cv, 0.01, 0.12);
    }
    const y = P[3 * i + 1], ny = N[3 * i + 1];
    // Under the jaw: below the chin line, turned down.
    k *= 1 - 0.3 * smooth(-ny, 0.05, 0.6) * (1 - smooth(y, hy + 0.01, hy + 0.05));
    // Down the neck, a little deeper toward the collar.
    k *= 1 - 0.1 * (1 - smooth(y, hy - 0.06, hy + 0.0));
    k = clamp(k, 0.5, 1);
    colors.set([k, k, k], 3 * i);
  }
  geo.setAttribute("color", new T.BufferAttribute(colors, 3));
  const mats = Array.isArray(face.material) ? face.material : [face.material];
  for (const m of mats) {
    (m as T.MeshStandardMaterial).vertexColors = true;
    m.needsUpdate = true;
  }
}
