import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { staffGarland } from "./queenFlowers";
import type { PieceKind } from "../../core/types";
import { wizardLift } from "../portraits";

/**
 * Wizard staff heads that show each caster's power. dress() folds the carved
 * head of the pawn's, rook's and bishop's staff back into a plain shaft;
 * this adds the rook's and bishop's new heads on top of that shaft:
 *
 * - rook: gnarled roots gripping one tall, glowing earth crystal, on a
 *   dark wooden shaft (dress() stains it),
 * - bishop: a bronze brazier cage holding a living, flickering flame.
 *
 * - king: a monk's ringed staff, a gold loop hung with rings around an orb
 *   of holy light,
 * - queen: a silver crescent moon cradling a glowing star.
 *
 * The pawn's stays plain; the knight keeps the carved head. Heads are rigid
 * children of the right forearm, which the staff is skinned to.
 */

/** Where the plain shaft ends (source units, before the 0.664 figure scale). */
export const SHAFT_END = 1.482;

// The staff's centre line in the source sculpt, fitted below the hand.
const axis = (h: number) => [-0.3754 - 0.064 * h, 0.1146 + 0.018 * h];
// dress() narrows the queen's robe (and staff) to 0.89 across and widens the
// king's to 1.06; the head must sit on the same, scaled shaft.
const staffWidth = (rank: PieceKind) => (rank === "q" ? 0.89 : rank === "k" ? 1.06 : 1);
const onStaff = (h: number, rank: PieceKind) => {
  const [x, z] = axis(h);
  const y = h * 0.664;
  return new T.Vector3(x * 0.664 * staffWidth(rank), y + wizardLift(y), z * 0.664);
};

export const hasStaffHead = (rank: PieceKind) => rank === "r" || rank === "b" || rank === "k" || rank === "q";

/** Centre of the head in figure space: where spells gather (StaffFocus). */
export function staffHeadCentre(rank: PieceKind) {
  const base = onStaff(SHAFT_END, rank), up = onStaff(SHAFT_END + 0.1, rank).sub(base).normalize();
  return base.addScaledVector(up, rank === "k" ? 0.082 : rank === "q" ? 0.064 : 0.055);
}

export function addStaffHead(scene: T.Group, rank: PieceKind, white: boolean) {
  if (!hasStaffHead(rank)) return;
  scene.updateMatrixWorld(true);
  const forearm = scene.getObjectByName("ElbowR");
  if (!forearm) return;
  const base = onStaff(SHAFT_END, rank);
  const up = onStaff(SHAFT_END + 0.1, rank).sub(base).normalize();
  // Head-local frame (+y along the shaft) into the forearm's bind frame.
  const place = new T.Matrix4()
    .copy(forearm.matrixWorld)
    .invert()
    .multiply(
      new T.Matrix4().compose(base, new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), up), new T.Vector3(1, 1, 1)),
    );
  const mesh = (parts: T.BufferGeometry[], mat: T.Material, name: string) => {
    const geo = mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!;
    geo.computeVertexNormals();
    geo.applyMatrix4(place);
    // Keep the game's faction tint and wear maps off these: they carry their
    // own colours, and the flame's basic material has no slots for wear maps.
    mat.userData.portrait = true;
    // ...and the game's hover highlight (pieces.ts) off their glow.
    mat.userData.ownGlow = true;
    const m = new T.Mesh(geo, mat);
    m.name = name;
    m.castShadow = true;
    forearm.add(m);
    return m;
  };
  if (rank === "r") crystalHead(mesh, white);
  else if (rank === "b") fireHead(mesh, white);
  else if (rank === "k") monkHead(mesh, white);
  else moonHead(mesh, white);
  scene.updateMatrixWorld(true);
}

/** Fit an eyepiece to the sage portrait, in scan coordinates. */
export function fitMonocle(scene: T.Group) {
  const face = scene.getObjectByName("Portrait-sage");
  if (!face) return;
  const rim = new T.MeshStandardMaterial({ color: 0xd9aa59, metalness: 0.64, roughness: 0.32 });
  const glass = new T.MeshStandardMaterial({ color: 0xb0e1ec, transparent: true, opacity: 0.2, roughness: 0.16, depthWrite: false });
  rim.userData.portrait = glass.userData.portrait = true;
  const ring = new T.TorusGeometry(0.019, 0.0019, 8, 40);
  const lug = new T.TorusGeometry(0.004, 0.0015, 5, 12).translate(0.016, -0.014, 0);
  const wire = new T.CatmullRomCurve3([
    new T.Vector3(0.016, -0.018, 0), new T.Vector3(0.025, -0.047, 0.003),
    new T.Vector3(0.039, -0.059, -0.01), new T.Vector3(0.052, -0.04, -0.039),
    new T.Vector3(0.078, -0.005, -0.059), new T.Vector3(0.082, 0.011, -0.074),
    new T.Vector3(0.064, 0.009, -0.083),
  ]);
  const frame = new T.Mesh(mergeGeometries([ring, lug, new T.TubeGeometry(wire, 24, 0.00125, 5)])!, rim);
  frame.name = "Monocle";
  frame.position.set(0.04, 0.12, 0.095);
  frame.rotation.set(-0.09, 0.395, 0);
  frame.add(new T.Mesh(new T.CircleGeometry(0.0185, 40), glass));
  face.add(frame);
}

