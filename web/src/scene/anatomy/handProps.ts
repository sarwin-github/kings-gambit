import * as T from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { PieceKind } from "../../core/types";
import { glowMatcap } from "./wizardSurfaces";

/**
 * Props held in the wizards' free hand (the left, ElbowL), raised in a ward:
 *
 * - bishop: a fireball conjured over the open palm, a white-hot core in
 *   orange-red flame shells licking upward, inside a soft graded glow,
 * - rook: a loose ring of rough pebbles suspended over the palm, an earth
 *   mage's power, two with the green-teal glint of his crystal,
 * - knight: a leather-bound tome (see tome below).
 *
 * Props are rigid children of the forearm bone, placed from the hand as it
 * was sculpted (measured off the robe's skin), so they follow the hand
 * through idle, walk, attack and death and survive the board's height
 * normalisation. They are static geometry with plain materials (pieces.ts
 * clones every material per piece, and a clone keeps no shader or render
 * hooks), left out of picking; the glows cast no shadow.
 */

/** The free hand in ElbowL's frame: its centre, fingertip and the forearm axis. */
export function measureHand(scene: T.Object3D) {
  const robes = scene.getObjectByName("robes") as T.SkinnedMesh | undefined;
  if (!robes?.isSkinnedMesh) return null;
  const bones = robes.skeleton.bones;
  const index = bones.findIndex((b) => b.name === "ElbowL");
  if (index < 0) return null;
  const toBone = new T.Matrix4().multiplyMatrices(robes.skeleton.boneInverses[index], robes.bindMatrix);
  const position = robes.geometry.getAttribute("position");
  const skinIndex = robes.geometry.getAttribute("skinIndex");
  const skinWeight = robes.geometry.getAttribute("skinWeight");
  const points: T.Vector3[] = [];
  for (let i = 0; i < position.count; i++) {
    let w = 0;
    for (let k = 0; k < 4; k++) if (skinIndex.getComponent(i, k) === index) w += skinWeight.getComponent(i, k);
    if (w > 0.5) points.push(new T.Vector3().fromBufferAttribute(position, i).applyMatrix4(toBone));
  }
  if (!points.length) return null;
  const tip = points.reduce((a, p) => (p.lengthSq() > a.lengthSq() ? p : a));
  const centre = new T.Vector3();
  let n = 0;
  for (const p of points)
    if (p.distanceTo(tip) < 0.08) {
      centre.add(p);
      n++;
    }
  centre.divideScalar(n);
  return { bone: bones[index], centre, tip: tip.clone(), axis: tip.clone().normalize(), points };
}
type Hand = NonNullable<ReturnType<typeof measureHand>>;

// Directions in ElbowL's frame, measured in the idle ward pose (armyRig
// stance): the palm's facing (toward the head, the hand half open), the
// world's up and the figure's forward.
export const PALM = new T.Vector3(-0.755, 0.639, 0.15).normalize();
const UP = new T.Vector3(0.276, 0.859, 0.432).normalize();
const FORWARD = new T.Vector3(-0.117, -0.416, 0.902).normalize();

/** Deterministic noise for the static shapes. */
const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

function prop(mesh: T.Mesh, name: string, shadow: boolean) {
  mesh.name = name;
  mesh.castShadow = shadow;
  mesh.receiveShadow = shadow;
  // pieces.ts turns shadows on for every piece mesh unless told otherwise.
  if (!shadow) mesh.userData.noShadow = true;
  mesh.raycast = () => {};
  // Own colours in the game: no faction tint (pieces.ts applyFactionLook).
  (mesh.material as T.Material).userData.portrait = true;
  return mesh;
}

// ---- Bishop: fireball --------------------------------------------------------

/**
 * A flame shell: a sphere whose upper half is drawn up into tongues, its
 * surface roughened, the tongues pinched toward their tips.
 */
