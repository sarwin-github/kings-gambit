import * as T from "three";

/**
 * Edge wear, cavity and a ground-up gradient, baked into vertex colours once
 * per build (after {@link bakeOcclusion}, which handles the large-scale
 * contact shadows).
 *
 * Painted miniatures read because their edges are picked out and their
 * crevices are dark. Every part here is modelled separately and coloured flat,
 * so plate rims, ridges and folds otherwise vanish into one tone. For each
 * vertex this estimates how sharply the surface bends around it (welding
 * coincident vertices first, so split hard edges still see both faces), then:
 *  - convex edges are lifted toward a worn, lighter tone,
 *  - concave creases are darkened,
 *  - the whole figure darkens slightly toward the feet, the way light falls
 *    off down a model standing on a table.
 */
export interface EdgeOptions {
  /** How strongly convex edges are lightened (0 disables). */
  edge?: number;
  /** How strongly creases are darkened (0 disables). */
  cavity?: number;
  /** Multiplier at the soles for the height gradient (1 disables). */
  base?: number;
  /**
   * Colours (hex) painted as soft skin: edges and creases there are kept
   * faint. Bare fingers are all ridges and folds, and picked out at full
   * strength they read as bone. Matched by hue, since occlusion has already
   * darkened them.
   */
  skin?: number[];
}

export function bakeEdges(root: T.Object3D, options: EdgeOptions = {}) {
  const edgeStrength = options.edge ?? 1.25;
  const cavityStrength = options.cavity ?? 0.8;
  const base = options.base ?? 0.5;
  root.updateMatrixWorld(true);

  const meshes: T.Mesh[] = [];
  root.traverse((o) => {
    const m = o as T.Mesh;
    // Jewellery is small enough to count as all edge; it is left as cast.
    if (m.name.startsWith("Regalia")) return;
    if (m.isMesh && m.geometry?.getAttribute("color") && m.geometry.getAttribute("normal")) meshes.push(m);
  });
  if (!meshes.length) return;
  // Each skin colour as its g/r and b/r ratios, in both colour spaces a vertex
  // colour may have been stored in.
  const skins = (options.skin ?? []).flatMap((hex) => {
    const c = new T.Color(hex), s = new T.Color().setHex(hex, T.LinearSRGBColorSpace);
    return [c, s].map((k) => [k.g / k.r, k.b / k.r]);
  });
  const isSkin = (r: number, g: number, b: number) =>
    r > 1e-3 && skins.some(([gr, br]) => Math.abs(g / r - gr) < 0.04 && Math.abs(b / r - br) < 0.04);

  const box = new T.Box3().setFromObject(root);
  const height = Math.max(1e-3, box.max.y - box.min.y);
  const v = new T.Vector3(), n = new T.Vector3();
  const normalMatrix = new T.Matrix3();

  for (const m of meshes) {
    const g = m.geometry;
    const pos = g.getAttribute("position");
    const nor = g.getAttribute("normal");
    const col = g.getAttribute("color");
    const count = pos.count;
    normalMatrix.getNormalMatrix(m.matrixWorld);

    // Weld coincident vertices: hard edges are stored as split vertices.
    const world = new Float32Array(count * 3);
    const group = new Int32Array(count);
    const keys = new Map<string, number>();
    let groups = 0;
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      world[3 * i] = v.x; world[3 * i + 1] = v.y; world[3 * i + 2] = v.z;
      const key = `${Math.round(v.x * 4000)},${Math.round(v.y * 4000)},${Math.round(v.z * 4000)}`;
      let id = keys.get(key);
      if (id === undefined) keys.set(key, (id = groups++));
      group[i] = id;
    }
    // Averaged normal and position per welded point.
    const gn = new Float32Array(groups * 3), gp = new Float32Array(groups * 3), gc = new Float32Array(groups);
    for (let i = 0; i < count; i++) {
      const id = group[i];
      n.fromBufferAttribute(nor, i).applyMatrix3(normalMatrix).normalize();
      gn[3 * id] += n.x; gn[3 * id + 1] += n.y; gn[3 * id + 2] += n.z;
      gp[3 * id] += world[3 * i]; gp[3 * id + 1] += world[3 * i + 1]; gp[3 * id + 2] += world[3 * i + 2];
      gc[id]++;
    }
    for (let id = 0; id < groups; id++) {
      const l = Math.hypot(gn[3 * id], gn[3 * id + 1], gn[3 * id + 2]) || 1;
      gn[3 * id] /= l; gn[3 * id + 1] /= l; gn[3 * id + 2] /= l;
      gp[3 * id] /= gc[id]; gp[3 * id + 1] /= gc[id]; gp[3 * id + 2] /= gc[id];
    }

    // Curvature: neighbours above the tangent plane mean a crease, below it an edge.
    const sum = new Float32Array(groups), hits = new Float32Array(groups);
    const index = g.index;
    const tris = index ? index.count : count;
    const visit = (a: number, b: number) => {
      if (a === b) return;
      const dx = gp[3 * b] - gp[3 * a], dy = gp[3 * b + 1] - gp[3 * a + 1], dz = gp[3 * b + 2] - gp[3 * a + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < 1e-12) return;
      sum[a] += (gn[3 * a] * dx + gn[3 * a + 1] * dy + gn[3 * a + 2] * dz) / d2;
      hits[a]++;
    };
    for (let t = 0; t + 2 < tris; t += 3) {
      const a = group[index ? index.getX(t) : t], b = group[index ? index.getX(t + 1) : t + 1], c = group[index ? index.getX(t + 2) : t + 2];
      visit(a, b); visit(a, c); visit(b, a); visit(b, c); visit(c, a); visit(c, b);
    }

    const out = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const id = group[i];
      // Mean of 2·(n·d)/|d|², about 1/radius: negative on convex edges.
      const curve = hits[id] ? (2 * sum[id]) / hits[id] : 0;
      const edge = T.MathUtils.smoothstep(-curve, 15, 110);
      const cavity = T.MathUtils.smoothstep(curve, 8, 70);
      const up = T.MathUtils.smoothstep((world[3 * i + 1] - box.min.y) / height, 0, 0.6);
      const soft = skins.length && isSkin(col.getX(i), col.getY(i), col.getZ(i)) ? 0.15 : 1;
      const shade = (base + (1 - base) * up) * Math.max(0.2, 1 - cavityStrength * soft * cavity);
      let r = col.getX(i) * shade, gg = col.getY(i) * shade, b = col.getZ(i) * shade;
      // Worn edges: lighter and a touch desaturated, as paint and patina rub
      // off. Vertex colour multiplies the texture, so the lift may pass 1.
      const lift = edgeStrength * soft * edge;
      const grey = (r + gg + b) / 3;
      const worn = grey * 1.2 + 0.18;
      const mix = Math.min(0.45, 0.3 * lift);
      r = (r + (worn - r) * mix) * (1 + 0.55 * lift);
      gg = (gg + (worn - gg) * mix) * (1 + 0.55 * lift);
      b = (b + (worn - b) * mix) * (1 + 0.55 * lift);
      out[3 * i] = Math.min(2, r); out[3 * i + 1] = Math.min(2, gg); out[3 * i + 2] = Math.min(2, b);
    }
    g.setAttribute("color", new T.BufferAttribute(out, 3));
  }
}
