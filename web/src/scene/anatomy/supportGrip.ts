import * as T from "three";

/**
 * Two-handed robot guns (robotWeapon supportHold). The support fist is
 * modelled on the gun's foregrip and moves rigidly with it, so it can never
 * slide off; this pass poses both arms around the gun, at every sampled time
 * of every clip, solving both arms together (ArmL/ArmR x, y, z and
 * ElbowL/ElbowR x, y):
 *
 * - Hard: the bare left wrist ("SupportWrist", the arm's wrist ring) sits in
 *   the support fist's wrist coupling ("SupportGrip").
 * - Soft: the gun at low ready, as in the reference: the firing fist low on
 *   the right of the belly, the barrel angled down and forward across the
 *   body, the receiver upright. In the attack the gun comes up level before
 *   the chest (the queen's launcher tips up to lob) and settles back.
 * - Soft: the left forearm rises into the fist along the line it was
 *   modelled for, elbow low under the gun (the M4/M16 support position).
 * - Soft: the firing fist and forearm stay clear of the body.
 * - Light: frame-to-frame continuity.
 *
 * Because the gun's pose is only preferred, the firing arm gives way when
 * the support hand needs it to, so the left arm always reaches its hand.
 * The solved angles replace the clip's own rotation tracks for those bones;
 * everything else in the clip is left alone. In the death clip the robot
 * goes down still holding the gun at low ready, carried with the torso.
 *
 * Directions are in the bind frame of the right lower arm, which carries
 * the gun: the left forearm's modelled line into the fist, the barrel, and
 * the receiver's up. The stock is the butt pad's centre in the grip frame;
 * clearance is the radius about the torso's axis the firing arm keeps out of.
 */
