import * as T from "three";

/**
 * A shoulder capelet that drapes instead of standing out like a starched
 * collar: it rises off the neck, rolls over the shoulder and hangs, with
 * folds that deepen toward a wavy hem. Built as an outer shell and a lining
 * so it holds up from below and behind with single-sided materials.
 *
 * Frame: Y up, facing +Z, centred on the neck. `y` is the neckline height.
 */
export interface MantleOptions {
  y: number;
  /** Neck opening radius. */
  neck?: number;
  /** How far the cloth reaches out over the shoulders (at the sides). */
  shoulder?: number;
  /** How far it reaches at front and back. */
  chest?: number;
  /** Drop from neckline to hem at front, sides and back. */
  dropFront?: number;
  dropSide?: number;
  dropBack?: number;
  /** Fold depth at the hem. */
  folds?: number;
  /**
   * 0 slopes the cloth away from the neck the whole way; 1 keeps it nearly
   * level over the shoulder and turns it down at the edge (squarer shoulders).
   */
  square?: number;
  /** Extra drop at the sides, on top of `dropSide` (how far the shoulders fall). */
  slope?: number;
  seed?: number;
}

export interface Mantle {
  outer: T.BufferGeometry;
  lining: T.BufferGeometry;
  /** The hem as a closed curve, for a braid or trim. */
  hem: T.Vector3[];
  /** The neckline, for a collar band. */
  neckline: T.Vector3[];
  /** Where a clasp sits at the front of the neck, on the cloth surface. */
  clasp: T.Vector3;
  surface: (angle: number, drop: number, inset: number) => T.Vector3;
}

/** The wizards' capelet (figureDetails cowl), shared with the hood that
 * rests on it (wizards.ts), so both use one surface. */
export const WIZARD_CAPELET = {
  neck: 0.05,
  // Wide over the shoulders, falling well over the sleeve tops; front and
  // back close in, lying on the chest and shoulder blades.
  shoulder: 0.2,
  chest: 0.134,
  dropFront: 0.12,
  dropSide: 0.15,
  dropBack: 0.135,
  slope: 0.03,
  folds: 0.018,
};

type Shape = Required<Pick<MantleOptions, "neck" | "shoulder" | "chest" | "dropFront" | "dropSide" | "dropBack" | "slope" | "square">> & { y: number };
const shapeOf = (o: MantleOptions): Shape => ({
  y: o.y,
  neck: o.neck ?? 0.056,
  shoulder: o.shoulder ?? 0.2,
  chest: o.chest ?? 0.15,
  dropFront: o.dropFront ?? 0.1,
  dropSide: o.dropSide ?? 0.12,
  dropBack: o.dropBack ?? 0.11,
  square: o.square ?? 0,
  slope: o.slope ?? 0.022,
});
// Of the cloth's run, the share that rolls over the shoulder; the rest hangs.
const ARC = 0.8;
/**
 * The cloth's section at angle `a` (0 front, +pi/2 the figure's left): the
 * reach out from the neck, the total drop, and the slope it leaves the neck
 * at. It lies on the shoulders, following their slope (steeper at the sides,
 * where the trapezius falls to the shoulder point), then rounds over the
 * point of the shoulder in one continuous curve and hangs. (It used to run
 * almost level out from the neck and turn down at a corner, which read as a
 * boxy shoulder pad.)
 */
function section(o: Shape, a: number) {
  const c = Math.cos(a), s = Math.sin(a);
  const reach = 1 / Math.sqrt((s * s) / (o.shoulder * o.shoulder) + (c * c) / (o.chest * o.chest));
  const drop = (c > 0 ? o.dropFront * c * c : o.dropBack * c * c) + (o.dropSide + o.slope) * s * s;
  const lean = (c > 0 ? 0.22 : 0.3) * c * c + (0.45 - 0.16 * o.square) * s * s;
  return { c, s, span: reach - o.neck, drop, lean };
}
/** The arc: run `u` (0..1) from the neck over the shoulder, as radius and drop. */
function arc(o: Shape, sec: ReturnType<typeof section>, u: number) {
  const th = u * Math.PI * 0.5;
  const along = sec.span * Math.sin(th);
  const linear = Math.min(sec.lean * sec.span, sec.drop * ARC * 0.9);
  const round = sec.drop * ARC - linear;
  const lift = 0.01 * o.square * sec.s ** 2 * Math.sin(Math.PI * u) ** 2;
  return { r: o.neck + along, y: o.y + lift - linear * Math.sin(th) - round * (1 - Math.cos(th)) };
}
/** Height of the capelet's outer surface above (x, z), folds ignored. */
export function mantleHeight(opts: MantleOptions, x: number, z: number) {
  const o = shapeOf(opts);
  const dz = z - 0.008;
  const sec = section(o, Math.atan2(x, dz));
  const u = Math.asin(Math.min(1, Math.max(0, (Math.hypot(x, dz) - o.neck) / sec.span))) / (Math.PI / 2);
  return arc(o, sec, u).y;
}

