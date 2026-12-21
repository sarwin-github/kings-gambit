import { Chess, type Move, type Square } from "chess.js";

import { withWatchdog } from "./combatMachine";
import { Emitter } from "./emitter";
import {
  type Animator,
  type CapturedPiece,
  type ClockState,
  type DemoOptions,
  type Difficulty,
  type Faction,
  type GameMode,
  type GameResult,
  type GameSnapshot,
  type HistoryRow,
  type LedgerMove,
  type MoveEvent,
  type PieceKind,
  type ReplayState,
  type SquareId,
  PIECE_VALUE,
} from "./types";
import { AiClient } from "../ai/aiClient";

export interface StartOptions {
  mode: GameMode;
  difficulty: Difficulty;
  playerColor: Faction;
  clockMinutes: number | null;
  /** Only read when `mode === "demo"`. */
  demo?: DemoOptions;
  /**
   * Staged starting position for deterministic review states. Invalid FEN
   * falls back to the standard opening rather than throwing.
   */
  fen?: string | null;
}

export const DEFAULT_DEMO: DemoOptions = {
  white: "medium",
  black: "medium",
  speed: 1,
  autoRematch: true,
};

/** How long the board sits on the final position before the next showcase game. */
const DEMO_REMATCH_DELAY_MS = 6500;

interface ControllerEvents {
  state: GameSnapshot;
  move: MoveEvent;
  check: Faction;
  gameover: GameResult;
  reset: StartOptions;
  illegal: { from: SquareId; to: SquareId };
  /** The position changed without a move to animate (replay seek): redraw it. */
  jump: number;
}

/** Pause between replayed moves at 1x, before the speed is applied. */
const REPLAY_GAP_MS = 700;

interface Replay extends ReplayState {
  /** Position the game started from. */
  startFen: string;
  /** Every move of the finished game, in order. */
  moves: { from: SquareId; to: SquareId; promotion?: string }[];
  /** The finished game, restored when the replay ends. */
  finished: Chess;
}

const CLOCK_TICK_MS = 100;

/**
 * Ceiling on a single animated move.
 *
 * The longest authored beat (a royal execution with the pillar held over the
 * condemned) runs well under three seconds, so this is generous headroom rather
 * than a tight budget - it only ever fires on a genuine stall.
 */
const ANIMATION_WATCHDOG_MS = 12_000;

/**
 * Owns all chess state. Rendering, audio and UI subscribe to it; it knows
 * nothing about three.js or the DOM.
 */
export class GameController extends Emitter<ControllerEvents> {
  private chess = new Chess();
  private ai = new AiClient();
  private animator: Animator | null = null;
  private clockTimer: ReturnType<typeof setInterval> | null = null;
  private rematchTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTickAt = 0;
  private generation = 0;
  private paused = false;
  private demoRound = 1;
  private opening = Math.floor(Math.random() * 8);
  /** Times the animator had to be force-released. Non-zero is a defect signal. */
  private animationTimeouts = 0;
  /** Resolvers waiting for the showcase to leave the paused state. */
  private resumeWaiters: (() => void)[] = [];
  /** Online only: both seats are filled and the relay accepts moves. */
  private networkReady = false;

  private status: GameSnapshot["status"] = "idle";
  private options: StartOptions = {
    mode: "ai",
    difficulty: "medium",
    playerColor: "w",
    clockMinutes: null,
  };
  private clock: ClockState = { enabled: false, initialMs: 0, whiteMs: 0, blackMs: 0 };
  private result: GameResult | null = null;
  private thinking = false;
  private busy = false;
  /** Where the current game began (a staged FEN or the standard opening). */
  private startFen = new Chess().fen();
  private replay: Replay | null = null;
  /** Bumped by every replay seek or exit: a running playback loop stops. */
  private replayToken = 0;
  private replayLooping = false;
  private snapshot: GameSnapshot = this.buildSnapshot();

  /** The renderer registers an async animator; moves wait for it to finish. */
  setAnimator(animator: Animator | null): void {
    this.animator = animator;
  }

  getSnapshot(): GameSnapshot {
    return this.snapshot;
  }

  /** Resolve the real attacker even when a quiet move uncovered the check. */
  checkingPieces(king: SquareId): SquareId[] {
    return this.chess.attackers(king as Square, this.chess.turn() === "w" ? "b" : "w");
  }