function flameShell(radius: number, lick: number, rough: number, seed: number) {
  const g = new T.SphereGeometry(radius, 30, 20);
  const p = g.getAttribute("position");
  const v = new T.Vector3(),
    dir = new T.Vector3(),
    side = new T.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const r0 = v.length();
    dir.copy(v).divideScalar(r0);
    const h = dir.dot(UP);
    const n =
      Math.sin(dir.x * 7 + seed) * Math.sin(dir.y * 6 - seed * 1.7) * Math.sin(dir.z * 8 + seed * 0.6) +
      0.5 * Math.sin(dir.x * 13 - dir.z * 11 + seed * 2.3);
    const t = T.MathUtils.smoothstep(h, -0.15, 1);
    const l = lick * t * t * (0.75 + 0.55 * n);
    side.copy(dir).addScaledVector(UP, -h);
    v.multiplyScalar(1 + rough * n)
      .addScaledVector(UP, r0 * l)
      .addScaledVector(side, -r0 * 0.45 * t * t * T.MathUtils.clamp(l, 0, 1));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

function fireball(hand: Hand, white: boolean) {
  const group = new T.Group();
  group.name = "HandFireball";
  // Hovering just off the palm, a little above the fingers.
  group.position.copy(hand.centre).addScaledVector(PALM, 0.045).addScaledVector(hand.axis, 0.03);
  const r = 0.034;
  // radius, colour, opacity, lick, roughness, seed
  const shells: [number, number, number, number, number, number][] = [
    [r * 0.42, 0xfff8e0, 1, 0.15, 0.04, 0.3],
    [r * 0.62, 0xffd25a, 0.7, 0.45, 0.1, 1.1],
    [r * 0.8, white ? 0xff9a2a : 0xff7a1c, 0.5, 0.7, 0.14, 2.3],
    [r * 0.98, white ? 0xff5a16 : 0xff4412, 0.36, 0.95, 0.18, 3.7],
    [r * 1.12, 0xff3a0e, 0.18, 1.15, 0.2, 5.1],
    // The glow round it: graded, wide and faint, no tongues.
    [r * 1.55, 0xff7a2a, 0.12, 0.15, 0.04, 0.6],
    [r * 2.1, 0xff6a22, 0.06, 0.1, 0.03, 1.9],
    [r * 2.9, 0xff5a1e, 0.03, 0.05, 0.02, 4.4],
  ];
  shells.forEach(([radius, color, opacity, lick, rough, seed], k) => {
    const solid = opacity >= 1;
    // Lit by facing (glowMatcap): the core is a hot ball dimming to its rim,
    // the flame shells fade out toward their edges, so the tongues are soft
    // and overlap like fire, and the wide glow has no rings.
    const material = new T.MeshMatcapMaterial({
      color,
      matcap: glowMatcap(solid ? 0.35 : k >= 5 ? 2.6 : 1.1),
      transparent: !solid,
      opacity: solid ? 1 : Math.min(1, opacity * (k >= 5 ? 1.7 : 1.35)),
      blending: solid ? T.NormalBlending : T.AdditiveBlending,
      depthWrite: solid,
      toneMapped: false,
    });
    // Self-lit: kept out of the game's hover highlight too.
    material.userData.ownGlow = true;
    const m = prop(new T.Mesh(flameShell(radius, lick, rough, seed), material), "HandFire", false);
    m.renderOrder = 2 + k;
    group.add(m);
  });
  hand.bone.add(group);
}

// ---- Rook: floating pebbles ------------------------------------------------

/** Smooth 3D value noise for the stones (deterministic). */
function noise3(x: number, y: number, z: number) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const s = (t: number) => t * t * (3 - 2 * t);
  const h = (i: number, j: number, k: number) => hash((ix + i) * 157 + (iy + j) * 113 + (iz + k) * 271);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const u = s(fx), v = s(fy), w = s(fz);
  return l(
    l(l(h(0, 0, 0), h(1, 0, 0), u), l(h(0, 1, 0), h(1, 1, 0), u), v),
    l(l(h(0, 0, 1), h(1, 0, 1), u), l(h(0, 1, 1), h(1, 1, 1), u), v),
    w,
  );
}

/**
 * A weathered stone: a lumpy, noise-swollen ball cut by a few flat fracture
 * planes, so it reads as broken rock, worn soft at the edges (`crystal`:
 * fewer, sharper cuts and flat facets). Vertex colours: grain speckle,
 * darker in hollows and paler on the worn high spots, and a few flecks.
 */
