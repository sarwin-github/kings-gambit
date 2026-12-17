import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { buildHand, type Hand, type HandPart } from "./anatomy/hands";
import { handMatrix, placeHand, wristMatrix } from "./anatomy/mount";
import type { PieceKind } from "../core/types";
import type { Tools } from "./templar";
import { candleAxis, chamberstick } from "./anatomy/candle";
import { BOARD_SENTINEL, PAINT_SENTINEL } from "./anatomy/templarSurfaces";
// Pale rose nails on the queen's bare hands.
const LADY_NAIL = 0xe7b4a2;

/**
 * The knight order's hands and the weapons in them.
 *
 * Every weapon is modelled in its hand's frame: origin at the middle of the
 * fist, +Y up the handle toward the blade or head, +X along the forearm (so
 * a sword's edge leads with the knuckles, as it does in a real hold). One
 * matrix then places hand and weapon together, so the fingers always close
 * on the handle. Holds keep the handle within about 15-30 degrees of square
 * to the forearm, inside the wrist's real range of motion.
 */

export interface Palette {
  iron: number;
  edge: number;
  shade: number;
  brass: number;
  hide: number;
  lining: number;
}
type Piece = [T.BufferGeometry, number];

/**
 * Material tags only (no geometry change): mark a shield's painted face and
 * cross, and its bare boards, with a constant-u "mailUV" sentinel, so the
 * final grade (anatomy/gradeTemplars) maps them flat across the shield onto
 * the chipped-paint and wood-grain surfaces (anatomy/templarSurfaces).
 */
export function tagShield(pieces: Piece[], face: number, keep: number[]) {
  for (const [g, color] of pieces) {
    const flat = !g.getAttribute("uv");
    const paint = color === 0x7a2e1a || (flat && color === face);
    const board = flat && !paint && !keep.includes(color);
    if (!paint && !board) continue;
    const n = g.getAttribute("position").count;
    const uv = new Float32Array(2 * n);
    for (let i = 0; i < n; i++) uv[2 * i] = paint ? PAINT_SENTINEL : BOARD_SENTINEL;
    g.setAttribute("mailUV", new T.Float32BufferAttribute(uv, 2));
  }
  return pieces;
}

