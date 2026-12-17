import * as T from "three";
import { Ease, type TweenManager } from "./tween";
import type { SpellLook } from "./spells";

const { smoothstep } = T.MathUtils;

// One draw for the sparks. The phase is a function of clip time so low frame
// rates change sampling density without changing the path or the detonation.
export class SpellSparks {
  readonly mesh = new T.InstancedMesh(
    new T.OctahedronGeometry(1),
    new T.MeshBasicMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      toneMapped: false,
    }),
    36,
  );
  private pose = new T.Object3D();
  constructor(scene: T.Scene, look: SpellLook) {
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.name = "Spell charge";
    for (let i = 0; i < 36; i++)
      this.mesh.setColorAt(i, new T.Color(i % 4 ? look.flame : look.core));
    scene.add(this.mesh);
  }
  update(at: T.Vector3, t: number, charge: boolean, scale = 1) {
    const mesh = this.mesh,
      p = this.pose;
    mesh.position.copy(at);
    mesh.count = charge ? 22 : 36;
    mesh.material.opacity = smoothstep(t, 0, 0.16);
    for (let i = 0; i < mesh.count; i++) {
      const u = (i + 0.5) / mesh.count;
      const angle = i * 2.39996 + t * (charge ? 4.6 : 1.35);
      const y = 2 * u - 1,
        r = Math.sqrt(1 - y * y);
      const progress = charge
        ? 1 - smoothstep(t, 0.04, 0.99)
        : (0.17 + 0.83 * smoothstep(t, 0, 0.78)) *
          (1 - 0.93 * smoothstep(t, 0.78, 1));
      const radius =
        (0.045 + progress * (0.43 + 0.16 * Math.sin(i * 73))) * scale;
      p.position.set(
        Math.cos(angle) * r * radius,
        y * radius,
        Math.sin(angle) * r * radius,
      );
      p.scale.setScalar(
        (0.009 + 0.009 * (i % 3)) * (charge ? 0.71 : 1) * scale,
      );
      p.lookAt(0, 0, 0);
      p.scale.z *= charge ? 2.7 : 1.8 + 6 * smoothstep(t, 0.73, 1);
      p.updateMatrix();
      mesh.setMatrixAt(i, p.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}

export async function windUpBlast(
  scene: T.Scene,
  tweens: TweenManager,
  at: T.Vector3,
  look: SpellLook,
  scale: number,
) {
  const sparks = new SpellSparks(scene, look);
  sparks.mesh.name = "Blast buildup";
  const shell = new T.Mesh(
    new T.SphereGeometry(1, 24, 14),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      uniforms: {
        tint: { value: new T.Color(look.flame) },
        brightness: { value: 0 },
      },
      vertexShader:
        "varying float edge; void main(){ vec4 v=modelViewMatrix*vec4(position,1.); edge=1.-max(0.,dot(normalize(normalMatrix*normal),normalize(-v.xyz))); gl_Position=projectionMatrix*v; }",
      fragmentShader:
        "uniform vec3 tint; uniform float brightness; varying float edge; void main(){gl_FragColor=vec4(mix(tint,vec3(1.),edge*edge*.62),brightness*(.045+.93*pow(edge,2.4)));}",
    }),
  );
  shell.position.copy(at);
  shell.visible = false;
  scene.add(shell);
  let landed = false;
  try {
    await tweens.to({
      duration: 0.47 + 0.08 * scale,
      easing: Ease.linear,
      onUpdate: (t) => {
        const radius =
          0.14 + 0.47 * smoothstep(t, 0, 0.78) - 0.51 * smoothstep(t, 0.78, 1);
        shell.visible = true;
        shell.scale.setScalar(radius * Math.sqrt(scale));
        shell.material.uniforms.brightness.value = 0.28 + 0.66 * t;
        sparks.update(at, t, false, Math.sqrt(scale));
        landed = t >= 1;
      },
    });
    return landed;
  } finally {
    sparks.dispose();
    shell.removeFromParent();
    shell.geometry.dispose();
    shell.material.dispose();
  }
}

// Keep a short world-space history of the actual animated blade. A fixed
// number of samples would make the trail much shorter on a fast GPU.
export async function bladeTrail(
  scene: T.Scene,
  tweens: TweenManager,
  tip: T.Object3D,
  impact: number,
  poison: boolean,
) {
  const capacity = 18,
    life = 0.112;
  const geo = new T.BufferGeometry();
  const vertices = new T.BufferAttribute(new Float32Array(capacity * 6), 3);
  const colors = new T.BufferAttribute(new Float32Array(capacity * 6), 3);
  geo.setAttribute("position", vertices);
  geo.setAttribute("color", colors);
  const faces: number[] = [];
  for (let i = 2; i < capacity * 2; i += 2)
    faces.push(i - 2, i - 1, i, i, i - 1, i + 1);
  geo.setIndex(faces);
  geo.setDrawRange(0, 0);
  const mesh = new T.Mesh(
    geo,
    new T.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.57,
      side: T.DoubleSide,
      blending: T.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  mesh.name = "Sword trail";
  mesh.frustumCulled = false;
  scene.add(mesh);
  const duration = impact + 0.24;
  const history: { v: T.Vector3; inner: T.Vector3; time: number }[] = [];
  const tint = new T.Color(poison ? 0xacf64a : 0xffe4b0);
  try {
    await tweens.to({
      duration,
      easing: Ease.linear,
      onUpdate: (t) => {
        const now = t * duration;
        if (now < impact * 0.63) return;
        if (now <= impact + 0.13) {
          const v = tip.getWorldPosition(new T.Vector3());
          const inner = v
            .clone()
            .lerp(tip.parent!.getWorldPosition(new T.Vector3()), 0.43);
          history.push({ v, inner, time: now });
        }
        while (
          history.length &&
          (history.length > capacity || now - history[0].time > life)
        )
          history.shift();
        history.forEach(({ v, inner, time }, i) => {
          const f = 1 - (now - time) / life;
          vertices.setXYZ(i * 2, v.x, v.y, v.z);
          vertices.setXYZ(i * 2 + 1, inner.x, inner.y, inner.z);
          colors.setXYZ(i * 2, tint.r * f, tint.g * f, tint.b * f);
          colors.setXYZ(i * 2 + 1, 0, 0, 0);
        });
        geo.setDrawRange(0, Math.max(0, history.length - 1) * 6);
        vertices.needsUpdate = colors.needsUpdate = true;
      },
    });
  } finally {
    mesh.removeFromParent();
    mesh.material.dispose();
    geo.dispose();
  }
}
