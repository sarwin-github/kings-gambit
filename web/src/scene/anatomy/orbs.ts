import * as T from "three";
import { measureHand, PALM } from "./handProps";

/**
 * Three small glowing orbs hovering over the wizard king's open, upturned
 * free hand (armyRig stance turns it palm up), a loose cluster at different
 * heights, clear of the fingers. Each is a bright unlit core inside a soft
 * graded halo of nested additive shells. They are rigid children of the
 * forearm bone (ElbowL), so they ride the hand through every clip.
 *
 * Static: the game clones every piece material, and a clone keeps no shader
 * or render hooks (the orbs once drifted in a custom vertex shader). Their
 * materials keep their own colours in the game (`portrait`: no faction tint,
 * which would also give an unlit material an emissive it has no slot for).
 * They cast no shadow and are left out of picking.
 */
export function kingOrbs(scene: T.Object3D, white: boolean) {
  scene.updateMatrixWorld(true);
  const hand = measureHand(scene);
  if (!hand) return;
  // The palm's frame, in the forearm's: up off the palm, along the fingers,
  // and across the hand.
  const up = PALM.clone();
  const along = hand.axis.clone().addScaledVector(up, -hand.axis.dot(up)).normalize();
  const across = new T.Vector3().crossVectors(up, along);
  const base = hand.centre.clone().addScaledVector(up, 0.045);
  // height over the palm, across, along, radius
  const spots: [number, number, number, number][] = [
    [0, 0.016, 0.006, 0.0125],
    [0.022, -0.03, 0.014, 0.0095],
    [0.042, 0.01, -0.022, 0.011],
  ];
  const core = white ? 0xfff2c8 : 0xc9b8ff,
    glow = white ? 0xffd27a : 0x8a6cff;
  for (const [height, x, z, radius] of spots) {
    const at = base.clone().addScaledVector(up, height).addScaledVector(across, x).addScaledVector(along, z);
    // Keep the core clear of the curled fingers.
    for (let pass = 0; pass < 6; pass++) {
      const near = hand.points.reduce((a, q) => (q.distanceToSquared(at) < a.distanceToSquared(at) ? q : a));
      const gap = near.distanceTo(at) - (radius + 0.012);
      if (gap >= 0) break;
      at.addScaledVector(at.clone().sub(near).normalize(), -gap);
    }
    const parts: T.Mesh[] = [new T.Mesh(new T.SphereGeometry(radius, 16, 12), new T.MeshBasicMaterial({ color: core, toneMapped: false }))];
    // A graded glow: nested additive shells, brighter close in, so it fades
    // out instead of reading as a flat disc.
    for (const [scale, opacity] of [[1.45, 0.3], [2.1, 0.12], [3, 0.05]] as const) {
      const haloMat = new T.MeshBasicMaterial({
        color: glow,
        transparent: true,
        opacity,
        blending: T.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      parts.push(new T.Mesh(new T.SphereGeometry(radius * scale, 16, 12), haloMat));
    }
    parts.forEach((m, k) => {
      m.position.copy(at);
      m.renderOrder = 2 + k;
      m.castShadow = false;
      m.receiveShadow = false;
      m.userData.noShadow = true;
      m.raycast = () => {};
      m.name = "KingOrb";
      m.userData.orb = true;
      const material = m.material as T.Material;
      material.userData.portrait = true;
      material.userData.ownGlow = true;
      hand.bone.add(m);
    });
  }
  scene.updateMatrixWorld(true);
}
