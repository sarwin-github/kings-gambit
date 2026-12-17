/** Shared high-contrast rank markers for the board and tactical view. */

import * as THREE from "three";

import type { Faction, PieceKind } from "../core/types";

const SIZE = 256;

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

/** Height above the figure's crown where its badge floats. */
export const BADGE_LIFT = 0.3;

function canvas2d(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d canvas unavailable");
  return { canvas, ctx };
}

// Bold outlines in a 100 x 100 view box. The bishop's cut and the knight's
// eye use even-odd fill so their details work on either background.
const SILHOUETTES: Record<PieceKind, string> = {
  p: "M50 20a15 15 0 0 1 9 27h6v8h-6q1 10 12 17v6H29v-6q11-7 12-17h-6v-8h6a15 15 0 0 1 9-27Z",
  r: "M24 24h12v10h8V24h12v10h8V24h12v20l-9 6v16l8 5v7H25v-7l8-5V50l-9-6Z M34 42h32v4H34Z",
  n: "M25 78v-7l7-4q3-11 16-21L30 54l-8-10 15-15 1-11 11 8 7-9q22 13 15 50l5 4v7Z M39 35a4 4 0 1 0 8 0a4 4 0 1 0-8 0Z",
  b: "M50 14a6 6 0 0 1 4 11l5 5-15 17 6 5 15-17q13 14-3 23H38q-18-12 8-33a6 6 0 0 1 4-11Z M35 61h30v6l10 5v6H25v-6l10-5Z",
  q: "M20 31l21 14 9-24 9 24 21-14-13 31H33Z M30 66h40l5 12H25Z M45 21a5 5 0 1 0 10 0a5 5 0 1 0-10 0Z",
  k: "M45 14h10v8h9v9h-9v10q27-14 22 6l-11 15H34L23 47q-5-20 22-6V31h-9v-9h9Z M32 66h36l7 12H25Z",
};

function drawRank(ctx: CanvasRenderingContext2D, kind: PieceKind): void {
  ctx.fill(new Path2D(SILHOUETTES[kind]), "evenodd");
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
  drawRank(ctx, kind);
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

/** Cached badge texture for one kind + faction. */
export function rankBadgeTexture(kind: PieceKind, faction: Faction): THREE.CanvasTexture {
  const key = `${faction}${kind}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const { canvas, ctx } = canvas2d();
  const white = faction === "w";
  ctx.scale(SIZE / 100, SIZE / 100);
  ctx.beginPath();
  ctx.arc(50, 50, 46.5, 0, Math.PI * 2);
  ctx.fillStyle = white ? "#fff9e9" : "#101522";
  ctx.fill();
  ctx.strokeStyle = white ? "#121828" : "#ffcd86";
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.fillStyle = white ? "#080f1d" : "#ffffff";
  ctx.translate(50, 52);
  ctx.scale(1.1, 1.1);
  ctx.translate(-50, -50);
  drawRank(ctx, kind);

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