  getBoard(): { square: SquareId; kind: PieceKind; color: Faction }[] {
    const out: { square: SquareId; kind: PieceKind; color: Faction }[] = [];
    for (const row of this.chess.board()) {
      for (const cell of row) {
        if (!cell) continue;
        out.push({ square: cell.square, kind: cell.type as PieceKind, color: cell.color as Faction });
      }
    }
    return out;
  }

  /**
   * Destinations for a piece, deduplicated by square (a promotion generates one
   * move per candidate piece) and tagged so the board can colour-code them.
   */
  legalTargets(from: SquareId): { to: SquareId; capture: boolean; castle: boolean; promotion: boolean }[] {
    const moves = this.chess.moves({ square: from as Square, verbose: true }) as Move[];
    const targets = new Map<SquareId, { to: SquareId; capture: boolean; castle: boolean; promotion: boolean }>();
    for (const move of moves) {
      const existing = targets.get(move.to);
      const entry = existing ?? { to: move.to, capture: false, castle: false, promotion: false };
      entry.capture = entry.capture || move.flags.includes("c") || move.flags.includes("e");
      entry.castle = entry.castle || move.flags.includes("k") || move.flags.includes("q");
      entry.promotion = entry.promotion || move.flags.includes("p");
      targets.set(move.to, entry);
    }
    return [...targets.values()];
  }

  isPromotion(from: SquareId, to: SquareId): boolean {
    const moves = this.chess.moves({ square: from as Square, verbose: true }) as Move[];
    return moves.some((move) => move.to === to && move.flags.includes("p"));
  }

  pieceAt(square: SquareId): { kind: PieceKind; color: Faction } | null {
    const piece = this.chess.get(square as Square);
    if (!piece) return null;
    return { kind: piece.type as PieceKind, color: piece.color as Faction };
  }

  isHumanTurn(): boolean {
    if (this.status !== "playing" || this.busy) return false;
    if (this.options.mode === "attract" || this.options.mode === "demo") return false;
    if (this.options.mode === "hotseat") return true;
    // ONLINE: the seat colour is playerColor, and the board stays locked until
    // the relay reports both seats filled. Without that second guard the host
    // could move into an empty hall before an opponent arrived.
    if (this.options.mode === "online" && !this.networkReady) return false;
    return this.chess.turn() === this.options.playerColor;
  }

  // ------------------------------------------------------------ online seams
  //
  // In online mode the RELAY is authoritative. The controller keeps its own
  // chess.js instance purely so the board, ledger and animations have something
  // local to read - every move still round-trips through the server, and any
  // disagreement is resolved by `syncToFen`, never by the local copy.

  /** Gates the board until the relay reports two seated players. */
  setNetworkReady(ready: boolean): void {
    if (this.networkReady === ready) return;
    this.networkReady = ready;
    this.publish();
  }

  isNetworkReady(): boolean {
    return this.networkReady;
  }

  /**
   * Plays a move the SERVER has already validated. Bypasses the local turn
   * check on purpose - the mover is the opponent, so `isHumanTurn()` is false
   * by definition.
   */
  async applyRemoteMove(from: SquareId, to: SquareId, promotion?: PieceKind): Promise<boolean> {
    if (this.status !== "playing") return false;
    return this.play(from, to, promotion);
  }

  /**
   * Divergence recovery. If the relay's FEN is not the position we hold, the
   * local board is wrong and gets rebuilt from the authoritative one. Returns
   * true when a correction actually happened, so the renderer can resync.
   */
  syncToFen(fen: string): boolean {
    if (this.chess.fen() === fen) return false;
    try {
      const next = new Chess();
      next.load(fen);
      this.chess = next;
    } catch (error) {
      console.warn("[game] relay sent an unloadable FEN", error);
      return false;
    }
    console.warn("[game] local board diverged from the relay - resynced");
    this.busy = false;
    this.publish();
    // The authoritative position may be the one that ended the game.
    this.checkEnd();
    return true;
  }

  /** The relay declared the result (resignation, timeout, abandonment). */
  applyRemoteResult(result: GameResult): void {
    if (this.status === "over") return;
    this.finish(result);
  }

