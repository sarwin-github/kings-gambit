/**
 * Sculpted dinosaur models for the dinosaur army's king (T. rex), queen
 * (Carnotaurus), knight (Velociraptor) and rook (Triceratops).
 *
 * The models are CC BY 4.0 downloads (see CREDITS.md), prepared offline into
 * public/models/dinosaurs/ (textures resized, unused joints and clips
 * stripped). They replace the procedural figure from dinosaurs.ts when they
 * load, and the procedural figure stays the fallback while they load, when a
 * file is missing or fails, and for a rank not yet approved (APPROVED;
 * ?dinoModels=1 forces every model on, =0 every model off).
 *
 * - Size: the model is fitted to the procedural figure's height, facing (+z)
 *   and ground, and takes over its `boardHeight`, so it stands as tall on the
 *   board as the figure it replaces. The rook (a Triceratops standing in for the
 *   procedural Protoceratops) is fitted to its length instead (`fitBy`), and its
 *   board height follows.
 * - Motion: every clip the game asks for (idle, walk, run, attack, death and
 *   the royal roar) is retargeted from the procedural dinoMotion clips. Each
 *   model joint follows the world rotation change of the procedural bone it is
 *   mapped to (chains of a different length are blended along their length);
 *   the hips' travel goes on a root bone above the model, scaled by leg length.
 *   A model may keep some of its own authored clips instead (`own`).
 * - Sides: the black side is a darker, cooler tint of the same textures; the
 *   material is tagged `ownTint` so the faction pass leaves it alone.
 * - GPU: the loaded models are cached for the session; their textures are
 *   tagged `__shared` (pieces never free them) and {@link releaseDinoModels}
 *   frees geometry and textures when the board is torn down. They upload again
 *   on next use.
 */
import * as T from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import type { Faction, PieceKind } from "../core/types";
import { dinoClips, type DinoBody } from "./dinoMotion";
import { groundClampClip } from "./dinoGroundClamp";
import { applyDinoDetail, DINO_DETAIL, type DinoDetailLook } from "./dinoDetail";

export type ModelRank = "k" | "q" | "n" | "r";
type Clips = Record<string, T.AnimationClip>;
type Figure = { scene: T.Object3D; clips: Clips };
/** One model joint driven by procedural bones a/b blended by w (0 = a). */
type Drive = [a: string, b?: string, w?: number];

interface ModelSpec {
  file: string;
  /** Model joint (authored name) -> procedural bone(s). */
  drive: Record<string, Drive>;
  /** Model joint -> the joint it moves with, where the file's hierarchy is flat (Auto-Rig Pro). */
  follows?: Record<string, string>;
  /** Hip, knee, ankle and toe joints of one leg, to scale the hips' travel. */
  leg: [string, string, string, string];
  /** Joint in the head, to find which way the model faces. */
  head: string;
  /** Our clip name -> the model's own clip, used instead of the retarget. */
  own?: Record<string, string>;
  /**
   * Local rotations that replace a joint's rest pose before the retarget, so
   * the procedural motion plays on top of them (the T. rex was saved with its
   * mouth wide open; its jaw rests shut instead).
   */
  rest?: Record<string, [number, number, number, number]>;
  /** Joints whose rest pose keeps only its up-down bend (local x): the file's pose swung them sideways. */
  straighten?: string[];
  /** Start from the skin's bind pose (skeleton.pose()) rather than the file's rest pose: safe only for a plain bone hierarchy. */
  bindPose?: boolean;
  /** The joints already carry our bone names and rest pose (rigged to our skeleton). */
  native?: boolean;
  /** Match the procedural figure's height (default) or its nose-to-tail length (a low quadruped). */
  fitBy?: "height" | "length";
}

/** Spread dst joints along a src chain: both ends meet, the middle blends neighbours. */
function chain(dst: string[], src: string[], out: Record<string, Drive>): void {
  dst.forEach((name, i) => {
    const x = dst.length === 1 ? 0 : (i * (src.length - 1)) / (dst.length - 1);
    const a = Math.floor(x), b = Math.min(src.length - 1, a + 1);
    out[name] = x - a < 1e-6 ? [src[a]] : [src[a], src[b], x - a];
  });
}
const range = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i + 1));
const pad = (i: number) => String(i).padStart(2, "0");