function pebble(size: number, seed: number, rgb: [number, number, number], crystal = false) {
  let g: T.BufferGeometry = new T.IcosahedronGeometry(1, crystal ? 1 : 2);
  g.deleteAttribute("normal");
  g.deleteAttribute("uv");
  g = mergeVertices(g);
  const p = g.getAttribute("position");
  const v = new T.Vector3();
  const cuts: [T.Vector3, number][] = [];
  for (let c = 0; c < (crystal ? 7 : 4); c++) {
    const n = new T.Vector3(hash(seed * 7 + c) - 0.5, hash(seed * 11 + c) - 0.5, hash(seed * 13 + c) - 0.5).normalize();
    cuts.push([n, (crystal ? 0.62 : 0.72) + 0.2 * hash(seed * 17 + c)]);
  }
  const swell = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = noise3(v.x * 1.6 + seed, v.y * 1.6, v.z * 1.6) * 0.6 + noise3(v.x * 4 + seed, v.y * 4, v.z * 4) * 0.3
      + noise3(v.x * 9, v.y * 9 + seed, v.z * 9) * 0.1;
    // Plus a fine pitting octave, so the surface is not modelling clay.
    v.multiplyScalar(crystal ? 1 : 0.78 + 0.42 * n + 0.05 * (noise3(v.x * 14, v.y * 14, v.z * 14 + seed) - 0.5));
    for (const [cn, d] of cuts) {
      const over = v.dot(cn) - d;
      if (over > 0) v.addScaledVector(cn, -over);
    }
    swell[i] = v.length();
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.scale(size * (0.9 + 0.4 * hash(seed + 1)), size * (0.6 + 0.3 * hash(seed + 2)), size * (0.8 + 0.4 * hash(seed + 3)));
  g.rotateX(hash(seed + 4) * Math.PI);
  g.rotateY(hash(seed + 5) * Math.PI * 2);
  g.rotateZ(hash(seed + 6) * Math.PI);
  if (crystal) g = g.toNonIndexed();
  g.computeVertexNormals();
  const q = g.getAttribute("position");
  const colors = new Float32Array(q.count * 3);
  let lo = Infinity, hi = -Infinity;
  for (const s of swell) (lo = Math.min(lo, s)), (hi = Math.max(hi, s));
  for (let i = 0; i < q.count; i++) {
    v.fromBufferAttribute(q, i).multiplyScalar(1 / size);
    // At the stones' vertex density only broad marks carry: mottling,
    // sedimentary bands that wander, a few dark flecks, dirt in hollows and
    // paler, worn high spots.
    const grain = noise3(v.x * 9 + seed, v.y * 9, v.z * 9);
    const fleck = T.MathUtils.smoothstep(noise3(v.x * 11, v.y * 11 + seed, v.z * 11), 0.72, 0.84);
    const mottle = noise3(v.x * 3.5, v.y * 3.5, v.z * 3.5 + seed);
    const band = 0.5 + 0.5 * Math.sin((v.x * 0.5 + v.y * 0.8 + v.z * 0.3) * 7 + seed + 4 * mottle);
    const high = T.MathUtils.smoothstep(v.length(), 0.75, 1.05);
    const k = (0.5 + 0.3 * grain + 0.35 * mottle + 0.18 * band * (crystal ? 0 : 1)) * (0.7 + 0.4 * high) * (1 - 0.45 * fleck);
    colors[3 * i] = rgb[0] * k;
    colors[3 * i + 1] = rgb[1] * k;
    colors[3 * i + 2] = rgb[2] * k * (1 + 0.06 * (mottle - 0.5));
  }
  g.setAttribute("color", new T.BufferAttribute(colors, 3));
  return g;
}

/** Linear albedo of the three stone looks: grey-brown, dark, and teal crystal. */
const STONE: ((white: boolean) => [number, number, number])[] = [
  (white) => (white ? [0.26, 0.22, 0.17] : [0.17, 0.15, 0.12]),
  (white) => (white ? [0.12, 0.1, 0.08] : [0.08, 0.065, 0.055]),
  () => [0.04, 0.13, 0.1],
];

