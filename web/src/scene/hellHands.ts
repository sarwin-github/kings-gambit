import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// Clawed arms that reach up out of the wizard's hellmouth (armyDeath
// underworld), grasp at the air, clench on the robe and haul the body down
// hand over hand: one team heaves while the other lets go, climbs higher up
// the robe and grabs again, so the wizard goes under in jolts, not a slide.
// One instanced draw: every hand shares a gaunt forearm, palm, four clawed
// fingers and a thumb; the fingers curl in the vertex shader, driven by a
// per-hand grip, so a hand can claw at nothing and then close its fist.
// Board units throughout; the hands live in the death root at floor level.

type Tick = (time: number) => void;
const ramp = (t: number, a: number, b: number) => T.MathUtils.smoothstep(t, a, b);

/** When each heave starts (death time). Even heaves are team 0's, odd ones team 1's. */
const HEAVES = [.3, .43, .56, .68, .8];
/**
 * How much of the drop each heave wins: four short jolts that keep the head
 * and shoulders above the lip, then one last yank that takes the body under.
 */
const SHARE = [.1, .11, .12, .14, .53];
/** How long one yank takes. */
const HEAVE = .075;
const sat = (x: number) => Math.min(1, Math.max(0, x));

/** One yank: fast, a little too far, then the body settles back (a jolt). */
function yank(t: number, start: number) {
  const x = sat((t - start) / (HEAVE * 1.6));
  const c = 2.2;
  return x <= 0 ? 0 : 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2;
}

/**
 * How far the wizard has been dragged down (0..1): the sink and shrink in
 * finishArmyDeath. A slow creep under five yanks, one per heave of the hands.
 */
export const wizardPull = (t: number) => {
  let pull = .06 * ramp(t, .22, .97);
  for (let k = 0; k < HEAVES.length; k++) pull += .94 * SHARE[k] * yank(t, HEAVES[k]);
  return pull;
};

/** -1..1: the body wrenched one way, then the other, by each heave. */
export const wizardThrash = (t: number) => {
  let thrash = 0;
  for (let k = 0; k < HEAVES.length; k++) {
    const x = (t - HEAVES[k]) / .16;
    if (x > 0 && x < 1) thrash += (k % 2 ? 1 : -1) * Math.sin(Math.PI * x) * (1 - x) * 1.5;
  }
  return thrash;
};

/** How hard team `team` is hauling right now (0..1). */
function hauling(t: number, team: number) {
  let effort = 0;
  for (let k = team; k < HEAVES.length; k += 2) {
    const x = (t - HEAVES[k]) / HEAVE;
    if (x > 0 && x < 1) effort = Math.max(effort, Math.sin(Math.PI * x));
  }
  return effort;
}

/**
 * While the other team heaves, this one lets go and climbs: `climbed` counts
 * the holds it has moved up (fractional mid-climb), `reach` is 0..1 through
 * the current climb and 0 while it holds on.
 */
function climbing(t: number, team: number) {
  let climbed = 0, reach = 0;
  for (let k = 1 - team; k < HEAVES.length; k += 2) {
    const r = sat((t - HEAVES[k] + .01) / .11);
    climbed += r;
    if (r > 0 && r < 1) reach = r;
  }
  return { climbed, reach };
}
/** How deep the dragged wizard goes at full pull. */
export const WIZARD_DROP = .73;

// Fingers start at the knuckle line and curl toward +z (the palm side).
const KNUCKLE = .215;
const FINGER = .078;

/** A tapered tube along +y from `y0`, `length` long, splayed about z by `splay`. */
function segment(x: number, y0: number, z: number, length: number, r0: number, r1: number, splay: number, rows: number) {
  const g = new T.CylinderGeometry(r1, r0, length, 7, rows, false);
  g.translate(0, length / 2, 0);
  g.rotateZ(splay);
  g.translate(x, y0, z);
  return g;
}

/** A claw: a hooked cone at the tip of a finger. */
function claw(x: number, y0: number, z: number, splay: number, size: number) {
  const g = new T.ConeGeometry(size * .32, size, 6, 2);
  g.translate(0, size / 2, 0);
  g.rotateX(.42);
  g.rotateZ(splay);
  g.translate(x, y0, z);
  return g;
}

