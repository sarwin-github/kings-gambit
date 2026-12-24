// Renders sound cues offline and measures them: a WAV, a waveform + spectrogram
// picture and the loudness numbers per cue. Needs the dev server and ffmpeg.
// usage: node tools/render-sfx.mjs <outDir> <name prefix, e.g. wizards/ or robots/death-> [duration] [weight]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const [out, prefix = "", duration, weight] = process.argv.slice(2);
if (!out) throw new Error("usage: node tools/render-sfx.mjs <outDir> <name prefix> [duration] [weight]");
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: path.join(process.env.LOCALAPPDATA, "KingsGambit/Runtime/chrome.exe") });
try {
  const page = await browser.newPage();
  page.on("pageerror", (error) => console.error("[page]", error.message));
  // robots.txt is a same-origin page with no game on it.
  await page.goto(`${process.env.SFX_ORIGIN ?? "http://127.0.0.1:5186"}/robots.txt`);
  const results = await page.evaluate(async ({ prefix, duration, weight }) => {
    // Both from the index: Vite may serve a second copy of a module asked for by its own path.
    const { CUES, loadCreatures } = await import("/src/audio/sfx/index.ts");
    const { SfxKit } = await import("/src/audio/sfx/kit.ts");
    await loadCreatures(new OfflineAudioContext(1, 1, 48000));
    const all = [];
    for (const [name, cue] of CUES) {
      if (!name.startsWith(prefix)) continue;
      const ctx = new OfflineAudioContext(1, 48000 * 8, 48000);
      let nodes = 0;
      for (const make of ["createOscillator", "createBufferSource", "createGain", "createBiquadFilter", "createConvolver", "createWaveShaper"]) {
        const original = ctx[make].bind(ctx);
        ctx[make] = () => { nodes += 1; return original(); };
      }
      const started = performance.now();
      const end = cue(new SfxKit(ctx, ctx.destination), 0, { duration, weight });
      const buildMs = performance.now() - started;
      const data = (await ctx.startRendering()).getChannelData(0);
      let peak = 0, peakAt = 0, onset = -1, last = 0, bad = 0;
      for (let i = 0; i < data.length; i += 1) {
        const v = Math.abs(data[i]);
        if (!Number.isFinite(v)) { bad += 1; continue; }
        if (v > peak) { peak = v; peakAt = i; }
        if (v > 0.01) { if (onset < 0) onset = i; last = i; }
      }
      const kept = data.slice(0, Math.min(data.length, last + 4800));
      const pcm = new Int16Array(kept.length);
      for (let i = 0; i < kept.length; i += 1) pcm[i] = Math.max(-1, Math.min(1, kept[i])) * 32767;
      let binary = "";
      const bytes = new Uint8Array(pcm.buffer);
      for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
      all.push({ name, pcm: btoa(binary), peak, peakAt: peakAt / 48000, onset: onset / 48000, audible: last / 48000, end, nodes, buildMs, bad });
    }
    return all;
  }, { prefix, duration: duration ? +duration : undefined, weight: weight ? +weight : 0.5 });
  if (!results.length) console.log(`no cue starts with "${prefix}"`);
  for (const r of results) {
    const base = path.join(out, r.name.replace(/\//g, "_"));
    const pcm = Buffer.from(r.pcm, "base64");
    const head = Buffer.alloc(44);
    head.write("RIFF", 0); head.writeUInt32LE(36 + pcm.length, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16);
    head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(48000, 24); head.writeUInt32LE(96000, 28);
    head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(pcm.length, 40);
    fs.writeFileSync(`${base}.wav`, Buffer.concat([head, pcm]));
    execFileSync("ffmpeg", ["-v", "error", "-y", "-i", `${base}.wav`, "-filter_complex",
      "[0]asplit[a][b];[a]showwavespic=s=900x160:colors=white[w];[b]showspectrumpic=s=900x320:legend=0:scale=log:fscale=log:start=30:stop=16000[s];[w][s]vstack", "-frames:v", "1", `${base}.png`]);
    const rms = (from, to) => { let sum = 0, n = 0; for (let i = Math.floor(from * 48000) * 2; i < Math.min(pcm.length, to * 96000); i += 2) { sum += (pcm.readInt16LE(i) / 32767) ** 2; n += 1; } return Math.sqrt(sum / Math.max(1, n)); };
    let loudest = 0;
    for (let t = 0; t < r.audible; t += 0.05) loudest = Math.max(loudest, rms(t, t + 0.4));
    const db = (v) => (v > 0 ? (20 * Math.log10(v)).toFixed(1) : "-inf");
    console.log(`${r.name.padEnd(30)} peak ${db(r.peak)} dB @${r.peakAt.toFixed(3)}s | loudest 0.4s ${db(loudest)} dB | onset ${r.onset.toFixed(3)} audible to ${r.audible.toFixed(2)}s, returned ${r.end.toFixed(2)} | ${r.nodes} nodes, built in ${r.buildMs.toFixed(1)} ms${r.bad ? ` | ${r.bad} BAD SAMPLES` : ""}${r.peak > 1 ? " | CLIPS" : ""}`);
  }
} finally {
  await browser.close();
}
