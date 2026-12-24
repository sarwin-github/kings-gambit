// Dev-only listening page for the attack sounds and death voices: /sound-lab.html
// Everything is read from CUES, so a new cue shows up by itself. Like the figure
// lab, the page is not an input of the production build.
import { AUDIO_URLS } from "../assets/generated";
import { armies, type Army } from "../core/armies";
import type { Faction, PieceKind } from "../core/types";
import { audio } from "./audioManager";
import { CUES, DEATH_VOICES, type AttackCue } from "./sfx";
import type { Cue } from "./sfx/kit";

const RANKS: Record<PieceKind, string> = { p: "Pawn", n: "Knight", b: "Bishop", r: "Rook", q: "Queen", k: "King" };
/** Groups of a section, in order; cues named "x-…" belong to no rank. */
const GROUPS = [...Object.values(RANKS), "Any rank"];
/** Silence between two sounds of "Play all". */
const GAP_MS = 500;
/** The old one-shots do not report their length; none of them runs longer. */
const OLD_SECONDS = 1.4;

/** One row of the page. */
interface Sound {
  label: string;
  /** What it is meant to sound like. */
  about?: string;
  /** Name in CUES; absent for the old sounds. */
  cue?: string;
  /** Resolves once the sample behind it has loaded. */
  ready?: () => Promise<void>;
  /** Returns a function that stops the sound, when the mixer gives one. */
  play(): unknown;
}

const main = document.querySelector("main")!;
const now = document.querySelector<HTMLElement>("#now")!;
const slider = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)!;
const volume = slider("volume");
const weight = slider("weight");
const duration = slider("duration");

/** The sliders as cue options; duration at zero leaves the cue its own length. */
const settings = () => ({ volume: +volume.value, weight: +weight.value, duration: +duration.value || undefined });

function showSettings(): void {
  volume.previousElementSibling!.textContent = `${Math.round(+volume.value * 100)}%`;
  weight.previousElementSibling!.textContent = (+weight.value).toFixed(2);
  duration.previousElementSibling!.textContent = +duration.value ? `${(+duration.value).toFixed(1)} s` : "own";
}

// The game's mixer does not say how long a cue lasts, so each one notes it as it is scheduled.
let lastLength = 0;
for (const [name, cue] of CUES) {
  (CUES as Map<string, Cue>).set(name, (kit, at, input) => {
    const end = cue(kit, at, input);
    lastLength = end - at;
    return end;
  });
}

// No music here: a bed without an address is never fetched or started.
Object.assign(AUDIO_URLS, { ambience: "", score: "", tension: "" });

let stopCurrent = () => {};
/** Raised by every new play and by Stop, so a running "Play all" knows it is over. */
let turn = 0;

function stop(): void {
  turn += 1;
  stopCurrent();
  stopCurrent = () => {};
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Plays one row and resolves when it has ended; false if something else took over. */
async function playRow(button: HTMLButtonElement, sound: Sound, title: string): Promise<boolean> {
  stop();
  const mine = turn;
  audio.setMuted(false);
  // Not awaited: the mixer exists at once, and only the old samples need the network.
  void audio.unlock();
  now.classList.remove("error");
  if (sound.ready) {
    now.textContent = `Loading ${title}`;
    await sound.ready();
    if (mine !== turn) return false;
  }
  let silence: unknown;
  lastLength = sound.cue ? 0 : OLD_SECONDS;
  try {
    silence = sound.play();
    if (!lastLength) throw new Error("the mixer refused it (too many sounds at once)");
  } catch (error) {
    console.error(`[sound lab] ${title}`, error);
    button.classList.add("failed");
    now.classList.add("error");
    now.textContent = `${title} failed: ${error instanceof Error ? error.message : error}`;
    return mine === turn;
  }
  const seconds = lastLength;
  button.classList.remove("failed");
  if (sound.cue) button.querySelector(".length")!.textContent = `${seconds.toFixed(1)} s`;
  button.style.setProperty("--length", `${seconds}s`);
  button.classList.add("playing");
  now.textContent = sound.cue ? `${title}, ${seconds.toFixed(1)} s (${sound.cue})` : title;
  stopCurrent = () => {
    button.classList.remove("playing");
    if (typeof silence === "function") silence();
  };
  await wait(seconds * 1000);
  if (mine !== turn) return false;
  button.classList.remove("playing");
  return true;
}

function addSection(title: string, colour: string | undefined, groups: [string, Sound[]][]): void {
  const section = document.createElement("section");
  if (colour) section.style.setProperty("--army", colour);
  const head = document.createElement("div");
  head.className = "head";
  const heading = document.createElement("h2");
  heading.textContent = title;
  head.append(heading);
  section.append(head);
  main.append(section);

  const rows: { button: HTMLButtonElement; sound: Sound; title: string }[] = [];
  const grid = document.createElement("div");
  grid.className = "ranks";
  for (const [group, sounds] of groups) {
    if (!sounds.length) continue;
    const box = document.createElement("div");
    box.className = "rank";
    const name = document.createElement("h3");
    name.textContent = group;
    box.append(name);
    for (const sound of sounds) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "play";
      button.innerHTML = `<span class="icon"></span><span class="name"><b></b><small></small></span><span class="length"></span>`;
      button.querySelector("b")!.textContent = sound.label;
      button.querySelector("small")!.textContent = sound.about ?? "";
      if (sound.cue) button.title = sound.cue;
      const row = { button, sound, title: `${title}, ${group}: ${sound.label}` };
      button.addEventListener("click", () => void playRow(button, sound, row.title));
      rows.push(row);
      box.append(button);
    }
    grid.append(box);
  }
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No sounds yet.";
    section.append(empty);
    return;
  }
  section.append(grid);

  const all = document.createElement("button");
  all.type = "button";
  all.className = "plain";
  all.textContent = `Play all ${rows.length}`;
  all.setAttribute("aria-label", `Play all ${rows.length} sounds: ${title}`);
  all.addEventListener("click", async () => {
    for (const row of rows) {
      row.button.scrollIntoView({ block: "nearest" });
      if (!(await playRow(row.button, row.sound, row.title))) return;
      const mine = turn;
      await wait(GAP_MS);
      if (mine !== turn) return;
    }
  });
  head.append(all);
}

