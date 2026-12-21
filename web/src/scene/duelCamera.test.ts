import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import { duelDirection, fitDuel } from "./duelCamera";

describe("capture framing", () => {
  it.each([0.46, 1, 16/9, 2.4])("keeps both fighters visible at aspect %s", aspect => {
    const a = new Vector3(-3.5, 0, 3.5);
    for (const b of [new Vector3(3.5, 0, -3.5), new Vector3(-3.5, 0, 2.9)]) {
      const away = duelDirection(new Vector3(0, 7, 9), a, b);
      const fov = aspect < 1 ? 68 : 38;
      const { focus, distance } = fitDuel(a, b, 1, 1.7, away, fov, aspect);
      const camera = new PerspectiveCamera(fov, aspect, .01, 100);
      camera.position.copy(focus).addScaledVector(away,distance);
      camera.lookAt(focus);
      camera.updateMatrixWorld();
      for (const base of [a,b]) {
        for (const y of [0, base === a ? 1 : 1.7]) {
          for (let i=0;i<8;i++) {
            const point = base.clone().add(new Vector3(.3*Math.cos(i*Math.PI/4), y, .3*Math.sin(i*Math.PI/4)));
            const screen = point.project(camera);
            expect(Math.max(Math.abs(screen.x),Math.abs(screen.y))).toBeLessThan(.9);
          }
        }
      }
    }
  });

  it("moves in as the attacker approaches and avoids lining up the fighters", () => {
    const victim = new Vector3();
    const away = duelDirection(new Vector3(0,4,8),new Vector3(0,0,5),victim);
    expect(Math.abs(away.x)).toBeGreaterThan(.5);
    const distance = (gap:number) => fitDuel(new Vector3(0,0,gap),victim,1,1,away,42,16/9).distance;
    expect(distance(6)).toBeGreaterThan(distance(2));
    expect(distance(2)).toBeGreaterThan(distance(.6));
  });
});
