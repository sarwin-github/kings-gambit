import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { BokehPass } from "three/examples/jsm/postprocessing/BokehPass.js";
import { boardFarDepth, sceneryOnlyBokeh } from "./postfx";

// Depth of field blurred the far rank in showcase games and nearly every piece
// after a checkmate dolly. Only the scenery behind the board may blur.
describe("scenery-only depth of field", () => {
  it("rewrites the bokeh shader so nothing nearer than the focus blurs", () => {
    const bokeh = new BokehPass(new THREE.Scene(), new THREE.PerspectiveCamera(), { focus: 11, aperture: 0.0016, maxblur: 0.006 });
    sceneryOnlyBokeh(bokeh);
    expect(bokeh.materialBokeh.fragmentShader).toContain("float factor = min( focus + viewZ, 0.0 );");
    bokeh.dispose();
  });

  it("puts the focus behind every square and the figure on it, from any angle", () => {
    const camera = new THREE.PerspectiveCamera(42, 1.6, 0.1, 100);
    for (const [x, y, z] of [[0, 9.4, 8.6], [2.4, 1.9, -1], [-8.5, 2.4, 10.5], [0, 14, 0.01]]) {
      camera.position.set(x, y, z);
      camera.lookAt(0, 0.6, 0);
      const far = boardFarDepth(camera);
      for (let file = 0; file < 8; file += 1) for (let rank = 0; rank < 8; rank += 1) for (const top of [0, 1.9]) {
        const at = new THREE.Vector3((file - 3.5) * 1.02, top, (rank - 3.5) * 1.02).applyMatrix4(camera.matrixWorldInverse);
        expect(-at.z).toBeLessThan(far);
      }
    }
  });
});
