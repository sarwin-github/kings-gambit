import { describe, expect, it } from "vitest";
import { partnerJointName } from "./dinoModels";

// The GLB facing is measured from the middle of the two thighs; these are the
// left/right names of the four models (three.js strips the dots from node names).
describe("partnerJointName", () => {
  it("pairs our own rig names", () => {
    expect(partnerJointName("ThighL", ["ThighL", "ThighR", "Head"])).toBe("ThighR");
  });
  it("pairs the T. rex's sanitised DEF names", () => {
    expect(partnerJointName("DEF-thighL", ["DEF-thighL", "DEF-thighR"])).toBe("DEF-thighR");
    expect(partnerJointName("DEF-thigh.L", ["DEF-thigh.L", "DEF-thigh.R"])).toBe("DEF-thigh.R");
  });
  it("pairs the Carnotaurus's indexed names whatever the node number", () => {
    expect(partnerJointName("thigh_stretchl_0152", ["thigh_stretchl_0152", "thigh_stretchr_0233"])).toBe("thigh_stretchr_0233");
    expect(partnerJointName("thigh_stretch.l_0152", ["thigh_stretch.r_0233"])).toBe("thigh_stretch.r_0233");
  });
  it("returns undefined without a partner", () => {
    expect(partnerJointName("ThighL", ["ThighL"])).toBeUndefined();
  });
});