/** The cue files as text: their comments say what each sound is. */
const SOURCES = import.meta.glob<string>("./sfx/*.ts", { query: "?raw", import: "default", eager: true });

/**
 * First sentence of the comment on a cue, or on the function it names. Reading
 * the source spares every cue a second description; without a comment the row
 * just shows its name.
 */
function describe(army: string, key: string): string | undefined {
  const source = (SOURCES[`./sfx/${army}.ts`] ?? "").replace(/\r/g, "");
  const above = (declaration: string) =>
    new RegExp(`/\\*\\*((?:(?!\\*/)[^])*)\\*/\\n *${declaration}`).exec(source)?.[1];
  const named = new RegExp(`"${key}": (?:\\([^=]*\\) => )?(\\w+)[,(]`).exec(source)?.[1];
  const comment = above(`"${key}":`) ?? (named && above(`(?:export )?(?:const|function) ${named}\\b`));
  const text = comment?.replace(/\s*\n\s*\*\s?/g, " ").trim();
  // Notes about parameters are for whoever wires the cue.
  return text?.split(/(?<=[.!?])\s|(?: (?:over|at|until|to|for|by))?[;,(]? *`/)[0].replace(/[\s:;,]+$/, "") || undefined;
}

/** "fall-heavy" or "fallHeavy" as "Fall heavy". */
function plain(moment: string): string {
  const words = moment.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function armySounds(army: string): [string, Sound[]][] {
  const groups = new Map<string, Sound[]>(GROUPS.map((name) => [name, []]));
  for (const cue of CUES.keys()) {
    if (!cue.startsWith(`${army}/`)) continue;
    const key = cue.slice(army.length + 1);
    const death = /^death-([pnbrqk])$/.exec(key)?.[1] as PieceKind | undefined;
    if (death) {
      groups.get(RANKS[death])!.push({ label: "Death voice", cue, play: () => audio.deathVoice(army as keyof typeof DEATH_VOICES, death, settings()) });
      continue;
    }
    const [, rank, moment] = /^([pnbrqkx])-(.+)$/.exec(key) ?? [];
    groups.get(RANKS[rank as PieceKind] ?? "Any rank")!
      .push({ label: plain(moment ?? key), about: describe(army, key), cue, play: () => audio.cue(cue as AttackCue, settings()) });
  }
  return [...groups];
}

/** What the game played for every army before the cues, for comparison. */
function oldSounds(): [string, Sound[]][] {
  const timbres = ["arcane", "steel", "earth", "machine"] as const;
  const cry = (side: Faction, kind: PieceKind): Sound => ({
    label: RANKS[kind],
    // The mixer stays silent for a cry it has not loaded, which reads as a broken button here.
    ready: () => audio["loadDeathCry"](side, kind),
    play: () => {
      if (!audio["voices"].has(`${side}${kind}`)) throw new Error("the recording could not be downloaded");
      audio.deathCry(side, kind, settings());
    },
  });
  return [
    ["Strikes", [
      { label: "Blade whoosh", play: () => audio.bladeWhoosh(settings()) },
      { label: "Ground slam", play: () => audio.groundSlam(settings()) },
    ]],
    ["Impact boom", timbres.map((timbre) => ({ label: plain(timbre), play: () => audio.impactBoom({ ...settings(), timbre }) }))],
    ["Spells", [
      { label: "Spell charge", play: () => audio.spellCharge(settings()) },
      { label: "Spell cast", play: () => audio.spellCast(settings()) },
      { label: "Spell impact", play: () => audio.spellImpact(settings()) },
    ]],
    ...(["w", "b"] as const).map((side): [string, Sound[]] => [
      `Human death cries, ${side === "w" ? "white" : "black"}`,
      (Object.keys(RANKS) as PieceKind[]).map((kind) => cry(side, kind)),
    ]),
  ];
}

for (const army of new Set([...Object.keys(armies), ...[...CUES.keys()].map((name) => name.split("/")[0])])) {
  const known = armies[army as Army];
  addSection(known?.name ?? plain(army), known?.hue, armySounds(army));
}
addSection("Old sounds", undefined, oldSounds());

// Editing a cue reloads the page; the sliders stay where they were.
for (const input of [volume, weight, duration]) {
  const key = `sound-lab-${input.id}`;
  input.value = sessionStorage.getItem(key) ?? input.value;
  input.addEventListener("input", () => {
    sessionStorage.setItem(key, input.value);
    showSettings();
  });
}
showSettings();

function stopFromUser(): void {
  stop();
  now.classList.remove("error");
  now.textContent = "Stopped.";
}
document.querySelector("#stop")!.addEventListener("click", stopFromUser);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") stopFromUser();
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  // Sliders keep their own arrow keys.
  if (!step || event.target instanceof HTMLInputElement) return;
  const buttons = [...document.querySelectorAll<HTMLButtonElement>(".play")];
  const from = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (from < 0 && step < 0) return;
  event.preventDefault();
  buttons[from + step]?.focus();
});
