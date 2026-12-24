/**
 * Third-party asset credits, shown under the main menu. The 3D dinosaur models
 * are CC BY 4.0, which asks for the author, source and licence wherever they appear.
 * Keep in step with CREDITS.md at the repository root.
 */
const MODELS: { what: string; title: string; author: string; authorUrl: string; source: string; note?: string }[] = [
  {
    what: "Dinosaur king",
    title: "Tyrannosaurus rex",
    author: "AnimalAnimator.com",
    authorUrl: "https://animalanimator.com",
    source: "https://sketchfab.com/3d-models/tyrannosaurus-rex-animated-3f39bdd3b5ee4e9494700c6addf51c23",
    note: "retargeted to the game's motion",
  },
  {
    what: "Dinosaur queen",
    title: "Carnotaurus",
    author: "PAndras (@PusztaiAndras)",
    authorUrl: "https://sketchfab.com/3d-models/carnotaurus-1e9631d0fa534b049b64e6e97f7d307b",
    source: "https://sketchfab.com/3d-models/carnotaurus-1e9631d0fa534b049b64e6e97f7d307b",
    note: "jaw separated, textures converted, retargeted",
  },
  {
    what: "Dinosaur knight",
    title: "Velociraptor",
    author: "Tomas Ibar",
    authorUrl: "https://sketchfab.com/tomasibar",
    source: "https://sketchfab.com/3d-models/velociraptor-b227da6c817043ab9a249dbbd127db67",
    note: "rigged, textures resized",
  },
  {
    what: "Dinosaur rook",
    title: "Triceratops dinosaur",
    author: "wojciechmiedziocha",
    authorUrl: "https://sketchfab.com/3d-models/triceratops-dinosaur-87527079bad44917ab1b98a456b46c7e",
    source: "https://sketchfab.com/3d-models/triceratops-dinosaur-87527079bad44917ab1b98a456b46c7e",
    note: "rigged",
  },
];

/** CC0 recordings behind the dinosaur and monster voices. */
const SOUNDS = [
  { title: "T-Rex Calls", author: "CaveboyTup", source: "https://opengameart.org/content/t-rex-calls" },
  { title: "Small Dino Raspy Calls", author: "CaveboyTup", source: "https://opengameart.org/content/small-dino-raspy-calls" },
  { title: "80 CC0 creature SFX", author: "rubberduck", source: "https://opengameart.org/content/80-cc0-creature-sfx" },
  { title: "80 CC0 creature SFX #2", author: "rubberduck", source: "https://opengameart.org/content/80-cc0-creture-sfx-2" },
];

const LICENSE = "https://creativecommons.org/licenses/by/4.0/";

export function Credits() {
  return (
    <details className="mc-credits mt-2 shrink-0 text-center text-[0.62rem] tracking-[0.12em] text-[#7d6f57]">
      <summary className="cursor-pointer select-none uppercase">Credits</summary>
      <ul className="mt-1 space-y-0.5 normal-case tracking-normal">
        {MODELS.map((m) => (
          <li key={m.title}>
            {m.what}: &ldquo;<a className="underline" href={m.source} target="_blank" rel="noreferrer">{m.title}</a>&rdquo; by{" "}
            <a className="underline" href={m.authorUrl} target="_blank" rel="noreferrer">{m.author}</a>,{" "}
            <a className="underline" href={LICENSE} target="_blank" rel="noreferrer">CC BY 4.0</a>
            {m.note ? ` (modified: ${m.note})` : ""}
          </li>
        ))}
        <li>
          Dinosaur and monster voices, made from CC0 recordings:{" "}
          {SOUNDS.map((s, i) => (
            <span key={s.source}>
              {i ? ", " : ""}&ldquo;<a className="underline" href={s.source} target="_blank" rel="noreferrer">{s.title}</a>&rdquo; by {s.author}
            </span>
          ))}
        </li>
      </ul>
    </details>
  );
}
