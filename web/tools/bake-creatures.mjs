// Builds the dinosaur and monster voices from CC0 recordings: each voice is a few
// takes slowed down, layered, saturated and levelled, and all of them go into one
// sprite, public/audio/creatures.mp3, with its table in src/audio/sfx/creatureTakes.ts.
// usage: node tools/bake-creatures.mjs <srcDir> [previewDir] [army-rank]     (needs ffmpeg)
// With an army-rank such as dinosaurs-k it only writes that rank's previews and leaves the game's files alone.
// <srcDir> holds, from opengameart.org (all CC0):
//   trex.mp3   t-rex-calls             small.mp3   small-dino-raspy-calls
//   *.ogg      80-cc0-creature-sfx and 80-cc0-creture-sfx-2, unpacked together
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const [src, preview, only] = process.argv.slice(2);
if (!src) throw new Error("usage: node tools/bake-creatures.mjs <srcDir> [previewDir] [army-rank]");
const web = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SR = 44100;

// Recipes: tools/creature-voices/<army>-<rank>.mjs, { <moment>: { layers, loud, fade, end, drive } }.
// A layer is [file, speed, gain, starts at, { from, to: seconds in the file; hp, lp: Hz }]; half speed is an octave down.
// `loud` is the loudest 0.4 s in dB, `fade` when the voice starts to die away, `end` when it is gone, `drive` how torn it is.
const recipes = path.join(web, "tools/creature-voices"), VOICES = {};
for (const file of fs.readdirSync(recipes).sort()) {
  const [army, rank] = path.basename(file, ".mjs").split("-");
  if (only && only !== `${army}-${rank}`) continue;
  for (const [moment, spec] of Object.entries((await import(pathToFileURL(path.join(recipes, file)).href)).default)) VOICES[`${army}/${rank}-${moment}`] = spec;
}

const files = new Map();
function load(name) {
  if (files.has(name)) return files.get(name);
  const file = ["ogg", "mp3"].map((ext) => path.join(src, `${name}.${ext}`)).find((f) => fs.existsSync(f));
  if (!file) throw new Error(`missing recording: ${name}`);
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-ac", "1", "-ar", String(SR), "-f", "f32le", "-"], { maxBuffer: 1 << 28 });
  const data = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  files.set(name, data);
  return data;
}

/** One biquad pass (RBJ), type "hp" or "lp". */
function filter(data, type, hz, q = 0.707) {
  const w = (2 * Math.PI * Math.min(hz, SR * 0.45)) / SR, cos = Math.cos(w), alpha = Math.sin(w) / (2 * q), a0 = 1 + alpha;
  const b1 = (type === "lp" ? 1 - cos : -(1 + cos)) / a0, b0 = Math.abs(b1) / 2, a1 = (-2 * cos) / a0, a2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < data.length; i += 1) {
    const x = data[i], y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y; data[i] = y;
  }
  return data;
}
const peakOf = (data) => data.reduce((p, v) => Math.max(p, Math.abs(v)), 0) || 1;

/** The loudest 0.4 s above 150 Hz, in dB: what a small speaker can give back. */
function loudness(data) {
  const heard = filter(Float32Array.from(data), "hp", 150), span = Math.min(data.length, Math.round(SR * 0.4));
  let sum = 0, best = 0;
  for (let i = 0; i < heard.length; i += 1) {
    sum += heard[i] ** 2 - (i >= span ? heard[i - span] ** 2 : 0);
    best = Math.max(best, sum / span);
  }
  return 10 * Math.log10(best);
}

