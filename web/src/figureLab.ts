// Dev-only inspection page for the procedural army figures: /figure-lab.html
//   ?army=templars&rank=k   close-up of one figure (otherwise a grid of all)
//   &clip=idle|walk|attack|death|roar|kill  &t=0.4 (freeze at time)  &yaw=0.6  &zoom=1
//   With clip=idle (the default) the dinosaur king and queen roar at random times, as on the board.
import * as T from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { figure } from "./scene/armyFigures";
import { dinoModelFigure, preloadDinoModels } from "./scene/dinoModels";
import { armies, type Army } from "./core/armies";
import { ROAR_FADE_S, RoarScheduler } from "./scene/roarScheduler";
import type { PieceKind, Faction } from "./core/types";

const q = new URLSearchParams(location.search);
const ranks: PieceKind[] = ["p", "n", "b", "r", "q", "k"];
const armyList = Object.keys(armies) as Army[];
const one = q.get("army") as Army | null;
const onlyRank = q.get("rank") as PieceKind | null;
const side = (q.get("side") ?? "w") as Faction;
const clipName = q.get("clip") ?? "idle";
const freezeAt = q.has("t") ? Number(q.get("t")) : null;

const renderer = new T.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);

const scene = new T.Scene();
Object.assign(window, { __lab: { scene, renderer } });
scene.background = new T.Color(0x2a2d33);
const pmrem = new T.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
const sun = new T.DirectionalLight(0xfff1dc, 2.6);
sun.position.set(2.5, 4, 3);
sun.castShadow = true;
scene.add(sun, new T.HemisphereLight(0xbfd4ff, 0x3a3026, 0.7));
const floor = new T.Mesh(new T.PlaneGeometry(40, 40), new T.MeshStandardMaterial({ color: 0x55504a, roughness: 0.9 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const camera = new T.PerspectiveCamera(30, innerWidth / innerHeight, 0.01, 100);
Object.assign((window as unknown as { __lab: object }).__lab, { camera, T });
const controls = new OrbitControls(camera, renderer.domElement);
const mixers: T.AnimationMixer[] = [];
// The royal dinosaurs roar over their idle at random times, as on the board (PieceView.updateRoar).
const roarers: { scheduler: RoarScheduler; idle: T.AnimationAction; roar: T.AnimationAction }[] = [];

const partsMode = q.get("parts");
const armiesShown = partsMode ? [] : one ? [one] : armyList;
const ranksShown = onlyRank ? [onlyRank] : ranks;
if (partsMode) showParts(partsMode);
// The dinosaur king, queen and knight are sculpted models when their files load (scene/dinoModels).
void (armiesShown.includes("dinosaurs") ? preloadDinoModels(ranksShown) : Promise.resolve()).then(() => {
armiesShown.forEach((army, row) => {
  ranksShown.forEach((rank, col) => {
    const built = figure(army, side, rank);
    const { scene: fig, clips } = (army === "dinosaurs" && q.get("procedural") === null && dinoModelFigure(side, rank, built)) || built;
    fig.position.set((col - (ranksShown.length - 1) / 2) * 0.9, 0, (row - (armiesShown.length - 1) / 2) * 1.3);
    fig.rotation.y = Number(q.get("yaw") ?? 0);
    fig.traverse((o) => { if ((o as T.Mesh).isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    scene.add(fig);
    const clip = (clips as Record<string, T.AnimationClip>)[clipName];
    if (clip) {
      const mixer = new T.AnimationMixer(fig);
      const action = mixer.clipAction(clip);
      if (clipName === "attack" || clipName === "death" || clipName === "kill") { action.setLoop(T.LoopOnce, 1); action.clampWhenFinished = true; }
      action.play();
      if (freezeAt !== null) { mixer.setTime(freezeAt * clip.duration); action.paused = true; }
      mixers.push(mixer);
      const roarClip = (clips as Record<string, T.AnimationClip>).roar;
      if (clipName === "idle" && freezeAt === null && roarClip) {
        roarers.push({ scheduler: new RoarScheduler(roarClip.duration), idle: action, roar: mixer.clipAction(roarClip) });
      }
    }
  });
});

const zoom = Number(q.get("zoom") ?? 1);
// Frame the whole lineup, then optionally focus a height band: f=0 feet .. 1 head.
const box = new T.Box3();
scene.updateMatrixWorld(true);
scene.traverse((o) => { if ((o as T.Mesh).isMesh && o !== floor) box.expandByObject(o); });
const size = box.getSize(new T.Vector3());
const f = q.has("f") ? Number(q.get("f")) : 0.5;
const fit = Math.max(size.y, size.x / camera.aspect) / (2 * Math.tan(T.MathUtils.degToRad(15)));
controls.target.set(box.getCenter(new T.Vector3()).x, box.min.y + size.y * f, 0);
camera.position.set(controls.target.x + Number(q.get("cx") ?? 0), controls.target.y + 0.05 * fit, box.max.z + (fit * 1.05) / zoom);
controls.update();
(document.getElementById("hud") as HTMLElement).textContent =
  `${armiesShown.join(", ")} · ${ranksShown.join(" ")} · clip=${clipName}`;
});

addEventListener("resize", () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});
const clock = new T.Clock();
renderer.setAnimationLoop(() => {
  const dt = clock.getDelta();
  for (const r of roarers) {
    const event = r.scheduler.tick(dt, true, r.roar.isRunning());
    if (event === "start") {
      r.roar.reset();
      r.roar.setLoop(T.LoopOnce, 1);
      r.roar.clampWhenFinished = true;
      r.roar.setEffectiveTimeScale(1);
      r.roar.setEffectiveWeight(1);
      r.roar.fadeIn(ROAR_FADE_S).play();
      r.idle.fadeOut(ROAR_FADE_S);
    } else if (event === "end") {
      r.roar.fadeOut(ROAR_FADE_S);
      r.idle.reset().fadeIn(ROAR_FADE_S).play();
    }
  }
  if (freezeAt === null) for (const m of mixers) m.update(dt);
  renderer.render(scene, camera);
});

// ---- Anatomy parts preview: ?parts=hands -----------------------------------
import { buildHand, type HandStyle, type HandPose } from "./scene/anatomy/hands";

function roleColor(role: string) {
  return ({ skin: 0xc98e6e, nail: 0xe8c2b0, leather: 0x4a3326, plate: 0xb9bcc0, trim: 0xc49852, talon: 0xd8c8a4, joint: 0x2a2c30 } as Record<string, number>)[role] ?? 0xff00ff;
}
function showParts(mode: string) {
  floor.visible = false;
  scene.background = new T.Color(0x3a3e46);
  const styles: HandStyle[] = (q.get("styles")?.split(",") as HandStyle[]) ?? ["skin", "glove", "gauntlet", "claw", "mech"];
  const allPoses: HandPose[] = [{ kind: "grip", radius: Number(q.get("r") ?? 0.012) }, { kind: "relaxed" }, { kind: "open" }, { kind: "claw" }];
  const poses = q.get("poses") ? q.get("poses")!.split(",").map((i) => allPoses[Number(i)]) : allPoses;
  const angles = q.get("angles") ? q.get("angles")!.split(",").map(Number) : null;
  const side = (Number(q.get("hand") ?? 1) > 0 ? 1 : -1) as 1 | -1;
  if (mode === "feet") return showFeet();
  if (mode !== "hands") return;
  const t0 = performance.now();
  const cells: [HandStyle, HandPose, number][] = [];
  styles.forEach((style) => poses.forEach((pose) => (angles ?? [Number(q.get("yaw") ?? -0.5)]).forEach((a) => cells.push([style, pose, a]))));
  const cols = angles ? angles.length : poses.length;
  cells.forEach(([style, pose, yaw], i) => {
    const row = Math.floor(i / cols), col = i % cols;
    {
      const hand = buildHand(style, pose, side);
      const g = new T.Group();
      for (const p of hand.parts) {
        const m = new T.Mesh(p.geometry, new T.MeshStandardMaterial({ color: roleColor(p.role), roughness: p.role === "plate" ? 0.35 : 0.7, metalness: p.role === "plate" || p.role === "joint" ? 0.85 : 0 }));
        m.castShadow = true;
        g.add(m);
      }
      if (pose.kind === "grip") {
        const h = new T.Mesh(new T.CylinderGeometry(pose.radius, pose.radius, 0.16, 20), new T.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.8 }));
        g.add(h);
      }
      g.position.set((col - (cols - 1) / 2) * 0.17, 0.3 - row * 0.15, 0);
      g.rotation.y = yaw;
      g.rotation.x = Number(q.get("pitch") ?? 0);
      scene.add(g);
    }
  });
  console.log("hands built in", Math.round(performance.now() - t0), "ms");
}

import { buildFoot, type FootStyle } from "./scene/anatomy/feet";
function showFeet() {
  const styles: FootStyle[] = (q.get("styles")?.split(",") as FootStyle[]) ?? ["claw", "mech", "sabaton"];
  const angles = q.get("angles") ? q.get("angles")!.split(",").map(Number) : [-0.6, 0.9, 2.6];
  styles.forEach((style, row) =>
    angles.forEach((a, col) => {
      const foot = buildFoot(style, 1);
      const g = new T.Group();
      for (const p of foot.parts) g.add(new T.Mesh(p.geometry, new T.MeshStandardMaterial({ color: roleColor(p.role), roughness: p.role === "plate" ? 0.35 : 0.75, metalness: p.role === "plate" || p.role === "joint" ? 0.85 : 0 })));
      g.position.set((col - (angles.length - 1) / 2) * 0.22, 0.3 - row * 0.16, 0);
      g.rotation.y = a;
      g.rotation.x = Number(q.get("pitch") ?? 0.35);
      scene.add(g);
    }),
  );
}