/** The carved crook remains on the scanned shaft. Sparks live in the
 * moving focus frame, so their timing works on cloned figures too. */
export function chargeCrook(scene: T.Group, white: boolean) {
  const focus = scene.getObjectByName("StaffFocus");
  if (!focus) return;
  const spark = new T.MeshBasicMaterial({
    color: white ? 0xa2e5ff : 0xb0bbff, toneMapped: false,
    blending: T.AdditiveBlending, transparent: true, depthWrite: false,
  });
  spark.userData.ownGlow = spark.userData.portrait = true;
  const segment = (pts: number[][], radius: number) => {
    const path = new T.CurvePath<T.Vector3>();
    const v = pts.map(([x,y,z]) => new T.Vector3(x,y,z));
    for (let i = 1; i < v.length; i++) path.add(new T.LineCurve3(v[i-1],v[i]));
    return new T.TubeGeometry(path, 18, radius, 5);
  };
  const arcs = [
    [[-0.019,0.015,0],[-0.041,0.005,0.009],[-0.031,-0.016,0.012],[-0.053,-0.024,0.01],[-0.037,-0.047,0.006],[0.01,-0.059,0]],
    [[0.012,0.018,0],[0.031,0.043,0.004],[0.048,0.024,0.009],[0.062,0.03,0.012],[0.072,0.004,0.004],[0.043,-0.01,0]],
  ];
  arcs.forEach((points, i) => {
    const dir = i ? 1 : -1;
    const branch = [points[2], [0.026*dir,0.003,0.023], [0.018*dir,-0.008,0.018], [0,-0.014,0.006]];
    const bolt = new T.Mesh(mergeGeometries([segment(points,0.0026), segment(branch,0.0016)])!, spark);
    bolt.name = "StaticArc" + i;
    focus.add(bolt);
  });
}

type Build = (parts: T.BufferGeometry[], mat: T.Material, name: string) => T.Mesh;

/** A slow breathing glow: an additive shell that swells and fades. */
function glow(mesh: Build, radius: number, y: number, color: number, name: string, seed: number) {
  const halo = mesh(
    [new T.SphereGeometry(radius, 16, 12).translate(0, y, 0)],
    new T.MeshBasicMaterial({ color, transparent: true, opacity: 0.32, blending: T.AdditiveBlending, depthWrite: false }),
    name,
  );
  halo.geometry.computeBoundingBox();
  const pivot = halo.geometry.boundingBox!.getCenter(new T.Vector3());
  halo.geometry.translate(-pivot.x, -pivot.y, -pivot.z);
  halo.position.copy(pivot);
  halo.onBeforeRender = () => {
    const t = performance.now() / 1000 + seed;
    halo.scale.setScalar(1 + 0.14 * Math.sin(t * 2.1) + 0.05 * Math.sin(t * 5.3));
    (halo.material as T.MeshBasicMaterial).opacity = 0.26 + 0.1 * Math.sin(t * 2.1);
  };
}

