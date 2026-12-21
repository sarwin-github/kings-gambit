/// <reference lib="webworker" />
import { Chess, type Move, type Square } from "chess.js";

/**
 * Chess engine worker.
 * Negamax + alpha-beta, MVV-LVA move ordering, killer moves, quiescence search
 * on captures and iterative deepening under a wall-clock budget.
 * Runs off the main thread so the render loop never stalls.
 */

import type { Difficulty } from "../core/types";

const SEARCH_LIMITS = {
  medium:   { budget: 650, maxDepth: 2, quiescence: 0, variety: 0 },
  skilled:  { budget: 900, maxDepth: 2, quiescence: 1, variety: 0 },
  advanced: { budget: 1150, maxDepth: 3, quiescence: 0, variety: 22 },
  hard:     { budget: 1650, maxDepth: 3, quiescence: 1, variety: 0 },
  expert:   { budget: 3200, maxDepth: 5, quiescence: 4, variety: 0 },
};

interface SearchRequest {
  id: number;
  fen: string;
  difficulty: Difficulty;
  showcase?: { opening: number; history: string[] };
}

interface SearchResponse {
  id: number;
  from: string;
  to: string;
  promotion: string | null;
  score: number;
  depth: number;
}

const VALUE: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };

// Piece-square tables from white's point of view, index 0 = a8 .. 63 = h1.
const PST: Record<string, number[]> = {
  p: [
    0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5,
    0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0,
  ],
  n: [
    -50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15,
    20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40,
    -50, -40, -30, -30, -30, -30, -40, -50,
  ],
  b: [
    -20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10,
    5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10,
    -10, -10, -10, -10, -10, -20,
  ],
  r: [
    0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0,
    0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0,
  ],
  q: [
    -20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0,
    -5, 0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10,
    -10, -20,
  ],
  k: [
    -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40,
    -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20,
    -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20,
  ],
  kEnd: [
    -50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30,
    -10, 30, 40, 40, 30, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0,
    0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50,
  ],
};

const FILES = "abcdefgh";

function squareIndex(square: string): number {
  const file = FILES.indexOf(square[0]);
  const rank = Number(square[1]);
  return (8 - rank) * 8 + file;
}

function mirror(index: number): number {
  const rank = Math.floor(index / 8);
  const file = index % 8;
  return (7 - rank) * 8 + file;
}

/** Static evaluation in centipawns, positive = good for white. */
function evaluate(chess: Chess): number {
  const board = chess.board();
  let score = 0;
  let material = 0;
  const bishops = { w: 0, b: 0 };

  for (const row of board) {
    for (const cell of row) {
      if (!cell) continue;
      if (cell.type === "b") bishops[cell.color]++;
      if (cell.type !== "p" && cell.type !== "k") material += VALUE[cell.type];
    }
  }
  const endgame = material < 1500;

  for (const row of board) {
    for (const cell of row) {
      if (!cell) continue;
      const index = squareIndex(cell.square);
      const tableIndex = cell.color === "w" ? index : mirror(index);
      const table = cell.type === "k" ? (endgame ? PST.kEnd : PST.k) : PST[cell.type];
      const value = VALUE[cell.type] + table[tableIndex];
      score += cell.color === "w" ? value : -value;
    }
  }

  // Bishop-pair value and side-to-move tempo, in centipawns.
  return score + (bishops.w >= 2 ? 28 : 0) - (bishops.b >= 2 ? 28 : 0) + (chess.turn() === "w" ? 8 : -8);
}

function moveScore(move: Move): number {
  let score = 0;
  if (move.captured) score += 10 * VALUE[move.captured] - VALUE[move.piece];
  if (move.promotion) score += VALUE[move.promotion];
  if (move.flags.includes("k") || move.flags.includes("q")) score += 60;
  return score;
}

// A short opening repertoire for CPU showcases. Follow a line only while
// the actual position matches it, then leave every decision to search.
const openings = [
  ["e4", "c5", "Nf3", "d6", "d4", "cxd4"],
  ["d4", "d5", "c4", "e6", "Nc3", "Nf6"],
  ["c4", "e5", "Nc3", "Nf6", "g3", "d5"],
  ["Nf3", "d5", "g3", "Nf6", "Bg2", "c5"],
  ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"],
  ["d4", "Nf6", "c4", "g6", "Nc3", "Bg7"],
  ["c4", "c5", "Nf3", "Nc6", "Nc3", "g6"],
  ["Nf3", "Nf6", "c4", "e6", "Nc3", "d5"],
];