// Local -X points out through the knuckles. The gauntlet and every part of
// the shield share the grip transform, including the two handle brackets.
function kiteShield(p: Palette): Piece[] {
  const pieces: Piece[] = [];
  const point = (x: number, y: number, lift = 0) =>
    new T.Vector3(-(0.092 - 1.52 * x * x + lift), y, x);
  // The rounded crown blends into long, nearly straight sides toward the tip.
  const width = (y: number) => y >= 0.083
    ? 0.18 * Math.sqrt(Math.max(0, 1 - ((y - 0.083) / 0.145) ** 2))
    : 0.18 * Math.sin(Math.PI * 0.5 * ((y + 0.357) / 0.44) ** 1.26);
  const panel = (low: number, high: number, left: number, right: number,
    lift: number, color: number, back = false, rows = 40) => {
    const pos: number[] = [], idx: number[] = [], cols = 16;
    for (let j = 0; j <= rows; j++) {
      const y = low + (high - low) * j / rows, w = width(y);
      const x0 = T.MathUtils.clamp(left, -w, w), x1 = T.MathUtils.clamp(right, -w, w);
      for (let i = 0; i <= cols; i++) {
        pos.push(...point(x0 + (x1 - x0) * i / cols, y, lift).toArray());
        if (!i || !j) continue;
        const a = (j - 1) * (cols + 1) + i - 1, b = a + 1, c = a + cols + 1, d = c + 1;
        if (back) idx.push(a, c, b, b, c, d);
        else idx.push(a, b, c, b, d, c);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    pieces.push([g, color]);
  };
  panel(-0.357, 0.228, -0.18, 0.18, 0.012, p.lining);
  panel(-0.357, 0.228, -0.18, 0.18, 0.002, p.shade, true);
  for (let i = 0; i < 7; i++) {
    const x = (i - 3) * 0.052;
    panel(-0.357, 0.228, x - 0.025, x + 0.025, 0, i % 2 ? 0x69595a : 0x625b5a, true);
  }
  panel(-0.278, 0.194, -0.027, 0.027, 0.014, 0x7a2e1a, false, 10);
  panel(0.035, 0.092, -0.144, 0.144, 0.015, 0x7a2e1a, false, 2);
  const rim: T.Vector3[] = [];
  for (const side of [1, -1]) {
    for (let i = 0; i < 48; i++) {
      const y = -0.357 + 0.585 * (side > 0 ? i : 48 - i) / 48;
      rim.push(point(side * width(y), y, 0.006));
    }
  }
  pieces.push([new T.TubeGeometry(new T.CatmullRomCurve3(rim, true), 128, 0.009, 8, true), p.edge]);
  pieces.push([new T.CylinderGeometry(0.014, 0.014, 0.182, 14), p.hide]);
  for (const y of [-0.087, 0.087]) {
    pieces.push([new RoundedBoxGeometry(0.102, 0.022, 0.027, 2, 0.005).translate(-0.042, y, 0), p.iron]);
    panel(y - 0.015, y + 0.015, -0.111, 0.111, -0.004, p.hide, true, 2);
    for (const x of [-0.092, 0.092]) {
      const pin = point(x, y, -0.005);
      pieces.push([new T.SphereGeometry(0.007, 10, 6).translate(pin.x, pin.y, pin.z), p.brass]);
    }
  }
  return tagShield(pieces, p.lining, [p.hide]);
}

/**
 * The Templar king's heater shield, in the same grip frame as the kite
 * shield (local -X out through the knuckles, Y up the handle, Z across):
 * boards of oak faced with linen and the order's cross pattée, a gilt rim,
 * and on the back the planks' seams, a wooden hand grip on two iron
 * brackets, leather straps riveted across the boards and a slack guige.
 */
function heaterShield(p: Palette): Piece[] {
  const pieces: Piece[] = [];
  const top = 0.215, tip = -0.315, W = 0.16;
  // Out from the fist to the board, bowed so the face is convex.
  const point = (x: number, y: number, lift = 0) =>
    new T.Vector3(-(0.088 - 1.3 * x * x + lift), y, x);
  // Square shoulders with softened corners, then sides curving to the point.
  const width = (y: number) => {
    const corner = Math.sqrt(T.MathUtils.clamp((top - y) / 0.028, 0, 1));
    const body = y > -0.04 ? 1 : Math.sin(0.5 * Math.PI * T.MathUtils.clamp((y - tip) / (-0.04 - tip), 0, 1)) ** 0.8;
    return W * (0.72 + 0.28 * corner) * corner ** 0.15 * body;
  };
  const panel = (low: number, high: number, left: number, right: number,
    lift: number, color: number, back = false, rows = 40) => {
    const pos: number[] = [], idx: number[] = [], cols = 16;
    for (let j = 0; j <= rows; j++) {
      const y = low + (high - low) * j / rows, w = width(y);
      const x0 = T.MathUtils.clamp(left, -w, w), x1 = T.MathUtils.clamp(right, -w, w);
      for (let i = 0; i <= cols; i++) {
        pos.push(...point(x0 + (x1 - x0) * i / cols, y, lift).toArray());
        if (!i || !j) continue;
        const a = (j - 1) * (cols + 1) + i - 1, b = a + 1, c = a + cols + 1, d = c + 1;
        if (back) idx.push(a, c, b, b, c, d);
        else idx.push(a, b, c, b, d, c);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    pieces.push([g, color]);
  };
  // Linen face over the boards.
  panel(tip, top, -W, W, 0.012, p.lining);
  // The boards, seen from behind: five oak planks of slightly different
  // tone, with dark seams between them.
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 0.064;
    panel(tip, top, x - 0.031, x + 0.031, 0, [0x7a5a3e, 0x6f5036, 0x80603f][i % 3], true);
    if (i) panel(tip, top, x - 0.034, x - 0.03, -0.0012, 0x22170f, true, 24);
  }
  // Edge of the boards between face and back, and the gilt rim over it.
  panel(tip, top, -W, W, 0.006, 0x5e4330, true);
  const rim: T.Vector3[] = [];
  for (const side of [1, -1])
    for (let i = 0; i < 56; i++) {
      const y = tip + (top - tip) * (side > 0 ? i : 56 - i) / 56;
      rim.push(point(side * width(y), y, 0.006));
    }
  pieces.push([new T.TubeGeometry(new T.CatmullRomCurve3(rim, true), 160, 0.0085, 8, true), p.edge]);
  // The order's cross pattée on the face, bent to the board's curve.
  const shape = new T.Shape();
  [[0, 1], [0.21, 1], [0.12, 0.36], [0.67, 0.46], [0.67, 0.04], [0.12, 0.14], [0.2, -0.91], [0, -1.04],
    [-0.2, -0.91], [-0.12, 0.14], [-0.67, 0.04], [-0.67, 0.46], [-0.12, 0.36], [-0.21, 1]]
    .forEach(([a, b], i) => (i ? shape.lineTo(a * 0.15, b * 0.15 - 0.035) : shape.moveTo(a * 0.15, b * 0.15 - 0.035)));
  shape.closePath();
  const badge = new T.ExtrudeGeometry(shape, { depth: 0.003, bevelEnabled: false });
  const v = badge.getAttribute("position");
  for (let i = 0; i < v.count; i++) {
    const across = v.getX(i), y = v.getY(i), d = v.getZ(i);
    const q = point(across, y, 0.0125 + d);
    v.setXYZ(i, q.x, q.y, q.z);
  }
  badge.computeVertexNormals();
  pieces.push([badge, 0x7a2e1a]);
  // Rivets down both sides of the face, clenching the boards to the rim.
  for (const side of [-1, 1])
    for (const y of [-0.15, -0.06, 0.03, 0.12]) {
      const q = point(side * (width(y) - 0.02), y, 0.0135);
      pieces.push([new T.SphereGeometry(0.0062, 10, 6).scale(0.6, 1, 1).translate(q.x, q.y, q.z), p.brass]);
    }
  // Back: the grip in the fist, on two iron brackets riveted through.
  pieces.push([new T.CylinderGeometry(0.014, 0.014, 0.17, 14), p.hide]);
  for (const y of [-0.082, 0.082]) {
    pieces.push([new RoundedBoxGeometry(0.096, 0.022, 0.027, 2, 0.005).translate(-0.04, y, 0), p.iron]);
    const pin = point(0, y, -0.006);
    pieces.push([new T.SphereGeometry(0.0075, 10, 6).translate(pin.x, pin.y, pin.z), p.brass]);
  }
  // Leather straps riveted across the boards (the enarmes and the grip's
  // backing), and a slack guige for slinging it across the back.
  for (const y of [-0.13, 0.13]) {
    panel(y - 0.014, y + 0.014, -0.115, 0.115, -0.004, p.hide, true, 2);
    for (const x of [-0.105, 0.105]) {
      const pin = point(x, y, -0.006);
      pieces.push([new T.SphereGeometry(0.0062, 10, 6).translate(pin.x, pin.y, pin.z), p.brass]);
    }
  }
  const guige = [-0.12, -0.08, -0.03, 0, 0.03, 0.08, 0.12].map((x) =>
    point(x, 0.17 - 0.11 * (1 - (x / 0.12) ** 2), -0.012 - 0.01 * (1 - (x / 0.12) ** 2)));
  pieces.push([new T.TubeGeometry(new T.CatmullRomCurve3(guige), 24, 0.006, 6, false).scale(1, 1, 1), p.hide]);
  for (const x of [-0.12, 0.12]) {
    const pin = point(x, 0.17, -0.004);
    pieces.push([new T.SphereGeometry(0.008, 10, 6).translate(pin.x, pin.y, pin.z), p.brass]);
  }
  return tagShield(pieces, p.lining, [p.hide]);
}

/** Same ring lofting as Tools.sculpt, but returning geometry for posing. */
function loft(rows: [number, number, number][], count = 12, dz = 0) {
  const v: number[] = [], idx: number[] = [];
  rows.forEach(([y, rx, rz], i) => {
    for (let j = 0; j < count; j++) {
      const a = (2 * Math.PI * j) / count;
      v.push(rx * Math.sin(a), y, dz + rz * Math.cos(a));
      if (i) {
        const a0 = (i - 1) * count + j, b = (i - 1) * count + ((j + 1) % count);
        idx.push(a0, b, a0 + count, b, b + count, a0 + count);
      }
    }
  });
  const last = (rows.length - 1) * count;
  for (let j = 1; j < count - 1; j++) idx.push(0, j + 1, j, last, last + j, last + j + 1);
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(v, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const band = (y: number, r: number, h: number) => loft([[y - h, r * 0.97, r * 0.97], [y, r, r], [y + h, r * 0.97, r * 0.97]], 16);

/** Arming sword or poisoned dagger, blade flat facing the palm, edge leading. */
function sword(p: Palette, blade: number, poison: boolean): Piece[] {
  const out: Piece[] = [];
  // Plain forged steel; the poison is a dark green smear in the fuller.
  const steel = poison ? 0xb4bab0 : 0xd1d6d9;
  out.push([loft([[-0.074, 0.0165, 0.0165], [-0.02, 0.0172, 0.0172], [0.044, 0.0158, 0.0158]], 12), p.hide]);
  // Wire binding: a few raised turns on the grip read as a wrapped handle.
  for (const y of [-0.058, -0.04, 0.02, 0.036]) out.push([band(y, 0.0178, 0.0035), p.shade]);
  out.push([new T.OctahedronGeometry(0.028).scale(1, 1.15, 0.8).translate(0, -0.094, 0), p.brass]);
  const guard = new T.CatmullRomCurve3([new T.Vector3(-0.1, 0.064, 0), new T.Vector3(0, 0.05, 0), new T.Vector3(0.1, 0.064, 0)]);
  out.push([new T.TubeGeometry(guard, 12, 0.011, 8), p.brass]);
  for (const d of [-1, 1]) out.push([new T.IcosahedronGeometry(0.015, 1).translate(0.1 * d, 0.066, 0), p.edge]);
  out.push([band(0.058, 0.02, 0.006), p.brass]);
  // Diamond-section blade: ricasso, long taper, point. Faceted on purpose.
  const lathe = new T.LatheGeometry(
    [[0.001, 0.056], [0.034, 0.058], [0.034, 0.092], [0.024, blade - 0.09], [0.001, blade]].map(([w, h]) => new T.Vector2(w, h)),
    4,
  );
  out.push([lathe.rotateY(Math.PI / 4).toNonIndexed().scale(1, 1, 0.26), steel]);
  // Fuller on both flats.
  for (const z of [-1, 1])
    out.push([new T.BoxGeometry(0.0055, blade * 0.62, 0.002).translate(0, 0.09 + blade * 0.31, z * 0.0082), poison ? 0x3f5a22 : p.shade]);
  return out;
}

/** The tower guardian's war hammer: head in line with the swing, spike behind. */
function hammer(p: Palette): Piece[] {
  const out: Piece[] = [];
  out.push([new T.CylinderGeometry(0.023, 0.026, 0.76, 12).translate(0, 0.18, 0), p.hide]);
  for (const y of [-0.185, -0.07, 0.07, 0.37, 0.41, 0.6]) out.push([band(y, 0.031, y > 0.3 ? 0.012 : 0.006), p.brass]);
  // Head: a squat block with a striking face forward and a beak behind.
  out.push([new RoundedBoxGeometry(0.17, 0.13, 0.13, 2, 0.02).translate(0.0, 0.535, 0), p.iron]);
  // The striking face: the same dark forged iron, only its rim rubbed bright.
  out.push([new RoundedBoxGeometry(0.05, 0.16, 0.16, 2, 0.016).translate(0.095, 0.535, 0), p.iron]);
  out.push([new T.ConeGeometry(0.05, 0.15, 4).rotateZ(Math.PI / 2).rotateX(Math.PI / 4).scale(1, 1, 0.7).translate(-0.155, 0.535, 0), p.edge]);
  for (const z of [-1, 1]) out.push([new T.OctahedronGeometry(0.04).scale(1, 1, 0.45).translate(0, 0.535, z * 0.068), p.brass]);
  out.push([new T.ConeGeometry(0.022, 0.08, 4).translate(0, 0.64, 0), p.edge]);
  return out;
}

/** Recurve bow, grip at the origin, limbs sweeping back along -X to the string. */
function bow(p: Palette): Piece[] {
  const out: Piece[] = [];
  const curve = new T.CatmullRomCurve3([
    new T.Vector3(-0.14, -0.401, 0),
    new T.Vector3(-0.141, -0.344, 0),
    new T.Vector3(-0.01, -0.22, 0),
    new T.Vector3(0, 0, 0),
    new T.Vector3(-0.01, 0.22, 0),
    new T.Vector3(-0.141, 0.344, 0),
    new T.Vector3(-0.14, 0.401, 0),
  ]);
  // Limbs taper from the riser to slim tips, flattened across the bow's
  // face, so it reads as a bow rather than a staff.
  const limbs = new T.TubeGeometry(curve, 48, 0.0125, 10, false);
  const lp = limbs.getAttribute("position"), ring = 11;
  for (let i = 0; i < lp.count; i++) {
    const t = Math.floor(i / ring) / 48, c = curve.getPointAt(t);
    const k = 0.42 + 0.58 * (1 - Math.abs(2 * t - 1)) ** 0.7;
    const v = new T.Vector3().fromBufferAttribute(lp, i).sub(c);
    v.z *= 1.15;
    v.x *= 0.8;
    lp.setXYZ(i, c.x + v.x * k, c.y + v.y * k, c.z + v.z * k);
  }
  limbs.computeVertexNormals();
  out.push([limbs, p.hide]);
  out.push([new T.CylinderGeometry(0.0172, 0.0172, 0.075, 12), p.lining]);
  for (const t of [0.065, 0.39, 0.61, 0.935]) {
    const at = curve.getPointAt(t);
    const r = 0.0125 * (0.42 + 0.58 * (1 - Math.abs(2 * t - 1)) ** 0.7) + 0.0014;
    const b = new T.CylinderGeometry(r, r, 0.012, 10).scale(0.8, 1, 1.15);
    b.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), curve.getTangentAt(t)));
    out.push([b.translate(at.x, at.y, at.z), p.brass]);
  }
  out.push([new T.CylinderGeometry(0.0018, 0.0018, 0.802, 5).translate(-0.14, 0, 0), p.lining]);
  return out;
}

/** Spear grip in the arm's fitted space, read by armyFigures to seat the war spear. */
export const KNIGHT_SPEAR = {
  /** Spear orientation relative to the elbow bone (Euler XYZ), as authored. */
  rotation: new T.Euler(0.26, -0.43, -0.12),
  /** Offset of the fist centre from the old wrist point, pre-fit space. Set when the knight is built. */
  offset: new T.Vector3(),
};

function mirrorX(g: T.BufferGeometry) {
  g.scale(-1, 1, 1);
  const idx = g.index;
  if (idx)
    for (let i = 0; i < idx.count; i += 3) {
      const a = idx.getX(i);
      idx.setX(i, idx.getX(i + 1));
      idx.setX(i + 1, a);
    }
  else g.computeVertexNormals();
  return g;
}

/**
 * Builds the hand at the end of one forearm, and whatever it holds.
 * Call between handProps(true) and handProps(false).
 *
 * @param s      +1 the figure's left (+X) arm, which carries the weapon; -1 the other.
 * @param wrist  end of the forearm, where the cuff stops.
 * @param elbow  elbow centre; with `wrist` it gives the forearm direction.
 */
export function templarHand(
  { add }: Pick<Tools, "add">,
  s: 1 | -1,
  rank: PieceKind,
  p: Palette,
  elbow: T.Vector3,
  wrist: T.Vector3,
  shield: boolean,
) {
  const side = s;
  const forearm = wrist.clone().sub(elbow).normalize();
  // The queen's hands are bare: the fleshy hand with nails, smaller and a
  // little narrower than the gauntlets (a thin glove hand in skin tone read
  // as bone).
  const lady = rank === "q";
  const style = lady ? "skin" : "gauntlet";
  // The rook's big mailed fists suit its bulk; the others' gauntlets are 10% smaller.
  // Then all a further tenth smaller (bare hands 8%), for a man's proportions
  // rather than a miniature's (anatomy/proportions).
  const length = (rank === "r" ? 0.16 : lady ? 0.106 : 0.138 * 0.9) * (lady ? 0.92 : 0.9);
  const colorOf = (role: HandPart["role"]) =>
    role === "plate" ? p.iron
      : role === "leather" || role === "skin" ? (lady ? p.lining : p.hide)
        : role === "nail" ? LADY_NAIL
          : role === "trim" ? p.brass
            : p.shade;
  const slender = (hand: Hand) => {
    // Narrow the palm across the knuckles (canonical +Y) without changing the wrap radius.
    if (!lady) return hand;
    for (const part of hand.parts) part.geometry.scale(1, 0.92, 0.95);
    hand.wrist.y *= 0.92;
    hand.wrist.z *= 0.95;
    return hand;
  };
  const put = (g: T.BufferGeometry, color: number, m: T.Matrix4) => {
    g.applyMatrix4(m);
    g.userData.posed = true;
    add(g, color, 0, 0, 0);
  };
  const putHand = (hand: Hand) => {
    for (const part of hand.parts) {
      part.geometry.userData.posed = true;
      add(part.geometry, colorOf(part.role), 0, 0, 0);
    }
  };
  // The wrist sits just inside the end of the forearm cuff.
  const seat = wrist.clone().addScaledVector(forearm, 0.012);

  function hold(radius: number, axis: T.Vector3, pieces: Piece[], mirror = false) {
    const hand = slender(buildHand(style, { kind: "grip", radius }, side, length));
    const m = handMatrix(side, new T.Vector3(), axis, forearm);
    const reach = hand.wrist.clone().applyMatrix4(m);
    m.setPosition(seat.clone().sub(reach));
    placeHand(hand, m);
    putHand(hand);
    for (const [g, c] of pieces) put(mirror ? mirrorX(g) : g, c, m);
    return m;
  }
  function empty() {
    const hand = slender(buildHand(style, { kind: "relaxed" }, side, length));
    const palm = new T.Vector3(-s, -0.25, 0.15);
    placeHand(hand, wristMatrix(side, hand, seat, forearm, palm));
    putHand(hand);
  }

  const up = (x: number, y: number, z: number) => new T.Vector3(x * s, y, z).normalize();
  if (s === 1) {
    if (rank === "r") hold(0.025, up(0.06, 1, 0.16), hammer(p));
    else if (rank === "k") hold(0.0168, up(0.12, 1, 0.22), sword(p, 0.68, false));
    else if (rank === "p") hold(0.0168, up(0.16, 0.86, 0.48), sword(p, 0.5, false));
    else if (rank === "q") hold(0.0168, up(0.4, 0.86, 0.3), sword(p, 0.34, true));
    else if (rank === "n") {
      // The war spear is its own animated mesh (armyFigures); close the fist on its shaft.
      const d = new T.Vector3(0, 1, 0).applyEuler(KNIGHT_SPEAR.rotation);
      const axis = new T.Vector3(d.x / 0.795, d.y, d.z / 0.9).normalize();
      const m = hold(0.023, axis, []);
      KNIGHT_SPEAR.offset.setFromMatrixPosition(m).sub(wrist);
    } else if (shield) hold(0.0065, up(0, 1, 0.05), []);
    else empty();
  } else {
    if (rank === "b") hold(0.0172, up(0, 1, 0.1), bow(p), true);
    // The queen carries a lit candle on a brass dish (anatomy/candle).
    else if (rank === "q") hold(0.0078, candleAxis(), chamberstick(p.brass));
    else if (rank === "p" && shield) hold(0.014, up(0, 1, 0.05), kiteShield(p));
    else if (rank === "k" && shield) hold(0.014, up(0, 1, 0.05), heaterShield(p));
    else if (shield) hold(0.0065, up(0, 1, 0.05), []);
    else empty();
  }
}