function monkHead(mesh: Build, white: boolean) {
  // A khakkhara: a gold collar and lotus socket, a tall pointed loop facing
  // forward, six rings hung on its shoulders, a finial spire, and an orb of
  // holy light floating in the loop.
  const gold: T.BufferGeometry[] = [
    new T.CylinderGeometry(0.0115, 0.0105, 0.018, 12).translate(0, 0.004, 0),
    new T.TorusGeometry(0.012, 0.0028, 6, 16).rotateX(Math.PI / 2).translate(0, 0.014, 0),
    new T.LatheGeometry([[0.004, 0.012], [0.012, 0.018], [0.016, 0.026], [0.006, 0.03]].map(([r, y]) => new T.Vector2(r, y)), 12),
  ];
  // The loop: a ring drawn up into a pointed arch.
  const loop = new T.TorusGeometry(0.046, 0.0042, 8, 40);
  const p = loop.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    const peak = Math.max(0, y / 0.046) ** 3;
    p.setXY(i, x * (1 - 0.35 * peak), y * 1.12 + 0.012 * peak);
  }
  gold.push(loop.translate(0, 0.078, 0));
  // Finial: a lotus bud and spike above the arch.
  gold.push(new T.SphereGeometry(0.0075, 10, 8).scale(1, 1.3, 1).translate(0, 0.143, 0));
  gold.push(new T.ConeGeometry(0.0045, 0.026, 8).translate(0, 0.162, 0));
  // Six rings, three to a side, threaded on the arch's shoulders.
  for (const s of [-1, 1])
    for (let k = 0; k < 3; k++) {
      const a = -0.35 + k * 0.42, cx = s * 0.05 * Math.cos(a), cy = 0.078 + 0.05 * Math.sin(a);
      gold.push(new T.TorusGeometry(0.011, 0.0017, 6, 18).rotateY(Math.PI / 2).translate(cx + s * 0.004, cy - 0.011, 0));
    }
  mesh(gold, new T.MeshStandardMaterial({ color: white ? 0xe0b25a : 0xb88a3e, metalness: 0.9, roughness: 0.26 }), "StaffKhakkhara");
  mesh(
    [new T.SphereGeometry(0.019, 18, 14).translate(0, 0.082, 0)],
    new T.MeshStandardMaterial({ color: 0xfff3d2, emissive: 0xffd98a, emissiveIntensity: 2.4, roughness: 0.2 }),
    "StaffHolyOrb",
  );
  glow(mesh, 0.034, 0.082, 0xffd98a, "StaffHolyGlow", 0);
}

function moonHead(mesh: Build, white: boolean) {
  mesh([staffGarland(white)], new T.MeshStandardMaterial({
    vertexColors: true, side: T.DoubleSide, roughness: 0.68,
  }), "QueenStaffGarland");
  // A celestial wand: a silver crescent moon, horns up, tapering to points,
  // cradling a glowing four-pointed star; gems hang from the horn tips.
  const arc = 1.38 * Math.PI, R = 0.042;
  const moon = new T.TorusGeometry(R, 0.0085, 10, 48, arc);
  const p = moon.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const phi = Math.atan2(y, x), c = new T.Vector2(Math.cos(phi) * R, Math.sin(phi) * R);
    let u = phi / arc;
    if (u < 0) u += (2 * Math.PI) / arc;
    const f = 0.18 + 0.82 * Math.sin(Math.PI * Math.min(1, Math.max(0, u))) ** 0.8;
    // Thicker in the belly, pushed outward so the inner edge stays round.
    p.setXYZ(i, c.x + (x - c.x) * f + 0.006 * f * Math.cos(phi), c.y + (y - c.y) * f + 0.006 * f * Math.sin(phi), z * f);
  }
  moon.rotateZ(-Math.PI / 2 - arc / 2).translate(0, 0.064, 0);
  const silver: T.BufferGeometry[] = [
    moon,
    new T.CylinderGeometry(0.0105, 0.0095, 0.016, 12).translate(0, 0.004, 0),
    new T.SphereGeometry(0.009, 12, 8).translate(0, 0.016, 0),
  ];
  mesh(silver, new T.MeshStandardMaterial({ color: white ? 0xdfe3ea : 0xa9b0c0, metalness: 0.95, roughness: 0.2 }), "StaffMoon");
  // The star: two long crossed diamonds and two short ones, around an orb.
  const star = [
    new T.OctahedronGeometry(1, 0).scale(0.0055, 0.034, 0.004),
    new T.OctahedronGeometry(1, 0).scale(0.026, 0.0055, 0.004),
    new T.OctahedronGeometry(1, 0).scale(0.016, 0.0035, 0.003).rotateZ(Math.PI / 4),
    new T.OctahedronGeometry(1, 0).scale(0.016, 0.0035, 0.003).rotateZ(-Math.PI / 4),
    new T.SphereGeometry(0.012, 14, 10),
  ].map((g) => g.translate(0, 0.066, 0));
  for (const s of [-1, 1]) {
    const a = -Math.PI / 2 + s * (arc / 2), tip = new T.Vector3(R * Math.cos(a), 0.064 + R * Math.sin(a), 0);
    star.push(new T.OctahedronGeometry(0.0055, 0).scale(1, 1.6, 1).translate(tip.x, tip.y - 0.012, 0));
  }
  mesh(
    star,
    new T.MeshStandardMaterial({ color: 0xf6e8ff, emissive: 0xc58cff, emissiveIntensity: 2.2, roughness: 0.15 }),
    "StaffStar",
  );
  glow(mesh, 0.03, 0.066, 0xc58cff, "StaffStarGlow", 1.7);
}

