# King's Gambit — Medieval 3D Chess

A browser chess game where every piece is a rigged 3D character and every capture is a short
battle. Pick two of four armies — **Wizards**, **Robots**, **Templar Knights** and **Monsters** —
and watch them march, cast, shoot, stab and drag each other into the ground on a board set in
one of eight battlegrounds.

Built with **Vite + React 19 + TypeScript + three.js 0.185**, [chess.js](https://github.com/jhlywa/chess.js)
for the rules, and a **Web Worker** search engine for the computer opponent. It builds to a
static site.

```bash
cd web
npm install
npm run dev -- --host 127.0.0.1 --port 5186 --strictPort
```

---

## Table of contents

- [Features](#features)
- [Quick start](#quick-start)
- [Controls](#controls)
- [Game modes](#game-modes)
- [Armies](#armies)
- [Battles](#battles)
- [Battlegrounds](#battlegrounds)
- [Settings](#settings)
- [The computer opponent](#the-computer-opponent)
- [Project structure](#project-structure)
- [Architecture](#architecture)
- [Scripts](#scripts)
- [Developer tools](#developer-tools)
- [Contributing](#contributing)
- [License](#license)

---

## Features

- **Full chess rules** via chess.js: castling, en passant, promotion, check, checkmate,
  stalemate, threefold repetition, the fifty-move rule and insufficient material.
- **Four armies, every figure built in code.** No model files: each of the 24 characters is
  modelled, skinned, textured and animated procedurally, with its own weapon, hold and gait.
- **Every capture is a fight.** Melee ranks walk up and strike; casters and gunners kill from
  their own square. Each army and rank has its own kill — lightning, meteors, rockfall, spear
  throws, flaming arrows, robot volleys, boulders, spike walls and more.
- **Army-specific deaths.** Wizards are dragged into a hellmouth by clawed hands, robots and
  monsters shatter in their hit pose, Templars kneel and fade.
- **Checkmate finale.** The mated king fights back with its army's royal attack, then the piece
  that delivered mate kills it with its own capture move.
- **Full-game replay** with play/pause, step, seek and 0.5×–4× speed. Battles replay in full.
- **Kill zoom** (optional): the camera frames both fighters during a capture.
- **Eight battlegrounds**, from the default Wildwood forest to a Rune Hall and a swamp.
- **2D tactical view**: one key lifts the camera overhead and flattens the figures into counters.
- **Seven engine levels**, from Beginner to Expert, searching off the main thread.
- **Showcase mode**: two engines duel with pace control, pause, camera orbit and auto-rematch.
- **Graphics presets** (Low → Ultra), auto-detected, with an automatic step-down when the
  frame rate stays low.
- Chess clocks, undo, resign, camera presets, a move record with copyable PGN, and a victory card.

## Quick start

Requires **Node 20+**.

```bash
git clone https://github.com/sarwin-github/kings-gambit.git
cd kings-gambit/web

npm install
npm run dev -- --host 127.0.0.1 --port 5186 --strictPort   # the port the team uses
npm run build                                               # production bundle in web/dist/
npm run preview                                             # serve the built bundle
```

Plain `npm run dev` serves on port 8080 (set in `vite.config.ts`). `web/dist/` is a static site;
to host it under a sub-path (for example a GitHub Pages project site), build with
`PUBLIC_BASE=/<repo>/`.

## Controls

| Action | Input |
| --- | --- |
| Orbit / zoom | Drag, mouse wheel (one-finger drag and pinch on touch) |
| Select a figure | Click it — legal squares light up, captures in red |
| Move | Click a highlighted square |
| Promotion | Pick one of the four figures |
| Camera presets | Camera menu in the HUD |
| Settings | Gear icon |

Keyboard shortcuts (only while playing, ignored while typing):

| Key | Action |
| --- | --- |
| `F` | Flip the camera to the other side |
| `T` | Toggle the 2D tactical view |
| `C` | Cinema mode (hide the interface) |
| `H` | Move record |
| `O` | Showcase camera orbit on/off |
| `Space` | Pause the showcase; play/pause a replay |
| `←` / `→` | Replay: previous / next move |
| `Home` / `End` | Replay: opening / final move |
| `Esc` | Leave the replay; close settings and menus |

## Game modes

| Mode | What it is |
| --- | --- |
| **Computer** | Pick your colour, an engine level and an optional clock |
| **2 Players** | Hotseat on one screen; the camera swings round between turns (switchable) |
| **Showcase** | Two engines duel on their own — per-side level, 0.5×–4× pace, auto-rematch |
| **Attract** | Leave the menu alone for 30 seconds and a showcase duel starts behind it |

Before each match you pick an army for each side (default: Wizards vs Monsters). Clocks:
none, 5, 10 or 15 minutes. When a game ends, the victory card offers a rematch, the menu, or a
replay of the whole game.

## Armies

| Army | Look and weapons |
| --- | --- |
| **Wizards** | Robed casters with staffs; the knight carries a tome, the bishop a fireball, the rook pebbles, the king orbs and regalia, the queen a gown and flowers |
| **Robots** | Machined bodies with a glowing chest core; guns on every rank, throwing knives for the knight |
| **Templar Knights** | Armour, capes and shields; swords, a war spear, a bow and quiver, a hammer; a veiled queen with sword and candle |
| **Monsters** | Hide and horns; summoners and brawlers — the rook moves like an ape, the queen has wings |

## Battles

Who fights at range and who closes the distance depends on the army:

| Army | Ranged | Melee |
| --- | --- | --- |
| Wizards | every rank | — |
| Robots | every rank | — |
| Templar Knights | knight, bishop | pawn, rook, queen, king |
| Monsters | knight, bishop, rook, king | pawn, queen |

Each army and rank has its own kill:

| Army | Pawn | Knight | Bishop | Rook | Queen | King |
| --- | --- | --- | --- | --- | --- | --- |
| Wizards | fireball | lightning | meteor shower | rockfall | bloom | holy light |
| Robots | volley | knives | volley | volley | volley + atomic cloud | volley |
| Templar Knights | blade | thrown spear | flaming arrow | hammer | blade + venom | blade + falling sword |
| Monsters | slab flip | falling spikes | root vines | boulder throw | floor spikes | spike walls |

The camera punches in, the hit lands with hit-stop and shake, and the victim dies its army's
death. Captured figures leave the board. Turn **Capture cinematics** off in Settings for quick
captures.

## Battlegrounds

| Id | Name | Look |
| --- | --- | --- |
| `forest` | **Wildwood** (default) | Realistic forest clearing |
| `jungle` | **Sun Temple** | Rainforest canopy and step pyramids |
| `dawn` | **Dawn Court** | Golden morning light, warm stone |
| `frost` | **Frostfall** | Overcast snowfield, cold light |
| `dusk` | **Siege at Dusk** | Torch-lit siege with siege engines |
| `machine` | **Machine Ruins** | Wrecks, sentries and riveted steel tiles |
| `arcane` | **Rune Hall** | Torchlit castle and rune-inlaid stone |
| `marsh` | **Hollow Mire** | Swamp creatures, drifting water, wet slate |

Switch at any time from Settings or the camera menu.

## Settings

| Setting | Default |
| --- | --- |
| Graphics preset | auto-detected (picking one pins it) |
| Battleground | Wildwood |
| Capture cinematics | on |
| Kill zoom | off |
| Rotate board between turns (2 players) | on |
| Rank badges | on |
| Brightness | 100% |
| Sound | muted until turned on |

## The computer opponent

| Level | Name | Plays like |
| --- | --- | --- |
| Beginner | Page | Random legal moves |
| Easy | Squire | Favours captures, spots mate in one |
| Medium | Knight | Considers your reply |
| Skilled | Captain | Checks for counter-captures before trading |
| Advanced | Commander | Three half-moves ahead, with some variety |
| Hard | Warlord | Three half-moves plus tactical exchanges |
| Expert | Grandmaster | Deeper search, follows capture sequences |

The search runs in `web/src/ai/engine.worker.ts`; a stale search is cancelled whenever the
position changes, so undo and resign are instant.

## Project structure

```
.
├── AGENTS.md, CLAUDE.md    guide for coding agents
├── docs/agents/            feature map and behavior map (where things live, what runs when)
├── server/                 WebSocket relay for online play (online play is switched off for now)
└── web/
    ├── index.html, figure-lab.html
    ├── public/             gallery images, realm textures, icons
    ├── tools/              QA, perf, gate and bake scripts
    └── src/
        ├── core/           rules and state (GameController, types, combatMachine) — no three.js
        ├── ai/             search engine worker
        ├── scene/          three.js: SceneEngine, figures, rigs, battles, effects, maps, post-processing
        │   └── anatomy/    figure detail passes: hands, clothing, grading, bakes
        ├── ui/             React overlay: menu, army picker, HUD, settings, replay bar, victory card
        ├── audio/          Web Audio mixer, synthesised footsteps and impacts
        └── net/            online client and protocol (inactive)
```

For a file-by-file guide, read [docs/agents/FEATURE_MAP.md](docs/agents/FEATURE_MAP.md) and
[docs/agents/BEHAVIOR_MAP.md](docs/agents/BEHAVIOR_MAP.md).

## Architecture

Rendering is decoupled from the rules: **the chess core emits events and the scene subscribes
to them.** Nothing in `web/src/core` imports three.js.

1. A click (or the engine) produces a move → `GameController.tryMove`.
2. chess.js applies it and the controller builds a `MoveEvent` (captures, castling, en passant,
   promotion, check).
3. The controller **awaits the scene's animation** under a watchdog, so the engine never moves
   while a figure is still walking or fighting.
4. React re-renders from the immutable `GameSnapshot` published after every change.

There is one source of truth (`GameController`); the UI reads it through `useGameSnapshot`.

## Scripts

Run from `web/`:

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server (port 8080; the team uses 5186, see above) |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Serve the production build |
| `npx tsc --noEmit -p tsconfig.app.json` | Type check (the root `tsconfig.json` checks nothing) |
| `npx vitest run --testTimeout=60000` | Unit tests |
| `npm run test:browser:run` | Browser-mode tests |
| `npm run lint` | ESLint |
| `node tools/start-game.cjs` | Build-served desktop window on 127.0.0.1:5187 |

## Developer tools

- **Review URL:** `http://127.0.0.1:5186/?probe=1&review=1&cam=white&seed=x&quality=high`
  skips the menu and exposes `window.__kg` (`ready()`, `controller`, `combat()`, …).
- **Other URL parameters:** `fen=`, `scenario=capture|mate|promote|castle|enpassant`,
  `arena=`, `quality=`, `nopost`, `freeze`.
- **Figure lab:** `figure-lab.html?army=monsters&rank=q&clip=walk&t=0.3` shows a single figure
  and clip (`web/FIGURE-LAB-URLS.md`).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow and the **English Conventional Commits**
message format, and [AGENTS.md](AGENTS.md) for repository rules (line endings, architecture,
checks before calling something done).

## License

[MIT](LICENSE) © the King's Gambit contributors.

Bundled dependencies keep their own licences: three.js (MIT), chess.js (BSD-2-Clause),
React (MIT), Tailwind CSS (MIT), Radix UI / shadcn/ui (MIT), lucide (ISC).

Music and death cries are streamed from the URLs in `web/src/assets/generated.ts`; mirror them
into `web/public/` if you fork the game for production.
