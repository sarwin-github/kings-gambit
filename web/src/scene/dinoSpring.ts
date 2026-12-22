import type * as T from "three";

/**
 * Secondary motion for dinosaur figures: spring-lagged tails and necks.
 *
 * The clips (dinoMotion.ts) carry the gait; this adds the inertia a clip
 * cannot know about. When the piece turns, starts, stops or lands, the tail
 * swings out behind it and whips back, and the head lags a little. It runs
 * after the mixer, adds small x/y rotation offsets on Tail1-7 and Neck1-3 and
 * never touches anything else.
 *
 * - One damped spring per bone, lower and looser toward the tail tip, so the
 *   segments overlap and the tip whips last.
 * - Driven by the model's world motion: sideways and forward acceleration,
 *   vertical acceleration and yaw rate, measured in figure units.
 * - Additive and clamped. If a clip leaves a bone axis alone that frame, the
 *   offset written last frame is taken back out first, so nothing piles up.
 * - Sleeps when settled and the piece is still: then it costs a matrix read.
 * - No allocations per frame. Holds no GPU resources; dispose() only drops
 *   the bone references.
 */
const TAIL = ["Tail1", "Tail2", "Tail3", "Tail4", "Tail5", "Tail6", "Tail7"];
const NECK = ["Neck1", "Neck2", "Neck3"];
const N = TAIL.length + NECK.length;
/** Per-bone share of the drive: grows toward the tail tip; the neck takes less. */
const WEIGHT = [.35, .45, .55, .65, .75, .85, 1, .5, .35, .25];
/** Natural frequency (rad/s): the tail loosens toward the tip; the neck is stiffer. */
const FREQ = [9, 8.2, 7.4, 6.6, 5.8, 5, 4.3, 10, 10, 10];
const DAMP = [.45, .45, .45, .45, .45, .45, .45, .7, .7, .7];
const LIMIT = .3;  // rad per bone
const DRIVE = .18; // rad, the most any one drive asks for per unit weight
const EPS = 4e-4;
const SNAP = .25; // figure units moved in one frame that count as a placement, not motion

const clampAbs = (v: number, m: number) => (v > m ? m : v < -m ? -m : v);
const wrapPi = (a: number) => (a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a);

export class DinoSpring {
  /** Builds the spring for a dinosaur figure, or returns null for any other rig. */
  static attach(model: T.Object3D): DinoSpring | null {
    const bones: T.Object3D[] = [];
    for (const name of [...TAIL, ...NECK]) {
      const bone = model.getObjectByName(name);
      if (!bone || !(bone as T.Bone).isBone) return null;
      bones.push(bone);
    }
    return new DinoSpring(model, bones);
  }

  private model: T.Object3D | null;
  private bones: T.Object3D[];
  // Spring state per bone: x = pitch offset, y = yaw offset.
  private readonly ox = new Float32Array(N);
  private readonly vx = new Float32Array(N);
  private readonly oy = new Float32Array(N);
  private readonly vy = new Float32Array(N);
  // What this spring last wrote (bone value and offset), to undo it when the mixer did not overwrite.
  private readonly wroteX = new Float32Array(N);
  private readonly wroteY = new Float32Array(N);
  private readonly lastX = new Float32Array(N);
  private readonly lastY = new Float32Array(N);
  private primed = false;
  private asleep = true;
  private px = 0; private py = 0; private pz = 0; private yaw = 0;
  private velX = 0; private velY = 0; private velZ = 0;
  private accX = 0; private accY = 0; private accZ = 0;
  private spin = 0;
  /** Largest drive this frame, in rad (diagnostics). */
  drive = 0;

  private constructor(model: T.Object3D, bones: T.Object3D[]) {
    this.model = model;
    this.bones = bones;
  }

  /** True while the springs are moving or being driven (for tests and profiling). */
  get active(): boolean {
    return !this.asleep;
  }

  /** Current offset on a bone (tests). */
  offset(name: string): { x: number; y: number } {
    const i = [...TAIL, ...NECK].indexOf(name);
    return { x: this.ox[i] ?? 0, y: this.oy[i] ?? 0 };
  }

