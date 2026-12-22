import * as T from "three";

/**
 * Softens the shading of coarse spots on a dinosaur mesh (the bishop's beak
 * facets, the ring of highlight on its toe knuckles): each selected vertex's
 * normal is averaged with its neighbours' a few times. Positions stay as they
 * are. Neighbours are found over welded positions, so seams between parts
 * (split vertices at one point) smooth as one surface.
 * @param select vertices whose normals may change (their neighbours may be any)
 * @param passes averaging passes (each reaches one ring of neighbours further)
 */
export function smoothNormals(g: T.BufferGeometry, select: (vertex: number) => boolean, passes = 2): void {
  const pos = g.getAttribute("position"), nrm = g.getAttribute("normal") as T.BufferAttribute | undefined, index = g.index;
  if (!nrm || !index || passes <= 0) return;
  const count = pos.count;
  const chosen = new Uint8Array(count);
  let any = false;
  for (let i = 0; i < count; i++) if (select(i)) { chosen[i] = 1; any = true; }
  if (!any) return;
  // Weld by position.
  const canon = new Int32Array(count), keyOf = new Map<string, number>();
  let nc = 0;
  for (let i = 0; i < count; i++) {
    const k = `${Math.round(pos.getX(i) * 2e4)},${Math.round(pos.getY(i) * 2e4)},${Math.round(pos.getZ(i) * 2e4)}`;
    let c = keyOf.get(k);
    if (c === undefined) { c = nc++; keyOf.set(k, c); }
    canon[i] = c;
  }
  const active = new Uint8Array(nc);
  for (let i = 0; i < count; i++) if (chosen[i]) active[canon[i]] = 1;
  // Edges touching an active welded vertex.
  const edges: number[] = [];
  for (let t = 0; t + 2 < index.count; t += 3) {
    const a = canon[index.getX(t)], b = canon[index.getX(t + 1)], c = canon[index.getX(t + 2)];
    if (!active[a] && !active[b] && !active[c]) continue;
    edges.push(a, b, b, c, c, a);
  }
  let cur = new Float32Array(nc * 3);
  for (let i = 0; i < count; i++) {
    const c = canon[i];
    cur[c * 3] += nrm.getX(i); cur[c * 3 + 1] += nrm.getY(i); cur[c * 3 + 2] += nrm.getZ(i);
  }
  const normalize = (v: Float32Array, c: number) => {
    const l = Math.hypot(v[c * 3], v[c * 3 + 1], v[c * 3 + 2]) || 1;
    v[c * 3] /= l; v[c * 3 + 1] /= l; v[c * 3 + 2] /= l;
  };
  for (let c = 0; c < nc; c++) normalize(cur, c);
  for (let pass = 0; pass < passes; pass++) {
    const next = cur.slice();
    for (let e = 0; e < edges.length; e += 2) {
      const a = edges[e], b = edges[e + 1];
      if (a === b) continue;
      if (active[a]) { next[a * 3] += cur[b * 3]; next[a * 3 + 1] += cur[b * 3 + 1]; next[a * 3 + 2] += cur[b * 3 + 2]; }
      if (active[b]) { next[b * 3] += cur[a * 3]; next[b * 3 + 1] += cur[a * 3 + 1]; next[b * 3 + 2] += cur[a * 3 + 2]; }
    }
    for (let c = 0; c < nc; c++) if (active[c]) normalize(next, c);
    cur = next;
  }
  for (let i = 0; i < count; i++) {
    if (!chosen[i]) continue;
    const c = canon[i];
    nrm.setXYZ(i, cur[c * 3], cur[c * 3 + 1], cur[c * 3 + 2]);
  }
  nrm.needsUpdate = true;
}