/**
 * Where a cloak worn under the capelet must stay: for a point (x, y, z) in
 * the capelet's frame, if the capelet covers that height at that angle,
 * the largest radius (about the capelet's centre) that stays inside its
 * fold valleys, else null.
 */
export function insideMantle(opts: MantleOptions, x: number, y: number, z: number, margin = 0.006) {
  const o = shapeOf(opts);
  const foldDepth = opts.folds ?? 0.011;
  const dz = z - 0.008;
  const sec = section(o, Math.atan2(x, dz));
  const hemY = o.y - sec.drop - 0.012;
  if (y >= o.y) return null;
  const arcEnd = o.y - sec.drop * ARC;
  let r: number;
  if (y <= hemY) {
    // Below the hem the cloak may widen again, but only gradually, as cloth
    // falls away from the shoulder blades: no shelf under the capelet's edge.
    const atHem = o.neck + sec.span - (0.004 + 0.01 * sec.s * sec.s) - 0.75 * foldDepth - 0.0045 - margin;
    return atHem + 0.25 * (hemY - y);
  } else if (y >= arcEnd) {
    let lo = 0, hi = 1;
    for (let k = 0; k < 24; k++) {
      const mid = (lo + hi) / 2;
      if (arc(o, sec, mid).y > y) lo = mid;
      else hi = mid;
    }
    r = arc(o, sec, lo).r;
  } else {
    const hang = Math.min(1, (arcEnd - y) / (sec.drop * (1 - ARC)));
    r = o.neck + sec.span - (0.004 + 0.01 * sec.s * sec.s) * hang * hang;
  }
  // The deepest fold valley and the lining's inset.
  return r - 0.75 * foldDepth - 0.0045 - margin;
}

/** The capelet's drop from the neckline to the hem at angle `a` (0 front). */
export function mantleDrop(opts: MantleOptions, a: number) {
  return section(shapeOf(opts), a).drop;
}

/** The wizards' capelet as worn: over a travelling cloak (king, rook) it is
 * cut a little fuller and longer, so the cloak hangs from under it. */
export const wizardCapelet = (y: number, cloaked: boolean, queen = false): MantleOptions => ({
  ...WIZARD_CAPELET,
  // The cloth follows the rounded shoulder cap, then hangs from the arm.
  ...(!queen ? { square: 1, shoulder: 0.221, chest: 0.144, slope: 0.012, folds: 0.013 } : {}),
  ...(cloaked ? { shoulder: 0.229, chest: 0.15, dropSide: 0.158, dropBack: 0.16, dropFront: 0.13 } : {}),
  // The queen's is cut short in front, so it rests above the bust.
  ...(queen ? { dropFront: 0.085, chest: 0.128 } : {}),
  y,
});

