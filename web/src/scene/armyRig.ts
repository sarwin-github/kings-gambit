import { hasStaffHead, staffHeadCentre } from "./anatomy/staffHeads";
import { ankleHeight, monsterPawLength } from "./anatomy/feet";
import { CANDLE_CARRY } from "./anatomy/candle";
import { KNIGHT_SPEAR } from "./templarArms";
import { wizardLift } from "./portraits";
import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import motion from "./periodMotion.json";
import type { Army } from "../core/armies";
import type { PieceKind } from "../core/types";

// Keep a single draw per unit. Pivots come from the sculpt so the same
// animation works across the different heights and shoulder widths.
export function bindArmy(scene: T.Group, army: Army, rank: PieceKind) {
  const parts = scene.children.slice() as T.Mesh<
    T.BufferGeometry,
    T.MeshStandardMaterial
  >[];
  const bones: T.Bone[] = [];
  function bone(name: string, parent: T.Object3D, point: T.Vector3) {
    const b = new T.Bone();
    b.name = name;
    b.position.copy(point).sub(parent.getWorldPosition(new T.Vector3()));
    parent.add(b);
    bones.push(b);
    return b;
  }
  const helmed = army === "templars" && (rank === "b" || rank === "n");
  const hips = bone("Hips", scene, new T.Vector3());
  const waist = parts.find((m) => m.name === "Torso")!.position;
  const torso = bone("Torso", hips, waist);
  const crown = bone(
    "Head",
    torso,
    new T.Vector3(
      0,
      army === "wizards" ? 0.98 + wizardLift(0.9) : waist.y + 0.43,
      helmed ? 0.018 : 0,
    ),
  );
  const pieces: T.BufferGeometry[] = [];
  for (const m of parts) {
    const arm = m.name.startsWith("Arm"),
      leg = m.name.startsWith("Boot");
    const side = m.name.slice(-1);
    const top =
      arm || leg ? bone(m.name, arm ? torso : hips, m.position) : torso;
    // Monsters' arms are long: their elbow sits lower, where the sculpt narrows.
    // Monster knees and ankle sockets use the same stretch as the leg mesh.
    const beastLeg = leg && army === "monsters";
    const scaleY = m.position.y / 0.419;
    const ankleY = beastLeg ? ankleHeight(monsterPawLength(rank)) * scaleY : 0.092;
    const bend = leg ? (beastLeg ? 0.247 * scaleY : m.position.y * 0.56) : m.position.y - (army === "monsters" ? 0.19 : 0.17);
    // Follow the actual stagger baked into each robot leg (armyFigures).
    const legPivot = (y: number) => {
      if (army !== "robots") return new T.Vector3(m.position.x, y, beastLeg ? 0.026 : 0);
      const stride = (side === "L" ? 1 : -1) * (1 - T.MathUtils.smoothstep(y / scaleY, 0.02, 0.425));
      const width = rank === "q" ? 0.845 : rank === "r" ? 0.97 : 0.91;
      return new T.Vector3(m.position.x + stride * 0.042 * width, y, stride * 0.057);
    };
    const lower =
      arm || leg
        ? bone(
            (arm ? "Elbow" : "Knee") + side,
            top,
            arm ? new T.Vector3(m.position.x, bend, 0.04) : legPivot(bend),
          )
        : crown;
    const foot = leg
      ? bone("Foot" + side, lower, army === "robots" ? legPivot(ankleY) : new T.Vector3(m.position.x, ankleY, beastLeg ? -0.006 : 0))
      : null;
    // A monster's claw hangs from its own wrist, so the hand can trail and
    // flop with the swing instead of riding the forearm like a splint.
    const wristY = 0.36;
    const wrist =
      arm && army === "monsters"
        ? bone("Wrist" + side, lower, new T.Vector3(m.position.x, wristY, 0.125))
        : null;
    if (!m.isMesh) {
      scene.remove(m);
      continue;
    }
    m.updateMatrix();
    const geo = m.geometry.applyMatrix4(m.matrix);
    const p = geo.getAttribute("position");
    const weight = new Float32Array(p.count * 4),
      idx = new Uint16Array(p.count * 4);
    const prop = geo.getAttribute("prop");
    // The sword hand can turn its grip to plant the blade when kneeling.
    const grip = army === "templars" && m.name === "ArmL" && ["p","q","k"].includes(rank)
      ? bone("ElbowGrip", lower, new T.Vector3(m.position.x+.038,.6065,.192))
      : null;
    // Read tagged vertices in the final bind pose, so a weapon keeps its
    // effect origin as the armor proportions change.
    // Ports 7, 8 and 9 (robotWeapon, robots.ts): the support fist's wrist
    // coupling on the gun, the bare left wrist that reaches for it, and the
    // gun's butt pad. Port 10 is the chest core's recess (anatomy/coreFlame).
    if (army === "robots" && (m.name === "Torso" || m.name === "ArmR" || m.name === "ArmL")) {
      const sockets = new Map<number, T.Box3>();
      const vertex = new T.Vector3();
      for (let i=0; i<p.count; i++) {
        const id = prop.getX(i);
        if (!id || id === 6 || id > 10) continue;
        if (!sockets.has(id)) sockets.set(id, new T.Box3());
        sockets.get(id)!.expandByPoint(vertex.fromBufferAttribute(p,i));
      }
      for (const [id,bounds] of sockets) {
        const marker = new T.Object3D();
        marker.name = id === 5 ? "Muzzle" : id === 7 ? "SupportGrip" : id === 8 ? "SupportWrist" : id === 9 ? "Stock"
          : id === 10 ? "Core" : "Rack" + id;
        marker.userData.size = bounds.getSize(new T.Vector3());
        const parent = arm ? lower : torso;
        bounds.getCenter(marker.position).sub(parent.getWorldPosition(vertex));
        parent.add(marker);
      }
    }
    const sickle = army === "robots" && rank === "n" && m.name === "ArmR";
    if (sickle || (army==="templars" && m.name==="ArmL" && ["p","q","k"].includes(rank))) {
      // Locate the steel after the grip and plate transforms, before merging the skin.
      const tip = new T.Vector3(), v = new T.Vector3();
      const mount = grip ?? lower;
      const pivot = mount.getWorldPosition(new T.Vector3());
      let reach = 0;
      for(let i=0;i<p.count;i++){
        if(!sickle && !prop.getX(i)) continue;
        v.fromBufferAttribute(p,i);
        const distance=v.distanceToSquared(pivot);
        if(distance>reach){reach=distance;tip.copy(v);}
      }
      const marker = new T.Object3D();
      marker.name="BladeTip";
      marker.position.copy(tip).sub(pivot);
      mount.add(marker);
    }
    // The pawn's and rook's great helms sit across the head/torso blend, so
    // their lower faceplates were only part head-weighted: scaleHead and any
    // head turn bent them, and the straight centre strip no longer followed
    // the visor. Every part wholly above the gorget goes rigidly with the head.
    // Heights are after fitPlate (armorSurface), which lifts the torso and,
    // for the pawn, compresses the head: the helms' lowest points land at
    // about 0.9825 (pawn) and 0.9425 (rook), above the aventail and the
    // collar (pawn, from about 0.92 and 0.86) and the gorget (rook, 0.93).
    const helm =
      army === "templars" && (rank === "p" || rank === "r") && m.name === "Torso"
        ? partsAbove(geo, rank === "r" ? 0.935 : 0.975)
        : null;
    // A robot's collar, yoke and neck parts straddle the head split: split
    // per vertex, a head turn twisted them like rubber. Each part moves
    // rigidly instead, with the head if it sits mostly above the split, with
    // the chest otherwise.
    const robotNeck =
      army === "robots" && m.name === "Torso"
        ? partsAbove(geo, crown.position.y + waist.y - 0.026, "centre")
        : null;
    // The three wool mantles have sewn borders. Bind those to the same surface
    // as the wool, leaving the neck, cross and shoulder clasps on the torso.
    const mantle = geo.getAttribute("mantle");
    const rootY = rank === "r" ? 0.61 : 0.704;
    const hemY = rank === "r" ? 0.31 : 0.38;
    const cloth = mantle && m.name === "Torso" ? bone("Mantle", hips, new T.Vector3(0, rootY, -0.19)) : null;
    const hem = cloth ? [-1, 1].map(s => bones.indexOf(bone(s < 0 ? "MantleR" : "MantleL",
      cloth, new T.Vector3(s * 0.16, hemY, -0.237)))) : null;
    // Parts pinned to the chest (monsters.ts): the queen's wings rise past
    // the neck but must not turn with the head. Above 1, a wing flexing on
    // its own bone, rooted on the shoulder blade, by the excess.
    const pin = geo.getAttribute("pin");
    const wings = pin ? wingBones(geo, pin, torso) : null;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i),
        k = i * 4;
      let mix =
        arm || leg
          ? // Robot plates hinge at knee and elbow: a sharp split, so each
            // plate moves rigidly.
            army === "robots"
            ? 1 - T.MathUtils.smoothstep(y, bend - 0.015, bend + 0.015)
            : 1 - T.MathUtils.smoothstep(y, bend - 0.055, bend + 0.055)
          : army === "robots"
            ? // A machine's head turns on a collar as one rigid piece: a sharp
              // split under the jaw, above the chest plate and yoke, so a turn
              // never shears the jaw or the plates.
              T.MathUtils.smoothstep(
                y,
                crown.position.y + waist.y - 0.029,
                crown.position.y + waist.y - 0.023,
              )
            : T.MathUtils.smoothstep(
              y,
              crown.position.y + waist.y - 0.035,
              crown.position.y + 0.035 + waist.y,
            );
      // Only mail flexes. The gorget stays on the chest and the entire helmet
      // follows the head, including the chin and the visor hinges.
      if (helmed && m.name === "Torso") mix = T.MathUtils.smoothstep(y, 0.977, 1.011);
      if (helm?.[i]) mix = 1;
      if (robotNeck) mix = robotNeck[i];
      if (arm && prop?.getX(i)) mix = 1;
      if (beastLeg) mix = 1 - T.MathUtils.smoothstep(y, bend - 0.067 * scaleY, bend + 0.065 * scaleY);
      const toe = foot ? 1 - T.MathUtils.smoothstep(y, ankleY - 0.018, ankleY + 0.051) : 0;
      const hand = wrist ? (1 - T.MathUtils.smoothstep(y, wristY - 0.04, wristY + 0.02)) * mix : 0;
      idx[k] = bones.indexOf(top);
      idx[k + 1] = bones.indexOf(lower);
      idx[k + 2] = foot ? bones.indexOf(foot) : wrist ? bones.indexOf(wrist) : 0;
      weight[k] = (1 - mix) * (1 - toe);
      weight[k + 1] = (mix - hand) * (1 - toe);
      weight[k + 2] = toe + hand;
      if (grip && prop?.getX(i)) idx[k+1] = bones.indexOf(grip);
      if (cloth && hem && mantle?.getX(i) && y < rootY + 0.11) {
        const hang = 1 - T.MathUtils.smoothstep(y, rootY - 0.14, rootY + 0.11);
        const free = hang * (1 - T.MathUtils.smoothstep(y, hemY - 0.115, hemY + 0.14));
        const left = T.MathUtils.smoothstep(p.getX(i), -0.21, 0.21);
        idx[k] = bones.indexOf(torso);
        idx[k + 1] = bones.indexOf(cloth);
        idx[k + 2] = hem[0];
        idx[k + 3] = hem[1];
        weight[k] = 1 - hang;
        weight[k + 1] = hang - free;
        weight[k + 2] = free * (1 - left);
        weight[k + 3] = free * left;
      }
      const pinned = pin ? pin.getX(i) : 0;
      if (pinned > 0) {
        const wing = pinned > 1 && wings ? wings[p.getX(i) > 0 ? 0 : 1] : null;
        const flex = wing ? pinned - 1 : 0;
        idx[k] = bones.indexOf(top);
        idx[k + 1] = wing ? bones.indexOf(wing) : 0;
        idx[k + 2] = idx[k + 3] = 0;
        weight[k] = 1 - flex;
        weight[k + 1] = flex;
        weight[k + 2] = weight[k + 3] = 0;
      }
    }
    if (pin) geo.deleteAttribute("pin");
    geo.deleteAttribute("mantle");
    geo.deleteAttribute("prop");
    geo.setAttribute("skinIndex", new T.Uint16BufferAttribute(idx, 4));
    geo.setAttribute("skinWeight", new T.Float32BufferAttribute(weight, 4));
    pieces.push(geo);
    scene.remove(m);
  }

  if (army === "wizards") {
    // The tunic, hands and carried staff arrive together, with source weights.
    for (const d of [-1, 1]) {
      const suffix = d === 1 ? "L" : "R";

      const thigh = bone(
        "Boot" + suffix,
        hips,
        new T.Vector3(d * 0.076, 0.55, 0),
      );
      const knee = bone(
        "Knee" + suffix,
        thigh,
        new T.Vector3(d * 0.103, 0.285, 0.023),
      );
      bone("Foot" + suffix, knee, new T.Vector3(d * 0.13, 0.061, 0.017));
      const arm = bone(
        "Arm" + suffix,
        torso,
        new T.Vector3(d * 0.132, 1.044, 0),
      );
      const forearm = bone("Elbow" + suffix, arm, new T.Vector3(d * 0.229, 0.964, 0.06));
      if(d<0) {
        const focus=new T.Object3D();
        focus.name="StaffFocus";
        // Centre of the gold staff head in the robe's bind pose, or of the
        // rook's crystal and bishop's flame (anatomy/staffHeads).
        const width=rank==="q"?.89:rank==="k"?1.06:1;
        (hasStaffHead(rank)
          ? focus.position.copy(staffHeadCentre(rank))
          : focus.position.set(-.507*.664*width,1.51*.664+wizardLift(1.51*.664),.142*.664))
          .sub(forearm.getWorldPosition(new T.Vector3()));
        forearm.add(focus);
      }
    }
  }
  // A bone for each wing, at its root on the shoulder blade (the pinned
  // vertices nearest it), parented to the chest.
  function wingBones(geo: T.BufferGeometry, pin: T.BufferAttribute | T.InterleavedBufferAttribute, parent: T.Bone) {
    const p = geo.getAttribute("position");
    const roots = [new T.Vector3(), new T.Vector3()], counts = [0, 0];
    for (let i = 0; i < p.count; i++) {
      const f = pin.getX(i) - 1;
      if (f <= 0 || f > 0.03) continue;
      const side = p.getX(i) > 0 ? 0 : 1;
      roots[side].x += p.getX(i);
      roots[side].y += p.getY(i);
      roots[side].z += p.getZ(i);
      counts[side]++;
    }
    if (!counts[0] || !counts[1]) return null;
    return (["L", "R"] as const).map((s, k) => bone("Wing" + s, parent, roots[k].divideScalar(counts[k])));
  }
  // Resolve the chest-to-arm blend after both arm bones exist.
  if (army === "monsters") {
    const limb = (side: string) => {
      const arm = bones.findIndex((b) => b.name === "Arm" + side);
      const elbow = bones.findIndex((b) => b.name === "Elbow" + side);
      const wrist = bones.findIndex((b) => b.name === "Wrist" + side);
      const bend = bones[elbow].getWorldPosition(new T.Vector3()).y;
      return { arm, elbow, wrist, bend };
    };
    const left = limb("L"), right = limb("R"), trunk = bones.indexOf(torso);
    for (const geo of pieces) {
      const blend = geo.getAttribute("shoulderBlend");
      const idx = geo.getAttribute("skinIndex"), weights = geo.getAttribute("skinWeight");
      const p = geo.getAttribute("position");
      for (let i = 0; i < p.count; i++) {
        const w = blend.getX(i);
        if (w <= 0) continue;
        const { arm, elbow, wrist, bend } = p.getX(i) > 0 ? left : right;
        const y = p.getY(i);
        const forearm = w * (1 - T.MathUtils.smoothstep(y, bend - 0.055, bend + 0.055));
        const hand = forearm * (1 - T.MathUtils.smoothstep(y, 0.32, 0.38));
        idx.setXYZW(i, trunk, arm, elbow, wrist);
        weights.setXYZW(i, 1 - w, w - forearm, forearm - hand, hand);
      }
      geo.deleteAttribute("shoulderBlend");
    }
  }
  const body = new T.SkinnedMesh(mergeGeometries(pieces), parts[0].material);
  body.name = "Livery";
  scene.add(body);
  scene.updateMatrixWorld(true);
  body.bind(new T.Skeleton(bones));
  for (const g of pieces) g.dispose();
  const heavy = rank === "r" || army === "robots",
    caster = army === "wizards";
  const guard = caster ? motion.cast : heavy ? motion.heavy : motion.guard;
  const stride = motion.walk;
  // A resting bend at the elbow, so arms hang relaxed instead of dead
  // straight. Casters already gesture; armed knights keep their tuned grip.
  // Negative folds the forearm forward; monster forearms are sculpted a little
  // forward already, and a positive bend straightened them into stilts.
  const bend = caster ? 0.04 : army === "templars" ? -0.12 : army === "monsters" ? (rank === "r" ? -0.3 : -0.55) : 0.26;
  const track = (node: string, t: number[], v: number[]) =>
    new T.NumberKeyframeTrack(node, t, v);
  // Local angles are differences of the sampled world-space joint directions.
  // Keep the leg motion while cancelling forward travel (the board drives it).
  function cycle(
    name: string,
    frames: number[][],
    duration: number,
    walking: boolean,
  ) {
    const times = frames.map((_, i) => (duration * i) / (frames.length - 1));
    const sample = (col: number, gain: number, limit = 0.48) =>
      frames.map((row) =>
        T.MathUtils.clamp((row[col] - frames[0][col]) * gain, -limit, limit),
      );
    const tracks = [
      track("Torso.rotation[x]", times, sample(1, 0.68, 0.12)),
      track("Torso.rotation[y]", times, sample(2, -0.48, 0.2)),
      track("Torso.rotation[z]", times, sample(3, 0.52, 0.09)),
      // The monster muzzle crosses the neck blend. Keep the skull aligned
      // with the jaw during idle and let the chest carry the breathing.
      track("Head.rotation[y]", times, sample(2, army === "monsters" && !walking ? 0 : 0.27, 0.1)),
      track("Hips.position[y]", times, sample(0, walking ? 0.35 : 0.26, 0.025)),
    ];
    for (const side of ["L", "R"]) {
      const n = side === "L" ? 4 : 8;
      const pace = army === "monsters" ? 0.71 : heavy ? 0.69 : caster ? 0.82 : 0.88;
      const thigh = walking
        ? frames.map((f) => f[n] * pace)
        : sample(n, 0.16, 0.024);
      const knee = walking
        ? frames.map((f) => Math.max(0, f[n + 1] - f[n]) * pace)
        : times.map(() => 0);
      tracks.push(
        track("Boot" + side + ".rotation[x]", times, thigh),
        track("Knee" + side + ".rotation[x]", times, knee),
        track(
          "Foot" + side + ".rotation[x]",
          times,
          knee.map((v, i) => -(v + thigh[i]) * 0.76),
        ),
        track(
          "Arm" + side + ".rotation[x]",
          times,
          walking
            ? frames.map((_, i) => -thigh[i] * 0.5)
            : sample(n + 2, 0.36, 0.078),
        ),
        track(
          "Elbow" + side + ".rotation[x]",
          times,
          // A light swing with the stride, about the resting bend.
          sample(n + 3, 0.15, 0.085).map(
            (v, i) => v + bend + (walking ? 0.08 * Math.sin((2 * Math.PI * i) / (frames.length - 1) + (side === "L" ? 0 : Math.PI)) : 0),
          ),
        ),
      );
    }
    if (army === "monsters" && rank === "r") ape(tracks, times, duration, walking);
    if (army === "robots") servo(tracks, times, duration, walking);
    if (army === "monsters" && rank !== "r") prowl(tracks, times, duration, walking);
    // Not mirror images: the right arm hangs a little lower than the left.
    if (army === "monsters")
      for (const t of tracks) {
        if (t.name === "ArmR.rotation[x]") for (let i = 0; i < t.values.length; i++) t.values[i] += 0.14;
        if (t.name === "ElbowR.rotation[x]") for (let i = 0; i < t.values.length; i++) t.values[i] += 0.1;
      }
    if (helmed) {
      const yaw = tracks.find((k) => k.name === "Head.rotation[y]")!;
      const phase = times.map((time) => (2 * Math.PI * time) / duration);
      phase.forEach((a, i) => {
        yaw.values[i] += walking ? 0.06 * Math.sin(a) : 0.26 * Math.sin(a - 0.45);
      });
      tracks.push(track("Head.rotation[x]", times, phase.map((a) =>
        0.065 + (walking ? 0.022 : 0.04) * Math.cos(2 * a))));
    }
    if (army === "templars") {
      armoredStride(tracks, times, duration, walking);
      if (rank === "q") carryCandle(tracks);
      if (walking) stance(tracks, times, duration, true);
    }
    if (!walking) {
      stance(tracks, times, duration);
      plant(tracks, times);
    }
    if (army === "templars") {
      for (const t of tracks) {
        t.values[t.values.length-1] = t.values[0];
        t.setInterpolation(T.InterpolateSmooth);
      }
    }
    return new T.AnimationClip(name, duration, tracks);
  }
  // Add f(phase) to a bone track, creating it (zeroed) if the clip has none.
  function nudger(tracks: T.KeyframeTrack[], times: number[], duration: number) {
    return (node: string, f: (w: number) => number) => {
      let t = tracks.find((k) => k.name === node);
      if (!t) tracks.push((t = track(node, times, times.map(() => 0))));
      times.forEach((time, i) => (t!.values[i] += f((2 * Math.PI * time) / duration)));
    };
  }
  // The resting stance on the board: a fighter's, not a statue's. Each army
  // stands ready in its own way: knights in a shield-forward guard, casters
  // with the staff levelled and the free hand raised to ward or cast,
  // monsters crouched to pounce. (Robots take their guard in servo().)
  // Legs: the lead (shield/staff side, -X) foot steps forward, both knees
  // give and the feet set a little apart; plant() then lowers the hips onto
  // the shortened legs and lays the soles flat. The back foot barely moves
  // back, so capes, gowns and robes behind the legs are not pushed through.
  // A carried weapon stays in guard while the legs move underneath it.
  // Solve the two leg links from the desired sole path, in the final proportions.
  function armoredStride(tracks: T.KeyframeTrack[], times: number[], duration: number, walking: boolean) {
    const nudge = nudger(tracks, times, duration);
    const running = walking && duration < .8;
    const phase = times.map(t => 2 * Math.PI * t / duration);
    const set = (name: string, value: (w: number) => number) => {
      const target = tracks.find(track => track.name === name);
      if (target) target.values.set(phase.map(value));
      else tracks.push(track(name, times, phase.map(value)));
    };
    if (!walking) {
      // One breath with a longer exhale. Leave the feet and weapon grip planted.
      const breath = (w: number) => Math.sin(w) + .18 * Math.sin(2*w);
      nudge("Torso.rotation[x]", w => -.029 * breath(w));
      nudge("Torso.rotation[z]", w => .018 * Math.sin(w-.7));
      nudge("Head.rotation[x]", w => .018 * breath(w-.45));
      if (!helmed) nudge("Head.rotation[y]", w => .083 * Math.sin(w+.5));
      for (const side of ["L","R"]) {
        nudge("Arm"+side+".rotation[x]", w => .022*breath(w-.33));
        nudge("Elbow"+side+".rotation[x]", w => -.029*breath(w-.75));
      }
      return;
    }
    const lift = running ? .26 : heavy ? .115 : .16;
    const reach = running ? .56 : heavy ? .44 : .49;
    const length = (name:string) => standY(bones.find(b=>b.name===name)!.getWorldPosition(new T.Vector3()).y);
    const upper = length("BootL") - length("KneeL");
    const lower = length("KneeL") - length("FootL");
    const leg = upper+lower;
    const drop = (w:number) => leg*(.055+.105*Math.cos(w)**2);
    set("Hips.position[y]", w => -drop(w));
    set("Torso.rotation[x]", w => (running ? .12 : .023) + .017*Math.sin(2*w-.4));
    set("Torso.rotation[y]", w => -.092*Math.cos(w-.25));
    set("Torso.rotation[z]", w => .034*Math.sin(w));
    set("Head.rotation[y]", w => .072*Math.cos(w-.5));
    set("Head.rotation[x]", w => -.016*Math.sin(2*w-.7));
    for (const [side,shift] of [["L",0],["R",Math.PI]] as const) {
      const solve = (w:number) => {
        const a=w+shift;
        const swing=Math.max(0,-Math.sin(a));
        const z=leg*reach*Math.cos(a);
        const y=leg-drop(w)-leg*lift*swing*swing;
        const knee=Math.acos(T.MathUtils.clamp((y*y+z*z-upper*upper-lower*lower)/(2*upper*lower),-1,1));
        const thigh=-Math.atan2(z,y)-Math.atan2(lower*Math.sin(knee),upper+lower*Math.cos(knee));
        return { thigh, knee, foot: -thigh-knee+.21*swing*swing };
      };
      set("Boot"+side+".rotation[x]", w => solve(w).thigh);
      set("Knee"+side+".rotation[x]", w => solve(w).knee);
      set("Foot"+side+".rotation[x]", w => solve(w).foot);
      set("Arm"+side+".rotation[x]", w => (heavy ? .07 : .115)*Math.cos(w+shift-.26));
      set("Elbow"+side+".rotation[x]", w => bend-.058*Math.sin(w+shift-.48));
    }
  }

  function stance(tracks: T.KeyframeTrack[], times: number[], duration: number, upperOnly = false) {
    const nudge = nudger(tracks, times, duration);
    const legs = (lead: number, trail: number, leadKnee: number, trailKnee: number, splay: number) => {
      if (upperOnly) return;
      for (const [side, s, hip, knee] of [["R", -1, -lead, leadKnee], ["L", 1, trail, trailKnee]] as const) {
        nudge("Boot" + side + ".rotation[x]", () => hip);
        nudge("Knee" + side + ".rotation[x]", () => knee);
        nudge("Boot" + side + ".rotation[z]", () => s * splay);
      }
    };
    type Arm = { x: number; z?: number; y?: number; elbow: number; elbowY?: number };
    const arms = (sides: { L?: Arm; R?: Arm }) => {
      for (const side of ["L", "R"] as const) {
        const a = sides[side];
        if (!a) continue;
        nudge("Arm" + side + ".rotation[x]", () => a.x);
        if (a.z) nudge("Arm" + side + ".rotation[z]", () => a.z!);
        if (a.y) nudge("Arm" + side + ".rotation[y]", () => a.y!);
        nudge("Elbow" + side + ".rotation[x]", () => a.elbow);
        if (a.elbowY) nudge("Elbow" + side + ".rotation[y]", () => a.elbowY!);
      }
    };
    const lean = (torso: number, turn: number, head: number, look: number) => {
      nudge("Torso.rotation[x]", () => torso);
      nudge("Torso.rotation[y]", () => turn);
      nudge("Head.rotation[x]", () => head);
      nudge("Head.rotation[y]", () => look);
    };
    if (army === "templars") {
      if (rank === "q") {
        // Poised, not crouched: a slight lean in, chin up, the dagger hand
        // drawn up and forward. The candle arm is counter-rotated by the
        // lean so the dish stays level.
        legs(0.06, 0.02, 0.08, 0.05, 0.015);
        lean(0.05, 0.08, -0.09, -0.06);
        nudge("ArmR.rotation[x]", () => 0.05);
        arms({ L: { x: -0.32, z: 0.06, elbow: -0.5 } });
        return;
      }
      // Shield (-X hand) brought up and across before the body, the shield
      // shoulder turned in; the sword (+X hand) cocked up at the shoulder,
      // ready to strike. The shield rides the forearm: the elbow stays
      // nearly open so its face still looks at the enemy, not the sky.
      legs(0.24, 0.05, 0.36, 0.2, 0.045);
      lean(0.11, 0.14, -0.05, -0.12);
      const shield: Arm = { x: -0.34, z: 0.15, elbow: 0.06 };
      if (rank === "b")
        // The archer: bow pushed out before him, the draw hand up at the chest.
        arms({ R: { x: -0.42, z: 0.1, elbow: 0.08 }, L: { x: -0.32, z: 0.12, elbow: -0.85 } });
      else if (rank === "r")
        // The war hammer raised at the shoulder, the free fist up.
        arms({ L: { x: -0.34, z: 0.2, elbow: -0.45 }, R: { x: -0.4, z: -0.04, elbow: -0.85 } });
      else if (rank === "n") {
        // A low spear guard: the shaft levelled forward at the hip, point
        // raised toward the enemy, beside the shield.
        arms({ L: { x: -0.22, z: 0.12, elbow: 0 }, R: shield });
        const level = KNIGHT_SPEAR.rotation.x + 1.38;
        nudge("WarSpear.rotation[x]", () => level);
        // Swung in a little, so the point leads straight ahead past the turn.
        nudge("WarSpear.rotation[z]", () => KNIGHT_SPEAR.rotation.z + 0.3);
      } else arms({ L: { x: -0.34, z: 0.2, elbow: -0.42 }, R: shield });
      return;
    }
    if (army === "wizards") {
      const regal = rank === "k" || rank === "q";
      legs(0.14, 0.03, 0.2, 0.12, regal ? 0.025 : 0.035);
      // The queen stands tall and poised: less lean, so her head is carried
      // over her shoulders rather than thrust forward. The head keeps the
      // others' angle to the body, so her neck stays seated in the collar
      // (tilting it back swung the neck out of it).
      if (rank === "q") lean(0.02, 0.12, -0.08, -0.1);
      else lean(regal ? 0.06 : 0.09, 0.12, -0.08, -0.1);
      // Staff (-X hand, one-handed) tipped forward at the enemy: with no
      // wrist, the staff leans as the forearm does, so the fist draws back a
      // little and the head of the staff tips forward over it. The free hand
      // is raised in a ward, as in the reference: upper arm out and a little
      // forward, forearm upright, open hand at head height. The wizard arm
      // is sculpted already bent (forearm up and forward in the bind pose),
      // so these are small corrections, solved against the hand's position;
      // large rotations tore the shoulder skin and read as a broken arm.
      // The knight instead holds his tome open on the upturned palm before
      // him (anatomy/handProps): forearm forward at the chest, turned palm up
      // (elbow z), solved the same way; the arm stays out from the body so
      // the sleeve clears the capelet.
      // The king holds his hand out a little and raised, palm up and open,
      // his orbs hovering over it (anatomy/orbs): the ward's arm, the forearm
      // only turned palm up (elbow y/z), solved the same way.
      const free: Arm =
        rank === "n"
          ? { x: 0.232, y: -0.411, z: 0.033, elbow: -0.217, elbowY: -0.381 }
          : rank === "k"
            ? { x: 0.306, y: -0.341, z: 0.237, elbow: -0.691, elbowY: -0.33 }
            : { x: 0.136, y: -0.158, z: 0.279, elbow: -0.688 };
      arms({ R: { x: 0.24, z: -0.05, elbow: -0.04 }, L: free });
      if (rank === "n") nudge("ElbowL.rotation[z]", () => -0.936);
      if (rank === "k") nudge("ElbowL.rotation[z]", () => -0.956);
      return;
    }
    if (army === "monsters") {
      // A predator's crouch: hips low, knees deep, the back hunched over
      // them, the head thrust forward and up to watch, the claws out before
      // the body ready to pounce.
      const ape = rank === "r";
      const crouched = ape || rank === "p";
      if (crouched) legs(0.43, 0.05, 0.66, 0.45, 0.105);
      else legs(0.26, 0.04, 0.38, 0.24, 0.085);
      lean(ape ? 0.1 : 0.16, 0.08, -0.14, 0);
      arms({
        L: { x: ape ? -0.2 : -0.36, z: -0.05, elbow: ape ? -0.12 : -0.3 },
        R: { x: ape ? -0.2 : -0.36, z: 0.05, elbow: ape ? -0.12 : -0.3 },
      });
    }
  }
  // Leg lengths as the figure will stand on the board: the Templars' legs are
  // lengthened after binding (anatomy/proportions PLANS bands).
  // The wizards' legs are lengthened too (armyFigures, WIZARD_LEGS).
  const legBand =
    army === "templars" && rank !== "q"
      ? rank === "r" ? [0.12, 0.44, 1.4] : [0.13, 0.52, 1.17]
      : army === "wizards" ? [0.1, 0.5, 1.2] : null;
  const standY = (y: number) => {
    if (!legBand) return y;
    const [from, to, s] = legBand;
    return y < from ? y : y < to ? from + (y - from) * s : from + (to - from) * s + (y - to);
  };
  // Keep the idle's feet on the floor: at every key, lower the hips so the
  // lower ankle stands where it stood in the bind pose, and lay each sole
  // flat by undoing the hip and knee angles at the ankle.
  function plant(tracks: T.KeyframeTrack[], times: number[]) {
    const get = (name: string) => tracks.find((t) => t.name === name);
    const val = (name: string, i: number) => get(name)?.values[i] ?? 0;
    let hips = get("Hips.position[y]");
    if (!hips) tracks.push((hips = track("Hips.position[y]", times, times.map(() => 0))));
    const at = (name: string) => {
      const p = bones.find((b) => b.name === name)!.getWorldPosition(new T.Vector3());
      return p.setY(standY(p.y));
    };
    const legs = (["L", "R"] as const).map((s) => {
      const hip = at("Boot" + s), knee = at("Knee" + s), ankle = at("Foot" + s);
      return { s, thigh: knee.clone().sub(hip), shin: ankle.sub(knee) };
    });
    const rest = Math.min(...legs.map((l) => l.thigh.y + l.shin.y));
    const q = new T.Quaternion(), e = new T.Euler(), v = new T.Vector3();
    times.forEach((_, i) => {
      let low = Infinity;
      for (const { s, thigh, shin } of legs) {
        const rot = (bone: string) => q.setFromEuler(e.set(val(bone + ".rotation[x]", i), val(bone + ".rotation[y]", i), val(bone + ".rotation[z]", i)));
        v.copy(shin).applyQuaternion(rot("Knee" + s)).add(thigh).applyQuaternion(rot("Boot" + s));
        low = Math.min(low, v.y);
      }
      hips!.values[i] += rest - low;
    });
    for (const s of ["L", "R"]) {
      for (const axis of ["x", "z"] as const) {
        let foot = get(`Foot${s}.rotation[${axis}]`);
        if (!foot) tracks.push((foot = track(`Foot${s}.rotation[${axis}]`, times, times.map(() => 0))));
        times.forEach((_, i) => {
          foot!.values[i] = -val(`Boot${s}.rotation[${axis}]`, i) - (axis === "x" ? val(`Knee${s}.rotation[x]`, i) : 0);
        });
      }
    }
  }
  // The Templar queen carries her candle before her, forearm raised so the
  // dish sits level (anatomy/candle authors the stem for this bend), and
  // keeps that arm steady while the other swings.
  function carryCandle(tracks: T.KeyframeTrack[]) {
    for (const t of tracks) {
      if (t.name === "ArmR.rotation[x]") for (let i = 0; i < t.values.length; i++) t.values[i] = CANDLE_CARRY.arm + 0.25 * t.values[i];
      if (t.name === "ElbowR.rotation[x]")
        for (let i = 0; i < t.values.length; i++) t.values[i] = CANDLE_CARRY.elbow + 0.25 * (t.values[i] - bend);
    }
  }


  // Monsters carry their arms like predators: held a little out from the
  // body, elbows bent so the claws hang forward, swaying loosely and a beat
  // behind the body rather than hanging dead straight at the sides.
  function prowl(tracks: T.KeyframeTrack[], times: number[], duration: number, walking: boolean) {
    const nudge = (node: string, f: (w: number) => number) => {
      let t = tracks.find((k) => k.name === node);
      if (!t) tracks.push((t = track(node, times, times.map(() => 0))));
      times.forEach((time, i) => (t!.values[i] += f((2 * Math.PI * time) / duration)));
    };
    // On the move the arms are thrown, not carried: the stride's shoulder
    // swing is widened (more again at a run), the arm flares out and rolls as
    // it comes forward, the elbow folds deeper and bounces at each footfall.
    const run = walking && duration < 0.8;
    if (walking)
      for (const side of ["L", "R"]) {
        const t = tracks.find((k) => k.name === "Arm" + side + ".rotation[x]");
        if (!t) continue;
        const n = t.values.length - 1;
        let mean = 0;
        for (let i = 0; i < n; i++) mean += t.values[i] / n;
        const gain = run ? 2.5 : 2.1;
        for (let i = 0; i <= n; i++) t.values[i] = mean + (t.values[i] - mean) * gain;
      }
    for (const [side, s, phase] of [["L", 1, 0], ["R", -1, Math.PI]] as const) {
      nudge("Arm" + side + ".rotation[z]", (w) => s * (0.13 + (walking ? 0.075 : 0.035) * Math.sin(w + phase)));
      nudge("Arm" + side + ".rotation[x]", (w) => -0.08 + (walking ? 0 : 0.06 * Math.sin(w + phase + 0.7)));
      nudge("Arm" + side + ".rotation[y]", (w) => s * (walking ? 0.13 : 0.06) * Math.sin(w + phase + 0.3));
      nudge("Elbow" + side + ".rotation[x]", (w) =>
        walking
          ? (run ? -0.32 : -0.14) + 0.1 * Math.sin(w + phase + 1.4) + 0.05 * Math.sin(2 * w + phase)
          : 0.07 * Math.sin(w + phase + 1.4));
    }
    if (walking) {
      // A loping gait: shoulders roll against the hips, the head steadies.
      nudge("Torso.rotation[y]", (w) => 0.09 * Math.sin(w));
      nudge("Torso.rotation[z]", (w) => 0.045 * Math.sin(w + Math.PI / 2));
      nudge("Head.rotation[y]", (w) => -0.06 * Math.sin(w));
    } else {
      nudge("Torso.rotation[x]", (w) => 0.02 * Math.sin(w));
      // No independent head twist across the shared jaw and neck.
    }
    nudge("Torso.rotation[x]", () => 0.05);
    if (bones.some((b) => b.name === "WingL"))
      for (const [side, s] of [["L", 1], ["R", -1]] as const) {
        // The wings breathe: the outer wing slowly opens back and lifts, a
        // little out of step with the chest; walking, they twitch with the gait.
        nudge("Wing" + side + ".rotation[y]", (w) => s * (walking ? 0.05 * Math.sin(2 * w + 0.4) : 0.07 * Math.sin(w + 0.8)));
        nudge("Wing" + side + ".rotation[z]", (w) => s * (walking ? 0.03 * Math.sin(2 * w) : 0.045 * Math.sin(w + 1.6)));
      }
    loose(tracks, times, walking);
  }
  // Follow-through: each joint below the shoulder replays the swing of the
  // one above it a beat later, so forearm and claw trail the arm like loose
  // limbs instead of swinging as one rigid rod with it.
  function loose(tracks: T.KeyframeTrack[], times: number[], walking: boolean) {
    const n = times.length - 1;
    const at = (v: ArrayLike<number>, i: number) => v[((i % n) + n) % n];
    const ensure = (node: string) => {
      let t = tracks.find((k) => k.name === node);
      if (!t) tracks.push((t = track(node, times, times.map(() => 0))));
      return t;
    };
    for (const side of ["L", "R"]) {
      const arm = Array.from(ensure("Arm" + side + ".rotation[x]").values);
      const mean = arm.slice(0, n).reduce((a, b) => a + b, 0) / n;
      const lag = Math.max(1, Math.round(n * 0.1));
      const elbow = ensure("Elbow" + side + ".rotation[x]");
      const wristX = ensure("Wrist" + side + ".rotation[x]");
      const wristZ = ensure("Wrist" + side + ".rotation[z]");
      const s = side === "L" ? 1 : -1;
      for (let i = 0; i <= n; i++) {
        const swing = at(arm, i - lag) - mean;
        // The forearm folds in as the arm swings forward and opens as it
        // swings back; the claw lags further and drags behind the motion.
        elbow.values[i] += (walking ? -0.7 : -0.55) * swing;
        const drag = (at(arm, i - 2 * lag) - at(arm, i)) * (walking ? 1.5 : 1.6);
        wristX.values[i] += 0.12 + T.MathUtils.clamp(drag, -0.6, 0.6);
        // The claw also rolls and flops sideways with the swing.
        wristZ.values[i] += s * (0.05 + (walking ? 0.11 : 0.04) * Math.sin((2 * Math.PI * i) / n + (s > 0 ? 0 : Math.PI)));
      }
    }
  }
  // Robots idle like machines on standby: the head scans and holds (a snappy
  // tanh turn, not a sine drift), the torso trims, hydraulics breathe, and
  // the guard makes small corrections. Walking, they roll, the guard held up.
  function servo(tracks: T.KeyframeTrack[], times: number[], duration: number, walking: boolean) {
    const nudge = (node: string, f: (w: number) => number) => {
      let t = tracks.find((k) => k.name === node);
      if (!t) tracks.push((t = track(node, times, times.map(() => 0))));
      times.forEach((time, i) => (t!.values[i] += f((2 * Math.PI * time) / duration)));
    };
    // A combat-ready stance under both idle and walk: knees bent and set
    // apart (the hips drop to keep the feet planted), the torso pitched
    // forward over them, the lead shoulder turned in, and both fists raised
    // into a guard, elbows bent and held out from the body.
    // A guard barely swings: damp the shared arm and elbow swing, so the
    // left fist stays below the right through the whole cycle.
    for (const t of tracks)
      if (/^(Arm|Elbow)[LR]\.rotation\[x\]$/.test(t.name))
        for (let i = 0; i < t.values.length; i++) t.values[i] *= 0.35;
    // At rest the guard sits lower and leans further in than on the move,
    // the right (leading) foot a half step forward; plant() grounds it.
    const crouch = (rank === "r" ? 0.22 : 0.24) + (walking ? 0 : rank === "n" ? 0.29 : 0.23);
    const leg = bones.find((b) => b.name === "BootL")!.position.y - 0.092;
    if (walking) nudge("Hips.position[y]", () => -leg * (1 - Math.cos(crouch)));
    const lowGuard = rank === "r" || rank === "n";
    nudge("Torso.rotation[x]", () => (walking ? 0.13 : lowGuard ? 0.42 : 0.32));
    nudge("Torso.rotation[y]", () => walking ? 0.1 : 0.32);
    nudge("Head.rotation[x]", () => (walking ? 0.05 : -0.19));
    nudge("Head.rotation[y]", () => walking ? -0.08 : -0.3);
    // Not mirrored: the right fist leads, high; the left is always held a
    // little lower (less shoulder lift, a shallower elbow fold).
    for (const [side, s, raise, fold, flare, turn, step] of [
      ["L", 1, walking ? 0.22 : 0.05, walking ? -1.55 : -1.81, walking ? 0.02 : 0.21, -0.7, 0.19],
      ["R", -1, walking ? 0.05 : -0.28, walking ? -1.66 : -1.24, walking ? 0.05 : 0.16, walking ? -0.08 : 0.18, -0.21],
    ] as const) {
      nudge("Boot" + side + ".rotation[x]", () => -crouch + (walking ? 0 : step));
      nudge("Knee" + side + ".rotation[x]", () => 2 * crouch);
      nudge("Foot" + side + ".rotation[x]", () => -crouch - (walking ? 0 : step));
      const spread = walking ? 0.06 : lowGuard ? 0.24 : 0.19;
      nudge("Boot" + side + ".rotation[z]", () => s * spread);
      nudge("Foot" + side + ".rotation[z]", () => -s * spread);
      const twin = rank === "k";
      nudge("Arm" + side + ".rotation[x]", () => twin ? -0.14 + s*0.08 : lowGuard ? 0.13 + 0.09*s : raise);
      nudge("Arm" + side + ".rotation[z]", () => s * (rank === "n" ? 0.37 : rank === "r" ? 0.27 : flare));
      nudge("Elbow" + side + ".rotation[x]", () => twin ? -1.36 + 0.17*s : lowGuard ? -0.69 + 0.13*s : fold);
      // Swing the forearm in across the body about the upper arm.
      nudge("Elbow" + side + ".rotation[y]", () => twin ? s*0.035 : lowGuard ? s*0.08 : turn);
    }
    if (walking) {
      nudge("Torso.rotation[z]", (w) => 0.05 * Math.sin(w));
      nudge("Torso.rotation[y]", (w) => 0.08 * Math.sin(w + Math.PI / 2));
      nudge("Head.rotation[y]", (w) => -0.05 * Math.sin(w + Math.PI / 2));
      for (const [side, phase] of [["L", 0], ["R", Math.PI]] as const) {
        nudge("Arm" + side + ".rotation[x]", (w) => 0.05 * Math.sin(w + phase));
        nudge("Elbow" + side + ".rotation[x]", (w) => 0.04 * Math.sin(w + phase + 0.6));
      }
      return;
    }
    nudge("Head.rotation[y]", (w) => 0.12 * Math.tanh(3 * Math.sin(w + 0.4)));
    nudge("Head.rotation[x]", (w) => 0.04 * Math.sin(2 * w));
    nudge("Torso.rotation[y]", (w) => 0.07 * Math.sin(w + 1.2));
    nudge("Torso.rotation[x]", (w) => 0.025 * Math.sin(2 * w));
    nudge("Hips.position[y]", (w) => 0.005 * Math.sin(2 * w));
    for (const [side, phase] of [["L", 0], ["R", 2.4]] as const) {
      nudge("Arm" + side + ".rotation[x]", (w) => 0.035 * Math.sin(w + phase));
      nudge("Arm" + side + ".rotation[z]", (w) => 0.03 * Math.sin(2 * w + phase));
      nudge("Elbow" + side + ".rotation[x]", (w) => 0.045 * Math.sin(w + phase + 0.5));
    }
  }
  // The monster rook breathes and lets its long arms hang loose and swing.
  // Kept small, and the head is left alone: its reshaped skull sits low and
  // forward of the Head bone, so turning that bone would tear the neck.
  // Whole cycles per clip, so every layer loops.
  function ape(tracks: T.KeyframeTrack[], times: number[], duration: number, walking: boolean) {
    const nudge = (node: string, f: (w: number) => number) => {
      let t = tracks.find((k) => k.name === node);
      if (!t) tracks.push((t = track(node, times, times.map(() => 0))));
      times.forEach((time, i) => (t!.values[i] += f((2 * Math.PI * time) / duration)));
    };
    for (const [side, phase] of [["L", 0], ["R", walking ? Math.PI : 2.2]] as const) {
      nudge("Arm" + side + ".rotation[x]", (w) => (walking ? 0.16 : 0.07) * Math.sin(w + phase));
      nudge("Elbow" + side + ".rotation[x]", (w) => 0.05 * Math.sin(w + phase + 0.8));
    }
    loose(tracks, times, walking);
    if (walking) nudge("Torso.rotation[z]", (w) => 0.035 * Math.sin(w));
    else {
      nudge("Torso.rotation[x]", (w) => 0.025 * Math.sin(w));
      nudge("Hips.position[y]", (w) => 0.004 * Math.sin(2 * w));
    }
  }
  return {
    // A caster's idle replays the whole casting gesture: give it room to breathe.
    idle: cycle("idle", guard, heavy ? 3.6 : caster ? 5.4 : helmed ? 5.2 : army === "templars" ? 3.9 : 2.9, false),
    walk: cycle("walk", stride, 1.13, true),
    run: cycle("run", stride, 0.6, true),
  };
}

