import { Chess } from "chess.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DIFFICULTIES, type Difficulty } from "../core/types";

describe("computer levels", () => {
  const worker = { postMessage: vi.fn(), onmessage: vi.fn() };

  beforeAll(async () => {
    vi.stubGlobal("self", worker);
    await import("./engine.worker");
  });

  afterAll(() => vi.unstubAllGlobals());

  function reply(board: Chess, difficulty: Difficulty, showcase?: { opening: number; history: string[] }) {
    worker.postMessage.mockClear();
    worker.onmessage({ data: { id: 15, fen: board.fen(), difficulty, showcase } });
    expect(worker.postMessage).toHaveBeenCalledOnce();
    return worker.postMessage.mock.calls[0][0];
  }

  it.each(DIFFICULTIES)("%s plays legal moves and handles checkmate", difficulty => {
    const board = new Chess();
    for (const move of ["f3", "e5", "g4"]) board.move(move);
    const response = reply(board, difficulty);
    expect(response.id).toBe(15);
    board.move(response);
    if (difficulty !== "beginner") expect(board.isCheckmate()).toBe(true);
    const mate = new Chess("7k/6Q1/6K1/8/8/8/8/8 b - - 0 1");
    expect(reply(mate, difficulty)).toBeNull();
  });

  it("uses varied legal showcase openings", () => {
    const first = new Set<string>();
    for (let opening = 0; opening < 8; opening++) {
      const board = new Chess();
      const history: string[] = [];
      for (let ply = 0; ply < 6; ply++) {
        const move = reply(board, "medium", { opening, history });
        expect(move.depth).toBe(0);
        history.push(board.fen().split(" ", 4).join(" "));
        const played = board.move(move);
        if (!ply) first.add(played.san);
      }
    }
    expect(first.size).toBe(4);
  });

  it("passes up a repeated position for a sound alternative", () => {
    const board = new Chess();
    const key = board.move(reply(board, "medium")).after.split(" ", 4).join(" ");
    board.undo();
    const move = reply(board, "medium", { opening: 0, history: [key, key] });
    expect(board.move(move).after.split(" ", 4).join(" ")).not.toBe(key);
  });

  it("distinguishes shallow and deeper searches", () => {
    // Test the depth caps independently of machine speed.
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    try {
      const board = new Chess("8/8/6k1/8/8/8/P7/1K6 w - - 0 1");
      expect(reply(board, "medium").depth).toBe(2);
      expect(reply(board, "hard").depth).toBe(3);
      expect(reply(board, "expert").depth).toBeGreaterThan(3);
    } finally {
      clock.mockRestore();
    }
  });
});