  /** Call once per frame, right after the mixer has posed the skeleton. */
  update(delta: number): void {
    const model = this.model;
    if (!model || !(delta > 0)) return;
    const dt = Math.min(delta, 1 / 20);
    const e = model.matrixWorld.elements;
    const scale = Math.hypot(e[0], e[1], e[2]) || 1;
    const x = e[12] / scale, y = e[13] / scale, z = e[14] / scale;
    const fx = e[8], fz = e[10], rx = e[0] / scale, rz = e[2] / scale, fn = Math.hypot(fx, fz) || 1;
    const yaw = Math.atan2(fx, fz);
    // A board square is about .5 figure units and a glide moves at most ~.03
    // per frame, so anything past SNAP (plus slack for a slow frame) is the
    // scene placing the piece (undo, replay seek, capture staging, re-seat).
    if (!this.primed || Math.hypot(x - this.px, y - this.py, z - this.pz) > SNAP + 4 * delta) {
      // First frame, or a snap: no inertia across it.
      this.reset();
      this.primed = true;
      this.px = x; this.py = y; this.pz = z; this.yaw = yaw;
      return;
    }
    // Smoothed velocity, acceleration and yaw rate in figure units.
    const k = Math.min(1, dt * 12), ka = Math.min(1, dt * 10);
    const nvx = this.velX + ((x - this.px) / dt - this.velX) * k;
    const nvy = this.velY + ((y - this.py) / dt - this.velY) * k;
    const nvz = this.velZ + ((z - this.pz) / dt - this.velZ) * k;
    this.accX += ((nvx - this.velX) / dt - this.accX) * ka;
    this.accY += ((nvy - this.velY) / dt - this.accY) * ka;
    this.accZ += ((nvz - this.velZ) / dt - this.accZ) * ka;
    this.velX = nvx; this.velY = nvy; this.velZ = nvz;
    this.spin += (wrapPi(yaw - this.yaw) / dt - this.spin) * k;
    this.px = x; this.py = y; this.pz = z; this.yaw = yaw;

    const side = this.accX * rx + this.accZ * rz;               // toward the figure's left (+x)
    const ahead = (this.accX * fx + this.accZ * fz) / fn;       // forward
    const up = this.accY;
    // The tail lags out of a turn and away from a sideways push; it lifts when
    // the body brakes and dips when it is thrown upward. The head lags the same way, less.
    const tailYaw = clampAbs(.06 * side - .09 * this.spin, DRIVE);
    const tailPitch = clampAbs(-.05 * ahead - .04 * up, DRIVE);
    const neckYaw = clampAbs(-.03 * side - .04 * this.spin, DRIVE);
    const neckPitch = clampAbs(-.03 * ahead + .02 * up, DRIVE);
    this.drive = Math.max(Math.abs(tailYaw), Math.abs(tailPitch), Math.abs(neckYaw), Math.abs(neckPitch));
    const driven = this.drive > EPS;
    if (this.asleep && !driven) return;

    let moving = driven;
    const steps = dt > 1 / 50 ? 2 : 1, h = dt / steps;
    for (let i = 0; i < N; i++) {
      const tail = i < TAIL.length;
      const ty = (tail ? tailYaw : neckYaw) * WEIGHT[i], tx = (tail ? tailPitch : neckPitch) * WEIGHT[i];
      const w = FREQ[i], c = 2 * DAMP[i] * w;
      for (let s = 0; s < steps; s++) {
        this.vy[i] += (w * w * (ty - this.oy[i]) - c * this.vy[i]) * h;
        this.oy[i] = clampAbs(this.oy[i] + this.vy[i] * h, LIMIT);
        this.vx[i] += (w * w * (tx - this.ox[i]) - c * this.vx[i]) * h;
        this.ox[i] = clampAbs(this.ox[i] + this.vx[i] * h, LIMIT);
      }
      if (Math.abs(this.oy[i]) + Math.abs(this.vy[i]) + Math.abs(this.ox[i]) + Math.abs(this.vx[i]) > EPS) moving = true;
      this.apply(i);
    }
    if (!moving) {
      // Settled: take the last tiny offsets out and sleep.
      this.reset();
      this.asleep = true;
      return;
    }
    this.asleep = false;
  }

  private apply(i: number): void {
    const r = (this.bones[i] as T.Bone).rotation;
    // Untouched by the mixer this frame: undo our previous offset first.
    if (r.x === this.wroteX[i]) r.x -= this.lastX[i];
    if (r.y === this.wroteY[i]) r.y -= this.lastY[i];
    r.x += this.ox[i];
    r.y += this.oy[i];
    this.wroteX[i] = r.x; this.wroteY[i] = r.y;
    this.lastX[i] = this.ox[i]; this.lastY[i] = this.oy[i];
  }

  /** Drops all lag (and any offset still on a bone the mixer left alone). */
  reset(): void {
    for (let i = 0; i < this.bones.length; i++) {
      const r = (this.bones[i] as T.Bone).rotation;
      if (r.x === this.wroteX[i]) r.x -= this.lastX[i];
      if (r.y === this.wroteY[i]) r.y -= this.lastY[i];
      this.lastX[i] = this.lastY[i] = 0;
      this.wroteX[i] = this.wroteY[i] = NaN;
    }
    this.ox.fill(0); this.vx.fill(0); this.oy.fill(0); this.vy.fill(0);
    this.velX = this.velY = this.velZ = this.accX = this.accY = this.accZ = this.spin = 0;
    this.asleep = true;
  }

  dispose(): void {
    this.reset();
    this.bones = [];
    this.model = null;
  }
}