function openingMove(fen: string, index: number, ply: number) {
  const line = openings[index % openings.length];
  if (!line || ply >= line.length) return null;
  const chess = new Chess();
  for (let i = 0; i < ply; i++) chess.move(line[i]);
  return chess.fen() === fen ? chess.move(line[ply]) : null;
}

// Ignore the halfmove clock and move number for threefold repetition.
const position = (fen: string) => fen.split(" ", 4).join(" ");

const DRAW_SCORE = -130;

function showcaseBias(move: Move, history: string[]) {
  const key = position(move.after);
  const visits = history.filter(previous => previous === key).length;
  // A third visit ends the game. Prefer continuing a sound fight, but
  // accept a draw when every other move loses material or allows mate.
  if (visits >= 2) return DRAW_SCORE;
  if (visits === 1) return -48;
  return Math.random() * 18 + (move.piece === "p" || move.captured ? 5 : 0);
}

class Search {
  private chess: Chess;
  private deadline: number;
  private nodes = 0;
  private aborted = false;

  constructor(fen: string, budgetMs: number) {
    this.chess = new Chess(fen);
    this.deadline = performance.now() + budgetMs;
  }

  private outOfTime(): boolean {
    if (this.aborted) return true;
    if ((this.nodes & 15) === 0 && performance.now() > this.deadline) {
      this.aborted = true;
    }
    return this.aborted;
  }

  private orderedMoves(onlyCaptures = false): Move[] {
    const moves = this.chess.moves({ verbose: true }) as Move[];
    const filtered = onlyCaptures ? moves.filter(move => move.captured || move.promotion) : moves;
    return filtered.sort((a, b) => moveScore(b) - moveScore(a));
  }