function trexSpec(): ModelSpec {
  // The jaw turns 1/8 of the way back toward the head: with the idle mouth parted (rest 22 degrees below shut),
  // the clip's full gape went 5 degrees wider than the sculpt holds and bulged the mouth corners.
  const d: Record<string, Drive> = { "DEF-pelvis": ["Hips"], "DEF-head": ["Head"], "DEF-jaw": ["Jaw", "Head", 0.125] };
  chain(range(4, (i) => `DEF-spine.${pad(i)}`), ["Hips", "Spine", "Torso"], d);
  chain(range(4, (i) => `DEF-neck.${pad(i)}`), ["Neck1", "Neck2", "Neck3"], d);
  chain(range(12, (i) => `DEF-tail.${pad(i)}`), range(7, (i) => `Tail${i}`), d);
  for (const s of ["L", "R"]) {
    Object.assign(d, {
      [`DEF-thigh.${s}`]: [`Thigh${s}`], [`DEF-hip_helper.${s}`]: [`Thigh${s}`],
      [`DEF-shin.${s}`]: [`Shin${s}`], [`DEF-knee_helper.${s}`]: [`Shin${s}`],
      [`DEF-metatarsus.${s}`]: [`Meta${s}`],
      [`DEF-toe.II.01.${s}`]: [`Toe${s}`], [`DEF-toe.III.01.${s}`]: [`Toe${s}`], [`DEF-toe.IV.01.${s}`]: [`Toe${s}`],
      [`DEF-upperarm.${s}`]: [`UpperArm${s}`], [`DEF-forearm.${s}`]: [`Forearm${s}`], [`DEF-hand.${s}`]: [`Hand${s}`],
    });
  }
  return {
    file: "trex.glb", drive: d, head: "DEF-head",
    leg: ["DEF-thigh.L", "DEF-shin.L", "DEF-metatarsus.L", "DEF-toe.III.01.L"],
    own: OWN_TREX,
    bindPose: true,
    // Resting jaw: 22 degrees up about the hinge (27 shuts it fully), leaving the lips
    // slightly parted so the idle face reads relaxed, not clamped (the file's rest pose gapes).
    rest: { "DEF-jaw": [0.1908, 0, 0, 0.9816] },
  };
}

/** The T. rex's authored clips that read better than the retarget (compared in figure-lab). */
const OWN_TREX: Record<string, string> = {};

function carnoSpec(): ModelSpec {
  const d: Record<string, Drive> = {
    "root.x_010": ["Hips"], "spine_01.x_086": ["Hips", "Spine", 0.5], "spine_02.x_090": ["Spine"],
    "spine_03.x_094": ["Torso"], "neck.x_097": ["Neck1", "Neck2", 0.5], "head.x_0149": ["Head"], "jaw.x": ["Jaw"],
  };
  const tail = ["011", "012", "00", "013", "014", "015", "016", "017", "018"].map((id, i) => `c_tail_0${i}.x_${id}`);
  chain(tail, range(7, (i) => `Tail${i}`), d);
  const f: Record<string, string> = {
    "spine_01.x_086": "root.x_010", "spine_02.x_090": "spine_01.x_086", "spine_03.x_094": "spine_02.x_090",
    "neck.x_097": "spine_03.x_094", "head.x_0149": "neck.x_097", "c_tail_00.x_011": "root.x_010",
  };
  const ids = {
    l: { tt: "046", ts: "0152", ls: "0150", ft: "027", sh: "0104", as: "0156", ao: "0112", fs: "0157", ha: "0140", ti: ["029", "01", "032"] },
    r: { tt: "079", ts: "0155", ls: "0153", ft: "057", sh: "0128", as: "0189", ao: "0136", fs: "0190", ha: "0193", ti: ["059", "062", "065"] },
  };
  for (const s of ["l", "r"] as const) {
    const n = ids[s], S = s.toUpperCase();
    Object.assign(d, {
      [`thigh_stretch.${s}_${n.ts}`]: [`Thigh${S}`], [`thigh_twist.${s}_${n.tt}`]: [`Thigh${S}`],
      [`leg_stretch.${s}_${n.ls}`]: [`Shin${S}`], [`foot.${s}_${n.ft}`]: [`Meta${S}`],
      [`c_toes_index1.${s}_${n.ti[0]}`]: [`Toe${S}`], [`c_toes_middle1.${s}_${n.ti[1]}`]: [`Toe${S}`], [`c_toes_ring1.${s}_${n.ti[2]}`]: [`Toe${S}`],
      [`arm_stretch.${s}_${n.as}`]: [`UpperArm${S}`], [`c_arm_twist_offset.${s}_${n.ao}`]: [`UpperArm${S}`],
      [`forearm_stretch.${s}_${n.fs}`]: [`Forearm${S}`], [`hand.${s}_${n.ha}`]: [`Hand${S}`],
    });
    Object.assign(f, {
      [`thigh_stretch.${s}_${n.ts}`]: "root.x_010", [`thigh_twist.${s}_${n.tt}`]: "root.x_010",
      [`leg_stretch.${s}_${n.ls}`]: `thigh_stretch.${s}_${n.ts}`, [`foot.${s}_${n.ft}`]: `leg_stretch.${s}_${n.ls}`,
      [`shoulder.${s}_${n.sh}`]: "spine_03.x_094", [`arm_stretch.${s}_${n.as}`]: `shoulder.${s}_${n.sh}`,
      [`c_arm_twist_offset.${s}_${n.ao}`]: `arm_stretch.${s}_${n.as}`, [`forearm_stretch.${s}_${n.fs}`]: `arm_stretch.${s}_${n.as}`,
      [`hand.${s}_${n.ha}`]: `forearm_stretch.${s}_${n.fs}`,
    });
  }
  return {
    file: "carnotaurus.glb", drive: d, follows: f, head: "head.x_0149",
    // Saved mid-pose with every tail joint swung 14 degrees to one side; the skin's bind pose has no swing.
    straighten: tail,
    // jaw.x is added in asset prep (the file has no jaw joint); 10 degrees up shuts the slightly open sculpt.
    rest: { "jaw.x": [-0.0872, 0, 0, 0.9962] },
    leg: ["thigh_stretch.l_0152", "leg_stretch.l_0150", "foot.l_027", "c_toes_middle1.l_01"],
  };
}

