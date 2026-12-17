import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Army } from "../core/armies";

/**
 * Royal regalia for the kings, added after the figure is bound: each piece is
 * snapped onto the bind-pose surface by a ray, then parented rigidly to the
 * bone it rides on (Torso for chest pieces, Hips for the hanging ones).
 * Everything carries vertex colours so bakeOcclusion grounds it like the rest.
 */
const GOLD = 0xc8a04e;

export function addRegalia(scene: T.Group, army: Army, white: boolean) {
  if (army !== "templars" && army !== "wizards") return;
  scene.updateMatrixWorld(true);
  const body: T.Mesh[] = [];
  scene.traverse((o) => {
    if (!(o as T.Mesh).isMesh || o.name.startsWith("Portrait")) return;
    // The figure is still in its bind pose, so a static stand-in hits the same
    // surface without three.js skinning every vertex for every ray.
    const m = o as T.Mesh, proxy = new T.Mesh(m.geometry, m.material);
    proxy.matrixWorld.copy(m.matrixWorld);
    proxy.matrixAutoUpdate = false;
    body.push(proxy);
  });
  const ray = new T.Raycaster();
  // First surface met by a ray along `dir`, skipping anything beyond `limit`
  // on that axis (the Templar shield stands proud of the chest).
  const snap = (from: T.Vector3, dir: T.Vector3, limit = Infinity, lift = 0.006) => {
    ray.set(from, dir.clone().normalize());
    const along = (p: T.Vector3) => -p.dot(dir);
    const hit = ray.intersectObjects(body, false).find((h) => along(h.point) < limit);
    return hit ? hit.point.clone().addScaledVector(dir, -lift) : null;
  };
  const front = (x: number, y: number, limit = 0.2, lift = 0.006) =>
    snap(new T.Vector3(x, y, 0.6), new T.Vector3(0, 0, -1), limit, lift) ?? new T.Vector3(x, y, 0.14);

  const torso: T.BufferGeometry[] = [], hips: T.BufferGeometry[] = [], glow: T.BufferGeometry[] = [];
  const paint = (g: T.BufferGeometry, color: number) => {
    const geo = g.index ? g.toNonIndexed() : g;
    geo.deleteAttribute("uv");
    const c = new T.Color(color), n = geo.getAttribute("position").count;
    const rgb = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) rgb.set([c.r, c.g, c.b], 3 * i);
    geo.setAttribute("color", new T.BufferAttribute(rgb, 3));
    return geo;
  };
  const at = (g: T.BufferGeometry, p: T.Vector3, color: number, into = torso) =>
    into.push(paint(g.translate(p.x, p.y, p.z), color));

  // A beaded chain draped across a curve of (x, y) points, resting on the body.
  const chain = (points: [number, number][], bead = 0.0042, spacing = 0.0085, limit = 0.2) => {
    const curve = new T.CatmullRomCurve3(points.map(([x, y]) => front(x, y, limit, 0.004)));
    const count = Math.max(2, Math.round(curve.getLength() / spacing));
    for (let i = 0; i <= count; i++) {
      const p = curve.getPointAt(i / count);
      at(new T.SphereGeometry(bead, 6, 4).scale(1, 1, 0.75), p, GOLD);
    }
  };
  // A disc facing the viewer, laid on the surface at p.
  const disc = (p: T.Vector3, r: number, depth: number, color: number) =>
    at(new T.CylinderGeometry(r, r, depth, 20).rotateX(Math.PI / 2), p.clone().setZ(p.z + depth / 2), color);

  if (army === "templars") {
    // Chain of office from shoulder to shoulder, with a cross medallion.
    chain([[-0.118, 0.9], [-0.085, 0.82], [-0.04, 0.775], [0, 0.762], [0.04, 0.775], [0.085, 0.82], [0.118, 0.9]], 0.0046, 0.0095, 0.2);
    const m = front(0, 0.735, 0.2, 0.002);
    disc(m, 0.027, 0.007, GOLD);
    at(new T.TorusGeometry(0.027, 0.0028, 6, 24), m.clone().setZ(m.z + 0.007), GOLD);
    const face = m.z + 0.0085;
    const mark = white ? 0x9a1e24 : 0xe9e2cf;
    at(new T.BoxGeometry(0.0085, 0.034, 0.004), new T.Vector3(0, m.y, face), mark);
    at(new T.BoxGeometry(0.026, 0.0085, 0.004), new T.Vector3(0, m.y + 0.004, face), mark);
    // Jewelled clasps where the cape meets the shoulders.
    for (const s of [-1, 1]) {
      const c = front(s * 0.128, 0.9, 0.2, 0.002);
      disc(c, 0.018, 0.008, GOLD);
      at(new T.SphereGeometry(0.0085, 10, 8).scale(1, 1, 0.6), c.clone().setZ(c.z + 0.009), white ? 0x9a1e24 : 0x2d6b4f);
    }
    // An empty scabbard hung from the belt on the left hip: the locket rides
    // at the hip's outer side and the chape swings back and out, clear of the
    // thigh through the stride. Flat side against the leg.
    const top = new T.Vector3(-0.186, 0.49, -0.012);
    const tilt = new T.Quaternion().setFromEuler(new T.Euler(0.44, 0, -0.27));
    const along = new T.Vector3(0, -1, 0).applyQuaternion(tilt);
    const place = (g: T.BufferGeometry, t: number, color: number) =>
      at(g.applyQuaternion(tilt), top.clone().addScaledVector(along, t), color, hips);
    const hide = white ? 0x3a2618 : 0x1c1512;
    place(new T.CylinderGeometry(0.019, 0.012, 0.34, 10).scale(0.45, 1, 1), 0.17, hide);
    place(new T.CylinderGeometry(0.0215, 0.0215, 0.032, 10).scale(0.52, 1, 1), 0.016, GOLD);
    place(new T.CylinderGeometry(0.0175, 0.0175, 0.014, 10).scale(0.52, 1, 1), 0.13, GOLD);
    place(new T.ConeGeometry(0.0135, 0.04, 10).rotateX(Math.PI).scale(0.52, 1, 1), 0.355, GOLD);
    // The frog: two straps from the sword belt to the locket and the band.
    const belt = (from: T.Vector3, t: number) => {
      const to = top.clone().addScaledVector(along, t);
      const d = to.clone().sub(from), len = d.length();
      const g = new T.BoxGeometry(0.004, len, 0.011)
        .applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize()));
      at(g, from.clone().add(to).multiplyScalar(0.5), hide, hips);
    };
    belt(new T.Vector3(-0.17, 0.535, 0.03), 0.004);
    belt(new T.Vector3(-0.165, 0.535, -0.06), 0.125);
  } else {
    // Amulet on a fine chain, a gem that holds its own light.
    chain([[-0.062, 0.99], [-0.05, 0.91], [-0.026, 0.86], [0, 0.845], [0.026, 0.86], [0.05, 0.91], [0.062, 0.99]], 0.0034, 0.0075, 0.3);
    const m = front(0, 0.81, 0.3, 0.002);
    at(new T.CylinderGeometry(0.024, 0.024, 0.006, 6).rotateX(Math.PI / 2).rotateZ(Math.PI / 6), m.clone().setZ(m.z + 0.003), GOLD);
    at(new T.TorusGeometry(0.024, 0.0025, 6, 6).rotateZ(Math.PI / 6), m.clone().setZ(m.z + 0.006), GOLD);
    glow.push(paint(new T.OctahedronGeometry(0.013, 0).scale(1, 1.25, 0.6).translate(m.x, m.y, m.z + 0.011), 0xffffff));
    // Gold clasps pinning the mantle at the collarbones.
    for (const s of [-1, 1]) {
      const c = front(s * 0.085, 0.95, 0.3, 0.002);
      disc(c, 0.014, 0.007, GOLD);
      at(new T.SphereGeometry(0.0065, 10, 8).scale(1, 1, 0.6), c.clone().setZ(c.z + 0.008), white ? 0x2a5bd7 : 0x8f1d22);
    }
    // A grimoire hung from the girdle on the right hip, on a short strap.
    const b = front(0.115, 0.5, 0.3, 0.015);
    const rot = new T.Quaternion().setFromEuler(new T.Euler(0.08, 0.5, -0.1));
    const put = (g: T.BufferGeometry, off: T.Vector3, color: number) =>
      at(g.applyQuaternion(rot), b.clone().add(off.applyQuaternion(rot)), color, hips);
    const cover = white ? 0x5a1f1a : 0x1f2a4a;
    put(new T.BoxGeometry(0.066, 0.088, 0.026), new T.Vector3(), cover);
    put(new T.BoxGeometry(0.06, 0.08, 0.02), new T.Vector3(0.006, 0, 0), 0xe8dcc0);
    put(new T.BoxGeometry(0.068, 0.012, 0.028), new T.Vector3(0, 0.036, 0), GOLD);
    put(new T.BoxGeometry(0.068, 0.012, 0.028), new T.Vector3(0, -0.036, 0), GOLD);
    put(new T.CylinderGeometry(0.011, 0.011, 0.004, 14).rotateX(Math.PI / 2), new T.Vector3(0, 0, 0.0145), GOLD);
    put(new T.BoxGeometry(0.008, 0.05, 0.006), new T.Vector3(-0.02, 0.066, 0), 0x3a2618);
  }

  const material = new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.62, roughness: 0.38 });
  const attach = (parts: T.BufferGeometry[], bone: string, mat: T.Material, name: string) => {
    if (!parts.length) return;
    const pivot = scene.getObjectByName(bone)!;
    const origin = pivot.getWorldPosition(new T.Vector3());
    const geo = mergeGeometries(parts)!.translate(-origin.x, -origin.y, -origin.z);
    const mesh = new T.Mesh(geo, mat);
    mesh.name = name;
    mesh.castShadow = true;
    pivot.add(mesh);
  };
  attach(torso, "Torso", material, "Regalia");
  attach(hips, "Hips", material, "RegaliaHip");
  attach(
    glow,
    "Torso",
    new T.MeshStandardMaterial({ color: white ? 0x7fd0ff : 0xff6a5a, emissive: white ? 0x2f8cff : 0xff2a1a, emissiveIntensity: 1.6, roughness: 0.2 }),
    "RegaliaGem",
  );
  scene.updateMatrixWorld(true);
}
