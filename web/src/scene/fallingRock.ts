import * as T from "three";
import { rockSurfaces, sharedBoulder } from "./boulderThrow";

/**
 * A falling rock for the wizard rook's rockfall: the monster boulder's
 * weathered fieldstone (shape, albedo and normal maps, all shared), given its
 * own tilt, proportions and shade so a volley never shows the same stone twice.
 *
 * The returned group is scaled and spun by the caller; the stone inside keeps
 * its proportions. Only the material belongs to the rock - release it with
 * {@link releaseFallingRock}. The geometry and maps are shared and stay.
 */
export function fallingRock(index: number): T.Group {
  const { map, normal } = rockSurfaces();
  const hash = (k: number) => {
    const x = Math.sin(index * 127.1 + k * 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  // The stone map and contact shading already darken it, and a falling rock is
  // mostly seen from the side away from the key light: lift it a little above
  // the monster boulder, each one a touch lighter or darker than the last.
  const tone = 1.05 + 0.15 * hash(1);
  const material = new T.MeshStandardMaterial({
    map, normalMap: normal, normalScale: new T.Vector2(1.1, 1.1), vertexColors: true,
    color: new T.Color(tone, tone * 0.98, tone * 0.97), roughness: 0.94, metalness: 0,
  });
  material.name = "Falling rock";
  const stone = new T.Mesh(sharedBoulder(), material);
  stone.name = "Falling rock stone";
  stone.castShadow = true;
  // The unit boulder is about 1 across its radius; 0.32 matches the old rock.
  stone.scale.set(0.32 * (0.9 + 0.25 * hash(2)), 0.32 * (0.72 + 0.3 * hash(3)), 0.32 * (0.85 + 0.25 * hash(4)));
  stone.rotation.set(hash(5) * Math.PI * 2, hash(6) * Math.PI * 2, hash(7) * Math.PI * 2);
  const rock = new T.Group();
  rock.name = "Falling boulder";
  rock.add(stone);
  return rock;
}

/** Frees what the rock owns (its material). The shared stone stays. */
export function releaseFallingRock(rock: T.Group): void {
  rock.removeFromParent();
  rock.traverse((node) => {
    if ((node as T.Mesh).isMesh) ((node as T.Mesh).material as T.Material).dispose();
  });
}
