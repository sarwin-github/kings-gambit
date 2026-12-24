import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OVERLAY_LAYER } from "./rankBadges";
import { BokehPass } from "three/examples/jsm/postprocessing/BokehPass.js";
import { SSAOPass } from "three/examples/jsm/postprocessing/SSAOPass.js";
import { SMAAPass } from "three/examples/jsm/postprocessing/SMAAPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";

import type { ArenaLook } from "./arena";
import { ARENA_LOOKS, DEFAULT_ARENA } from "./arena";
import { QUALITY_SETTINGS, type QualityPreset } from "./quality";

/** Half the board with its frame and the figures that lean over it, and the tallest of them. */
const BOARD_REACH = 5.2, FIGURE_TOP = 2.2;
const corner = new THREE.Vector3();

/** View depth of the farthest corner of the board: everything a player needs to see is nearer than this. */
export function boardFarDepth(camera: THREE.Camera): number {
  camera.updateMatrixWorld();
  let far = 0;
  for (const x of [-BOARD_REACH, BOARD_REACH])
    for (const z of [-BOARD_REACH, BOARD_REACH])
      for (const y of [0, FIGURE_TOP]) far = Math.max(far, -corner.set(x, y, z).applyMatrix4(camera.matrixWorldInverse).z);
  return far;
}

const BOKEH_FACTOR = "float factor = ( focus + viewZ );";

/**
 * Keeps depth of field off the board. Three's pass blurs everything away from one
 * focus distance, so on high and ultra the far rank, or after a checkmate dolly
 * nearly every piece, went out of focus. Only what lies behind `focus` blurs now.
 */
export function sceneryOnlyBokeh(bokeh: BokehPass): void {
  const material = bokeh.materialBokeh;
  if (!material.fragmentShader.includes(BOKEH_FACTOR)) {
    // An unknown shader could blur the pieces again: no blur is the safe reading.
    (bokeh.uniforms as unknown as Record<string, { value: number }>).maxblur.value = 0;
    return;
  }
  material.fragmentShader = material.fragmentShader.replace(BOKEH_FACTOR, "float factor = min( focus + viewZ, 0.0 );");
  material.needsUpdate = true;
}

/** Most a single pixel adds to the bloom, above the threshold (linear light). */
export const BLOOM_EXCESS_CAP = 1.0;

/** The high-pass line three's UnrealBloomPass ends on; replaced by softKneeBloom. */
const HIGH_PASS_OUT = "gl_FragColor = mix( outputColor, texel, alpha );";

/**
 * three's bloom passes a pixel's whole colour once it clears the threshold, so
 * a sun glint on the polished squares (luminance far above 1) flooded the
 * figures standing on it with haze. Only the part above the threshold glows
 * now, capped per pixel: spells and fire still bloom, a glint can't white out
 * the board.
 */
export function softKneeBloom(bloom: UnrealBloomPass): void {
  const material = bloom.materialHighPassFilter;
  if (!material.fragmentShader.includes(HIGH_PASS_OUT)) return;
  material.fragmentShader = material.fragmentShader.replace(
    HIGH_PASS_OUT,
    `float excess = min( max( v - luminosityThreshold, 0.0 ), ${BLOOM_EXCESS_CAP.toFixed(2)} );\n` +
      "\t\t\tgl_FragColor = vec4( texel.rgb * ( excess / max( v, 1e-4 ) ), 1.0 );",
  );
  material.needsUpdate = true;
}

/**
 * SSAO draws its normal buffer through one override material for every mesh.
 * three re-derives that material's program each time the next mesh differs in
 * kind (skinned after static, instanced, morphed): hundreds of times a frame
 * across a board of figures, about a millisecond of CPU per frame for
 * nothing. One normal material per mesh kind keeps every draw on its program.
 */
