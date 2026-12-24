/**
 * The wizard's fireball, from the staff to the body it breaks on.
 *
 * Four beats, all on the simulation clock:
 *  1. ignition: fire is pulled in off the air and swells into a ball on the
 *     staff head, licking upward (non-leaders only, `FIREBALL_IGNITE` s);
 *  2. launch: a muzzle puff of flame, smoke and sparks where it leaves;
 *  3. flight: a roiling ball (a displaced sphere with a moving fire ramp, hot
 *     at the heart and broken red at the rim) stretched along its path, wrapped
 *     in a soft corona, shedding flame tongues that cool to smoke, a lingering
 *     smoke trail and falling embers, and lighting the hall through a pooled
 *     {@link SpellLight};
 *  4. splash (after the returned promise resolves, so the caller's impact lands
 *     on the same frame as before): the ball bursts and erodes, a shell of fire
 *     rolls outward and cools into a smoke plume, embers are thrown and bounce
 *     on the floor, and small fires lick up off the stone round the target.
 *
 * Every flame, smoke puff and ember is one instance of a single pooled quad
 * draw (a ring buffer of instance attributes written as they are emitted, so
 * nothing is allocated per frame); the ball and its corona are two more draws.
 * Everything is disposed when the last of the smoke has gone, or at once if the
 * tweens are cancelled.
 */
import * as T from "three";
import { rng } from "../core/rng";
import { Ease, type TweenManager } from "./tween";
import type { SpellLight, SpellLook } from "./spells";

const random = rng.fork("effects:fireball");
const { smoothstep } = T.MathUtils;

/** Seconds the ball spends swelling on the staff head before it leaves. */
export const FIREBALL_IGNITE = 0.16;
/** Seconds of splash, smoke and floor fire after the ball has landed. */
export const FIREBALL_TAIL = 1.85;

/** Flight time for a throw of `distance` board units: longer shots take longer. */
export function fireballFlight(distance: number): number {
  return T.MathUtils.clamp(distance * 0.1, 0.22, 0.62);
}

export interface FireballShot {
  scene: T.Scene;
  tweens: TweenManager;
  look: SpellLook;
  /** Size of the bolt (0.34 a leader, 0.5 the pawn, 0.64 the queen's killer). */
  size: number;
  /** The staff head, read live during ignition. */
  source: () => T.Vector3;
  /** Where the ball breaks. */
  aim: T.Vector3;
  /** Height of the board surface. */
  floor: number;
  /** A borrowed light, or null to fly unlit. Released when the ball lands. */
  light: SpellLight | null;
  /** The preset's capture particle budget. */
  particles: number;
  /** A leader: no ignition, a smaller splash, no floor fire. */
  leader: boolean;
  /** Called once, as the ball leaves the staff, with the seconds it will fly. */
  onLaunch?: (from: T.Vector3, flight: number) => void;
}

const NOISE = /* glsl */ `
float fbH(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float fbN(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(fbH(i), fbH(i + vec3(1,0,0)), f.x), mix(fbH(i + vec3(0,1,0)), fbH(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(fbH(i + vec3(0,0,1)), fbH(i + vec3(1,0,1)), f.x), mix(fbH(i + vec3(0,1,1)), fbH(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p){ return fbN(p) * 0.55 + fbN(p * 2.03 + 3.1) * 0.3 + fbN(p * 4.07 + 7.7) * 0.15; }
`;

const RAMP = /* glsl */ `
uniform vec3 uHot; uniform vec3 uMid; uniform vec3 uCool; uniform vec3 uSmoke;
vec3 ramp(float h){
  vec3 c = mix(uSmoke, uCool, smoothstep(0.0, 0.25, h));
  c = mix(c, uMid, smoothstep(0.22, 0.55, h));
  return mix(c, uHot * 1.35, smoothstep(0.62, 1.0, h));
}
`;

/** Pre-multiplied alpha: rgb adds light, alpha occludes (fire glows, smoke covers). */
function premultiplied(material: T.ShaderMaterial): T.ShaderMaterial {
  material.transparent = true;
  material.depthWrite = false;
  material.toneMapped = false;
  material.blending = T.CustomBlending;
  material.blendEquation = T.AddEquation;
  material.blendSrc = T.OneFactor;
  material.blendDst = T.OneMinusSrcAlphaFactor;
  return material;
}

