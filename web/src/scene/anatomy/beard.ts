import * as T from "three";

/**
 * A long grey wizard's beard and moustache for the "elder" portrait (the
 * wizard bishop), built in the portrait's own face-local frame so it rides
 * with the head. Measured on the elder scan: chin about y 0.05, mouth about
 * y 0.10 (z 0.09), jaw half-width about 0.065, sideburns near the ears at
 * y 0.14, z 0. The beard grows from the jaw line, thickens away from the face
 * and falls in front of the chest to a soft point, with strand grooves and
 * streaks of grey and white.
 */
export interface BeardFit {
  /** Half-width of the jaw line it grows from. */
  width: number;
  /** Height of the attach line under the lip, and its rise to the sideburns. */
  y: number;
  rise: number;
  /** How far forward the attach line sits under the lip. */
  z: number;
  /** Fall at the middle and at the sides. */
  long: number;
  short: number;
  moustache: boolean;
}
/** The elder's own clean-shaven face: the full beard and moustache. */
export const ELDER: BeardFit = { width: 0.07, y: 0.082, rise: 0.058, z: 0.09, long: 0.3, short: 0.06, moustache: true };
/** The sage (wizard rook) already has a short scanned beard: a long fall
 * grows on from under it, ending in the same soft point. */
export const SAGE: BeardFit = { width: 0.058, y: -0.004, rise: 0.025, z: 0.1, long: 0.25, short: 0.03, moustache: false };