function handGeometry() {
  const parts: T.BufferGeometry[] = [];
  // Every vertex carries (knuckle height, curl weight): 0 keeps it rigid.
  const curls: number[][] = [];
  const add = (g: T.BufferGeometry, bends: boolean) => {
    const geometry = g.index ? g.toNonIndexed() : g;
    if (geometry !== g) g.dispose();
    geometry.deleteAttribute("uv");
    parts.push(geometry);
    const n = geometry.getAttribute("position").count;
    const c: number[] = [];
    for (let i = 0; i < n; i++) c.push(KNUCKLE, bends ? 1 : 0);
    curls.push(c);
  };
  // Forearm: long, bony and thin at the wrist, with a knot of tendon partway
  // up. It runs down into the pit; the board hides all of it below the floor,
  // so the arm seems to come up out of the hole.
  add(segment(0, -.52, 0, .69, .032, .017, 0, 8), false);
  const knot = new T.SphereGeometry(.017, 7, 5);
  knot.scale(1, 1.6, .8);
  knot.translate(0, .07, -.004);
  add(knot, false);
  // Palm: a flattened, slightly cupped slab from the wrist to the knuckles.
  const palm = new T.CylinderGeometry(.032, .019, .07, 8, 2);
  palm.scale(1, 1, .45);
  palm.translate(0, .18, .002);
  add(palm, false);
  // Four long fingers, splayed, each ending in a hooked black claw.
  const fingers: [number, number, number][] = [
    [-.023, FINGER * .84, .2],
    [-.008, FINGER, .06],
    [.008, FINGER * .96, -.06],
    [.023, FINGER * .76, -.2],
  ];
  for (const [x, length, splay] of fingers) {
    add(segment(x, KNUCKLE - .006, .002, length, .0075, .0045, splay, 7), true);
    const tipX = x - Math.sin(splay) * length;
    const tipY = KNUCKLE - .006 + Math.cos(splay) * length;
    add(claw(tipX, tipY - .002, .002, splay, .026), true);
  }
  // The thumb: rigid, opposed, hooked inward.
  const thumb = segment(0, 0, 0, .052, .009, .0055, 0, 2);
  thumb.rotateX(.75);
  thumb.rotateZ(.9);
  thumb.translate(-.028, .158, .006);
  add(thumb, false);
  const thumbClaw = claw(0, .052, 0, 0, .02);
  thumbClaw.rotateX(.75);
  thumbClaw.rotateZ(.9);
  thumbClaw.translate(-.028, .158, .006);
  add(thumbClaw, false);

  const geometry = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  geometry.setAttribute("curl", new T.Float32BufferAttribute(curls.flat(), 2));
  geometry.computeBoundingSphere();
  return geometry;
}