export function mantle(o: MantleOptions): Mantle {
  const shape = shapeOf(o);
  const foldDepth = o.folds ?? 0.011;
  const seed = o.seed ?? 1;
  const n = 192, m = 34;
  const thickness = 0.0045;
  // Shade of the last point built: fold troughs and creases darker, ridges
  // a touch lighter, with a soft mottle (read by add() as drapeShade).
  let shade = 1;

  const point = (a: number, t: number, inset: number) => {
    const sec = section(shape, a);
    const { c, s } = sec;
    const side = s * s;
    const hang = Math.max(0, t - ARC) / (1 - ARC);
    const on = arc(shape, sec, Math.min(1, t / ARC));
    // Past the shoulder it hangs and settles in a little onto the arms
    // (sides) and the chest and back, rather than standing off like a ring.
    let r = on.r - (0.004 + 0.01 * side) * hang * hang;
    let y = on.y - sec.drop * (1 - ARC) * hang;
    // Folds start over the shoulder and deepen toward the hem. Two families
    // of different spacing, each phase-wandering, so no two folds match: the
    // broad ones fall from the points of the shoulders (deepest there), the
    // narrow ones break up the front and back.
    const f = Math.max(0, t - 0.25) / 0.75;
    const phase = 9 * a + seed + 1.5 * Math.sin(2 * a + 1.3 * seed) + 0.6 * Math.sin(5 * a + 0.4 * seed);
    const phase2 = 14 * a + 2.1 * seed + 1.1 * Math.sin(3 * a + 0.7 * seed) + 0.8 * Math.sin(7 * a + 1.9 * seed);
    const depthVar = (0.65 + 0.35 * Math.sin(3 * a + 1.7 * seed)) * (0.55 + 0.45 * side);
    // Soft-crested folds: a sharpened sine, round on top, pinched in the valley.
    // (A sharpened crest pinched the valleys into teeth along the hem.)
    const crest = (x: number) => Math.sin(x + 0.25 * Math.sin(x));
    const broad = foldDepth * f ** 1.15 * depthVar * crest(phase);
    const narrow = 0.45 * foldDepth * f ** 1.5 * (0.6 + 0.4 * Math.sin(2 * a + seed)) * (1 - 0.5 * side) * crest(phase2);
    const fold = broad + narrow + 0.003 * f * Math.sin(5 * a + 0.7 * seed);
    r += fold;
    // The cloth is gathered at the neckline into small soft creases.
    const gather = 0.0035 * Math.sin(16 * a + 2 * seed + Math.sin(3 * a)) * Math.sin(Math.min(1, t / 0.35) * Math.PI);
    y += gather;
    // Over the round of the shoulder the cloth bunches into a few slanting
    // wrinkles where it bends, fading before the hang.
    const bend = Math.sin(Math.min(1, Math.max(0, (t - 0.18) / 0.62)) * Math.PI);
    const wrinkle =
      0.0032 * bend * (0.4 + 0.6 * side) *
      Math.sin(34 * t + 6 * a * Math.sign(s) + 2 * Math.sin(5 * a + seed)) *
      (0.6 + 0.4 * Math.sin(11 * a + 3 * t + seed));
    r += wrinkle * 0.6;
    y += wrinkle;
    // The hem hangs longer in the valleys of the folds, unevenly, so the
    // edge waves like cloth instead of running level.
    y -= 0.009 * f ** 2 * depthVar * Math.sin(phase + 0.6) + 0.005 * f * Math.sin(4 * a + seed) + 0.003 * f ** 2 * Math.sin(phase2 + 1.1);
    r -= inset;
    y -= inset * 0.35;
    const trough = -fold / (foldDepth * 1.3) - wrinkle / 0.006;
    // (Vertex colour cannot carry a true weave at this density: a soft mottle.)
    const weave = 0.025 * Math.sin(37 * a + 5 * Math.sin(9 * t + seed)) * Math.sin(13 * t + 7 * a);
    shade = Math.min(1.06, Math.max(0.62, 1 - 0.22 * trough + weave - 0.08 * gather / 0.0035 * (1 - f)));
    // Contact shade where the hood and collar rest on the shoulders.
    if (o.square) shade *= 0.77 + 0.23 * T.MathUtils.smoothstep(t, 0.13, 0.63);
    return new T.Vector3(r * s, y, 0.008 + r * c);
  };

  const build = (inset: number, flip: boolean) => {
    const pos: number[] = [], idx: number[] = [], tone: number[] = [];
    for (let j = 0; j <= m; j++)
      for (let i = 0; i < n; i++) {
        const p = point((i / n) * Math.PI * 2, j / m, inset);
        pos.push(p.x, p.y, p.z);
        tone.push(shade);
        if (j) {
          const a0 = (j - 1) * n + i, b = (j - 1) * n + ((i + 1) % n);
          if (flip) idx.push(a0, a0 + n, b, b, a0 + n, b + n);
          else idx.push(a0, b, a0 + n, b, b + n, a0 + n);
        }
      }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setAttribute("drapeShade", new T.Float32BufferAttribute(tone, 1));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  // Outer shell faces out; lining sits just inside, facing in.
  const outer = build(0, true);
  const lining = build(thickness, false);
  const hem = Array.from({ length: n }, (_, i) => point((i / n) * Math.PI * 2, 1, thickness * 0.5));
  const neckline = Array.from({ length: n }, (_, i) => point((i / n) * Math.PI * 2, 0, 0));
  const clasp = point(0, 0.2, -0.003);
  return { outer, lining, hem, neckline, clasp, surface: point };
}
