import * as T from "three";
import { describe, expect, it } from "vitest";
import {
  applyDinoDetail,
  DETAIL_KEY,
  DINO_DETAIL,
  detailFields,
  dinoDetailTexture,
  dinoDetailUniforms,
  disposeDinoDetail,
  DETAIL_ATTRIBUTE,
  detailVertexField,
  packDetail,
  patchDetailShader,
} from "./dinoDetail";

const S = 64, CELLS = 4;

describe("dinoDetail texture", () => {
  const { height, tone } = detailFields(S, CELLS);
  const data = packDetail(height, tone, S);

  it("is deterministic and normalised", () => {
    const again = detailFields(S, CELLS);
    expect(again.height).toEqual(height);
    let lo = Infinity, hi = -Infinity;
    for (const h of height) { lo = Math.min(lo, h); hi = Math.max(hi, h); }
    expect(lo).toBeCloseTo(0, 5);
    expect(hi).toBeCloseTo(1, 5);
  });

  it("tiles: the wrap-around step is no larger than steps inside the tile", () => {
    let inner = 0, seam = 0;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S - 1; x++) inner = Math.max(inner, Math.abs(height[x + 1 + y * S] - height[x + y * S]));
      seam = Math.max(seam, Math.abs(height[y * S] - height[S - 1 + y * S]));
    }
    expect(seam).toBeLessThanOrEqual(inner + 1e-6);
  });

  it("keeps the hide's brightness: the cavity averages 1, the slopes average flat", () => {
    let cav = 0, gx = 0, gy = 0;
    for (let i = 0; i < S * S; i++) {
      cav += (data[i * 4 + 2] / 255) * 2;
      gx += data[i * 4] / 255 - 0.5;
      gy += data[i * 4 + 1] / 255 - 0.5;
    }
    expect(cav / (S * S)).toBeCloseTo(1, 1);
    expect(Math.abs(gx / (S * S))).toBeLessThan(0.02);
    expect(Math.abs(gy / (S * S))).toBeLessThan(0.02);
  });

  it("builds one shared texture (synchronously outside a browser) and survives dispose", () => {
    const tex = dinoDetailTexture();
    expect(dinoDetailTexture()).toBe(tex);
    expect((tex as T.DataTexture & { __shared?: boolean }).__shared).toBe(true);
    expect(tex.wrapS).toBe(T.RepeatWrapping);
    const px = tex.image.data as Uint8Array;
    expect(px.some((v) => v !== 128)).toBe(true);
    disposeDinoDetail();
    expect(dinoDetailTexture()).toBe(tex);
  });
});

describe("dinoDetail material patch", () => {
  const fragment = T.ShaderLib.physical.fragmentShader;
  const vertex = T.ShaderLib.physical.vertexShader;

  it("patches the physical shaders at their anchors", () => {
    const pair = patchDetailShader(vertex, fragment)!;
    expect(pair).toBeTruthy();
    expect(pair.vertex).toContain(`attribute float ${DETAIL_ATTRIBUTE};`);
    expect(pair.vertex).toContain("vDinoP = position;");
    const out = pair.fragment;
    expect(out).toContain("uniform sampler2D uDinoDetail;");
    expect(out.match(/textureGrad\(uDinoDetail/g)).toHaveLength(2);
    // Sampled after the colour map, applied after the base normal map.
    expect(out.indexOf("textureGrad(uDinoDetail")).toBeGreaterThan(out.indexOf("#include <map_fragment>"));
    expect(out.indexOf("normal = normalize(normal + (ddG")).toBeGreaterThan(out.indexOf("#include <normal_fragment_maps>"));
    expect(patchDetailShader(vertex, "void main() {}")).toBeNull();
    expect(patchDetailShader("void main() {}", fragment)).toBeNull();
  });

  it("applies to a normal-mapped material, with a stable key and a kept prior patch", () => {
    const m = new T.MeshPhysicalMaterial({ normalMap: new T.Texture() });
    let priorRan = false;
    m.onBeforeCompile = () => { priorRan = true; };
    m.customProgramCacheKey = () => "prior";
    applyDinoDetail(m, DINO_DETAIL.carnotaurus);
    expect(m.customProgramCacheKey()).toBe(`prior|${DETAIL_KEY}`);
    expect(m.userData.chainShader).toBe(true);
    const shader = { uniforms: {}, vertexShader: vertex, fragmentShader: fragment } as unknown as Parameters<T.Material["onBeforeCompile"]>[0];
    m.onBeforeCompile(shader, {} as T.WebGLRenderer);
    expect(priorRan).toBe(true);
    expect(shader.fragmentShader).toContain("dinoDetailFade");
    const u = dinoDetailUniforms(m)!;
    expect(shader.uniforms.uDinoDetail).toBe(u.uDinoDetail);
    expect(u.uDinoDetailK.value.x).toBe(DINO_DETAIL.carnotaurus.tile);
    expect(u.uDinoKeepR.value.filter((r) => r > 0)).toHaveLength(DINO_DETAIL.carnotaurus.keepOut.length);
    // A clone (as pieces.ts makes) keeps userData but not the patch: chainShader tells pieces.ts to chain it.
    expect(m.clone().userData.chainShader).toBe(true);
  });

  it("measures the figure scale from the pose and marks the mesh's geometry once", () => {
    // A strip of two quads, posed at twice its bind size.
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 2, 0, 0, 0, 1, 0, 1, 1, 0, 2, 1, 0], 3));
    g.setAttribute("uv", new T.Float32BufferAttribute([0, 0, 0.5, 0, 0.75, 0, 0, 0.5, 0.5, 0.5, 0.75, 0.5], 2));
    g.setIndex([0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4]);
    const mesh = new T.Mesh(g);
    mesh.scale.setScalar(2);
    const field = detailVertexField(mesh, { tile: 1, strength: 1, cavity: 1 });
    expect(field.scale).toBeCloseTo(2, 5);
    expect([...field.strength]).toEqual([1, 1, 1, 1, 1, 1]);
    const m = new T.MeshStandardMaterial({ normalMap: new T.Texture() });
    applyDinoDetail(m, DINO_DETAIL.carnotaurus, mesh);
    const attribute = g.getAttribute(DETAIL_ATTRIBUTE);
    expect(attribute.itemSize).toBe(1);
    // Tiles per figure unit become tiles per bind unit.
    expect(dinoDetailUniforms(m)!.uDinoDetailK.value.x).toBeCloseTo(DINO_DETAIL.carnotaurus.tile * 2, 5);
    applyDinoDetail(new T.MeshStandardMaterial({ normalMap: new T.Texture() }), DINO_DETAIL.carnotaurus, mesh);
    expect(g.getAttribute(DETAIL_ATTRIBUTE)).toBe(attribute);
  });

  it("leaves materials without a normal map, or without a look, untouched", () => {
    const plain = new T.MeshStandardMaterial();
    applyDinoDetail(plain, DINO_DETAIL.carnotaurus);
    expect(Object.prototype.hasOwnProperty.call(plain, "onBeforeCompile")).toBe(false);
    const mapped = new T.MeshStandardMaterial({ normalMap: new T.Texture() });
    applyDinoDetail(mapped, undefined);
    expect(dinoDetailUniforms(mapped)).toBeUndefined();
  });
});
