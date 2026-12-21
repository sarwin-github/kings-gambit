import { describe, expect, it } from "vitest";
import { classifyGpu, tipApplies } from "./gpuDetect";

describe("classifyGpu", () => {
  const cases: [string, ReturnType<typeof classifyGpu>][] = [
    ["ANGLE (AMD, AMD Radeon(TM) 610M (0x0000164E) Direct3D11 vs_5_0 ps_5_0, D3D11)", "builtin"],
    ["ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)", "builtin"],
    ["ANGLE (AMD, AMD Radeon 780M Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)", "builtin"],
    ["ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)", "builtin"],
    ["ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)", "builtin"],
    ["ANGLE (Intel, Intel(R) Arc(TM) Graphics (0x00007D55) Direct3D11 vs_5_0 ps_5_0, D3D11)", "builtin"],
    ["ANGLE (NVIDIA, NVIDIA GeForce RTX 5060 Laptop GPU (0x00002D59) Direct3D11 vs_5_0 ps_5_0, D3D11)", "dedicated"],
    ["ANGLE (AMD, AMD Radeon RX 7600 (0x00007480) Direct3D11 vs_5_0 ps_5_0, D3D11)", "dedicated"],
    ["ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics (0x000056A0) Direct3D11 vs_5_0 ps_5_0, D3D11)", "dedicated"],
    ["ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)", "software"],
    ["ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)", "software"],
    ["Apple M2", "unknown"],
    ["", "unknown"],
  ];
  for (const [name, kind] of cases) {
    it(`${kind}: ${name || "(empty)"}`, () => expect(classifyGpu(name)).toBe(kind));
  }
});

describe("tipApplies", () => {
  const windows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36";
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Safari/605.1.15";
  it("shows for built-in and software GPUs on Windows desktops", () => {
    expect(tipApplies("builtin", windows, false)).toBe(true);
    expect(tipApplies("software", windows, false)).toBe(true);
  });
  it("stays hidden for dedicated GPUs, other systems and touch devices", () => {
    expect(tipApplies("dedicated", windows, false)).toBe(false);
    expect(tipApplies("builtin", mac, false)).toBe(false);
    expect(tipApplies("builtin", windows, true)).toBe(false);
  });
});