function knightSpec(): ModelSpec {
  // Rigged offline onto our 29-bone skeleton (same names, identity rest rotations), so the
  // dinoMotion clips are built straight from the DinoBody stored on the model.
  return {
    file: "knight.glb", drive: {}, head: "Head", leg: ["ThighL", "ShinL", "MetaL", "ToeL"], native: true,
    rest: { Jaw: KNIGHT_JAW },
  };
}

/** The Velociraptor's mouth was sculpted a little open: its jaw rests shut (figure-lab sweep). */
const KNIGHT_JAW: [number, number, number, number] = [-0.0958, 0, 0, 0.9954]; // 11 degrees up: the gums meet, only the front tips show

function rookSpec(): ModelSpec {
  // The Triceratops, rigged offline onto the procedural rook's 29 bones like the knight.
  // Fitted by length: as tall as the Protoceratops it would stand far longer than a square.
  return { file: "rook.glb", drive: {}, head: "Head", leg: ["ThighL", "ShinL", "MetaL", "ToeL"], native: true, fitBy: "length" };
}

const SPECS: Record<ModelRank, () => ModelSpec> = { k: trexSpec, q: carnoSpec, n: knightSpec, r: rookSpec };

/**
 * How each model's materials are graded on the board, so the three files sit
 * with the procedural dinosaurs. Plain numbers; an empty look keeps the file's
 * own material. Every field is optional:
 *   color           multiplies the base colour (r, g, b)
 *   roughness       multiplies the roughness factor (clamped to 0..1, so it cannot
 *                   roughen a material whose factor is already 1: bake that into the map)
 *   normalScale     multiplies the normal map's strength
 *   envMapIntensity sets the environment reflection strength
 *   blackTint       the black army's colour multiplier (default BLACK_TINT)
 */
interface ModelLook {
  color?: [number, number, number];
  roughness?: number;
  normalScale?: number;
  envMapIntensity?: number;
  blackTint?: [number, number, number];
  /** a procedural skin detail layer (scales, wrinkles, cavity; dinoDetail.ts) */
  detail?: DinoDetailLook;
}

const LOOKS: Record<ModelRank, ModelLook> = {
  // Army harmonization, measured under the game light against the procedural
  // ranks (white about .21 luminance, black about .14): the Velociraptor was
  // the brightest and most saturated piece, the T. rex a little bright, and
  // the black Carnotaurus and Velociraptor lighter than the rest of black.
  // The Triceratops texture is dark brown-grey: lifted and warmed (no channel
  // clips; its texture contrast is kept), its black a warm brown-grey. The
  // black T. rex is a step darker (its light back read white from above).
  k: { color: [0.85, 0.84, 0.8], envMapIntensity: 0.6, blackTint: [0.32, 0.32, 0.31] },
  q: { color: [1.18, 1.21, 1.16], envMapIntensity: 0.6, blackTint: [0.57, 0.56, 0.57], detail: DINO_DETAIL.carnotaurus },
  n: { color: [0.55, 0.57, 0.64], envMapIntensity: 0.6, blackTint: [0.39, 0.38, 0.39] },
  r: { color: [2.5, 2.2, 1.82], envMapIntensity: 0.6, blackTint: [0.39, 0.36, 0.33] },
};

/** Anisotropic filtering for every model texture, matching the procedural dinosaurs' hides. */
const TEXTURE_ANISOTROPY = 8;

