import type * as THREE from "three";

/**
 * Keeps every shader program the renderer compiles for the rest of the game.
 *
 * three.js destroys a program as soon as the last material using it is
 * disposed. Battle effects build fresh materials and dispose them when they
 * end, so their programs died with them, and the next capture compiled them
 * again: a stall of 100–500 ms each time, on the same frame of every attack.
 * A program is a few kilobytes of GPU memory, and the game only ever makes a
 * few hundred, so holding on to them costs little and each effect stalls at
 * most once per session.
 */
export function keepShaderPrograms(renderer: THREE.WebGLRenderer): void {
  // renderer.info.programs is the renderer's own program list: three pushes
  // each new program onto it and destroys one when its use count reaches zero.
  const programs = renderer.info.programs as unknown as Array<{ usedTimes: number }> | null;
  if (!programs || (programs as { kept?: boolean }).kept) return;
  const push = programs.push;
  programs.push = function (...added) {
    // One permanent extra use, so the count can never fall to zero.
    for (const program of added) program.usedTimes += 1;
    return push.apply(this, added);
  };
  (programs as { kept?: boolean }).kept = true;
}
