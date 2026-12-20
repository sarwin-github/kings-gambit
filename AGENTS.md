# Agent guide — King's Gambit (medieval 3D chess)

A browser chess game where every piece is a rigged 3D character and every capture is a short battle. Vite + React 19 + TypeScript + three.js 0.185 in `web/`, chess.js for the rules, a Web Worker for the computer opponent, and an optional WebSocket relay in `server/` for online play.

Start here, then open the map you need:

- **[docs/agents/FEATURE_MAP.md](docs/agents/FEATURE_MAP.md)**: what each feature is and which files and symbols own it. It covers settings, armies, maps, keys, URL params and commands.
- **[docs/agents/BEHAVIOR_MAP.md](docs/agents/BEHAVIOR_MAP.md)**: what happens at runtime, in order. It covers boot, a move, a capture, the kill style per army and rank, clocks, camera, replay, online play, invariants and known gaps.

`README.md` is partly stale (dev port, default map, number of maps). When it disagrees with these maps or the code, trust the code.

## Layout

```
web/src/core/    rules and state (GameController, types, combatMachine). Never imports three.js.
web/src/scene/   three.js: SceneEngine, figures, rigs, effects, maps, post-processing
web/src/scene/anatomy/  figure detail passes: hands, clothing, grading, bakes
web/src/ui/      React overlay: GameShell, Hud, menus, settings, replay bar
web/src/ai/      search engine worker
web/src/net/     online client, bridge, protocol      server/  relay (Node, chess.js)
web/tools/       QA, perf, gate and bake scripts       docs/    publish notes, these maps
```

## Where to change things

| You want to… | Go to |
| --- | --- |
| change rules, modes, undo, clocks or replay logic | `web/src/core/gameController.ts` |
| change how a move or capture plays out | `SceneEngine.animateMove` and the two cinematics in `web/src/scene/sceneEngine.ts`; per-effect files in `web/src/scene/` |
| change a figure's shape, weapon or hold | that army's builder (`templar.ts`, `robots.ts`, `monsters.ts`, `wizards.ts`) and `web/src/scene/anatomy/` |
| change a figure's colours or texture | `anatomy/grade*.ts`, `anatomy/*Surfaces.ts`, `armorSurface.ts`, `skinSurface.ts` |
| change walk, idle or run motion | `bindArmy` / `cycle` in `web/src/scene/armyRig.ts` |
| change attack clips | `web/src/scene/combatMotion.ts`, `summonClips.ts` |
| add or change a map | `web/src/scene/arena.ts` plus the overlay (`forest.ts`, `jungle.ts`, `battlefield.ts`, `environment.ts`) |
| add a setting | `GameSettings` in `ui/SettingsPanel.tsx`, the default and engine call in `ui/GameShell.tsx`, a setter on `SceneEngine` |
| change the HUD or the bottom bars | `ui/Hud.tsx`, `ui/ReplayBar.tsx`, `ui/medieval.css` |

## Commands

Run from `web/`:

```bash
npm run dev -- --host 127.0.0.1 --port 5186 --strictPort   # the dev port the team uses
npx tsc --noEmit -p tsconfig.app.json                       # type check (the root tsconfig checks nothing)
npx vitest run --testTimeout=60000                          # unit tests (about 170, ~80 s)
npm run lint
npm run build
```

- **Visual checks:** use `http://127.0.0.1:5186/?probe=1&review=1&cam=white&seed=x&quality=high`, which exposes `window.__kg` (`ready()`, `controller`, `__engine`, `combat()`). For a single figure, use `figure-lab.html?army=monsters&rank=q&clip=walk&t=0.3`.
- **Playwright:** point it at the bundled browser `%LOCALAPPDATA%/KingsGambit/Runtime/chrome.exe` instead of downloading one.

## Rules

1. **Line endings are stored byte-exact** (`.gitattributes` is `* -text`).
   - Files differ: some are CRLF, some LF, and a few are mixed (`ui/GameShell.tsx`, `ui/SettingsPanel.tsx`, `scene/eras.ts`).
   - Keep each file's endings as they are. Don't run `sed -i` or a formatter over a whole file.
   - Check before and after with `tr -cd '\r' < f | wc -c` against `tr -cd '\n' < f | wc -c`.
2. **Git needs** `git -c safe.directory='*' …`, because the checkout is owned by another Windows user. No git identity is configured on this machine. Don't change the git config.
3. **Commits:**
   - Commit only when the user asks.
   - Use Conventional Commits in English, imperative mood, with a summary of 72 characters or less (see `CONTRIBUTING.md`).
   - Never commit `before-after/` or `scripts/Videos - Shortcut.lnk`.
4. **Several agents work in this repo.**
   - Make small, focused edits to files you didn't write. Prefer new files for new features.
   - List every existing file you changed in your report.
   - Don't stop servers or windows you didn't start. The user's game window runs on 127.0.0.1:5187 (`web/tools/start-game.cjs`).
5. **Keep the architecture:**
   - `core/` stays free of three.js.
   - Every scene module disposes its GPU resources.
   - New effects are registered in `rehearseEffects` (`scene/effectRehearsal.ts`).
   - New settings default to the current behavior.
   - The invariants in BEHAVIOR_MAP §8 must hold.
6. **Before saying something is done:** run the type check, then the unit tests, and look at the change in the running game. Say plainly what you could not check.
7. **When you add or move a feature,** update the matching row in `docs/agents/FEATURE_MAP.md` or `BEHAVIOR_MAP.md` in the same change.
