import { mantleHeight, wizardCapelet } from "./anatomy/drape";
import * as T from "three";
import type { Faction, PieceKind } from "../core/types";
import type { Tools } from "./templar";

// The order wears layered, frayed vestments. The staves and headpieces
// distinguish ranks even when seen from behind.
export function wizards(
  side: Faction,
  rank: PieceKind,
  { add, sculpt, joint }: Tools,
) {
  const white = side === "w",
    tower = rank === "r",
    king = rank === "k",
    queen = rank === "q",
    bishop = rank === "b",
    rider = rank === "n";
  const robe = white ? 0xf1e8d2 : 0x23232a,
    fold = white ? 0xb3ac99 : 0x41414a;
  const gold = king || queen ? 0xccaa63 : 0xa08050,
    patina = 0x695138;
  // Bishop and queen hoods are dyed, so the ranks read apart at a
  // glance. The queen's is a soft, pale gold: yellowish, not yellow.
  const hoodRobe = bishop
      ? white ? 0xc3cedd : 0x1d2738
      : queen
        ? white ? 0xeee3bb : 0x3e3724
        : robe,
    hoodFold = bishop
      ? white ? 0x8792a4 : 0x2f3c52
      : queen
        ? white ? 0xb9a774 : 0x5b4f2e
        : fold;

  function cord(points: number[][], r: number, c: number) {
    const curve = new T.CatmullRomCurve3(
      points.map(([x, y, z]) => new T.Vector3(x, y, z)),
    );
    add(new T.TubeGeometry(curve, 24, r, 7, false), c, 0, 0, 0);
  }
  function ring(
    x: number,
    y: number,
    z: number,
    r: number,
    c: number,
    vertical = false,
  ) {
    const g = new T.TorusGeometry(r, 0.007, 5, 24);
    if (!vertical) g.rotateX(Math.PI / 2);
    add(g, c, x, y, z);
  }

  // The hood is cut to the head (measured from the portrait heads, in this
  // build frame: skull top about 1.14, back of skull z -0.03, face front
  // 0.12-0.14, chin about 0.95). It closes under the chin round the throat,
  // follows the back of the skull, pinches in at the nape and flares a little
  // onto the capelet, with a small point at the top of the back seam. Earlier
  // versions stood 8 cm behind the skull and were open to the collarbones,
  // so they read as a column, or as hair over a bare neck.
  if (!queen && !king) {
    const v: number[] = [],
      tri: number[] = [],
      cav: number[] = [],
      trim: number[][][] = [[], []];
    // Profile knots up the hood: height, half-width, back z, front z (the
    // front only shows where the hood is closed, under the chin).
    // Roomy, as in the reference: the brow overhangs the forehead by a few
    // centimetres and the face sits deep in the opening, in shadow.
    const shortCowl = rank === "p" || rider;
    const knots = [
      [0.866, shortCowl ? 0.128 : 0.118, shortCowl ? -0.075 : -0.088, 0.11],
      [0.9, 0.102, -0.068, 0.12],
      [0.935, 0.092, -0.05, 0.14],
      [0.97, 0.095, -0.048, 0.165],
      [1.005, 0.103, -0.052, 0.178],
      [1.04, 0.11, -0.058, 0.183],
      [1.075, 0.111, -0.062, 0.182],
      [1.105, 0.104, -0.062, 0.176],
      [1.135, 0.086, -0.056, 0.16],
      [1.16, 0.056, -0.042, 0.125],
      [1.176, 0, 0, 0.05],
    ];
    const profile = (y: number) => {
      let k = 0;
      while (k < knots.length - 2 && y > knots[k + 1][0]) k++;
      const u = T.MathUtils.clamp((y - knots[k][0]) / (knots[k + 1][0] - knots[k][0]), 0, 1);
      const p0 = knots[Math.max(0, k - 1)],
        p1 = knots[k],
        p2 = knots[k + 1],
        p3 = knots[Math.min(knots.length - 1, k + 2)];
      // Catmull-Rom through the knots, so the outline has no kinks.
      return [1, 2, 3].map((c) => {
        const a = p1[c], b = p2[c];
        const m1 = (b - p0[c]) * 0.5, m2 = (p3[c] - a) * 0.5;
        const u2 = u * u, u3 = u2 * u;
        return (2 * u3 - 3 * u2 + 1) * a + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * b + (u3 - u2) * m2;
      });
    };
    // The capelet's surface height (the same surface figureDetails builds
    // for wizards; its neckline is at 0.939 here), folds ignored.
    const capeletAt = (x: number, z: number) => mantleHeight(wizardCapelet(0.939, tower || king, queen), x, z);
    const bearded = bishop || tower;
    const ROWS = 48,
      COLS = 64,
      Y0 = 0.866,
      Y1 = 1.176;
    for (let j = 0; j <= ROWS; j++) {
      // Rows bunch toward the crown, where the outline turns fastest.
      const s = j / ROWS;
      const y = Y0 + (Y1 - Y0) * (1 - (1 - s) ** 1.25);
      const [half, backZ, frontZ] = profile(y);
      const a = Math.max(0, half),
        zc = (frontZ + backZ) / 2,
        b = Math.max(0, (frontZ - backZ) / 2);
      // The face opening: closed under the chin, widest beside the cheeks,
      // closing again at the brow.
      // Bearded ranks (bishop, rook) wear it open down the chest, so the
      // beard falls out over the capelet; the others close under the chin.
      const open = bearded
        ? 0.75 * T.MathUtils.smoothstep(y, 0.87, 0.9) * (1 - T.MathUtils.smoothstep(y, 1.088, 1.132))
        : 0.75 * T.MathUtils.smoothstep(y, 0.948, 0.992) * (1 - T.MathUtils.smoothstep(y, 1.088, 1.132));
      const crown = T.MathUtils.smoothstep(y, 1.02, 1.17);
      for (let i = 0; i <= COLS; i++) {
        const theta = open + (i / COLS) * (Math.PI * 2 - 2 * open),
          c = Math.cos(theta),
          sn = Math.sin(theta);
        const backness = Math.max(0, -c);
        // Soft gathers where the cloth slackens round the throat and on the
        // capelet, strongest at the front and sides.
        const gather =
          0.0045 * Math.sin(y * 210 + 0.8 * Math.sin(theta * 2)) *
          Math.exp(-(((y - 0.915) / 0.035) ** 2)) *
          (0.4 + 0.6 * Math.max(0, c) + 0.3 * Math.abs(sn));
        // A few broad folds on the flare over the shoulders.
        const folds = (0.004 * Math.sin(theta * 5 + 0.7) + 0.002 * Math.sin(theta * 9 + 2.1)) * (1 - T.MathUtils.smoothstep(y, 0.88, 0.95));
        // Creases dragged diagonally down from the peak across the back.
        const drag =
          (0.0055 * Math.sin(theta * 4 + y * 30) + 0.0025 * Math.sin(theta * 7 - y * 55 + 1.3)) *
          backness *
          T.MathUtils.smoothstep(y, 0.9, 1.0) *
          (1 - crown * 0.7);
        // The centre-back seam stands slightly proud, and at its top the
        // cloth runs out into a small point behind the crown.
        const seam = Math.exp(-(((Math.PI - theta) / 0.09) ** 2));
        const point = 0.026 * Math.exp(-(((y - 1.14) / 0.022) ** 2)) * backness ** 6;
        // Soft folds falling from the crown down the sides of the hood.
        const fall = 0.0032 * Math.sin(theta * 6 + 1.1 + 0.4 * Math.sin(y * 40)) * Math.abs(sn) ** 1.5 * T.MathUtils.smoothstep(y, 0.94, 1.0) * (1 - T.MathUtils.smoothstep(y, 1.1, 1.16));
        const ruck = gather + folds + drag + fall + 0.0018 * seam * T.MathUtils.smoothstep(y, 0.95, 1.05);
        // The back of the hood's skirt hangs lower than the front, in a soft
        // point lying over the capelet between the shoulder blades.
        const flap = backness ** 2 * (1 - T.MathUtils.smoothstep(y, 0.866, 0.95));
        const p = [
          (a + ruck) * sn * (1 + 0.15 * flap),
          y - 0.006 * point / 0.026 * backness - 0.03 * flap,
          zc + (b + ruck) * c - point - (shortCowl ? 0.025 : 0.06) * flap,
        ];
        // Lie on the capelet rather than inside it: the hood's skirt rides
        // over the capelet's surface (see the mantle call in figureDetails).
        // Clear the capelet's folds, but settle the very edge down onto it so
        // it reads as one cloth lying on another, not a ridge.
        const edge = 1 - T.MathUtils.smoothstep(y, 0.866, 0.9);
        if (shortCowl && y < 0.965) {
          // Spread the gathered cloth from the jaw to the mantle without
          // stacking several rings of fabric at the same height.
          const t = (y - Y0) / (0.965 - Y0);
          const roll = Math.sin(Math.PI * t) * Math.sin(3 * Math.PI * t + c + 0.5 * sn);
          p[0] += sn * 0.005 * roll;
          p[2] += c * 0.005 * roll;
          const hem = capeletAt(p[0], p[2]) + 0.002;
          p[1] = T.MathUtils.lerp(hem, 0.965, t) + 0.003 * roll;
        } else if (!shortCowl) {
          p[1] = Math.max(p[1], capeletAt(p[0], p[2]) + 0.014 - 0.008 * edge);
        }
        v.push(...p);
        cav.push(T.MathUtils.clamp(0.86 + 10 * (gather + folds + drag + fall) - 0.05 * seam, 0.6, 1));
        if (open > 0.02 && (i === 0 || i === COLS)) trim[i === 0 ? 0 : 1].push(p);
        const k = v.length / 3 - 1;
        if (i && j) tri.push(k - COLS - 2, k - COLS - 1, k - 1, k - COLS - 1, k, k - 1);
      }
    }
    const hood = new T.BufferGeometry();
    hood.setAttribute("position", new T.Float32BufferAttribute(v, 3));
    hood.setIndex(tri);
    hood.computeVertexNormals();
    hood.setAttribute("cavity", new T.Float32BufferAttribute(cav, 1));
    // The cloth must also be visible inside the opening in profile.
    const inside = hood.clone();
    const inner = inside.getAttribute("position");
    for (let i = 0; i < inner.count; i++)
      inner.setXYZ(
        i,
        inner.getX(i) * 0.976,
        inner.getY(i) - 0.002,
        inner.getZ(i) * 0.976,
      );
    inside.setIndex([...tri].reverse());
    inside.computeVertexNormals();
    add(inside, hoodFold, 0, 0, 0);
    add(hood, hoodRobe, 0, 0, 0);
    add(
      // Dark fill behind the face, kept inside the fitted hood.
      new T.SphereGeometry(1, 20, 14).scale(0.07, 0.082, 0.068),
      0x241e1c,
      0,
      1.05,
      0.036,
    );
    for (const seam of trim) {
      cord(seam, 0.008, hoodFold);
      cord(
        seam.map(([x, y, z]) => [x, y, z + 0.007]),
        0.0025,
        gold,
      );
    }
  } else if (queen) {
    // Lay tapered locks against the back of the robe instead of a fan of tubes.
    for (let j = -7; j <= 7; j++) {
      const u = j / 7,
        b = Math.abs(u),
        root = u * 0.069;
      const shade = [0x36231e, 0x53352a, 0x442d24][(j + 9) % 3];
      sculpt(
        shade,
        [
          [
            0.607 + 0.14 * b + 0.026 * Math.sin(j * 7),
            0.002,
            0.002,
            u * 0.139 + 0.016,
            -0.154 + 0.08 * b * b,
          ],
          [
            0.742 + 0.076 * b,
            0.023,
            0.014,
            u * 0.133 - 0.007,
            -0.15 + 0.102 * b * b,
          ],
          [0.862, 0.025, 0.019, u * 0.142, -0.135 + 0.127 * b * b],
          [0.939, 0.021, 0.023, u * 0.104, -0.069 + 0.095 * b * b],
          [1.021, 0.017, 0.022, u * 0.078, -0.034 + 0.081 * b * b],
          [1.099, 0.013, 0.017, root, 0.012 + 0.037 * b * b],
          [1.119, 0.006, 0.006, root * 0.63, 0.033],
        ],
        0,
        0,
        0,
        10,
      );
    }
  }

  // No circlet over the hood: a band round the rounded crown made the
  // whole headpiece read badly. The dyed hoods tell the ranks apart.
  joint("Torso", 0, 0.55, 0);
}