function palette(look: SpellLook) {
  const mid = new T.Color(look.flame);
  return {
    uHot: { value: new T.Color(look.core) },
    uMid: { value: mid },
    uCool: { value: mid.clone().multiplyScalar(0.42).lerp(new T.Color(0x3a0802), 0.25) },
    uSmoke: { value: new T.Color(0x4a4440).lerp(mid, 0.03) },
  };
}

/** The ball: a lumpy sphere of fire whose surface rolls back along its flight. */
function ballMaterial(look: SpellLook): T.ShaderMaterial {
  return premultiplied(new T.ShaderMaterial({
    uniforms: { ...palette(look), uTime: { value: 0 }, uHeat: { value: 1 }, uBurst: { value: 0 } },
    vertexShader: /* glsl */ `
      uniform float uTime; uniform float uBurst;
      varying vec3 vObj; varying vec3 vN; varying vec3 vV;
      ${NOISE}
      void main(){
        vec3 flow = vec3(0.0, 0.0, uTime * 3.2);
        float d = fbm(position * 2.1 + flow);
        vec3 p = position * (1.0 + (d - 0.5) * (0.55 + 0.6 * uBurst));
        vObj = position + flow * 0.9;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uHeat; uniform float uBurst;
      varying vec3 vObj; varying vec3 vN; varying vec3 vV;
      ${NOISE}
      ${RAMP}
      void main(){
        float n = fbm(vObj * 3.1 + vec3(0.0, uTime * 1.3, 0.0));
        float facing = abs(dot(normalize(vN), normalize(vV)));
        float heat = clamp(facing * 0.95 - 0.12 + (n - 0.5) * 1.5, 0.0, 1.0);
        float erode = uBurst * 1.25 - n;
        float front = 1.0 - smoothstep(0.0, 0.14, abs(erode));
        heat = clamp(heat * (1.0 - 0.55 * uBurst) + front * 0.45 * uBurst, 0.0, 1.0);
        float alpha = smoothstep(0.02, 0.45, facing) * (1.0 - smoothstep(-0.12, 0.04, erode));
        vec3 fire = ramp(heat) * (0.55 + 0.4 * uHeat);
        gl_FragColor = vec4(fire * alpha, alpha * (0.18 + 0.5 * (1.0 - heat)));
        #include <colorspace_fragment>
      }`,
  }));
}

