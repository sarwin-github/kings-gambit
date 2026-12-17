import { useEffect, useRef, useState } from "react";
import * as T from "three";
import { armies, type Army, type Lineup } from "../core/armies";
import { figure } from "../scene/armyFigures";
import "./armyPicker.css";

import type { PieceKind } from "../core/types";

function Gallery({ lineup, rank }: { lineup: Lineup; rank: PieceKind }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    let active=true;
    const renderer = new T.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
    });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    const scene = new T.Scene();
    const key = new T.DirectionalLight(0xffefd3, 2.8);
    key.position.set(3, 4, 4);
    const rim = new T.DirectionalLight(0xadcfff, 3);
    rim.position.set(-2, 2, -3);
    scene.add(key, rim, new T.HemisphereLight(0xffffff, 0xdbb7a0, 1.65));
    const camera = new T.OrthographicCamera(-2, 2, 1, -1, 0.1, 20);
    camera.position.set(0, 1.4, 6);
    camera.lookAt(0, 0.8, 0);
    for (const side of ["w", "b"] as const) {
      const model = figure(lineup[side], side, rank, ()=>{if(active) draw()}).scene;
      const bounds = new T.Box3().setFromObject(model);
      const height = bounds.max.y - bounds.min.y;
      model.scale.setScalar(1.83 / height);
      model.position.y = -0.115 - bounds.min.y * model.scale.y;
      model.position.x = side === "w" ? -1 : 1;
      model.rotation.y = side === "w" ? 0.38 : -0.38;
      scene.add(model);
    }
    const draw = () => {
      renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
      renderer.render(scene, camera);
    };
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    draw();
    return () => {
      active=false;
      observer.disconnect();
      scene.traverse((obj) => {
        if (obj instanceof T.SkinnedMesh) obj.skeleton.dispose();
        if (obj instanceof T.Mesh) {
          obj.geometry.dispose();
          obj.material.dispose();
        }
      });
      renderer.dispose();
    };
  }, [lineup, rank]);
  return <canvas aria-hidden="true" ref={ref} className="army-gallery" />;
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
                    <small>{army.attack}</small>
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
