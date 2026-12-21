import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Ease, type TweenManager } from "./tween";
import type { EffectsSystem } from "./effects";

/**
 * The wizard queen's kill: an enchanted lotus forces its way up through the
 * stone under the victim.
 *
 * Three whorls of cupped, veined petals unfurl one after another over a
 * ring of sepals and broad leaves, a crown of glowing stamens rises round the
 * victim's feet and pollen spirals up the body while the veins light from the
 * heart outwards. On `prime` (the caster's wind-up at the body) the petals
 * snap shut round the victim and blaze; when the blow lands they burst off
 * and flutter away, and the rest of the plant sinks back into the floor.
 *
 * The petals and leaves are one curved blade, bent on the GPU by a per-petal
 * curl, so each whorl curls open from a bud with no per-frame geometry work.
 */

const { smoothstep, lerp } = T.MathUtils;

/** Tile surface the plant grows from. */
const FLOOR = 0.055;
/** Seconds from the first shoot to the full bloom. */
export const BLOOM_OPEN = 1.15;
/** Seconds the petals take to snap shut on the victim (while `prime` charges). */
export const BLOOM_SHUT = 0.5;
/** Seconds the petals take to blow away after the kill. */
export const BLOOM_SCATTER = 1.25;

const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

interface Whorl {
  count: number; len: number; ring: number; y: number;
  /** Closed bud, full bloom and shut on the victim: tilt off the vertical and curl, radians per unit length. */
  bud: [number, number]; open: [number, number]; shut: [number, number];
  /** Opening window, as a share of the open phase. */
  from: number; to: number;
}

const PETAL_WHORLS: Whorl[] = [
  { count: 8, len: 0.64, ring: 0.25, y: 0.03, bud: [0.14, -2.3], open: [1.2, 0.85], shut: [-0.02, -1.05], from: 0.14, to: 0.6 },
  { count: 7, len: 0.56, ring: 0.21, y: 0.045, bud: [0.08, -2.6], open: [0.84, 0.45], shut: [-0.08, -1.2], from: 0.27, to: 0.74 },
  { count: 6, len: 0.47, ring: 0.17, y: 0.06, bud: [0.02, -2.9], open: [0.48, -0.1], shut: [-0.14, -1.35], from: 0.4, to: 0.88 },
];
const SEPALS: Whorl = { count: 5, len: 0.42, ring: 0.27, y: 0.012, bud: [0.2, -1.8], open: [1.42, 0.55], shut: [1.32, 0.5], from: 0.06, to: 0.5 };
const LEAVES: Whorl = { count: 3, len: 0.8, ring: 0.3, y: 0.008, bud: [0.4, -3.2], open: [1.5, 0.04], shut: [1.5, 0.04], from: 0, to: 0.46 };
const STAMENS = 16;
const POLLEN = 64;

interface Palette {
  root: string; body: string; blush: string; tip: string; edge: string; vein: string;
  heart: string; glowVein: string; wash: number; rim: number;
  filament: number; anther: number; pollen: number; burst: number; spark: number; ground: number;
}

const PALETTES: Record<"w" | "b", Palette> = {
  // A pearl lotus: ivory blushing to rose-lilac, a gold heart, lilac light in the veins.
  w: {
    root: "#f2d68e", body: "#fff5ee", blush: "#f9d6ea", tip: "#de8cc0", edge: "#d39ae8", vein: "rgba(206,120,176,0.5)",
    heart: "255,206,120", glowVein: "236,170,255", wash: 0.12, rim: 0xffc6ff,
    filament: 0xfff3d6, anther: 0xe8901c, pollen: 0xffd977, burst: 0xffd2ee, spark: 0xffe39a, ground: 0xd9a8ff,
  },
  // A night lotus: wine-black at the heart, deep amethyst petals, magenta fire in the veins.
  b: {
    root: "#1c0614", body: "#2a0b3c", blush: "#3f1356", tip: "#6a2172", edge: "#9a3494", vein: "rgba(176,80,214,0.5)",
    heart: "255,70,190", glowVein: "200,96,255", wash: 0.04, rim: 0xff5ad8,
    filament: 0xe3b6ff, anther: 0xff3fd0, pollen: 0xff7ae6, burst: 0xc246ff, spark: 0xff6fd8, ground: 0xb040ff,
  },
};

