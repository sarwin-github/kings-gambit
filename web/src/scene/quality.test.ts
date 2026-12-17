import { describe, expect, it } from "vitest";
import { boardRatio, measuredFps } from "./quality";

describe("board rendering", () => {
  it("reports elapsed wall time including long frames", () => {
    expect(measuredFps([10, 10, 280])).toBeCloseTo(10);
    expect(measuredFps([])).toBe(0);
  });

  it("limits the large-screen buffer without upscaling smaller screens", () => {
    expect(boardRatio(3840, 2160, 2, "low")).toBeCloseTo(1920 / 3840);
    expect(boardRatio(1280, 720, 1, "low")).toBe(1);
    expect(boardRatio(1920, 1080, 2, "medium")).toBeCloseTo(2560 / 1920);
    expect(boardRatio(1920, 1080, 1, "low")).toBe(1);
    expect(boardRatio(1536, 864, 1.25, "low")).toBe(1.25);
    expect(boardRatio(1280, 720, 1.5, "low")).toBe(1.5);
  });

  it("keeps the full preset available and limits automatic softening to ten percent", () => {
    expect(boardRatio(1920, 1080, 2, "ultra")).toBe(2);
    expect(boardRatio(1920, 1080, 1, "low", 0.7) * 1920).toBeCloseTo(1728);
  });
});
