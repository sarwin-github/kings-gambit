import * as T from "three";

/**
 * The robots' chest core burns: one whole, slightly domed lens fills the
 * socket's circle, and fire churns across all of it, rising from the bottom
 * in licking tongues, the whole disc breathing from black through red to
 * fiery red and back. Nothing reaches past the circle's edge.
 *
 * Game pieces are cloned from a cached template (pieces.ts), and a clone
 * keeps the template's geometry but not its render hooks, so the fire is
 * driven by one shared ticker that rewrites each template's colours once a
 * frame; every clone of that robot burns with it.
 */
export function coreFlame(scene: T.Object3D, hot = 0xff6a24, mid = 0xd81800, deep = 0x5a0000) {
  const core = scene.getObjectByName("Core");
  const size = core?.userData.size as T.Vector3 | undefined;
  if (!core || !size) return;
  const radius = (size.x / 2) * 0.96;
  // A shallow dome over the recess's face, in rings fine enough to carry
  // the fire's pattern.
  // Lifted clear of the recess's face so the two never fight for depth.
  const lens = dome(radius, size.z / 2 + 0.002, 14);
  const lensPos = lens.getAttribute("position") as T.BufferAttribute;
  const colors = new Float32Array(lensPos.count * 3);
  const color = new T.BufferAttribute(colors, 3);
  lens.setAttribute("color", color);
  const material = new T.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  // Keep the faction tint, hover highlight and shadow off the fire.
  material.userData.portrait = true;
  material.userData.ownGlow = true;
  const disc = new T.Mesh(lens, material);
  disc.name = "CoreFlame";
  disc.userData.noShadow = true;
  disc.castShadow = false;
  disc.frustumCulled = false;

  const ramp = [new T.Color(0x070100), new T.Color(deep), new T.Color(mid), new T.Color(hot)];
  const c = new T.Color();
  const seed = Math.random() * 100;
  const burn = (now: number) => {
    const t = now / 1000 + seed;
    // The fire swells to a fierce glow and sinks back to embers, unevenly.
    const breath = 0.1 + 0.9 * (0.5 + 0.5 * Math.sin(t * 2.1)) ** 1.5 * (0.75 + 0.25 * Math.sin(t * 0.67 + 1.1));
    // A slow, soft flutter: a fast one reads as a rendering fault.
    const flicker = 0.93 + 0.07 * Math.sin(t * 5.3) * Math.sin(t * 3.1 + 0.6);
    for (let i = 0; i < lensPos.count; i++) {
      const u = lensPos.getX(i) / radius, v = lensPos.getY(i) / radius;
      // Tongues of flame rising up the disc, swaying as they climb.
      const rise = v * 4.2 - t * 3.4;
      const sway = u * 6.5 + 1.6 * Math.sin(rise * 0.8 + t * 1.3);
      const tongues = 0.5 + 0.5 * Math.sin(sway) * Math.sin(rise);
      const churn = 0.5 + 0.5 * Math.sin(u * 3.1 - t * 1.7 + 2 * Math.sin(v * 3.3 + t * 0.9));
      // Hottest low and in the middle; darker toward the rim and top.
      const body = 1 - 0.45 * Math.hypot(u, v) - 0.2 * v;
      const heat = breath * flicker * body * (0.35 + 0.45 * tongues + 0.3 * churn);
      const k = Math.min(2.999, Math.max(0, heat * 3.1)), j = Math.floor(k);
      c.copy(ramp[j]).lerp(ramp[j + 1], k - j);
      colors[3 * i] = c.r; colors[3 * i + 1] = c.g; colors[3 * i + 2] = c.b;
    }
    color.needsUpdate = true;
  };
  burn(0);
  flames.add(burn);
  lens.addEventListener("dispose", () => flames.delete(burn));
  ticking ||= start();
  core.add(disc);
}

/** A dome of concentric rings, `rings` deep, over a disc of `radius`. */
function dome(radius: number, z0: number, rings: number) {
  const ring = new T.RingGeometry(0, radius, 64, rings);
  const p = ring.getAttribute("position") as T.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const r = Math.hypot(p.getX(i), p.getY(i)) / radius;
    p.setZ(i, z0 + 0.006 * Math.sqrt(Math.max(0, 1 - r * r)));
  }
  return ring;
}

const flames = new Set<(now: number) => void>();
let ticking = false;
function start() {
  if (typeof requestAnimationFrame !== "function") return false;
  const tick = (now: number) => {
    for (const burn of flames) burn(now);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return true;
}