function crystalHead(mesh: Build, white: boolean) {
  // Gnarled roots twist up out of the shaft and grip the crystal's base,
  // leaving the stone itself bare and shining above them.
  const wood: T.BufferGeometry[] = [new T.SphereGeometry(0.0145, 8, 6).scale(1, 0.9, 1).translate(0, 0.004, 0)];
  for (let k = 0; k < 5; k++) {
    const a = (k * 2 * Math.PI) / 5 + 0.3;
    const at = (r: number, y: number, twist: number) => new T.Vector3(r * Math.cos(a + twist), y, r * Math.sin(a + twist));
    const curve = new T.CatmullRomCurve3([at(0.006, -0.012, -0.6), at(0.013, 0.006, -0.2), at(0.017, 0.024, 0.25), at(0.0135, 0.04, 0.6), at(0.009, 0.05, 0.85)]);
    const tube = new T.TubeGeometry(curve, 12, 1, 5);
    // Taper each root toward its tip.
    const p = tube.getAttribute("position"), c = new T.Vector3();
    for (let i = 0; i < p.count; i++) {
      const t = Math.floor(i / 6) / 12;
      c.copy(curve.getPointAt(Math.min(1, t)));
      const r = 0.0052 * (1 - 0.65 * t);
      p.setXYZ(i, c.x + (p.getX(i) - c.x) * r, c.y + (p.getY(i) - c.y) * r, c.z + (p.getZ(i) - c.z) * r);
    }
    wood.push(tube);
  }
  mesh(wood, new T.MeshStandardMaterial({ color: white ? 0x5a4230 : 0x3a2a20, roughness: 0.9 }), "StaffRoots");
  // One tall hexagonal crystal, a smaller one leaning off its shoulder.
  const crystal = (r: number, length: number, tiltX: number, tiltZ: number, x: number, z: number) => [
    new T.CylinderGeometry(r * 0.94, r * 0.8, length, 6).translate(0, length / 2, 0).rotateX(tiltX).rotateZ(tiltZ).translate(x, 0.014, z),
    new T.ConeGeometry(r * 0.94, r * 2.2, 6).translate(0, length + r * 1.1, 0).rotateX(tiltX).rotateZ(tiltZ).translate(x, 0.014, z),
  ];
  mesh(
    [...crystal(0.0155, 0.062, 0, 0.04, 0, 0), ...crystal(0.007, 0.026, 0.3, -0.55, -0.009, 0.004), ...crystal(0.0055, 0.02, -0.5, 0.45, 0.008, -0.005)],
    new T.MeshStandardMaterial({
      color: white ? 0xa6f7e2 : 0x7fe6c4,
      emissive: white ? 0x2ad3b0 : 0x1fae88,
      emissiveIntensity: 1.6,
      roughness: 0.1,
      metalness: 0.05,
      flatShading: true,
    }),
    "StaffCrystal",
  );
}