// Keep the authored impact frame synchronized with the camera and effects.
export function strikeMotion(impact: number) {
  const frames = motion.strike.slice(0, 18);
  const t = frames.map((_, i) =>
    i <= 7 ? (impact * i) / 7 : impact + ((1 - impact) * (i - 7)) / 10,
  );
  const v = frames.map(
    (row, i) => (row[2] - frames[0][2]) * 0.38 * Math.sin((i * Math.PI) / 17),
  );
  return new T.NumberKeyframeTrack("Torso.rotation[y]", t, v);
}

/** Vertices of every connected part lying wholly above `floor` (y). */
/** Per vertex, 1 where its connected part lies above `floor`: wholly
 * (by its lowest point), or by its centre (midway up its height). */
function partsAbove(geo: T.BufferGeometry, floor: number, by: "low" | "centre" = "low") {
  const p = geo.getAttribute("position"), n = p.count, index = geo.index;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const join = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  if (index)
    for (let t = 0; t + 2 < index.count; t += 3) {
      join(index.getX(t), index.getX(t + 1));
      join(index.getX(t), index.getX(t + 2));
    }
  else for (let t = 0; t + 2 < n; t += 3) {
    join(t, t + 1);
    join(t, t + 2);
  }
  const low = new Map<number, number>(), high = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    low.set(r, Math.min(low.get(r) ?? Infinity, p.getY(i)));
    high.set(r, Math.max(high.get(r) ?? -Infinity, p.getY(i)));
  }
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = find(i);
    out[i] = (by === "low" ? low.get(r)! : (low.get(r)! + high.get(r)!) / 2) >= floor ? 1 : 0;
  }
  return out;
}