/** The black army's dinosaurs: the same hide, darker and a little cooler. */
const BLACK_TINT: [number, number, number] = [0.5, 0.49, 0.5];

/** A side's copy of one of a model's materials, graded by its look. */
function dressMaterial(source: T.Material, look: ModelLook, side: Faction): T.Material {
  const m = source.clone() as T.MeshStandardMaterial;
  m.userData.ownTint = true;
  m.userData.naturalHide = true;
  if (/cornea/i.test(source.name)) {
    // A clear wet film over the painted eye: dark, so it deepens the iris and pupil instead of
    // whitening them, and glossy for the highlight; the hide's grade doesn't apply.
    m.color.setRGB(0, 0, 0); m.opacity = 0.45; m.roughness = 0.03; m.envMapIntensity = 1.5;
    return m;
  }
  if (m.color) {
    if (look.color) m.color.multiply(new T.Color(...look.color));
    if (side === "b") m.color.multiply(new T.Color(...(look.blackTint ?? BLACK_TINT)));
  }
  if (look.roughness !== undefined && m.roughness !== undefined) m.roughness = T.MathUtils.clamp(m.roughness * look.roughness, 0, 1);
  if (look.normalScale !== undefined && m.normalScale) m.normalScale.multiplyScalar(look.normalScale);
  if (look.envMapIntensity !== undefined && m.envMapIntensity !== undefined) m.envMapIntensity = look.envMapIntensity;
  return m;
}
const BASE = (import.meta.env?.BASE_URL ?? "/") + "models/dinosaurs/";

interface Loaded {
  spec: ModelSpec;
  gltf: GLTF;
  /** Retargeted clips and the fit, built on first use (they depend on the procedural body). */
  /** heightRatio: the fitted model's height over the procedural figure's (1 unless fitted by length). */
  rig?: { fit: T.Matrix4; clips: Clips; height: number; heightRatio: number };
}
const loaded = new Map<ModelRank, Loaded>();
const failed = new Set<ModelRank>();
const loading = new Map<ModelRank, Promise<void>>();

/** Which models are on by default: each one is switched on once it has been approved in figure-lab. */
const APPROVED: Record<ModelRank, boolean> = { k: true, q: true, n: true, r: true };

/** Whether this rank uses its model: the approved default, ?dinoModels=1 forces all on, =0 all off. */
export function dinoModelsEnabled(rank: ModelRank): boolean {
  if (typeof location === "undefined") return false;
  const force = new URLSearchParams(location.search).get("dinoModels");
  return force === "1" ? true : force === "0" ? false : APPROVED[rank];
}

const isModelRank = (rank: PieceKind): rank is ModelRank => rank === "k" || rank === "q" || rank === "n" || rank === "r";

/**
 * Loads each switched-on model once (only `ranks` when given). Never rejects:
 * a missing or broken file keeps the procedural figure.
 */
export function preloadDinoModels(ranks?: readonly PieceKind[]): Promise<void> {
  const wanted = (Object.keys(SPECS) as ModelRank[]).filter((r) => (!ranks || ranks.includes(r)) && dinoModelsEnabled(r));
  return Promise.all(wanted.map(loadModel)).then(() => undefined);
}

function loadModel(rank: ModelRank): Promise<void> {
  let job = loading.get(rank);
  if (!job) {
    const spec = SPECS[rank]();
    job = new GLTFLoader().loadAsync(BASE + spec.file).then(
      (gltf) => {
        // Shared by every piece built from it: PieceView must not free these textures.
        gltf.scene.traverse((node) => {
          const mesh = node as T.Mesh;
          if (!mesh.isMesh) return;
          for (const m of ([] as T.Material[]).concat(mesh.material)) {
            for (const v of Object.values(m)) {
              if (!(v as T.Texture)?.isTexture) continue;
              const tex = v as T.Texture & { __shared?: boolean };
              tex.__shared = true;
              // As the procedural hides (dinoSkin): sharp at the board's grazing angles. three caps it at the GPU's maximum.
              tex.anisotropy = TEXTURE_ANISOTROPY;
            }
          }
        });
        loaded.set(rank, { spec, gltf });
      },
      (error) => {
        failed.add(rank);
        console.warn(`[dinoModels] ${spec.file} unavailable, keeping the procedural figure`, error);
      },
    );
    loading.set(rank, job);
  }
  return job;
}

export function hasDinoModel(rank: PieceKind): boolean {
  return isModelRank(rank) && dinoModelsEnabled(rank) && loaded.has(rank);
}

