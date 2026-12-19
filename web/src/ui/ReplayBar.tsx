import { History, Pause, Play, SkipBack, StepBack, StepForward, X } from "lucide-react";

import type { GameSnapshot } from "../core/types";

interface ReplayBarProps {
  snapshot: GameSnapshot;
  onPlay: (playing: boolean) => void;
  onStepBack: () => void;
  onStepForward: () => void;
  onSeek: (ply: number) => void;
  onSpeed: (speed: number) => void;
  onExit: () => void;
}

const SPEEDS: { label: string; value: number }[] = [
  { label: "0.5×", value: 0.5 },
  { label: "1×", value: 1 },
  { label: "2×", value: 2 },
  { label: "4×", value: 4 },
];

/**
 * Transport for watching a finished game again: play/pause, step a move at a
 * time, scrub to any move, and the playback speed (which also speeds up or
 * slows down the battles themselves). Sits where the showcase bar does.
 */
export function ReplayBar({ snapshot, onPlay, onStepBack, onStepForward, onSeek, onSpeed, onExit }: ReplayBarProps) {
  const replay = snapshot.replay;
  if (!replay) return null;
  const { ply, total, playing, speed } = replay;
  const last = ply > 0 ? snapshot.moves[ply - 1] : null;
  // Seeking redraws the board at once; it waits for a battle on screen to end.
  const locked = snapshot.busy;
  const caption = last ? `${last.number}${last.color === "w" ? "." : "…"} ${last.san}` : "Opening";

  return (
    <div className="mc-demo-bar mc-replay-bar pointer-events-auto" role="toolbar" aria-label="Replay controls">
      <span className="mc-demo-flag flex items-center gap-1.5">
        <History size={12} aria-hidden="true" /> REPLAY
      </span>

      <div className="mc-demo-sep" />

      <button
        type="button"
        className="mc-chip mc-demo-speed"
        onClick={() => onSeek(0)}
        disabled={locked || ply === 0}
        title="Back to the opening (Home)"
        aria-label="Back to the opening"
      >
        <SkipBack size={13} />
      </button>
      <button
        type="button"
        className="mc-chip mc-demo-speed"
        onClick={onStepBack}
        disabled={locked || ply === 0}
        title="Previous move (←)"
        aria-label="Previous move"
      >
        <StepBack size={13} />
      </button>
      <button
        type="button"
        className="mc-demo-play"
        onClick={() => onPlay(!playing)}
        title={playing ? "Pause the replay (Space)" : ply >= total ? "Watch again from the start (Space)" : "Play the replay (Space)"}
        aria-label={playing ? "Pause the replay" : "Play the replay"}
      >
        {playing ? <Pause size={15} /> : <Play size={15} />}
      </button>
      <button
        type="button"
        className="mc-chip mc-demo-speed"
        onClick={onStepForward}
        disabled={locked || ply >= total}
        title="Next move (→)"
        aria-label="Next move"
      >
        <StepForward size={13} />
      </button>

      <div className="mc-demo-sep" />

      <label className="flex items-center gap-2">
        <span className="sr-only">Move in the game</span>
        <input
          type="range"
          min={0}
          max={total}
          step={1}
          value={ply}
          disabled={locked}
          onChange={(event) => onSeek(event.currentTarget.valueAsNumber)}
          className="mc-replay-scrub h-6 w-28 cursor-pointer accent-[#dfb665] sm:w-44"
          aria-valuetext={`Move ${ply} of ${total}: ${caption}`}
        />
        <span className="mc-display min-w-[6.5rem] text-[0.62rem] tracking-[0.14em] text-[#e8d6ae]">
          {caption}
          <span className="ml-1.5 text-[#8f805f]">
            {ply}/{total}
          </span>
        </span>
      </label>

      <div className="mc-demo-sep" />

      <div className="flex items-center gap-1">
        {SPEEDS.map((option) => (
          <button
            key={option.label}
            type="button"
            className="mc-chip mc-demo-speed"
            data-active={speed === option.value}
            onClick={() => onSpeed(option.value)}
            title={`Replay at ${option.label}`}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className="mc-demo-sep" />

      <button
        type="button"
        className="mc-chip mc-demo-speed flex items-center gap-1.5"
        onClick={onExit}
        title="Leave the replay (Esc)"
      >
        <X size={12} /> exit
      </button>
    </div>
  );
}
