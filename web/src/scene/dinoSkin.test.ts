import { describe, expect, it } from "vitest";
import * as T from "three";
import {
  dinoFeatherMaterial,
  dinoFuzz,
  dinoHideMaterial,
  dinoPalette,
  dinoShade,
  disposeDinoSkin,
  finishDinoSkin,
  type DinoRank,
} from "./dinoSkin";

const RANKS: DinoRank[] = ["p", "n", "b", "r", "q", "k"];

/** Runs a material's patch on the real three.js sources (includes unresolved, as at compile time). */
function compile(material: T.Material) {
  const lib = T.ShaderLib.physical;
  const shader = {
    vertexShader: lib.vertexShader,
    fragmentShader: lib.fragmentShader,
    uniforms: T.UniformsUtils.clone(lib.uniforms),
    defines: {},
  } as unknown as Parameters<T.Material["onBeforeCompile"]>[0];
  material.onBeforeCompile(shader, undefined as unknown as T.WebGLRenderer);
  return shader;
}

function body(withFuzz: boolean) {
  const g = new T.CylinderGeometry(0.1, 0.1, 0.4, 12, 6);
  const n = g.getAttribute("position").count;
  g.setAttribute("color", new T.BufferAttribute(new Float32Array(n * 3).fill(0.5), 3));
  g.setAttribute("skinIndex", new T.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
  g.setAttribute("skinWeight", new T.BufferAttribute(new Float32Array(n * 4).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
  if (withFuzz) g.setAttribute("fuzz", new T.BufferAttribute(new Float32Array(n).fill(1), 1));
  const bone = new T.Bone();
  const mesh = new T.SkinnedMesh(g, dinoHideMaterial("b", "w"));
  mesh.add(bone);
  mesh.bind(new T.Skeleton([bone]));
  return mesh;
}

describe("dinoSkin", () => {
  it("palettes are finite and the black side keeps the hue, darker", () => {
    for (const rank of RANKS) {
      const w = dinoPalette(rank, "w"), b = dinoPalette(rank, "b");
      for (const key of Object.keys(w) as (keyof typeof w)[]) {
        expect(Number.isInteger(w[key])).toBe(true);
        expect(w[key]).toBeGreaterThanOrEqual(0);
        expect(w[key]).toBeLessThanOrEqual(0xffffff);
      }
      const wf = new T.Color(w.flank).getHSL({ h: 0, s: 0, l: 0 });
      const bf = new T.Color(b.flank).getHSL({ h: 0, s: 0, l: 0 });
      expect(bf.l).toBeLessThan(wf.l);
      if (wf.s > 0.05 && rank !== "p") expect(Math.abs(bf.h - wf.h)).toBeLessThan(0.03);
      expect(b.teeth).toBe(w.teeth);
      // 38% darker on screen (sRGB), not just in linear light (k and q less).
      const ws = new T.Color(w.flank).getRGB({ r: 0, g: 0, b: 0 }, T.SRGBColorSpace);
      const bs = new T.Color(b.flank).getRGB({ r: 0, g: 0, b: 0 }, T.SRGBColorSpace);
      // The black Microraptor is its own, true-black palette.
      // The dark T. rex and Carnotaurus are lifted (.8 and .72) so their
      // pattern still reads on the board; still clearly darker than white.
      // The rook is lifted a little (.68): measured under the game light it
      // was the darkest black piece after the pawn (army harmonization).
      const ratio = { k: 0.8, q: 0.72, r: 0.68 }[rank as string] ?? 0.62;
      if (rank !== "p") expect((bs.r + bs.g + bs.b) / (ws.r + ws.g + ws.b)).toBeCloseTo(ratio, 1);
      else expect(bs.r + bs.g + bs.b).toBeLessThan(0.62 * (ws.r + ws.g + ws.b));
    }
  });

  it("hide and feather materials patch every anchor and keep their markers", () => {
    for (const rank of RANKS) {
      const hide = dinoHideMaterial(rank, "w");
      expect(hide.userData.naturalHide).toBe(true);
      expect(hide.userData.chainShader).toBe(true);
      expect(hide.vertexColors).toBe(true);
      const s = compile(hide);
      expect(s.vertexShader).toContain("attribute float gloss;");
      expect(s.vertexShader).toContain("vDinoAX = vec4(dinoM[0], crease);");
      expect(s.fragmentShader).toContain("roughnessFactor = clamp(dinoR");
      expect(s.fragmentShader).toContain("normal = normalize(normal - dinoFd");
      expect(s.fragmentShader).toContain("totalEmissiveRadiance += vec3(uDinoGlint");
      expect((s.uniforms.uDinoTex.value as T.DataTexture).image.width).toBe(256);
      expect(s.fragmentShader).toContain("radiance *= dinoSpec;\n#include <lights_fragment_end>");
      expect(s.fragmentShader).toContain("uDinoSlit");
      expect(s.uniforms.uDinoSlit.value).toBe(rank === "b" || rank === "r" ? 0 : 1);
      expect(s.uniforms.uDinoFrill.value).toBe(rank === "r" ? 1 : 0);
      expect(hide.customProgramCacheKey()).toBe("dino-hide-5");
      // The markings pass: per-vertex aux, scars, mud and the bump of its relief.
      expect(s.vertexShader).toContain("attribute vec4 dinoAux;");
      expect(s.fragmentShader).toContain("uDinoScarA");
      expect(s.fragmentShader).toContain("dinoMarkH");

      const feather = dinoFeatherMaterial(rank, "b");
      expect(feather.alphaTest).toBe(0.5);
      expect(feather.side).toBe(T.DoubleSide);
      expect(feather.userData.naturalHide).toBe(true);
      const f = compile(feather);
      expect(f.vertexShader).toContain("attribute vec2 flutter;");
      expect(f.vertexShader.indexOf("dinoWave")).toBeLessThan(f.vertexShader.indexOf("#include <project_vertex>"));
      expect(f.fragmentShader).toContain("uDinoTip");
    }
  });

  it("the feather clock moves on its own and the sprite has a full coverage-kept mip chain", async () => {
    const feather = dinoFeatherMaterial("p", "w");
    const s = compile(feather);
    const a = s.uniforms.uDinoTime.value as number;
    await new Promise((r) => setTimeout(r, 15));
    expect(s.uniforms.uDinoTime.value).toBeGreaterThan(a);
    const map = feather.map as T.DataTexture;
    expect(map.mipmaps.length).toBe(9); // 128x256 down to 1x1
    const last = map.mipmaps[map.mipmaps.length - 1] as unknown as { width: number; height: number };
    expect([last.width, last.height]).toEqual([1, 1]);
    // Only the pawn shimmers.
    const plain = compile(dinoFeatherMaterial("n", "w"));
    expect((plain.uniforms.uDinoSheen.value as T.Color).getHex()).toBe(0);
    expect((s.uniforms.uDinoSheen.value as T.Color).b).toBeGreaterThan(0);
  });

  it("fuzz shells: one instanced mesh of 5/8 layers for p/b, none for the scaly n/r/q/k, on the body's buffers and skeleton", () => {
    const counts: Record<string, number> = {};
    for (const rank of RANKS) {
      const b = body(true);
      const shells = dinoFuzz(b, rank, "w");
      expect(shells.length).toBeLessThanOrEqual(1);
      counts[rank] = 0;
      for (const shell of shells) {
        const g = shell.geometry as T.InstancedBufferGeometry;
        expect(g.isInstancedBufferGeometry).toBe(true);
        counts[rank] = g.instanceCount;
        const heights = Array.from((g.getAttribute("shell") as T.InstancedBufferAttribute).array);
        expect(heights.length).toBe(g.instanceCount);
        expect(heights[heights.length - 1]).toBeCloseTo(1);
        expect(heights[0]).toBeCloseTo(1 / g.instanceCount);
        for (const name of Object.keys(b.geometry.attributes)) expect(g.getAttribute(name)).toBe(b.geometry.getAttribute(name));
        // Fur everywhere on this body: every triangle is kept.
        expect(g.index!.count).toBe(b.geometry.index!.count);
        // Cached per body geometry.
        expect(dinoFuzz(b, rank, "b")[0].geometry).toBe(g);
        expect(shell.skeleton).toBe(b.skeleton);
        expect(shell.castShadow).toBe(false);
        expect(shell.userData.noAO).toBe(true);
        expect(shell.material instanceof T.MeshStandardMaterial && shell.material.userData.chainShader).toBe(true);
        expect(compile(shell.material as T.Material).fragmentShader).toContain("discard");
      }
    }
    expect(counts).toEqual({ p: 5, n: 0, b: 8, r: 0, q: 0, k: 0 });
  });

  it("fuzz shells draw only the triangles with fur on a corner", () => {
    const b = body(true);
    const fz = b.geometry.getAttribute("fuzz") as T.BufferAttribute;
    const index = b.geometry.index!;
    // Bald front half: triangles whose corners all have fuzz 0 are dropped.
    const pos = b.geometry.getAttribute("position");
    for (let i = 0; i < fz.count; i++) fz.setX(i, pos.getZ(i) > 0 ? 0 : 1);
    const g = dinoFuzz(b, "b", "w")[0].geometry;
    let bald = 0;
    for (let t = 0; t < index.count; t += 3) if ([0, 1, 2].every((k) => fz.getX(index.getX(t + k)) === 0)) bald += 3;
    expect(bald).toBeGreaterThan(0);
    expect(g.index!.count).toBe(index.count - bald);
    for (let t = 0; t < g.index!.count; t += 3) expect([0, 1, 2].some((k) => fz.getX(g.index!.getX(t + k)) > 0)).toBe(true);
  });

  it("finishDinoSkin fills missing attributes and bakes once per geometry, leaving fuzz out", () => {
    const b = body(true);
    const root = new T.Group();
    root.add(b);
    const shells = dinoFuzz(b, "b", "w");
    root.add(...shells);
    const before = (b.geometry.getAttribute("color") as T.BufferAttribute).array.slice();
    finishDinoSkin(root, "b");
    const g = b.geometry;
    expect(g.getAttribute("gloss").getX(0)).toBeCloseTo(0.8);
    expect(g.getAttribute("detail").getX(0)).toBe(1);
    expect(g.getAttribute("crease").getX(0)).toBe(0);
    const after = (g.getAttribute("color") as T.BufferAttribute).array;
    let changed = 0, finite = true;
    for (let i = 0; i < after.length; i++) {
      if (Math.abs(after[i] - before[i]) > 1e-4) changed++;
      if (!Number.isFinite(after[i])) finite = false;
    }
    expect(finite).toBe(true);
    expect(changed).toBeGreaterThan(0);
    // Warm AO: where a vertex darkened, blue went down at least as far as red.
    let warm = true;
    for (let i = 0; i < after.length; i += 3) if (after[i + 2] - 1e-6 > after[i]) warm = false;
    expect(warm).toBe(true);
    for (const shell of shells) {
      expect(shell.userData.shadowEligible).toBe(false);
      // The shells follow the baked colours.
      expect(shell.geometry.getAttribute("color")).toBe(g.getAttribute("color"));
      expect(shell.geometry.getAttribute("gloss")).toBe(g.getAttribute("gloss"));
    }
  });

  it("finishDinoSkin writes dinoUV: teeth run base 0 to tip 1 in an ivory ramp, eyes centre on the pupil", () => {
    const root = new T.Group();
    const tooth = new T.ConeGeometry(0.01, 0.05, 8, 4, true);
    const n = tooth.getAttribute("position").count;
    tooth.setAttribute("color", new T.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    tooth.setAttribute("gloss", new T.BufferAttribute(new Float32Array(n).fill(0.35), 1));
    root.add(new T.Mesh(tooth, dinoHideMaterial("k", "w")));
    const eye = new T.SphereGeometry(0.02, 16, 8, 0, Math.PI * 2, 0, 1.1);
    eye.rotateZ(-Math.PI / 2);
    eye.translate(0.05, 0.1, 0);
    const m = eye.getAttribute("position").count;
    eye.setAttribute("color", new T.BufferAttribute(new Float32Array(m * 3).fill(0.2), 3));
    eye.setAttribute("gloss", new T.BufferAttribute(new Float32Array(m).fill(0.05), 1));
    root.add(new T.Mesh(eye, dinoHideMaterial("k", "w")));
    finishDinoSkin(root, "k");
    const uv = tooth.getAttribute("dinoUV"), pos = tooth.getAttribute("position"), col = tooth.getAttribute("color");
    let tip = 0, base = 0;
    for (let i = 0; i < n; i++) {
      if (pos.getY(i) > 0.0249) tip = Math.max(tip, uv.getX(i));
      if (pos.getY(i) < -0.0249) base = Math.max(base, uv.getX(i));
    }
    expect(tip).toBeGreaterThan(0.95);
    expect(base).toBeLessThan(0.05);
    // Never stark white: the brightest tooth vertex stays below the ivory tip colour.
    for (let i = 0; i < n; i++) expect(col.getX(i)).toBeLessThan(0.9);
    const euv = eye.getAttribute("dinoUV");
    let centre = 1, edge = 0;
    for (let i = 0; i < m; i++) {
      const r = Math.hypot(euv.getX(i), euv.getY(i));
      if (eye.getAttribute("position").getX(i) > 0.0699) centre = Math.min(centre, r);
      edge = Math.max(edge, r);
    }
    expect(centre).toBeLessThan(0.05);
    expect(edge).toBeCloseTo(1, 3);
  });

  it("dinoShade gives finite colours, pale bellies and species patterns", () => {
    const up = new T.Vector3(0, 1, 0), down = new T.Vector3(0, -1, 0);
    for (const rank of RANKS) {
      const back = dinoShade(rank, "w", up, new T.Vector3(0, 0.4, 0));
      const belly = dinoShade(rank, "w", down, new T.Vector3(0, 0.2, 0));
      for (const c of [back, belly]) for (const v of [c.r, c.g, c.b]) expect(Number.isFinite(v) && v >= 0).toBe(true);
      expect(belly.getHSL({ h: 0, s: 0, l: 0 }).l).toBeGreaterThan(back.getHSL({ h: 0, s: 0, l: 0 }).l);
    }
    // Oviraptor: spots somewhere on the back, never on the belly.
    let spotted = 0;
    const plain = dinoShade("b", "w", down, new T.Vector3());
    for (let i = 0; i < 200; i++) {
      const c = dinoShade("b", "w", up, new T.Vector3(i * 0.013, 0.4, i * 0.007));
      if (c.r / Math.max(c.g, 1e-4) > 1.9) spotted++;
    }
    expect(spotted).toBeGreaterThan(10);
    expect(plain.r / plain.g).toBeLessThan(1.6);
  });

  it("disposes and rebuilds its shared textures", () => {
    const first = dinoHideMaterial("k", "w");
    const tex = compile(first).uniforms.uDinoTex.value as T.Texture;
    let freed = false;
    tex.addEventListener("dispose", () => (freed = true));
    disposeDinoSkin();
    expect(freed).toBe(true);
    const again = compile(dinoHideMaterial("k", "w")).uniforms.uDinoTex.value;
    expect(again).not.toBe(tex);
  });
});
