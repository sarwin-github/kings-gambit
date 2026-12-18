/** Shared high-contrast rank markers for the board and tactical view. */

import * as THREE from "three";

import type { Faction, PieceKind } from "../core/types";

const SIZE = 256;
/** Floating crests are drawn larger and mipmapped down, so they stay crisp at 30 px. */
const BADGE_SIZE = 512;

// Perspective-independent widths as a fraction of the camera's focal length.
// At 46 degrees these are 27–31 px tall on an 800 px board.
export const BADGE_SCALE: Record<PieceKind, number> = {
  p: 0.029,
  n: 0.031,
  b: 0.031,
  r: 0.031,
  q: 0.033,
  k: 0.033,
};

/**
 * Render layer of the floating crests. With post-processing on they are drawn
 * after the composer (PostFX.render), straight to the canvas, so bloom, tone
 * mapping and the grade never brighten them.
 */
export const OVERLAY_LAYER = 7;

/** Height above the figure's crown where its badge floats. */
export const BADGE_LIFT = 0.3;

function canvas2d(size = SIZE): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d canvas unavailable");
  return { canvas, ctx };
}

// Classic Staunton silhouettes in a 100 x 100 view box, each standing on a
// plinth. `body` is filled in the glyph colour; `cut` (the knight's eye, the
// bishop's mitre slit) is then knocked back out in the plate's colour.
interface Glyph {
  body: string;
  cut?: string;
}

const circle = (x: number, y: number, r: number) =>
  `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

const PLINTH = "M23 78h54v7H23Z";

const GLYPHS: Record<PieceKind, Glyph> = {
  p: {
    body: "M50 15a12 12 0 0 1 8 21l7 5v6h-6c1 9 5 15 12 21v7H29v-7c7-6 11-12 12-21h-6v-6l7-5a12 12 0 0 1 8-21Z " + PLINTH,
  },
  r: {
    body: "M27 15h10v8h7v-8h12v8h7v-8h10v18l-8 6v24l8 6v7H27v-7l8-6V39l-8-6Z " + PLINTH,
    cut: "M31 34h38v2.6H31Z",
  },
  n: {
    body: "M33 75c0-10 6-17 14-22l-8-2-8 6-7-5-1-7c7-9 13-15 20-19l0-11 6 6 4-8 5 9c11 7 17 21 16 38l-1 15Z " + PLINTH,
    cut: circle(43, 33, 2.9),
  },
  b: {
    body: circle(50, 14, 5.5) + " M50 21c11 8 17 18 13 33H37c-4-15 2-25 13-33Z M35 57h30v5H35Z M40 63h20c1 6 4 10 10 13H30c6-3 9-7 10-13Z " + PLINTH,
    cut: "M55.2 28.4l3 2.4-10.4 12.6-3-2.4Z",
  },
  q: {
    body:
      "M20 30l11 13 4-23 9 18 6-24 6 24 9-18 4 23 11-13-9 31H29Z M29 64h42l3 10H26Z " +
      [circle(20, 29, 3.6), circle(35, 19, 3.6), circle(50, 12, 3.8), circle(65, 19, 3.6), circle(80, 29, 3.6)].join(" ") +
      " " + PLINTH,
  },
  k: {
    body: "M46.5 6h7v6.5H60v7h-6.5V27h-7v-7.5H40v-7h6.5Z M50 31c-15-8-30-2-26 12l8 19h36l8-19c4-14-11-20-26-12Z M30 65h40l3 9H27Z " + PLINTH,
    cut: "M48.6 36h2.8v23h-2.8Z",
  },
};

function drawRank(ctx: CanvasRenderingContext2D, kind: PieceKind, cutColour: string): void {
  const glyph = GLYPHS[kind];
  ctx.fill(new Path2D(glyph.body));
  if (!glyph.cut) return;
  ctx.save();
  ctx.shadowColor = "transparent";
  ctx.fillStyle = cutColour;
  ctx.fill(new Path2D(glyph.cut));
  ctx.restore();
}

// ------------------------------------------------------------ tactical tokens

/** Token diameter in world units (1 unit = one board square) per kind. */
export const TOKEN_SCALE: Record<PieceKind, number> = {
  p: 0.64,
  n: 0.72,
  b: 0.72,
  r: 0.74,
  q: 0.84,
  k: 0.9,
};

interface TokenTheme {
  /** Radial plate gradient, centre → edge. */
  plateIn: string;
  plateOut: string;
  rim: string;
  hairline: string;
  glyph: string;
  /** Faction halo bleeding out past the rim. */
  halo: string;
  notch: string;
}

const TOKEN_THEMES: Record<Faction, TokenTheme> = {
  w: {
    plateIn: "#fbf3e0",
    plateOut: "#c3b190",
    rim: "#f0d290",
    hairline: "#7c5c22",
    glyph: "#141d33",
    halo: "rgba(122,168,255,0.5)",
    notch: "#8a6a2a",
  },
  b: {
    plateIn: "#3a1512",
    plateOut: "#120807",
    rim: "#ef9a45",
    hairline: "#4ecfbb",
    glyph: "#ffd79a",
    halo: "rgba(255,96,64,0.5)",
    notch: "#8c3d20",
  },
};

/**
 * Overhead counter for the flat tactical view: a carved stone disc in faction
 * livery with the rank silhouette stamped into it. Read straight down, so the
 * plate carries all the identity the sculpt normally would.
 */
export function tacticalTokenTexture(kind: PieceKind, faction: Faction): THREE.CanvasTexture {
  const key = `token_${faction}${kind}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const theme = TOKEN_THEMES[faction];
  const { canvas, ctx } = canvas2d();
  ctx.scale(SIZE / 100, SIZE / 100);

  // Faction halo so the two armies separate from a glance at the whole board.
  const halo = ctx.createRadialGradient(50, 50, 30, 50, 50, 50);
  halo.addColorStop(0, theme.halo);
  halo.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 100, 100);

  // Plate: lit from the upper left so the disc has a little relief.
  const plate = ctx.createRadialGradient(41, 39, 4, 50, 50, 41);
  plate.addColorStop(0, theme.plateIn);
  plate.addColorStop(1, theme.plateOut);
  ctx.beginPath();
  ctx.arc(50, 50, 40, 0, Math.PI * 2);
  ctx.fillStyle = plate;
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 1.5;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  // Four carved notches on the diagonals — reads as tooled metal from above.
  ctx.fillStyle = theme.notch;
  for (let i = 0; i < 4; i += 1) {
    const angle = Math.PI / 4 + (i * Math.PI) / 2;
    ctx.save();
    ctx.translate(50 + Math.cos(angle) * 37, 50 + Math.sin(angle) * 37);
    ctx.rotate(angle);
    ctx.fillRect(-3.2, -1.4, 6.4, 2.8);
    ctx.restore();
  }

  ctx.beginPath();
  ctx.arc(50, 50, 40, 0, Math.PI * 2);
  ctx.strokeStyle = theme.rim;
  ctx.lineWidth = 3.6;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(50, 50, 34.5, 0, Math.PI * 2);
  ctx.strokeStyle = theme.hairline;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.save();
  ctx.translate(50, 51);
  ctx.scale(0.86, 0.86);
  ctx.translate(-50, -50);
  ctx.shadowColor = faction === "w" ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.6)";
  ctx.shadowBlur = 2.5;
  ctx.shadowOffsetY = faction === "w" ? -1 : 1;
  ctx.fillStyle = theme.glyph;
  drawRank(ctx, kind, theme.plateIn);
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  cache.set(key, texture);
  return texture;
}

