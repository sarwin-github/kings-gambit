import * as THREE from "three";
import { duelDirection, fitDuel } from "./duelCamera";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import type { GameController } from "../core/gameController";
import type { Faction, GameSnapshot, MoveEvent, PieceKind, SquareId } from "../core/types";
import { audio, type CueOptions, type FootstepTimbre } from "../audio/audioManager";
import type { AttackCue } from "../audio/sfx";
import type { ArenaTheme } from "./arena";
import { ARENA_LOOKS, DEFAULT_ARENA } from "./arena";
import { DEFAULT_ERA, ERAS, rosterCoverage, type EraId, assetBase } from "./eras";
import { Battlefield } from "./battlefield";
import { JungleOverlay } from "./jungle";
import { RealmOverlay } from "./realms";
import { ForestOverlay } from "./forest";
import { BOARD_TOP, BoardView, type HighlightKind, TILE, squareToWorld, worldToSquare } from "./board";
import { CastleHall, buildEnvironmentMap, disposeEnvironment } from "./environment";
import { EffectsSystem, ShakeSystem } from "./effects";
import { IMPACT_LOOKS, ImpactKit, impactStyleFor } from "./impactFx";
import { FACTION_ACCENT, PieceFactory, PieceView, setPieceGlowGain, type ClipName, type TemplateKey } from "./pieces";

import { PostFX } from "./postfx";
import { SpellSparks, windUpBlast, bladeTrail } from "./combatEffects";
import { robotVolley, atomicCloud } from "./robotVolley";
import { robotKnives } from "./robotKnives";
import { robotImpact } from "./robotImpact";
import { meteorShower, METEOR_DURATION,poisonCut, fallingSword, holyLight, venomDrip, venomThroes, toxicPool, flippedSlab, rockfall } from "./royalSpells";
import { arrowVolley } from "./arrowVolley";
import { spearImpale } from "./spearImpale";
import { lightningStrike, tomePoint } from "./wizardLightning";
import { BLOOM_OPEN, wizardBloom } from "./wizardBloom";
import { boulderThrow, HEAVE } from "./boulderThrow";
import { fallingSpikes } from "./fallingSpikes";
import { rootVines } from "./rootVines";
import { spikeWalls } from "./spikeWalls";
import { VINE_CALL } from "./summonClips";
import { CaptureBlood, fluidFor } from "./captureBlood";
import { floorSpikes } from "./floorSpikes";
import { handSpears, type PoseHook } from "./handSpears";
import { boardRatio, measuredFps, MIN_AUTO_SCALE, QUALITY_SETTINGS, type QualityPreset } from "./quality";
import { disposeSurfaces } from "./detail";
import { readReviewState } from "./reviewState";
import { armies, type Lineup } from "../core/armies";
import { SPELL_LOOK, SpellLightPool, SpellOrb } from "./spells";
import { FIREBALL_IGNITE, hurlFireball } from "./fireballFx";
import { disposeStrikeAssets, spawnGroundWave, spawnPillar, spawnSlash } from "./strikes";
import { disposeMeteorAssets } from "./fallingRock";
import {
  CaptureMachine,
  ContactLedger,
  moveIdOf,
  specForCapture,
  withWatchdog,
  type CombatPhase,
} from "../core/combatMachine";
import { rng } from "../core/rng";
import { Ease, type Easing, TweenManager, wait } from "./tween";
import { keepShaderPrograms } from "./shaderCache";
import { finishArmyDeath } from "./armyDeath";
import { disposeDinoSkin } from "./dinoSkin";
import { disposeDinoDetail } from "./dinoDetail";
import { rehearseEffects } from "./effectRehearsal";
import { playDinoKill, type DinoStage } from "./dinoKills";
import { TemplarStable } from "./templarSteed";

/**
 * In-game light on top of each map's staging: the maps were balanced as
 * moody stills and read too dark across a whole game. Exposure lifts the
 * lit side; the environment (sky and bounce) lifts the shadow side without
 * washing the white squares out.
 */
const GAME_EXPOSURE = 1.18;
const GAME_FILL = 1.5;

/** Piece aura strength under post-processing, where bloom amplifies it. */
const POST_GLOW_GAIN = 0.35;

export type CameraPreset = "white" | "black" | "top" | "cinematic";

export interface SceneCallbacks {
  onLoadProgress: (ratio: number) => void;
  onReady: () => void;
  onPromotionOpen: (open: boolean) => void;
  onQualityAdjusted: (preset: QualityPreset) => void;
  onFps: (fps: number) => void;
  onContextLost: () => void;
  onCameraFlipped?: (flipped: boolean) => void;
  onTacticalView?: (active: boolean) => void;
}

interface CameraShot {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

const CLOSE_VIEW_DISTANCE = 1.45;
const CAMERA_SHOTS: Record<CameraPreset, CameraShot> = {
  white: { position: new THREE.Vector3(0, 7.95, 7.35), target: new THREE.Vector3(0, 0.35, 0) },
  black: { position: new THREE.Vector3(0, 7.95, -7.35), target: new THREE.Vector3(0, 0.35, 0) },
  top: { position: new THREE.Vector3(0, 12.4, 0.35), target: new THREE.Vector3(0, 0.2, 0) },
  cinematic: { position: new THREE.Vector3(9.6, 3.6, 6.8), target: new THREE.Vector3(-0.4, 0.5, -0.4) },
};

/**
 * The flat tactical map: high above the board, dead centre and shot through a
 * narrow lens so the squares read as a grid instead of a receding perspective.
 */
const TACTICAL_SHOT: CameraShot = {
  position: new THREE.Vector3(0, 22, 0.55),
  target: new THREE.Vector3(0, 0, 0),
};
const TACTICAL_FOV = 28;
const DEFAULT_FOV = 46;

/**
 * The aspect every CAMERA_SHOT above was composed against. Narrower viewports
 * (portrait phones) are corrected back to this framing; wider ones are left
 * exactly as authored.
 */
const REF_ASPECT = 16 / 9;

/**
 * Widest vertical lens allowed while recovering a narrow viewport. Past roughly
 * 60 degrees the hall distorts and the figures at the frame edge shear, so any
 * coverage still missing at this point is recovered by dollying back instead.
 */
const MAX_NARROW_FOV = 60;

const PROMOTION_CHOICES: PieceKind[] = ["q", "r", "b", "n"];

/** The Templars' own blades: the swing (seconds it is heard before the blow) and the hit. */
const TEMPLAR_MELEE: Partial<Record<PieceKind, { swing: { cue: AttackCue; length: number }; hit: AttackCue }>> = {
  p: { swing: { cue: "templars/p-swing", length: 0.24 }, hit: "templars/p-hit" },
  r: { swing: { cue: "templars/r-swing", length: 0.42 }, hit: "templars/r-hit" },
  q: { swing: { cue: "templars/q-swing", length: 0.18 }, hit: "templars/q-hit" },
  k: { swing: { cue: "templars/k-swing", length: 0.36 }, hit: "templars/k-hit" },
};

/**
 * How each rank sounds when it goes down: the court and the big bodies die
 * louder and a shade lower, footsoldiers thinner and higher.
 */
const CRY_WEIGHT: Record<PieceKind, { volume: number; rate: number }> = {
  k: { volume: 1.1, rate: 0.94 },
  q: { volume: 1.05, rate: 0.98 },
  r: { volume: 1, rate: 0.92 },
  b: { volume: 0.92, rate: 1 },
  n: { volume: 0.95, rate: 1.01 },
  p: { volume: 0.85, rate: 1.05 },
};

/**
 * The colour of the motes a body leaves behind as it burns away: cold
 * soul-light for the ivory kingdom, live embers for the Sun Empire.
 */
const EMBER_COLOR: Record<Faction, number> = {
  w: 0xbcd8ff,
  b: 0xff8a3c,
};

/**
 * How heavy each rank feels against the board — drives the pitch, ring and
 * loudness of the wooden knock when a figure is lifted or set down.
 */
const WOOD_WEIGHT: Record<PieceKind, number> = {
  k: 1,
  q: 0.88,
  r: 0.82,
  b: 0.52,
  n: 0.58,
  p: 0.3,
};

/** How one rank crosses the board on its own legs. */
interface Gait {
  /** Footfalls put down per square of travel — the length of the stride. */
  stepsPerTile: number;
  /** Footfalls per second — the cadence of the march. */
  cadence: number;
  /** What the boot sounds like against the stone. */
  timbre: FootstepTimbre;
  /** Loudness of one footfall. */
  volume: number;
}

/**
 * The twelve figures do not walk alike. Footsoldiers take short, quick, scuffing
 * steps; the tower guardians tread slowly in full plate; the crown crosses the
 * board at a deliberate pace that nothing on the board hurries.
 */
const GAITS: Record<PieceKind, Gait> = {
  k: { stepsPerTile: 1.55, cadence: 1.85, timbre: "regal", volume: 1 },
  q: { stepsPerTile: 1.7, cadence: 2.1, timbre: "regal", volume: 0.88 },
  r: { stepsPerTile: 1.5, cadence: 1.95, timbre: "plate", volume: 1.12 },
  b: { stepsPerTile: 1.9, cadence: 2.45, timbre: "leather", volume: 0.78 },
  n: { stepsPerTile: 2, cadence: 2.9, timbre: "plate", volume: 0.95 },
  p: { stepsPerTile: 2, cadence: 2.7, timbre: "scuff", volume: 0.72 },
};

/**
 * The two ranks that never touch what they kill: the sorceress queen and the
 * staff-bearing mage. Both open the fight from where they stand, throwing a
 * ball of fire down the line, and only walk onto the square once the body on it
 * has burned away.
 */
const RANGED_KINDS: PieceKind[] = ["q", "b"];

/**
 * How one rank's blow is staged. The shape of a hand-to-hand kill never changes
 * — charge, square up, strike, crumble — but its weight does, and it climbs
 * with rank: a footsoldier stabs and moves on, a rider cuts on the charge, a
 * tower guardian puts the floor out of shape, and the crown calls the light
 * down before it swings.
 */
interface StrikeProfile {
  /** Degrees of lens punch-in held over the beat. */
  zoom: number;
  /** March-speed multiplier on the run into the stand-off. */
  charge: number;
  /** Held breath between arriving and swinging. */
  wind: number;
  /** Scales the flash, the sparks, the board hit and the camera kick. */
  power: number;
  /** Loudness of the swing through the air; 0 keeps the wind-up silent. */
  swing: number;
  /** 0 = a light blade, 1 = a siege weapon being hauled round. */
  heft: number;
  /** Arc of steel left hanging where the blade went through. */
  slash: { size: number; color: number } | null;
  /** Wave rolling out across the stone, for a blow that reaches the floor. */
  wave: { radius: number; color: number } | null;
  /** Column of light dropped on the condemned before the blow. */
  pillar: { radius: number; color: number } | null;
  /** Dust torn up along the line of a charge. */
  wake: boolean;
  /** Second tremor a beat after the strike; 0 leaves the hall still. */
  aftershock: number;
  /** Hitstop on the frame of contact, before the body starts to go down. */
  hold: number;
}

/**
 * The six blows, in order of what the rank is worth. The footsoldier's line is
 * the original beat and is deliberately left untouched — everything above it is
 * measured against it.
 */
const STRIKES: Record<PieceKind, StrikeProfile> = {
  p: {
    zoom: 5.5,
    charge: 1.35,
    wind: 0.1,
    power: 1,
    swing: 0,
    heft: 0,
    slash: null,
    wave: null,
    pillar: null,
    wake: false,
    aftershock: 0,
    hold: 0,
  },
  // The rider arrives faster than it can be answered and cuts on the way past.
  n: {
    zoom: 7.2,
    charge: 1.75,
    wind: 0.04,
    power: 1.35,
    swing: 0.7,
    heft: 0.3,
    slash: { size: 1.7, color: 0xfff3d8 },
    wave: null,
    pillar: null,
    wake: true,
    aftershock: 0.12,
    hold: 0.05,
  },
  // The mage only ever fights at range; this is a safety net, not a beat.
  b: {
    zoom: 6,
    charge: 1.4,
    wind: 0.12,
    power: 1.15,
    swing: 0.45,
    heft: 0.15,
    slash: { size: 1.2, color: 0xd8e6ff },
    wave: null,
    pillar: null,
    wake: false,
    aftershock: 0,
    hold: 0.03,
  },
  // Plate and a hammer: slow in, and the stone takes most of the blow.
  r: {
    zoom: 8.6,
    charge: 1.1,
    wind: 0.24,
    power: 1.8,
    swing: 1,
    heft: 0.95,
    slash: null,
    wave: { radius: 3.2, color: 0xffa257 },
    pillar: null,
    wake: false,
    aftershock: 0.3,
    hold: 0.09,
  },
  // Close-range queens, including the Templar assassin.
  q: {
    zoom: 8,
    charge: 1.3,
    wind: 0.16,
    power: 1.6,
    swing: 0.6,
    heft: 0.35,
    slash: { size: 1.5, color: 0xffe0b0 },
    wave: null,
    pillar: null,
    wake: false,
    aftershock: 0.14,
    hold: 0.06,
  },
  // An execution, not a fight: the light comes down, the bell rings, then gold.
  k: {
    zoom: 11,
    charge: 1.2,
    wind: 0.3,
    power: 2.25,
    swing: 1,
    heft: 0.7,
    slash: { size: 2, color: 0xffdf9a },
    wave: { radius: 3.7, color: 0xffcf7a },
    pillar: { radius: 0.6, color: 0xffe3a8 },
    wake: false,
    aftershock: 0.34,
    hold: 0.13,
  },
};

/**
 * How much a kill weighs, by rank (impactFx): the victim's worth, plus a share
 * of the killer's. It decides how hard the booms hit and whether the floor
 * answers with a third.
 */
const KILL_WEIGHT: Record<PieceKind, number> = { p: 0.8, n: 1.05, b: 1.05, r: 1.25, q: 1.5, k: 1.6 };
const DOWN = new THREE.Vector3(0, -1, 0);

/** How much fire a caster throws, and what it does when it lands. */
interface SpellProfile {
  /** Degrees of lens punch-in held over the beat. */
  zoom: number;
  /** Seconds of wind-up added on top of the cast clip. */
  gather: number;
  /** Size of the ball held at the head of the staff. */
  orb: number;
  /** How many bolts go down the line. */
  bolts: number;
  /** Scales the blast at the far end. */
  blast: number;
  /** Radius of the fire rolled out across the square; 0 for none. */
  ring: number;
}

/** The mage: one bolt, thrown clean. */
const MAGE_SPELL: SpellProfile = { zoom: 4.5, gather: 0, orb: 0.42, bolts: 1, blast: 1, ring: 0 };

/**
 * The sorceress: a longer, heavier gather and a volley of three — two leaders
 * that break on the body and a killing bolt behind them that takes the square
 * with it.
 */
const QUEEN_SPELL: SpellProfile = { zoom: 7.5, gather: 0.28, orb: 0.66, bolts: 3, blast: 1.75, ring: 3.4 };

function spellProfile(kind: PieceKind): SpellProfile {
  return kind === "q" ? QUEEN_SPELL : MAGE_SPELL;
}

/**
 * A marching distance profile: a short push-off, a long stretch at constant
 * speed, then a brief settle. The stride clock runs at a fixed cadence, so an
 * eased-all-the-way curve (what a sliding piece uses) would leave the feet
 * visibly skating at both ends of the move.
 *
 * @param ramp fraction of the move spent accelerating, and again decelerating
 */
function strideEasing(ramp: number): Easing {
  const r = Math.min(0.4, Math.max(0.02, ramp));
  // Distance covered by the ramp-up + cruise + ramp-down, before normalising.
  const span = 1 - r;
  return (t: number): number => {
    if (t <= r) return t * t * 0.5 / r / span;
    if (t >= 1 - r) {
      const rest = 1 - t;
      return (span - rest * rest * 0.5 / r) / span;
    }
    return (t - r * 0.5) / span;
  };
}

/**
 * Owns every three.js object. The chess core drives it through events and the
 * animator hook; React only calls the small imperative API at the bottom.
 */
export class SceneEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private hall: CastleHall;
  private battlefield: Battlefield;
  /** Rainforest dressing — only staged by the Sun Temple map. */
  private jungle: JungleOverlay;
  private realms = new RealmOverlay();
  private forest: ForestOverlay;
  private board = new BoardView();
  private blood = new CaptureBlood();
  private effects = new EffectsSystem();
  /**
   * The only point lights sorcery is ever allowed to use. They are added to the
   * scene once and reused, because every change to the scene's light count makes
   * three.js recompile every material in the hall — the sorceress' three-bolt
   * volley used to do that eight times in a second and hang the tab.
   */
  private spellLights: SpellLightPool;
  private shake = new ShakeSystem();
  /** The weight under every kill: hit-stop, layered booms, sparks, chips (impactFx). */
  private impact: ImpactKit;
  /** The capture being played ends the game: its booms are the biggest. */
  private finale = false;
  /** Stops the danger rumble under a wind-up. */
  private rumbleStop: (() => void) | null = null;
  private tweens = new TweenManager();
  private factory = new PieceFactory();
  private lineup?: Lineup;
  setArmies(lineup?: Lineup) {
    this.lineup = lineup;
    this.factory.setArmies(lineup);
  }

  /** Sculpts a line-up's figures ahead of setArmies, yielding between them. */
  prepareArmies(lineup: Lineup): Promise<void> {
    return this.factory.prepareArmies(lineup);
  }

  private palette(color: Faction) {
    if (!this.lineup) return SPELL_LOOK[color];
    const { flame } = armies[this.lineup[color]];
    return { core: 0xfffaff, flame, ember: flame, light: flame };
  }
  private postfx: PostFX;