function fireHead(mesh: Build, white: boolean) {
  // A bronze brazier: a flared cup with a lip, four tines caging the flame.
  const cup = new T.LatheGeometry(
    [
      [0.0058, -0.004],
      [0.009, 0.004],
      [0.017, 0.018],
      [0.022, 0.03],
      [0.0245, 0.034],
      [0.021, 0.0355],
      [0.017, 0.03],
    ].map(([r, y]) => new T.Vector2(r, y)),
    14,
  );
  const metal: T.BufferGeometry[] = [cup, new T.TorusGeometry(0.0085, 0.0022, 5, 14).rotateX(Math.PI / 2).translate(0, 0.004, 0)];
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 + Math.PI / 4;
    const at = (r: number, y: number) => new T.Vector3(r * Math.cos(a), y, r * Math.sin(a));
    metal.push(new T.TubeGeometry(new T.CatmullRomCurve3([at(0.022, 0.032), at(0.028, 0.055), at(0.02, 0.08), at(0.008, 0.092)]), 10, 0.0021, 5));
  }
  mesh(metal, new T.MeshStandardMaterial({ color: white ? 0x9a6a36 : 0x5a3a26, metalness: 0.75, roughness: 0.42 }), "StaffBrazier");
  // Embers glowing in the cup.
  mesh(
    [new T.SphereGeometry(0.018, 10, 6).scale(1, 0.35, 1).translate(0, 0.028, 0)],
    new T.MeshStandardMaterial({ color: 0x3a120a, emissive: 0xff4a12, emissiveIntensity: 1.4, roughness: 0.8 }),
    "StaffEmbers",
  );
  // The flame: teardrop tongues, an orange body around a yellow-white core.
  const tongue = (height: number, radius: number, lean: number, turn: number, x: number, z: number) => {
    const profile: T.Vector2[] = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      profile.push(new T.Vector2(radius * Math.sin(Math.PI * Math.min(1, t * 1.6)) ** 0.7 * (1 - t) ** 0.55 + 0.0004, height * t));
    }
    const g = new T.LatheGeometry(profile, 10);
    // Lick sideways toward the tip, as a flame does.
    const p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const t = p.getY(i) / height;
      p.setX(i, p.getX(i) + lean * t * t * Math.cos(turn));
      p.setZ(i, p.getZ(i) + lean * t * t * Math.sin(turn));
    }
    return g.translate(x, 0.026, z);
  };
  const outer = [
    tongue(0.07, 0.019, 0.008, 0.6, 0, 0),
    tongue(0.046, 0.011, 0.012, 2.4, 0.007, 0.004),
    tongue(0.05, 0.011, 0.012, 4.3, -0.006, 0.005),
    tongue(0.04, 0.009, 0.01, 5.6, 0.002, -0.008),
  ];
  const fire = (color: number, opacity: number) =>
    new T.MeshBasicMaterial({ color, transparent: true, opacity, blending: T.AdditiveBlending, depthWrite: false });
  const body = mesh(outer, fire(white ? 0xff6a1c : 0xff4a14, 0.85), "StaffFlame");
  const core = mesh([tongue(0.045, 0.011, 0.004, 1.2, 0, 0)], fire(0xffd776, 0.95), "StaffFlameCore");
  // Flicker: each tongue layer breathes at its own uneven rate.
  const flicker = (m: T.Mesh, seed: number) => {
    m.geometry.computeBoundingBox();
    const pivot = m.geometry.boundingBox!.getCenter(new T.Vector3());
    m.geometry.translate(-pivot.x, -pivot.y, -pivot.z);
    m.position.copy(pivot);
    m.onBeforeRender = () => {
      const t = performance.now() / 1000 + seed;
      const s = 1 + 0.12 * Math.sin(t * 13.1) + 0.07 * Math.sin(t * 21.7 + 1.3);
      m.scale.set(1 + 0.05 * Math.sin(t * 9.3), s, 1 + 0.05 * Math.cos(t * 11.1));
    };
  };
  flicker(body, 0);
  flicker(core, 2.7);
}

// A flat, plain-gold texel of the shaft in robes.webp (as portraits.ts measured).
const SHAFT_GOLD: [number, number] = [0.83, 0.6549];

/**
 * The gold staffs of the king and queen: the scanned shaft's UVs cross a
 * seam and a band of grey trim, and its baked vertex shade runs from near
 * black to blown out, so it reads blotchy. Give the visible shaft (below
 * the hand, and the head dress() folded into it) one even, polished gold.
 * Call after dress(), while the robe is in its bind pose.
 */
export function polishShaft(scene: T.Object3D, rank: PieceKind) {
  const robes = scene.getObjectByName("robes") as T.SkinnedMesh | undefined;
  if (!robes?.isSkinnedMesh) return;
  const forearm = robes.skeleton.bones.findIndex((b) => b.name === "ElbowR");
  const geo = robes.geometry;
  const pos = geo.getAttribute("position"), uv = geo.getAttribute("uv"), color = geo.getAttribute("color");
  const si = geo.getAttribute("skinIndex"), sw = geo.getAttribute("skinWeight");
  if (!uv || !color) return;
  const painted = (i: number) => {
    const u = uv.getX(i), v = uv.getY(i);
    return u > 0.8 && u < 0.86 && v > 0.63 && v < 0.7;
  };
  for (let i = 0; i < pos.count; i++) {
    let w = 0;
    for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === forearm) w += sw.getComponent(i, k);
    if (w < 0.5) continue;
    const y = pos.getY(i);
    // Robe space is the source sculpt before its 0.664 figure scale.
    const [ax, az] = axis(y / 0.664);
    const r = Math.hypot(pos.getX(i) - ax * 0.664 * staffWidth(rank), pos.getZ(i) - az * 0.664);
    if (r >= 0.0125 || !(y < 0.76 || painted(i))) continue;
    uv.setXY(i, SHAFT_GOLD[0], SHAFT_GOLD[1]);
    // An even shade with a faint lengthwise lustre, not baked blotches.
    const k = 1.02 + 0.05 * Math.sin(y * 31);
    color.setXYZ(i, k, k, k);
  }
  uv.needsUpdate = true;
  color.needsUpdate = true;
}
