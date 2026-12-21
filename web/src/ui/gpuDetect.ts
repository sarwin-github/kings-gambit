/**
 * Which graphics chip the browser gave the game, and whether to suggest a
 * faster one. A page cannot pick the GPU: WebGL's powerPreference is only a
 * request, and Chrome on Windows ignores it on laptops with two GPUs. So when
 * the game lands on a built-in chip, the menu explains how to switch.
 */

export type GpuKind = "builtin" | "software" | "dedicated" | "unknown";

export const GPU_TIP_KEY = "kings-gambit.gpu-tip";

/** Classifies a WEBGL_debug_renderer_info string such as
 *  "ANGLE (AMD, AMD Radeon(TM) 610M (0x0000164E) Direct3D11 vs_5_0 ps_5_0, D3D11)". */
export function classifyGpu(renderer: string | null | undefined): GpuKind {
  const name = (renderer ?? "").toLowerCase();
  if (!name) return "unknown";
  if (/swiftshader|llvmpipe|softpipe|microsoft basic render|software/.test(name)) return "software";
  // Dedicated cards are named first, so an "Arc A770" or "Radeon RX" never
  // matches the built-in patterns below.
  if (/geforce|quadro|nvidia|rtx|radeon\s*(\(tm\))?\s*(rx|pro)|arc(\(tm\))?\s*a\d/.test(name)) return "dedicated";
  if (/intel/.test(name)) return "builtin";
  if (/radeon\s*(\(tm\))?\s*(graphics|vega|\d{3}m\b)|vega \d+ graphics/.test(name)) return "builtin";
  return "unknown";
}

/** The renderer string of a throwaway WebGL context, or null when hidden. */
export function readGpuName(): string | null {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", { powerPreference: "high-performance" });
    if (!gl) return null;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : null;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return name;
  } catch {
    return null;
  }
}

/** The switching steps are for Windows; touch devices have one GPU. */
export function tipApplies(kind: GpuKind, userAgent: string, coarsePointer: boolean): boolean {
  return (kind === "builtin" || kind === "software") && /windows/i.test(userAgent) && !coarsePointer;
}
