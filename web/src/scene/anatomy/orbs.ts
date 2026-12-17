import * as T from "three";

/**
 * A few small glowing orbs hovering behind the wizard king's shoulders,
 * drifting and bobbing slowly. Each is a bright unlit core inside a soft
 * additive halo, hung from the Torso bone so it follows the body.
 *
 * The orbs cast no shadow and are left out of picking.
 */
// (They used to drift in a custom vertex shader, but the game clones every
// piece material, and the cloned orb materials broke whole frames in
// refreshUniformsCommon. They now hold still relative to the body, riding
// its idle sway; no custom shader.)
const drifting = (_material: T.Material, _phase: number) => {};

export function kingOrbs(scene: T.Object3D, white: boolean) {
  const torso = scene.getObjectByName("Torso");
  if (!torso) return;
  scene.updateMatrixWorld(true);
  // Behind the shoulders and the head, in the torso's frame: placed from
  // the shoulder joints so they sit right after the body is reshaped.
  const toTorso = new T.Matrix4().copy(torso.matrixWorld).invert();
  const shoulder = (name: string) =>
    new T.Vector3().setFromMatrixPosition(scene.getObjectByName(name)!.matrixWorld).applyMatrix4(toTorso);
  const l = shoulder("ArmL"),
    r = shoulder("ArmR");
  const mid = l.clone().add(r).multiplyScalar(0.5);
  const spots: [T.Vector3, number][] = [
    [new T.Vector3(r.x - 0.05, mid.y + 0.05, mid.z - 0.2), 0.017],
    [new T.Vector3(l.x + 0.06, mid.y + 0.12, mid.z - 0.22), 0.014],
    [new T.Vector3(r.x + 0.02, mid.y + 0.3, mid.z - 0.24), 0.02],
  ];
  const core = white ? 0xfff2c8 : 0xc9b8ff,
    glow = white ? 0xffd27a : 0x8a6cff;
  spots.forEach(([at, radius], k) => {
    const phase = k * 2.1 + 0.7;
    const coreMat = new T.MeshBasicMaterial({ color: core, toneMapped: false });
    drifting(coreMat, phase);
    const orb = new T.Mesh(new T.SphereGeometry(radius, 16, 12), coreMat);
    const parts: T.Mesh[] = [orb];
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
      drifting(haloMat, phase);
      parts.push(new T.Mesh(new T.SphereGeometry(radius * scale, 16, 12), haloMat));
    }
    for (const m of parts) {
      m.position.copy(at);
      m.castShadow = false;
      m.receiveShadow = false;
      m.raycast = () => {};
      m.name = "KingOrb";
      m.userData.orb = true;
      torso.add(m);
    }
  });
}
