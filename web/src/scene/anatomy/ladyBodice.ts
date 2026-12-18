import * as T from "three";

/**
 * The Templar queen's off-the-shoulder neckline, after the Galaad queen
 * miniature: bare shoulders and upper chest rising into the neck, a folded
 * cloth band crossing the chest and the tops of the arms, and a pendant on a
 * cord at the throat.
 *
 * Built in final figure space (like the capelet it replaces, see
 * figureDetails cowl), merged into the torso. The skin is one closed shell
 * from inside the neck down to below the band, so the scanned cuirass under
 * it (pauldrons, gorget) never shows and nothing reads as hovering.
 */

/** Her skin, matched to the lady portrait texture under the figure shading. */
export const LADY_SKIN = 0xcf8a6f;

type Add = (shape: T.BufferGeometry, color: number, x: number, y: number, z: number) => void;

// Rows from the neck down: [y, half width, half depth, centre z].
const SHELL: [number, number, number, number][] = [
  [1.012, 0.044, 0.043, 0.013],
  [0.99, 0.052, 0.05, 0.013],
  [0.976, 0.065, 0.055, 0.016],
  [0.962, 0.095, 0.061, 0.015],
  [0.95, 0.136, 0.066, 0.014],
  [0.938, 0.159, 0.071, 0.014],
  [0.919, 0.17, 0.078, 0.015],
  [0.895, 0.166, 0.087, 0.016],
  [0.872, 0.152, 0.092, 0.018],
  [0.845, 0.135, 0.086, 0.02],
  [0.815, 0.116, 0.077, 0.022],
];
const N = 2.6;
const unit = (a: number): [number, number] => {
  const s = Math.sin(a), c = Math.cos(a), e = 2 / N;
  return [Math.sign(s) * Math.abs(s) ** e, Math.sign(c) * Math.abs(c) ** e];
};

/** A point on the shoulder shell at height y and angle a (0 = front), pushed out by `lift`. */
function shellAt(y: number, a: number, lift = 0) {
  let k = SHELL.findIndex((r) => r[0] <= y);
  if (k <= 0) k = Math.max(1, k === -1 ? SHELL.length - 1 : 1);
  const [y0, w0, d0, z0] = SHELL[k - 1], [y1, w1, d1, z1] = SHELL[k];
  const f = T.MathUtils.clamp((y - y0) / (y1 - y0), 0, 1);
  const w = T.MathUtils.lerp(w0, w1, f), d = T.MathUtils.lerp(d0, d1, f), z = T.MathUtils.lerp(z0, z1, f);
  const [ux, uz] = unit(a);
  // The collarbones: the front of the chest is flatter and a touch forward.
  const chest = Math.max(0, Math.cos(a)) ** 4 * T.MathUtils.smoothstep(y, 0.86, 0.96) * (1 - T.MathUtils.smoothstep(y, 0.96, 0.99));
  const x = w * ux;
  const roll = (dx: number) => Math.exp(-((dx / 0.045) ** 2));
  const drape = (0.014 + 0.032 * (roll(x - 0.054) + roll(x + 0.054))) *
    Math.max(0, uz) * (1 - T.MathUtils.smoothstep(y, 0.831, 0.953));
  return new T.Vector3((w + lift) * ux, y, z + (d + lift + 0.006 * chest) * uz + drape);
}