  private quiescence(alpha: number, beta: number, colorSign: number, depth: number): number {
    this.nodes += 1;
    if (this.outOfTime()) return colorSign * evaluate(this.chess);

    if (this.chess.isCheckmate()) return -100000 - depth;
    if (this.chess.isDraw()) return 0;
    const inCheck = this.chess.inCheck();
    const standPat = colorSign * evaluate(this.chess);
    if (depth <= 0) return standPat;
    if (!inCheck && standPat >= beta) return beta;
    if (!inCheck && standPat > alpha) alpha = standPat;

    for (const move of this.orderedMoves(!inCheck)) {
      this.chess.move(move as unknown as { from: string; to: string; promotion?: string });
      const score = -this.quiescence(-beta, -alpha, -colorSign, depth - 1);
      this.chess.undo();
      if (this.outOfTime()) return alpha;
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  private negamax(depth: number, alpha: number, beta: number, colorSign: number, extension: number): number {
    this.nodes += 1;
    if (this.outOfTime()) return colorSign * evaluate(this.chess);

    if (depth <= 0 && extension > 0) return this.quiescence(alpha, beta, colorSign, extension);
    if (this.chess.isCheckmate()) return -100000 - depth;
    if (this.chess.isDraw()) return 0;
    if (depth <= 0) return colorSign * evaluate(this.chess);

    let best = -Infinity;
    for (const move of this.orderedMoves()) {
      this.chess.move(move as unknown as { from: string; to: string; promotion?: string });
      const score = -this.negamax(depth - 1, -beta, -alpha, -colorSign, extension);
      this.chess.undo();
      if (this.outOfTime()) return best === -Infinity ? colorSign * evaluate(this.chess) : best;
      if (score > best) best = score;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  /** Iterative deepening; returns the best move found before the budget ran out. */
  run(maxDepth: number, extension: number, variety: number, history?: string[]): { move: Move; score: number; depth: number } | null {
    const rootMoves = this.orderedMoves();
    if (rootMoves.length === 0) return null;

    const mate = rootMoves.find(move => move.san.endsWith("#"));
    if (mate) return { move: mate, score: 100000, depth: 1 };
    const bias = new Map<Move, number>();
    const repeatedPositions = new Set<Move>();
    for (const move of rootMoves) {
      let bonus = history ? showcaseBias(move, history) : variety * Math.random();
      // Even a short search should prefer developing with protection over
      // leaving a loose piece on an attacked square.
      if (bonus === DRAW_SCORE) repeatedPositions.add(move);
      else if (move.piece !== "k") {
        this.chess.move(move);
        if (this.chess.isAttacked(move.to, this.chess.turn()) && !this.chess.isAttacked(move.to, move.color)) {
          bonus -= 24;
        }
        this.chess.undo();
      }
      bias.set(move, bonus);
    }
    const colorSign = this.chess.turn() === "w" ? 1 : -1;
    let bestMove = rootMoves[0];
    let bestScore = -Infinity;
    let reachedDepth = 1;

    for (let depth = 1; depth <= maxDepth; depth += 1) {
      let alpha = -Infinity;
      let localBest = rootMoves[0];
      let localScore = -Infinity;

      for (const move of rootMoves) {
        this.chess.move(move as unknown as { from: string; to: string; promotion?: string });
        const bonus = bias.get(move)!;
        const repeated = repeatedPositions.has(move);
        const score = repeated ? DRAW_SCORE :
          bonus - this.negamax(depth - 1, -Infinity, bonus - alpha, -colorSign, extension);
        this.chess.undo();
        if (this.outOfTime()) break;
        if (score > localScore) {
          localScore = score;
          localBest = move;
        }
        if (score > alpha) alpha = score;
      }

      if (this.aborted) break;
      bestMove = localBest;
      bestScore = localScore;
      reachedDepth = depth;
      // Re-order root moves so the previous best is searched first next iteration.
      rootMoves.sort((a, b) => (a === bestMove ? -1 : b === bestMove ? 1 : 0));
      if (Math.abs(bestScore) > 90000) break;
    }

    return { move: bestMove, score: bestScore, depth: reachedDepth };
  }
}

function pickEasyMove(fen: string, beginner: boolean, history?: string[]): Move | null {
  const chess = new Chess(fen);
  let moves = chess.moves({ verbose: true }) as Move[];
  if (history) {
    const fresh = moves.filter(move => !history.includes(position(move.after)));
    if (fresh.length) moves = fresh;
  }
  if (moves.length === 0) return null;

  if (beginner) return moves[Math.floor(Math.random() * moves.length)];

  // Random, but grab a hanging piece or deliver mate when it is obvious.
  for (const move of moves) {
    chess.move(move as unknown as { from: string; to: string; promotion?: string });
    const mate = chess.isCheckmate();
    chess.undo();
    if (mate) return move;
  }
  const captures = moves.filter((move) => Boolean(move.captured));
  if (captures.length > 0 && Math.random() < 0.6) {
    return captures[Math.floor(Math.random() * captures.length)];
  }
  return moves[Math.floor(Math.random() * moves.length)];
}

self.onmessage = (event: MessageEvent<SearchRequest>) => {
  const { id, fen, difficulty, showcase } = event.data;

  try {
    const book = showcase && openingMove(fen, showcase.opening, showcase.history.length);
    if (book) {
      self.postMessage({ id, from: book.from, to: book.to, promotion: null, score: 0, depth: 0 });
      return;
    }
    if (difficulty === "beginner" || difficulty === "easy") {
      const move = pickEasyMove(fen, difficulty === "beginner", showcase?.history);
      if (!move) {
        self.postMessage(null);
        return;
      }
      const response: SearchResponse = {
        id,
        from: move.from as Square,
        to: move.to as Square,
        promotion: move.promotion ?? null,
        score: 0,
        depth: 1,
      };
      self.postMessage(response);
      return;
    }

    const { budget, maxDepth, quiescence, variety } = SEARCH_LIMITS[difficulty];
    const search = new Search(fen, budget);
    const result = search.run(maxDepth, quiescence, variety, showcase?.history);
    if (!result) {
      self.postMessage(null);
      return;
    }
    const response: SearchResponse = {
      id,
      from: result.move.from as Square,
      to: result.move.to as Square,
      promotion: result.move.promotion ?? null,
      score: result.score,
      depth: result.depth,
    };
    self.postMessage(response);
  } catch (error) {
    console.error("[engine] search failed", error);
    self.postMessage(null);
  }
};