// ---------------------------------------------------------------------------
// Textures: painted once per side into cached canvases; each bloom uploads its
// own textures from them and disposes them when it ends.

const canvases = new Map<string, HTMLCanvasElement>();
function canvas(key: string, w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  let c = canvases.get(key);
  if (!c) {
    c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    paint(ctx);
    canvases.set(key, c);
  }
  return c;
}

function texture(c: HTMLCanvasElement | null): T.CanvasTexture | null {
  if (!c) return null;
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const PW = 128, PH = 256;
/** Canvas x for a share of the petal's width, y for a share of its length (v=0 is the root). */
const px = (u: number) => u * PW, py = (v: number) => (1 - v) * PH;

/** Lotus veins: many fine parallel veins from the root, gathering towards the tip. */
function veins(ctx: CanvasRenderingContext2D, style: string, width: number, branches: boolean) {
  ctx.strokeStyle = style;
  ctx.lineCap = "round";
  for (let k = -8; k <= 8; k += 1) {
    const u = 0.5 + k * 0.056, reach = 0.93 - 0.32 * (Math.abs(k) / 8) ** 1.6;
    ctx.lineWidth = (k === 0 ? 2.4 : 1.1 + 0.5 * hash(k)) * width;
    ctx.beginPath();
    ctx.moveTo(px(0.5 + k * 0.012), py(0));
    for (let s = 1; s <= 12; s += 1) {
      const v = reach * s / 12;
      ctx.lineTo(px(u + 0.012 * Math.sin(v * 17 + k * 2.1) * (k ? 1 : 0.3)), py(v));
    }
    ctx.stroke();
    if (!branches || !k) continue;
    // Fine cross-veins netting between neighbours.
    ctx.lineWidth = 0.6 * width;
    for (let s = 2; s < 9; s += 1) {
      if (hash(k * 13 + s) < 0.45) continue;
      const v = reach * (s + hash(s * 7 + k)) / 10;
      ctx.beginPath();
      ctx.moveTo(px(u), py(v));
      ctx.lineTo(px(u + Math.sign(k) * 0.05), py(v + 0.035));
      ctx.stroke();
    }
  }
}

function petalCanvas(side: "w" | "b") {
  const p = PALETTES[side];
  return canvas(`petal-${side}`, PW, PH, (ctx) => {
    const length = ctx.createLinearGradient(0, PH, 0, 0);
    length.addColorStop(0, p.root);
    length.addColorStop(0.24, p.body);
    length.addColorStop(0.62, p.blush);
    length.addColorStop(1, p.tip);
    ctx.fillStyle = length;
    ctx.fillRect(0, 0, PW, PH);
    // Colour gathers along the rolled edges.
    const across = ctx.createLinearGradient(0, 0, PW, 0);
    across.addColorStop(0, p.edge);
    across.addColorStop(0.22, "rgba(0,0,0,0)");
    across.addColorStop(0.78, "rgba(0,0,0,0)");
    across.addColorStop(1, p.edge);
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = across;
    ctx.fillRect(0, 0, PW, PH);
    ctx.globalAlpha = 1;
    veins(ctx, p.vein, 1, true);
    // A faint satin grain along the length.
    for (let i = 0; i < 900; i += 1) {
      const light = hash(i * 3.1) > 0.5;
      ctx.fillStyle = light ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.06)";
      ctx.fillRect(hash(i) * PW, hash(i * 1.7) * PH, 1, 2 + 5 * hash(i * 2.3));
    }
  });
}