/**
 * The model version of a procedural dinosaur figure, or null when there is no
 * model for this rank (yet). `procedural` is the figure dinosaurs.ts built for
 * the same side and rank: its size and clips are the reference.
 */
export function dinoModelFigure(side: Faction, rank: PieceKind, procedural: Figure): Figure | null {
  if (!hasDinoModel(rank)) return null;
  const entry = loaded.get(rank as ModelRank)!;
  try {
    entry.rig ??= rigFor(entry, procedural);
  } catch (error) {
    console.warn(`[dinoModels] could not fit ${entry.spec.file}`, error);
    loaded.delete(rank as ModelRank);
    failed.add(rank as ModelRank);
    return null;
  }
  const { fit, clips } = entry.rig;

  const scene = new T.Group();
  scene.name = "DinoModel";
  Object.assign(scene.userData, procedural.scene.userData);
  scene.userData.sculpted = entry.spec.file;
  // The board scales every figure to its boardHeight (PieceFactory.normalize): a model fitted
  // by length stands at its own height, so its board height follows.
  const ratio = entry.rig.heightRatio;
  if (Math.abs(ratio - 1) > 1e-3) {
    if (typeof scene.userData.boardHeight === "number") scene.userData.boardHeight *= ratio;
    else scene.userData.heightScale = ((scene.userData.heightScale as number | undefined) ?? 1) * ratio;
  }
  // The hips' travel rides here: the first bone PieceView finds, whose x/z it pins to the square.
  // A model rigged to our own skeleton keeps Hips as that bone, so this is a plain group then.
  const root = entry.spec.native ? new T.Group() : new T.Bone();
  root.name = "DinoRoot";
  const fitted = new T.Group();
  fitted.name = "DinoFit";
  fit.decompose(fitted.position, fitted.quaternion, fitted.scale);
  const model = SkeletonUtils.clone(entry.gltf.scene);
  fitted.add(model);
  root.add(fitted);
  scene.add(root);

  const look = LOOKS[rank as ModelRank];
  const swapped = new Map<T.Material, T.Material>();
  model.traverse((node) => {
    const mesh = node as T.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const swap = (m: T.Material) => {
      let out = swapped.get(m);
      if (!out) {
        swapped.set(m, (out = applyDinoDetail(dressMaterial(m, look, side), look.detail, mesh)));
      }
      return out;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
  });
  // The fallen model rests on its flank, not under the board (once per shared clip).
  if (clips.death) groundClampClip(scene, clips.death);
  return { scene, clips };
}

// ------------------------------------------------------------------ fitting and retargeting

const v2 = new T.Vector3(), q1 = new T.Quaternion(), q2 = new T.Quaternion(), m1 = new T.Matrix4();

function nodeByName(root: T.Object3D, authored: string): T.Object3D | undefined {
  const name = T.PropertyBinding.sanitizeNodeName(authored);
  return root.getObjectByName(name) ?? root.getObjectByName(authored);
}

/**
 * The right-side partner of a left joint: ThighL -> ThighR, DEF-thigh.L -> DEF-thigh.R,
 * thigh_stretch.l_0152 -> thigh_stretch.r_<any number> (exported names carry a node index).
 */
export function partnerJointName(left: string, names: readonly string[]): string | undefined {
  const exact = [left.replace(/\.L$/, ".R"), left.replace(/L$/, "R")].filter((n) => n !== left);
  for (const n of exact) if (names.includes(n)) return n;
  const indexed = left.match(/^(.*)\.?l_\d+$/);
  if (indexed) return names.find((n) => n.startsWith(`${indexed[1]}r_`) || n.startsWith(`${indexed[1]}.r_`));
  return undefined;
}

/** Midpoint of a left joint and its right partner (the left joint alone when there is none). */
function hipMid(model: T.Object3D, left: string, world: (name: string) => T.Vector3): T.Vector3 {
  const names: string[] = [];
  model.traverse((o) => { if (o.name) names.push(o.name); });
  const leftName = nodeByName(model, left)?.name ?? left;
  const right = partnerJointName(leftName, names);
  const l = world(leftName);
  return right ? l.add(world(right)).multiplyScalar(0.5) : l;
}

/**
 * Bounds of the skinned meshes, in the root's space: in the bind pose for the
 * procedural figure, in the file's rest pose for a model. A model is never
 * reset with skeleton.pose(): that rebuilds each bone from its inverse bind
 * matrix as if every parent were a bone, and the Carnotaurus's joints sit
 * under scaled, rotated rig nodes (Auto-Rig Pro), so it folded up small.
 */
function bindBox(root: T.Object3D, pose = true): T.Box3 {
  root.updateMatrixWorld(true);
  const box = new T.Box3(), b = new T.Box3();
  root.traverse((node) => {
    const mesh = node as T.Mesh;
    if (!mesh.isMesh) return;
    if ((mesh as T.SkinnedMesh).isSkinnedMesh) {
      const s = mesh as T.SkinnedMesh;
      if (pose) s.skeleton.pose();
      s.computeBoundingBox();
      b.copy(s.boundingBox!).applyMatrix4(m1.copy(root.matrixWorld).invert().multiply(s.matrixWorld));
    } else {
      mesh.geometry.computeBoundingBox();
      b.copy(mesh.geometry.boundingBox!).applyMatrix4(m1.copy(root.matrixWorld).invert().multiply(mesh.matrixWorld));
    }
    box.union(b);
  });
  return box;
}

function rigFor(entry: Loaded, procedural: Figure): NonNullable<Loaded["rig"]> {
  const { spec, gltf } = entry;
  const model = gltf.scene;
  model.position.set(0, 0, 0); model.quaternion.identity(); model.scale.set(1, 1, 1);
  model.updateMatrixWorld(true);
  const src = procedural.scene;
  const ref = bindBox(src);
  if (spec.bindPose) bindBox(model, true);
  // The rest pose the motion builds on, then measured as it stands.
  for (const [name, q] of Object.entries(spec.rest ?? {})) nodeByName(model, name)?.quaternion.fromArray(q).normalize();
  for (const name of spec.straighten ?? []) { const n = nodeByName(model, name); n?.rotation.set(n.rotation.x, 0, 0); }
  const box = bindBox(model, false);
  const world = (name: string) => {
    const n = nodeByName(model, name);
    if (!n) throw new Error(`no joint ${name}`);
    return n.getWorldPosition(new T.Vector3());
  };
  // Face +z: the head lies ahead of the hips, measured from the middle of the two
  // thighs (from the left thigh alone the model turned 13-15 degrees and crabbed).
  const ahead = world(spec.head).sub(hipMid(model, spec.leg[0], world));
  const yaw = Math.atan2(ahead.x, ahead.z);
  const turn = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), -yaw);
  const facing = box.clone().applyMatrix4(new T.Matrix4().makeRotationFromQuaternion(turn));
  const scale = spec.fitBy === "length"
    ? (ref.max.z - ref.min.z) / Math.max(1e-6, facing.max.z - facing.min.z)
    : (ref.max.y - ref.min.y) / Math.max(1e-6, box.max.y - box.min.y);
  // Turned and scaled bounds, then grounded and centred on the procedural figure's footprint.
  const turned = box.clone().applyMatrix4(new T.Matrix4().compose(new T.Vector3(), turn, new T.Vector3(scale, scale, scale)));
  const at = new T.Vector3(
    (ref.min.x + ref.max.x) / 2 - (turned.min.x + turned.max.x) / 2,
    ref.min.y - turned.min.y,
    (ref.min.z + ref.max.z) / 2 - (turned.min.z + turned.max.z) / 2,
  );
  const fit = new T.Matrix4().compose(at, turn, new T.Vector3(scale, scale, scale));

  const clips: Clips = {};
  const own = spec.own ?? {};
  let native: Clips | null = null;
  // Built once from the body the rig was made for, so the feet plant on its own legs.
  const nativeClips = () => {
    if (native) return native;
    let body: DinoBody | undefined;
    model.traverse((n) => { body ??= n.userData.dinoBody as DinoBody | undefined; });
    native = body ? dinoClips(body) : {};
    const jaw = spec.rest?.Jaw;
    if (jaw) {
      // Our clips key the Jaw's hinge angle outright (Jaw.rotation[x], + opens): the shut rest is added under each key.
      const shut = new T.Euler().setFromQuaternion(new T.Quaternion().fromArray(jaw).normalize()).x;
      for (const c of Object.values(native)) for (const tr of c.tracks) {
        if (tr.name !== "Jaw.rotation[x]") continue;
        for (let i = 0; i < tr.values.length; i++) tr.values[i] += shut;
      }
    }
    return native;
  };
  for (const [name, clip] of Object.entries(procedural.clips)) {
    const authored = own[name] && gltf.animations.find((a) => a.name === own[name]);
    if (authored) {
      const c = authored.clone();
      c.name = name;
      clips[name] = c;
    } else if (spec.native) {
      clips[name] = nativeClips()[name] ?? clip;
    } else {
      clips[name] = retarget(spec, model, src, clip, turn, scale, fit);
    }
  }
  const refHeight = ref.max.y - ref.min.y;
  return { fit, clips, height: refHeight, heightRatio: ((box.max.y - box.min.y) * scale) / Math.max(1e-6, refHeight) };
}