  /** Mirrors the server clock. The relay owns time in online mode. */
  applyRemoteClock(clock: ClockState): void {
    if (this.options.mode !== "online") return;
    this.clock = { ...clock };
    this.publish();
  }

  start(options: StartOptions): void {
    this.generation += 1;
    this.replay = null;
    this.replayToken += 1;
    this.ai.cancel();
    this.clearRematchTimer();
    this.releasePause();
    this.paused = false;
    if (options.mode !== "demo" || this.options.mode !== "demo") this.demoRound = 1;
    this.options = options.mode === "demo" ? { ...options, demo: options.demo ?? DEFAULT_DEMO } : options;
    this.chess = new Chess();
    if (options.fen) {
      try {
        this.chess.load(options.fen);
      } catch (error) {
        console.warn("[game] ignoring invalid staged FEN", error);
        this.chess = new Chess();
      }
    }
    this.startFen = this.chess.fen();
    if (options.mode === "demo" || options.mode === "attract") {
      // Odd offsets always change the first move between consecutive games.
      this.opening = (this.opening + 1 + 2 * Math.floor(Math.random() * 4)) % 8;
    }
    this.status = "playing";
    this.result = null;
    this.thinking = false;
    this.busy = false;
    const ms = options.clockMinutes ? options.clockMinutes * 60_000 : 0;
    this.clock = {
      enabled: options.clockMinutes !== null,
      initialMs: ms,
      whiteMs: ms,
      blackMs: ms,
    };
    this.animationTimeouts = 0;
    if (options.mode !== "online") this.networkReady = false;
    this.emit("reset", options);
    this.publish();
    // A staged FEN may already be terminal (review states, shared positions).
    // Evaluate before starting a clock or dispatching an engine search.
    if (this.checkEnd()) return;
    this.startClock();
    void this.maybeRunEngine();
  }

  stop(): void {
    this.generation += 1;
    this.replay = null;
    this.replayToken += 1;
    this.ai.cancel();
    this.clearRematchTimer();
    this.stopClock();
    this.status = "idle";
    this.thinking = false;
    this.busy = false;
    this.paused = false;
    this.releasePause();
    this.publish();
  }

  // ------------------------------------------------------- showcase controls