function pebbles(hand: Hand, white: boolean) {
  // A loose ring over the palm, level with the ground in the idle pose.
  const centre = hand.centre.clone().addScaledVector(PALM, 0.04).addScaledVector(hand.axis, 0.018);
  const a = new T.Vector3().crossVectors(UP, FORWARD).normalize();
  const b = new T.Vector3().crossVectors(a, UP).normalize();
  // angle, ring radius, height, size
  const stones: [number, number, number, number][] = [
    [0.2, 0.034, 0.004, 0.015],
    [1.15, 0.04, 0.016, 0.009],
    [2.0, 0.031, -0.006, 0.012],
    [2.9, 0.038, 0.012, 0.007],
    [3.8, 0.033, -0.002, 0.016],
    [4.7, 0.041, 0.02, 0.008],
    [5.5, 0.03, 0.007, 0.011],
    [0.0, 0.0, 0.03, 0.006],
  ];
  const groups: T.BufferGeometry[][] = [[], [], []];
  stones.forEach(([angle, ring, height, size], k) => {
    const look = k === 1 || k === 6 ? 2 : k % 3 === 2 ? 1 : 0;
    const g = pebble(size, k * 7 + 3, STONE[look](white), look === 2);
    const at = centre
      .clone()
      .addScaledVector(a, Math.cos(angle) * ring)
      .addScaledVector(b, Math.sin(angle) * ring)
      .addScaledVector(UP, height);
    // Keep each stone clear of the fingers: push it out from the nearest
    // point of the hand until there is air between them.
    for (let pass = 0; pass < 6; pass++) {
      const near = hand.points.reduce((a, q) => (q.distanceToSquared(at) < a.distanceToSquared(at) ? q : a));
      const gap = near.distanceTo(at) - (size * 1.2 + 0.007);
      if (gap >= 0) break;
      at.addScaledVector(at.clone().sub(near).normalize(), -gap);
    }
    g.translate(at.x, at.y, at.z);
    // Mostly grey-brown stone, a darker one or two, and two with the
    // green-teal glint of the crystal on his staff.
    groups[look].push(g);
  });
  // Colour lives in the stones' vertex colours (pebble()).
  const looks = [
    new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.93 }),
    new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }),
    new T.MeshStandardMaterial({ vertexColors: true, emissive: 0x1f8a74, emissiveIntensity: 0.3, roughness: 0.35 }),
  ];
  looks[2].userData.ownGlow = true;
  groups.forEach((parts, k) => {
    if (parts.length) hand.bone.add(prop(new T.Mesh(mergeGeometries(parts)!, looks[k]), "HandPebbles", true));
  });
}

// ---- Knight: tome -------------------------------------------------------------

const PAGE = 0xeee0bd,
  PAGE_LINE = 0xc9b893,
  INK = 0xb3a07c;

/**
 * One half of the open page block, in the book's frame (x across the spread,
 * out from the gutter; y up off the pages; z along the spine). The
 * pages dip into the gutter, swell, and round off at the fore edge; the edges
 * are ruled with page lines and the face with faint lines of script.
 */
function pageBlock(width: number, thick: number, height: number) {
  const g = new T.BoxGeometry(width, thick, height, 12, 10, 16).translate(width / 2, thick / 2, 0);
  const p = g.getAttribute("position");
  const colours = new Float32Array(p.count * 3);
  const c = new T.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    const u = x / width,
      v = y / thick;
    const rise = (0.3 + 0.7 * T.MathUtils.smoothstep(u, 0, 0.32)) * (1 - 0.18 * T.MathUtils.smoothstep(u, 0.86, 1));
    p.setXYZ(i, x, v * thick * rise + 0.0025 * Math.sin(Math.PI * Math.min(1, u * 1.4)) * v, z);
    const top = v > 0.999,
      row = Math.round(v * 10);
    c.setHex(PAGE);
    if (!top && row % 2 === 1 && row < 10) c.setHex(PAGE_LINE);
    if (top) {
      // Two columns of script lines, inside the margins.
      const line = Math.round(((z / height + 0.5) * 16)) % 2 === 1;
      if (line && u > 0.14 && u < 0.86 && Math.abs(z) < height / 2 - 0.007) c.setHex(INK);
    }
    c.toArray(colours, i * 3);
  }
  g.setAttribute("color", new T.BufferAttribute(colours, 3));
  g.computeVertexNormals();
  return g;
}