function voice({ layers, loud, fade, end, drive }) {
  const mix = new Float32Array(Math.round(end * SR));
  for (const [name, speed, gain, at, { from = 0, to, hp = 45, lp = 12000 } = {}] of layers) {
    const all = load(name);
    let cut = all.slice(Math.round(from * SR), to ? Math.round(to * SR) : undefined);
    // Trim the silence off a whole file, so a layer starts where it is asked to.
    if (!to) {
      const floor = peakOf(cut) * 0.04;
      cut = cut.slice(cut.findIndex((v) => Math.abs(v) > floor));
    }
    const level = gain / peakOf(cut), length = Math.floor(cut.length / speed) - 2;
    const layer = new Float32Array(length);
    for (let i = 0; i < length; i += 1) {
      const p = i * speed, k = Math.floor(p), t = p - k;
      const a = cut[k - 1] ?? 0, b = cut[k], c = cut[k + 1] ?? 0, d = cut[k + 2] ?? 0;
      const ramp = Math.min(1, i / (0.012 * SR), (length - i) / (0.12 * SR));
      layer[i] = level * ramp * (b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))));
    }
    filter(filter(layer, "hp", hp), "lp", lp);
    const start = Math.round(at * SR);
    for (let i = 0; i < length && start + i < mix.length; i += 1) mix[start + i] += layer[i];
  }
  // Levelled as it goes, so the quiet end of a slowed take still growls, then torn a little.
  let env = 0;
  const top = peakOf(mix);
  for (let i = 0; i < mix.length; i += 1) {
    const x = mix[i] / top;
    env += (Math.abs(x) - env) * (Math.abs(x) > env ? 0.004 : 0.0002);
    mix[i] = Math.tanh((drive * x) / (0.35 + env * 1.4)) * 0.8;
    const t = i / SR;
    if (t > fade) mix[i] *= Math.pow(Math.max(0, 1 - (t - fade) / (end - fade)), 2);
  }
  filter(mix, "hp", 40);
  // To the asked loudness; a soft knee holds the peaks under full scale.
  for (let pass = 0; pass < 4; pass += 1) {
    const gain = 10 ** ((loud - loudness(mix)) / 20);
    for (let i = 0; i < mix.length; i += 1) {
      const x = mix[i] * gain, m = Math.abs(x);
      mix[i] = m < 0.6 ? x : Math.sign(x) * (0.6 + 0.32 * Math.tanh((m - 0.6) / 0.32));
    }
  }
  return mix;
}

const GAP = 0.12;
const table = [], parts = [];
let offset = GAP;
parts.push(new Float32Array(Math.round(GAP * SR)));
for (const [name, spec] of Object.entries(VOICES)) {
  const data = voice(spec);
  table.push([name, offset, data.length / SR]);
  parts.push(data, new Float32Array(Math.round(GAP * SR)));
  offset += data.length / SR + Math.round(GAP * SR) / SR;
  let crossings = 0;
  for (let i = 1; i < data.length; i += 1) if (data[i] > 0 !== data[i - 1] > 0) crossings += 1;
  console.log(name.padEnd(20), `${(data.length / SR).toFixed(2)}s`, `loudest ${loudness(data).toFixed(1)} dB`, `peak ${(20 * Math.log10(peakOf(data))).toFixed(1)} dB`, `pitch centre ~${Math.round((crossings * SR) / data.length / 2)} Hz`);
  if (preview) {
    fs.mkdirSync(preview, { recursive: true });
    const wav = path.join(preview, `${name.replace("/", "_")}.wav`);
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "f32le", "-ar", String(SR), "-ac", "1", "-i", "-", wav], { input: Buffer.from(data.buffer) });
  }
}
if (only) process.exit(0);
const total = parts.reduce((n, p) => n + p.length, 0), sprite = new Float32Array(total);
let cursor = 0;
for (const part of parts) { sprite.set(part, cursor); cursor += part.length; }
fs.mkdirSync(path.join(web, "public/audio"), { recursive: true });
const out = path.join(web, "public/audio/creatures.mp3");
execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "f32le", "-ar", String(SR), "-ac", "1", "-i", "-", "-map_metadata", "-1", "-b:a", "112k", out], { input: Buffer.from(sprite.buffer) });
fs.writeFileSync(path.join(web, "src/audio/sfx/creatureTakes.ts"), `/**
 * Where each voice sits in public/audio/creatures.mp3: [start, length] in seconds.
 * Written by tools/bake-creatures.mjs; change the recipe there, not here.
 */
export const CREATURE_TAKES = {
${table.map(([name, at, length]) => `  "${name}": [${at.toFixed(3)}, ${length.toFixed(3)}],`).join("\n")}
} as const satisfies Record<string, readonly [number, number]>;

export type CreatureTake = keyof typeof CREATURE_TAKES;
`);
console.log(`${out}: ${(total / SR).toFixed(1)} s, ${Math.round(fs.statSync(out).size / 1024)} KB`);