export function elderBeard(fit: BeardFit = ELDER): T.Mesh {
  const U = 40,
    V = 22;
  const pos: number[] = [],
    col: number[] = [],
    idx: number[] = [],
    // Strand UVs (anatomy/wizardSurfaces strandMaps): across the beard in u,
    // down the fall in v.
    tex: number[] = [];
  const base = new T.Color(0xc9c4bb),
    light = new T.Color(0xece9e2),
    dark = new T.Color(0x8f897f);
  const c = new T.Color();
  for (let j = 0; j <= V; j++) {
    const v = j / V;
    for (let i = 0; i <= U; i++) {
      const u = (i / U) * 2 - 1;
      const au = Math.abs(u);
      const phi = (u * Math.PI) / 2;
      // Where it grows: from the sideburns round the jaw to under the lip.
      const ax = fit.width * Math.sin(phi),
        ay = fit.y + fit.rise * au ** 1.6,
        az = fit.z * Math.cos(phi) - 0.004;
      // How far it falls: longest at the middle, short at the sideburns,
      // to a soft point.
      const length = fit.short + fit.long * (1 - au ** 1.3);
      const fall = length * v;
      // It narrows as it falls and gathers toward the middle.
      const narrow = 1 - 0.45 * v ** 0.9;
      // Thickness away from the face, fuller below the chin.
      const out = 0.009 + 0.024 * Math.sin(Math.min(1, v * 1.6) * Math.PI * 0.5) * (1 - 0.5 * au);
      // Strand grooves along the fall, and a slight wave.
      const groove = 0.0026 * Math.sin(u * 38 + 1.7 * Math.sin(v * 5 + u * 3)) * Math.min(1, v * 4);
      const wave = 0.004 * Math.sin(v * 9 + u * 4) * v;
      const r = Math.hypot(ax, az) || 1;
      const nx = ax / r,
        nz = az / r;
      const x = ax * narrow + nx * (out + groove) + wave * 0.4;
      // Below the chin the hair hangs in front of the throat and chest.
      const y = ay - fall;
      // It falls out over the capelet's front rather than behind it.
      const z = az * (1 - 0.35 * v) + nz * (out + groove) + 0.062 * Math.sin(Math.min(1, v * 1.4) * Math.PI * 0.5) * (1 - 0.4 * au);
      pos.push(x, y, z);
      tex.push((i / U) * 2.5, v * 1.2);
      // Streaks: grey with white strands, darker deep in the grooves and at
      // the roots.
      const streak = 0.5 + 0.5 * Math.sin(u * 61 + 3 * Math.sin(v * 7)) * Math.sin(u * 23 + 1.3);
      c.copy(base).lerp(light, 0.55 * streak).lerp(dark, 0.35 * (1 - Math.min(1, v * 3)) + (groove < 0 ? 0.25 : 0));
      col.push(c.r, c.g, c.b);
      if (i && j) {
        const k = j * (U + 1) + i;
        idx.push(k - U - 2, k - 1, k - U - 1, k - U - 1, k - 1, k);
      }
    }
  }
  const beard = new T.BufferGeometry();
  beard.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  beard.setAttribute("color", new T.Float32BufferAttribute(col, 3));
  beard.setAttribute("uv", new T.Float32BufferAttribute(tex, 2));
  beard.setIndex(idx);
  beard.computeVertexNormals();

  // The moustache: two drooping locks from under the nose, past the corners
  // of the mouth into the beard.
  const parts: T.BufferGeometry[] = [beard];
  for (const s of fit.moustache ? [-1, 1] : []) {
    const pts = [0, 0.25, 0.5, 0.75, 1].map((t) => new T.Vector3(s * (0.004 + 0.05 * t), 0.112 - 0.045 * t * t, 0.1 - 0.024 * t * t));
    const tube = new T.TubeGeometry(new T.CatmullRomCurve3(pts), 16, 1, 8, false);
    const tp = tube.getAttribute("position");
    const curve = new T.CatmullRomCurve3(pts);
    // Taper: thick under the nose, fine at the tips.
    for (let i = 0; i < tp.count; i++) {
      const p = new T.Vector3().fromBufferAttribute(tp, i);
      let best = 0,
        bd = 1e9;
      for (let k = 0; k <= 16; k++) {
        const d = curve.getPoint(k / 16).distanceToSquared(p);
        if (d < bd) {
          bd = d;
          best = k / 16;
        }
      }
      const centre = curve.getPoint(best);
      const radius = 0.0075 * (1 - 0.7 * best);
      p.sub(centre).normalize().multiplyScalar(radius).add(centre);
      tp.setXYZ(i, p.x, p.y, p.z);
    }
    tube.computeVertexNormals();
    const tc: number[] = [];
    for (let i = 0; i < tp.count; i++) {
      c.copy(base).lerp(light, 0.3 + 0.3 * Math.sin(i * 1.7));
      tc.push(c.r, c.g, c.b);
    }
    tube.setAttribute("color", new T.Float32BufferAttribute(tc, 3));
    // Strands run along the lock: the tube's length to v, its round to u.
    const tu = tube.getAttribute("uv");
    for (let i = 0; i < tu.count; i++) tu.setXY(i, tu.getY(i) * 0.5, tu.getX(i) * 0.6);
    parts.push(tube.toNonIndexed());
  }
  const merged = new T.BufferGeometry();
  // Merge by hand (indexed beard + non-indexed moustache).
  const flat = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  const total = flat.reduce((n, g) => n + g.getAttribute("position").count, 0);
  const P = new Float32Array(total * 3),
    N = new Float32Array(total * 3),
    C = new Float32Array(total * 3),
    UV = new Float32Array(total * 2);
  let o = 0;
  for (const g of flat) {
    const n = g.getAttribute("position").count;
    P.set(g.getAttribute("position").array as Float32Array, o * 3);
    N.set(g.getAttribute("normal").array as Float32Array, o * 3);
    C.set(g.getAttribute("color").array as Float32Array, o * 3);
    UV.set(g.getAttribute("uv").array as Float32Array, o * 2);
    o += n;
  }
  merged.setAttribute("position", new T.BufferAttribute(P, 3));
  merged.setAttribute("normal", new T.BufferAttribute(N, 3));
  merged.setAttribute("color", new T.BufferAttribute(C, 3));
  merged.setAttribute("uv", new T.BufferAttribute(UV, 2));
  const mesh = new T.Mesh(
    merged,
    new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, side: T.DoubleSide }),
  );
  mesh.name = "Beard";
  mesh.castShadow = true;
  return mesh;
}
