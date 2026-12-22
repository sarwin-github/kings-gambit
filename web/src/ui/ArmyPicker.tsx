import { useState } from "react";
import { armies, dinosaurSpecies, type Army, type Lineup } from "../core/armies";
import "./armyPicker.css";

import type { PieceKind } from "../core/types";

function Gallery({ lineup, rank }: { lineup: Lineup; rank: PieceKind }) {
  // Generated from the same figures and battle stance by tools/bake-gallery.cjs.
  return (
    <div aria-hidden="true" className="army-gallery">
      {(["w", "b"] as const).map(side => (
        <img key={side} width="576" height="576" alt="" decoding="async"
          src={import.meta.env.BASE_URL + "gallery/" + lineup[side] + "-" + side + "-" + rank + ".webp"} />
      ))}
    </div>
  );
}

export function ArmyPicker({
  initial,
  onBack,
  onPlay,
  player,
}: {
  initial: Lineup;
  onBack: () => void;
  onPlay: (a: Lineup) => void;
  player?: "w" | "b";
}) {
  const [rank, setRank] = useState<PieceKind>("k");
  const [choice, setChoice] = useState(initial);
  return (
    <div
      className="army-screen pointer-events-auto absolute inset-0"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <section className="mc-slate mc-goldleaf army-panel">
        <h2 className="mc-display text-center text-2xl">Choose your armies</h2>
        <Gallery lineup={choice} rank={rank} />
        <div
          className="rank-gallery"
          role="group"
          aria-label="Preview chess rank"
        >
          {(
            [
              ["p", "Pawn"],
              ["n", "Knight"],
              ["b", "Bishop"],
              ["r", "Rook"],
              ["q", "Queen"],
              ["k", "King"],
            ] as const
          ).map(([kind, label]) => (
            <button
              type="button"
              key={kind}
              aria-pressed={rank === kind}
              onClick={() => setRank(kind)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="army-columns">
          {(["w", "b"] as const).map((side) => (
            <fieldset key={side}>
              <legend className="mc-display">
                {side === "w" ? "White" : "Black"}{" "}
                {player && (side === player ? "· You" : "· CPU")}
              </legend>
              {(Object.keys(armies) as Army[]).map((id) => {
                const army = armies[id];
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={choice[side] === id}
                    style={{ color: army.hue }}
                    onClick={() => setChoice({ ...choice, [side]: id })}
                  >
                    <strong>{army.name}</strong>
                    <small>{id === "dinosaurs" ? dinosaurSpecies[rank] : army.attack}</small>
                  </button>
                );
              })}
            </fieldset>
          ))}
        </div>
        <div className="mt-5 flex gap-3">
          <button className="mc-btn px-4" onClick={onBack}>
            Back
          </button>
          <button
            className="mc-btn mc-btn-primary flex-1 py-3"
            onClick={() => onPlay(choice)}
          >
            Start match
          </button>
        </div>
      </section>
    </div>
  );
}
