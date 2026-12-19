import { useCallback, useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { Check, Copy, Eye, History, Home, Maximize2, Minimize2, Swords } from "lucide-react";

import type { EndReason, Faction, GameResult } from "../core/types";
import { Crest } from "./Heraldry";

interface GameOverModalProps {
  result: GameResult;
  pgn: string;
  playerColor: Faction;
  versusComputer: boolean;
  /** Online matches show a status pill at top centre; the docked bar sits below it. */
  online?: boolean;
  onRematch: () => void;
  onMenu: () => void;
  /** Watch the game again from the first move. */
  onReplay?: () => void;
}

const REASON_COPY: Record<EndReason, string> = {
  checkmate: "Checkmate",
  stalemate: "Stalemate — the king cannot move",
  resignation: "The banner was lowered",
  timeout: "The hourglass ran dry",
  threefold: "Threefold repetition",
  insufficient: "Insufficient material",
  fiftymove: "Fifty-move rule",
  draw: "Drawn position",
};

/**
 * Copies text, falling back to a transient textarea + execCommand where the
 * async Clipboard API is refused (embedded webviews, insecure origins).
 */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    console.warn("[ui] clipboard API unavailable, trying fallback", error);
  }
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  area.style.pointerEvents = "none";
  document.body.appendChild(area);
  try {
    area.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
    previous?.focus();
  }
}

/** Compact bar buttons: the shared mc-btn look at a smaller footprint. */
const BAR_BUTTON_STYLE = { padding: "0.5rem 0.75rem", fontSize: "0.7rem" } as const;