export function supportGrip(scene: T.Object3D, clips: T.AnimationClip[],
  { forearm, barrel, up, stock: pad, lob, clearance }: {
    forearm: T.Vector3; barrel: T.Vector3; up: T.Vector3; stock: T.Vector3; lob: boolean; clearance: number;
  }) {
  const grip = scene.getObjectByName("SupportGrip");
  const wrist = scene.getObjectByName("SupportWrist");
  const stock = scene.getObjectByName("Stock");
  const armL = scene.getObjectByName("ArmL"), elbowL = scene.getObjectByName("ElbowL");
  const armR = scene.getObjectByName("ArmR"), elbowR = scene.getObjectByName("ElbowR");
  const torso = scene.getObjectByName("Torso");
  if (!grip || !wrist || !stock || !armL || !elbowL || !armR || !elbowR || !torso) return;
  // Sampling poses the skeleton: put every node back afterwards.
  const saved: [T.Object3D, T.Vector3, T.Quaternion, T.Vector3][] = [];
  scene.traverse((o) => saved.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));

  // Low ready and aimed: the fist's place relative to the right shoulder (in
  // the torso's frame) and the barrel's direction (in the figure's frame).
  const lowFist = new T.Vector3(0.11, -0.24, 0.2), aimFist = new T.Vector3(0.12, -0.19, 0.22);
  const lowLine = new T.Vector3(0.38, -0.22, 0.77).normalize();
  const aimLine = lob ? new T.Vector3(0.05, 0.45, 0.9).normalize() : new T.Vector3(0.05, -0.02, 1).normalize();

  const cuff = new T.Vector3(), fistGoal = new T.Vector3(), line = new T.Vector3(), top = new T.Vector3();
  const w = new T.Vector3(), e = new T.Vector3(), d = new T.Vector3(), b = new T.Vector3(), u = new T.Vector3();
  const fist = new T.Vector3(), mid = new T.Vector3(), axisO = new T.Vector3(), axisU = new T.Vector3();
  const q = new T.Quaternion();
  const limbs = [[armL, elbowL], [armR, elbowR]] as const;
  const P = 10, R = 27;
  const set = (p: number[]) => {
    for (let s = 0; s < 2; s++) {
      const [arm, elbow] = limbs[s];
      arm.rotation.set(p[5 * s], p[5 * s + 1], p[5 * s + 2]);
      elbow.rotation.x = p[5 * s + 3];
      elbow.rotation.y = p[5 * s + 4];
      arm.updateMatrixWorld(true);
    }
  };
  // How far a point is inside the clearance radius about the torso's axis.
  const intrusion = (p: T.Vector3) => {
    d.subVectors(p, axisO);
    d.addScaledVector(axisU, -d.dot(axisU));
    return Math.max(0, clearance - d.length());
  };
  const evaluate = (p: number[], prev: number[], out: Float64Array) => {
    set(p);
    out.fill(0);
    // Left wrist in the coupling, which rides the gun (hard: units of 2 mm).
    grip.getWorldPosition(cuff);
    wrist.getWorldPosition(w);
    for (let k = 0; k < 3; k++) out[k] = (w.getComponent(k) - cuff.getComponent(k)) / 0.002;
    // Left forearm along its modelled line.
    elbowL.getWorldPosition(e);
    d.subVectors(w, e).normalize();
    b.copy(forearm).transformDirection(elbowR.matrixWorld);
    for (let k = 0; k < 3; k++) out[3 + k] = d.getComponent(k) - b.getComponent(k);
    {
      // The gun's pose: fist place (units of 2 cm), barrel and up.
      b.copy(barrel).transformDirection(elbowR.matrixWorld);
      u.copy(up).transformDirection(elbowR.matrixWorld);
      stock.getWorldPosition(fist).addScaledVector(u, -pad.y).addScaledVector(b, -pad.z);
      for (let k = 0; k < 3; k++) out[6 + k] = (fist.getComponent(k) - fistGoal.getComponent(k)) / 0.02;
      for (let k = 0; k < 3; k++) out[9 + k] = (b.getComponent(k) - line.getComponent(k)) * 2;
      for (let k = 0; k < 3; k++) out[12 + k] = (u.getComponent(k) - top.getComponent(k)) * 1.5;
      // Fist and forearm clear of the body (firm: units of 3 mm).
      elbowR.getWorldPosition(e);
      mid.addVectors(e, fist).multiplyScalar(0.5);
      out[15] = intrusion(fist) / 0.003;
      out[16] = intrusion(mid) / 0.003;
    }
    for (let k = 0; k < P; k++) out[17 + k] = (p[k] - prev[k]) * 0.12;
    let cost = 0;
    for (let k = 0; k < R; k++) cost += out[k] * out[k];
    return cost;
  };
  const r0 = new Float64Array(R), r1 = new Float64Array(R);
  const J = Array.from({ length: P }, () => new Float64Array(R));
  // Damped Gauss-Newton (Levenberg-Marquardt).
  function solve(start: number[], prev: number[], iterations: number) {
    const free = P;
    let p = start.slice(), mu = 1, cost = evaluate(p, prev, r0);
    for (let it = 0; it < iterations && cost > 1e-4; it++) {
      for (let k = 0; k < free; k++) {
        const nudged = p.slice();
        nudged[k] += 1e-4;
        evaluate(nudged, prev, r1);
        for (let i = 0; i < R; i++) J[k][i] = (r1[i] - r0[i]) / 1e-4;
      }
      const A = Array.from({ length: free }, (_, a) =>
        Array.from({ length: free + 1 }, (_, c) => {
          let s = 0;
          if (c < free) {
            for (let i = 0; i < R; i++) s += J[a][i] * J[c][i];
            return a === c ? s * (1 + mu) + 1e-6 : s;
          }
          for (let i = 0; i < R; i++) s -= J[a][i] * r0[i];
          return s;
        }),
      );
      const step = gauss(A);
      const next = p.map((v, k) => (k < free ? v + step[k] : v));
      const trial = evaluate(next, prev, r1);
      if (trial < cost) {
        p = next;
        cost = trial;
        r0.set(r1);
        mu *= 0.4;
      } else {
        evaluate(p, prev, r0);
        mu *= 5;
      }
    }
    set(p);
    return p;
  }
  const angles = () => limbs.flatMap(([arm, elbow]) => [arm.rotation.x, arm.rotation.y, arm.rotation.z, elbow.rotation.x, elbow.rotation.y]);

  const mixer = new T.AnimationMixer(scene);
  for (const clip of clips) {
    const dying = clip.name === "death", attack = clip.name === "attack";
    const steps = Math.max(8, Math.ceil(clip.duration * 24));
    const times = Array.from({ length: steps + 1 }, (_, i) => (clip.duration * i) / steps);
    const action = mixer.clipAction(clip);
    action.setLoop(T.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.play();
    const solved: number[][] = [];
    let prev: number[] | null = null;
    for (const time of times) {
      mixer.setTime(time);
      scene.updateMatrixWorld(true);
      const authored = angles();
      {
        // Raise level before the chest through the shot, low ready otherwise.
        const s = time / clip.duration;
        const raise = attack ? T.MathUtils.smoothstep(s, 0.02, 0.2) * (1 - T.MathUtils.smoothstep(s, 0.78, 0.97)) : 0;
        torso.getWorldQuaternion(q);
        // Falling, the gun goes down with the torso; otherwise it is held
        // in the figure's frame.
        const frame = dying ? torso.matrixWorld : scene.matrixWorld;
        line.copy(lowLine).lerp(aimLine, raise).normalize().transformDirection(frame);
        top.set(0, 1, 0).transformDirection(frame);
        top.addScaledVector(line, -top.dot(line)).normalize();
        fistGoal.copy(lowFist).lerp(aimFist, raise).applyQuaternion(q).add(armR.getWorldPosition(w));
        torso.getWorldPosition(axisO);
        axisU.set(0, 1, 0).applyQuaternion(q);
      }
      prev = solve(prev ?? authored, prev ?? authored, prev ? 12 : 80);
      solved.push(prev);
    }
    action.stop();
    mixer.uncacheAction(clip);
    for (const [s, side] of [[0, "L"], [1, "R"]] as [number, string][]) {
      const names = [`Arm${side}.rotation[x]`, `Arm${side}.rotation[y]`, `Arm${side}.rotation[z]`, `Elbow${side}.rotation[x]`, `Elbow${side}.rotation[y]`];
      clip.tracks = clip.tracks.filter((t) => !names.includes(t.name) && t.name !== `Arm${side}.quaternion` && t.name !== `Elbow${side}.quaternion`);
      names.forEach((name, k) => clip.tracks.push(new T.NumberKeyframeTrack(name, times, solved.map((p) => p[5 * s + k]))));
    }
  }
  mixer.uncacheRoot(scene);
  for (const [o, p, r, s] of saved) {
    o.position.copy(p);
    o.quaternion.copy(r);
    o.scale.copy(s);
  }
  scene.updateMatrixWorld(true);
}

/** Solve an augmented n x (n+1) system by Gaussian elimination with pivoting. */
function gauss(m: number[][]) {
  const n = m.length;
  for (let c = 0; c < n; c++) {
    let best = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[best][c])) best = r;
    [m[c], m[best]] = [m[best], m[c]];
    const pivot = m[c][c] || 1e-12;
    for (let r = c + 1; r < n; r++) {
      const f = m[r][c] / pivot;
      for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = m[r][n];
    for (let k = r + 1; k < n; k++) s -= m[r][k] * x[k];
    x[r] = s / (m[r][r] || 1e-12);
  }
  return x;
}