interface Target {
  node: T.Object3D;
  drive?: Drive;
  follow: Target | null;
  restQ: T.Quaternion;   // world (model space) rest rotation
  restS: T.Vector3;      // world rest scale
  offset: T.Vector3;     // rest position in the followed joint's rest frame (or model space)
  q: T.Quaternion; p: T.Vector3; m: T.Matrix4; delta: T.Quaternion;
  qs: number[]; ps: number[];
}

const FPS = 30;

/**
 * Bakes a procedural clip onto the model: each driven joint takes the world
 * rotation change its procedural bone(s) make from their bind pose, carried
 * into the model's frame; joints that are not driven ride along unchanged.
 */
function retarget(spec: ModelSpec, model: T.Object3D, src: T.Object3D, clip: T.AnimationClip, turn: T.Quaternion, scale: number, fit: T.Matrix4): T.AnimationClip {
  // ---- procedural rest
  const srcBones = new Map<string, T.Object3D>();
  src.traverse((n) => { if ((n as T.Bone).isBone) srcBones.set(n.name, n); });
  const skinned: T.SkinnedMesh[] = [];
  src.traverse((n) => { if ((n as T.SkinnedMesh).isSkinnedMesh) skinned.push(n as T.SkinnedMesh); });
  for (const s of skinned) s.skeleton.pose();
  src.updateMatrixWorld(true);
  const srcRest = new Map<string, T.Quaternion>();
  for (const [name, b] of srcBones) srcRest.set(name, b.getWorldQuaternion(new T.Quaternion()));
  const hips = srcBones.get("Hips")!;
  const hipsRest = hips.position.clone();
  const legLen = (pts: T.Vector3[]) => pts.slice(1).reduce((s, p, i) => s + p.distanceTo(pts[i]), 0);
  const srcLeg = legLen(["ThighL", "ShinL", "MetaL", "ToeL"].map((n) => srcBones.get(n)!.getWorldPosition(new T.Vector3())));

  // ---- model rest
  model.updateMatrixWorld(true);
  const dstLeg = legLen(spec.leg.map((n) => nodeByName(model, n)!.getWorldPosition(new T.Vector3()))) * scale;
  const travel = dstLeg / Math.max(1e-6, srcLeg);
  // The procedural Hips bone sits on the ground under the body, the model's pelvis inside it.
  // The body's travel is followed at the model's pelvis, carried by the Hips bone (so a roll
  // about the ground lays the body down instead of swinging it about its own hip).
  const pelvisName = Object.keys(spec.drive).find((n) => spec.drive[n][0] === "Hips" && !spec.drive[n][1]);
  const pelvisFig = (pelvisName ? nodeByName(model, pelvisName)!.getWorldPosition(new T.Vector3()) : new T.Vector3()).applyMatrix4(fit);
  const pelvisOnHips = hips.worldToLocal(pelvisFig.clone());

  const byNode = new Map<T.Object3D, Target>();
  const names = new Set([...Object.keys(spec.drive), ...Object.keys(spec.follows ?? {})]);
  for (const authored of names) {
    const node = nodeByName(model, authored);
    if (!node) continue;
    const restM = node.matrixWorld.clone();
    const restQ = new T.Quaternion(), restS = new T.Vector3(), p = new T.Vector3();
    restM.decompose(p, restQ, restS);
    byNode.set(node, {
      node, drive: spec.drive[authored], follow: null, restQ, restS, offset: p,
      q: new T.Quaternion(), p: new T.Vector3(), m: new T.Matrix4(), delta: new T.Quaternion(), qs: [], ps: [],
    });
  }
  const nameOf = new Map<T.Object3D, string>();
  for (const authored of names) { const n = nodeByName(model, authored); if (n) nameOf.set(n, authored); }
  for (const t of byNode.values()) {
    const named = spec.follows?.[nameOf.get(t.node)!];
    let follow: Target | null = named ? byNode.get(nodeByName(model, named)!) ?? null : null;
    if (!named) for (let p = t.node.parent; p && !follow; p = p.parent) follow = byNode.get(p) ?? null;
    t.follow = follow;
  }
  // Followed joints first.
  const order: Target[] = [];
  const visit = (t: Target) => { if (order.includes(t)) return; if (t.follow) visit(t.follow); order.push(t); };
  for (const t of byNode.values()) visit(t);
  for (const t of order) {
    if (!t.follow) continue;
    const fm = t.follow.node.matrixWorld;
    t.offset = t.node.getWorldPosition(new T.Vector3()).applyMatrix4(m1.copy(fm).invert());
  }
  // Every node below the model, parents first, with its rest local matrix.
  const all: { node: T.Object3D; rest: T.Matrix4; world: T.Matrix4 }[] = [];
  model.traverse((n) => { if (n !== model) all.push({ node: n, rest: n.matrix.clone(), world: new T.Matrix4() }); });
  const worldOf = new Map<T.Object3D, T.Matrix4>();
  for (const e of all) worldOf.set(e.node, e.world);
  const ident = new T.Matrix4();

  // ---- sample
  const mixer = new T.AnimationMixer(src);
  const action = mixer.clipAction(clip);
  // Sampled to the last frame: a looping action would wrap the end back to the start.
  action.setLoop(T.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  const frames = Math.max(2, Math.round(clip.duration * FPS) + 1);
  const times: number[] = [];
  const rootPs: number[] = [];
  const turnInv = turn.clone().invert();
  const srcDelta = new Map<string, T.Quaternion>();
  const local = new T.Matrix4(), lp = new T.Vector3(), lq = new T.Quaternion(), ls = new T.Vector3();
  for (let f = 0; f < frames; f++) {
    const t = Math.min(clip.duration, (f / (frames - 1)) * clip.duration);
    times.push(t);
    mixer.setTime(t);
    src.updateMatrixWorld(true);
    for (const [name, b] of srcBones) {
      // World change from bind, expressed in the model's frame.
      const d = b.getWorldQuaternion(q1).multiply(q2.copy(srcRest.get(name)!).invert());
      srcDelta.set(name, turnInv.clone().multiply(d).multiply(turn));
    }
    // Height changes (crouch, bob) scale with leg length; the rest is where the body went.
    v2.copy(pelvisOnHips).applyMatrix4(hips.matrixWorld).sub(pelvisFig);
    v2.y = v2.y + (hips.position.y - hipsRest.y) * (travel - 1);
    rootPs.push(v2.x, v2.y, v2.z);

    for (const tg of order) {
      const dr = tg.drive;
      if (dr) {
        const a = srcDelta.get(dr[0]) ?? new T.Quaternion();
        tg.delta.copy(a);
        if (dr[1]) tg.delta.slerp(srcDelta.get(dr[1]) ?? a, dr[2] ?? 0.5);
      } else tg.delta.copy(tg.follow ? tg.follow.delta : new T.Quaternion());
      tg.q.copy(tg.delta).multiply(tg.restQ);
      if (tg.follow) tg.p.copy(tg.offset).applyMatrix4(tg.follow.m); else tg.p.copy(tg.offset);
      tg.m.compose(tg.p, tg.q, tg.restS);
    }
    for (const e of all) {
      const parentW = worldOf.get(e.node.parent!) ?? ident;
      const tg = byNode.get(e.node);
      if (tg) {
        e.world.copy(tg.m);
        local.copy(parentW).invert().multiply(tg.m);
        local.decompose(lp, lq, ls);
        const n = tg.qs.length;
        if (n && lq.x * tg.qs[n - 4] + lq.y * tg.qs[n - 3] + lq.z * tg.qs[n - 2] + lq.w * tg.qs[n - 1] < 0) lq.set(-lq.x, -lq.y, -lq.z, -lq.w);
        tg.qs.push(lq.x, lq.y, lq.z, lq.w);
        tg.ps.push(lp.x, lp.y, lp.z);
      } else e.world.multiplyMatrices(parentW, e.rest);
    }
  }
  action.stop();
  mixer.uncacheRoot(src);
  for (const s of skinned) s.skeleton.pose();

  const tracks: T.KeyframeTrack[] = [new T.VectorKeyframeTrack("DinoRoot.position", times, rootPs)];
  for (const tg of order) {
    tracks.push(new T.QuaternionKeyframeTrack(`${tg.node.name}.quaternion`, times, tg.qs));
    const p0 = tg.node.position;
    if (tg.ps.some((v, i) => Math.abs(v - p0.getComponent(i % 3)) > 1e-5)) tracks.push(new T.VectorKeyframeTrack(`${tg.node.name}.position`, times, tg.ps));
  }
  const out = new T.AnimationClip(clip.name, clip.duration, tracks);
  out.userData = { ...clip.userData };
  out.optimize();
  return out;
}

/**
 * Frees the models' GPU memory (geometry and textures) when the board is torn
 * down. The parsed models stay cached and upload again on the next board.
 */
export function releaseDinoModels(): void {
  for (const { gltf } of loaded.values()) {
    gltf.scene.traverse((node) => {
      const mesh = node as T.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      for (const m of ([] as T.Material[]).concat(mesh.material)) {
        for (const v of Object.values(m)) if ((v as T.Texture)?.isTexture) (v as T.Texture).dispose();
        m.dispose();
      }
    });
  }
}