  private pieces = new Map<SquareId, PieceView>();
  /**
   * Bumped by every board rebuild. A move animation that was in flight when
   * the board was rebuilt checks it after each await and stops: the rebuild
   * already placed every piece from the game state, so the stale animation
   * must not write its old figures back over the new ones.
   */
  private boardGeneration = 0;
  /** Replay speed: every animation, tween and effect runs this much faster. */
  private playbackRate = 1;
  /** Stops for the attack sounds in the air (see {@link sfx}). */
  private cueStops: (() => void)[] = [];
  /**
   * Kill zoom (a setting, off by default): through a capture the camera
   * frames both fighters and eases back to the player view afterward.
   * Applied for the draw only, so the orbit controls never see it.
   */
  private killZoomEnabled = false;
  private killZoom = {
    attacker: null as PieceView | null, defender: null as PieceView | null,
    amount: 0, target: 0, distance: 0,
    away: new THREE.Vector3(), focus: new THREE.Vector3(),
  };
  private zoomSaved = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), active: false };
  private captured: PieceView[] = [];
  /**
   * Figures mid-move. They are removed from `pieces` for the duration of the
   * animation, so without this set their mixers would never be ticked and the
   * strike / death clips would sit frozen on their first frame.
   */
  private motion = new Set<PieceView>();
  /**
   * The lens the current shot was AUTHORED with, before any aspect correction.
   * Correction is always derived from this, never from camera.fov, so a resize
   * mid-flight cannot compound the widening.
   */
  private baseFov = DEFAULT_FOV;
  /** Dolly multiplier currently applied to recover a narrow viewport. */
  private frameScaleApplied = 1;
  private promotionGroup: THREE.Group | null = null;
  private promotionViews: PieceView[] = [];
  private promotionResolve: ((kind: PieceKind) => void) | null = null;

  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private boardPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private selected: SquareId | null = null;
  /** Online move interceptor; null in every offline mode. */
  private moveSink: ((from: SquareId, to: SquareId, promotion?: PieceKind) => boolean) | null = null;
  private hoveredPiece: PieceView | null = null;
  private pointerDownAt: {
    id: number;
    x: number;
    y: number;
    held?: { square: SquareId; piece: PieceView };
    dragging: boolean;
  } | null = null;
  private droppedPiece: PieceView | null = null;
  private legalTargets = new Map<SquareId, boolean>();
  private previewing = false;

  private lastFrameTime = 0;
  private elapsed = 0;
  /** Deterministic review-state flags parsed from the query string. */
  private review = readReviewState();
  private probeFrameTimes: number[] = [];
  /** Engine-clock time of the last automatic quality step-down. */
  private lastQualityStepAt = -1e9;
  /** S4: when on, renderer.info accumulates across every pass of a frame. */
  private drawProbe = false;
  /** S4: shader prewarm bookkeeping, reported by the probe. */
  private prewarmReport: {
    ran: boolean;
    ms: number;
    programsBefore: number;
    programsAfter: number;
    compiled: number;
  } = { ran: false, ms: 0, programsBefore: 0, programsAfter: 0, compiled: 0 };
  private frameId = 0;
  private running = false;
  /** True while load() waits on the piece factory (see load()). */
  private holdFrames = false;
  private disposed = false;
  private frameErrors = 0;
  /**
   * Guarantees a capture applies its damage exactly once, keyed by a stable
   * move id rather than by animation state. A retried or duplicated beat
   * replays the visuals harmlessly but can never double-resolve the kill.
   */
  private readonly contacts = new ContactLedger();
  /**
   * The declared timing of the beat currently on screen, and the ledger that
   * keeps its phase-machine contact separate from the board-level claim above.
   * Exposed through the probe so a review capture can assert which window the
   * scene is in without reading animation state.
   */
  private beat: CaptureMachine | null = null;
  private readonly beatLedger = new ContactLedger();
  private phase: CombatPhase = "done";
  /** Beats cut short by the watchdog. Non-zero is a defect signal for QA. */
  private beatTimeouts = 0;
  /** Pose overrides that must run after every mixer has posed its skeleton this frame. */
  private readonly poseHooks = new Set<PoseHook>();
  /** The Templar knights' war-horses, one per side, shown only while a knight moves (templarSteed.ts). */
  private readonly stable = new TemplarStable();
  /** True wall time of the last capture beat's visual performance, in ms. */
  private lastBeatMs = 0;
  /** Longest capture beat observed this session, in ms. */
  private maxBeatMs = 0;
  /** Authored budget the last beat was measured against, in ms. */
  private lastBeatBudgetMs = 0;
  /** Half-move counter, used to build the stable per-move id. */
  private ply = 0;
  /** Seeded stream for strike dressing - keeps staged captures reproducible. */
  private readonly strikeRng = rng.fork("scene:engine");
  private blackFrameChecks = 0;

  private preset: QualityPreset;
  private arena: ArenaTheme = DEFAULT_ARENA;
  /** Active historical era - the game mode. */
  private era: EraId = DEFAULT_ERA;
  /** Travels with the camera so the near face of every figure stays readable. */
  private cameraLamp: THREE.DirectionalLight;
  private captureCinematics = true;
  private rotateBoard = true;
  private rankBadges = true;
  private interactive = true;
  private attract = false;
  /** Computer-vs-computer showcase: slow auto orbit + cinematic grade. */
  private showcase = false;
  private showcaseOrbitSpeed = 0.32;
  /** The viewer can switch the showcase's slow orbit off (HUD, or O). */
  private showcaseOrbit = true;
  /** Elapsed time of the last manual camera drag (auto orbit yields to it). */
  private lastManualCameraAt = -999;
  private introPlaying = false;
  private introSkipped = false;
  private orbiting = false;
  private cameraFlipped = false;
  private viewRevision = 0;
  /** Flat top-down map: sculpts swap for counters and the world is struck. */
  private tactical = false;
  /** The 3D framing to drop back into when the map is folded away. */
  private tacticalReturn: CameraShot | null = null;
  /** Dressing hidden while the map is up, so it can be put back exactly. */
  private struck: THREE.Object3D[] = [];

  private fpsSamples: number[] = [];
  private autoAdjusted = false;
  /**
   * True once the player explicitly picked a preset in the Settings menu. The
   * adaptive guard exists to correct the boot-time GUESS (detectQualityPreset),
   * not to overrule the player: while pinned the automatic step-down never
   * fires, whatever the frame rate.
   */
  private userQualityPin = false;
  private lastFpsReport = performance.now();
  private resolutionScale = 1;

  constructor(
    private canvas: HTMLCanvasElement,
    private controller: GameController,
    private callbacks: SceneCallbacks,
    preset: QualityPreset,
    arena: ArenaTheme = DEFAULT_ARENA,
    era: EraId = DEFAULT_ERA,
  ) {
    // Deterministic review states: a capture harness pins the arena, the
    // preset and post-processing through the query string so two builds can
    // be diffed pixel-for-pixel. Inert when no query string is present.
    if (this.review.era) era = this.review.era;
    // The era names its own battleground. An explicit arena (caller or query
    // string) still wins, so a capture can stage any era in any map.
    const eraDef = ERAS[era] ?? ERAS[DEFAULT_ERA];
    if (arena === DEFAULT_ARENA) arena = eraDef.arena;
    if (this.review.arena) arena = this.review.arena;
    if (this.review.quality) preset = this.review.quality;

    this.era = era;
    // Must precede load(): the factory normalises each sculpt to board height
    // when it builds its templates, so the roster cannot change afterwards.
    this.factory.setEra(era);

    this.preset = preset;
    this.arena = arena;
    const look = ARENA_LOOKS[arena];
    const settings = QUALITY_SETTINGS[preset];

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: settings.msaaSamples > 0,
      powerPreference: "high-performance",
      alpha: false,
    });
    // Battle effects would otherwise recompile their shaders on every capture.
    keepShaderPrograms(this.renderer);
    this.renderer.shadowMap.enabled = settings.shadows;
    // PCF: three.js retired PCFSoftShadowMap and swaps it for PCFShadowMap
    // (already soft-filtered) on the first shadow render. Asking for the soft
    // type left every program compiled before that frame keyed to the old
    // type, so the boot's whole shader warm-up was rebuilt, blocking, on the
    // first real frame: 10 s on a cold shader cache.
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = look.exposure;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene.background = new THREE.Color(look.background);
    // Thinner, warmer haze than a sealed hall would use: the siege camps and
    // the armies beyond the broken wall have to read through it.
    this.scene.fog = new THREE.FogExp2(look.fog.color, look.fog.density);

    this.camera = new THREE.PerspectiveCamera(DEFAULT_FOV, 1, 0.1, 260);
    this.camera.position.copy(CAMERA_SHOTS.white.position);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.rotateSpeed = 0.55;
    this.controls.minDistance = CLOSE_VIEW_DISTANCE;
    this.controls.maxDistance = 17;
    this.controls.minPolarAngle = 0.12;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.08;
    this.controls.enablePan = false;
    this.controls.zoomToCursor = true;
    this.controls.screenSpacePanning = false;
    this.controls.target.copy(CAMERA_SHOTS.white.target);
    this.controls.autoRotateSpeed = 0.45;

    this.hall = new CastleHall(preset, look);
    this.scene.add(this.hall.group);
    this.battlefield = new Battlefield(preset, look);
    this.scene.add(this.battlefield.group, this.battlefield.lights);
    this.jungle = new JungleOverlay(preset, look);
    this.scene.add(this.jungle.group);
    this.forest = new ForestOverlay(preset, look);
    this.scene.add(this.forest.group);
    this.scene.add(this.realms.group);
    this.realms.applyArena(look);
    this.battlefield.setVisible(!this.realms.group.visible);
    this.scene.add(this.board.group);
    this.board.applyArena(look);
    this.scene.add(this.effects.group,this.blood.group);
    this.impact = new ImpactKit({ tile: TILE, particles: settings.captureParticles, bloom: settings.bloom });
    this.scene.add(this.impact.group);
    // Three slots: the gathering fire, the killing bolt and a judgement column
    // can all be alight at once. Anything beyond that goes unlit rather than
    // growing the set. Presets without post-processing stay entirely unlit.
    this.spellLights = new SpellLightPool(this.scene, settings.postFx ? 3 : 0);

    // A soft lamp parented to the camera: whichever way the board is turned,
    // the faces and shields pointing at the player are never in shadow.
    this.cameraLamp = new THREE.DirectionalLight(look.lamp.color, look.lamp.intensity);
    this.cameraLamp.position.set(0, 1.5, 2.5);
    this.camera.add(this.cameraLamp);
    this.camera.add(this.cameraLamp.target);
    this.cameraLamp.target.position.set(0, 0, -1);
    this.scene.add(this.camera);

    this.scene.environment = buildEnvironmentMap(this.renderer, look);
    this.scene.environmentIntensity = look.environment.intensity;

    this.postfx = new PostFX(this.renderer, this.scene, this.camera);
    this.postfx.setGrade(look.grade);
    this.postfx.setBloom(look.bloom);
    this.postfx.setPreset(preset);
    setPieceGlowGain(this.postfx.enabled ? POST_GLOW_GAIN : 1);
    // NO-POST BASELINE GATE: the scene must read with the whole composer off.
    if (this.review.noPost) this.postfx.forceDirect("no-post baseline gate");

    this.bindEvents();
    this.factory.onClip((keys, name, clip) => this.adoptClip(keys, name, clip));
    this.controller.setAnimator((event) => this.animateMove(event));
    this.controller.on("state", (snapshot) => this.onState(snapshot));
    this.controller.on("reset", () => {
      this.hushCues();
      this.blood.clear();
      // The last game's checkmate dolly leaves its soft backdrop on.
      this.postfx.setCinematic(this.showcase || this.attract || this.introPlaying);
      this.rebuildPieces();
    });
    // A replay seek: the position changed with no move to animate.
    this.controller.on("jump", () => {
      this.hushCues();
      this.killZoom.target = 0;
      this.postfx.setCinematic(false);
      this.resync();
    });
    this.controller.on("illegal", ({ from }) => this.rejectMove(from));
    this.controller.on("gameover", () => void this.playEndCinematic());
    this.handleResize();
    if (this.review.probe) this.installProbe();
  }

  /**
   * Measurement probe for the capture harness. Exposes the real rendered state
   * so a visual claim can be backed by numbers instead of an opinion: scene
   * counts, a material census (albedo luminance, metalness, map channels) and
   * a luminance histogram sampled off the actual framebuffer.
   */
  private installProbe(): void {
    const srgbToLinear = (c: number): number =>
      c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);

    const api = {
      ready: () => this.factory.isReady,
      arena: () => this.arena,
      era: () => this.era,
      preset: () => this.preset,
      postEnabled: () => this.postfx.enabled,
      exposure: () => this.renderer.toneMappingExposure,
      info: () => ({
        calls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        programs: this.renderer.info.programs?.length ?? 0,
        geometries: this.renderer.info.memory.geometries,
        textures: this.renderer.info.memory.textures,
      }),
      /** Every light actually in the graph, with its contribution. */
      lights: () => {
        const out: Record<string, unknown>[] = [];
        this.scene.traverse((node) => {
          const light = node as THREE.Light;
          if (!light.isLight) return;
          out.push({
            type: light.type,
            name: light.name,
            visible: light.visible,
            intensity: light.intensity,
            color: `#${light.color.getHexString()}`,
            luminance: light.intensity * light.color.getHSL({ h: 0, s: 0, l: 0 }).l,
          });
        });
        return out;
      },
      /** Material census against the photometric bar. */
      /**
       * Ground truth for the albedo floor check. ColorManagement converts a
       * hex assignment into the linear working space on assignment, so
       * material.color is ALREADY linear - running srgbToLinear over it again
       * double-converts and under-reports every albedo.
       */
      albedoTruth: () => {
        const seen = new Set<string>();
        const rows: Record<string, unknown>[] = [];
        this.scene.traverse((node) => {
          const mesh = node as THREE.Mesh;
          if (!mesh.isMesh) return;
          const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const raw of list) {
            const m = raw as THREE.MeshStandardMaterial;
            if (!m || !m.isMeshStandardMaterial || seen.has(m.uuid)) continue;
            seen.add(m.uuid);
            const anyMat = m as unknown as { transparent?: boolean; blending?: number; depthWrite?: boolean };
            const isFx =
              anyMat.blending === THREE.AdditiveBlending ||
              (anyMat.transparent === true && anyMat.depthWrite === false);
            if (isFx) continue;
            const lumWorking =
              0.2126 * m.color.r + 0.7152 * m.color.g + 0.0722 * m.color.b;
            const lumDouble =
              0.2126 * srgbToLinear(m.color.r) +
              0.7152 * srgbToLinear(m.color.g) +
              0.0722 * srgbToLinear(m.color.b);
            rows.push({
              hex: `#${m.color.getHexString()}`,
              lumWorking: Number(lumWorking.toFixed(5)),
              lumDouble: Number(lumDouble.toFixed(5)),
              hasMap: Boolean(m.map),
              owner: mesh.name || mesh.type,
            });
          }
        });
        rows.sort((a, b) => (a.lumWorking as number) - (b.lumWorking as number));
        const belowWorking = rows.filter((r) => (r.lumWorking as number) < 0.02 && !r.hasMap).length;
        const belowDouble = rows.filter((r) => (r.lumDouble as number) < 0.02 && !r.hasMap).length;
        return { count: rows.length, belowWorking, belowDouble, darkest: rows.slice(0, 10) };
      },
      /**
       * On-screen size of every rank badge, projected through the live
       * camera. Legibility is screen-space: a badge is only readable if its
       * rendered footprint is large enough at the real play distance.
       */
      badgeMetrics: () => {
        const cam = this.camera;
        cam.updateMatrixWorld();
        const w = this.renderer.domElement.width;
        const h = this.renderer.domElement.height;
        const shots: Record<string, unknown>[] = [];
        const a = new THREE.Vector3();
        const b = new THREE.Vector3();
        this.scene.traverse((node) => {
          const sprite = node as THREE.Sprite;
          if (!sprite.isSprite || !sprite.visible) return;
          if (!node.name || node.name.indexOf('badge') === -1) return;
          sprite.updateMatrixWorld();
          // Project the sprite centre and a point one half-height above it;
          // the pixel gap between them is the on-screen half size.
          a.setFromMatrixPosition(sprite.matrixWorld);
          b.copy(a);
          b.y += sprite.scale.y * 0.5;
          const dist = a.distanceTo(cam.position);
          a.project(cam);
          b.project(cam);
          const ax = (a.x * 0.5 + 0.5) * w;
          const ay = (-a.y * 0.5 + 0.5) * h;
          const by = (-b.y * 0.5 + 0.5) * h;
          const halfPx = sprite.material.sizeAttenuation
            ? Math.abs(ay - by)
            : (h * cam.projectionMatrix.elements[5] * sprite.scale.y) / 4;
          shots.push({
            name: node.name,
            x: Number(ax.toFixed(1)),
            y: Number(ay.toFixed(1)),
            pxHeight: Number((halfPx * 2).toFixed(1)),
            camDistance: Number(dist.toFixed(2)),
            onScreen: ax >= 0 && ax <= w && ay >= 0 && ay <= h && a.z < 1,
          });
        });
        shots.sort((p, q) => (q.pxHeight as number) - (p.pxHeight as number));
        const visible = shots.filter((s) => s.onScreen);
        const heights = visible.map((s) => s.pxHeight as number);
        return {
          canvas: { w, h },
          badgeCount: shots.length,
          onScreenCount: visible.length,
          minPx: heights.length ? Math.min(...heights) : null,
          maxPx: heights.length ? Math.max(...heights) : null,
          medianPx: heights.length ? heights.sort((p, q) => p - q)[Math.floor(heights.length / 2)] : null,
          shots: visible.slice(0, 12),
        };
      },
      materials: () => {
        const seen = new Set<string>();
        const rows: Record<string, unknown>[] = [];
        this.scene.traverse((node) => {
          const mesh = node as THREE.Mesh;
          if (!mesh.isMesh) return;
          const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const raw of list) {
            const m = raw as THREE.MeshStandardMaterial;
            if (!m || seen.has(m.uuid)) continue;
            seen.add(m.uuid);
            const isStd = Boolean(m.isMeshStandardMaterial);
            let lum: number | null = null;
            if (m.color) {
              // material.color is ALREADY in the linear working space
              // (ColorManagement converts on assignment). Converting again
              // here under-reported every albedo and produced 104 phantom
              // floor violations - measured via albedoTruth().
              lum =
                0.2126 * m.color.r + 0.7152 * m.color.g + 0.0722 * m.color.b;
            }
            const anyMat = m as unknown as {
              transparent?: boolean;
              blending?: number;
              depthWrite?: boolean;
              opacity?: number;
            };
            // The photometric bar applies to LIT, OPAQUE surfaces. Additive
            // sprites, transparent decals and masks are excluded - they are
            // emissive effects, not surfaces with an albedo.
            const isFx =
              !isStd ||
              anyMat.blending === THREE.AdditiveBlending ||
              (anyMat.transparent === true && anyMat.depthWrite === false);
            rows.push({
              type: m.type,
              std: isStd,
              surface: isStd && !isFx,
              transparent: Boolean(anyMat.transparent),
              additive: anyMat.blending === THREE.AdditiveBlending,
              albedoLum: lum,
              roughness: isStd ? m.roughness : null,
              metalness: isStd ? m.metalness : null,
              map: Boolean(m.map),
              normalMap: Boolean(m.normalMap),
              roughnessMap: Boolean(m.roughnessMap),
              aoMap: Boolean(m.aoMap),
              // Ownership. A violation count is not actionable unless the
              // offending surface traces back to the module that built it,
              // so carry the mesh name plus its ancestor chain.
              owner: ((): string => {
                const parts: string[] = [];
                let n: THREE.Object3D | null = node;
                for (let i = 0; n && i < 5; i += 1) {
                  parts.push(n.name || n.type);
                  n = n.parent;
                }
                return parts.join(" < ");
              })(),
              matName: m.name || "",
            });
          }
        });
        return rows;
      },
      /** Luminance histogram off the real framebuffer. */
      histogram: () => {
        // Read from a target we own. The default back buffer is undefined
        // after compositing unless preserveDrawingBuffer is set, which would
        // cost every user a permanent copy just to serve the probe.
        const size = this.renderer.getSize(new THREE.Vector2());
        const dpr = this.renderer.getPixelRatio();
        const rtW = Math.max(1, Math.floor(size.x * dpr));
        const rtH = Math.max(1, Math.floor(size.y * dpr));
        const rt = new THREE.WebGLRenderTarget(rtW, rtH, {
          type: THREE.UnsignedByteType,
          colorSpace: THREE.SRGBColorSpace,
        });
        const prevTarget = this.renderer.getRenderTarget();
        this.renderer.setRenderTarget(rt);
        this.renderer.render(this.scene, this.camera);
        const px = new Uint8Array(rtW * rtH * 4);
        this.renderer.readRenderTargetPixels(rt, 0, 0, rtW, rtH, px);
        this.renderer.setRenderTarget(prevTarget);
        rt.dispose();
        {
          const bins = new Array(16).fill(0);
          let sum = 0;
          let count = 0;
          let black = 0;
          let clipped = 0;
          const lums: number[] = [];
          for (let i = 0; i < px.length; i += 4) {
            const l = (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
            bins[Math.min(15, Math.floor(l * 16))] += 1;
            sum += l;
            count += 1;
            lums.push(l);
            if (l < 0.02) black += 1;
            if (l > 0.98) clipped += 1;
          }
          lums.sort((a, b) => a - b);
          const q = (p: number) => lums[Math.min(lums.length - 1, Math.floor(lums.length * p))] ?? 0;
          return {
            width: rtW,
            height: rtH,
            mean: sum / count,
            p05: q(0.05),
            p50: q(0.5),
            p95: q(0.95),
            blackPct: Number(((black / count) * 100).toFixed(2)),
            whitePct: Number(((clipped / count) * 100).toFixed(2)),
            blackFraction: black / count,
            clippedFraction: clipped / count,
            bins: bins.map((b) => b / count),
          };
        }
      },
      /** Frame-time distribution over n frames. */
      frameTimes: () => this.probeFrameTimes.slice(),
      resetFrameTimes: () => {
        this.probeFrameTimes = [];
      },
      setArena: (theme: ArenaTheme) => this.setArena(theme),
      setQuality: (preset: QualityPreset) => this.setQuality(preset),
      /** Quality guard state, so QA can assert the user pin actually holds. */
      qualityGuard: () => ({
        preset: this.preset,
        userPin: this.userQualityPin,
        reviewPin: this.review.pinQuality,
        autoAdjusted: this.autoAdjusted,
      }),
      setCamera: (preset: CameraPreset) => this.setCameraPreset(preset),
      /** Game state, so the combat gate can assert the turn loop released. */
      controller: this.controller,
      /**
       * Roster census for the era gate. Counts the figures actually standing
       * in the scene and how many carry a skinned rig, so an era can be proven
       * to have loaded its own animated sculpts rather than silently falling
       * back to the classic army or a procedural stand-in.
       */
      roster: () => {
        let pieces = 0;
        let skinned = 0;
        const kinds: Record<string, number> = {};
        for (const piece of this.pieces.values()) {
          pieces += 1;
          const key = `${piece.color}${piece.kind}`;
          kinds[key] = (kinds[key] ?? 0) + 1;
          let hasSkin = false;
          piece.object.traverse((node) => {
            if ((node as THREE.SkinnedMesh).isSkinnedMesh) hasSkin = true;
          });
          if (hasSkin) skinned += 1;
        }
        return { pieces, skinned, kinds };
      },
      /**
       * Roster PROVENANCE + coverage - the check that actually catches a
       * half-dressed era. `sources` is the resolved rigged-GLB URL per
       * template key; `foreign` lists any key whose sculpt did NOT come
       * from this era's own folder (i.e. it fell back to classic).
       */
      provenance: () => {
        const sources = this.factory.provenance();
        const era = this.era;
        const prefix = `${assetBase()}models/${era}/`;
        const coverage = rosterCoverage(era);
        const foreign = Object.entries(sources)
          .filter(([, url]) => era !== "classic" && !url.startsWith(prefix))
          .map(([key, url]) => `${key}=${url}`);
        return {
          era,
          sources,
          foreign,
          sculpted: coverage.sculpted,
          missing: coverage.missing,
          complete: coverage.complete,
        };
      },
      /**
       * S4 performance matrix instrumentation.
       *
       * Reports the whole distribution rather than an average: a scene that
       * averages 90fps while stalling 400ms on a shader compile is not a
       * 90fps scene. Frame times are the raw unclamped wall deltas recorded
       * in frame(), so a hitch shows up at its true length.
       */
      perf: () => {
        const raw = this.probeFrameTimes.slice();
        const sorted = raw.slice().sort((a, b) => a - b);
        const q = (p: number): number =>
          sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0;
        const sum = raw.reduce((a, b) => a + b, 0);
        const p50 = q(0.5);
        const p95 = q(0.95);
        const p99 = q(0.99);
        return {
          frames: raw.length,
          p50,
          p95,
          p99,
          max: sorted.length ? sorted[sorted.length - 1] : 0,
          mean: raw.length ? sum / raw.length : 0,
          fps50: p50 > 0 ? 1000 / p50 : 0,
          fps95: p95 > 0 ? 1000 / p95 : 0,
          fps99: p99 > 0 ? 1000 / p99 : 0,
          hitches50: raw.filter((v) => v > 50).length,
          hitches100: raw.filter((v) => v > 100).length,
          worst: sorted.slice(-5),
          frameErrors: this.frameErrors,
        };
      },
      /**
       * Program cache census. A count that grows DURING play is a late shader
       * compile - the single largest cause of multi-second stalls - so the
       * harness samples this before and after the measurement window.
       */
      programs: () => {
        const list = this.renderer.info.programs ?? [];
        return {
          count: list.length,
          keys: list.map((p) => String((p as unknown as { cacheKey?: string }).cacheKey ?? "")),
        };
      },
      /**
       * Lights in the graph and lights the renderer will actually key its
       * programs on. These two numbers must never diverge mid-game: hiding a
       * light changes the program key exactly as removing it would.
       */
      lightCensus: () => {
        let total = 0;
        let visible = 0;
        let lit = 0;
        this.scene.traverse((node) => {
          const light = node as THREE.Light;
          if (!light.isLight) return;
          total += 1;
          if (light.visible) visible += 1;
          if (light.visible && light.intensity > 0) lit += 1;
        });
        return { total, visible, lit };
      },
      /**
       * True per-frame draw statistics. Must be enabled for at least one
       * full frame before reading, because it works by accumulating.
       */
      setDrawProbe: (on: boolean) => {
        this.drawProbe = on;
        this.renderer.info.autoReset = !on;
      },
      draw: () => ({
        calls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        lines: this.renderer.info.render.lines,
        points: this.renderer.info.render.points,
      }),
      /** Raw graph, for draw-call attribution by group. */
      /**
       * Read-only camera state for the S6 control gate. The landing page may
       * only claim a control that was observed to move the camera, so the
       * gate needs the live distance/azimuth rather than a source grep.
       */
      cameraState: () => {
        const p = this.camera.position;
        const t = this.controls.target;
        return {
          distance: Number(p.distanceTo(t).toFixed(4)),
          azimuth: Number(Math.atan2(p.x - t.x, p.z - t.z).toFixed(4)),
          tactical: this.tactical,
          enableZoom: this.controls.enableZoom,
          enableRotate: this.controls.enableRotate,
          enablePan: this.controls.enablePan,
          minDistance: this.controls.minDistance,
          maxDistance: this.controls.maxDistance,
          enabled: this.controls.enabled,
        };
      },
      scene: () => this.scene,
      /** Shadow configuration - the dominant draw-call multiplier. */
      shadow: () => ({
        enabled: this.renderer.shadowMap.enabled,
        type: this.renderer.shadowMap.type,
        autoUpdate: this.renderer.shadowMap.autoUpdate,
        needsUpdate: this.renderer.shadowMap.needsUpdate,
      }),
      /** Live scene-object census for the teardown/leak audit. */
      census: () => {
        let meshes = 0;
        let skinned = 0;
        let objects = 0;
        this.scene.traverse((node) => {
          objects += 1;
          const mesh = node as THREE.Mesh;
          if (mesh.isMesh) meshes += 1;
          if ((node as THREE.SkinnedMesh).isSkinnedMesh) skinned += 1;
        });
        return {
          objects,
          meshes,
          skinned,
          pieces: this.pieces.size,
          captured: this.captured.length,
          geometries: this.renderer.info.memory.geometries,
          textures: this.renderer.info.memory.textures,
          programs: this.renderer.info.programs?.length ?? 0,
          calls: this.renderer.info.render.calls,
          triangles: this.renderer.info.render.triangles,
        };
      },
      /** Drive the cinematic auto-orbit - never measure a static camera. */
      showcase: (active: boolean, speed = 0.32) => this.setShowcase(active, speed),
      /** Clear the manual-camera suspension so auto-orbit resumes at once. */
      releaseCamera: () => {
        this.lastManualCameraAt = -1e9;
      },
      /** Compile every program permutation now, behind the loading screen. */
      prewarm: () => this.prewarmShaders(),
      prewarmStats: () => ({ ...this.prewarmReport }),
      /**
       * S5 QA: authoritative screen position of a board square, projected by
       * the LIVE camera. The harness must never reimplement this - board TILE
       * spacing and camera state both change at runtime, so a harness-side
       * copy silently drifts and taps land on the wrong square.
       */
      squareScreen: (square: SquareId) => {
        const world = squareToWorld(square, BOARD_TOP);
        this.camera.updateMatrixWorld();
        const ndc = world.clone().project(this.camera);
        const rect = this.canvas.getBoundingClientRect();
        return {
          x: rect.left + ((ndc.x + 1) / 2) * rect.width,
          y: rect.top + ((1 - ndc.y) / 2) * rect.height,
          onScreen: ndc.x >= -1 && ndc.x <= 1 && ndc.y >= -1 && ndc.y <= 1 && ndc.z < 1,
        };
      },
      /**
       * S5 QA: resolve what the ENGINE picks at a client point, using the very
       * same raycaster the pointer handlers use. The harness must never guess -
       * life-size figures occlude the squares behind them, so a projected tile
       * centre frequently resolves to a different piece's square.
       */
      pickAt: (x: number, y: number) => {
        const rect = this.canvas.getBoundingClientRect();
        this.pointer.set(
          ((x - rect.left) / rect.width) * 2 - 1,
          -((y - rect.top) / rect.height) * 2 + 1,
        );
        this.raycaster.setFromCamera(this.pointer, this.camera);
        const { square, piece } = this.pickTarget();
        return { square, hasPiece: Boolean(piece) };
      },
      /**
       * S5 QA: a client point that PROVABLY resolves to the requested square.
       * Spirals out from the projected centre and returns the first point the
       * engine's own picker agrees on, so a synthesized tap lands where the
       * test intends. Returns ok:false when the square is genuinely unclickable
       * (fully occluded or off screen) - which is itself a reportable finding.
       */
      pickPointFor: (square: SquareId) => {
        const world = squareToWorld(square, BOARD_TOP);
        this.camera.updateMatrixWorld();
        const ndc = world.clone().project(this.camera);
        const rect = this.canvas.getBoundingClientRect();
        const cx = rect.left + ((ndc.x + 1) / 2) * rect.width;
        const cy = rect.top + ((1 - ndc.y) / 2) * rect.height;
        const onScreen = ndc.x >= -1 && ndc.x <= 1 && ndc.y >= -1 && ndc.y <= 1 && ndc.z < 1;
        const test = (x: number, y: number) => {
          if (x < rect.left + 1 || x > rect.right - 1 || y < rect.top + 1 || y > rect.bottom - 1) return false;
          this.pointer.set(
            ((x - rect.left) / rect.width) * 2 - 1,
            -((y - rect.top) / rect.height) * 2 + 1,
          );
          this.raycaster.setFromCamera(this.pointer, this.camera);
          return this.pickTarget().square === square;
        };
        if (onScreen && test(cx, cy)) return { x: cx, y: cy, ok: true, offset: 0 };
        // Search downward first: a figure standing on the square occludes the
        // tile ABOVE its base on screen, so the near edge is the reliable side.
        for (let r = 4; r <= 64; r += 4) {
          for (let a = 0; a < 16; a += 1) {
            const t = (a / 16) * Math.PI * 2;
            const x = cx + Math.sin(t) * r;
            const y = cy + Math.cos(t) * r * 0.6;
            if (test(x, y)) return { x, y, ok: true, offset: r };
          }
        }
        return { x: cx, y: cy, ok: false, offset: -1 };
      },
      /** S5 QA: the live engine instance, for harness-side call tracing. */
      __engine: this,
      /** S5 QA: the currently selected square and its legal destinations. */
      selection: () => ({
        selected: this.selected,
        targets: Array.from(this.legalTargets.keys()),
      }),
      /** Combat diagnostics for the S3 gate. */
      combat: () => ({
        // Distinct captures that have resolved damage. Must equal the number
        // of captures in the ledger - never more.
        contactsResolved: this.contacts.size,
        // Which authored window the beat is in right now, read from the phase
        // machine rather than inferred from what the sculpt happens to be doing.
        combatPhase: this.phase,
        // Beats cut short by the scene watchdog. Must be 0 on a clean run.
        beatTimeouts: this.beatTimeouts,
        // True wall time of the beat's visual performance vs the budget it was
        // measured against - the pair that tells QA whether a timeout means a
        // hung beat or merely an under-sized budget.
        lastBeatMs: Math.round(this.lastBeatMs),
        maxBeatMs: Math.round(this.maxBeatMs),
        lastBeatBudgetMs: Math.round(this.lastBeatBudgetMs),
        ply: this.ply,
        frameErrors: this.frameErrors,
        animationTimeouts: this.controller.getAnimationTimeouts(),
      }),
    };

    (window as unknown as { __kg: typeof api }).__kg = api;
  }

  // ---------------------------------------------------------------- lifecycle

  async load(): Promise<void> {
    // The factory may wait a moment on the figure cache (figureCache.ts).
    // Frames drawn meanwhile are hidden by the loading screen, and their
    // first-use shader compiles only delayed the board: hold them. (Not for
    // the era rosters, whose sculpts download for longer.)
    this.holdFrames = !!this.lineup;
    try {
      await this.factory.load((done, total) => this.callbacks.onLoadProgress(done / total));
    } finally {
      this.holdFrames = false;
    }
    if (this.disposed) return;
    this.rebuildPieces();
    // The board's programs build on the driver's parallel compiler first,
    // frames held, the page answering: compiled inside one prewarm they
    // blocked for 13 s on a cold shader cache (every launch after an update)
    // and Chrome offered to kill the page.
    await this.compileBoardAsync();
    if (this.disposed) return;
    // Every permutation the standing board needs is compiled here, while
    // the loading screen is still covering the canvas.
    this.prewarmShaders(true);
    this.callbacks.onReady();
    // The rigs and their stances are in; the strikes, deaths and strides come
    // down behind the game so the first move never waits on seventy GLBs.
    //
    // Those late clips carry their own materials, so their programs would
    // otherwise compile the first time a strike is drawn - a stall in the
    // middle of a move. Warm once more when the stream lands. prewarmShaders()
    // is simulation-transparent (it snapshots and restores the clock, frame
    // times and bound render target), so this is safe with a game in progress.
    if (this.lineup) return; // All procedural clips are already available.
    void this.factory.warmClips().then(() => {
      if (this.disposed) return;
      this.prewarmShaders();
    });
  }

  /**
   * A clip finished downloading after the board was already standing: hand it to
   * every figure of that roster on the board, in the tray and mid-move, so a
   * piece built during the opening is not left without a strike for the game.
   */
  private adoptClip(keys: TemplateKey[], name: ClipName, clip: THREE.AnimationClip): void {
    const wanted = new Set<TemplateKey>(keys);
    const install = (piece: PieceView): void => {
      if (wanted.has(`${piece.color}${piece.kind}`)) piece.installClip(name, clip);
    };
    for (const piece of this.pieces.values()) install(piece);
    for (const piece of this.motion) install(piece);
    for (const piece of this.captured) install(piece);
    for (const piece of this.promotionViews) install(piece);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastFrameTime = performance.now();
    const loop = (): void => {
      if (!this.running) return;
      this.frameId = requestAnimationFrame(loop);
      if (this.holdFrames) return;
      try {
        this.frame();
      } catch (error) {
        this.frameErrors += 1;
        if (this.frameErrors <= 3) console.error("[scene] frame failed", error);
        // A misbehaving effect must never take the whole hall down with it.
        if (this.frameErrors === 3) this.postfx.forceDirect("repeated frame errors");
      }
    };
    this.frameId = requestAnimationFrame(loop);
  }

  private lastIdleShadow = -Infinity;
  private frame(): void {
    // With autoReset off, one reset here makes renderer.info sum every
    // pass this frame instead of reporting only the last one.
    if (this.drawProbe) this.renderer.info.reset();
    const now = performance.now();
    // Raw, unclamped wall time for measurement. The simulation still uses the
    // clamped delta below - but recording the clamped value made every frame
    // sample exactly 50ms and destroyed the distribution.
    const rawFrameMs = Math.max(0, now - this.lastFrameTime);
    // A menu orbit does not need to drive a high-refresh laptop at full power.
    if (this.attract && !this.review.probe && rawFrameMs < 32) return;
    const delta = Math.min(0.05, rawFrameMs / 1000);
    this.lastFrameTime = now;
    this.elapsed += delta;

    // The capture beat runs on the same clock as everything it describes, so
    // the declared window and the visual performance of that window can never
    // drift apart. It holds no timers of its own: if this loop stops, the beat
    // stops with it and the controller watchdog is what ends the turn.
    // Hit-stop (impactFx): on the frame a kill lands the fight itself all but
    // stops for a beat - figures, tweens, debris - while the camera, the hall
    // and the flashes keep wall time.
    const sim = delta * this.impact.clock(delta) * this.playbackRate;
    this.beat?.advance(sim);

    this.tweens.update(sim);
    this.hall.update(delta);
    this.battlefield.update(delta, this.camera);
    this.jungle.update(delta, this.camera);
    this.forest.update(delta, this.camera);
    if (!this.tactical) this.realms.update(delta, this.camera);
    this.board.update(delta);
    this.effects.update(sim, delta);
    this.blood.update(sim);
    this.impact.update(sim, delta);
    this.shake.update(delta);

    for (const piece of this.pieces.values()) piece.update(sim, this.elapsed);
    for (const piece of this.motion) piece.update(sim, this.elapsed);
    for (const piece of this.captured) piece.update(sim, this.elapsed);
    for (const piece of this.promotionViews) piece.update(sim, this.elapsed);
    for (const hook of this.poseHooks) hook(sim);

    if (this.promotionGroup) {
      this.promotionGroup.children.forEach((child, index) => {
        child.rotation.y = this.elapsed * 0.9 + index * 0.4;
      });
      if (this.tactical) {
        // Lay the picker flat so the four candidates face the overhead camera.
        this.promotionGroup.position.set(0, 3.4, 0);
        this.promotionGroup.rotation.set(-Math.PI / 2, 0, 0);
      } else {
        this.promotionGroup.rotation.set(0, 0, 0);
        this.promotionGroup.position.set(0, 2.6, 0);
        this.promotionGroup.lookAt(this.camera.position.x, 2.6, this.camera.position.z);
      }
    }

    if (this.tactical) this.alignTokens();

    // Auto orbit for the attract loop and the showcase, but never fight the
    // hand on the mouse: a drag suspends it for a few seconds.
    const orbitIdle = this.elapsed - this.lastManualCameraAt > 3.2;
    this.controls.autoRotate = !this.tactical && (this.attract || (this.showcase && this.showcaseOrbit && orbitIdle));
    this.controls.autoRotateSpeed = this.attract ? 0.45 : this.showcaseOrbitSpeed;
    this.controls.update();
    this.applyKillZoom(delta);

    // At board distance a figure is ~150 px tall: its full sculpt (100-200k
    // triangles, drawn twice with the shadow pass) bought nothing but lag on
    // any preset. Close-ups (cinematics, a camera pulled in) keep it whole.
    for (const piece of this.allPieces()) {
      const distance = this.camera.position.distanceToSquared(piece.container.position);
      piece.setBoardDetail(distance > 30);
    }
    // Keep moving shadows in sync. Only idle poses can reuse the depth map.
    const shadows = this.renderer.shadowMap;
    shadows.autoUpdate = this.preset !== "medium" || this.motion.size > 0 ||
      !!this.pointerDownAt || !!this.promotionGroup;
    if (shadows.autoUpdate || now - this.lastIdleShadow >= 125) {
      shadows.needsUpdate = true;
      this.lastIdleShadow = now;
    }
    // The kick of a blow and its flash ride on top of whatever the camera and
    // the hall are doing this frame, and are taken off again after the draw.
    const lens = this.shake.fov;
    const exposure = this.renderer.toneMappingExposure;
    this.camera.position.add(this.shake.offset);
    if (lens !== 0) {
      this.camera.fov -= lens;
      this.camera.updateProjectionMatrix();
    }
    // The game's lift and the player's Brightness are applied for the draw
    // only, so the maps, the tactical view and the blow's kick keep their own.
    const fill = this.scene.environmentIntensity;
    this.renderer.toneMappingExposure = exposure * this.impact.exposure * GAME_EXPOSURE * this.brightness;
    this.scene.environmentIntensity = fill * GAME_FILL * Math.sqrt(this.brightness);
    this.postfx.render(delta);
    this.renderer.toneMappingExposure = exposure;
    this.scene.environmentIntensity = fill;
    if (lens !== 0) {
      this.camera.fov += lens;
      this.camera.updateProjectionMatrix();
    }
    this.camera.position.sub(this.shake.offset);
    if (this.zoomSaved.active) {
      this.camera.position.copy(this.zoomSaved.position);
      this.camera.quaternion.copy(this.zoomSaved.quaternion);
      this.zoomSaved.active = false;
      // Picking between frames reads the matrix: put the player's view back.
      this.camera.updateMatrixWorld();
    }

    if (this.review.probe) {
      this.probeFrameTimes.push(rawFrameMs);
      if (this.probeFrameTimes.length > 2000) this.probeFrameTimes.shift();
    }
    this.guardAgainstBlackFrames();
    this.sampleFps(rawFrameMs, now);
  }

  /**
   * Some GPU/driver combinations silently produce an empty frame through the
   * composer. Sample the middle of the canvas twice during the first seconds
   * and fall back to a plain forward render rather than showing a black hall.
   */
  private guardAgainstBlackFrames(): void {
    if (this.blackFrameChecks >= 2 || !this.postfx.enabled) return;
    const due = this.blackFrameChecks === 0 ? 1.2 : 2.6;
    if (this.elapsed < due) return;
    this.blackFrameChecks += 1;
    if (!this.isCentreBlack()) {
      this.blackFrameChecks = 2;
      return;
    }
    if (this.blackFrameChecks < 2) return;
    this.postfx.forceDirect("composer produced an empty frame");
  }

  private isCentreBlack(): boolean {
    const gl = this.renderer.getContext();
    const { width, height } = this.renderer.domElement;
    if (width < 8 || height < 8) return false;
    const span = 8;
    const pixels = new Uint8Array(span * span * 4);
    try {
      gl.readPixels(
        Math.floor(width / 2 - span / 2),
        Math.floor(height / 2 - span / 2),
        span,
        span,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pixels,
      );
    } catch {
      return false;
    }
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] > 10 || pixels[i + 1] > 10 || pixels[i + 2] > 10) return false;
    }
    return true;
  }

  private sampleFps(frameMs: number, now: number): void {
    if (document.hidden || frameMs <= 0) return;
    this.fpsSamples.push(frameMs);
    if (now - this.lastFpsReport < 1000) return;
    this.lastFpsReport = now;
    const average = measuredFps(this.fpsSamples);
    this.fpsSamples.length = 0;
    this.callbacks.onFps(Math.round(average));

    // Avoid changing buffers during a move or while warming the first frame.
    if (this.attract || this.review.pinQuality || this.userQualityPin || !this.factory.isReady ||
        this.pointerDownAt || this.motion.size || this.promotionGroup || this.controller.getSnapshot().busy) return;
    if (this.lastQualityStepAt < 0) {
      this.lastQualityStepAt = now;
      return;
    }
    if (now - this.lastQualityStepAt < 3500 || average >= 55) return;
    if (this.preset === "low") {
      if (average >= 32 || this.resolutionScale <= MIN_AUTO_SCALE) return;
      this.resolutionScale = MIN_AUTO_SCALE;
      this.handleResize();
    } else {
      const next = this.preset === "ultra" ? "high" : this.preset === "high" ? "medium" : "low";
      this.setQuality(next);
      this.callbacks.onQualityAdjusted(next);
    }
    this.lastQualityStepAt = now;
    this.autoAdjusted = true;
  }

  // ------------------------------------------------------------------- pieces

  private rebuildPieces(): void {
    this.cancelPointer();
    // Selection is GAME state and must survive a RENDER-state rebuild. An
    // automatic quality step-down rebuilds every sculpt mid-turn; dropping
    // the selection there makes a player's in-progress move silently vanish
    // and turns their destination tap into a brand new selection.
    const keepSelected = this.selected;
    this.boardGeneration += 1;
    for (const piece of this.pieces.values()) piece.dispose();
    for (const piece of this.captured) piece.dispose();
    // Figures mid-move (the attacker and its dying victim) are on neither
    // list: left alone they stayed in the scene for good, dead pieces still
    // standing on the board after a rebuild during a capture.
    for (const piece of this.motion) piece.dispose();
    this.motion.clear();
    this.pieces.clear();
    this.captured = [];
    this.selected = null;
    this.legalTargets.clear();
    this.board.clearHighlights();
    if (!this.factory.isReady) return;

    const settings = QUALITY_SETTINGS[this.preset];
    for (const entry of this.controller.getBoard()) {
      const view = this.factory.create(entry.kind, entry.color, {
        contactShadows: settings.contactShadows,
        idleAnimation: settings.characterAnimations,
        rankBadge: this.rankBadges,
      });
      if (this.tactical) view.setFlat(true);
      // Every preset swaps figures at board distance to reduced meshes (frame()).
      view.prepareBoardDetail();
      view.container.position.copy(squareToWorld(entry.square));
      this.scene.add(view.container);
      this.pieces.set(entry.square, view);
    }
    // A new army or preset brings new programs: build them side by side now
    // rather than one after another inside the next frame.
    this.queuePrograms();
    // ...and so do the battle effects, whenever the lights they are lit by change.
    void this.rehearseEffects();

    // Re-apply the player's selection to the freshly built sculpt, guarded by
    // the same rules the pointer path uses so a rebuild coinciding with a
    // capture or a turn change simply leaves the board unselected.
    if (keepSelected) {
      const snapshot = this.controller.getSnapshot();
      const piece = this.pieces.get(keepSelected);
      if (
        piece &&
        snapshot.status === "playing" &&
        piece.color === snapshot.turn &&
        this.controller.isHumanTurn()
      ) {
        this.select(keepSelected);
      }
    }
  }

  /**
   * The fallen are gone once their death has played: the body has already
   * burned away or sunk into the board, so the figure is released rather
   * than stood back up beside the board (the Spoils panel keeps the count).
   */
  private async sendToTray(piece: PieceView): Promise<void> {
    this.motion.delete(piece);
    piece.dispose();
  }

  // ---------------------------------------------------------------- animation

  private async animateMove(event: MoveEvent): Promise<void> {
    const piece = this.pieces.get(event.from);
    if (!piece) return;
    const generation = this.boardGeneration;
    const stale = (): boolean => generation !== this.boardGeneration;

    this.clearSelection();
    this.board.clearHighlights();
    this.pieces.delete(event.from);
    this.motion.add(piece);

    const victim = event.capture ? this.pieces.get(event.capture.square) : null;
    if (event.capture) this.pieces.delete(event.capture.square);
    if (victim) this.motion.add(victim);

    const from = squareToWorld(event.from);
    const to = squareToWorld(event.to);

    // Stable identity for this move, independent of any animation state.
    const moveId = moveIdOf(event, this.ply);
    this.ply += 1;

    if (victim) {
      const strikeSquare = event.capture ? event.capture.square : event.to;
      this.finale = event.isGameOver && event.isCheck;
      // Exactly-once contact, keyed on the stable move id and NEVER on
      // animation state. A duplicated or retried beat still plays its visuals
      // (they are harmless and idempotent) but must not resolve a second kill:
      // the victim is already gone from this.pieces and sending it to the tray
      // twice double-counts the material and can strand a disposed view.
      const firstContact = this.contacts.claim(moveId);
      if (!firstContact) {
        console.warn("[scene] duplicate capture suppressed", moveId);
        // Board bookkeeping only - no strike, no death, no tray hand-off.
        this.motion.delete(piece);
        piece.container.position.copy(to);
        this.pieces.set(event.to, piece);
        return;
      }
      // The battle beat is a camera performance — it has no meaning on the map.
      if (this.captureCinematics && !this.tactical) {
        // The beat is declared before it runs: the phase machine holds the
        // authored startup/active/recovery windows for this rank and is the
        // thing tests drive, while the awaited cinematic below is the visual
        // performance of those same windows. The machine is fed the RESOLVED
        // chess move, never the animation state.
        // A dinosaur's victim fights back first (dinoKills.ts): a longer beat.
        const spec = specForCapture(event, this.ply - 1, { fightBack: this.lineup?.[piece.color] === "dinosaurs" });
        this.beat?.abort();
        const beat = spec
          ? new CaptureMachine(spec, this.beatLedger, {
              onPhase: (change) => {
                this.phase = change.to;
              },
            })
          : null;
        this.beat = beat;

        // The strike and the fall are the whole beat: make sure both figures
        // actually hold those clips before the fight starts.
        await this.armCombat(piece, victim);
        try {
          // BEAT WATCHDOG - the scene-layer half of the queen-freeze fix.
          //
          // GameController already bounds the whole animator call, but that
          // ceiling is 12s: a stalled beat would hold the board visibly frozen
          // for all of it. Bounding the beat itself here means a hung clip or a
          // tween that never completes costs a cut-short flourish measured in
          // the beat's own budget, and the turn loop keeps its own ceiling as a
          // second line of defence.
          // A slowed replay stretches the beat: give it the time it needs.
          const budget = (spec ? spec.budget * 1000 : 6000) / Math.min(1, this.playbackRate);
          this.lastBeatBudgetMs = budget;
          const beatStartedAt = performance.now();
          if (this.killZoomEnabled) this.beginKillZoom(piece, victim);
          const performance$ = this.killsAtRange(piece)
            ? // The casters kill at range; everyone else walks into the blow.
              this.playSpellCinematic(piece, victim, from, to, strikeSquare)
            : this.playCaptureCinematic(piece, victim, from, to, strikeSquare);
          // Measured regardless of the watchdog: the work continues after a
          // timeout, so this is the only honest figure for how long the beat
          // actually needs.
          void performance$.catch(() => undefined).finally(() => {
            this.lastBeatMs = performance.now() - beatStartedAt;
            this.maxBeatMs = Math.max(this.maxBeatMs, this.lastBeatMs);
          });
          const finished = await withWatchdog(
            performance$,
            budget,
            () => {
              this.beatTimeouts += 1;
              console.warn("[scene] battle beat exceeded its budget", moveId);
            },
          );
          if (!finished) {
            // Put the stage back the way a completed beat would leave it, then
            // finish the kill plainly so the board stays consistent.
            this.camera.fov = this.effectiveFov(DEFAULT_FOV);
            this.camera.updateProjectionMatrix();
            piece.setStrikeTilt(0);
            if (!victim.isSlain) await this.crumble(victim, from);
          }
        } catch (error) {
          // A broken effect must never strand a figure in the middle of a fight:
          // finish the kill the plain way so the board stays consistent.
          console.warn("[scene] battle beat failed", error);
          this.camera.fov = this.effectiveFov(DEFAULT_FOV);
          this.camera.updateProjectionMatrix();
          piece.setStrikeTilt(0);
          if (!victim.isSlain) await this.crumble(victim, from);
        } finally {
          // A beat cut short never leaves the condemned trembling.
          this.killZoom.target = 0;
          this.impact.release();
          this.stopRumble();
          beat?.abort();
          if (this.beat === beat) this.beat = null;
          this.phase = "done";
        }
      } else {
        const approach = squareToWorld(event.from);
        // No horse here: the knight would ride into a victim still standing on the square.
        await this.glide(piece, from, to, event.kind === "n", 1, false);
        this.strikeImpact(strikeSquare, 0.8);
        await this.crumble(victim, approach);
      }
      if (stale()) return;
      void this.sendToTray(victim);
    } else {
      if (piece !== this.droppedPiece) await this.glide(piece, from, to, event.kind === "n");
      if (stale()) return;
      audio.play("place", 0.55);
    }

    piece.container.position.copy(to);
    this.motion.delete(piece);
    this.pieces.set(event.to, piece);
    // Taking the square: dust ring, tile dip and the figure settling its weight.
    // Softer after a kill — the strike already shook the stone.
    this.landOn(piece, event.to, victim ? 0.7 : event.kind === "n" ? 1.25 : 1);
    // Arrived: face the enemy side again rather than holding the march heading.
    // A promoting figure is about to be replaced, so it is left alone.
    if (!event.promotion) void piece.turnHome(this.tweens, 0.3);

    if (event.rook) {
      const rook = this.pieces.get(event.rook.from);
      if (rook) {
        this.pieces.delete(event.rook.from);
        this.motion.add(rook);
        // The tower walks its own path after the king has taken its square, so
        // castling reads as two moves rather than one synchronised slide.
        await this.glide(rook, squareToWorld(event.rook.from), squareToWorld(event.rook.to), false);
        if (stale()) return;
        this.motion.delete(rook);
        this.pieces.set(event.rook.to, rook);
        audio.play("place", 0.4);
        this.landOn(rook, event.rook.to, 0.85);
        void rook.turnHome(this.tweens, 0.3);
      }
    }

    if (event.promotion) {
      piece.dispose();
      this.pieces.delete(event.to);
      const view = this.factory.create(event.promotion, event.color, {
        contactShadows: QUALITY_SETTINGS[this.preset].contactShadows,
        idleAnimation: QUALITY_SETTINGS[this.preset].characterAnimations,
        rankBadge: this.rankBadges,
      });
      if (this.tactical) view.setFlat(true);
      view.container.position.copy(to);
      view.container.scale.setScalar(0.01);
      this.scene.add(view.container);
      this.pieces.set(event.to, view);
      this.effects.spawnBurst(to.clone().setY(0.4), FACTION_ACCENT[event.color], 40, { speed: 2.6, life: 0.8 });
      this.effects.spawnFlash(to.clone().setY(0.6), 2.4, 0.4);
      await this.tweens.to({
        duration: 0.6,
        easing: Ease.outBack,
        onUpdate: (t) => view.container.scale.setScalar(Math.max(0.01, t)),
      });
      view.container.scale.setScalar(1);
      this.landOn(view, event.to, 1.3);
    }

    this.board.setHighlight(event.from, "last");
    this.board.setHighlight(event.to, "last");

    if (event.isCheck) {
      audio.play("check", 0.55);
      this.shake.add(0.2);
      if (event.isGameOver && event.san.endsWith("#") && !stale()) await this.kingFinale(event, stale);
    }

    if (
      this.rotateBoard &&
      !this.tactical &&
      this.controller.getSnapshot().mode === "hotseat" &&
      !event.isGameOver
    ) {
      await this.swingCamera();
    }
  }

  /**
   * Both fighters are handed the clips their beat is built on. They are fetched
   * in the background at start-up, but a request dropped during the opening
   * burst would otherwise leave a figure that kills without ever swinging — so
   * a capture asks for them again here, behind a ceiling that keeps a bad
   * network from stopping the game.
   */
  private async armCombat(attacker: PieceView, victim: PieceView): Promise<void> {
    const ready = attacker.hasClip("attack") && (victim.hasClip("death") || !victim.hasAnimations);
    if (ready) return;
    await Promise.race([
      Promise.all([
        this.factory.ensureClip(attacker.color, attacker.kind, "attack"),
        this.factory.ensureClip(victim.color, victim.kind, "death"),
      ]),
      wait(2.4),
    ]);
  }

  /**
   * Moving a figure between two squares. A rigged sculpt turns to face its
   * destination, crosses the distance on its own legs and puts a real footfall
   * down on every step: the walk clip is retimed to the cadence of its rank, so
   * the skeleton and the stride clock that fires the footstep sounds and the
   * grit puffs are the same clock — nothing skates.
   *
   * The knight jumps instead: {@link leap} takes over once the timing is known.
   * Sculpts with no rig (and the low preset, where skeletal animation is off)
   * keep the old smooth slide, but still step audibly so the board is not silent.
   *
   * @param hurry cadence multiplier — above 1 the figure presses forward, which
   *   is what a charge into a standoff needs.
   */
  private async glide(piece: PieceView, from: THREE.Vector3, to: THREE.Vector3, arc: boolean, hurry = 1, ride = true) {
    const settings = QUALITY_SETTINGS[this.preset];
    const distance = from.distanceTo(to);
    const gait = GAITS[piece.kind];
    const clip: "walk" | "run" = arc && piece.hasClip("run") ? "run" : "walk";
    const onFoot =
      !this.tactical && (settings.characterAnimations || !!this.lineup) && piece.hasAnimations && piece.hasClip(clip);

    // Longer moves take more steps rather than a faster slide.
    const tiles = Math.max(0.6, distance / TILE);
    const armored = onFoot && !arc && this.lineup?.[piece.color] === "templars";
    let steps = armored
      ? Math.max(1, Math.round(distance / (piece.displayedHeight * .37)))
      : Math.max(2, Math.round(tiles * gait.stepsPerTile * (arc ? 0.8 : 1)));
    const cadence = gait.cadence * hurry * (arc ? 1.5 : 1);
    const time = onFoot
      ? THREE.MathUtils.clamp(steps / cadence, 0.34, armored ? 1.24 : this.lineup ? 0.95 : 2.4)
      : Math.min(0.72, 0.24 + distance * 0.055) / hurry;
    const trails = settings.captureParticles >= 34 && distance > TILE * 0.6;
    if (arc) return this.leap(piece, from, to, time, onFoot ? clip : null, hurry, trails, ride);
    // A walk that declares its own step length (the dinosaur rook) takes more,
    // shorter steps in the same time, at most 6 a second, so its feet stay planted.
    const own = onFoot ? piece.marchStepLength(clip) : null;
    if (own) steps = Math.max(steps, Math.min(Math.round(distance / own), Math.round(time * 6)));

    // The realised cadence, after the clamp — this is what the legs must match.
    const stepRate = steps / time;
    const height = 0.06;
    let nextTrail = 0.18;
    // A fraction of a step, so the first boot lands just after the push-off
    // instead of on the frame the figure starts to move.
    let nextStep = armored ? 1 : 0.34;

    if (onFoot) {
      // Nobody walks backwards: square up on the destination before setting off.
      await piece.turnTowards(to, this.tweens, Math.min(0.22, 0.5 / cadence));
    }

    const marching = onFoot && piece.startMarch(clip, stepRate);
    // A ground march holds a constant speed through the middle of the move; a
    // slide keeps its eased curve.
    const easing: Easing = marching ? strideEasing(Math.min(0.3, 1.1 / steps)) : Ease.inOutQuart;

    await this.tweens.to({
      duration: time,
      easing,
      onUpdate: (t) => {
        piece.container.position.lerpVectors(from, to, t);
        if (armored && marching) {
          piece.setMarchProgress(t * steps);
        } else piece.container.position.y = from.y + Math.sin(Math.PI * t) * height;
        // Footfalls: the boot itself, plus the grit it lifts off the stone.
        if (steps > 0) {
          const taken = t * steps;
          while (taken >= nextStep && nextStep <= steps) {
            this.footfall(piece, gait, Math.round(nextStep), trails);
            nextStep += 1;
          }
        }
        // A thin wake of dust follows a sliding figure.
        if (trails && !marching && t >= nextTrail && t < 0.88) {
          nextTrail += 0.24;
          this.effects.spawnSmoke(piece.container.position.clone().setY(BOARD_TOP + 0.07), {
            count: 2,
            radius: 0.22,
            scale: 0.3,
            growth: 2.1,
            life: 0.55,
            speed: 0.3,
            rise: 0.1,
            color: 0x9d9078,
            opacity: 0.16,
          });
        }
      },
    });
    piece.container.position.copy(to);
    if (marching) piece.stopMarch(0.2);
  }

  /**
   * The knight's jump, in four beats. It squares up on the landing square,
   * sinks into a crouch with its weight over the lead foot, drives off the
   * back foot and crosses in a single bounding stride: the run clip is pinned
   * to one step spread over the whole flight — quick off the ground, slow
   * through the knee drive at the top, quick again as the front foot reaches —
   * so the legs never paddle in mid-air. The body leans into the take-off,
   * levels at the apex and sits back to meet the ground. The landing itself
   * (squash, dust, boots) is {@link landOn}'s, called by the move.
   *
   * The crouch is paid for out of the flight, so the move costs about what
   * the old leap did.
   *
   * @param time the travel time glide() worked out for this distance.
   * @param clip the stride the legs are posed from; null flies the sculpt
   *   unposed (no rig, the low preset or the tactical view).
   */
  private async leap(
    piece: PieceView,
    from: THREE.Vector3,
    to: THREE.Vector3,
    time: number,
    clip: "walk" | "run" | null,
    hurry: number,
    trails: boolean,
    ride = true,
  ): Promise<void> {
    const gait = GAITS[piece.kind];
    // The Templar knight rides its board move: mounted for the jump, on foot
    // again on its square (templarSteed.ts). Never a charge into a fight.
    if (ride && clip && hurry === 1 && this.lineup?.[piece.color] === "templars" && piece.kind === "n" &&
      this.stable.canRide(piece)) {
      const generation = this.boardGeneration;
      try {
        await this.stable.ride({
          scene: this.scene, tweens: this.tweens, fx: this.effects, hooks: this.poseHooks, rider: piece,
          from, to, floor: BOARD_TOP, dust: trails,
          hoof: (at, volume) => this.sfx("templars/n-hoof", at, { volume }),
          shimmer: (at, phase) => this.sfx(phase === "in" ? "templars/n-mount" : "templars/n-dismount", at, { volume: 0.7 }),
          // A new game, the flat tactical view or teardown ends the ride at once.
          stale: () => this.disposed || this.tactical || generation !== this.boardGeneration,
        });
      } catch (error) {
        console.warn("[scene] knight's ride failed", error);
      }
      piece.container.position.copy(to);
      piece.container.quaternion.identity();
      piece.setSquash(0);
      piece.setAirborne(false);
      this.shake.add(0.05);
      return;
    }
    const height = 0.5 + from.distanceTo(to) * 0.1;
    const crouch = 0.14 / hurry;
    const flight = Math.max(0.3, time - 0.1 / hurry);
    // Where in the stride the feet are furthest apart, in steps. The templar
    // plate stride is keyed half a step off the other rigs.
    const split = this.lineup?.[piece.color] === "templars" ? 0 : 0.5;
    // Horizontal, across the direction of travel: a negative angle about it
    // tips the head forward over the feet.
    const pitchAxis = new THREE.Vector3().subVectors(to, from).setY(0).normalize().cross(new THREE.Vector3(0, 1, 0));
    if (pitchAxis.lengthSq() < 1e-6) pitchAxis.set(1, 0, 0);
    pitchAxis.normalize();
    const pitch = (angle: number) => piece.container.quaternion.setFromAxisAngle(pitchAxis, angle);

    if (clip) await piece.turnTowards(to, this.tweens, 0.16);
    const posed = clip !== null && piece.startMarch(clip, 1);
    if (posed) piece.setMarchProgress(split);

    // Anticipation: the knees give and the shoulders come over the lead foot.
    await this.tweens.to({
      duration: crouch,
      easing: Ease.outCubic,
      onUpdate: (t) => {
        piece.setSquash(0.85 * t);
        pitch(-0.12 * t);
      },
    });

    // Push-off: the back boot scrapes the tile and throws grit behind it.
    piece.flareAura(0.4);
    audio.footstep({ pan: this.stereoPan(from), timbre: this.stepTimbre(piece), volume: gait.volume * 0.8 });
    this.effects.spawnBurst(from.clone().setY(BOARD_TOP + 0.06), 0xc7ac82, trails ? 10 : 5, {
      speed: 1.4,
      life: 0.4,
    });

    let nextTrail = 0.18;
    let airborne = false;
    await this.tweens.to({
      duration: flight,
      easing: Ease.linear,
      onUpdate: (t) => {
        // Ballistic: a near-constant speed over the ground and a true parabola
        // up and down, so the figure hangs at the top and drops into the square.
        const along = 0.88 * t + 0.12 * t * t * (3 - 2 * t);
        piece.container.position.lerpVectors(from, to, along);
        piece.container.position.y = from.y + 4 * t * (1 - t) * height;
        // The contact shadow and team glow are ground discs: they stay behind.
        if (!airborne && t > 0.03) {
          airborne = true;
          piece.setAirborne(true);
        }
        // One step across the flight, lingering on the knee drive at the top.
        if (posed) piece.setMarchProgress(split + t + (0.6 * Math.sin(2 * Math.PI * t)) / (2 * Math.PI));
        // The crouch springs out into a stretch as the feet leave the tile,
        // then the body holds its shape until it lands.
        const spring = Math.min(1, t / 0.1);
        const recover = THREE.MathUtils.smoothstep(t, 0.1, 0.42);
        piece.setSquash(t < 0.1 ? 0.85 - 1.35 * (1 - (1 - spring) ** 3) : -0.5 * (1 - recover));
        // Lean: driving forward off the ground, still carried a little over
        // the apex, sitting back to reach for the landing, square on touch-down.
        if (t < 0.5) {
          const drive = -0.12 - 0.08 * Math.min(1, t / 0.1);
          const level = THREE.MathUtils.smoothstep(t, 0.1, 0.5);
          pitch(drive * (1 - level) - 0.05 * level);
        } else {
          const fall = (t - 0.5) / 0.5;
          pitch(-0.05 * (1 - THREE.MathUtils.smoothstep(fall, 0, 0.6)) + 0.09 * Math.sin(Math.PI * fall ** 1.5));
        }
        // A thin wake of dust under a rider with no legs to pose.
        if (trails && !posed && t >= nextTrail && t < 0.88) {
          nextTrail += 0.2;
          this.effects.spawnSmoke(piece.container.position.clone().setY(BOARD_TOP + 0.07), {
            count: 2,
            radius: 0.22,
            scale: 0.4,
            growth: 2.1,
            life: 0.55,
            speed: 0.3,
            rise: 0.1,
            color: 0x9d9078,
            opacity: 0.24,
          });
        }
      },
    });
    piece.container.position.copy(to);
    piece.container.quaternion.identity();
    piece.setSquash(0);
    piece.setAirborne(false);
    if (posed) piece.stopMarch(0.2);
    this.shake.add(0.05);
    // A charge into a stand-off is not followed by landOn: take the weight here.
    if (hurry > 1) void this.settle(piece, 0.8);
  }

  /** Bare feet for the dinosaurs, whatever plate or finery the rank wears in other armies. */
  private stepTimbre(piece: PieceView): FootstepTimbre {
    return this.lineup?.[piece.color] === "dinosaurs" ? "scuff" : GAITS[piece.kind].timbre;
  }

  /**
   * One boot going down mid-march: the step itself, panned to where the figure
   * is on screen and pitch-jittered so a long march never turns metronomic,
   * plus a small puff of grit lifted exactly where the foot struck.
   */
  private footfall(piece: PieceView, gait: Gait, index: number, dust: boolean): void {
    const at = piece.container.position;
    audio.footstep({
      pan: this.stereoPan(at),
      timbre: this.stepTimbre(piece),
      // Alternating feet are never quite equal, and neither are two steps.
      volume: gait.volume * (index % 2 === 0 ? 1 : 0.93),
      jitter: this.strikeRng.signed(0.08),
    });
    if (!dust) return;
    this.effects.spawnSmoke(at.clone().setY(BOARD_TOP + 0.05), {
      count: 2,
      radius: 0.16,
      scale: 0.24 + gait.volume * 0.12,
      growth: 2.2,
      life: 0.5,
      speed: 0.26,
      rise: 0.08,
      color: 0xa2947c,
      opacity: 0.15,
    });
  }

  /**
   * The arrival beat on a destination square: a dust ring rolls out from under
   * the figure, the tile dips, the team aura flares and the body takes the
   * weight with a short squash that springs back. `weight` scales the whole
   * thing — a knight dropping out of its arc lands harder than a bishop slid
   * across the board, and a victor stepping onto a corpse lands softer still.
   */
  private landOn(piece: PieceView, square: SquareId, weight = 1): void {
    const settings = QUALITY_SETTINGS[this.preset];
    const heavy = piece.kind === "k" || piece.kind === "q" || piece.kind === "r";
    const strength = Math.min(1.6, weight * (heavy ? 1.18 : 0.92));
    const centre = squareToWorld(square, BOARD_TOP + 0.05);

    this.board.land(square, FACTION_ACCENT[piece.color], strength);
    this.woodKnock(piece, centre, strength);
    this.landingSteps(piece, centre, strength);
    piece.flareAura(Math.min(1, 0.8 * strength));
    if (strength > 0.9) this.shake.add(0.035 * strength);

    const grit = Math.max(5, Math.round(settings.captureParticles * 0.2 * strength));
    this.effects.spawnBurst(centre, 0xd9bd8e, grit, { speed: 1.15 * strength, life: 0.45 });
    if (settings.captureParticles >= 34) {
      this.effects.spawnSmoke(centre.clone().setY(BOARD_TOP + 0.08), {
        count: Math.max(2, Math.round(grit * 0.25)),
        radius: 0.42,
        scale: 0.42,
        growth: 2.5,
        life: 0.75,
        speed: 0.6 * strength,
        rise: 0.1,
        color: 0xa2947c,
        opacity: 0.26,
      });
    }

    void this.settle(piece, strength);
  }

  /**
   * The soft wooden tock of a figure meeting the board, panned to the square it
   * lands on. Heavier ranks knock lower and longer; a light touch-down (a victor
   * stepping onto a cleared square) barely registers.
   */
  private woodKnock(piece: PieceView, at: THREE.Vector3, strength: number): void {
    audio.woodTap({
      pan: this.stereoPan(at),
      weight: WOOD_WEIGHT[piece.kind],
      volume: Math.min(1.05, 0.5 + strength * 0.42),
    });
  }

  /**
   * Boots taking the square. Everyone puts one foot down as they arrive; the
   * rider drops out of its leap onto both, a beat apart, which is what makes
   * the landing read as weight rather than a touch-down.
   */
  private landingSteps(piece: PieceView, at: THREE.Vector3, strength: number): void {
    const gait = GAITS[piece.kind];
    const pan = this.stereoPan(at);
    const volume = gait.volume * Math.min(1.4, 0.85 + strength * 0.45);
    const timbre = this.stepTimbre(piece);
    audio.footstep({ pan, timbre, volume });
    if (piece.kind !== "n") return;
    audio.footstep({ pan, timbre, volume: volume * 1.15, delay: 0.07, jitter: -0.09 });
  }

  /** Knees taking the load: a fast compression that springs back out. */
  private async settle(piece: PieceView, strength: number): Promise<void> {
    const depth = Math.min(1, 0.5 + strength * 0.45);
    await this.tweens.to({
      duration: 0.09,
      easing: Ease.outCubic,
      onUpdate: (t) => piece.setSquash(depth * t),
    });
    await this.tweens.to({
      duration: 0.62,
      easing: Ease.outElastic,
      onUpdate: (t) => piece.setSquash(depth * (1 - t)),
    });
    piece.setSquash(0);
  }

  /**
   * The hand-to-hand battle beat: charge, square up, strike, crumble. How hard
   * it hits is read out of {@link STRIKES} for the attacking rank, so the same
   * choreography carries a footsoldier's stab and a royal execution without
   * either one borrowing the other's weight.
   */
  /** Casters, gunners and summoners kill from where they stand; the rest close in. */
  private killsAtRange(piece: PieceView): boolean {
    const army = this.lineup?.[piece.color];
    if (!army) return RANGED_KINDS.includes(piece.kind);
    return army === "wizards" || army === "robots" ||
      (army === "templars" && (piece.kind === "b" || piece.kind === "n")) ||
      (army === "monsters" && piece.kind !== "p" && piece.kind !== "q");
  }

  /** What dinoKills.ts stages a dinosaur capture with; `live` goes false the moment this beat is cut short. */
  private dinoStage(): DinoStage {
    const generation = this.boardGeneration;
    const beat = this.beat;
    return {
      scene: this.scene, tweens: this.tweens, effects: this.effects, shake: this.shake, hooks: this.poseHooks,
      camera: this.camera, particles: QUALITY_SETTINGS[this.preset].captureParticles,
      armyOf: (piece) => this.lineup?.[piece.color],
      live: () => !this.disposed && !this.tactical && generation === this.boardGeneration && this.beat === beat,
      disposed: () => this.disposed,
      glide: (piece, from, to, arc, hurry) => this.glide(piece, from, to, arc, hurry),
      threaten: (target, at, expected) => this.threaten(target, at, expected),
      freeze: (seconds) => this.impact.freeze(seconds),
      bleed: (at, blow, army) => this.blood.hit(at, blow, army, QUALITY_SETTINGS[this.preset].captureParticles),
      slay: (target, blow) => this.slay(target, blow),
      banish: (target, blow) => this.banish(target, blow),
      pan: (at) => this.stereoPan(at),
      ensureClip: async (piece, name) => {
        if (piece.hasClip(name) || !piece.hasAnimations) return;
        await Promise.race([this.factory.ensureClip(piece.color, piece.kind, name), wait(1.2)]);
      },
      fireball: (caster, target) => this.throwFireball(caster, target, { size: 0.34, leader: true }),
    };
  }

  /**
   * `home`: where the attacker finishes. A capture ends on the victim's square
   * (the default, `to`); the checkmate finale's executioner walks back to its own.
   */
  private async playCaptureCinematic(
    attacker: PieceView,
    victim: PieceView,
    from: THREE.Vector3,
    to: THREE.Vector3,
    strikeSquare: SquareId,
    home?: THREE.Vector3,
  ): Promise<void> {
    // Dinosaurs stage their own kills (dinoKills.ts); the finale's king has already fought back.
    if (this.lineup?.[attacker.color] === "dinosaurs")
      return playDinoKill(this.dinoStage(), { attacker, victim, from, to, strikeSquare, home, fightBack: !home });
    const profile = STRIKES[attacker.kind];
    const settings = QUALITY_SETTINGS[this.preset];
    const direction = to.clone().sub(from).normalize();
    const blade = attacker.visual.getObjectByName("BladeTip");
    // Contact reach in rig units, scaled with the actual figure on this board.
    const reach = attacker.kind === "k" ? 0.81 : attacker.kind === "q" ? 0.56 : 0.68;
    // The monster bishop kills at arm's length plus a spear: it stops further off.
    const spears = this.lineup?.[attacker.color] === "monsters" && attacker.kind === "b";
    const clearance = blade ? reach * blade.getWorldScale(new THREE.Vector3()).x : TILE * (spears ? 0.9 : 0.52);
    const standoff = to.clone().addScaledVector(direction, -clearance);
    // En passant kills a pawn on a different square than the one moved to.
    const victimSpot = victim.container.position.clone();
    const blow = victimSpot.clone().sub(standoff).setY(0);
    if (blow.lengthSq() < 1e-6) blow.copy(direction);
    blow.normalize();

    const originalFov = this.camera.fov;
    void this.tweens.to({
      duration: 0.22,
      easing: Ease.outCubic,
      onUpdate: (t) => {
        this.camera.fov = originalFov - profile.zoom * t;
        this.camera.updateProjectionMatrix();
      },
    });

    // Both fighters square up: the attacker charges in, the defender turns to
    // meet its killer so the blow never lands on the back of a head.
    await Promise.all([
      // Pressing forward into the blow: the same march, a quicker cadence.
      this.glide(attacker, from, standoff, attacker.kind === "n", profile.charge),
      victim.turnTowards(standoff, this.tweens, 0.3),
    ]);
    attacker.faceTowards(victimSpot);
    this.threaten(victim, victimSpot, profile.wind + (profile.pillar ? 0.36 : 0) + 0.6);
    // Arrival beat: the march has stopped and the figure is squared up on its
    // target. A held breath here is what makes the blow read as its own action
    // rather than the tail of the walk. The heavier the rank, the longer it
    // stands there before it commits.
    await wait(profile.wind);

    // Sentence before execution: the crown drops a column of light on the
    // condemned and the hall is told what is coming.
    if (profile.pillar) await this.passSentence(victim, victimSpot, profile.pillar, settings.postFx);

    const templarCues = this.lineup?.[attacker.color] === "templars" ? TEMPLAR_MELEE[attacker.kind] : undefined;
    // Strike: the skeletal attack clip when the rig carries one, otherwise a
    // wind-up and lunge driven off the runtime node so the board anchor stays
    // put. Note this asks for the clip itself, not merely for a rig — a figure
    // whose strike failed to download must still visibly attack.
    const strike = attacker.hasClip("attack") ? attacker.playAttack() : null;
    const monstrous = this.lineup?.[attacker.color] === "monsters";
    if (monstrous && (attacker.kind === "p" || attacker.kind === "q")) this.sfx(`monsters/${attacker.kind}-cry`, standoff);
    if (monstrous && attacker.kind === "p") this.monsterSfx("p")("heave", standoff, strike?.duration ? strike.impact : 0.3);
    // The Templar crown's judgment: a sword drops out of the sky and lands with the king's blow.
    if (this.lineup?.[attacker.color] === "templars" && attacker.kind === "k") {
      this.sfx("templars/k-fall", victimSpot, { duration: Math.max(0.32, strike?.duration ? strike.impact : 0.45) });
      void fallingSword(this.scene, this.tweens, this.effects, victimSpot.clone().setY(BOARD_TOP),
        attacker.color === "w", strike?.duration ? strike.impact : 0.45).catch(() => undefined);
    }
    // The monster bishop's hands turn to horn and spear the victim on the blow.
    if (spears) {
      const chest = new THREE.Vector3();
      void handSpears(this.scene, this.tweens, this.effects, {
        figure: attacker.visual,
        target: () => victim.runtime.getWorldPosition(chest).setY(chest.y + 0.58),
        impact: strike && strike.duration > 0 ? strike.impact : 0.31 + profile.heft * 0.14,
        hooks: this.poseHooks,
      }).catch(() => undefined);
    }
    // The monster queen's impalement: spikes burst out of the victim's tile, the spine landing on the blow.
    if (this.lineup?.[attacker.color] === "monsters" && attacker.kind === "q") {
      const contact = strike && strike.duration > 0 ? strike.impact : 0.31 + profile.heft * 0.14;
      void floorSpikes(this.scene, this.tweens, this.effects, victimSpot.clone().setY(BOARD_TOP),
        { pierceAt: contact, glow: armies.monsters.flame, onSound: this.monsterSfx("q") }).catch(() => undefined);
    }

    // The earlier blows of a double strike (combatMotion: the Templar pawn's two
    // cuts, the queen's two stabs); the last one, strike.impact, is the kill.
    const early = strike?.duration ? strike.hits?.filter((h) => h < strike.impact) ?? [] : [];
    if (blade && strike?.duration) for (const at of [...early, strike.impact]) void bladeTrail(this.scene,this.tweens,blade,at,attacker.kind==="q");
    // The assassin's dagger runs with venom as she draws back to strike.
    const venomous = this.lineup?.[attacker.color] === "templars" && attacker.kind === "q";
    if (venomous && strike?.duration) this.sfx("templars/q-drip", standoff, { duration: strike.impact, volume: 0.8 });
    if (venomous && blade && strike?.duration) void venomDrip(this.scene, this.tweens, this.effects, blade, strike.impact).catch(() => undefined);
    // The monster queen swings nothing: her horns are heard coming up instead.
    if ((profile.swing > 0 || blade) && !(monstrous && attacker.kind === "q")) {
      // The weapon is heard coming round just before it arrives.
      const lead = strike && strike.duration > 0 ? Math.max(0, strike.impact - 0.18) : 0.05;
      const swing = templarCues?.swing;
      if (swing) {
        for (const at of [...early, strike?.duration ? strike.impact : 0.1]) {
          this.sfx(swing.cue, standoff, { duration: Math.min(swing.length, at), delay: Math.max(0, at - swing.length), volume: early.includes(at) ? 0.8 : 1 });
        }
      } else audio.bladeWhoosh({
        pan: this.stereoPan(standoff),
        volume: profile.swing || 0.56,
        weight: profile.heft,
        delay: lead,
      });
      if (!swing) for (const at of early) audio.bladeWhoosh({ pan: this.stereoPan(standoff), volume: (profile.swing || 0.56) * 0.8, weight: profile.heft, delay: Math.max(0, at - 0.18) });
    }
    // Use the same clock as the mixer so a slow frame cannot move impact ahead of the blade.
    if (strike && strike.duration > 0) {
      if (blade) {
        let elapsed = 0;
        for (const at of early) {
          await this.tweens.to({duration:at - elapsed,onUpdate:()=>{}});
          elapsed = at;
          this.woundingBlow(victim, victimSpot, attacker.kind === "q");
          if (templarCues) this.sfx(templarCues.hit, victimSpot, { weight: 0.3, volume: 0.6 });
        }
        await this.tweens.to({duration:strike.impact - elapsed,onUpdate:()=>{}});
      }
      else await wait(strike.impact);
    }
    else await this.lunge(attacker, direction, profile.heft);

    const impact = victimSpot.clone().setY(0.55);
    const poison = this.lineup?.[attacker.color] === "templars" && attacker.kind === "q";
    const power = poison ? 0.75 : profile.power;
    if (templarCues) this.sfx(templarCues.hit, victimSpot, { weight: 0.8 });
    audio.play("capture", Math.min(1, 0.85 * power) * (templarCues ? 0.5 : 1));
    // The board itself is capped: past a point the tiles stop reading as stone.
    if (poison) this.board.impact(strikeSquare, 0x82ce34, 0.62);
    else this.strikeImpact(strikeSquare, Math.min(1.5, power));
    if (!poison) this.effects.spawnFlash(impact, Math.min(4.4, 2.2 * power), 0.24);
    const army = this.lineup?.[attacker.color];
    if (poison) {
      if (!blade) void spawnSlash(this.scene,this.tweens,impact,{color:0xafff53,tilt:-0.68,size:0.91,life:0.32});
      void poisonCut(this.scene,this.tweens,this.effects,impact);
      this.sfx("templars/q-venom", victimSpot, { duration: 2.6, delay: 0.05, volume: 0.8 });
      toxicPool(this.scene, this.tweens, this.effects, victimSpot.clone().setY(BOARD_TOP));
    } else if (army === "monsters" || army === "templars") {
      const color = armies[army].flame;
      // The monster pawn heaves the stone itself up and over.
      if (army === "monsters" && attacker.kind === "p") flippedSlab(this.scene, this.tweens, this.effects, victimSpot.clone().setY(BOARD_TOP), blow, this.monsterSfx("p"));
      if (army === "monsters" || (army === "templars" && attacker.kind === "r")) {
        void spawnGroundWave(this.scene, this.tweens, victimSpot, {color, radius: 1.35, height: BOARD_TOP+.04, echo:true});
      } else if (!blade) {
        void spawnSlash(this.scene, this.tweens, impact, {color, tilt:.72, size:.75});
      }
    }
    this.effects.spawnBurst(impact, poison ? 0x91d737 : army ? armies[army].flame : 0xffc978, Math.round(settings.captureParticles * power), {
      speed: 3.4 * (0.9 + power * 0.1),
      life: 0.75,
    });
    this.shake.add(Math.min(1, 0.55 * power));
    this.detonate(attacker, victim, impact, blow, strikeSquare, power, !poison);
    // The Templar rook's left hook: the hammer comes round flat and the body
    // is thrown off to the side the blow was travelling.
    const hook = army === "templars" && attacker.kind === "r";
    if (hook) {
      blow.addScaledVector(new THREE.Vector3().crossVectors(blow, new THREE.Vector3(0, 1, 0)), 0.85).normalize();
      this.effects.spawnFlash(impact, 3.4, 0.2);
      this.effects.spawnBurst(impact.clone().addScaledVector(blow, 0.12), 0xffd59a, 30, {
        speed: 4.6, life: 0.45, radius: 0.1, size: 0.07, gravity: 3,
      });
      this.shake.add(0.5);
    }

    // Steel: the cut hangs in the air for a couple of frames after the blade.
    if (profile.slash && !poison && !blade && !spears) {
      void spawnSlash(this.scene, this.tweens, impact, {
        color: profile.slash.color,
        size: profile.slash.size,
        tilt: -0.55 - this.strikeRng.next() * 0.35,
      });
    }

    // Weight: a blow that carries into the floor sends a wave across the stone.
    if (profile.wave) {
      audio.groundSlam({ pan: this.stereoPan(victimSpot), volume: Math.min(0.45, power * 0.27) });
      void spawnGroundWave(this.scene, this.tweens, victimSpot, {
        color: profile.wave.color,
        radius: profile.wave.radius,
        height: BOARD_TOP + 0.03,
        echo: profile.aftershock > 0.2,
      });
      this.effects.spawnSmoke(victimSpot.clone().setY(BOARD_TOP + 0.14), {
        count: Math.max(4, Math.round(settings.captureParticles * 0.3)),
        radius: 0.5,
        scale: 0.8,
        growth: 3.2,
        life: 1.2,
        speed: 2.4,
        rise: 0.1,
        color: 0x9c8f7d,
        opacity: 0.5,
      });
    }

    // A charge does not stop where it strikes: dust keeps going past the body.
    if (profile.wake) {
      this.effects.spawnSmoke(standoff.clone().setY(BOARD_TOP + 0.12), {
        count: Math.max(3, Math.round(settings.captureParticles * 0.2)),
        radius: 0.34,
        scale: 0.6,
        growth: 2.8,
        life: 0.9,
        speed: 0.8,
        rise: 0.15,
        color: 0xa5977f,
        opacity: 0.4,
        drift: direction.clone().multiplyScalar(2.1),
      });
    }

    // Hitstop: on a heavy blow the whole beat holds for a frame or two on
    // contact, which is what makes the hit feel like it connected with mass.
    if (profile.hold > 0) await wait(profile.hold + (hook ? 0.09 : 0));

    if (!strike || strike.duration === 0) this.recover(attacker, direction, profile.heft);

    // The hall answers a beat later.
    if (!poison && profile.aftershock > 0) void this.aftershock(strikeSquare, profile.aftershock);

    // Poisoned, the defender chokes and shudders before it drops.
    if (poison) await venomThroes(this.tweens, this.effects, victim.container, victimSpot, this.spellLights.acquire(0x8ee62c, 1.6));

    // The defender goes down while the attacker finishes following through.
    const recovery = strike ? Math.min(0.45, Math.max(0, strike.duration - strike.impact)) : 0.18;
    const wizardFall = this.lineup?.[victim.color] === "wizards" && !this.tactical && victim.hasAnimations;
    // The attacker can recover during the portal opening. Waiting for the
    // weapon here would delay the first heave differently for each attacker.
    const fall = this.slay(victim, blow);
    if (wizardFall) await fall;
    else await Promise.all([fall, wait(recovery)]);

    void this.tweens.to({
      duration: 0.45,
      easing: Ease.outCubic,
      onUpdate: (t) => {
        this.camera.fov = originalFov - profile.zoom * (1 - t);
        this.camera.updateProjectionMatrix();
      },
    });

    // Give the collapse space. The last stride can overlap the fading embers.
    // A Templar's death (skeleton to dust, templarDust.ts) plays out in full first.
    const fallen = this.lineup?.[victim.color] === "templars" && !this.tactical && victim.hasAnimations ? this.banish(victim, blow) : null;
    if (fallen) await fallen;
    const advance = async () => {
      if (!fallen && this.lineup?.[victim.color] && !this.tactical && victim.hasAnimations)
        await wait(wizardFall ? 1.37 : .82);
      if (!this.disposed && attacker.container.parent)
        await this.glide(attacker, standoff, home ?? to, false, 1.5);
    };
    await Promise.all([fallen ?? this.banish(victim, blow), advance()]);
    audio.play("place", 0.5);
  }

  /**
   * The crown's prerogative: before the blow, a column of light is dropped on
   * the condemned, a bell is rung over it, and motes are drawn up off the stone
   * around its feet. Nothing else on the board is allowed this beat.
   */
  private async passSentence(
    victim: PieceView,
    at: THREE.Vector3,
    pillar: { radius: number; color: number },
    withLight: boolean,
  ): Promise<void> {
    const settings = QUALITY_SETTINGS[this.preset];
    audio.judgementToll({ pan: this.stereoPan(at), volume: 0.95 });
    void spawnPillar(this.scene, this.tweens, at, {
      color: pillar.color,
      radius: pillar.radius,
      height: 5.6,
      floor: BOARD_TOP,
      hold: 0.46,
      light: withLight ? this.spellLights.acquire(pillar.color, 5.2) : null,
    });
    // Light pulling the dust up off the floor around the condemned.
    this.effects.spawnBurst(at.clone().setY(BOARD_TOP + 0.1), 0xffe6b4, Math.round(settings.captureParticles * 0.4), {
      speed: 0.5,
      life: 1,
      gravity: -1.6,
      radius: pillar.radius * 0.9,
      size: 0.08,
      growth: 0.4,
      drag: 1.4,
      rise: 0.7,
    });
    victim.flareAura(0.8);
    await wait(0.36);
  }

  /**
   * The stone still moving after a heavy blow: a second, softer kick through the
   * tiles and a low cloud of grit rolling off the square.
   */
  private async aftershock(square: SquareId, strength: number): Promise<void> {
    await wait(0.18);
    const settings = QUALITY_SETTINGS[this.preset];
    this.shake.add(strength);
    this.board.impact(square, 0xffa457, strength * 0.7);
    const ground = squareToWorld(square, BOARD_TOP + 0.06);
    this.effects.spawnBurst(ground, 0xd8b285, Math.round(settings.captureParticles * 0.3), {
      speed: 1.4,
      life: 0.9,
      gravity: 2.2,
      radius: 0.55,
    });
  }

  private async playSpellCinematic(
    attacker: PieceView,
    victim: PieceView,
    from: THREE.Vector3,
    to: THREE.Vector3,
    strikeSquare: SquareId,
    home?: THREE.Vector3,
  ): Promise<void> {
    // En passant aside, the victim stands on the destination square; either way
    // the fire flies at the body, and the blast throws it away from the caster.
    const victimSpot = victim.container.position.clone();
    const blow = victimSpot.clone().sub(from).setY(0);
    if (blow.lengthSq() < 1e-6) blow.copy(to.clone().sub(from).setY(0));
    if (blow.lengthSq() < 1e-6) blow.set(0, 0, 1);
    blow.normalize();

    const spell = spellProfile(attacker.kind);
    const originalFov = this.camera.fov;
    void this.tweens.to({
      duration: 0.28,
      easing: Ease.outCubic,
      onUpdate: (t) => {
        this.camera.fov = originalFov - spell.zoom * t;
        this.camera.updateProjectionMatrix();
      },
    });

    // The caster levels its staff; the target sees what is coming for it.
    await Promise.all([
      attacker.turnTowards(victimSpot, this.tweens, 0.34),
      victim.turnTowards(from, this.tweens, 0.32),
    ]);
    attacker.faceTowards(victimSpot);
    this.threaten(victim, victimSpot, 1.8);

    // The strike clip doubles as the incantation: fire builds at the crystal
    // right up to the frame the clip would have landed its blow. The sorceress
    // holds hers longer, and holds far more of it.
    const cast = attacker.hasClip("attack") ? attacker.playAttack() : null;
    const gather = (cast && cast.duration > 0 ? Math.max(0.34, cast.impact) : 0.55) + spell.gather;
    // No cast clip on this rig: the body does the casting instead of the
    // skeleton — it leans back over the fire it is gathering.
    const byHand = !cast || cast.duration <= 0;
    const army = this.lineup?.[attacker.color];
    // The monster rook hurls a boulder; it paces itself off the heave (boulderThrow).
    const hurler = army === "monsters" && attacker.kind === "r";
    // The rest of the monster court summons on its clip's own beat (summonClips):
    // spikes from the sky, vines from the earth, two spiked walls clapped shut.
    const spiker = army === "monsters" && attacker.kind === "n";
    const druid = army === "monsters" && attacker.kind === "b";
    const crusher = army === "monsters" && attacker.kind === "k";
    const summoner = hurler || spiker || druid || crusher;
    const machine = army === "robots";
    // The robot knight throws knives on its clip's own beat (robotKnives).
    const knifer = machine && attacker.kind === "n";
    const activeBeat = this.beat;
    if (byHand && !summoner && !machine) void this.castWind(attacker, gather);
    const enchanted = army === "wizards";
    const archer = army === "templars" && attacker.kind === "b";
    const spear = army === "templars" && attacker.kind === "n"
      ? attacker.visual.getObjectByName("WarSpear") as THREE.Mesh | undefined : undefined;
    // No gather for the knives: they leave the fists on the clip's releases.
    if (knifer) this.sfx("robots/n-ready", from, { duration: 0.24 });
    else if (machine) {
      const ready$ = attacker.kind === "n" ? null : attacker.kind === "b" ? "robots/b-charge" as const : `robots/${attacker.kind}-ready` as const;
      if (ready$) this.sfx(ready$, from, { duration: cast?.impact || 0.3 });
      let ready = false;
      await this.tweens.to({duration:cast?.impact || 0.3, onUpdate:t => {ready = t >= 1;}});
      if (!ready || this.beat !== activeBeat || victim.isSlain) return;
    // No gather: the rock, spikes, vines and walls come on the clip's own beat, under the summoner's roar.
    } else if (summoner) this.sfx(`monsters/${attacker.kind as "n" | "b" | "r" | "k"}-cry`, from);
    else if (spear) await wait(cast?.impact ?? 0.42);
    else if (archer) {
      this.sfx("templars/b-draw", from, { duration: gather, volume: 0.8 });
      await wait(gather);
    }
    // Static gathers on the knight's tome until the bolt (0.16 s into lightningStrike).
    if (enchanted && attacker.kind === "n") this.sfx("wizards/n-static", from, { duration: (cast?.duration ? cast.impact : gather) + 0.16 });
    // The kneeling king prays rather than gathers; the knight calls lightning without a purple orb.
    else if (enchanted && (attacker.kind === "k" || attacker.kind === "n" || attacker.kind === "p")) await wait(cast?.duration ? cast.impact : gather);
    else await this.gatherSpell(attacker, enchanted && cast?.duration ? cast.impact : gather, spell.orb);
    // ...and throws itself after the bolt as it leaves the staff.
    if (byHand && !summoner && !machine) this.castRelease(attacker, blow);

    const impact = victimSpot.clone().setY(0.62);
    const shower = enchanted && attacker.kind === "b";
    const flower = enchanted && attacker.kind === "q";
    const holy = enchanted && attacker.kind === "k";
    const crimson = enchanted && attacker.kind === "n";
    const stomp = enchanted && attacker.kind === "p";
    const rocks = enchanted && attacker.kind === "r";
    const prime = async () => {
      if (this.beat !== activeBeat || victim.isSlain) return false;
      const duration=.47+.08*spell.blast;
      if (flower) this.sfx("wizards/q-shut", impact, { duration });
      // The meteors' own fall covers the charge.
      else if (!shower) audio.spellCharge({pan:this.stereoPan(impact),duration,volume:.38});
      const ready = await windUpBlast(this.scene,this.tweens,impact,this.palette(attacker.color),spell.blast);
      return ready && this.beat === activeBeat && !victim.isSlain;
    };
    if (hurler) {
      // Heaved overhead and hurled in a lob; the victim dies as the rock lands.
      const heave = cast?.duration ?? 0;
      const hit = await boulderThrow({ scene: this.scene, tweens: this.tweens, fx: this.effects, hooks: this.poseHooks,
        figure: attacker.visual, root: attacker.container.position.clone().setY(BOARD_TOP), target: impact,
        floor: BOARD_TOP, clip: heave, particles: QUALITY_SETTINGS[this.preset].captureParticles, onSound: this.monsterSfx("r") });
      if (!hit || this.beat !== activeBeat || victim.isSlain) return;
      this.board.impact(strikeSquare, 0x9a8466, 1);
      audio.play("capture", 0.85);
      audio.groundSlam({ pan: this.stereoPan(impact), volume: 0.4 });
      void spawnGroundWave(this.scene, this.tweens, victimSpot, { color: 0xb8a58a, radius: 1.3, height: BOARD_TOP + 0.03 });
      this.shake.add(0.4);
    } else if (spiker || druid || crusher) {
      const particles = QUALITY_SETTINGS[this.preset].captureParticles;
      const ground = victimSpot.clone().setY(BOARD_TOP);
      const onImpact = (strength: number) => this.shake.add(strength);
      const fluid = fluidFor(this.lineup?.[victim.color]);
      const gore = fluid === "oil" ? 0x1d1b18 : fluid === "ichor" ? 0x5f7d1c : 0x7a0c0c;
      const royal = victim.kind === "k" || victim.kind === "q";
      // When the clip lands its call: the haul, the yank, the clap.
      const call = cast?.duration ? cast.impact : 0.6;
      let hit: boolean;
      if (spiker) {
        // The sky comes down on the square (fallingSpikes).
        hit = await fallingSpikes({ scene: this.scene, tweens: this.tweens, fx: this.effects, ground, impactAt: call,
          hold: royal ? 1.15 : 0.9, particles, onImpact, onSound: this.monsterSfx("n") });
      } else if (druid) {
        // The roots come up out of the earth and drag it under (rootVines).
        const burst = cast?.duration ? cast.duration * VINE_CALL.burst : 0.5;
        hit = await rootVines({ scene: this.scene, tweens: this.tweens, fx: this.effects, ground, burstAt: burst,
          hold: royal ? 1.3 : 1, particles, onImpact, onSound: this.monsterSfx("b") });
      } else {
        // Two spiked walls burst up either side and slam shut (spikeWalls).
        hit = await spikeWalls({ scene: this.scene, tweens: this.tweens, fx: this.effects, ground, across: blow,
          slamAt: call, hold: royal ? 0.95 : 0.7, gore, particles, onImpact, onSound: this.monsterSfx("k") });
      }
      if (!hit || this.beat !== activeBeat || victim.isSlain) return;
      this.board.impact(strikeSquare, druid ? 0x6e5a34 : 0x9a8466, crusher ? 1.3 : 1);
      audio.play("capture", crusher ? 0.95 : 0.85);
      audio.groundSlam({ pan: this.stereoPan(impact), volume: crusher ? 0.35 : 0.28 });
      if (!druid) this.effects.spawnBurst(impact, gore, Math.round(particles * 0.4), { speed: 2.2, life: 0.55, radius: 0.1, gravity: 7, size: 0.05 });
      if (crusher) void spawnGroundWave(this.scene, this.tweens, victimSpot, { color: 0xb8a58a, radius: 1.6, height: BOARD_TOP + 0.03 });
    } else if (spear) {
      // Run through the chest and left in the body; it bleeds out of the back (spearImpale).
      const hit = await spearImpale({ scene: this.scene, tweens: this.tweens, fx: this.effects, held: spear, victim,
        floor: BOARD_TOP, fluid: fluidFor(this.lineup?.[victim.color]), particles: QUALITY_SETTINGS[this.preset].captureParticles,
        onThrow: (at, seconds) => this.sfx("templars/n-throw", at, { duration: seconds }) });
      if (!hit || this.beat !== activeBeat || victim.isSlain) return;
      this.strikeImpact(strikeSquare, 1.32);
      this.sfx("templars/n-hit", impact, { weight: 0.7 });
      audio.play("capture", 0.6);
    } else if (archer) {
      // A volley of fire arrows; the lofted first one lands last, in the chest (arrowVolley).
      const fluid = fluidFor(this.lineup?.[victim.color]);
      const hit = await arrowVolley({ scene: this.scene, tweens: this.tweens, fx: this.effects,
        source: attacker.castOrigin(), target: impact, floor: BOARD_TOP, body: victim.container,
        gore: fluid === "oil" ? 0x14110d : fluid === "ichor" ? 0x3c4f10 : undefined,
        onLoose: (at, i, seconds) => {
          this.sfx("templars/b-loose", at);
          if (!i) this.sfx("templars/b-flight", at, { duration: seconds });
        },
        onHit: (at, kind) => this.sfx(kind === "floor" ? "templars/b-stone" : "templars/b-flesh", at) });
      if (!hit || this.beat !== activeBeat || victim.isSlain) return;
      this.strikeImpact(strikeSquare,0.84);
      audio.play("capture",0.5);
      this.sfx("templars/b-hit", impact);
      this.sfx("templars/b-burn", impact, { duration: 2.1, volume: 0.7 });
      this.effects.spawnFlash(impact,1.4,0.17);
      this.effects.spawnBurst(impact,0xff7614,22,{speed:2.2,life:0.44,radius:0.15});
      this.effects.spawnSmoke(impact,{count:4,scale:0.28,rise:0.6,life:0.6,color:0x793813});
    } else if (holy) {
      this.sfx("wizards/k-light", impact, { duration: 0.95 });
      if (!await holyLight(this.scene, this.tweens, this.effects, victimSpot.clone().setY(BOARD_TOP),
        (at) => this.sfx("wizards/k-touch", at))) return;
      this.sfx("wizards/k-hit", impact, { weight: 0.6 });
    } else if (rocks) {
      this.sfx("wizards/r-fall", impact, { duration: 0.92 });
      await rockfall(this.scene, this.tweens, this.effects, victimSpot.clone().setY(BOARD_TOP + 0.45), blow,
        (at, size, last) => this.sfx(last ? "wizards/r-crush" : "wizards/r-land", at, { weight: size }));
      audio.groundSlam({ pan: this.stereoPan(impact), volume: 0.3 });
    } else if (stomp) {
      // The staff comes down on the stone, and the fire leaves its head.
      const butt = attacker.castOrigin().setY(BOARD_TOP + 0.02);
      this.sfx("wizards/p-stomp", butt);
      audio.groundSlam({ pan: this.stereoPan(butt), volume: 0.3 });
      void spawnGroundWave(this.scene, this.tweens, butt, { color: 0xffa043, radius: 0.9, height: BOARD_TOP + 0.03 });
      this.effects.spawnSmoke(butt, { count: 5, radius: 0.18, scale: 0.3, growth: 2.4, life: 0.8, speed: 1.2, rise: 0.12, color: 0x9c8f7d, opacity: 0.45 });
      this.effects.spawnBurst(butt.clone().setY(BOARD_TOP + 0.08), 0xffb35a, 14, { speed: 1.8, life: 0.4, radius: 0.08, gravity: 3 });
      this.shake.add(0.25);
      await this.throwFireball(attacker, impact, { size: 0.5, look: SPELL_LOOK.b });
    } else if (crimson) {
      // The knight lifts his tome and calls the lightning down (wizardLightning).
      const struck = await lightningStrike({ scene: this.scene, tweens: this.tweens, fx: this.effects,
        light: this.spellLights.acquire(attacker.color === "w" ? 0xa8d2ff : 0xbcaaff, 7), eye: this.camera.position,
        tome: () => tomePoint(attacker.visual) ?? attacker.castOrigin(), ground: victimSpot.clone().setY(BOARD_TOP),
        body: impact, white: attacker.color === "w",
        onStroke: (i, peak) => this.sfx(i ? "wizards/n-again" : "wizards/n-strike", impact, { weight: i ? 0.5 : 0.6, volume: i ? peak : 1 }) });
      if (!struck) return;
    } else if (shower) {
      // Finish charging as the last stone hits, including under time dilation.
      let charging: Promise<boolean> | undefined;
      const flight = meteorShower(this.scene, this.tweens, this.effects, impact, blow, {
        onFall: (at, seconds) => this.sfx("wizards/b-fall", at, { duration: seconds, volume: 0.8 }),
        onHit: (at, last) => this.sfx("wizards/b-hit", at, { weight: last ? 0.7 : 0.35, volume: last ? 1 : 0.7 }),
      });
      await this.tweens.to({
        duration: METEOR_DURATION - (0.47 + 0.08 * spell.blast),
        onUpdate: t => { if (t >= 1) charging = prime(); },
      });
      if (!await flight || !charging || !await charging || this.beat !== activeBeat || victim.isSlain) return;
    } else if (flower) {
      this.sfx("wizards/q-grow", impact, { duration: BLOOM_OPEN });
      if (!await wizardBloom(this.scene, this.tweens, this.effects, impact, attacker.color === "w",prime)) return;
      this.sfx("wizards/q-blast", impact, { weight: 0.65 });
    } else if (knifer) {
      // Four knives, hand over hand; the last one takes the square.
      const hit = await robotKnives(this.scene,this.tweens,this.effects,attacker.visual,
        attacker.castOrigin(),impact,() => undefined,{
          clip: cast?.duration,
          onDraw: at => this.sfx("robots/n-draw", at),
          onRelease: at => this.sfx("robots/n-throw", at, { duration: 0.22 }),
          onHit: (at,_,killing) => {
            if (killing) return;
            this.sfx("robots/n-hit", at);
            this.shake.add(0.07);
          },
        });
      if (!hit || this.beat !== activeBeat || victim.isSlain) return;
      this.board.impact(strikeSquare,0x8adcff,0.95);
      this.robotKill("n",impact,victimSpot,blow);
    } else if (machine && attacker.kind !== "n") {
      const rank = attacker.kind;
      const hit = await robotVolley(this.scene,this.tweens,this.effects,rank,attacker.visual,
        attacker.castOrigin(),impact,at => {
          if (rank === "p") this.sfx("robots/p-shot", at);
          else if (rank === "r") this.sfx("robots/r-launch", at, { duration: 0.644 });
          else if (rank === "b") this.sfx("robots/b-beam", at, { duration: 0.53 });
          else if (rank === "q") this.sfx("robots/q-fall", at, { duration: 0.84 });
          else this.sfx("robots/k-lance", at, { duration: 0.94 });
        }, { onHit: (at) => this.sfx(rank === "p" ? "robots/p-hit" : "robots/r-hit", at) });
      if (!hit || this.beat !== activeBeat || victim.isSlain) return;
      const nuclear = rank === "q", heavy = nuclear || rank === "k";
      this.board.impact(strikeSquare,nuclear || rank === "r" ? 0xff913a : 0x8adcff,heavy ? 1.3 : rank === "r" ? 1.15 : 0.95);
      this.robotKill(rank,impact,victimSpot,blow);
      if (nuclear) {
        this.sfx("robots/q-cloud", victimSpot, { duration: 1.35 });
        void atomicCloud(this.scene,this.tweens,victimSpot.clone().setY(BOARD_TOP));
        void spawnGroundWave(this.scene,this.tweens,victimSpot,{color:0xffb05a,radius:2.25,height:BOARD_TOP+0.03,echo:true});
      }
    } else if (spell.bolts > 1) {
      // A volley: leaders go first and break on the body, the killing bolt lands
      // behind them and is the one that takes the square.
      const leaders: Promise<void>[] = [];
      for (let i = 0; i < spell.bolts - 1; i += 1) {
        leaders.push(this.throwFireball(attacker, impact, { size: 0.34, delay: i * 0.11, leader: true }));
      }
      await wait(0.18);
      await this.throwFireball(attacker, impact, { size: 0.64 });
      await Promise.all(leaders);
    } else {
      await this.throwFireball(attacker, impact);
    }
    if (rocks) {
      if (this.beat !== activeBeat || victim.isSlain) return;
      this.strikeImpact(strikeSquare, 1.3);
      audio.play("capture", 0.85);
      void spawnGroundWave(this.scene, this.tweens, victimSpot, { color: 0xb8a58a, radius: 1.6, height: BOARD_TOP + 0.03 });
      this.shake.add(0.6);
    } else if (stomp) {
      if (this.beat !== activeBeat || victim.isSlain) return;
      this.strikeImpact(strikeSquare, 1);
      audio.play("capture", 0.8);
      // Kept small: the fireball's own splash (fireballFx) carries the impact.
      this.effects.spawnFlash(impact, 1.5, 0.18);
      this.effects.spawnBurst(impact, 0xff7a24, 30, { speed: 3, life: 0.55, radius: 0.15, size: 0.08 });
      this.effects.spawnSmoke(impact, { count: 6, scale: 0.3, growth: 2, life: 1, rise: 0.6, radius: 0.2, color: 0x5a3622, opacity: 0.55 });
      this.shake.add(0.35);
    } else if (holy || crimson) {
      if (this.beat !== activeBeat || victim.isSlain) return;
      if (holy) this.strikeImpact(strikeSquare, 1.2);
      else this.board.impact(strikeSquare, attacker.color === "w" ? 0x8cc6ff : 0xae9cff, 0.9);
      audio.play("capture", holy ? 0.85 : 0.75);
      this.shake.add(holy ? 0.5 : 0.3);
    } else if (!archer && !spear && !summoner && !machine) {
      if (!flower && !shower && !await prime()) return;
      this.spellBurst(attacker.color,impact,strikeSquare,spell.blast,spell.ring || 1.45,flower || shower ? 0.3 : 1);
    }
    // Every branch above returns early unless its blow has just landed.
    this.detonate(attacker, victim, impact, blow, strikeSquare, spear ? 1.55 : summoner ? 1.2 : Math.max(1, spell.blast),
      !(spiker || druid || crusher));

    // Dead before the caster has taken a single step. Pinned by spikes, held
    // by vines or caught between the walls, the body is barely knocked back.
    await this.slay(victim, spiker || druid || crusher ? blow.clone().multiplyScalar(0.25) : blow);

    void this.tweens.to({
      duration: 0.45,
      easing: Ease.outCubic,
      onUpdate: (t) => {
        this.camera.fov = originalFov - spell.zoom * (1 - t);
        this.camera.updateProjectionMatrix();
      },
    });

    // The body is cleared off the board, and only then is the square walked to.
    // The vines drag theirs down into the earth.
    if (druid && !this.lineup) await this.swallow(victim);
    else await this.banish(victim, blow);
    if (cast) attacker.playIdle(0.2);
    // A caster that never left its square (the checkmate finale) stays put.
    if (!home || home.distanceToSquared(from) > 1e-6) await this.glide(attacker, from, home ?? to, false, 1.15);
    audio.play("place", 0.5);
  }

  /** Caster with no clip: the shoulders go back over the gathering fire. */
  private async castWind(attacker: PieceView, duration: number): Promise<void> {
    await this.tweens.to({
      duration: Math.max(0.14, duration * 0.85),
      easing: Ease.outCubic,
      onUpdate: (t) => attacker.setStrikeTilt(-0.22 * t),
    });
  }

  /** The release: the staff comes down and the body follows the bolt out. */
  private castRelease(attacker: PieceView, direction: THREE.Vector3): void {
    const reach = TILE * 0.2;
    const push = (offset: number, tilt: number) => {
      attacker.runtime.position.x = direction.x * offset;
      attacker.runtime.position.z = direction.z * offset;
      attacker.setStrikeTilt(tilt);
    };
    void (async () => {
      await this.tweens.to({
        duration: 0.14,
        easing: Ease.outQuint,
        onUpdate: (t) => push(reach * t, THREE.MathUtils.lerp(-0.22, 0.26, t)),
      });
      await this.tweens.to({
        duration: 0.38,
        easing: Ease.outCubic,
        onUpdate: (t) => push(reach * (1 - t), 0.26 * (1 - t)),
      });
      push(0, 0);
    })();
  }

  /**
   * The wind-up: a ball of fire drawn together at the head of the staff, fed by
   * embers pulled in out of the air around it, over a rising charge in the mix.
   * The fire is repositioned every frame from the prop's own casting point, so
   * it stays in the crystal however the casting arm swings.
   */
  private async gatherSpell(attacker: PieceView, duration: number, size: number): Promise<void> {

    const look = this.palette(attacker.color);
    const orb = new SpellOrb(look, size, this.spellLights.acquire(look.light, 4.6));
    orb.group.position.copy(attacker.castOrigin());
    this.scene.add(orb.group);

    audio.spellCharge({ pan: this.stereoPan(orb.group.position), duration, volume: size * 2 });
    attacker.flareAura(Math.min(1.2, size * 1.4));

    const sparks = new SpellSparks(this.scene, look);
    try {
      await this.tweens.to({
        duration,
        easing: Ease.linear,
        onUpdate: (t) => {
          const at = attacker.castOrigin();
          orb.group.position.copy(at);
          sparks.update(at,t,true,size*2);
          orb.setIntensity(0.12 + 1.06*THREE.MathUtils.smoothstep(t,0,0.88));
          orb.animate(this.elapsed);
        },
      });
    } finally {
      sparks.dispose();
      orb.dispose();
    }
  }

  /**
   * One bolt: fire swells on the staff head (FIREBALL_IGNITE), then a flat,
   * fast arc to the target's chest, shedding flame, smoke and embers the whole
   * way. Longer shots take proportionally longer, so the distance across the
   * board is felt. Resolves as the ball lands; its splash plays on behind the
   * caller's impact (fireballFx).
   *
   * A `leader` is one of the smaller balls the sorceress sends ahead of the
   * killing bolt — it is thrown off-centre, breaks on the body on its own and
   * never takes the square with it.
   */
  private async throwFireball(
    attacker: PieceView,
    target: THREE.Vector3,
    options: { size?: number; delay?: number; leader?: boolean; look?: ReturnType<SceneEngine["palette"]> } = {},
  ): Promise<void> {
    if (options.delay && options.delay > 0) await wait(options.delay);
    const settings = QUALITY_SETTINGS[this.preset];
    const look = options.look ?? this.palette(attacker.color);
    const start = attacker.castOrigin();
    const size = options.size ?? 0.52;
    const leader = options.leader === true;
    // Leaders come in off the shoulder rather than straight down the line.
    const aim = target.clone();
    if (leader) {
      const side = new THREE.Vector3(0, 1, 0).cross(target.clone().sub(start).setY(0).normalize());
      aim
      .addScaledVector(side, this.strikeRng.signed(0.25))
      .setY(target.y + (this.strikeRng.next() - 0.4) * 0.3);
    }
    const volume = leader ? 0.5 : 1;
    if (!leader) this.sfx("wizards/p-ignite", start, { duration: FIREBALL_IGNITE });
    // The ball itself, its trail and its splash (fireballFx). Only the killing
    // bolt lights the hall: the leaders it is sent ahead of would be fighting
    // over the same three slots for a few frames each.
    const landed = await hurlFireball({
      scene: this.scene,
      tweens: this.tweens,
      look,
      size,
      source: () => attacker.castOrigin(),
      aim,
      floor: BOARD_TOP,
      light: leader ? null : this.spellLights.acquire(look.light, 4.6),
      particles: settings.captureParticles,
      leader,
      onLaunch: (at, flight) => {
        this.shake.add(leader ? 0.04 : 0.08);
        this.sfx("wizards/p-flight", at, { duration: flight, weight: size, volume });
      },
    });
    if (landed) this.sfx("wizards/p-burst", aim, { weight: size, volume });

    // A leader breaks on its own: a small clap of fire, no square taken.
    if (leader && landed) {
      this.effects.spawnFlash(aim, 1.1, 0.16);
      this.shake.add(0.14);
    }
  }

  /**
   * The bolt breaking open on the body: a hard white flash, a shell of fire
   * thrown outward, embers left hanging on the air and the square itself struck
   * as hard as any blade would have struck it. `scale` is how much fire the
   * caster put behind it, and `ring` rolls the blast out across the stone — the
   * sorceress leaves one, the mage does not.
   */
  private spellBurst(color: Faction, at: THREE.Vector3, square: SquareId, scale = 1, ring = 0, loudness = 1): void {
    const settings = QUALITY_SETTINGS[this.preset];
    const look = this.palette(color);

    audio.spellImpact({ pan: this.stereoPan(at), volume: Math.min(1.4, scale) * loudness });
    audio.play("capture", Math.min(1, 0.5 * scale));
    this.strikeImpact(square, Math.min(1.5, 1.1 * scale));
    this.effects.spawnFlash(at, Math.min(4.6, 3.4 * scale), 0.19);
    this.effects.spawnBurst(at, look.core, Math.round(settings.captureParticles * scale), {
      speed: 4.4 * (0.9 + scale * 0.1),
      life: 0.55,
      gravity: 2.6,
      radius: 0.1,
    });
    this.effects.spawnBurst(at, look.ember, Math.round(settings.captureParticles * 0.7 * scale), {
      speed: 1.5,
      life: 1.5,
      gravity: -0.7,
      radius: 0.3 * scale,
      size: 0.1,
      growth: 0.38,
      drag: 1.6,
      rise: 0.5,
    });
    this.effects.spawnSmoke(at, {
      count: Math.max(3, Math.round(settings.captureParticles * 0.22 * scale)),
      radius: 0.34 * scale,
      scale: 0.7 * scale,
      growth: 2.8,
      life: 1.1,
      speed: 1.2,
      rise: 0.6,
      color: 0x7d7062,
      opacity: 0.55,
    });
    this.shake.add(Math.min(0.84, 0.62 * scale));

    if (ring > 0) {
      // Fire thrown out flat across the square, and the floor answering it.
      audio.groundSlam({ pan: this.stereoPan(at), volume: scale>1 ? 0.5 : 0.28 });
      void spawnGroundWave(this.scene, this.tweens, at, {
        color: look.flame,
        radius: ring,
        height: BOARD_TOP + 0.03,
        life: scale>1 ? 0.62 : 0.39,
        echo: scale>1,
      });
      this.effects.spawnBurst(at.clone().setY(BOARD_TOP + 0.12), look.ember, Math.round(settings.captureParticles * 0.5), {
        speed: 3.6,
        life: 0.9,
        gravity: 1.2,
        radius: 0.2,
        size: 0.1,
        growth: 0.5,
        drag: 1.8,
      });
    }
  }

  /**
   * The strike for a figure with no attack clip — an unrigged sculpt, or one
   * whose clip never arrived. It winds up away from its target, leaning back and
   * twisting out of line, then unloads everything forward and brings the blow
   * over the top; it resolves exactly as the blow lands, so the impact beat the
   * caller plays is unchanged. The tilt is held through {@link PieceView} so the
   * skeleton, which owns the pose on a rigged sculpt, cannot wipe the swing.
   *
   * @param heft 0 = a light blade, 1 = a siege weapon hauled round
   */
  private async lunge(attacker: PieceView, direction: THREE.Vector3, heft = 0): Promise<void> {
    const reach = TILE * (0.36 + heft * 0.1);
    const wind = -reach * 0.45;
    const twist = 0.44 + heft * 0.22;
    const chop = 0.3 + heft * 0.14;
    const push = (offset: number, yaw: number, tilt: number) => {
      attacker.runtime.position.x = direction.x * offset;
      attacker.runtime.position.z = direction.z * offset;
      attacker.runtime.rotation.y = yaw;
      attacker.setStrikeTilt(tilt);
    };

    // Weight shifts back onto the rear foot, shoulders turning out of line and
    // the weapon taken back behind the body.
    await this.tweens.to({
      duration: 0.2 + heft * 0.14,
      easing: Ease.outCubic,
      onUpdate: (t) => push(wind * t, -twist * t, -0.18 * t),
    });
    // Then everything unloads forward at once and the blow comes over the top.
    await this.tweens.to({
      duration: 0.11,
      easing: Ease.inCubic,
      onUpdate: (t) =>
        push(
          THREE.MathUtils.lerp(wind, reach, t),
          THREE.MathUtils.lerp(-twist, 0.3, t),
          THREE.MathUtils.lerp(-0.18, chop, t),
        ),
    });
  }

  /**
   * An early blow of a double strike: the victim reels back under it and bleeds
   * (or takes the venom), but stays up for the killing blow.
   */
  private woundingBlow(victim: PieceView, at: THREE.Vector3, venom: boolean): void {
    const chest = at.clone().setY(0.55);
    const fluid = fluidFor(this.lineup?.[victim.color]);
    victim.takeHit();
    this.effects.spawnBurst(chest, venom ? 0x91d737 : fluid === "oil" ? 0x1d1b18 : fluid === "ichor" ? 0x5f7d1c : 0x7a0c0c, 14,
      { speed: 1.7, life: 0.5, gravity: 6, size: 0.05, radius: 0.06 });
    if (!venom) this.effects.spawnBurst(chest, 0xffd9a0, 8, { speed: 2.4, life: 0.25, size: 0.04 });
    audio.play("capture", 0.35);
    this.shake.add(0.12);
    void this.tweens.to({ duration: 0.3, easing: Ease.linear, onUpdate: (t) => victim.setStrikeTilt(-0.2 * Math.sin(Math.PI * t)) });
  }

  /** Coming out of a lunge: the body unwinds back over its own square. */
  private recover(attacker: PieceView, direction: THREE.Vector3, heft = 0): void {
    const reach = TILE * (0.36 + heft * 0.1);
    const chop = 0.3 + heft * 0.14;
    void this.tweens.to({
      duration: 0.32 + heft * 0.1,
      easing: Ease.outCubic,
      onUpdate: (t) => {
        attacker.runtime.position.x = direction.x * reach * (1 - t);
        attacker.runtime.position.z = direction.z * reach * (1 - t);
        attacker.runtime.rotation.y = 0.3 * (1 - t);
        attacker.setStrikeTilt(chop * (1 - t));
      },
    });
  }

  /**
   * The death beat: a hit flinch driven off the blow direction, the full skeletal
   * death clip (the figure keeps its fallen pose), then a short hold on the body
   * before it is cleared. Unrigged sculpts fall back to a topple.
   */
  private async slay(victim: PieceView, blow: THREE.Vector3, rate = 1): Promise<void> {
    const settings = QUALITY_SETTINGS[this.preset];
    victim.takeHit(this.lineup?.[victim.color] && !this.tactical ? .38 : 1);
    this.blood.hit(victim.container.position.clone().setY(BOARD_TOP), blow, this.lineup?.[victim.color], settings.captureParticles);
    audio.bodyFall(0.35);

    const chest = victim.container.position.clone().setY(0.5);
    this.cryOut(victim, chest);
    const army = this.lineup?.[victim.color];
    if (army && !this.tactical && victim.hasAnimations) {
      // updateSlain keeps the skeleton playing while the hands follow its
      // bones. Give the hit a short lead, then open the pit during the kneel.
      const clip = victim.playDeath(army === "wizards" ? rate * 1.25 : rate);
      const duration = army === "wizards" ? Math.min(.14, clip) : clip;
      if (army === "robots") this.effects.spawnBurst(chest, 0xffac46, 16,
        { speed: 1.24, radius: .035, gravity: 3, life: .25, size: .048 });
      await this.tweens.to({duration, easing: Ease.linear, onUpdate: t => {
        // Keep the support foot fixed once the knee contacts the board.
        const recoil = Math.sin(Math.PI * t) * (army === "robots" ? .024 : .046);
        victim.runtime.position.x = blow.x * recoil;
        victim.runtime.position.z = blow.z * recoil;
      }});
      return;
    }
    this.effects.spawnBurst(chest, 0xff5a3a, Math.round(settings.captureParticles * 0.5), {
      speed: 2.8,
      life: 0.55,
    });

    if (!victim.hasAnimations) {
      await this.topple(victim, blow, 0.55);
      return;
    }

    const death = victim.playDeath();
    if (death <= 0) {
      await this.topple(victim, blow, 0.55);
      return;
    }

    // Knocked back off its feet, then dragged to a stop as the body settles.
    void this.tweens.to({
      duration: Math.min(0.5, death * 0.6),
      easing: Ease.outQuint,
      onUpdate: (t) => {
        victim.runtime.position.x = blow.x * t * 0.22;
        victim.runtime.position.z = blow.z * t * 0.22;
      },
    });

    await wait(death);
    // Dust kicked up as the body lands, then a beat to let the fall register.
    this.effects.spawnBurst(victim.container.position.clone().setY(0.16), 0x9c8a6a, 24, {
      speed: 1.3,
      life: 0.8,
    });
    this.effects.spawnSmoke(victim.container.position.clone().setY(0.12), {
      count: Math.max(3, Math.round(settings.captureParticles * 0.16)),
      radius: 0.42,
      scale: 0.7,
      growth: 2.2,
      life: 1,
      speed: 0.8,
      rise: 0.2,
      color: 0x8f8172,
      opacity: 0.5,
    });
    await wait(0.14);
  }

  /**
   * The exit: a fallen figure never simply blinks out. Footsoldiers and riders
   * are hurled clear of the board in a tumbling arc, the heavy court pieces are
   * dragged down into a boiling column of smoke — and in both cases the body
   * itself burns away through a noise field, thinning into embers on the air.
   */
  private async banish(victim: PieceView, blow: THREE.Vector3): Promise<void> {
    const army = this.lineup?.[victim.color];
    if (army && !this.tactical && victim.hasAnimations) {
      if (victim.container.parent && !this.disposed) await finishArmyDeath(victim, army, this.tweens, this.effects);
      return;
    }
    const heavy = victim.kind === "k" || victim.kind === "q" || victim.kind === "r";
    if (heavy) await this.swallow(victim);
    else await this.hurl(victim, blow);
  }

  /** Knocked off the board: ballistic arc, end-over-end tumble, smoke trail. */
  private async hurl(victim: PieceView, blow: THREE.Vector3): Promise<void> {
    const settings = QUALITY_SETTINGS[this.preset];
    const start = victim.container.position.clone();
    const rest = victim.container.quaternion.clone();
    const plume = Math.max(4, Math.round(settings.captureParticles * 0.22));

    victim.setAirborne(true);
    audio.bodyFall(0.32);
    this.shake.add(0.16);

    // Torn loose from the stone: grit off the tile and the first breath of smoke.
    this.effects.spawnBurst(start.clone().setY(0.18), 0xc0a075, Math.round(settings.captureParticles * 0.4), {
      speed: 2.6,
      life: 0.6,
    });
    this.effects.spawnSmoke(start.clone().setY(0.28), {
      count: plume,
      radius: 0.42,
      scale: 0.85,
      growth: 2.6,
      life: 1.2,
      speed: 1.1,
      rise: 0.5,
      color: 0x9b8b76,
      opacity: 0.7,
    });

    const lateral = new THREE.Vector3(-blow.z, 0, blow.x).multiplyScalar(this.strikeRng.signed(0.5) * TILE * 0.7);
    const distance = TILE * 2.5;
    const spinAxis = new THREE.Vector3(-blow.z, 0.35, blow.x).normalize();
    const spin = Math.PI * this.strikeRng.range(1.7, 2.8);
    const tumble = new THREE.Quaternion();
    const position = new THREE.Vector3();
    let nextTrail = 0.14;
    let nextEmber = 0.2;
    const motes = Math.max(4, Math.round(settings.captureParticles * 0.16));

    // CLEANUP CONTRACT: the figure's transform, dissolve and airborne flag are
    // restored in a finally block, so an aborted tween, a thrown effect or a scene
    // teardown mid-flight all land on the same resting state. Calling it twice
    // is a no-op, which is what makes the beat safe to retry.
    const settle = (): void => {
      victim.setDissolve(1);
      victim.setOpacity(0);
      victim.container.scale.setScalar(1);
      victim.container.quaternion.copy(rest);
      victim.container.position.copy(start);
      victim.setAirborne(false);
    };

    try {
    await this.tweens.to({
      duration: 0.82,
      easing: Ease.linear,
      onUpdate: (t) => {
        position.copy(start).addScaledVector(blow, distance * t).addScaledVector(lateral, t * t);
        // Hard launch that is still climbing when the body comes apart.
        position.y = start.y + Math.sin(Math.PI * t * 0.78) * 1.5;
        victim.container.position.copy(position);
        tumble.setFromAxisAngle(spinAxis, spin * t);
        victim.container.quaternion.copy(tumble).multiply(rest);
        victim.container.scale.setScalar(1 - t * 0.2);
        // Two layers of leaving: the surface burns open from the soles up while
        // whatever is left of it thins out against the light.
        victim.setDissolve(Math.max(0, (t - 0.2) / 0.74));
        victim.setOpacity(1 - 0.7 * Math.max(0, (t - 0.3) / 0.7));
        if (t >= nextEmber) {
          nextEmber += 0.09;
          // Embers peeled off the burn edge, left hanging where the body was.
          this.effects.spawnBurst(position.clone().setY(position.y + 0.3), EMBER_COLOR[victim.color], motes, {
            speed: 0.5,
            life: 1.5,
            gravity: -0.5,
            radius: 0.32,
            size: 0.085,
            growth: 0.35,
            drag: 1.9,
            rise: 0.3,
          });
        }
        if (t >= nextTrail) {
          nextTrail += 0.16;
          this.effects.spawnSmoke(position.clone().setY(position.y + 0.35), {
            count: Math.max(2, Math.round(plume * 0.4)),
            radius: 0.2,
            scale: 0.55,
            growth: 2.3,
            life: 0.9,
            speed: 0.45,
            rise: 0.3,
            color: 0x94897b,
            opacity: 0.45,
          });
        }
      },
    });

    // It never lands — the body burns through mid-flight and is gone.
    const end = position.clone();
    this.effects.spawnBurst(end, EMBER_COLOR[victim.color], motes * 3, {
      speed: 0.85,
      life: 1.9,
      gravity: -0.6,
      radius: 0.42,
      size: 0.1,
      growth: 0.3,
      drag: 1.6,
      rise: 0.45,
    });
    this.effects.spawnSmoke(end, {
      count: plume + 4,
      radius: 0.45,
      scale: 1.05,
      growth: 3,
      life: 1.3,
      speed: 1.3,
      rise: 0.45,
      color: 0x8d8174,
      opacity: 0.75,
      drift: blow.clone().multiplyScalar(0.55),
    });
    this.effects.spawnBurst(end, 0xffa561, Math.round(settings.captureParticles * 0.35), {
      speed: 2.3,
      life: 0.7,
    });

    } finally {
      settle();
    }
  }

  /** Court pieces go down with the board: sunk and turned into a smoke column. */
  private async swallow(victim: PieceView): Promise<void> {
    const settings = QUALITY_SETTINGS[this.preset];
    const start = victim.container.position.clone();
    const rest = victim.container.quaternion.clone();
    const plume = Math.max(5, Math.round(settings.captureParticles * 0.3));
    const up = new THREE.Vector3(0, 1, 0);
    const swirl = new THREE.Quaternion();

    audio.bodyFall(0.45);
    this.shake.add(0.12);
    this.effects.spawnSmoke(start.clone().setY(0.14), {
      count: plume,
      radius: 0.5,
      scale: 1,
      growth: 3.1,
      life: 1.5,
      speed: 1.4,
      rise: 0.85,
      color: 0x746757,
      opacity: 0.85,
    });
    this.effects.spawnBurst(start.clone().setY(0.2), 0xb59a72, Math.round(settings.captureParticles * 0.35), {
      speed: 1.8,
      life: 0.7,
    });

    let nextPuff = 0.22;
    let nextEmber = 0.16;
    const motes = Math.max(5, Math.round(settings.captureParticles * 0.2));
    await this.tweens.to({
      duration: 0.86,
      easing: Ease.inCubic,
      onUpdate: (t) => {
        victim.container.position.y = start.y - t * 0.4;
        victim.container.scale.setScalar(1 - t * 0.22);
        swirl.setFromAxisAngle(up, t * 0.8);
        victim.container.quaternion.copy(swirl).multiply(rest);
        // Royalty is unmade slowly: the burn climbs the body as it sinks and
        // what is left of it turns to haze on the way down.
        victim.setDissolve(Math.max(0, (t - 0.12) / 0.8));
        victim.setOpacity(Math.max(0.12, 1 - t * 0.85));
        if (t >= nextEmber) {
          nextEmber += 0.1;
          this.effects.spawnBurst(start.clone().setY(0.34 + t * 0.5), EMBER_COLOR[victim.color], motes, {
            speed: 0.42,
            life: 1.8,
            gravity: -0.62,
            radius: 0.3,
            size: 0.095,
            growth: 0.32,
            drag: 1.7,
            rise: 0.5,
          });
        }
        if (t >= nextPuff) {
          nextPuff += 0.24;
          this.effects.spawnSmoke(start.clone().setY(0.2), {
            count: Math.max(3, Math.round(plume * 0.45)),
            radius: 0.45,
            scale: 0.8,
            growth: 2.6,
            life: 1.2,
            speed: 1,
            rise: 0.65,
            color: 0x8b7d6d,
            opacity: 0.6,
          });
        }
      },
    });

    // The last of it goes up as a slow column of embers over its own square.
    this.effects.spawnBurst(start.clone().setY(0.5), EMBER_COLOR[victim.color], motes * 3, {
      speed: 0.35,
      life: 2.2,
      gravity: -0.7,
      radius: 0.34,
      size: 0.105,
      growth: 0.28,
      drag: 1.4,
      rise: 0.6,
    });

    // A low pool of smoke is left drifting over the square it held.
    this.effects.spawnSmoke(start.clone().setY(0.1), {
      count: Math.max(4, Math.round(plume * 0.6)),
      radius: 0.6,
      scale: 0.9,
      growth: 2.8,
      life: 1.6,
      speed: 0.7,
      rise: 0.15,
      color: 0x8f8272,
      opacity: 0.5,
    });

    victim.setDissolve(1);
    victim.setOpacity(0);
    victim.container.scale.setScalar(1);
    victim.container.quaternion.copy(rest);
    victim.container.position.copy(start);
  }

  /**
   * The figure's own dying voice. Each rank in each army has its own recorded
   * cry, panned to where the body is on screen and pitch-jittered so repeats
   * never sound identical; heavier ranks die louder and a touch lower. Robots,
   * monsters and dinosaurs have voices of their own (audio/sfx), not a human's.
   */
  private cryOut(victim: PieceView, chest: THREE.Vector3): void {
    const weight = CRY_WEIGHT[victim.kind];
    const army = this.lineup?.[victim.color];
    if (audio.hasDeathVoice(army)) {
      audio.deathVoice(army, victim.kind, { pan: this.stereoPan(chest), volume: weight.volume, delay: this.strikeRng.range(0.03, 0.08) });
      return;
    }
    audio.deathCry(victim.color, victim.kind, {
      pan: this.stereoPan(chest),
      volume: weight.volume,
      rate: weight.rate * this.strikeRng.range(0.95, 1.05),
      delay: this.strikeRng.range(0.03, 0.08),
    });
  }

  /**
   * An attack's own sound (audio/sfx), placed at a world point. Its timing is
   * stretched with a slowed replay, like the action it belongs to.
   */
  private sfx(name: AttackCue, at: THREE.Vector3, options: Omit<CueOptions, "pan"> = {}): void {
    const stretch = 1 / this.playbackRate;
    const stop = audio.cue(name, {
      ...options,
      pan: this.stereoPan(at),
      delay: (options.delay ?? 0) * stretch,
      duration: options.duration === undefined ? undefined : options.duration * stretch,
    });
    this.cueStops.push(stop);
    if (this.cueStops.length > 40) this.cueStops.shift();
  }

  /** The monsters' effects report each sound moment by its cue name; this plays them for one rank. */
  private monsterSfx(rank: "p" | "n" | "b" | "r" | "q" | "k") {
    return (moment: string, at: THREE.Vector3, seconds: number) => this.sfx(`monsters/${rank}-${moment}` as AttackCue, at, {
      duration: seconds || undefined,
      volume: moment === "flight" || moment === "stab" ? 0.75 : moment === "fall" ? 0.8 : 1,
    });
  }

  /** Cuts every attack sound still playing: the fight it belonged to is gone. */
  private hushCues(): void {
    for (const stop of this.cueStops.splice(0)) stop();
  }

  /** Where a world point sits across the screen, as a -1..1 stereo position. */
  private stereoPan(position: THREE.Vector3): number {
    const projected = position.clone().project(this.camera);
    if (!Number.isFinite(projected.x)) return 0;
    return Math.max(-1, Math.min(1, projected.x));
  }

  /** Rigid topple for sculpts with no skeleton: knocked over, face down. */
  private async topple(victim: PieceView, blow: THREE.Vector3, duration: number): Promise<void> {
    const start = victim.container.position.clone();
    const axis = new THREE.Vector3(blow.z, 0, -blow.x).normalize();
    const fallen = new THREE.Quaternion().setFromAxisAngle(axis, -Math.PI * 0.46);
    const rest = victim.container.quaternion.clone();
    const target = fallen.multiply(rest);
    await this.tweens.to({
      duration,
      easing: Ease.outBounce,
      onUpdate: (t) => {
        victim.container.quaternion.slerpQuaternions(rest, target, t);
        victim.container.position.y = start.y + Math.sin(Math.PI * t) * 0.06;
        victim.container.position.x = start.x + blow.x * t * 0.12;
        victim.container.position.z = start.z + blow.z * t * 0.12;
      },
    });
    this.effects.spawnBurst(start.clone().setY(0.12), 0x9c8a6a, 22, { speed: 1.4, life: 0.7 });
    await wait(0.2);
    victim.container.quaternion.copy(rest);
    victim.container.position.copy(start);
  }

  /**
   * The kill lands (impactFx). Whatever the signature effect was, this is what
   * gives it weight: the fight stops dead for a heartbeat, the lens is punched
   * toward the hit, and the blast goes off in layers - the blow itself, a burst
   * through the body, then the floor answering. Bigger kills get more of all of
   * it, and the checkmating blow the most.
   */
  private detonate(
    attacker: PieceView,
    victim: PieceView,
    at: THREE.Vector3,
    blow: THREE.Vector3,
    square: SquareId,
    power = 1,
    scorch = true,
  ): void {
    this.stopRumble();
    const style = impactStyleFor(this.lineup?.[attacker.color]);
    const look = IMPACT_LOOKS[style];
    const finale = this.finale;
    const weight = Math.min(2.4,
      (KILL_WEIGHT[victim.kind] + KILL_WEIGHT[attacker.kind] * 0.35) * (0.85 + 0.15 * Math.min(1.6, power)) + (finale ? 0.7 : 0));
    const particles = QUALITY_SETTINGS[this.preset].captureParticles;
    const pan = this.stereoPan(at);
    const centre = at.clone();
    const toward = centre.clone().sub(this.camera.position).normalize();
    const dir = blow.clone().setY(0).normalize();

    // BOOM: the blow. Everything stops on it.
    this.impact.freeze(Math.min(0.17, 0.05 + 0.035 * weight + (finale ? 0.05 : 0)));
    this.impact.detonate({ at: centre, floor: BOARD_TOP, dir, style, power: weight, scorch, core: true, ring: true, ground: true });
    this.impact.setLight(this.spellLights.acquire(look.glow, 4.5), centre, Math.min(12, 5 * weight), 0.3);
    this.shake.punch(toward, 0.05 * weight, 1.6 * weight);
    this.shake.add(0.1 * weight);
    // The booms stay under the army's own blow: together they read as one hit, not a thud after it.
    audio.impactBoom({ pan, volume: Math.min(0.6, 0.27 + 0.12 * weight), weight: Math.min(0.6, weight / 2.2), timbre: style });

    // BOOM: the burst through the body, thrown on down the line of the blow.
    const through = centre.clone().addScaledVector(dir, 0.24).setY(centre.y + 0.16);
    this.impact.after(0.15, () => {
      this.impact.detonate({ at: through, floor: BOARD_TOP, dir, style, power: weight * 0.7, core: false, ring: true, ground: false });
      this.effects.spawnBurst(through, look.spark, Math.round(particles * 0.3 * weight), {
        speed: 3.4, life: 0.45, radius: 0.12, size: 0.07, gravity: 4,
      });
      this.shake.punch(toward, 0.03 * weight, 0.8 * weight);
      this.shake.add(0.06 * weight);
      audio.impactBoom({ pan, volume: 0.16 + 0.06 * weight, weight: 0.25, timbre: style });
    });

    // BOOM: the floor answers. Kept for the kills that carry real weight.
    if (weight < 1.2 && !finale) return;
    const floorAt = centre.clone().setY(BOARD_TOP + 0.08);
    this.impact.after(0.36, () => {
      this.impact.freeze(0.045);
      this.impact.detonate({ at: floorAt, floor: BOARD_TOP, dir, style, power: weight * 0.85, core: false, ring: false, ground: true });
      this.board.impact(square, look.glow, Math.min(1.2, 0.45 * weight));
      this.shake.punch(DOWN, 0.045 * weight, 0.5 * weight);
      this.shake.add(0.12 * weight);
      audio.groundSlam({ pan, volume: Math.min(0.4, 0.14 + 0.1 * weight) });
    });
    if (!finale) return;
    // Checkmate: the hall itself takes one more.
    this.impact.after(0.62, () => {
      this.impact.freeze(0.06);
      this.impact.detonate({ at: floorAt, floor: BOARD_TOP, dir, style, power: 2.4, core: true, ring: true, ground: true });
      this.board.impact(square, look.glow, 1.4);
      this.shake.punch(DOWN, 0.08, 2.2);
      this.shake.add(0.3);
      audio.impactBoom({ pan, volume: 0.8, weight: 1, timbre: "earth" });
      audio.groundSlam({ pan, volume: 0.6 });
    });
  }

  /**
   * The condemned sees it coming: its square is locked in red, it trembles and
   * burns, the hall dims and a quickening pulse rises under the mix, until the
   * blow lands in {@link detonate}.
   */
  private threaten(victim: PieceView, at: THREE.Vector3, expected: number): void {
    if (!victim.container.parent) return;
    this.impact.telegraph(victim, at.clone().setY(BOARD_TOP));
    this.stopRumble();
    this.rumbleStop = audio.dangerRumble({ pan: this.stereoPan(at), duration: expected, volume: 0.85 });
  }

  private stopRumble(): void {
    this.rumbleStop?.();
    this.rumbleStop = null;
  }

  /**
   * Board-level hit feedback on the square being taken: a white flash decaying
   * into a shockwave ring, the tiles jolting out of place, sparks off the stone
   * and a short camera kick.
   */
  /** A robot's killing blow landing (robotImpact). */
  private robotKill(rank: PieceKind, at: THREE.Vector3, spot: THREE.Vector3, blow: THREE.Vector3): void {
    robotImpact({ scene: this.scene, tweens: this.tweens, fx: this.effects, rank, at,
      ground: spot.clone().setY(BOARD_TOP), blow: blow.clone().setY(0).normalize(),
      particles: QUALITY_SETTINGS[this.preset].captureParticles,
      shake: (strength) => this.shake.add(strength), pan: this.stereoPan(at) });
  }

  private strikeImpact(square: SquareId, strength: number): void {
    const settings = QUALITY_SETTINGS[this.preset];
    this.board.impact(square, 0xff7a3a, strength);
    this.shake.add(0.22 * strength);
    const ground = squareToWorld(square, BOARD_TOP + 0.05);
    this.effects.spawnFlash(ground.clone().setY(BOARD_TOP + 0.18), 1.5 * strength, 0.2);
    this.effects.spawnBurst(ground, 0xffb066, Math.round(settings.captureParticles * 0.45 * strength), {
      speed: 2.1,
      life: 0.5,
    });
  }

  /**
   * Death without the cinematic: the figure still plays its death clip and is
   * knocked off its feet, just without the camera work and the stand-off.
   */
  private async crumble(victim: PieceView, killer: THREE.Vector3): Promise<void> {
    const blow = victim.container.position.clone().sub(killer).setY(0);
    if (blow.lengthSq() < 1e-6) blow.set(0, 0, 1);
    blow.normalize();
    victim.faceTowards(killer);
    await this.slay(victim, blow);
    await this.banish(victim, blow);
  }

  private async rejectMove(square: SquareId): Promise<void> {
    const piece = this.pieces.get(square);
    audio.blip("deny");
    if (!piece) return;
    await this.tweens.to({
      duration: 0.32,
      easing: Ease.linear,
      onUpdate: (t) => {
        piece.runtime.position.x = Math.sin(t * Math.PI * 6) * 0.07 * (1 - t);
      },
    });
    piece.runtime.position.x = 0;
  }

  // ------------------------------------------------------------------- camera

  /**
   * The vertical lens to actually use for an authored fov at the live aspect.
   * Landscape returns the authored value untouched.
   */
  private effectiveFov(baseFov: number): number {
    const aspect = this.camera.aspect;
    if (!Number.isFinite(aspect) || aspect >= REF_ASPECT) return baseFov;
    const halfV = THREE.MathUtils.degToRad(baseFov) / 2;
    const wanted = 2 * Math.atan((Math.tan(halfV) * REF_ASPECT) / Math.max(aspect, 0.2));
    return Math.min(Math.max(baseFov, THREE.MathUtils.radToDeg(wanted)), MAX_NARROW_FOV);
  }

  /**
   * How much further back the camera must sit for the board to occupy the same
   * share of the frame it does at REF_ASPECT, once the lens has been widened as
   * far as MAX_NARROW_FOV allows. Returns 1 whenever nothing is missing.
   */
  private frameScale(): number {
    const aspect = Math.max(this.camera.aspect, 0.2);
    if (!Number.isFinite(aspect) || aspect >= REF_ASPECT) return 1;
    const halfVEff = THREE.MathUtils.degToRad(this.camera.fov) / 2;
    const effHalf = Math.min(halfVEff, Math.atan(Math.tan(halfVEff) * aspect));
    const halfVRef = THREE.MathUtils.degToRad(this.baseFov) / 2;
    const refHalf = Math.min(halfVRef, Math.atan(Math.tan(halfVRef) * REF_ASPECT));
    const scale = Math.tan(refHalf) / Math.tan(effHalf);
    return Number.isFinite(scale) ? Math.max(1, Math.min(scale, 3)) : 1;
  }

  /**
   * Re-applies the lens and dolly correction for the live aspect. Safe to call
   * on every resize: the camera is moved along its CURRENT view direction, so a
   * player-set orbit survives an orientation change untouched.
   */
  private applyFraming(): void {
    this.camera.fov = this.effectiveFov(this.baseFov);
    this.camera.updateProjectionMatrix();
    const next = this.frameScale();
    const previous = this.frameScaleApplied || 1;
    if (Math.abs(next - previous) > 1e-4) {
      const offset = this.camera.position.clone().sub(this.controls.target);
      if (offset.lengthSq() > 1e-6) {
        offset.multiplyScalar(next / previous);
        this.camera.position.copy(this.controls.target).add(offset);
      }
    }
    this.frameScaleApplied = next;
    // The orbit clamps are authored for the reference framing, so they have to
    // travel with the dolly or the correction is immediately undone by damping.
    if (this.tactical) {
      this.controls.minDistance = 11 * next;
      this.controls.maxDistance = 34 * next;
    } else {
      this.controls.minDistance = CLOSE_VIEW_DISTANCE * next;
      this.controls.maxDistance = 17 * next;
    }
  }

  /** An authored shot, pushed back far enough to frame on the live aspect. */
  private framedShot(shot: CameraShot): CameraShot {
    // Leave room for the near corner pieces in portrait without limiting manual zoom.
    const margin = this.tactical ? 0 : 0.16 * THREE.MathUtils.clamp((1 - this.camera.aspect) / 0.4, 0, 1);
    const scale = this.frameScale() * (1 + margin);
    if (scale <= 1.0001) return shot;
    const position = shot.position.clone().sub(shot.target).multiplyScalar(scale).add(shot.target);
    return { position, target: shot.target };
  }

  /** Restore framing without changing game state, tactical mode or selected piece. */
  resetView(side: "white" | "black"): void {
    // Cancel only outstanding camera writes, never game animation tweens.
    this.viewRevision++;
    this.orbiting = false;
    this.cameraFlipped = false;
    this.callbacks.onCameraFlipped?.(false);
    this.lastManualCameraAt = this.elapsed;
    this.controls.autoRotate = false;
    // Flush residual drag inertia before placing the camera.
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = true;
    this.baseFov = this.tactical ? TACTICAL_FOV : DEFAULT_FOV;
    this.camera.zoom = 1;
    this.applyFraming();
    const home = CAMERA_SHOTS[side];
    if (this.tactical) this.tacticalReturn = home;
    const shot = this.framedShot(this.tactical ? TACTICAL_SHOT : home);
    this.camera.position.copy(shot.position);
    if (this.tactical && side === "black") this.camera.position.z *= -1;
    this.controls.target.copy(shot.target);
    this.controls.enabled = this.interactive;
    this.controls.update();
    if (this.tactical) this.alignTokens();
  }

  async moveCameraTo(shot: CameraShot, duration = 1.1): Promise<void> {
    const revision = this.viewRevision;
    const fromPosition = this.camera.position.clone();
    const fromTarget = this.controls.target.clone();
    const framed = this.framedShot(shot);
    this.controls.enabled = false;
    await this.tweens.to({
      duration,
      easing: Ease.inOutCubic,
      onUpdate: (t) => {
        if (revision !== this.viewRevision) return;
        this.camera.position.lerpVectors(fromPosition, framed.position, t);
        this.controls.target.lerpVectors(fromTarget, framed.target, t);
      },
    });
    if (revision === this.viewRevision) this.controls.enabled = this.interactive;
  }

  setCameraPreset(preset: CameraPreset): void {
    // Picking a 3D shot always folds the flat map away first.
    if (this.tactical) {
      this.setTacticalView(false, CAMERA_SHOTS[preset]);
      return;
    }
    void this.moveCameraTo(CAMERA_SHOTS[preset]);
  }

  // --------------------------------------------------------- tactical 2D view

  /** True while the board is being read as a flat overhead map. */
  isTacticalView(): boolean {
    return this.tactical;
  }

  /**
   * Folds the hall away and reads the board as a 2D map: the camera climbs to
   * a narrow-lens overhead shot, every figure is replaced by a flat counter
   * stamped with its rank, and the world around the board is struck so nothing
   * can stand between the player and a square.
   */
  setTacticalView(active: boolean, exitShot?: CameraShot): void {
    if (this.tactical === active) return;
    this.tactical = active;
    this.blood.group.visible = !active;
    this.controls.zoomToCursor = !active;
    this.callbacks.onTacticalView?.(active);

    if (active) {
      this.tacticalReturn = {
        position: this.camera.position.clone(),
        target: this.controls.target.clone(),
      };
      this.strikeWorld();
      this.applyTacticalAtmosphere();
      for (const piece of this.allPieces()) piece.setFlat(true);
      this.alignTokens();

      this.controls.enableRotate = false;
      this.controls.autoRotate = false;
      this.controls.minDistance = 11;
      this.controls.maxDistance = 34;
      void this.flyTo(TACTICAL_SHOT, TACTICAL_FOV);
      return;
    }

    const look = ARENA_LOOKS[this.arena];
    this.restoreWorld();
    (this.scene.background as THREE.Color).setHex(look.background);
    const fog = this.scene.fog as THREE.FogExp2 | null;
    if (fog) fog.density = look.fog.density;
    this.renderer.toneMappingExposure = look.exposure;
    for (const piece of this.allPieces()) piece.setFlat(false);

    this.controls.enableRotate = true;
    this.controls.minDistance = CLOSE_VIEW_DISTANCE;
    this.controls.maxDistance = 17;
    const shot = exitShot ?? this.tacticalReturn ?? CAMERA_SHOTS.white;
    this.tacticalReturn = null;
    void this.flyTo(shot, DEFAULT_FOV);
  }

  /** Camera move that also eases the lens between the 3D and map framings. */
  private async flyTo(shot: CameraShot, fov: number): Promise<void> {
    const revision = this.viewRevision;
    const fromPosition = this.camera.position.clone();
    const fromTarget = this.controls.target.clone();
    const fromFov = this.camera.fov;
    this.baseFov = fov;
    const targetFov = this.effectiveFov(fov);
    const framed = this.framedShot(shot);
    this.controls.enabled = false;
    await this.tweens.to({
      duration: 0.95,
      easing: Ease.inOutCubic,
      onUpdate: (t) => {
        if (revision !== this.viewRevision) return;
        this.camera.position.lerpVectors(fromPosition, framed.position, t);
        this.controls.target.lerpVectors(fromTarget, framed.target, t);
        this.camera.fov = fromFov + (targetFov - fromFov) * t;
        this.camera.updateProjectionMatrix();
      },
    });
    if (revision !== this.viewRevision) return;
    this.camera.fov = targetFov;
    this.camera.updateProjectionMatrix();
    this.applyFraming();
    this.controls.enabled = this.interactive;
  }

  /** A dark, theme-tinted void: no haze, nothing to read but the board. */
  private applyTacticalAtmosphere(): void {
    const look = ARENA_LOOKS[this.arena];
    (this.scene.background as THREE.Color).setHex(look.background).multiplyScalar(0.16);
    const fog = this.scene.fog as THREE.FogExp2 | null;
    if (fog) fog.density = 0;
    this.renderer.toneMappingExposure = look.exposure * 1.12;
  }

  /**
   * Hides the staged world while keeping every light burning — the board still
   * has to be lit by the same key, fill and torches it had a moment ago.
   */
  private strikeWorld(): void {
    for (const group of [this.hall.group, this.battlefield.group, this.jungle.group, this.forest.group, this.realms.group]) {
      for (const child of group.children) {
        if ((child as THREE.Light).isLight || !child.visible) continue;
        child.visible = false;
        this.struck.push(child);
      }
    }
  }

  private restoreWorld(): void {
    for (const object of this.struck) object.visible = true;
    this.struck = [];
  }

  /**
   * Spins every counter so its stamped rank stays upright on screen, whichever
   * way the map has been turned.
   */
  private alignTokens(): void {
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const yaw = Math.atan2(-up.x, -up.z);
    for (const piece of this.allPieces()) piece.setTokenYaw(yaw);
  }

  /** Every figure the engine currently owns, wherever it is in its life. */
  private *allPieces(): Generator<PieceView> {
    for (const piece of this.pieces.values()) yield piece;
    for (const piece of this.motion) yield piece;
    for (const piece of this.captured) yield piece;
  }

  /**
   * Orbit the camera around the board centre by `deltaTheta` radians, keeping
   * the current distance and elevation so the framing never jumps.
   */
  private async orbitBy(deltaTheta: number, duration: number): Promise<void> {
    if (this.orbiting) return;
    const revision = this.viewRevision;
    this.orbiting = true;
    const target = this.controls.target.clone();
    const spherical = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(target));
    const startTheta = spherical.theta;
    const wasEnabled = this.controls.enabled;
    this.controls.enabled = false;
    try {
      await this.tweens.to({
        duration,
        easing: Ease.inOutCubic,
        onUpdate: (t) => {
          if (revision !== this.viewRevision) return;
          spherical.theta = startTheta + deltaTheta * t;
          this.camera.position.copy(target.clone().add(new THREE.Vector3().setFromSpherical(spherical)));
          this.camera.lookAt(target);
        },
      });
    } finally {
      if (revision === this.viewRevision) {
        this.orbiting = false;
        this.controls.enabled = wasEnabled && this.interactive;
      }
    }
  }

  /**
   * HUD control: spin the view a half turn so the player can read the board
   * from the opponent's side. Works from any preset or hand-dragged angle.
   */
  flipCamera(): void {
    if (this.orbiting) return;
    this.cameraFlipped = !this.cameraFlipped;
    this.callbacks.onCameraFlipped?.(this.cameraFlipped);
    void this.orbitBy(Math.PI, 0.95);
  }

  /** True when the view currently sits on the far side of its starting shot. */
  isCameraFlipped(): boolean {
    return this.cameraFlipped;
  }

  /** Hotseat: swing the camera round the board between turns. */
  private async swingCamera(): Promise<void> {
    await this.orbitBy(Math.PI, 1.15);
  }

  async playIntro(): Promise<void> {
    if (this.introPlaying) return;
    this.introPlaying = true;
    this.introSkipped = false;
    this.interactive = false;
    this.controls.enabled = false;
    this.postfx.setCinematic(true);

    const path: CameraShot[] = [
      { position: new THREE.Vector3(13.5, 2.1, 12.5), target: new THREE.Vector3(5, 3.2, 3.5) },
      { position: new THREE.Vector3(8.5, 2.4, 10.5), target: new THREE.Vector3(0, 1.4, 0) },
      { position: new THREE.Vector3(2.6, 4.2, 9.6), target: new THREE.Vector3(0, 0.6, 0) },
      CAMERA_SHOTS.white,
    ];
    this.camera.position.copy(path[0].position);
    this.controls.target.copy(path[0].target);

    for (let i = 1; i < path.length; i += 1) {
      if (this.introSkipped) break;
      await this.moveCameraTo(path[i], i === path.length - 1 ? 2.2 : 2.4);
      this.controls.enabled = false;
    }

    const opening = this.framedShot(CAMERA_SHOTS.white);
    this.camera.position.copy(opening.position);
    this.controls.target.copy(opening.target);
    this.postfx.setCinematic(false);
    this.introPlaying = false;
    this.interactive = true;
    this.controls.enabled = true;
  }

  skipIntro(): void {
    if (!this.introPlaying) return;
    this.introSkipped = true;
    this.tweens.cancelAll();
  }

  /** Checkmate is a performance only. Neither king nor checker changes square. */
  private async kingFinale(event: MoveEvent, stale: () => boolean): Promise<void> {
    const entry = [...this.pieces].find(([, p]) => p.kind === "k" && p.color !== event.color);
    if (!entry || !this.lineup || this.tactical || stale()) return;
    const [square, king] = entry;
    const army = this.lineup[king.color];
    const checkers = this.controller.checkingPieces(square);
    const checker = this.pieces.get(checkers.includes(event.to) ? event.to : checkers[0]);
    if (!army || !king.hasAnimations || !checker || king.isSlain) return;

    const live = () => !stale() && !this.disposed && this.pieces.get(square) === king;
    const hold = (duration: number) => this.tweens.to({ duration, onUpdate: () => {} });
    const origin = king.container.position.clone();
    const enemy = checker.container.position.clone();
    const distance = origin.distanceTo(enemy);
    const forward = enemy.clone().sub(origin).normalize();
    const target = enemy.clone().setY(BOARD_TOP + checker.displayedHeight * .56);
    const heart = origin.clone().setY(BOARD_TOP + king.displayedHeight * .54);
    const accent = { templars: 0xffc870, wizards: 0xffefa0, robots: 0x68eaff, monsters: 0xe14939, dinosaurs: armies.dinosaurs.flame }[army];
    const wave = (at: THREE.Vector3, radius: number) => spawnGroundWave(this.scene, this.tweens, at,
      { color: accent, radius, height: BOARD_TOP + .035, life: .52 });
    const recoil = (piece: PieceView, amount: number, duration: number) => this.tweens.to({
      duration, easing: Ease.linear, onUpdate: t => {
        const kick = Math.sin(Math.PI * Math.sqrt(t)) * (1-t);
        piece.runtime.position.x = forward.x * amount * kick;
        piece.runtime.position.z = forward.z * amount * kick;
        piece.setStrikeTilt(-.43 * kick);
      },
    });

    king.setAlarm(0);
    if (this.killZoomEnabled) this.beginKillZoom(checker, king);
    try {
      // The last move can be a quiet move or a discovered check. Allow its
      // landing and turn-home tween to finish before facing the real threat.
      await hold(.32);
      if (!live()) return;
      await Promise.all([king.turnTowards(enemy, this.tweens), checker.turnTowards(origin, this.tweens)]);
      if (!live()) return;
      king.takeHit(.34);
      await recoil(king, -.14, .36);
      if (!live()) return;
      void wave(origin, .72);
      this.effects.spawnBurst(heart, accent, 16, { speed: .75, gravity: -.6, life: .57, radius: .2, size: .035 });
      const strike = king.playAttack();
      const release = Math.max(.26, strike.impact);
      if (army === "templars") {
        const blade = king.visual.getObjectByName("BladeTip");
        if (blade) void bladeTrail(this.scene, this.tweens, blade, release, false);
        this.sfx("templars/k-swing", origin, { duration: Math.min(.36, release), delay: Math.max(0, release-.36) });
        await this.tweens.to({ duration: release, onUpdate: t => {
          const reach = Math.min(.36, distance*.22)*t*t;
          king.runtime.position.x = forward.x*reach;
          king.runtime.position.z = forward.z*reach;
        }});
        if (!live()) return;
        void spawnSlash(this.scene, this.tweens, heart.clone().lerp(target,.43),
          { color: accent, size: 1.38, tilt: -.74, life: .32 });
        if (distance > 1.6) {
          this.sfx("templars/k-fall", enemy, { duration: .4 });
          await fallingSword(this.scene,this.tweens,this.effects,enemy,king.color==="w",.4);
          if (!live()) return;
          this.sfx("templars/k-hit", enemy, { volume: .85 });
        } else this.sfx("templars/p-hit", enemy, { weight: .8 });
      } else if (army === "dinosaurs") {
        await hold(release);
        if (!live()) return;
        await wave(enemy, 1.1);
      } else if (army === "monsters") {
        await spikeWalls({ scene:this.scene, tweens:this.tweens, fx:this.effects,
          ground:enemy, across:forward, slamAt:release, hold:.14, particles:18, onSound:this.monsterSfx("k"),
          onImpact: strength => this.shake.add(.32*strength) });
      } else if (army === "robots") {
        await robotVolley(this.scene,this.tweens,this.effects,"k",king.visual,
          king.castOrigin(),target,at=>this.sfx("robots/k-lance",at,{duration:.94}));
      } else {
        this.sfx("wizards/k-light", enemy, { duration: .95 });
        await holyLight(this.scene,this.tweens,this.effects,enemy,at=>this.sfx("wizards/k-touch",at));
        if (!live()) return;
        this.sfx("wizards/k-hit", enemy, { weight: .6, volume: .8 });
      }
      if (!live()) return;
      checker.takeHit(.45);
      this.strikeImpact(checkers.includes(event.to) ? event.to : checkers[0], .76);
      audio.play("capture", .65);
      await Promise.all([recoil(checker,.21,.43), this.tweens.to({duration:.36,onUpdate:t=>{
        king.runtime.position.x=forward.x*(army==="templars"?Math.min(.36,distance*.22):0)*(1-t);
        king.runtime.position.z=forward.z*(army==="templars"?Math.min(.36,distance*.22):0)*(1-t);
      }})]);
      if (!live()) return;
      // The checking piece survives, recovers and answers with its own kill:
      // the same beat it would play capturing the king (its army and rank's
      // strike or spell), then walks back to its square. Bounded like a
      // capture beat, and finished plainly if an effect fails.
      const executioner = checker.container.position.clone();
      const throne = king.container.position.clone();
      const rate = Math.min(1, this.playbackRate);
      const kill = this.killsAtRange(checker)
        ? this.playSpellCinematic(checker, king, executioner, throne, square, executioner)
        : this.playCaptureCinematic(checker, king, executioner, throne, square, executioner);
      let done = false;
      try {
        done = await withWatchdog(kill, 9000 / rate, () => console.warn("[scene] checkmate finale exceeded its budget"));
      } catch (error) {
        console.warn("[scene] checkmate finale failed", error);
      }
      if (!live()) return;
      if (!done || !king.isSlain) {
        this.camera.fov = this.effectiveFov(DEFAULT_FOV);
        this.camera.updateProjectionMatrix();
        checker.setStrikeTilt(0);
        if (!king.isSlain) await this.crumble(king, executioner);
      }
      void checker.turnHome(this.tweens, .5);
      if (live()) await hold(.28);
    } finally {
      if (this.killZoom.defender===king) this.killZoom.target=0;
      if (live()) {
        checker.setStrikeTilt(0);
        checker.runtime.position.set(0,0,0);
        king.container.visible=false;
      }
    }
  }

  private async playEndCinematic(): Promise<void> {
    const snapshot = this.controller.getSnapshot();
    const result = snapshot.result;
    if (!result) return;
    audio.play("fanfare", 0.7);
    if (result.reason === "checkmate" && [...this.pieces.values()].some(p => p.kind === "k" && p.isSlain)) return;
    // The map holds its framing: no dolly, no depth of field.
    if (this.tactical) return;

    const loser: Faction | null = result.winner ? (result.winner === "w" ? "b" : "w") : null;
    let focus = new THREE.Vector3(0, 0.6, 0);
    if (loser) {
      for (const [square, piece] of this.pieces) {
        if (piece.kind === "k" && piece.color === loser) {
          focus = squareToWorld(square, 0.7);
          break;
        }
      }
    }
    this.postfx.setCinematic(true);
    const direction = this.camera.position.clone().sub(focus).normalize();
    const shot: CameraShot = {
      position: focus.clone().add(direction.multiplyScalar(3.4)).setY(1.9),
      target: focus,
    };
    this.shake.add(0.35);
    await this.moveCameraTo(shot, 2.4);
  }

  // ---------------------------------------------------------------- promotion

  private buildPromotionPicker(color: Faction): void {
    this.closePromotionPicker();
    const group = new THREE.Group();
    const pedestalGeometry = new THREE.CylinderGeometry(0.42, 0.5, 0.2, 20);
    const pedestalMaterial = new THREE.MeshStandardMaterial({
      color: 0x3a332a,
      roughness: 0.5,
      metalness: 0.7,
      emissive: 0x2a1c08,
      emissiveIntensity: 0.5,
    });

    PROMOTION_CHOICES.forEach((kind, index) => {
      const slot = new THREE.Group();
      slot.position.set((index - 1.5) * 1.35, 0, 0);
      const pedestal = new THREE.Mesh(pedestalGeometry, pedestalMaterial);
      pedestal.position.y = -0.1;
      pedestal.userData.promotion = kind;
      slot.add(pedestal);

      const view = this.factory.create(kind, color, {
        contactShadows: false,
        idleAnimation: true,
        rankBadge: false,
      });
      view.container.scale.setScalar(0.78);
      for (const mesh of view.hitMeshes) mesh.userData.promotion = kind;
      slot.add(view.container);
      this.promotionViews.push(view);
      group.add(slot);
    });

    group.position.set(0, 2.6, 0);
    this.scene.add(group);
    this.promotionGroup = group;
    this.postfx.setCinematic(true);
    this.callbacks.onPromotionOpen(true);
  }

  private closePromotionPicker(): void {
    if (this.promotionGroup) {
      this.scene.remove(this.promotionGroup);
      this.promotionGroup.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (mesh.isMesh && mesh.geometry) mesh.geometry.dispose();
      });
      this.promotionGroup = null;
    }
    for (const view of this.promotionViews) view.dispose();
    this.promotionViews = [];
    this.postfx.setCinematic(false);
    this.callbacks.onPromotionOpen(false);
  }

  private requestPromotion(color: Faction): Promise<PieceKind> {
    this.buildPromotionPicker(color);
    return new Promise<PieceKind>((resolve) => {
      this.promotionResolve = (kind) => {
        this.promotionResolve = null;
        this.closePromotionPicker();
        resolve(kind);
      };
    });
  }

  // -------------------------------------------------------------- interaction

  private bindEvents(): void {
    this.controls.addEventListener("start", this.onManualCamera);
    this.controls.addEventListener("change", this.onManualCameraChange);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerdown", this.onPointerDown, true);
    this.canvas.addEventListener("lostpointercapture", this.onCaptureLost);
    window.addEventListener("pointercancel", this.onPointerCancel);
    window.addEventListener("blur", this.cancelPointer);
    window.addEventListener("keydown", this.onDragKey);
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("resize", this.handleResize);
    this.canvas.addEventListener("webglcontextlost", this.onContextLost);
    this.canvas.addEventListener("webglcontextrestored", this.onContextRestored);
  }

  private updatePointer(event: PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
  }

  /**
   * Resolves what the pointer is over.
   *
   * Figures are life-size humans, so a sculpt covers the squares *behind* it on
   * screen. Testing the tiles alone therefore hands back the wrong square as
   * soon as the player clicks a figure's body — the click silently lands two
   * ranks further up the board. Every figure carries an invisible collider, and
   * whichever of collider/tile the ray reaches first wins.
   */
  private pickTarget(exclude?: PieceView | null): { square: SquareId | null; piece: PieceView | null } {
    // A highlighted tile can sit behind the head of the selected pawn.
    // The destination wins even when a figure's collider is closer.
    const target = this.squareUnderRay();
    if (target && this.legalTargets.has(target)) {
      return { square: target, piece: this.pieces.get(target) ?? null };
    }
    // The foot of an occupied square is always selectable, even when a
    // taller model one rank closer overlaps it in perspective.
    if (target) {
      const occupant = this.pieces.get(target);
      const point = this.raycaster.ray.intersectPlane(this.boardPlane, new THREE.Vector3());
      if (occupant && occupant !== exclude && point && point.distanceToSquared(squareToWorld(target)) < 0.09) {
        return { square: target, piece: occupant };
      }
    }
    const colliders: THREE.Mesh[] = [];
    for (const piece of this.pieces.values()) {
      if (piece === exclude) continue;
      colliders.push(...piece.hitMeshes);
    }
    const pieceHit = this.raycaster.intersectObjects(colliders, false)[0] ?? null;
    const tileHit = this.raycaster.intersectObjects(this.board.tiles, false)[0] ?? null;

    if (pieceHit && (!tileHit || pieceHit.distance <= tileHit.distance)) {
      const piece = (pieceHit.object.userData.piece as PieceView | undefined) ?? null;
      const square = piece ? this.squareOf(piece) : null;
      if (square) return { square, piece };
    }

    const square = tileHit
      ? ((tileHit.object.userData.square as SquareId | undefined) ?? null)
      : this.squareUnderRay();
    return { square, piece: square ? (this.pieces.get(square) ?? null) : null };
  }

  private squareUnderRay(): SquareId | null {
    const point = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.boardPlane, point)) return null;
    return worldToSquare(point.x, point.z);
  }

  private squareOf(piece: PieceView): SquareId | null {
    for (const [square, view] of this.pieces) {
      if (view === piece) return square;
    }
    return null;
  }

  private onPointerMove = (event: PointerEvent): void => {
    if (!this.interactive) return;
    this.updatePointer(event);

    if (this.promotionGroup) {
      this.board.setHover(null);
      return;
    }

    const down = this.pointerDownAt;
    if (down?.held && event.pointerId === down.id) {
      if (!down.dragging && Math.hypot(event.clientX - down.x, event.clientY - down.y) >= 6) {
        down.dragging = true;
        this.selectWithTap(down.held.square, down.held.piece);
      }
      if (down.dragging) {
        const point = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(this.boardPlane, point)) {
          down.held.piece.container.position.copy(point);
        }
        const target = this.pickTarget(down.held.piece).square;
        this.board.setHover(target && this.legalTargets.has(target) ? target : null);
        this.canvas.style.cursor = "grabbing";
      }
      return;
    }

    const { square: hoveredSquare, piece } = this.pickTarget();
    const snapshot = this.controller.getSnapshot();
    const canTouch =
      piece !== null && this.controller.isHumanTurn() && piece.color === snapshot.turn && snapshot.status === "playing";

    if (this.hoveredPiece && this.hoveredPiece !== piece) {
      this.hoveredPiece.setHovered(false);
      this.hoveredPiece = null;
    }
    if (canTouch && piece) {
      if (this.hoveredPiece !== piece) audio.blip("hover");
      piece.setHovered(true);
      this.hoveredPiece = piece;
    }

    this.board.setHover(hoveredSquare);
    this.canvas.style.cursor =
      canTouch || (this.selected && hoveredSquare !== null && this.legalTargets.has(hoveredSquare))
        ? "pointer"
        : "default";
  };

  private onPointerDown = (event: PointerEvent): void => {
    if (!this.interactive || event.button !== 0 || !event.isPrimary || this.pointerDownAt) return;
    this.updatePointer(event);

    if (this.promotionGroup) {
      const meshes: THREE.Object3D[] = [];
      this.promotionGroup.traverse((node) => {
        if ((node as THREE.Mesh).isMesh) meshes.push(node);
      });
      const hits = this.raycaster.intersectObjects(meshes, false);
      let kind: PieceKind | undefined;
      for (const hit of hits) {
        let node: THREE.Object3D | null = hit.object;
        while (node && !kind) {
          kind = node.userData.promotion as PieceKind | undefined;
          node = node.parent;
        }
        if (kind) break;
      }
      if (kind && this.promotionResolve) {
        audio.blip("press");
        this.promotionResolve(kind);
      }
      return;
    }

    // Only a press on the figure starts a drag. Reserve precise geometry
    // picking for pointer-down, since the broad hover targets include tile space.
    let held: { square: SquareId; piece: PieceView } | undefined;
    if (this.controller.isHumanTurn()) {
      const turn = this.controller.getSnapshot().turn;
      const hits = [];
      for (const [square, piece] of this.pieces) {
        if (!this.tactical && !this.raycaster.intersectObjects(piece.hitMeshes, false).length) continue;
        const hit = this.tactical
          ? this.raycaster.intersectObjects(piece.hitMeshes, false)[0]
          : this.raycaster.intersectObject(piece.visual, true)[0];
        if (hit) hits.push({ distance: hit.distance, square, piece });
      }
      const front = hits.sort((a, b) => a.distance - b.distance)[0];
      if (front && front.piece.color === turn) held = front;
    }
    this.pointerDownAt = { id: event.pointerId, x: event.clientX, y: event.clientY, held, dragging: false };
    if (held) {
      // Receive this press before OrbitControls. Empty-board drags still orbit.
      event.stopImmediatePropagation();
      this.canvas.setPointerCapture(event.pointerId);
    }
  };

  private cancelPointer = (): void => {
    const down = this.pointerDownAt;
    this.pointerDownAt = null;
    if (!down?.held) return;
    if (down.dragging) {
      down.held.piece.container.position.copy(squareToWorld(down.held.square));
      this.board.setHover(null);
      this.canvas.style.cursor = "default";
    }
    if (this.canvas.hasPointerCapture(down.id)) this.canvas.releasePointerCapture(down.id);
  };

  private onPointerCancel = (event: PointerEvent): void => {
    if (this.pointerDownAt?.id === event.pointerId) this.cancelPointer();
  };

  private onCaptureLost = (event: PointerEvent): void => {
    if (this.pointerDownAt?.held) this.onPointerCancel(event);
  };

  private onDragKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && this.pointerDownAt?.held) {
      this.cancelPointer();
      this.clearSelection();
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    const down = this.pointerDownAt;
    if (!down || event.pointerId !== down.id) return;
    this.cancelPointer();
    if (!this.interactive) return;

    if (down.dragging && down.held) {
      this.updatePointer(event);
      const { piece, square: from } = down.held;
      const to = this.pickTarget(piece).square;
      if (this.selected === from && this.pieces.get(from) === piece &&
          this.controller.isHumanTurn() && to && this.legalTargets.has(to)) {
        void this.commitMove(from, to, piece);
      } else {
        this.clearSelection();
      }
      return;
    }
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 8) return;

    this.updatePointer(event);
    const { square, piece } = this.pickTarget();

    if (!square) {
      this.clearSelection();
      return;
    }

    const snapshot = this.controller.getSnapshot();
    if (snapshot.status !== "playing" || !this.controller.isHumanTurn()) return;

    if (this.selected && square !== this.selected) {
      if (this.legalTargets.has(square)) {
        void this.commitMove(this.selected, square);
        return;
      }
      if (piece && piece.color === snapshot.turn) this.selectWithTap(square, piece);
      else {
        void this.rejectMove(this.selected);
        this.clearSelection();
      }
      return;
    }

    if (this.selected === square) {
      this.clearSelection();
      return;
    }

    if (piece && piece.color === snapshot.turn) this.selectWithTap(square, piece);
  };

  /** Selecting by tap: the figure stands to attention with a dry wooden tick. */
  private selectWithTap(square: SquareId, piece: PieceView): void {
    this.select(square);
    audio.woodTap({
      pan: this.stereoPan(piece.container.position),
      weight: WOOD_WEIGHT[piece.kind],
      volume: 0.8,
      lift: true,
    });
  }

  private async commitMove(from: SquareId, to: SquareId, dropped: PieceView | null = null): Promise<void> {
    let promotion: PieceKind | undefined;
    if (this.controller.isPromotion(from, to)) {
      const color = this.controller.getSnapshot().turn;
      this.clearSelection();
      promotion = await this.requestPromotion(color);
    }
    // ONLINE: the sink hands the move to the relay and returns true because
    // it was SENT - the figure only walks when the server echoes it back. In
    // every offline mode the sink is null and this is the normal local path.
    if (this.moveSink) {
      const sent = this.moveSink(from, to, promotion);
      this.clearSelection();
      if (!sent) void this.rejectMove(from);
      return;
    }
    this.droppedPiece = dropped;
    try {
      const ok = await this.controller.tryMove(from, to, promotion);
      if (!ok) void this.rejectMove(from);
    } finally {
      this.droppedPiece = null;
    }
  }

  private select(square: SquareId): void {
    this.previewing = false;
    this.clearSelection();
    const piece = this.pieces.get(square);
    if (!piece) return;
    this.selected = square;
    piece.setSelected(true);
    this.board.setHighlight(square, "select");

    // Legal squares ripple outward from the piece so the fan of options reads
    // as one motion instead of 20 markers blinking on at once.
    const origin = squareToWorld(square);
    const targets = this.controller.legalTargets(square).map((target) => ({
      ...target,
      distance: squareToWorld(target.to).distanceTo(origin),
    }));
    targets.sort((a, b) => a.distance - b.distance);
    for (const target of targets) {
      this.legalTargets.set(target.to, target.capture);
      const delay = Math.min(target.distance * 0.02, 0.14);
      // Colour-coded by move type: red for captures, violet for promotions,
      // azure for castling, emerald for a quiet advance.
      const kind: HighlightKind = target.capture
        ? "capture"
        : target.promotion
          ? "promote"
          : target.castle
            ? "castle"
            : "move";
      this.board.setHighlight(target.to, kind, target.capture || target.promotion, delay);
    }

    // Everything the piece cannot reach falls into shadow so the lit squares
    // are unmistakable even when several of them share a colour.
    this.board.setShroud([square, ...targets.map((target) => target.to)], square);
    if (targets.length > 0) audio.blip("hover");
  }

  private clearSelection(): void {
    if (this.selected) {
      const piece = this.pieces.get(this.selected);
      piece?.setSelected(false);
    }
    this.selected = null;
    this.legalTargets.clear();
    this.previewing = false;
    this.board.setShroud(null);
    this.restoreBaseHighlights();
  }

  /** Re-lights the ambient markers (last move, check) after a transient state. */
  private restoreBaseHighlights(): void {
    this.board.clearHighlights();
    const snapshot = this.controller.getSnapshot();
    if (snapshot.lastMove) {
      this.board.setHighlight(snapshot.lastMove.from, "last");
      this.board.setHighlight(snapshot.lastMove.to, "last");
    }
    this.applyCheckHighlight(snapshot);
  }

  /**
   * Lights the two squares of a move picked from the move ledger. Ignored while
   * a piece is selected so it never fights the legal-move markers.
   */
  previewMove(move: { from: SquareId; to: SquareId } | null): void {
    if (this.selected) return;
    if (!move) {
      if (!this.previewing) return;
      this.previewing = false;
      this.restoreBaseHighlights();
      return;
    }
    this.board.clearHighlights();
    this.board.setHighlight(move.from, "hint", true);
    this.board.setHighlight(move.to, "hint", true);
    this.previewing = true;
  }

  private applyCheckHighlight(snapshot: GameSnapshot): void {
    for (const piece of this.pieces.values()) piece.setAlarm(0);
    if (!snapshot.inCheck || snapshot.status !== "playing") return;
    for (const [square, piece] of this.pieces) {
      if (piece.kind === "k" && piece.color === snapshot.turn) {
        piece.setAlarm(1);
        this.board.setHighlight(square, "check", true);
        break;
      }
    }
  }

  private onState(snapshot: GameSnapshot): void {
    this.applyCheckHighlight(snapshot);
    const intensity = snapshot.inCheck ? 1 : snapshot.captured.length >= 12 ? 0.6 : 0;
    audio.setIntensity(intensity);
  }

  // ------------------------------------------------------------------ options

  private requestedArena?: ArenaTheme;
  private readonly preparedMaps = new WeakSet<THREE.Group>();

  /** Compile the new backdrop against the current lights without blocking a draw. */
  private async compileMap(group: THREE.Group) {
    if (this.preparedMaps.has(group)) return;
    const target = this.postfx.enabled ? new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType }) : null;
    const previous = this.renderer.getRenderTarget();
    try {
      let ready: Promise<unknown>;
      try {
        this.renderer.setRenderTarget(target);
        ready = this.renderer.compileAsync(group, this.camera, this.scene);
      } finally {
        this.renderer.setRenderTarget(previous);
      }
      await Promise.race([ready, new Promise(resolve => setTimeout(resolve, 3500))]);
      this.preparedMaps.add(group);
    } catch (error) {
      console.warn("[scene] map precompile skipped", error);
    } finally {
      target?.dispose();
    }
  }

  /** Leave the old map playable until the selected scenery has been built. */
  async requestArena(theme: ArenaTheme) {
    if (theme === this.requestedArena) return;
    this.requestedArena = theme;
    if (theme === this.arena) return;
    const cancelled = () => this.disposed || this.requestedArena !== theme;
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    if (cancelled()) return;
    const map = await this.realms.prepare(theme, cancelled);
    if (map && !cancelled()) await this.compileMap(map);
    if (!cancelled()) this.setArena(theme);
  }

  setArena(theme: ArenaTheme): void {
    this.requestedArena = theme;
    if (theme === this.arena) return;
    const previousLook = ARENA_LOOKS[this.arena];
    this.arena = theme;
    const look = ARENA_LOOKS[theme];

    this.renderer.toneMappingExposure = look.exposure;
    (this.scene.background as THREE.Color).setHex(look.background);
    const fog = this.scene.fog as THREE.FogExp2 | null;
    if (fog) {
      fog.color.setHex(look.fog.color);
      fog.density = look.fog.density;
    }

    this.hall.applyArena(look);
    this.battlefield.applyArena(look);
    this.jungle.applyArena(look);
    this.forest.applyArena(look);
    this.realms.applyArena(look);
    this.battlefield.setVisible(!this.realms.group.visible);
    this.board.applyArena(look);
    this.postfx.setGrade(look.grade);
    this.postfx.setBloom(look.bloom);

    this.cameraLamp.color.setHex(look.lamp.color);
    this.cameraLamp.intensity = look.lamp.intensity;

    // Re-stage the strike against the new dressing, then put the void back.
    if (this.tactical) {
      this.restoreWorld();
      this.strikeWorld();
      this.applyTacticalAtmosphere();
    }

    // Machine Ruins, Rune Hall, Hollow Mire and Dusk share the same reflection rig.
    if (previousLook.environment !== look.environment) {
      const previous = this.scene.environment;
      this.scene.environment = buildEnvironmentMap(this.renderer, look);
      disposeEnvironment(previous);
    }
    this.scene.environmentIntensity = look.environment.intensity;
    // A different hall can bring a different set of lights (a no-op otherwise).
    void this.rehearseEffects();
  }

  /** The map currently staged. */
  getArena(): ArenaTheme {
    return this.arena;
  }

  /**
   * Marks the active preset as an explicit player choice (or releases it).
   * While pinned, sampleFps never steps the preset down: the player said so.
   */
  setUserQualityPin(pinned: boolean): void {
    if (this.userQualityPin === pinned) return;
    this.userQualityPin = pinned;
    this.lastQualityStepAt = performance.now();
    if (this.resolutionScale !== 1) {
      this.resolutionScale = 1;
      this.handleResize();
    }
  }

  setQuality(preset: QualityPreset): void {
    if (preset === this.preset) return;
    this.preset = preset;
    this.resolutionScale = 1;
    const settings = QUALITY_SETTINGS[preset];
    this.renderer.shadowMap.enabled = settings.shadows;
    this.hall.applyQuality(preset);
    this.battlefield.applyQuality(preset);
    this.jungle.applyQuality(preset);
    this.forest.applyQuality(preset);
    this.postfx.setPreset(preset);
    this.impact.configure(settings.captureParticles, settings.bloom);
    setPieceGlowGain(this.postfx.enabled ? POST_GLOW_GAIN : 1);
    this.handleResize();
    this.rebuildPieces();
    if (this.tactical) {
      this.restoreWorld();
      this.strikeWorld();
    }
  }

  /** Rebuilds every figure from the chess core (used after undo). */
  resync(): void {
    this.blood.clear();
    this.rebuildPieces();
    const snapshot = this.controller.getSnapshot();
    if (snapshot.lastMove) {
      this.board.setHighlight(snapshot.lastMove.from, "last");
      this.board.setHighlight(snapshot.lastMove.to, "last");
    }
    this.applyCheckHighlight(snapshot);
  }

  setCaptureCinematics(enabled: boolean): void {
    this.captureCinematics = enabled;
  }

  /** Kill zoom on/off (Settings). Off leaves the capture camera as it was. */
  setKillZoom(enabled: boolean): void {
    this.killZoomEnabled = enabled;
    if (!enabled) this.killZoom.target = 0;
  }

  /** Replay speed for every animation (1 = as authored). */
  setPlaybackRate(rate: number): void {
    this.playbackRate = Math.min(4, Math.max(0.25, Number.isFinite(rate) ? rate : 1));
  }

  private beginKillZoom(attacker: PieceView, defender: PieceView): void {
    const zoom = this.killZoom;
    zoom.attacker = attacker;
    zoom.defender = defender;
    zoom.away.copy(duelDirection(
      this.camera.position.clone().sub(this.controls.target),
      attacker.container.position, defender.container.position,
    ));
    zoom.distance = 0;
    zoom.target = 1;
  }

  /** Draw-only camera. Hold the last fight framing when the victim is thrown away. */
  private applyKillZoom(delta: number): void {
    const zoom = this.killZoom;
    const { attacker, defender } = zoom;
    if (!attacker || !defender) return;
    const rate = zoom.target ? 6.5 : 3.8;
    zoom.amount = THREE.MathUtils.damp(zoom.amount, zoom.target, rate, delta);
    if ((!zoom.target && zoom.amount < 0.002) || !attacker.container.parent) {
      zoom.amount = 0;
      zoom.attacker = zoom.defender = null;
      return;
    }
    if (this.tactical) return;

    if (!zoom.distance || (zoom.target && !defender.isSlain && defender.container.parent)) {
      const shot = fitDuel(
        attacker.container.position, defender.container.position,
        attacker.displayedHeight, defender.displayedHeight,
        zoom.away, this.camera.getEffectiveFOV(), this.camera.aspect,
      );
      const first = !zoom.distance;
      zoom.focus.lerp(shot.focus, first ? 1 : 1 - Math.exp(-delta * 18));
      // Widen immediately for separation, but ease into the tighter shot.
      zoom.distance = Math.max(shot.distance,
        THREE.MathUtils.damp(zoom.distance, shot.distance, 9, delta));
    }
    const eased = THREE.MathUtils.smoothstep(zoom.amount, 0, 1);
    const eye = this.camera.position;
    this.zoomSaved.position.copy(eye);
    this.zoomSaved.quaternion.copy(this.camera.quaternion);
    this.zoomSaved.active = true;
    const target = this.controls.target.clone().lerp(zoom.focus, eased);
    const orbit = eye.clone().sub(this.controls.target);
    const distance = THREE.MathUtils.lerp(orbit.length(), zoom.distance, eased);
    const direction = orbit.normalize().lerp(zoom.away, eased).normalize();
    eye.copy(target).addScaledVector(direction, distance);
    this.camera.lookAt(target);
  }

  setRotateBoard(enabled: boolean): void {
    this.rotateBoard = enabled;
  }

  /** Floating rank crests above every figure on the board. */
  /** Player's Brightness setting: 1 is as staged, 0.6-1.6 allowed. */
  private brightness = 1;

  setBrightness(value: number): void {
    this.brightness = Math.min(1.6, Math.max(0.6, Number.isFinite(value) ? value : 1));
  }

  setRankBadges(enabled: boolean): void {
    if (this.rankBadges === enabled) return;
    this.rankBadges = enabled;
    for (const piece of this.pieces.values()) piece.setBadgeEnabled(enabled);
    for (const piece of this.motion) piece.setBadgeEnabled(enabled);
    for (const piece of this.captured) piece.setBadgeEnabled(enabled);
  }

  /**
   * Showcase presentation for computer-vs-computer demos: cinematic grading and
   * a slow orbit, while the viewer keeps full control of the camera.
   */
  /** Lets the showcase camera orbit on its own, or holds it where it is. */
  setShowcaseOrbit(on: boolean): void {
    this.showcaseOrbit = on;
    if (!on) this.controls.autoRotate = false;
  }

  setShowcase(active: boolean, orbitSpeed = 0.32): void {
    if (this.showcase === active && this.showcaseOrbitSpeed === orbitSpeed) return;
    this.showcase = active;
    this.showcaseOrbitSpeed = orbitSpeed;
    this.postfx.setCinematic(active);
    if (!active) this.controls.autoRotate = false;
  }

  setAttract(active: boolean): void {
    this.attract = active;
    this.postfx.setCinematic(active);
    if (active) {
      this.controls.enabled = false;
      void this.moveCameraTo(CAMERA_SHOTS.cinematic, 2);
    } else {
      this.controls.enabled = this.interactive;
    }
  }

  /**
   * Optional interceptor for committed moves. When set (online play) the board
   * does NOT apply the move locally - it hands it to the relay and waits for
   * the authoritative echo. Returns true when the move was dispatched.
   */
  setMoveSink(sink: ((from: SquareId, to: SquareId, promotion?: PieceKind) => boolean) | null): void {
    this.moveSink = sink;
  }

  setInteractive(interactive: boolean): void {
    if (!interactive) this.cancelPointer();
    this.interactive = interactive;
    this.controls.enabled = interactive && !this.introPlaying && !this.attract;
    if (!interactive) {
      this.clearSelection();
      this.hoveredPiece?.setHovered(false);
      this.hoveredPiece = null;
    }
  }

  handleResize = (): void => {
    const parent = this.canvas.parentElement;
    const width = parent?.clientWidth ?? window.innerWidth;
    const height = parent?.clientHeight ?? window.innerHeight;
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    // Portrait viewports lose horizontal coverage against the authored shots;
    // recover it here so every file stays reachable after a rotation.
    this.applyFraming();
    const ratio = boardRatio(width, height, window.devicePixelRatio, this.preset, this.resolutionScale);
    this.renderer.setDrawingBufferSize(width, height, ratio);
    this.postfx.setSize(width, height);
  };

  private onManualCamera = (): void => {
    this.lastManualCameraAt = this.elapsed;
  };

  /** Damping keeps firing `change` after a drag; only count real user input. */
  private onManualCameraChange = (): void => {
    if (this.controls.autoRotate || this.orbiting) return;
    this.lastManualCameraAt = this.elapsed;
  };

  private onContextLost = (event: Event): void => {
    event.preventDefault();
    this.running = false;
    cancelAnimationFrame(this.frameId);
    this.callbacks.onContextLost();
  };

  private onContextRestored = (): void => {
    this.postfx.setPreset(this.preset);
    this.handleResize();
    this.start();
  };

  /** The lights and output the effect programs were last compiled for. */
  private rehearsedFor = "";
  /** Rehearsals run one at a time: each puts the random streams back as it found them. */
  private rehearsal: Promise<void> = Promise.resolve();

  /**
   * Compiles every battle effect's programs before the first capture fires it
   * (effectRehearsal), for the lights and output the hall has now. A lit
   * program is keyed on the light set, so this runs again when that changes.
   */
  private rehearseEffects(): Promise<void> {
    this.rehearsal = this.rehearsal.then(() => this.rehearseEffectsNow()).catch(() => undefined);
    return this.rehearsal;
  }

  private async rehearseEffectsNow(): Promise<void> {
    const lights: string[] = [];
    this.scene.traverseVisible((node) => {
      const light = node as THREE.Light;
      if (light.isLight) lights.push(`${light.type}${light.castShadow ? "*" : ""}`);
    });
    const key = `${lights.sort().join()}|${this.postfx.enabled}|${this.renderer.shadowMap.enabled}`;
    if (key === this.rehearsedFor) return;
    this.rehearsedFor = key;
    // Any bound target keys as the linear working space (the post target).
    const linear = this.postfx.enabled ? new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType }) : null;
    try {
      await rehearseEffects({
        eye: this.camera.position,
        floor: BOARD_TOP,
        particles: QUALITY_SETTINGS[this.preset].captureParticles,
        compile: (object) => {
          const prevTarget = this.renderer.getRenderTarget();
          this.renderer.setRenderTarget(linear);
          try {
            this.renderer.compile(object, this.camera, this.scene);
          } finally {
            this.renderer.setRenderTarget(prevTarget);
          }
        },
      });
    } catch (error) {
      console.warn("[scene] effect rehearsal skipped", error);
    } finally {
      linear?.dispose();
    }
  }

  /**
   * Hands the driver every forward program the figures can need without
   * waiting on it (KHR_parallel_shader_compile builds them on its own threads):
   * the standing board, and the faded variants a captured figure switches to
   * (PieceView.fadeVariantMaterials). Left to the first frame that drew them,
   * each blocked the game for 0.3-3 s on Direct3D - on the first capture of
   * every figure type, and on every new army or quality rebuild, where the
   * whole set then compiled one after another instead of side by side.
   */
  /** Both outputs' programs for everything in the graph, waited on without blocking. */
  private async compileBoardAsync(): Promise<void> {
    const linear = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType });
    const prevTarget = this.renderer.getRenderTarget();
    const hidden: THREE.Object3D[] = [];
    const waits: Promise<unknown>[] = [];
    this.holdFrames = true;
    try {
      // As in prewarmShaders: hidden objects are compiled too, lights untouched.
      this.scene.traverse((node) => {
        if (!(node as THREE.Light).isLight && node.visible === false) {
          hidden.push(node);
          node.visible = true;
        }
      });
      for (const target of [linear, null]) {
        this.renderer.setRenderTarget(target);
        waits.push(this.renderer.compileAsync(this.scene, this.camera));
      }
    } catch (error) {
      console.warn("[scene] parallel compile skipped", error);
    } finally {
      for (const node of hidden) node.visible = false;
      this.renderer.setRenderTarget(prevTarget);
    }
    try {
      // Never wait forever on a driver that does not report progress.
      await Promise.race([Promise.all(waits), new Promise((resolve) => setTimeout(resolve, 30000))]);
    } finally {
      this.holdFrames = false;
      linear.dispose();
    }
  }

  private queuePrograms(spaces: THREE.ColorSpace[] = [this.postfx.enabled ? THREE.LinearSRGBColorSpace : THREE.SRGBColorSpace]): void {
    const figures = [...this.allPieces(), ...this.promotionViews];
    const faded = figures.flatMap((piece) => piece.fadeVariantMaterials());
    const wasTransparent = faded.map((material) => material.transparent);
    const prevTarget = this.renderer.getRenderTarget();
    // Any bound target keys as the linear working space (the post target).
    const linear = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType });
    try {
      for (const space of spaces) {
        this.renderer.setRenderTarget(space === THREE.SRGBColorSpace ? null : linear);
        this.renderer.compile(this.scene, this.camera);
        if (!faded.length) continue;
        for (const material of faded) material.transparent = true;
        // Lit by the hall: the scene is the target whose lights key the program.
        for (const piece of figures) this.renderer.compile(piece.container, this.camera, this.scene);
        faded.forEach((material, index) => { material.transparent = wasTransparent[index]; });
      }
    } catch (error) {
      console.warn("[scene] program queue skipped", error);
    } finally {
      faded.forEach((material, index) => {
        material.transparent = wasTransparent[index];
        // compile() left the faded program bound; pick the standing one again.
        material.needsUpdate = true;
      });
      this.renderer.setRenderTarget(prevTarget);
      linear.dispose();
    }
  }

  /**
   * Compile every shader permutation the hall will need BEFORE the first
   * playable frame, while the loading screen is still up.
   *
   * Lazy compilation mid-play is the number one cause of multi-second
   * stalls in a Three.js game - the frame that first draws a dissolving
   * figure or a spell billboard pays for the whole program build.
   *
   * Three folds outputColorSpace AND toneMapping into the program cache
   * key and reads both off the CURRENTLY BOUND target, so compiling
   * against the canvas can produce the wrong variant. We bind a scratch
   * target that mirrors the real one first.
   *
   * Prewarm must also be simulation-transparent: the clock, the elapsed
   * accumulator and the frame-time buffer are snapshotted and restored, so
   * a capture taken after prewarm is identical to one taken without it.
   *
   * `covered`: the loading screen hides the canvas, so it may be drawn to.
   */
  private prewarmShaders(covered = false): number {
    const started = performance.now();
    const before = this.renderer.info.programs?.length ?? 0;

    // Snapshot simulation state - prewarm must not advance the game.
    const snapElapsed = this.elapsed;
    const snapLastFrame = this.lastFrameTime;
    const snapFrames = this.probeFrameTimes.slice();
    const prevTarget = this.renderer.getRenderTarget();

    // Materials on hidden objects are skipped by compile(), so their program
    // is built the first time the object is revealed - a multi-hundred-ms
    // stall mid-play. Force everything visible for the compile, then restore.
    // Lights are NEVER touched: changing the visible light count rewrites the
    // program key of every lit material in the scene.
    const hidden: THREE.Object3D[] = [];
    this.scene.traverse((node) => {
      if ((node as THREE.Light).isLight) return;
      if (node.visible === false) {
        hidden.push(node);
        node.visible = true;
      }
    });

    try {
      // Forward lit pass for everything currently in the graph, in both
      // outputs, plus the faded variants captures switch to. Two colour
      // spaces, deliberately: three.js folds outputColorSpace into the program
      // key - the linear working space under ANY bound target (the HDR post
      // target), sRGB straight to the canvas (no post, or post force-disabled).
      // Queued on the driver's parallel compiler; the render below only waits
      // on the programs the current output actually draws with. Mid-game,
      // only that output: each pass re-keys every material in the hall.
      this.queuePrograms(covered ? [THREE.LinearSRGBColorSpace, THREE.SRGBColorSpace] : undefined);

      // Shadow/depth variants are a different program key and compile() does
      // not reach them, so render throwaway frames - into a scratch target
      // when post is on, else to the canvas the loading screen still covers.
      const size = this.renderer.getSize(new THREE.Vector2());
      const w = Math.max(2, Math.floor(size.x / 4));
      const h = Math.max(2, Math.floor(size.y / 4));

      // Shadow depth programs are only built for maps the renderer refreshes
      // on that frame. Force every shadow map to refresh across the warm so
      // the DEPTH_PACKING / PERSPECTIVE_CAMERA permutations are compiled here
      // rather than the first time a light's shadow updates during play.
      type ShadowLight = THREE.DirectionalLight | THREE.PointLight | THREE.SpotLight;
      const shadowLights: ShadowLight[] = [];
      this.scene.traverse((node) => {
        if (node instanceof THREE.DirectionalLight || node instanceof THREE.PointLight || node instanceof THREE.SpotLight) shadowLights.push(node);
      });
      const autoUpdateWas = this.renderer.shadowMap.autoUpdate;
      this.renderer.shadowMap.autoUpdate = true;

      // One output only. The old loop warmed a second "sRGB" scratch target,
      // but any bound target keys as linear, so it rebuilt the linear set -
      // and without post the linear set is never drawn at all: seconds of
      // blocking Direct3D compiles at load and again after warmClips(), mid-game.
      // Mid-game without post there is nothing to render-warm: a frame drawn
      // to the canvas then would show, and the queue above covers the rest.
      const scratch = this.postfx.enabled
        ? new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType })
        : null;
      this.renderer.setRenderTarget(scratch);
      // Two passes: the first builds the programs, the second catches any
      // permutation that only appears once a shadow map has been allocated.
      for (let pass = 0; pass < (scratch || covered ? 2 : 0); pass++) {
        for (const light of shadowLights) {
          if (light.shadow) light.shadow.needsUpdate = true;
        }
        this.renderer.render(this.scene, this.camera);
      }
      this.renderer.setRenderTarget(prevTarget);
      scratch?.dispose();

      this.renderer.shadowMap.autoUpdate = autoUpdateWas;
      for (const light of shadowLights) {
        if (light.shadow) light.shadow.needsUpdate = true;
      }
    } catch (error) {
      console.warn("[scene] prewarm skipped", error);
      this.renderer.setRenderTarget(prevTarget);
    }

    // Restore visibility exactly as it was - prewarm must be invisible to
    // both the simulation and the next rendered frame.
    for (const node of hidden) node.visible = false;

    // Restore simulation state so nothing downstream drifted.
    this.elapsed = snapElapsed;
    this.lastFrameTime = snapLastFrame;
    this.probeFrameTimes = snapFrames;

    const after = this.renderer.info.programs?.length ?? 0;
    const ms = performance.now() - started;
    this.prewarmReport = {
      ran: true,
      ms,
      programsBefore: before,
      programsAfter: after,
      compiled: Math.max(0, after - before),
    };
    return ms;
  }

  dispose(): void {
    // Shared surface-detail maps are module-cached across the scene, so
    // they are not owned by any one subsystem's disposable list.
    disposeSurfaces();
    disposeDinoSkin();
    disposeDinoDetail();
    this.hushCues();
    this.disposed = true;
    this.running = false;
    cancelAnimationFrame(this.frameId);
    this.tweens.cancelAll();
    this.controller.setAnimator(null);
    this.controls.removeEventListener("start", this.onManualCamera);
    this.controls.removeEventListener("change", this.onManualCameraChange);
    this.cancelPointer();
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown, true);
    this.canvas.removeEventListener("lostpointercapture", this.onCaptureLost);
    window.removeEventListener("pointercancel", this.onPointerCancel);
    window.removeEventListener("blur", this.cancelPointer);
    window.removeEventListener("keydown", this.onDragKey);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("resize", this.handleResize);
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    this.closePromotionPicker();
    for (const piece of this.pieces.values()) piece.dispose();
    for (const piece of this.captured) piece.dispose();
    this.pieces.clear();
    this.captured = [];
    this.blood.dispose();
    this.stable.dispose();
    this.effects.dispose();
    this.impact.dispose();
    this.spellLights.dispose();
    disposeStrikeAssets();
    disposeMeteorAssets();
    this.board.dispose();
    this.hall.dispose();
    this.battlefield.dispose();
    this.jungle.dispose();
    this.forest.dispose();
    this.realms.dispose();
    this.factory.dispose();
    // The env map was never freed on teardown, only on arena swap.
    disposeEnvironment(this.scene.environment);
    this.scene.environment = null;
    this.postfx.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    // Hand the GPU context back. Browsers cap the number of live WebGL
    // contexts, so repeated menu<->game routing without this eventually
    // evicts a live context and blacks out the scene.
    try {
      this.renderer.forceContextLoss();
    } catch {
      /* context already gone */
    }
  }
}