/** The corona: soft light round the ball, so it reads as burning, not a prop. */
function coronaMaterial(look: SpellLook): T.ShaderMaterial {
  return premultiplied(new T.ShaderMaterial({
    uniforms: { ...palette(look), uGlow: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uGlow; varying vec2 vUv;
      ${RAMP}
      void main(){
        float r = length(vUv - 0.5) * 2.0;
        float g = exp(-r * r * 6.0) * (1.0 - smoothstep(0.7, 1.0, r));
        gl_FragColor = vec4((uMid * 0.55 * g + uHot * 0.35 * exp(-r * r * 22.0)) * uGlow, 0.0);
        #include <colorspace_fragment>
      }`,
  }));
}

/** Flames (kind 0), smoke (1) and embers (2), one billboarded quad each. */
function puffMaterial(look: SpellLook, floor: number): T.ShaderMaterial {
  return premultiplied(new T.ShaderMaterial({
    uniforms: { ...palette(look), uTime: { value: 0 }, uFloor: { value: floor } },
    vertexShader: /* glsl */ `
      attribute vec4 aA; // origin, birth
      attribute vec4 aB; // velocity, life
      attribute vec4 aC; // size, seed, kind, starting heat
      uniform float uTime; uniform float uFloor;
      varying vec2 vUv; varying float vU; varying float vSeed; varying float vKind; varying float vHeat; varying float vAge;
      void main(){
        float age = uTime - aA.w;
        float u = age / aB.w;
        vUv = uv; vU = u; vSeed = aC.y; vKind = aC.z; vHeat = aC.w; vAge = age;
        if (u < 0.0 || u > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        float kind = aC.z;
        float drag = kind < 0.5 ? 3.4 : kind < 1.5 ? 1.9 : 0.8;
        float buoy = kind < 0.5 ? 1.6 : kind < 1.5 ? 0.5 : -5.2;
        vec3 p = aA.xyz + aB.xyz * (1.0 - exp(-drag * age)) / drag;
        p.y = max(p.y + 0.5 * buoy * age * age, uFloor + 0.012);
        float grow = kind < 0.5 ? (0.6 + 0.8 * u) * (1.0 - 0.55 * smoothstep(0.65, 1.0, u))
                   : kind < 1.5 ? 0.55 + 2.1 * sqrt(u)
                   : 1.0 - 0.6 * u;
        float a = aC.y * 6.2832 + age * (aC.y - 0.5) * 3.0;
        vec2 c = position.xy * aC.x * grow;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        mv.xy += vec2(c.x * cos(a) - c.y * sin(a), c.x * sin(a) + c.y * cos(a));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying float vU; varying float vSeed; varying float vKind; varying float vHeat; varying float vAge;
      ${NOISE}
      ${RAMP}
      void main(){
        vec2 q = vUv - 0.5;
        float r = length(q) * 2.0;
        vec4 o;
        if (vKind > 1.5) {
          float m = 1.0 - smoothstep(0.0, 1.0, r); m *= m;
          o = vec4(mix(uMid, uHot, 1.0 - vU) * 2.4 * (1.0 - vU * vU) * m, 0.0);
        } else {
          float n = fbm(vec3(q * 2.7 + vSeed * 17.0, vAge * 2.4 + vSeed * 5.0));
          float m = 1.0 - smoothstep(0.3, 1.0, r + (n - 0.5) * 0.95);
          if (vKind < 0.5) {
            float heat = clamp(vHeat * (1.0 - vU) * 1.2 + (n - 0.5) * 0.7 - 0.05, 0.0, 1.0) * (1.0 - smoothstep(0.15, 1.0, r) * 0.6);
            float fade = 1.0 - smoothstep(0.72, 1.0, vU);
            float soot = (1.0 - smoothstep(0.08, 0.38, heat)) * smoothstep(0.2, 0.65, vU);
            float a = m * soot * 0.5 * fade;
            o = vec4(ramp(heat) * 1.15 * m * fade * (1.0 - soot) + uSmoke * a, a);
          } else {
            float fade = smoothstep(0.0, 0.14, vU) * (1.0 - smoothstep(0.4, 1.0, vU));
            float a = m * 0.36 * fade;
            o = vec4(uSmoke * a + uCool * max(0.0, vHeat - vU * 4.0) * m * 0.5, a);
          }
        }
        if (o.r + o.g + o.b + o.a < 0.004) discard;
        gl_FragColor = o;
        #include <colorspace_fragment>
      }`,
  }));
}

/** A fixed ring of particles; the oldest slot is reused for the next emission. */
class Puffs {
  readonly mesh: T.Mesh<T.InstancedBufferGeometry, T.ShaderMaterial>;
  private readonly a: T.InstancedBufferAttribute;
  private readonly b: T.InstancedBufferAttribute;
  private readonly c: T.InstancedBufferAttribute;
  private next = 0;

  constructor(readonly capacity: number, look: SpellLook, floor: number) {
    const quad = new T.PlaneGeometry(1, 1);
    const geometry = new T.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute("position", quad.getAttribute("position"));
    geometry.setAttribute("uv", quad.getAttribute("uv"));
    const make = (fill: number) => {
      const array = new Float32Array(capacity * 4);
      if (fill) for (let i = 3; i < array.length; i += 4) array[i] = fill;
      const attribute = new T.InstancedBufferAttribute(array, 4);
      attribute.setUsage(T.DynamicDrawUsage);
      return attribute;
    };
    // Born long ago with a life of one second: every slot starts dead.
    this.a = make(-1e5);
    this.b = make(1);
    this.c = make(0);
    geometry.setAttribute("aA", this.a);
    geometry.setAttribute("aB", this.b);
    geometry.setAttribute("aC", this.c);
    geometry.instanceCount = capacity;
    quad.dispose();
    this.mesh = new T.Mesh(geometry, puffMaterial(look, floor));
    this.mesh.name = "Fireball fire";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }

  emit(kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number,
    birth: number, life: number, size: number, heat = 1): void {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    this.a.setXYZW(i, x, y, z, birth);
    this.b.setXYZW(i, vx, vy, vz, life);
    this.c.setXYZW(i, size, random.next(), kind, heat);
    this.a.needsUpdate = true;
    this.b.needsUpdate = true;
    this.c.needsUpdate = true;
  }

  set time(value: number) {
    this.mesh.material.uniforms.uTime.value = value;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

const UP = new T.Vector3(0, 1, 0);
const FORWARD = new T.Vector3(0, 0, 1);

/** One tween on the simulation clock; false if it was cancelled before the end. */
function phase(tweens: TweenManager, duration: number, step: (t: number) => void): Promise<boolean> {
  let done = false;
  return tweens.to({ duration, easing: Ease.linear, onUpdate: (t) => { step(t); done = t >= 1; } }).then(() => done);
}

/**
 * Throws one fireball. Resolves as the ball reaches `aim` (true), or early if
 * the tweens were cancelled (false); the splash plays on after it resolves and
 * cleans itself up.
 */
export async function hurlFireball(shot: FireballShot): Promise<boolean> {
  const { scene, tweens, look, size, aim, floor, leader } = shot;
  const budget = T.MathUtils.clamp(shot.particles / 60, 0.35, 1.5);
  const capacity = Math.round(T.MathUtils.clamp(170 * budget, 64, 240));
  const radius = size * 0.3;

  const puffs = new Puffs(capacity, look, floor);
  const ball = new T.Mesh(new T.IcosahedronGeometry(1, budget >= 0.9 ? 3 : 2), ballMaterial(look));
  ball.name = "Fireball";
  ball.renderOrder = 7;
  ball.frustumCulled = false;
  const corona = new T.Mesh(new T.PlaneGeometry(1, 1), coronaMaterial(look));
  corona.name = "Fireball corona";
  corona.renderOrder = 8;
  corona.frustumCulled = false;
  corona.onBeforeRender = (_renderer, _scene, camera) => {
    corona.quaternion.copy(camera.quaternion);
    corona.updateMatrixWorld();
  };
  scene.add(puffs.mesh, ball, corona);

  const ballU = ball.material.uniforms;
  const coronaU = corona.material.uniforms;
  let light = shot.light;
  let clock = 0;
  const tick = (now: number) => {
    clock = now;
    puffs.time = now;
    ballU.uTime.value = now;
  };
  const flicker = (now: number) => 1 + Math.sin(now * 37) * 0.09 + Math.sin(now * 61 + 1.3) * 0.06;

  let handedOff = false;
  const release = () => {
    light?.release();
    light = null;
  };
  const dispose = () => {
    release();
    puffs.dispose();
    ball.removeFromParent();
    ball.geometry.dispose();
    ball.material.dispose();
    corona.removeFromParent();
    corona.geometry.dispose();
    corona.material.dispose();
  };

  try {
    // 1. Ignition: the fire is drawn in off the air and swells on the staff head.
    const head = shot.source();
    // Placed before the first tween step, so no frame draws it at the origin.
    ball.position.copy(head);
    ball.scale.setScalar(radius * (leader ? 1 : 0.05));
    corona.position.copy(head);
    corona.scale.setScalar(radius * (leader ? 4.6 : 0.2));
    if (!leader) {
      const wisps = Math.max(4, Math.round(12 * budget));
      let lit = 0;
      ball.quaternion.setFromUnitVectors(FORWARD, UP);
      const ok = await phase(tweens, FIREBALL_IGNITE, (t) => {
        tick(t * FIREBALL_IGNITE);
        head.copy(shot.source());
        const grow = Ease.outBack(Math.min(1, t * 1.15));
        ball.position.copy(head).addScaledVector(UP, radius * 0.35 * grow);
        ball.scale.setScalar(radius * Math.max(0.05, grow));
        ballU.uHeat.value = 0.5 + 0.8 * t;
        corona.position.copy(ball.position);
        corona.scale.setScalar(radius * 4.6 * grow);
        coronaU.uGlow.value = 0.2 + 0.4 * t;
        light?.set(ball.position, (1.5 + 4 * t) * flicker(clock));
        for (; lit < wisps * Math.min(1, t * 1.25); lit += 1) {
          // A tongue of flame born out in the air, drawn in onto the head.
          const theta = random.next() * Math.PI * 2;
          const y = random.range(-0.4, 0.9);
          const reach = radius * random.range(2.2, 3.2);
          const ox = Math.cos(theta) * reach, oz = Math.sin(theta) * reach, oy = y * reach;
          const life = random.range(0.1, 0.15);
          const pull = 3.4 / (1 - Math.exp(-3.4 * life));
          puffs.emit(0, head.x + ox, head.y + oy, head.z + oz, -ox * pull, -oy * pull, -oz * pull,
            clock, life, radius * random.range(0.7, 1.1), 0.85);
        }
      });
      if (!ok) return false;
    }

    // 2. Launch.
    const start = leader ? head : ball.position.clone();
    const path = aim.clone().sub(start);
    const distance = path.length();
    const dir = path.clone().normalize();
    const flight = fireballFlight(distance);
    const lift = 0.1 + distance * 0.05;
    const base = clock;
    shot.onLaunch?.(start, flight);
    const muzzle = Math.round(7 * budget);
    for (let i = 0; i < muzzle; i += 1) {
      puffs.emit(0, start.x, start.y, start.z,
        dir.x * 1.3 + random.signed(0.7), dir.y * 1.3 + random.signed(0.5) + 0.3, dir.z * 1.3 + random.signed(0.7),
        base, random.range(0.18, 0.3), radius * random.range(1.1, 1.6), 1);
      if (i % 2 === 0) {
        puffs.emit(1, start.x, start.y, start.z, dir.x * 0.4 + random.signed(0.4), 0.25, dir.z * 0.4 + random.signed(0.4),
          base + 0.05, random.range(0.7, 1.0), radius * random.range(1.1, 1.5), 0.6);
      }
      puffs.emit(2, start.x, start.y, start.z,
        dir.x * 2.2 + random.signed(1.4), random.range(0.4, 1.8), dir.z * 2.2 + random.signed(1.4),
        base, random.range(0.35, 0.6), random.range(0.03, 0.045));
    }

    // 3. Flight: a flattened arc, picking up a little speed as it goes.
    const spacing = Math.max(radius * 0.32 / budget, distance / (44 * budget));
    const flames = Math.max(2, Math.floor(distance / spacing));
    const at = new T.Vector3();
    const was = start.clone();
    const sample = (t: number, out: T.Vector3) => {
      const s = t * (0.78 + 0.22 * t);
      return out.lerpVectors(start, aim, s).addScaledVector(UP, Math.sin(Math.PI * s) * lift);
    };
    const travel = new T.Vector3();
    let shed = 0;
    ball.quaternion.setFromUnitVectors(FORWARD, dir);
    ball.scale.setScalar(radius);
    const landed = await phase(tweens, flight, (t) => {
      const now = base + t * flight;
      tick(now);
      sample(t, at);
      travel.subVectors(at, was);
      if (travel.lengthSq() > 1e-8) ball.quaternion.setFromUnitVectors(FORWARD, travel.normalize());
      was.copy(at);
      ball.position.copy(at);
      // Stretched along its path, more so as it picks up speed.
      const stretch = 1.22 + 0.18 * t;
      ball.scale.set(radius * 0.94, radius * 0.94, radius * stretch);
      ballU.uHeat.value = 1.15 + 0.25 * t;
      corona.position.copy(at);
      corona.scale.setScalar(radius * 4.6 * flicker(now));
      coronaU.uGlow.value = 0.5 + 0.15 * t;
      light?.set(at, 4.5 * flicker(now));
      // Shed fire along the path travelled since the last frame, each piece aged
      // as if it had left the ball where the ball then was.
      for (; shed < flames * t; shed += 1) {
        const ts = shed / flames;
        sample(ts, travel);
        const birth = base + ts * flight;
        puffs.emit(0, travel.x + random.signed(radius * 0.3), travel.y + random.signed(radius * 0.3), travel.z + random.signed(radius * 0.3),
          -dir.x * 0.9 + random.signed(0.3), random.range(0.1, 0.4), -dir.z * 0.9 + random.signed(0.3),
          birth, random.range(0.08, 0.15), radius * random.range(0.8, 1.2), 0.8);
        if (shed % 2 === 0) {
          puffs.emit(1, travel.x, travel.y, travel.z, random.signed(0.2), random.range(0.1, 0.3), random.signed(0.2),
            birth + 0.05, random.range(0.5, 0.8), radius * random.range(0.6, 0.9), 0.2);
        }
        if (shed % 3 === 1) {
          puffs.emit(2, travel.x, travel.y, travel.z,
            -dir.x * 0.6 + random.signed(0.9), random.range(-0.2, 0.9), -dir.z * 0.6 + random.signed(0.9),
            birth, random.range(0.45, 0.75), random.range(0.028, 0.04));
        }
      }
    });
    if (!landed) return false;

    // 4. The splash plays out behind the caller's own impact.
    release();
    handedOff = true;
    void splash(shot, puffs, ball, corona, dir, base + flight, tick, budget, radius).finally(dispose);
    return true;
  } finally {
    if (!handedOff) dispose();
  }
}

async function splash(
  shot: FireballShot, puffs: Puffs, ball: T.Mesh, corona: T.Mesh, dir: T.Vector3, base: number,
  tick: (now: number) => void, budget: number, radius: number,
): Promise<void> {
  const { aim, floor, leader, tweens } = shot;
  const power = leader ? 0.55 : 1;
  const ballU = (ball.material as T.ShaderMaterial).uniforms;
  const coronaU = (corona.material as T.ShaderMaterial).uniforms;
  const shell = Math.round((leader ? 9 : 18) * budget);
  for (let i = 0; i < shell; i += 1) {
    // A shell of fire thrown out and on along the line of the throw.
    const theta = random.next() * Math.PI * 2, y = random.range(-0.5, 1);
    const across = Math.sqrt(1 - y * y), speed = random.range(1.2, 2.3) * power;
    puffs.emit(0, aim.x, aim.y, aim.z,
      (Math.cos(theta) * across + dir.x * 0.8) * speed, (y * 0.8 + 0.35) * speed, (Math.sin(theta) * across + dir.z * 0.8) * speed,
      base, random.range(0.32, 0.6), radius * random.range(1.4, 2.2) * (0.7 + 0.3 * power), 1.15);
  }
  const plume = Math.round((leader ? 4 : 10) * budget);
  for (let i = 0; i < plume; i += 1) {
    puffs.emit(1, aim.x + random.signed(0.1), aim.y + random.signed(0.1), aim.z + random.signed(0.1),
      random.signed(0.7) + dir.x * 0.35, random.range(0.2, 0.6), random.signed(0.7) + dir.z * 0.35,
      base + random.range(0.06, 0.22), random.range(1.1, 1.6), radius * random.range(1.6, 2.2) * power, 0.9);
  }
  const embers = Math.round((leader ? 12 : 28) * budget);
  for (let i = 0; i < embers; i += 1) {
    const theta = random.next() * Math.PI * 2, speed = random.range(1.2, 3.2) * power;
    puffs.emit(2, aim.x, aim.y, aim.z,
      Math.cos(theta) * speed + dir.x * 1.1, random.range(0.4, 2.4) * power, Math.sin(theta) * speed + dir.z * 1.1,
      base, random.range(0.6, 1.1), random.range(0.03, 0.05));
  }
  if (!leader) {
    // Burning splash on the stone round the target, licking up and dying away.
    const fires = Math.max(3, Math.round(7 * budget));
    for (let i = 0; i < fires; i += 1) {
      const theta = random.next() * Math.PI * 2, reach = random.range(0.08, 0.3);
      const x = aim.x + Math.cos(theta) * reach + dir.x * 0.08, z = aim.z + Math.sin(theta) * reach + dir.z * 0.08;
      const birth = base + random.range(0.05, 0.4);
      puffs.emit(0, x, floor + 0.04, z, random.signed(0.08), random.range(0.1, 0.3), random.signed(0.08),
        birth, random.range(0.45, 0.8), radius * random.range(1.0, 1.5), 1);
      puffs.emit(1, x, floor + 0.12, z, random.signed(0.1), 0.2, random.signed(0.1),
        birth + 0.25, random.range(0.8, 1.2), radius * random.range(0.9, 1.3), 0.3);
    }
  }

  const from = ball.scale.x;
  await phase(tweens, FIREBALL_TAIL, (t) => {
    const now = base + t * FIREBALL_TAIL;
    tick(now);
    // The ball itself bursts open and erodes away in the first third of a second.
    const burst = Math.min(1, t * FIREBALL_TAIL / 0.32);
    ball.visible = corona.visible = burst < 1;
    ball.scale.setScalar(from + radius * 1.7 * power * Ease.outCubic(burst));
    ballU.uBurst.value = burst;
    ballU.uHeat.value = 1.4 - burst;
    coronaU.uGlow.value = (1.25 * power) * (1 - smoothstep(burst, 0, 0.85));
    corona.scale.setScalar(radius * (6.5 + 5 * burst * power));
  });
}