function tome(hand: Hand, white: boolean) {
  const height = 0.086, // along the spine
    width = 0.058, // one page, gutter to fore edge
    thick = 0.011, // pages on one side
    board = 0.0032, // cover board
    over = 0.0035; // how far the boards stand proud of the pages
  const open = 0.12; // each half tipped up from the gutter
  const leather = new T.MeshStandardMaterial({ color: white ? 0x5c1d18 : 0x3a2417, roughness: 0.72 });
  const brass = new T.MeshStandardMaterial({ color: 0xb98d3e, metalness: 0.85, roughness: 0.34 });
  const pages = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    // The faint glow of the open pages.
    emissive: 0xffc870,
    emissiveIntensity: 0.22,
  });
  pages.userData.ownGlow = true;
  const leatherParts: T.BufferGeometry[] = [],
    brassParts: T.BufferGeometry[] = [],
    pageParts: T.BufferGeometry[] = [];
  const tilt = (g: T.BufferGeometry, s: 1 | -1) => g.rotateZ(s * open);
  for (const s of [1, -1] as const) {
    // Cover board under each half, larger than the pages.
    const w = width + over;
    leatherParts.push(tilt(new T.BoxGeometry(w, board, height + 2 * over).translate((s * w) / 2, -board / 2, 0), s));
    // The far half is the near one turned about the spine.
    const block = pageBlock(width, thick, height);
    pageParts.push(tilt(s > 0 ? block : block.rotateY(Math.PI), s));
    // Brass caps on the board's outer corners, folded over both faces.
    for (const e of [1, -1]) {
      const cx = s * (w - 0.006),
        cz = e * (height / 2 + over - 0.006);
      brassParts.push(
        tilt(new T.BoxGeometry(0.013, board + 0.0016, 0.004).translate(cx, -board / 2, e * (height / 2 + over - 0.0018)), s),
        tilt(new T.BoxGeometry(0.004, board + 0.0016, 0.013).translate(s * (w - 0.0018), -board / 2, cz), s),
      );
    }
  }
  // The rounded spine under the gutter.
  leatherParts.push(
    new T.CylinderGeometry(0.0085, 0.0085, height + 2 * over, 14, 1, true, -Math.PI / 2, Math.PI)
      .rotateX(Math.PI / 2)
      .scale(1, 0.75, 1)
      .translate(0, -board * 0.6, 0),
  );
  // The clasp: a leather strap from one board's fore edge (the side clear
  // of the thumb), hanging down, ending in a brass hasp.
  const edge = -Math.cos(open) * (width + over),
    drop = Math.sin(open) * (width + over);
  leatherParts.push(new T.BoxGeometry(0.0022, 0.026, 0.013).translate(edge - 0.001, drop - 0.013, 0));
  brassParts.push(
    new T.BoxGeometry(0.0034, 0.011, 0.016).translate(edge - 0.0016, drop - 0.027, 0),
    new T.CylinderGeometry(0.0025, 0.0025, 0.0045, 8).rotateZ(Math.PI / 2).translate(edge - 0.003, drop - 0.027, 0),
  );
  // Book frame into the forearm's: lying open on the upturned palm, the
  // spine along the fingers.
  const up = PALM.clone();
  const along = hand.axis.clone().addScaledVector(up, -hand.axis.dot(up)).normalize();
  const across = new T.Vector3().crossVectors(up, along);
  // Tipped back off the curled fingertips (level in the idle pose) and
  // rolled a little toward him, as if reading: it then lies on fingertips,
  // heel and thumb together instead of perching on the fingertips.
  const tip = new T.Quaternion().setFromAxisAngle(across, -0.35).multiply(new T.Quaternion().setFromAxisAngle(along, 0.2));
  for (const v of [up, along, across]) v.applyQuaternion(tip);
  const basis = new T.Matrix4().makeBasis(across, up, along);
  // Rest it on the highest point of the hand under it (fingertips curl up
  // past the palm), so no finger comes through the boards or the spine.
  const centre = hand.centre.clone().addScaledVector(hand.axis, -0.012);
  const rel = new T.Vector3();
  let lift = 0;
  for (const q of hand.points) {
    rel.copy(q).sub(centre);
    const x = Math.abs(rel.dot(across)),
      z = Math.abs(rel.dot(along));
    if (x > width + over || z > height / 2 + over) continue;
    const spine = x < 0.0085 ? board * 0.6 + 0.0085 * 0.75 * Math.sqrt(1 - (x / 0.0085) ** 2) : 0;
    const underside = Math.max(board + 0.0008, spine) - x * Math.tan(open);
    lift = Math.max(lift, rel.dot(up) + underside);
  }
  const place = basis.setPosition(centre.addScaledVector(up, lift));
  const add = (parts: T.BufferGeometry[], material: T.Material, name: string) => {
    const geo = mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false)!;
    geo.applyMatrix4(place);
    hand.bone.add(prop(new T.Mesh(geo, material), name, true));
  };
  add(leatherParts, leather, "TomeCover");
  add(brassParts, brass, "TomeBrass");
  add(pageParts, pages, "TomePages");
}

export function addHandProp(scene: T.Object3D, rank: PieceKind, white: boolean) {
  if (rank !== "b" && rank !== "n" && rank !== "r") return;
  scene.updateMatrixWorld(true);
  const hand = measureHand(scene);
  if (!hand) return;
  if (rank === "b") fireball(hand, white);
  else if (rank === "r") pebbles(hand, white);
  else tome(hand, white);
  scene.updateMatrixWorld(true);
}