function loftShell() {
  const count = 48, pos: number[] = [], idx: number[] = [];
  const ys: number[] = [];
  for (let j = 0; j < SHELL.length - 1; j++) for (let s = 0; s < 3; s++) ys.push(SHELL[j][0] + ((SHELL[j + 1][0] - SHELL[j][0]) * s) / 3);
  ys.push(SHELL[SHELL.length - 1][0]);
  ys.forEach((y, j) => {
    for (let i = 0; i < count; i++) {
      pos.push(...shellAt(y, (i / count) * Math.PI * 2).toArray());
      if (j) {
        const a = (j - 1) * count + i, b = (j - 1) * count + ((i + 1) % count);
        // Rows run downward, so wind the other way to face out.
        idx.push(a, a + count, b, b, a + count, b + count);
      }
    }
  });
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Height of the band's centre line round the body: dips a little over the bust, rides higher behind. */
const bandY = (a: number) => 0.872 - 0.01 * Math.max(0, Math.cos(a)) ** 18 - 0.028 * Math.abs(Math.sin(a)) ** 3 + 0.006 * Math.max(0, -Math.cos(a)) ** 2;

/**
 * The folded band: a soft roll of cloth swept round the shoulder shell,
 * fuller over the arms, creased and gathered as it wraps.
 */
function band() {
  const count = 144, ring = 10, pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= count; i++) {
    const a = (i / count) * Math.PI * 2;
    const arm = Math.abs(Math.sin(a)) ** 6;
    const y = bandY(a);
    const c = shellAt(y, a, 0.002);
    const [ux, uz] = unit(a);
    const out = new T.Vector3(ux, 0, uz).normalize();
    const crease = Math.sin(9 * a + 2 * Math.sin(3 * a));
    const height = 0.019 + 0.005 * arm;
    const depth = 0.005 + 0.011 * arm + 0.0015 * crease;
    for (let j = 0; j < ring; j++) {
      const p = (j / ring) * Math.PI * 2;
      // Flat against the body on its inner face, rounded outside.
      const o = Math.max(Math.cos(p), -0.2) * depth;
      const v = c.clone().addScaledVector(out, o).add(new T.Vector3(0, height * Math.sin(p) + 0.003 * crease * Math.cos(p), 0));
      pos.push(v.x, v.y, v.z);
      if (i) {
        const q0 = (i - 1) * ring + j, q1 = (i - 1) * ring + ((j + 1) % ring);
        idx.push(q0, q0 + ring, q1, q1, q0 + ring, q1 + ring);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function ladyBodiceTop(add: Add, white: boolean) {
  const gold = 0xc49852;
  add(loftShell(), LADY_SKIN, 0, 0, 0);
  add(band(), white ? 0x9a5032 : 0x5a2a1c, 0, 0, 0);
  // Gilt piping along the band's lower edge.
  const piping: T.Vector3[] = [];
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2, arm = Math.abs(Math.sin(a)) ** 6;
    piping.push(shellAt(bandY(a) - 0.016 - 0.006 * arm, a, 0.006));
  }
  add(new T.TubeGeometry(new T.CatmullRomCurve3(piping, true), 192, 0.0026, 5, true), gold, 0, 0, 0);
  // A fine chain closes the seam where the neck meets the shoulders, and a
  // cord falls from it in a V to a pendant on the breastbone.
  const choker: T.Vector3[] = [];
  for (let i = 0; i < 64; i++) choker.push(shellAt(1.0, (i / 64) * Math.PI * 2, 0.002));
  add(new T.TubeGeometry(new T.CatmullRomCurve3(choker, true), 96, 0.0024, 5, true), gold, 0, 0, 0);
  const cord: T.Vector3[] = [];
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    cord.push(shellAt(0.995 - 0.058 * Math.max(0, Math.cos(a)) ** 3, a, 0.0025));
  }
  add(new T.TubeGeometry(new T.CatmullRomCurve3(cord, true), 128, 0.0017, 5, true), 0x473328, 0, 0, 0);
  const at = shellAt(0.926, 0, 0.004);
  add(new T.CylinderGeometry(0.0115, 0.0115, 0.004, 18).rotateX(Math.PI / 2), gold, at.x, at.y, at.z);
  add(new T.OctahedronGeometry(0.0072, 0).scale(0.8, 1.2, 0.5), white ? 0x9a1e24 : 0x2d6b4f, at.x, at.y, at.z + 0.003);
}
