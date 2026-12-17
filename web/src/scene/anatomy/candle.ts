import * as T from "three";

/**
 * The Templar queen's chamberstick: a brass dish on a short stem, held in
 * the fist like a handle, with a beeswax candle burning on it.
 *
 * The candle is modelled in the hand's frame (origin at the fist, +Y up the
 * stem), as templarArms expects. The flame itself is not part of the merged
 * figure: it glows, flickers and stays upright, so it is its own small mesh,
 * hung from the forearm at the wick. A tiny bead of a reserved colour on the
 * wick marks where that is after the figure is fitted and bound.
 */

/** Reserved colour for the wick-top marker bead (nothing else uses it). */
export const WICK_MARK = 0xfff4c0;
export const WAX = 0xefe6dc;
const WICK = 0x2a2018;

/** Tilt of the stem in the hand's bind pose, so it stands upright once the
 *  rig bends the elbow to carry it (armyRig: CANDLE_CARRY). The forearm
 *  already leans forward in the bind pose; this brings it level, the elbow
 *  bent at her side and the dish held before her at the bust, the fist
 *  closed round the stem under the dish and the flame well below her face. */
export const CANDLE_CARRY = { arm: -0.08, elbow: -0.42 };
export const candleAxis = () => {
  const lift = -(CANDLE_CARRY.arm + CANDLE_CARRY.elbow);
  return new T.Vector3(0, Math.cos(lift), Math.sin(lift));
};

export function chamberstick(brass: number): [T.BufferGeometry, number][] {
  const out: [T.BufferGeometry, number][] = [];
  // Stem through the fist, a knop below it, a drip pan on top.
  out.push([new T.CylinderGeometry(0.0072, 0.0082, 0.085, 10).translate(0, 0.004, 0), brass]);
  out.push([new T.SphereGeometry(0.0115, 10, 8).scale(1, 0.8, 1).translate(0, -0.042, 0), brass]);
  out.push([new T.SphereGeometry(0.01, 10, 8).scale(1, 0.6, 1).translate(0, 0.043, 0), brass]);
  out.push([
    new T.LatheGeometry(
      [[0.004, 0.046], [0.04, 0.047], [0.052, 0.05], [0.057, 0.056], [0.055, 0.058], [0.05, 0.053], [0.016, 0.051]].map(
        ([r, y]) => new T.Vector2(r * 1.12, y),
      ),
      28,
    ),
    brass,
  ]);
  out.push([new T.TorusGeometry(0.063, 0.003, 6, 32).rotateX(Math.PI / 2).translate(0, 0.057, 0), brass]);
  // A socket cup, the candle, wax runs down its side and a pool at its foot.
  out.push([new T.CylinderGeometry(0.016, 0.014, 0.012, 14).translate(0, 0.057, 0), brass]);
  // A taller, thicker taper than life, so it reads from across the board.
  out.push([new T.CylinderGeometry(0.0135, 0.0142, 0.088, 14).translate(0, 0.107, 0), WAX]);
  out.push([new T.SphereGeometry(0.0135, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.28, 1).translate(0, 0.151, 0), WAX]);
  for (const [a, len] of [[0.4, 0.04], [2.3, 0.026], [4.1, 0.052]]) {
    const run = new T.CapsuleGeometry(0.0036, len, 3, 6);
    out.push([run.translate(0.0135 * Math.sin(a), 0.15 - len / 2, 0.0135 * Math.cos(a)), WAX]);
  }
  out.push([new T.SphereGeometry(0.02, 12, 6).scale(1, 0.18, 1).translate(0.004, 0.064, 0.003), WAX]);
  out.push([new T.CylinderGeometry(0.0014, 0.0017, 0.012, 5).translate(0, 0.158, 0), WICK]);
  out.push([new T.SphereGeometry(0.0022, 6, 4).translate(0, 0.164, 0), WICK_MARK]);
  return out;
}

/**
 * Hang the flame from the forearm that holds the candle, at the marker bead.
 * Call right after bindArmy, while the skeleton is in its bind pose.
 */
export function lightCandle(scene: T.Object3D) {
  scene.updateMatrixWorld(true);
  const body = scene.getObjectByName("Livery") as T.SkinnedMesh | undefined;
  const forearm = scene.getObjectByName("ElbowR");
  if (!body || !forearm) return;
  const pos = body.geometry.getAttribute("position"), col = body.geometry.getAttribute("color");
  if (!col) return;
  // Shading scales a baked colour but keeps its proportions.
  const mark = new T.Color(WICK_MARK), gr = mark.g / mark.r, br = mark.b / mark.r;
  const sum = new T.Vector3();
  let n = 0;
  for (let i = 0; i < pos.count; i++) {
    const r = col.getX(i);
    if (r < 0.2) continue;
    if (Math.abs(col.getY(i) / r - gr) < 0.03 && Math.abs(col.getZ(i) / r - br) < 0.03) {
      sum.add(new T.Vector3().fromBufferAttribute(pos, i));
      n++;
    }
  }
  if (!n) return;
  const wick = forearm.worldToLocal(body.localToWorld(sum.multiplyScalar(1 / n)));
  const flame = new T.Group();
  flame.name = "CandleFlame";
  flame.position.copy(wick);
  const glowing = (color: number, opacity: number) => {
    const m = new T.MeshBasicMaterial({ color, transparent: true, opacity, blending: T.AdditiveBlending, depthWrite: false });
    // Keep the game's faction tint and hover highlight off the light.
    m.userData.portrait = true;
    m.userData.ownGlow = true;
    return m;
  };
  // A teardrop of flame: a bright core inside a softer, taller envelope.
  const drop = (r: number, h: number) =>
    new T.LatheGeometry(
      Array.from({ length: 9 }, (_, i) => {
        const t = i / 8;
        return new T.Vector2(r * Math.sin(Math.PI * Math.min(1, t * 1.35)) * (1 - t) ** 0.6 + 0.0001, h * t);
      }),
      12,
    );
  // Sized up from life so the light reads at board distance.
  const outer = new T.Mesh(drop(0.0115, 0.05), glowing(0xff9a32, 0.8));
  const core = new T.Mesh(drop(0.0058, 0.028), glowing(0xfff2c4, 0.95));
  const halo = new T.Mesh(new T.SphereGeometry(0.05, 16, 12), glowing(0xffb25a, 0.2));
  halo.position.y = 0.022;
  flame.add(outer, core, halo);
  const up = new T.Quaternion();
  outer.onBeforeRender = () => {
    // Burn upright whatever the arm does, and flicker.
    flame.parent!.getWorldQuaternion(up);
    flame.quaternion.copy(up.invert());
    const t = performance.now() / 1000;
    const f = 1 + 0.12 * Math.sin(t * 13.1) + 0.07 * Math.sin(t * 23.7 + 1.3);
    outer.scale.set(1 / Math.sqrt(f), f, 1 / Math.sqrt(f));
    outer.rotation.z = 0.08 * Math.sin(t * 5.3);
    core.scale.setScalar(0.95 + 0.06 * Math.sin(t * 17.3));
    (halo.material as T.MeshBasicMaterial).opacity = 0.17 + 0.05 * Math.sin(t * 9.1);
  };
  forearm.add(flame);
}