/** What lights when the bloom glows: the heart first, then the veins, then the rim. */
function petalGlowCanvas(side: "w" | "b") {
  const p = PALETTES[side];
  return canvas(`petal-glow-${side}`, PW, PH, (ctx) => {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, PW, PH);
    const heart = ctx.createLinearGradient(0, PH, 0, PH * 0.45);
    heart.addColorStop(0, `rgba(${p.heart},1)`);
    heart.addColorStop(0.5, `rgba(${p.heart},0.35)`);
    heart.addColorStop(1, `rgba(${p.heart},0)`);
    ctx.fillStyle = heart;
    ctx.fillRect(0, 0, PW, PH);
    // A soft wash so the whole petal glows a little, as if lit through.
    ctx.fillStyle = `rgba(${p.glowVein},${p.wash})`;
    ctx.fillRect(0, 0, PW, PH);
    veins(ctx, `rgba(${p.glowVein},0.9)`, 1.5, false);
    const rim = ctx.createLinearGradient(0, 0, PW, 0);
    rim.addColorStop(0, `rgba(${p.glowVein},0.55)`);
    rim.addColorStop(0.1, `rgba(${p.glowVein},0)`);
    rim.addColorStop(0.9, `rgba(${p.glowVein},0)`);
    rim.addColorStop(1, `rgba(${p.glowVein},0.55)`);
    ctx.fillStyle = rim;
    ctx.fillRect(0, 0, PW, PH);
  });
}

function leafCanvas() {
  return canvas("leaf", PW, PH, (ctx) => {
    const length = ctx.createLinearGradient(0, PH, 0, 0);
    length.addColorStop(0, "#28501f");
    length.addColorStop(0.5, "#376b27");
    length.addColorStop(1, "#43762c");
    ctx.fillStyle = length;
    ctx.fillRect(0, 0, PW, PH);
    const across = ctx.createLinearGradient(0, 0, PW, 0);
    across.addColorStop(0, "rgba(20,46,18,0.8)");
    across.addColorStop(0.25, "rgba(20,46,18,0)");
    across.addColorStop(0.75, "rgba(20,46,18,0)");
    across.addColorStop(1, "rgba(20,46,18,0.8)");
    ctx.fillStyle = across;
    ctx.fillRect(0, 0, PW, PH);
    ctx.strokeStyle = "rgba(176,206,128,0.55)";
    ctx.lineCap = "round";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(px(0.5), py(0));
    ctx.lineTo(px(0.5), py(0.95));
    ctx.stroke();
    // Pinnate side veins sweeping out to the margin.
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = "rgba(150,190,110,0.32)";
    for (let s = 0; s < 11; s += 1) {
      const v = 0.06 + s * 0.08;
      for (const dir of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(px(0.5), py(v));
        ctx.quadraticCurveTo(px(0.5 + dir * 0.25), py(v + 0.03), px(0.5 + dir * 0.48), py(v + 0.12));
        ctx.stroke();
      }
    }
    for (let i = 0; i < 700; i += 1) {
      ctx.fillStyle = hash(i * 5.3) > 0.5 ? "rgba(255,255,220,0.05)" : "rgba(0,20,0,0.08)";
      ctx.fillRect(hash(i * 0.7) * PW, hash(i * 1.3) * PH, 2, 2);
    }
  });
}