// -------------------------------------------------------------------- texture

const cache = new Map<string, THREE.CanvasTexture>();

interface CrestTheme {
  /** Plate gradient, lit from the upper left. */
  plateHi: string;
  plateLo: string;
  /** Gilt rim, top to bottom. */
  rim: [string, string, string];
  hairline: string;
  /** Glyph gradient, top to bottom. */
  glyph: [string, string];
  /** Emboss: the glyph's lit or shadowed edge. */
  emboss: string;
  embossY: number;
}

const CREST_THEMES: Record<Faction, CrestTheme> = {
  w: {
    plateHi: "#fffdf5",
    plateLo: "#ddd0b0",
    rim: ["#fff1bd", "#c99a45", "#6e4a1b"],
    hairline: "rgba(110,78,28,0.55)",
    glyph: ["#27304a", "#080c16"],
    emboss: "rgba(255,255,255,0.85)",
    embossY: 0.9,
  },
  b: {
    plateHi: "#323b52",
    plateLo: "#0a0d16",
    rim: ["#ffe7a6", "#c48a35", "#5e3a12"],
    hairline: "rgba(236,190,110,0.45)",
    glyph: ["#fff1c9", "#d9a04a"],
    emboss: "rgba(0,0,0,0.85)",
    embossY: 1.1,
  },
};

/**
 * Cached crest texture for one kind + faction: a gilt-rimmed medallion with
 * the rank's silhouette, ink on ivory for White and gold on night-blue for
 * Black, with a soft shadow so it separates from any background.
 */
export function rankBadgeTexture(kind: PieceKind, faction: Faction): THREE.CanvasTexture {
  const key = `${faction}${kind}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const theme = CREST_THEMES[faction];
  const { canvas, ctx } = canvas2d(BADGE_SIZE);
  ctx.scale(BADGE_SIZE / 100, BADGE_SIZE / 100);

  // Gilt rim with a drop shadow underneath.
  const rim = ctx.createLinearGradient(0, 4, 0, 96);
  rim.addColorStop(0, theme.rim[0]);
  rim.addColorStop(0.5, theme.rim[1]);
  rim.addColorStop(1, theme.rim[2]);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.6)";
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 1.2;
  ctx.beginPath();
  ctx.arc(50, 49.5, 45, 0, Math.PI * 2);
  ctx.fillStyle = rim;
  ctx.fill();
  ctx.restore();

  // Plate.
  const plate = ctx.createRadialGradient(40, 36, 3, 50, 50, 42);
  plate.addColorStop(0, theme.plateHi);
  plate.addColorStop(1, theme.plateLo);
  ctx.beginPath();
  ctx.arc(50, 49.5, 41, 0, Math.PI * 2);
  ctx.fillStyle = plate;
  ctx.fill();
  ctx.strokeStyle = theme.hairline;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.arc(50, 49.5, 38.6, 0, Math.PI * 2);
  ctx.stroke();

  // Glyph, embossed onto the plate.
  ctx.save();
  ctx.translate(50, 50.5);
  ctx.scale(0.84, 0.84);
  ctx.translate(-50, -46.5);
  const ink = ctx.createLinearGradient(0, 8, 0, 86);
  ink.addColorStop(0, theme.glyph[0]);
  ink.addColorStop(1, theme.glyph[1]);
  ctx.fillStyle = ink;
  ctx.shadowColor = theme.emboss;
  ctx.shadowBlur = 0.6;
  ctx.shadowOffsetY = theme.embossY;
  drawRank(ctx, kind, theme.plateHi);
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  cache.set(key, texture);
  return texture;
}

/** Frees every cached badge texture (engine teardown only). */
export function disposeRankBadgeTextures(): void {
  for (const texture of cache.values()) texture.dispose();
  cache.clear();
}
