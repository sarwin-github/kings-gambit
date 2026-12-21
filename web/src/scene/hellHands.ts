import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// Clawed hands that reach up out of the wizard's hellmouth (armyDeath
// underworld), grasp at the air, clench on the robe and drag the body down.
// One instanced draw: every hand shares a gaunt forearm, palm, four clawed
// fingers and a thumb; the fingers curl in the vertex shader, driven by a
// per-hand grip, so a hand can claw at nothing and then close its fist.
// Board units throughout; the hands live in the death root at floor level.

type Tick = (time: number) => void;
const ramp = (t: number, a: number, b: number) => T.MathUtils.smoothstep(t, a, b);

/** How far the wizard has been dragged down (0..1): the sink, spin and shrink in finishArmyDeath. */
export const wizardPull = (t: number) => ramp(t, .22, .97) ** 1.48;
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
  // Forearm: bony, thin at the wrist, a knot of tendon partway up.
  add(segment(0, -.02, 0, .17, .025, .017, 0, 4), false);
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
  /** Clawing at the lip of the pit instead of the body. */
  rim: boolean;
}

/** The pit's half-width the hands stay inside (the mouth of armyDeath's underworld). */
const MOUTH = .33;

/**
 * Adds the hands to the death root and their animation to `ticks`. `focus`
 * is where the body is, in the root's space (finishArmyDeath keeps it on the
 * kneeling wizard's torso); only its x and z are used.
 */
export function hellHands(root: T.Group, ticks: Tick[], focus = new T.Vector3()) {
  const count = 14;
  const hands: Hand[] = [];
  for (let i = 0; i < count; i++) {
    hands.push({
      angle: i * 2.39996 + .4,
      height: .1 + .36 * ((i * .618034) % 1),
      // Spread by the plastic number, so rim hands and grabbers alternate in time.
      start: .19 + .26 * ((i * .7548777) % 1),
      size: 1.2 + .4 * ((i * .381966) % 1),
      roll: Math.sin(i * 4.1) * .35,
      rim: i % 3 === 2,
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

  const tip = new T.Vector3(), shoulder = new T.Vector3(), up = new T.Vector3();
  const side = new T.Vector3(), front = new T.Vector3(), base = new T.Vector3();
  const basis = new T.Matrix4(), turn = new T.Matrix4(), hidden = new T.Matrix4().makeScale(0, 0, 0);
  const handLength = KNUCKLE + FINGER * .9;

  ticks.push((t) => {
    const pull = wizardPull(t);
    // The robe narrows as the body is dragged under (finishArmyDeath).
    const body = .17 * (1 - .75 * pull) + .04;
    for (let i = 0; i < count; i++) {
      const h = hands[i];
      const rise = ramp(t, h.start, h.start + .17);
      if (rise <= 0 || t > 1.1) {
        mesh.setMatrixAt(i, hidden);
        grips.setX(i, 0);
        continue;
      }
      const cos = Math.cos(h.angle), sin = Math.sin(h.angle);
      const grab = ramp(t, h.start + .1, h.start + .2);
      const sink = WIZARD_DROP * pull * 1.08 + .5 * ramp(t, .86, 1.06);
      // Where it comes up: around the body, kept inside the mouth of the pit.
      let fromX = focus.x + cos * .26, fromZ = focus.z + sin * .26;
      const out = Math.max(Math.abs(fromX), Math.abs(fromZ)) / MOUTH;
      if (out > 1) { fromX /= out; fromZ /= out; }
      if (h.rim) {
        // Rim hands rise straight up, claw at the air and slap onto the lip.
        const lip = .3 / Math.max(Math.abs(cos), Math.abs(sin));
        const lift = ramp(t, h.start, h.start + .14) * (1 - ramp(t, h.start + .5, h.start + .66));
        tip.set(cos * lip * (.86 + .1 * grab), -.06 + (.22 + .1 * h.size) * lift - .12 * ramp(t, .8, 1), sin * lip * (.86 + .1 * grab));
        shoulder.set(cos * lip * .6, -.45, sin * lip * .6);
      } else {
        // Reach from the pit for a hold on the body, then go down with it.
        const reachX = T.MathUtils.lerp(fromX, focus.x + cos * body, grab);
        const reachZ = T.MathUtils.lerp(fromZ, focus.z + sin * body, grab);
        const reachY = T.MathUtils.lerp(-.08, h.height, Math.min(1, rise * 1.15)) - sink;
        // Clawing at the air on the way up.
        const sway = (1 - grab) * .035 * Math.sin(t * 34 + i * 2.1);
        tip.set(reachX - sin * sway, reachY, reachZ + cos * sway);
        shoulder.set(fromX * 1.12, -.42 - sink * .4, fromZ * 1.12);
      }
      up.subVectors(tip, shoulder).normalize();
      // The palm faces the body.
      front.set(-cos, h.rim ? -.6 : 0, -sin);
      front.addScaledVector(up, -up.dot(front)).normalize();
      side.crossVectors(up, front).normalize();
      front.crossVectors(side, up);
      basis.makeBasis(side, up, front);
      turn.makeRotationY(h.roll);
      basis.multiply(turn).scale(base.setScalar(h.size));
      base.copy(tip).addScaledVector(up, -handLength * h.size);
      basis.setPosition(base);
      mesh.setMatrixAt(i, basis);
      // Grasping at nothing while it rises, then a clenched fist on the robe.
      const flex = .3 + .22 * Math.sin(t * 26 + i * 1.7);
      grips.setX(i, T.MathUtils.lerp(flex, .92, grab));
    }
    mesh.instanceMatrix.needsUpdate = true;
    grips.needsUpdate = true;
  });
  return mesh;
}