export function GameOverModal({ result, pgn, playerColor, versusComputer, online = false, onRematch, onMenu, onReplay }: GameOverModalProps) {
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  // The card can be folded into a docked bar so the final position stays
  // visible and the camera stays usable. A new game unmounts this component,
  // so every ending opens with the full card again.
  const [minimized, setMinimized] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const minimizeRef = useRef<HTMLButtonElement>(null);
  const expandRef = useRef<HTMLButtonElement>(null);
  /** Set by a user toggle so focus follows the control that replaced the one pressed. */
  const pendingFocus = useRef<"card" | "bar" | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const draw = result.winner === null;
  const playerWon = versusComputer && result.winner === playerColor;
  const headline = draw ? "A DRAW" : playerWon ? "VICTORY" : versusComputer ? "DEFEAT" : result.winner === "w" ? "IVORY TRIUMPHS" : "OBSIDIAN TRIUMPHS";
  const reason = REASON_COPY[result.reason];

  const copyPgn = async (): Promise<void> => {
    const ok = await writeClipboard(pgn);
    setCopied(ok ? "copied" : "failed");
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied("idle"), 2000);
  };
  const copyLabel = copied === "copied" ? "Copied" : copied === "failed" ? "Copy failed" : "Copy record";
  const copyAnnouncement =
    copied === "copied" ? "Record copied to the clipboard" : copied === "failed" ? "The clipboard is unavailable" : "";

  useEffect(() => () => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
  }, []);

  const minimize = useCallback(() => {
    pendingFocus.current = "bar";
    setMinimized(true);
  }, []);

  const expand = useCallback(() => {
    pendingFocus.current = "card";
    setMinimized(false);
  }, []);

  // Focus: the card takes focus when it first appears; afterwards focus moves
  // to the control that swaps in for the one just pressed.
  useEffect(() => {
    const target = pendingFocus.current;
    pendingFocus.current = null;
    if (target === "bar") expandRef.current?.focus();
    else if (target === "card") minimizeRef.current?.focus();
    else if (!minimized) dialogRef.current?.focus();
  }, [minimized]);

  // Esc folds the card away. While docked, Esc is left to the rest of the UI
  // (it closes the settings panel, for instance).
  useEffect(() => {
    if (minimized) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      minimize();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [minimized, minimize]);

  const onBackdropClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (event.target === event.currentTarget) minimize();
  };

  if (minimized) {
    return (
      // Docking (only the bar itself takes pointer events):
      // - below md (phones) the HUD stacks its buttons in several rows at the
      //   top, so the bar sits at the bottom, between the board and the corner
      //   controls;
      // - md and up it sits at top centre, just under the single HUD row
      //   (portrait tablets frame the board right down to the bottom edge),
      //   icon-only so it clears the spoils panel on the right;
      // - from 1360px there is room between the HUD clusters, so it rises into
      //   the top row (below the online status pill when there is one).
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-[4.5rem] z-30 flex justify-center px-2 md:bottom-auto md:top-[4.75rem] ${
          online ? "min-[1360px]:top-14" : "min-[1360px]:top-3"
        }`}
      >
        <div
          role="region"
          aria-label={`Battle result: ${headline.toLowerCase()}, ${reason}`}
          className="mc-slate mc-goldleaf mc-rise pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-2 px-3 py-2"
        >
          <div className="flex min-w-0 items-center gap-2">
            {result.winner ? (
              <Crest faction={result.winner} size={24} active />
            ) : (
              <span className="flex gap-0.5">
                <Crest faction="w" size={18} />
                <Crest faction="b" size={18} />
              </span>
            )}
            <div className="min-w-0 leading-tight">
              <p className="mc-display truncate text-[0.8rem] font-bold tracking-[0.16em] text-[#f2e2bd]">{headline}</p>
              <p className="truncate text-[0.72rem] italic text-[#b7a88a]">{reason}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="mc-btn mc-btn-primary flex items-center justify-center gap-1.5"
              style={BAR_BUTTON_STYLE}
              onClick={onRematch}
              aria-label="Rematch"
              title="Rematch"
            >
              <Swords size={14} aria-hidden="true" />
              <span className="hidden min-[1360px]:inline">Rematch</span>
            </button>
            <button
              type="button"
              className="mc-btn flex items-center justify-center gap-1.5"
              style={BAR_BUTTON_STYLE}
              onClick={onMenu}
              aria-label="Great hall — back to the menu"
              title="Great hall"
            >
              <Home size={14} aria-hidden="true" />
              <span className="hidden min-[1360px]:inline">Great hall</span>
            </button>
            {onReplay ? (
              <button
                type="button"
                className="mc-btn flex items-center justify-center gap-1.5"
                style={BAR_BUTTON_STYLE}
                onClick={onReplay}
                aria-label="Watch replay"
                title="Watch replay"
              >
                <History size={14} aria-hidden="true" />
                <span className="hidden min-[1360px]:inline">Replay</span>
              </button>
            ) : null}
            <button
              type="button"
              className="mc-btn flex items-center justify-center gap-1.5"
              style={BAR_BUTTON_STYLE}
              onClick={() => void copyPgn()}
              aria-label={copied === "idle" ? "Copy record (PGN)" : copyLabel}
              title="Copy record (PGN)"
            >
              {copied === "copied" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              <span className="hidden min-[1360px]:inline">{copyLabel}</span>
            </button>
            <button
              ref={expandRef}
              type="button"
              className="mc-btn flex items-center justify-center"
              style={BAR_BUTTON_STYLE}
              onClick={expand}
              aria-label="Show the full result"
              title="Show the full result"
            >
              <Maximize2 size={14} aria-hidden="true" />
            </button>
          </div>
          <span className="sr-only" role="status" aria-live="polite">
            {copyAnnouncement}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-black/65 px-5 backdrop-blur-[3px]"
      onClick={onBackdropClick}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="mc-gameover-title"
        aria-describedby="mc-gameover-reason"
        tabIndex={-1}
        className="mc-parchment mc-goldleaf mc-rise relative w-full max-w-md overflow-hidden outline-none"
      >
        <button
          ref={minimizeRef}
          type="button"
          onClick={minimize}
          aria-label="Minimize — view the board (Esc)"
          title="View the board (Esc)"
          className="absolute right-2 top-2 z-10 grid h-9 w-9 place-items-center rounded-full border border-[#8a652255] text-[#6a5334] transition-colors hover:border-[#8a6522] hover:bg-[#00000010] hover:text-[#43301a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#8a6522]"
        >
          <Minimize2 size={16} aria-hidden="true" />
        </button>

        <div className="px-6 pb-6 pt-7 text-center">
          <div className="flex justify-center gap-3">
            {result.winner ? (
              <Crest faction={result.winner} size={44} active />
            ) : (
              <>
                <Crest faction="w" size={34} />
                <Crest faction="b" size={34} />
              </>
            )}
          </div>

          <h2 id="mc-gameover-title" className="mc-display mt-4 text-3xl font-bold tracking-[0.14em] text-[#43301a]">{headline}</h2>
          <div className="mc-rule mx-auto mt-2 w-40 opacity-70" />
          <p id="mc-gameover-reason" className="mt-2 text-sm italic text-[#6a5334]">{reason}</p>

          <div className="mt-5 max-h-24 overflow-y-auto rounded-sm border border-[#8a652255] bg-[#00000010] p-3 text-left font-mono text-[0.7rem] leading-relaxed text-[#4a3a24]">
            {pgn.length > 0 ? pgn : "1. (no moves)"}
          </div>

          <div className="mt-5 grid grid-cols-2 gap-2">
            <button type="button" className="mc-btn mc-btn-primary flex items-center justify-center gap-2" onClick={onRematch}>
              <Swords size={15} aria-hidden="true" /> Rematch
            </button>
            <button type="button" className="mc-btn flex items-center justify-center gap-2" onClick={onMenu}>
              <Home size={15} aria-hidden="true" /> Great hall
            </button>
            <button
              type="button"
              className="mc-btn flex items-center justify-center gap-2"
              onClick={() => void copyPgn()}
              title="Copy record (PGN)"
            >
              {copied === "copied" ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />} {copyLabel}
            </button>
            <button type="button" className="mc-btn flex items-center justify-center gap-2" onClick={minimize}>
              <Eye size={15} aria-hidden="true" /> View board
            </button>
            {onReplay ? (
              <button type="button" className="mc-btn col-span-2 flex items-center justify-center gap-2" onClick={onReplay}>
                <History size={15} aria-hidden="true" /> Watch replay
              </button>
            ) : null}
          </div>
          <span className="sr-only" role="status" aria-live="polite">
            {copyAnnouncement}
          </span>
        </div>
      </div>
    </div>
  );
}
