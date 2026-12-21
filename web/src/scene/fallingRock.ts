import * as T from "three";
import { crackField, fbm, lattice, rockSurfaces, sharedBoulder } from "./boulderThrow";

const { smoothstep, clamp } = T.MathUtils;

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

// ---------------------------------------------------------------------------
// The wizard bishop's meteor: a charred lump of basalt split by cracks that
// glow from the molten heart, on the same worn boulder shape. The cracks run
// along some cell borders of a cellular noise and not others, so they branch
// and wander instead of tracing a regular net.

const SIZE = 256;
type MeteorMaps = { map: T.DataTexture; emissive: T.DataTexture; normal: T.DataTexture };
let meteorMaps: MeteorMaps | null = null;

/** Albedo, glow and normal maps for the meteor, generated once and shared. */
function meteorSurfaces(): MeteorMaps {
  if (meteorMaps) return meteorMaps;
  const lumps = fbm([4, 8, 16, 32, 64], 307);
  const grain = fbm([32, 64], 331);
  const speck = lattice(SIZE, 359);
  const veins = fbm([3, 6], 383), hairVeins = fbm([5, 10], 409);
  const cracks = crackField(5, 433), fine = crackField(12, 457);
  const height = new Float32Array(SIZE * SIZE);
  const albedo = new Uint8Array(SIZE * SIZE * 4), glow = new Uint8Array(SIZE * SIZE * 4);
  const rock = new T.Color(), heat = new T.Color();
  const soot = new T.Color(0x120d0b), basalt = new T.Color(0x3a302a), ash = new T.Color(0x5c4f45);
  const white = new T.Color(0xffe2a0), orange = new T.Color(0xff7a18), red = new T.Color(0x9a1804);
  const ember = new T.Color(.16, .025, 0), sheen = new T.Color();
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE, v = y / SIZE, i = y * SIZE + x;
      const body = lumps(u, v), g = grain(u, v);
      // No fine detail at the poles, where the sphere's rows pinch together.
      const clear = smoothstep(v, .05, .2) * (1 - smoothstep(v, .8, .95));
      // Only some cell borders split open, so the cracks wander and branch.
      const open = smoothstep(veins(u, v), .42, .6) * clear;
      const crack = (1 - smoothstep(cracks(u, v), .008, .05)) * open;
      const hair = (1 - smoothstep(fine(u, v), .006, .022)) * smoothstep(hairVeins(u, v), .52, .66) * clear;
      const cut = Math.max(crack, hair * .7);
      height[i] = (body * .75 + g * .25) - cut * .55;
      // Sooty basalt, paler on the knobs the air has scoured, flecked with grit.
      rock.copy(soot).lerp(basalt, clamp(body * 1.7 - .35, 0, 1)).lerp(ash, .45 * smoothstep(g, .55, .8));
      const h = speck[i];
      if (h > .97) rock.offsetHSL(0, 0, .06); else if (h < .04) rock.offsetHSL(0, 0, -.04);
      rock.lerp(soot, cut * .9);
      // Molten in the cracks: white-hot along the middle, cooling to red at the
      // lips, plus a dull ember sheen deep in the hollows.
      const core = Math.pow(crack, 2.2) + .45 * Math.pow(hair, 2);
      heat.copy(red).multiplyScalar(cut).lerp(orange, clamp(core * 1.4, 0, 1)).lerp(white, clamp(core * 1.6 - .7, 0, 1));
      heat.add(sheen.copy(ember).multiplyScalar((1 - smoothstep(body, .3, .5)) * clear));
      albedo.set([rock.r, rock.g, rock.b].map((c) => Math.round(clamp(c, 0, 1) * 255)).concat(255), i * 4);
      glow.set([heat.r, heat.g, heat.b].map((c) => Math.round(clamp(c, 0, 1) * 255)).concat(255), i * 4);
    }
  const normals = new Uint8Array(SIZE * SIZE * 4);
  const at = (x: number, y: number) => height[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)];
  const n = new T.Vector3();
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      n.set((at(x - 1, y) - at(x + 1, y)) * 7, (at(x, y - 1) - at(x, y + 1)) * 7, 1).normalize();
      normals.set([n.x, n.y, n.z].map((c) => Math.round((c * .5 + .5) * 255)).concat(255), (y * SIZE + x) * 4);
    }
  const texture = (bytes: Uint8Array, color: boolean) => {
    const t = new T.DataTexture(bytes, SIZE, SIZE);
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.generateMipmaps = true;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.magFilter = T.LinearFilter;
    t.anisotropy = 4;
    if (color) t.colorSpace = T.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  meteorMaps = { map: texture(albedo, true), emissive: texture(glow, true), normal: texture(normals, false) };
  return meteorMaps;
}

/**
 * The meteor's rock (radius about 0.32, like the old faceted shell). The
 * shape and maps are shared; dispose only the material.
 */
export function meteorRock(): T.Mesh<T.BufferGeometry, T.MeshStandardMaterial> {
  const { map, emissive, normal } = meteorSurfaces();
  const material = new T.MeshStandardMaterial({
    map, emissiveMap: emissive, emissive: 0xffffff, emissiveIntensity: 2.4,
    normalMap: normal, normalScale: new T.Vector2(1.4, 1.4), vertexColors: true, roughness: .9, metalness: 0,
  });
  material.name = "Meteor rock";
  const mesh = new T.Mesh(sharedBoulder(), material);
  mesh.name = "Meteor rock";
  mesh.scale.setScalar(.31);
  return mesh;
}

/** Frees the meteor maps (scene teardown). They are rebuilt on the next meteor. */
export function disposeMeteorAssets(): void {
  if (!meteorMaps) return;
  for (const t of Object.values(meteorMaps)) t.dispose();
  meteorMaps = null;
}