function handMaterial() {
  // Charred, leathery skin, underlit red by the fire in the pit.
  const material = new T.MeshStandardMaterial({ color: 0x140a09, roughness: .86, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>
        attribute float grip;
        attribute vec2 curl;
        varying float vHeight;
        varying float vClaw;
        // Bend a finger around an axis on its palm side: rows past the knuckle
        // roll through an angle that grows along the finger.
        float curlAngle(vec3 p){
          return max(p.y-curl.x,0.)*curl.y*grip*${(2.5 / FINGER).toFixed(3)};
        }`)
      .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>
        {
          float th=curlAngle(position);
          float c=cos(th),s=sin(th);
          objectNormal.yz=vec2(objectNormal.y*c-objectNormal.z*s,objectNormal.y*s+objectNormal.z*c);
        }`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        {
          float th=curlAngle(position);
          if(th>0.){
            float k=grip*${(2.5 / FINGER).toFixed(3)};
            float R=1./k;
            float r=R-position.z;
            transformed.y=curl.x+r*sin(th);
            transformed.z=R-r*cos(th);
          }
          vClaw=step(${(KNUCKLE + FINGER * .8).toFixed(3)},position.y)*curl.y;
          // Height above the tile, in the death root (the piece's floor).
          vHeight=(instanceMatrix*vec4(transformed,1.)).y;
        }`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
        varying float vHeight;
        varying float vClaw;`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        // Black horn claws; skin glowing ember-red where it leaves the fire.
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.03,.02,.02),vClaw);
        float under=1.-smoothstep(-.02,.1,vHeight);
        totalEmissiveRadiance+=vec3(.9,.16,.02)*under*under*(1.-vClaw*.7);`);
  };
  material.customProgramCacheKey = () => "hellHands";
  return material;
}

interface Hand {
  /** Bearing around the pit. */
  angle: number;
  /** Where on the body it grabs (height before the drag) and how far out. */
  height: number;
  /** When it breaks the surface. */
  start: number;
  size: number;
  /** Rolls the palm a little so the hands don't all look alike. */
  roll: number;
}

/** The pit's half-width the hands stay inside (the mouth of armyDeath's underworld). */
const MOUTH = .33;

/**
 * What the hands take hold of, one limb each: every hand has a grip on the
 * body, most of them high (head, shoulders, arms), where they stay in sight
 * above the lip for as long as the body does.
 */
const HOLDS = ["Head", "ArmL", "ArmR", "Torso", "ElbowL", "ElbowR", "WristL", "WristR", "Head", "Hips", "ArmL", "ArmR", "KneeL", "Torso"];
/** How far out from each bone its surface is (robe, sleeve, hood): where the fingers close. */
const GIRTH: Record<string, number> = { Head: .09, Torso: .13, Hips: .13, KneeL: .08, KneeR: .08 };

/**
 * Adds the hands to the death root and their animation to `ticks`. `focus`
 * is where the body is, in the root's space (finishArmyDeath keeps it on the
 * kneeling wizard's torso). Given the `figure`, each grabbing hand takes hold
 * of one of its limbs (head, arms, hips, knees) and is dragged with it, jolt
 * for jolt; without one they close on a ring round `focus`.
 */
export function hellHands(root: T.Group, ticks: Tick[], focus = new T.Vector3(), figure?: T.Object3D) {
  const count = 14;
  const hands: Hand[] = [];
  for (let i = 0; i < count; i++) {
    hands.push({
      angle: i * 2.39996 + .4,
      height: .1 + .36 * ((i * .618034) % 1),
      // Spread by the plastic number, so the two teams break the surface in turn.
      start: .19 + .26 * ((i * .7548777) % 1),
      size: 1.45 + .45 * ((i * .381966) % 1),
      roll: Math.sin(i * 4.1) * .35,
    });
  }
  const geometry = handGeometry();
  const grips = new T.InstancedBufferAttribute(new Float32Array(count), 1);
  grips.setUsage(T.DynamicDrawUsage);
  geometry.setAttribute("grip", grips);
  const mesh = new T.InstancedMesh(geometry, handMaterial(), count);
  mesh.name = "HellHands";
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  // They move far from where they start; never cull them by stale bounds.
  mesh.frustumCulled = false;
  root.add(mesh);

  // The limbs to hold, found once; a rig without one falls back to the torso ring.
  const limbs = HOLDS.map((name) => figure?.getObjectByName(name) ?? null);
  const holds = HOLDS.map(() => new T.Vector3());
  const tip = new T.Vector3(), shoulder = new T.Vector3(), up = new T.Vector3();
  const side = new T.Vector3(), front = new T.Vector3(), base = new T.Vector3();
  const basis = new T.Matrix4(), turn = new T.Matrix4(), hidden = new T.Matrix4().makeScale(0, 0, 0);
  const handLength = KNUCKLE + FINGER * .9;
  // Per hand, this frame: how far it has let go to climb, how hard it hauls.
  const open = new Float32Array(count), strain = new Float32Array(count);

  ticks.push((t) => {
    // Where each limb is now, in the root's space (the body has just moved).
    limbs.forEach((limb, k) => { if (limb) root.worldToLocal(limb.getWorldPosition(holds[k])); });
    const pull = wizardPull(t);
    // The robe narrows as the body is dragged under (finishArmyDeath).
    const body = .17 * (1 - .75 * pull) + .04;
    for (let i = 0; i < count; i++) {
      const h = hands[i];
      const rise = ramp(t, h.start, h.start + .17);
      if (rise <= 0 || t > 1) {
        mesh.setMatrixAt(i, hidden);
        grips.setX(i, 0);
        continue;
      }
      const cos = Math.cos(h.angle), sin = Math.sin(h.angle);
      const grab = ramp(t, h.start + .1, h.start + .2);
      // Down with the body, then straight after it once the last yank lands.
      const sink = WIZARD_DROP * pull * 1.08 + .55 * ramp(t, .84, .98);
      // Where it comes up: around the body, kept inside the mouth of the pit.
      let fromX = focus.x + cos * .26, fromZ = focus.z + sin * .26;
      const out = Math.max(Math.abs(fromX), Math.abs(fromZ)) / MOUTH;
      if (out > 1) { fromX /= out; fromZ /= out; }
      // Reach from the pit for a hold on the body, then haul it down hand
      // over hand: heave with your team, let go while the other team
      // heaves, climb a hold higher and clamp on again.
      const team = i % 2;
      const { reach } = climbing(t, team);
      // Let go and rear back while the other team heaves, then slam back
      // on; dig in and wrench down on its own team's heave.
      const lift = Math.sin(Math.PI * reach) * grab;
      const heave = hauling(t, team) * grab;
      const limb = limbs[i % HOLDS.length] ? holds[i % HOLDS.length] : null;
      let holdX: number, holdY: number, holdZ: number;
      if (limb) {
        // Clamped round the limb on this hand's side, fingers on the cloth:
        // it goes wherever the limb goes, so every jolt of the body shows.
        const girth = (GIRTH[HOLDS[i % HOLDS.length]] ?? .06) * (1 - .5 * pull);
        holdX = limb.x + cos * girth;
        holdY = limb.y + .02 - .55 * ramp(t, .84, .98);
        holdZ = limb.z + sin * girth;
      } else {
        holdX = focus.x + cos * body;
        holdY = Math.min(.42, h.height) * (1 - .44 * pull) - sink;
        holdZ = focus.z + sin * body;
      }
      const reachX = T.MathUtils.lerp(fromX, holdX + cos * .06 * lift, grab);
      const reachZ = T.MathUtils.lerp(fromZ, holdZ + sin * .06 * lift, grab);
      const reachY = T.MathUtils.lerp(-.08, holdY + .06 * lift - .035 * heave, Math.min(1, rise * 1.15));
      // Clawing at the air on the way up.
      const sway = (1 - grab) * .035 * Math.sin(t * 34 + i * 2.1);
      tip.set(reachX - sin * sway, reachY, reachZ + cos * sway);
      // The arm comes up out of the pit beside what it holds, leaning in
      // hard to it, and is hauled back down into the hole on each heave.
      // Its anchor stays well below the hand, or a plunging arm would flip
      // and its forearm stick up out of the board.
      const sy = Math.min(-.4, tip.y - .45) - .12 * heave;
      // Lean as far as the pit allows: where the arm crosses the floor must
      // stay inside the mouth, or it would come up through the marble.
      const k = Math.max(0, tip.y) / (tip.y - sy);
      let lean = .38;
      for (let n = 0; n < 6; n++) {
        const cx = tip.x + cos * lean * k, cz = tip.z + sin * lean * k;
        if (Math.max(Math.abs(cx), Math.abs(cz)) < MOUTH * .9) break;
        lean *= .7;
      }
      shoulder.set(tip.x + cos * lean, sy, tip.z + sin * lean);
      open[i] = Math.sin(Math.PI * Math.min(1, reach * 1.25)) * grab;
      strain[i] = heave;
      up.subVectors(tip, shoulder).normalize();
      // The palm faces the body.
      front.set(-cos, 0, -sin);
      front.addScaledVector(up, -up.dot(front)).normalize();
      side.crossVectors(up, front).normalize();
      front.crossVectors(side, up);
      basis.makeBasis(side, up, front);
      turn.makeRotationY(h.roll);
      basis.multiply(turn).scale(base.setScalar(h.size));
      base.copy(tip).addScaledVector(up, -handLength * h.size);
      basis.setPosition(base);
      mesh.setMatrixAt(i, basis);
      // Grasping at nothing while it rises, then a clenched fist on the robe:
      // white-knuckle tight on a heave, half open, still hooked, to climb.
      const flex = .3 + .22 * Math.sin(t * 26 + i * 1.7);
      grips.setX(i, T.MathUtils.lerp(flex, .9 + .1 * strain[i], grab) * (1 - .5 * open[i]));
    }
    mesh.instanceMatrix.needsUpdate = true;
    grips.needsUpdate = true;
  });
  return mesh;
}