  /**
   * Halts the showcase between plies. A search already in flight is allowed to
   * finish, but its move is held back until playback resumes.
   */
  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      this.stopClock();
    } else {
      this.releasePause();
      this.startClock();
    }
    this.publish();
    if (!paused) void this.maybeRunEngine();
  }

  togglePaused(): void {
    this.setPaused(!this.paused);
  }

  isPaused(): boolean {
    return this.paused;
  }

  /** Diagnostics for the QA gate: how often the animator had to be released. */
  getAnimationTimeouts(): number {
    return this.animationTimeouts;
  }

  /** Live pacing change — takes effect on the next ply. */
  setDemoSpeed(speed: number): void {
    if (!this.options.demo) return;
    this.options = { ...this.options, demo: { ...this.options.demo, speed: clamp(speed, 0.25, 4) } };
    this.publish();
  }

  setDemoAutoRematch(autoRematch: boolean): void {
    if (!this.options.demo) return;
    this.options = { ...this.options, demo: { ...this.options.demo, autoRematch } };
    if (!autoRematch) this.clearRematchTimer();
    this.publish();
  }

  /** Restart the showcase immediately with the same settings. */
  restartDemo(): void {
    if (this.options.mode !== "demo") return;
    this.demoRound += 1;
    this.start({ ...this.options });
  }

  private releasePause(): void {
    const waiters = this.resumeWaiters;
    this.resumeWaiters = [];
    for (const resolve of waiters) resolve();
  }

  private async waitWhilePaused(): Promise<void> {
    while (this.paused && this.status === "playing") {
      await new Promise<void>((resolve) => this.resumeWaiters.push(resolve));
    }
  }

  private clearRematchTimer(): void {
    if (this.rematchTimer !== null) {
      clearTimeout(this.rematchTimer);
      this.rematchTimer = null;
    }
  }

  async tryMove(from: SquareId, to: SquareId, promotion?: PieceKind): Promise<boolean> {
    if (!this.isHumanTurn()) return false;
    return this.play(from, to, promotion);
  }

  private async play(from: SquareId, to: SquareId, promotion?: PieceKind): Promise<boolean> {
    let move: Move | null = null;
    try {
      move = this.chess.move({ from, to, promotion: promotion ?? "q" }) as Move;
    } catch {
      move = null;
    }
    if (!move) {
      this.emit("illegal", { from, to });
      return false;
    }
    await this.commit(move);
    return true;
  }

  private async commit(move: Move): Promise<void> {
    const generation = this.generation;
    this.busy = true;

    const capture = this.buildCapture(move);
    const rook = this.buildRookTrip(move);
    const inCheck = this.chess.isCheck();
    const gameOver = this.chess.isGameOver();

    const event: MoveEvent = {
      color: move.color as Faction,
      kind: move.piece as PieceKind,
      from: move.from,
      to: move.to,
      san: move.san,
      capture,
      rook,
      promotion: (move.promotion as PieceKind | undefined) ?? null,
      isCheck: inCheck,
      isGameOver: gameOver,
    };

    this.publish();
    this.emit("move", event);
    if (inCheck) this.emit("check", this.chess.turn() as Faction);

    if (this.animator) {
      // WATCHDOG - the structural fix for the queen-freeze class of bug.
      //
      // The animator resolves its promises from inside the render loop. If that
      // loop stops (backgrounded tab, a throwing effect, tweens cancelled
      // mid-flight) those promises never settle, this await blocks forever, and
      // `busy` stays true - the game is then permanently unresponsive with no
      // error anywhere. Bounding it means a broken animation costs a dropped
      // flourish, never the turn.
      // A slowed replay plays its animations longer: widen the ceiling with it.
      const ceiling = (ANIMATION_WATCHDOG_MS + (event.san.endsWith("#") ? 8000 : 0)) / Math.min(1, this.replay?.speed ?? 1);
      const finished = await withWatchdog(this.animator(event), ceiling, () => {
        this.animationTimeouts += 1;
        console.warn(
          `[game] animator exceeded ${ceiling}ms on ${event.san} - releasing the turn`,
        );
      });
      if (!finished) {
        // The board state is already authoritative (chess.js applied the move
        // before the animation started), so play continues from a correct
        // position even though the flourish was cut short.
        this.emit("state", this.snapshot);
      }
    }
    if (generation !== this.generation) return;

    this.busy = false;
    this.publish();

    // A replay only re-shows the game: it never ends it again or asks the
    // engine for a reply.
    if (this.replay) return;
    if (this.checkEnd()) return;
    void this.maybeRunEngine();
  }

  // ------------------------------------------------------------------ replay

  /**
   * Watch the finished game again from its first move. The board goes back to
   * the opening and every move is played through the animator, battles and
   * all; the result stands throughout and is restored by exitReplay().
   */
  startReplay(): boolean {
    if (!this.canReplay()) return false;
    this.generation += 1;
    this.ai.cancel();
    this.clearRematchTimer();
    const moves = (this.chess.history({ verbose: true }) as Move[]).map((move) => ({
      from: move.from,
      to: move.to,
      promotion: move.promotion,
    }));
    this.replay = {
      startFen: this.startFen,
      moves,
      finished: this.chess,
      ply: 0,
      total: moves.length,
      playing: true,
      speed: 1,
    };
    this.seek(0);
    void this.runReplay();
    return true;
  }

  /** Leaves the replay and puts the final position of the game back. */
  exitReplay(): void {
    const replay = this.replay;
    if (!replay) return;
    this.generation += 1;
    this.replayToken += 1;
    this.chess = replay.finished;
    this.replay = null;
    this.busy = false;
    this.emit("jump", this.chess.history().length);
    this.publish();
    this.scheduleDemoRematch();
  }

  setReplayPlaying(playing: boolean): void {
    const replay = this.replay;
    if (!replay || replay.playing === playing) return;
    replay.playing = playing;
    // Play from the end starts the game over.
    if (playing && replay.ply >= replay.total && !this.busy) this.seek(0);
    this.publish();
    if (playing) void this.runReplay();
  }

  setReplaySpeed(speed: number): void {
    if (!this.replay) return;
    this.replay.speed = clamp(speed, 0.25, 4);
    this.publish();
  }

  /** One move forward, animated. Holds playback. */
  async replayStepForward(): Promise<void> {
    const replay = this.replay;
    if (!replay || this.busy || replay.ply >= replay.total) return;
    replay.playing = false;
    this.replayToken += 1;
    await this.replayNext();
  }

  /** One move back (shown at once). Holds playback. */
  replayStepBack(): void {
    if (!this.replay) return;
    this.replay.playing = false;
    this.replaySeek(this.replay.ply - 1);
  }

  /** Jump to the position after `ply` moves, without animating. */
  replaySeek(ply: number): void {
    const replay = this.replay;
    if (!replay || this.busy) return;
    this.seek(clamp(Math.round(ply), 0, replay.total));
    if (replay.playing) void this.runReplay();
  }

  private canReplay(): boolean {
    return (
      this.status === "over" &&
      !this.replay &&
      !this.busy &&
      // The relay owns an online game's moves: nothing is re-sent, but keep
      // the seat's board in step with the server.
      this.options.mode !== "online" &&
      this.chess.history().length > 0
    );
  }

  private seek(ply: number): void {
    const replay = this.replay;
    if (!replay) return;
    this.replayToken += 1;
    const chess = new Chess(replay.startFen);
    for (let i = 0; i < ply; i++) chess.move(replay.moves[i]);
    this.chess = chess;
    replay.ply = ply;
    this.busy = false;
    this.emit("jump", ply);
    this.publish();
  }

  private async replayNext(): Promise<void> {
    const replay = this.replay;
    if (!replay || replay.ply >= replay.total) return;
    let move: Move;
    try {
      move = this.chess.move(replay.moves[replay.ply]) as Move;
    } catch (error) {
      console.warn("[game] replay move rejected", error);
      return;
    }
    replay.ply += 1;
    await this.commit(move);
  }

  private async runReplay(): Promise<void> {
    if (this.replayLooping) return;
    this.replayLooping = true;
    try {
      for (;;) {
        const replay = this.replay;
        if (!replay || !replay.playing || replay.ply >= replay.total) break;
        const token = this.replayToken;
        await wait(clamp(REPLAY_GAP_MS / replay.speed, 120, 3000));
        // A seek, step or exit during the pause takes over.
        if (token !== this.replayToken || this.replay !== replay || !replay.playing) break;
        // A stepped move still animating finishes first.
        while (this.busy && token === this.replayToken) await wait(100);
        if (token !== this.replayToken || !replay.playing) break;
        await this.replayNext();
        if (token !== this.replayToken) break;
      }
    } finally {
      this.replayLooping = false;
    }
    const replay = this.replay;
    if (replay && replay.playing && replay.ply >= replay.total) {
      replay.playing = false;
      this.publish();
    } else if (replay?.playing && !this.busy) {
      // Interrupted by a seek while playing: carry on from the new position.
      void this.runReplay();
    }
  }

  private buildCapture(move: Move): MoveEvent["capture"] {
    if (move.flags.includes("e")) {
      const square = `${move.to[0]}${move.from[1]}`;
      return { square, kind: "p", color: move.color === "w" ? "b" : "w" };
    }
    if (move.captured) {
      return {
        square: move.to,
        kind: move.captured as PieceKind,
        color: move.color === "w" ? "b" : "w",
      };
    }
    return null;
  }

  private buildRookTrip(move: Move): MoveEvent["rook"] {
    if (move.flags.includes("k")) {
      const rank = move.color === "w" ? "1" : "8";
      return { from: `h${rank}`, to: `f${rank}` };
    }
    if (move.flags.includes("q")) {
      const rank = move.color === "w" ? "1" : "8";
      return { from: `a${rank}`, to: `d${rank}` };
    }
    return null;
  }

  private checkEnd(): boolean {
    if (!this.chess.isGameOver()) return false;
    const loser = this.chess.turn() as Faction;
    if (this.chess.isCheckmate()) {
      this.finish({ winner: loser === "w" ? "b" : "w", reason: "checkmate" });
      return true;
    }
    if (this.chess.isStalemate()) {
      this.finish({ winner: null, reason: "stalemate" });
      return true;
    }
    if (this.chess.isThreefoldRepetition()) {
      this.finish({ winner: null, reason: "threefold" });
      return true;
    }
    if (this.chess.isInsufficientMaterial()) {
      this.finish({ winner: null, reason: "insufficient" });
      return true;
    }
    this.finish({ winner: null, reason: "draw" });
    return true;
  }

  private finish(result: GameResult): void {
    this.generation += 1;
    this.ai.cancel();
    this.stopClock();
    this.releasePause();
    this.status = "over";
    this.thinking = false;
    this.busy = false;
    this.result = result;
    this.publish();
    this.emit("gameover", result);
    this.scheduleDemoRematch();
  }

  /** Keeps a recording session rolling: a new duel starts on its own. */
  private scheduleDemoRematch(): void {
    if (this.options.mode !== "demo" || !this.options.demo?.autoRematch) return;
    this.clearRematchTimer();
    this.rematchTimer = setTimeout(() => {
      this.rematchTimer = null;
      if (this.status !== "over" || this.options.mode !== "demo") return;
      this.demoRound += 1;
      this.start({ ...this.options });
    }, DEMO_REMATCH_DELAY_MS);
  }

  resign(): void {
    if (this.status !== "playing") return;
    const loser =
      this.options.mode === "ai" || this.options.mode === "online"
        ? this.options.playerColor
        : (this.chess.turn() as Faction);
    this.finish({ winner: loser === "w" ? "b" : "w", reason: "resignation" });
  }

  /** Undo one ply (hotseat) or a full move pair (vs computer). */
  undo(): boolean {
    if (this.replay) return false;
    if (this.status === "over") {
      this.status = "playing";
      this.result = null;
    }
    if (this.status !== "playing" || this.busy || this.thinking) return false;
    // Online play has no takebacks: the relay holds the authoritative history
    // and the opponent never consented to rewinding it.
    if (this.options.mode === "online") return false;
    if (this.chess.history().length === 0) return false;
    this.generation += 1;
    this.ai.cancel();
    this.chess.undo();
    if (this.options.mode === "ai" && this.chess.turn() !== this.options.playerColor) {
      this.chess.undo();
    }
    this.thinking = false;
    this.busy = false;
    this.publish();
    return true;
  }

  private async maybeRunEngine(): Promise<void> {
    if (this.status !== "playing" || this.paused) return;
    const mode = this.options.mode;
    if (mode === "hotseat" || mode === "online") return;
    const turn = this.chess.turn() as Faction;
    if (mode === "ai" && turn === this.options.playerColor) return;
    if (this.thinking) return;

    const generation = this.generation;
    this.thinking = true;
    this.publish();

    const demo = mode === "demo" ? (this.options.demo ?? DEFAULT_DEMO) : null;
    const difficulty: Difficulty =
      mode === "attract" ? "medium" : demo ? (turn === "w" ? demo.white : demo.black) : this.options.difficulty;
    const started = performance.now();
    const showcase = demo || mode === "attract" ? {
      opening: this.opening,
      history: this.chess.history({ verbose: true }).map(move => move.before.split(" ", 4).join(" ")),
    } : undefined;
    const best = await this.ai.bestMove(this.chess.fen(), difficulty, showcase);
    if (generation !== this.generation || this.status !== "playing") {
      this.thinking = false;
      return;
    }

    // A tiny floor on think time keeps instant replies from feeling robotic;
    // the showcase lingers longer so captures and camera work land on camera.
    const elapsed = performance.now() - started;
    const base = mode === "attract" ? 900 : demo ? 1150 : 420;
    const floor = demo ? clamp(base / demo.speed, 120, 6000) : base;
    if (elapsed < floor) await wait(floor - elapsed);
    if (generation !== this.generation || this.status !== "playing") {
      this.thinking = false;
      return;
    }

    // Pausing holds the finished move back instead of throwing the search away.
    if (this.paused) {
      this.thinking = false;
      this.publish();
      await this.waitWhilePaused();
      if (generation !== this.generation || this.status !== "playing") return;
    }

    this.thinking = false;
    if (!best) {
      this.checkEnd();
      this.publish();
      return;
    }
    await this.play(best.from, best.to, best.promotion ?? undefined);
  }

  private startClock(): void {
    this.stopClock();
    if (!this.clock.enabled || this.paused || this.status !== "playing") return;
    this.lastTickAt = performance.now();
    this.clockTimer = setInterval(() => this.tickClock(), CLOCK_TICK_MS);
  }

  private stopClock(): void {
    if (this.clockTimer !== null) {
      clearInterval(this.clockTimer);
      this.clockTimer = null;
    }
  }

  private tickClock(): void {
    if (this.status !== "playing" || this.paused) return;
    const now = performance.now();
    const delta = now - this.lastTickAt;
    this.lastTickAt = now;
    const turn = this.chess.turn() as Faction;
    if (turn === "w") this.clock.whiteMs = Math.max(0, this.clock.whiteMs - delta);
    else this.clock.blackMs = Math.max(0, this.clock.blackMs - delta);

    if (this.clock.whiteMs === 0 || this.clock.blackMs === 0) {
      const loser: Faction = this.clock.whiteMs === 0 ? "w" : "b";
      this.finish({ winner: loser === "w" ? "b" : "w", reason: "timeout" });
      return;
    }
    this.publish();
  }

  private buildSnapshot(): GameSnapshot {
    const verbose = this.chess.history({ verbose: true }) as Move[];
    const sanList = verbose.map((move) => move.san);
    const history: HistoryRow[] = [];
    for (let i = 0; i < sanList.length; i += 2) {
      history.push({
        number: i / 2 + 1,
        white: sanList[i] ?? null,
        black: sanList[i + 1] ?? null,
      });
    }

    const moves: LedgerMove[] = verbose.map((move, index) => ({
      ply: index,
      number: Math.floor(index / 2) + 1,
      color: move.color as Faction,
      kind: move.piece as PieceKind,
      san: move.san,
      from: move.from,
      to: move.to,
      capture: move.flags.includes("c") || move.flags.includes("e"),
      castle: move.flags.includes("k") || move.flags.includes("q"),
      promotion: (move.promotion as PieceKind | undefined) ?? null,
      check: move.san.endsWith("+"),
      mate: move.san.endsWith("#"),
    }));

    const captured: CapturedPiece[] = [];
    let diff = 0;
    for (const move of verbose) {
      if (!move.captured) continue;
      const kind = move.captured as PieceKind;
      const color: Faction = move.color === "w" ? "b" : "w";
      captured.push({ kind, color });
      diff += color === "b" ? PIECE_VALUE[kind] : -PIECE_VALUE[kind];
    }
    for (const move of verbose) {
      if (!move.promotion) continue;
      const gain = PIECE_VALUE[move.promotion as PieceKind] - PIECE_VALUE.p;
      diff += move.color === "w" ? gain : -gain;
    }

    const last = verbose.length > 0 ? verbose[verbose.length - 1] : null;

    return {
      status: this.status,
      mode: this.options.mode,
      difficulty: this.options.difficulty,
      playerColor: this.options.playerColor,
      turn: this.chess.turn() as Faction,
      fen: this.chess.fen(),
      pgn: this.chess.pgn(),
      inCheck: this.chess.isCheck(),
      thinking: this.thinking,
      busy: this.busy,
      result: this.result,
      history,
      sanList,
      moves,
      captured,
      materialDiff: diff,
      lastMove: last ? { from: last.from, to: last.to } : null,
      clock: { ...this.clock },
      canUndo:
        verbose.length > 0 &&
        !this.thinking &&
        !this.busy &&
        this.options.mode !== "attract" &&
        this.options.mode !== "demo" &&
        this.options.mode !== "online" &&
        !this.replay,
      demo: this.options.mode === "demo" ? { ...(this.options.demo ?? DEFAULT_DEMO) } : null,
      paused: this.paused,
      demoRound: this.demoRound,
      networkReady: this.networkReady,
      canReplay: this.canReplay(),
      replay: this.replay
        ? { ply: this.replay.ply, total: this.replay.total, playing: this.replay.playing, speed: this.replay.speed }
        : null,
    };
  }

  private publish(): void {
    this.snapshot = this.buildSnapshot();
    this.emit("state", this.snapshot);
  }

  dispose(): void {
    this.stopClock();
    this.clearRematchTimer();
    this.releasePause();
    this.ai.dispose();
    this.clear();
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