function normalsByVariant(ssao: SSAOPass): void {
  type Override = (renderer: THREE.WebGLRenderer, material: THREE.Material, target: THREE.WebGLRenderTarget, clearColor?: number, clearAlpha?: number) => void;
  const pass = ssao as unknown as { _renderOverride: Override; scene: THREE.Scene; camera: THREE.Camera };
  const base = pass._renderOverride.bind(ssao);
  const variants = new Map<string, THREE.MeshNormalMaterial>();
  const meshes: THREE.Mesh[] = [];
  const materials: (THREE.Material | THREE.Material[])[] = [];
  // Alpha-cut foliage cards (forest.ts) would draw as solid quads here and
  // darken the sky between the leaves: they sit out of the normal pass.
  const skipped: THREE.Object3D[] = [];
  const clear = new THREE.Color();
  const shown = (m: THREE.Material | THREE.Material[]) => Array.isArray(m) ? m.some((x) => x.visible) : m.visible;
  pass._renderOverride = (renderer, material, target, clearColor, clearAlpha) => {
    if (material !== ssao.normalMaterial) return base(renderer, material, target, clearColor, clearAlpha);
    pass.scene.traverseVisible((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || !shown(mesh.material)) return;
      if (mesh.userData.noAO) {
        skipped.push(mesh);
        return;
      }
      const inst = mesh as unknown as THREE.InstancedMesh;
      const morph = mesh.geometry.morphAttributes;
      const key = `${(mesh as THREE.SkinnedMesh).isSkinnedMesh ? 1 : 0}${inst.isInstancedMesh ? `i${inst.instanceColor ? 1 : 0}${inst.morphTexture ? 1 : 0}` : ""}${(mesh as unknown as THREE.BatchedMesh).isBatchedMesh ? "b" : ""}${morph.position?.length ?? 0}${morph.normal ? "n" : ""}${morph.color ? "c" : ""}`;
      let variant = variants.get(key);
      if (!variant) variants.set(key, (variant = ssao.normalMaterial.clone()));
      meshes.push(mesh);
      materials.push(mesh.material);
      mesh.material = variant;
    });
    renderer.getClearColor(clear);
    const alpha = renderer.getClearAlpha();
    const autoClear = renderer.autoClear;
    try {
      renderer.setRenderTarget(target);
      renderer.autoClear = false;
      renderer.setClearColor(clearColor ?? 0x7777ff);
      renderer.setClearAlpha(clearAlpha ?? 1);
      renderer.clear();
      for (const object of skipped) object.visible = false;
      renderer.render(pass.scene, pass.camera);
    } finally {
      for (const object of skipped) object.visible = true;
      skipped.length = 0;
      for (let i = 0; i < meshes.length; i++) meshes[i].material = materials[i];
      meshes.length = 0;
      materials.length = 0;
      renderer.autoClear = autoClear;
      renderer.setClearColor(clear);
      renderer.setClearAlpha(alpha);
    }
  };
}