function dotCanvas() {
  return canvas("dot", 64, 64, (ctx) => {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.25, "rgba(255,255,255,0.6)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  });
}

// ---------------------------------------------------------------------------
// Geometry.

/**
 * One cupped blade, length 1 up +y, its face towards -z (the flower's heart):
 * a narrow claw, a broad ovate body and a pointed tip, edges rolled inwards,
 * a keel down the back and a faint crinkle at the rim. `aCurl` bends it.
 */
function bladeGeometry(instances: number) {
  const cols = 10, rows = 16;
  const position: number[] = [], uv: number[] = [], index: number[] = [];
  for (let i = 0; i <= rows; i += 1) {
    const t = i / rows;
    const w = 0.012 + 0.33 * Math.sin(Math.PI * t ** 0.78) ** 0.72 * (1 - 0.12 * t);
    for (let j = 0; j <= cols; j += 1) {
      const xn = j / cols * 2 - 1;
      const z = -0.42 * w * xn * xn
        + 0.016 * Math.exp(-50 * xn * xn) * (1 - t)
        + 0.012 * Math.sin(xn * 9 + t * 23) * xn ** 4 * t;
      position.push(xn * w, t, z);
      uv.push(j / cols, t);
      if (i && j) {
        const k = i * (cols + 1) + j;
        index.push(k - cols - 2, k - cols - 1, k, k - cols - 2, k, k - 1);
      }
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const curl = new T.InstancedBufferAttribute(new Float32Array(instances), 1);
  curl.setUsage(T.DynamicDrawUsage);
  geo.setAttribute("aCurl", curl);
  return { geo, curl };
}

/** Rolls the blade along its length into an arc of `aCurl` radians (positive curls the tip outwards). */
function bendBlade(shader: T.WebGLProgramParametersWithUniforms) {
  shader.vertexShader = "attribute float aCurl;\n" + shader.vertexShader
    .replace("#include <beginnormal_vertex>", `
      float bendT = aCurl * position.y;
      float bendC = cos(bendT), bendS = sin(bendT);
      vec3 objectNormal = vec3(normal.x, normal.y * bendC - normal.z * bendS, normal.y * bendS + normal.z * bendC);
      #ifdef USE_TANGENT
        vec3 objectTangent = vec3(tangent.xyz);
      #endif`)
    .replace("#include <begin_vertex>", `
      float bendY = abs(aCurl) < 1e-3 ? position.y : bendS / aCurl;
      float bendZ = abs(aCurl) < 1e-3 ? 0.5 * aCurl * position.y * position.y : (1.0 - bendC) / aCurl;
      vec3 transformed = vec3(position.x, bendY - position.z * bendS, bendZ + position.z * bendC);
      #ifdef USE_ALPHAHASH
        vPosition = vec3(position);
      #endif`);
}

function stamenGeometry(p: Palette) {
  const curve = new T.QuadraticBezierCurve3(new T.Vector3(0, 0, 0), new T.Vector3(0, 0.6, 0.02), new T.Vector3(0, 1, 0.24));
  const filament = new T.TubeGeometry(curve, 8, 0.022, 5, false);
  const anther = new T.SphereGeometry(1, 8, 6);
  anther.scale(0.042, 0.1, 0.042);
  anther.translate(0, 1.06, 0.255);
  const tint = (geo: T.BufferGeometry, hex: number) => {
    const c = new T.Color(hex), n = geo.getAttribute("position").count, out = new Float32Array(n * 3);
    for (let i = 0; i < n; i += 1) out.set([c.r, c.g, c.b], i * 3);
    geo.setAttribute("color", new T.BufferAttribute(out, 3));
  };
  tint(filament, p.filament);
  tint(anther, p.anther);
  const merged = mergeGeometries([filament, anther]);
  filament.dispose();
  anther.dispose();
  return merged ?? new T.BufferGeometry();
}

// ---------------------------------------------------------------------------

interface Blade { a: number; seed: number; whorl: Whorl; tier: number }

function layout(whorls: Whorl[], offset: number): Blade[] {
  const out: Blade[] = [];
  whorls.forEach((whorl, tier) => {
    for (let k = 0; k < whorl.count; k += 1) {
      const seed = offset + out.length * 7.3 + 1;
      out.push({ a: (k + 0.5 * tier) / whorl.count * Math.PI * 2 + 0.6 * tier + 0.09 * (hash(seed) - 0.5) + offset, seed, whorl, tier });
    }
  });
  return out;
}

/** Opening with a little spring: the petals flop past full and settle back. */
const springOpen = (e: number) => lerp(e, Ease.outBack(e), 0.75);

export async function wizardBloom(scene: T.Scene, tweens: TweenManager, fx: EffectsSystem, at: T.Vector3, white: boolean, prime?: () => Promise<boolean>) {
  const side = white ? "w" : "b";
  const pal = PALETTES[side];
  const root = new T.Group();
  root.name = "Queen's bloom";
  root.position.set(at.x, FLOOR, at.z);
  const bodyY = Math.max(0.3, at.y - FLOOR);

  const textures: T.Texture[] = [];
  const own = <X extends T.Texture | null>(tex: X) => {
    if (tex) textures.push(tex);
    return tex ?? undefined;
  };

  // Petals.
  const petalsLaid = layout(PETAL_WHORLS, 0);
  const petalBlade = bladeGeometry(petalsLaid.length);
  const rim = { value: 0 };
  const petalMaterial = new T.MeshStandardMaterial({
    map: own(texture(petalCanvas(side))), emissiveMap: own(texture(petalGlowCanvas(side))),
    emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.62, metalness: 0, side: T.DoubleSide,
  });
  petalMaterial.onBeforeCompile = (shader) => {
    bendBlade(shader);
    shader.uniforms.uRim = rim;
    shader.uniforms.uRimColor = { value: new T.Color(pal.rim) };
    shader.fragmentShader = "uniform float uRim;\nuniform vec3 uRimColor;\n" + shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      // Light through the thin edge-on petal: a translucent rim that grows with the glow.
      `#include <emissivemap_fragment>
      totalEmissiveRadiance += uRimColor * uRim * pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 2.0);`);
  };
  petalMaterial.customProgramCacheKey = () => "wizardBloom-petal";
  const petals = new T.InstancedMesh(petalBlade.geo, petalMaterial, petalsLaid.length);
  petals.name = "Bloom petals";

  // Sepals and leaves, green, from the same bent blade.
  const greensLaid = [...layout([SEPALS], 0.31), ...layout([LEAVES], 1.1)];
  const greenBlade = bladeGeometry(greensLaid.length);
  const greenMaterial = new T.MeshStandardMaterial({
    map: own(texture(leafCanvas())), color: 0xffffff, roughness: 0.55, metalness: 0, side: T.DoubleSide,
  });
  greenMaterial.onBeforeCompile = bendBlade;
  greenMaterial.customProgramCacheKey = () => "wizardBloom-leaf";
  const greens = new T.InstancedMesh(greenBlade.geo, greenMaterial, greensLaid.length);
  greens.name = "Bloom leaves";

  // Stamens: pale filaments tipped with glowing anthers.
  const stamenMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, emissive: 0xffffff, emissiveIntensity: 0 });
  stamenMaterial.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "vec3 totalEmissiveRadiance = emissive;", "vec3 totalEmissiveRadiance = emissive * vColor.rgb * vColor.rgb;");
  };
  stamenMaterial.customProgramCacheKey = () => "wizardBloom-stamen";
  const stamens = new T.InstancedMesh(stamenGeometry(pal), stamenMaterial, STAMENS);
  stamens.name = "Bloom stamens";

  // Pollen.
  const dot = own(texture(dotCanvas()));
  const pollenPos = new T.BufferAttribute(new Float32Array(POLLEN * 3), 3).setUsage(T.DynamicDrawUsage);
  const pollenCol = new T.BufferAttribute(new Float32Array(POLLEN * 3), 3).setUsage(T.DynamicDrawUsage);
  const pollenGeo = new T.BufferGeometry();
  pollenGeo.setAttribute("position", pollenPos);
  pollenGeo.setAttribute("color", pollenCol);
  const pollen = new T.Points(pollenGeo, new T.PointsMaterial({
    size: 0.05, map: dot, vertexColors: true, transparent: true, blending: T.AdditiveBlending,
    depthWrite: false, toneMapped: false,
  }));
  pollen.name = "Bloom pollen";
  const pollenTint = new T.Color(pal.pollen);

  // Light pooled on the stone under the flower.
  const ground = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({
    map: dot, color: pal.ground, transparent: true, opacity: 0, blending: T.AdditiveBlending,
    depthWrite: false, toneMapped: false,
  }));
  ground.name = "Bloom glow";
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = 0.012;
  ground.renderOrder = 1;

  for (const mesh of [petals, greens, stamens]) {
    mesh.frustumCulled = false;
    // Bent in the vertex shader, which the SSAO normal pass would not see.
    mesh.userData.noAO = true;
  }
  pollen.frustumCulled = false;
  ground.userData.noAO = true;
  root.add(ground, greens, petals, stamens, pollen);

  // --- Posing -------------------------------------------------------------
  const part = new T.Object3D();
  part.rotation.order = "YXZ";
  /** Seconds of simulated time since the shoot broke the stone. */
  let clock = 0;

  /**
   * Lays out every blade. `u` runs the open phase, `shut` the snap onto the
   * victim, `fly` the scatter after the kill (each 0..1).
   */
  const poseBlades = (mesh: T.InstancedMesh, laid: Blade[], curl: T.InstancedBufferAttribute, u: number, shut: number, fly: number, petal: boolean) => {
    const grow = smoothstep(u, 0, 0.24);
    for (let i = 0; i < laid.length; i += 1) {
      const { a, seed, whorl } = laid[i];
      const jitter = 0.03 * hash(seed * 3);
      const e = smoothstep(u, whorl.from + jitter, whorl.to + jitter);
      const open = petal ? springOpen(e) : Ease.outCubic(e);
      let tilt = lerp(whorl.bud[0], whorl.open[0], open);
      let bend = lerp(whorl.bud[1], whorl.open[1], open);
      // A slow breath once the bloom is open.
      if (petal) tilt += 0.03 * Math.sin(clock * 3.1 + seed * 6) * e * (1 - shut);
      tilt = lerp(tilt, whorl.shut[0], shut);
      bend = lerp(bend, whorl.shut[1], shut);
      let scale = whorl.len * grow * (0.92 + 0.1 * hash(seed * 5));
      let yaw = a, roll = 0.08 * (hash(seed * 11) - 0.5);
      part.position.set(Math.sin(a) * whorl.ring, whorl.y - (1 - grow) * 0.1, Math.cos(a) * whorl.ring);
      if (fly > 0) {
        if (petal) {
          // Torn off by the blast: out and up, then a light, tumbling fall.
          const s = fly * BLOOM_SCATTER, drag = (1 - Math.exp(-3.2 * s)) / 3.2;
          const out = 1.1 + 0.8 * hash(seed * 17), up = 1.6 + 1.0 * hash(seed * 19);
          part.position.x += Math.sin(a) * out * drag + 0.12 * Math.sin(s * 7 + seed) * s;
          part.position.z += Math.cos(a) * out * drag + 0.12 * Math.cos(s * 6 + seed) * s;
          part.position.y += up * drag - 0.4 * s * s;
          tilt += (2.6 + 2 * hash(seed * 23)) * s;
          yaw += (hash(seed * 29) - 0.5) * 5 * s;
          roll += 0.7 * Math.sin(s * 9 + seed * 4) * Math.min(1, s * 3);
          bend = lerp(bend, 0.35, smoothstep(fly, 0, 0.4));
          scale *= (1 - 0.4 * fly) * (1 - smoothstep(fly, 0.4, 0.92));
        } else {
          // The plant wilts and draws back into the stone.
          const sink = smoothstep(fly, 0.1, 0.7);
          tilt = lerp(tilt, Math.min(tilt + 0.25, 1.6), sink);
          part.position.y -= 0.05 * sink;
          scale *= 1 - sink;
        }
      }
      part.rotation.set(tilt, yaw, roll);
      part.scale.setScalar(Math.max(scale, 1e-4));
      part.updateMatrix();
      mesh.setMatrixAt(i, part.matrix);
      curl.setX(i, bend);
    }
    mesh.instanceMatrix.needsUpdate = true;
    curl.needsUpdate = true;
  };

  const poseStamens = (u: number, shut: number, fly: number) => {
    const rise = smoothstep(u, 0.42, 0.82);
    for (let i = 0; i < STAMENS; i += 1) {
      const inner = i % 2, seed = 40 + i * 3.7;
      const a = i / STAMENS * Math.PI * 2 + 0.2 * hash(seed);
      const ring = inner ? 0.15 : 0.2;
      part.position.set(Math.sin(a) * ring, 0.04, Math.cos(a) * ring);
      const lean = lerp(lerp(0.1, inner ? 0.3 : 0.55, Ease.outBack(rise)), 0.06, shut) + 0.04 * Math.sin(clock * 4 + seed);
      part.rotation.set(lean, a, 0);
      const size = (inner ? 0.44 : 0.36) * (0.9 + 0.2 * hash(seed)) * rise * (1 - smoothstep(fly, 0, 0.35));
      part.scale.setScalar(Math.max(size, 1e-4));
      part.updateMatrix();
      stamens.setMatrixAt(i, part.matrix);
    }
    stamens.instanceMatrix.needsUpdate = true;
  };

  const posePollen = (u: number, shut: number, fly: number) => {
    const on = smoothstep(u, 0.45, 0.7);
    for (let i = 0; i < POLLEN; i += 1) {
      const seed = 90 + i * 1.9, speed = 0.28 + 0.22 * hash(seed);
      const life = (hash(seed * 3) + clock * speed) % 1;
      const a = hash(seed * 5) * Math.PI * 2 + clock * (0.9 + speed * 2);
      let r = 0.2 + 0.22 * hash(seed * 7) + 0.06 * Math.sin(clock * 1.7 + seed);
      let y = 0.1 + life * 1.15;
      let glow = Math.sin(Math.PI * life) * on;
      // Drawn into the body as the petals close...
      r *= 1 - 0.85 * shut;
      y = lerp(y, bodyY + 0.25 * (hash(seed * 9) - 0.5), shut);
      glow *= 1 + 1.5 * shut;
      // ...and blown out with the petals.
      if (fly > 0) {
        r += fly * (1.1 + 1.4 * hash(seed * 11));
        y += fly * 0.5 * (hash(seed * 13) - 0.2);
        glow *= (1 - fly) ** 2;
      }
      pollenPos.setXYZ(i, Math.sin(a) * r, y, Math.cos(a) * r);
      pollenCol.setXYZ(i, pollenTint.r * glow, pollenTint.g * glow, pollenTint.b * glow);
    }
    pollenPos.needsUpdate = true;
    pollenCol.needsUpdate = true;
  };

  let released = false;
  const pose = (u: number, shut: number, fly: number) => {
    if (released) return;
    poseBlades(petals, petalsLaid, petalBlade.curl, u, shut, fly, true);
    poseBlades(greens, greensLaid, greenBlade.curl, u, shut, fly, false);
    poseStamens(u, shut, fly);
    posePollen(u, shut, fly);
    // The glow: heart, then veins, then a blaze through the closed petals; it dies with the blast.
    const build = 0.08 + 0.55 * smoothstep(u, 0.3, 1) + 1.9 * Ease.inCubic(shut);
    const glow = fly > 0 ? build * (1 - smoothstep(fly, 0, 0.35)) + 0.15 * (1 - fly) : build;
    petalMaterial.emissiveIntensity = glow;
    rim.value = 0.35 * glow;
    stamenMaterial.emissiveIntensity = 0.3 + 0.9 * smoothstep(u, 0.5, 1) + 1.5 * shut;
    const pool = (0.12 + 0.3 * smoothstep(u, 0.25, 1) + 0.55 * shut) * (1 - smoothstep(fly, 0, 0.6));
    ground.material.opacity = pool * smoothstep(u, 0, 0.2);
    ground.scale.setScalar(1.5 + 0.4 * smoothstep(u, 0, 1) + 0.6 * shut + fly);
  };

  pose(0, 0, 0);
  scene.add(root);
  const release = () => {
    if (released) return;
    released = true;
    scene.remove(root);
    petals.dispose();
    greens.dispose();
    stamens.dispose();
    for (const geo of [petals.geometry, greens.geometry, stamens.geometry, pollenGeo, ground.geometry]) geo.dispose();
    for (const mat of [petalMaterial, greenMaterial, stamenMaterial, pollen.material, ground.material]) mat.dispose();
    for (const tex of textures) tex.dispose();
  };

  let scattering = false;
  try {
    let opened = false;
    await tweens.to({ duration: BLOOM_OPEN, easing: Ease.linear, onUpdate: (t) => {
      clock = t * BLOOM_OPEN;
      pose(t, 0, 0);
      opened = t >= 1;
    } });
    if (!opened) return false;
    // Snap shut on the victim while the caster's blast charges at the body.
    let shut = 0;
    const closing = tweens.to({ duration: BLOOM_SHUT, easing: Ease.linear, onUpdate: (t) => {
      clock = BLOOM_OPEN + t * BLOOM_SHUT;
      shut = Ease.inOutCubic(t);
      if (!scattering) pose(1, shut, 0);
    } });
    if (prime) {
      if (!(await prime())) return false;
    } else await closing;
    scattering = true;
    fx.spawnBurst(at, pal.burst, 26, { speed: 2.6, life: 0.8, gravity: 1.6, radius: 0.32, size: 0.08 });
    fx.spawnBurst(at, pal.spark, 18, { speed: 3.4, life: 0.5, gravity: 0.6, radius: 0.18, size: 0.05 });
    // The kill and the death start now; the petals blow away behind them.
    const from = shut;
    void tweens.to({ duration: BLOOM_SCATTER, easing: Ease.linear, onUpdate: (t) => {
      clock = BLOOM_OPEN + BLOOM_SHUT + t * BLOOM_SCATTER;
      pose(1, from, Math.max(t, 1e-3));
    } }).finally(release);
    return true;
  } finally {
    if (!scattering) release();
  }
}
