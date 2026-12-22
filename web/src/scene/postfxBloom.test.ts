import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { softKneeBloom } from "./postfx";

// The sun glint on the squares whited out the board on high and ultra because
// three's bloom passes a pixel's whole colour; softKneeBloom keeps only the
// capped excess. If a three upgrade changes the shader line, this fails rather
// than the glare silently coming back.
describe("softKneeBloom", () => {
  it("rewrites the bloom high pass to the capped excess", () => {
    const bloom = new UnrealBloomPass(new THREE.Vector2(64, 64), 0.22, 0.6, 0.92);
    softKneeBloom(bloom);
    const shader = bloom.materialHighPassFilter.fragmentShader;
    expect(shader).toContain("float excess = min( max( v - luminosityThreshold, 0.0 ), 1.00 );");
    expect(shader).not.toContain("gl_FragColor = mix( outputColor, texel, alpha );");
    bloom.dispose();
  });
});