/**
 * Warm/cool medieval grade: lifted blacks, split-toned highlights and shadows,
 * gentle grain and a vignette. Runs after tone mapping, before SMAA.
 */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uVignette: { value: 1.05 },
    uGrain: { value: 0.045 },
    uLift: { value: 0.02 },
    uStrength: { value: 1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uLift;
    uniform float uStrength;
    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 color = texel.rgb;
      float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));

      // Split tone: torchlight into highlights, moonlit steel into shadows.
      vec3 warm = vec3(1.06, 0.99, 0.88);
      vec3 cool = vec3(0.86, 0.93, 1.10);
      vec3 graded = color * mix(cool, warm, smoothstep(0.15, 0.75, luma));

      // Filmic contrast with lifted blacks.
      graded = mix(vec3(uLift), graded, 1.04);
      graded = clamp((graded - 0.5) * 1.06 + 0.5, 0.0, 1.4);

      // Vignette.
      vec2 centred = vUv - 0.5;
      float vignette = 1.0 - dot(centred, centred) * uVignette;
      graded *= clamp(vignette, 0.0, 1.0);

      // Film grain.
      float grain = (hash(vUv * 512.0 + fract(uTime) * 97.0) - 0.5) * uGrain;
      graded += grain;

      gl_FragColor = vec4(mix(color, graded, uStrength), texel.a);
    }
  `,
};

/**
 * Cinematic pipeline. Passes are rebuilt whenever the graphics preset changes so
 * each preset really does cost less — Low bypasses the composer entirely.
 */
export class PostFX {
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private bokehPass: BokehPass | null = null;
  private gradePass: ShaderPass | null = null;
  private ssaoPass: SSAOPass | null = null;
  private preset: QualityPreset;
  private grade: ArenaLook["grade"] = ARENA_LOOKS[DEFAULT_ARENA].grade;
  private bloom: ArenaLook["bloom"] = ARENA_LOOKS[DEFAULT_ARENA].bloom;
  private cinematic = false;
  private elapsed = 0;
  /** Set when a pass misbehaves on this GPU — from then on we render straight. */
  private direct = false;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
  ) {
    this.preset = "high";
  }

  get enabled(): boolean {
    return this.composer !== null;
  }

  setPreset(preset: QualityPreset): void {
    this.preset = preset;
    this.build();
  }

  private build(): void {
    this.dispose();
    const settings = QUALITY_SETTINGS[this.preset];
    if (this.direct || !settings.postFx) return;

    const size = new THREE.Vector2();
    this.renderer.getSize(size);

    const composer = new EffectComposer(this.renderer);
    composer.setPixelRatio(this.renderer.getPixelRatio());
    composer.setSize(size.x, size.y);

    const renderPass = new RenderPass(this.scene, this.camera);
    composer.addPass(renderPass);

    // SSAO only multiplies occlusion onto the buffer the RenderPass filled —
    // it never draws the beauty pass itself, so RenderPass must stay enabled.
    if (settings.ssao) {
      const ssao = new SSAOPass(this.scene, this.camera, size.x, size.y);
      ssao.kernelRadius = 0.35;
      ssao.minDistance = 0.0015;
      ssao.maxDistance = 0.12;
      normalsByVariant(ssao);
      composer.addPass(ssao);
      this.ssaoPass = ssao;
    }

    if (settings.bloom) {
      const bloom = new UnrealBloomPass(
        new THREE.Vector2(size.x, size.y),
        this.bloom.strength,
        this.bloom.radius,
        this.bloom.threshold,
      );
      softKneeBloom(bloom);
      composer.addPass(bloom);
      this.bloomPass = bloom;
    }

    if (settings.dof) {
      const bokeh = new BokehPass(this.scene, this.camera, { focus: 11, aperture: 0.0016, maxblur: 0.006 });
      sceneryOnlyBokeh(bokeh);
      bokeh.enabled = this.cinematic;
      composer.addPass(bokeh);
      this.bokehPass = bokeh;
    }

    composer.addPass(new OutputPass());

    if (settings.grade) {
      const grade = new ShaderPass(GradeShader);
      composer.addPass(grade);
      this.gradePass = grade;
      this.pushGrade();
    }

    if (settings.smaa) {
      composer.addPass(new SMAAPass());
    }

    this.composer = composer;
  }

  /**
   * Arena themes carry their own grade: the dusk siege keeps the heavy vignette
   * and grain, daylight maps pull both right back so the sculpts stay crisp.
   */
  setGrade(grade: ArenaLook["grade"]): void {
    this.grade = grade;
    this.pushGrade();
  }

  /**
   * Daylight maps need a much higher bloom threshold: their tiles already sit
   * near white after tone mapping, so a dusk-tuned threshold makes the whole
   * board glow and washes the sculpts out.
   */
  setBloom(bloom: ArenaLook["bloom"]): void {
    this.bloom = bloom;
    if (!this.bloomPass) return;
    this.bloomPass.strength = bloom.strength;
    this.bloomPass.radius = bloom.radius;
    this.bloomPass.threshold = bloom.threshold;
  }

  private pushGrade(): void {
    if (!this.gradePass) return;
    const uniforms = this.gradePass.uniforms as unknown as Record<string, { value: number }>;
    // Softer than the maps were staged with: the corners went near black.
    uniforms.uVignette.value = this.grade.vignette * 0.65;
    uniforms.uGrain.value = this.grade.grain;
    uniforms.uLift.value = this.grade.lift;
    uniforms.uStrength.value = this.grade.strength;
  }

  /** Softens the scenery behind the board for the intro, showcase, promotion picker and checkmate dolly. */
  setCinematic(active: boolean): void {
    this.cinematic = active;
    if (this.bokehPass) this.bokehPass.enabled = active;
  }

  get isCinematic(): boolean {
    return this.cinematic;
  }

  setSize(width: number, height: number): void {
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
    this.composer?.setSize(width, height);
    if (this.ssaoPass) this.ssaoPass.setSize(width, height);
  }

  /**
   * Permanently drops back to a plain forward render. Used when the composer
   * throws or produces an empty frame on the player's GPU.
   */
  forceDirect(reason: string): void {
    if (this.direct) return;
    this.direct = true;
    console.warn(`[postfx] disabling post-processing: ${reason}`);
    this.dispose();
  }

  render(delta: number): void {
    this.elapsed += delta;
    if (this.gradePass) {
      (this.gradePass.uniforms as unknown as Record<string, { value: number }>).uTime.value = this.elapsed;
    }
    if (this.composer) {
      try {
        if (this.bokehPass?.enabled) {
          (this.bokehPass.uniforms as unknown as Record<string, { value: number }>).focus.value = boardFarDepth(this.camera);
        }
        // The crests skip the composer: bloom and the grade made them glow.
        this.camera.layers.disable(OVERLAY_LAYER);
        this.composer.render(delta);
        this.renderOverlay();
        return;
      } catch (error) {
        this.forceDirect(`composer error (${String(error)})`);
      }
    }
    this.camera.layers.enable(OVERLAY_LAYER);
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Draws only the overlay layer (the floating crests) over the finished
   * frame on the canvas: no clear, no background, no shadow-map refresh.
   */
  /** Lights also on the overlay layer (see renderOverlay), rescanned now and then. */
  private overlayLightScan = 0;

  private renderOverlay(): void {
    const renderer = this.renderer;
    // A pass that collected no lights changed the light state's version, and
    // so every lit material re-derived its program on the next frame's main
    // pass. Lights seen on the overlay layer too keep that state unchanged.
    if (this.overlayLightScan-- <= 0) {
      this.overlayLightScan = 30;
      this.scene.traverse((object) => { if ((object as THREE.Light).isLight) object.layers.enable(OVERLAY_LAYER); });
    }
    const shadows = renderer.shadowMap;
    const autoClear = renderer.autoClear;
    const autoUpdate = shadows.autoUpdate;
    const needsUpdate = shadows.needsUpdate;
    const background = this.scene.background;
    const mask = this.camera.layers.mask;
    renderer.autoClear = false;
    shadows.autoUpdate = false;
    shadows.needsUpdate = false;
    this.scene.background = null;
    this.camera.layers.set(OVERLAY_LAYER);
    try {
      renderer.setRenderTarget(null);
      renderer.render(this.scene, this.camera);
    } finally {
      this.camera.layers.mask = mask;
      this.scene.background = background;
      renderer.autoClear = autoClear;
      shadows.autoUpdate = autoUpdate;
      shadows.needsUpdate = needsUpdate;
    }
  }

  dispose(): void {
    this.composer?.dispose();
    this.composer = null;
    this.bloomPass = null;
    this.bokehPass = null;
    this.gradePass = null;
    this.ssaoPass = null;
  }
}
