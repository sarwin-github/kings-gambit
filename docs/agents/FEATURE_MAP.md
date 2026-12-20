# Feature map

What the game does, and where each feature lives. Paths are relative to `web/src/` unless they start with `web/`, `server/` or `docs/`. Symbols are named so you can grep for them; line numbers are left out on purpose because they drift.

For what happens at runtime (move and capture order, timing, camera), read [BEHAVIOR_MAP.md](BEHAVIOR_MAP.md).

## Layers at a glance

```
ui/ (React overlay)  ──calls──▶  core/GameController  ◀──animator── scene/SceneEngine (three.js)
   ▲  useGameSnapshot              │ owns chess.js, clocks,          │ renders board, figures,
   └──────── snapshot ─────────────┘ modes, replay, undo             │ maps, battles, camera
                                   │                                 │
                     ai/ (Web Worker search)          net/ ──WebSocket── server/ (relay)
```

- **core/** holds the rules and the single source of truth. It never imports three.js.
- **scene/** subscribes to controller events and is registered as the controller's animator. The controller awaits each move's animation before continuing.
- **ui/** reads an immutable `GameSnapshot` through `ui/useGameSnapshot.ts` and calls controller and engine methods. There is no global store.

## Feature table

| Feature | Where it lives | Main symbols | Tests |
| --- | --- | --- | --- |
| Chess rules, game state | `core/gameController.ts`, `core/types.ts` | `GameController.start`, `tryMove`, `commit`, `getSnapshot`, `GameSnapshot`, `MoveEvent` | `test/terminalState.test.ts` |
| Game modes | `core/gameController.ts`, `ui/MainMenu.tsx`, `ui/GameShell.tsx` | `GameMode` = ai / hotseat / attract / demo / online; `startMatch` | — |
| Army picker / lineup | `core/armies.ts`, `ui/ArmyPicker.tsx` | `armies`, `initialLineup` (w: wizards, b: monsters), `PieceFactory.setArmies` | — |
| Computer opponent | `ai/engine.worker.ts`, `ai/aiClient.ts` | `SEARCH_LIMITS`, `pickEasyMove`, `AiClient.bestMove` | `ai/engine.test.ts` |
| Showcase (engine vs engine) | `core/gameController.ts`, `ui/Hud.tsx` (demo bar) | `setPaused`, `setDemoSpeed`, `setDemoAutoRematch`, `restartDemo`, `DEMO_REMATCH_DELAY_MS` | — |
| Showcase orbit toggle | `scene/sceneEngine.ts`, `ui/GameShell.tsx` | `setShowcaseOrbit`; key O; stored in `kings-gambit.showcase-orbit` | — |
| Attract mode (menu idle) | `ui/GameShell.tsx` | `ATTRACT_DELAY_MS` (30 s) | — |
| **Full-game replay** | `core/gameController.ts`, `ui/ReplayBar.tsx`, `ui/GameShell.tsx` | `startReplay`, `exitReplay`, `setReplayPlaying`, `setReplaySpeed`, `replayStepForward`, `replayStepBack`, `replaySeek`, `REPLAY_GAP_MS`, event `"jump"`; `SceneEngine.setPlaybackRate` | — |
| **Kill zoom** (camera 80% onto the attacker) | `scene/sceneEngine.ts`, `ui/SettingsPanel.tsx` | `setKillZoom`, `beginKillZoom`, `applyKillZoom`, `KILL_ZOOM`, `KILL_ZOOM_MIN`; setting `killZoom` (off by default) | — |
| Undo / resign / clocks | `core/gameController.ts` | `undo`, `resign`, `CLOCK_TICK_MS` | — |
| Move record ("chronicle"), PGN | `ui/MoveLedger.tsx`, `ui/GameOverModal.tsx` | key H | — |
| Victory card | `ui/GameOverModal.tsx` | `onRematch`, `onMenu`, `onReplay` | — |
| Settings panel | `ui/SettingsPanel.tsx`, `ui/GameShell.tsx` | `GameSettings` (table below) | — |
| Online play | `net/onlineClient.ts`, `net/onlineBridge.ts`, `net/protocol.ts`, `ui/OnlineLobby.tsx`, `server/index.js`, `server/room.js` | `resolveRelayUrl`, `OnlineBridge.submitMove`, `controller.applyRemoteMove` | `test/multiplayer.test.ts`, `server/e2e-multiplayer.mjs` |
| 3D figures (four armies) | `scene/armyFigures.ts` + builders + `scene/anatomy/` | `figure()`, `bindArmy()`, `PieceFactory`, `PieceView` | `scene/armyFigures.test.ts`, `scene/figureCache.test.ts` |
| Figure animation clips | `scene/armyRig.ts`, `scene/combatMotion.ts`, `scene/summonClips.ts` | `cycle`, `prowl`, `ape`, `servo`, `loose`, `combatClip` | `scene/combatMotion.test.ts`, `scene/summonClips.test.ts` |
| Battles (captures) | `scene/sceneEngine.ts`, `core/combatMachine.ts` and the effect files | `animateMove`, `playCaptureCinematic`, `playSpellCinematic`, `CaptureMachine`, `specForCapture` | `test/combatMachine.test.ts`, `test/combatScenarios.test.ts`, `test/beatBudget.test.ts`, the per-effect `*.test.ts` in `scene/` |
| Maps (arenas) | `scene/arena.ts`, `scene/environment.ts`, `scene/forest.ts`, `scene/jungle.ts`, `scene/battlefield.ts` | `ARENA_LOOKS`, `ARENA_ORDER`, `DEFAULT_ARENA`, `CastleHall`, `ForestOverlay`, `JungleOverlay`, `Battlefield` | — |
| Eras (period dressing) | `scene/eras.ts` | `ERAS`, `DEFAULT_ERA` = classic | — |
| Board | `scene/board.ts`, `scene/textures.ts` | `BoardView` | — |
| Rank badges, 2D tactical view | `scene/rankBadges.ts`, `scene/sceneEngine.ts` | `setRankBadges`, `setTacticalView`; key T | — |
| Camera presets, flip, cinema mode | `scene/sceneEngine.ts`, `ui/Hud.tsx`, `ui/GameShell.tsx` | `CAMERA_SHOTS`, `setCameraPreset`, `flipCamera`, `resetView`; keys F, C | — |
| Post-processing | `scene/postfx.ts` | `PostFX` (bloom, SSAO, depth of field, grade, SMAA) | — |
| Graphics presets, auto step-down | `scene/quality.ts`, `scene/sceneEngine.ts` | `QUALITY_SETTINGS`, `QUALITY_ORDER`, `detectQualityPreset`, `sampleFps`, `setUserQualityPin` | `scene/quality.test.ts` |
| Audio | `audio/audioManager.ts`, `assets/generated.ts` | singleton `audio`, `AUDIO_URLS`, `DEATH_CRY_URLS` | — |
| Debug / review URLs, probe | `scene/reviewState.ts`, `scene/sceneEngine.ts` | `readReviewState`, `installProbe` → `window.__kg` | — |
| Figure lab (single figure viewer) | `web/figure-lab.html`, `figureLab.ts`, `web/FIGURE-LAB-URLS.md` | URL params below | — |
| Desktop launcher | `web/tools/start-game.cjs`, `web/tools/private-game.cjs` | serves the built game on 127.0.0.1:5187 in a chromeless window | — |

## Settings

Defined in `ui/SettingsPanel.tsx` (`GameSettings`). Defaults and the engine wiring are in `ui/GameShell.tsx`.

| Field | Default | Saved in localStorage | Applied by |
| --- | --- | --- | --- |
| `quality` | `?quality=` or `detectQualityPreset()` | no | `engine.setQuality`; picking one pins it (`setUserQualityPin`) |
| `era` | `?era=` or `DEFAULT_ERA` (classic) | no | remounts the engine (the canvas is keyed on era) |
| `arena` | `?arena=` or the era's arena (classic → forest) | no | `engine.setArena` |
| `captureCinematics` | on | no | `setCaptureCinematics` |
| `killZoom` | **off** | `kings-gambit.kill-zoom` (`on`/`off`) | `setKillZoom` |
| `rotateBoard` | on | no | `setRotateBoard` (hotseat camera swing) |
| `rankBadges` | on | no | `setRankBadges` |
| `brightness` | 100 (60–160) | `kings-gambit.brightness` | `setBrightness(v / 100)` |
| `muted` | on | no | `audio.setMuted` |

Other saved keys: `kings-gambit.volume` (default 50), `kings-gambit.showcase-orbit`, `kg.online.name`, `kg.online.seat`.

## Armies and figures

Every figure is built in code (no model files for the four armies). One unit is one board square.

| Army | Builder files | Rank highlights | Surface and colour grading |
| --- | --- | --- | --- |
| `templars` | `scene/templar.ts`, `scene/templarArms.ts` | pawn: sword and kite shield; knight: war spear and curved shield; bishop: bow and quiver (`quiver.ts`); rook: hammer; queen: sword and candle, veil and gown (`anatomy/templarQueenShape`, `queenVeil`, `ladyBodice`, `ladySleeve`, `skirtFall`, `queenFinish`); king: sword and heater shield. Capes on pawn, knight and rook (`anatomy/knightCape`) | `armorSurface.ts`, `anatomy/templarSurfaces`, `anatomy/gradeTemplars` |
| `robots` | `scene/robots.ts`, `scene/robotWeapon.ts` | guns on every rank; pawn, bishop and queen hold them two-handed (`anatomy/supportGrip`); knight throws knives; chest core fire (`anatomy/coreFlame`) | `anatomy/machined`, `anatomy/hide` |
| `monsters` | `scene/monsters.ts`, `scene/surface.ts` | pawn: table flip; knight: spike call; bishop: vine call and spear hands (`handSpears.ts`); rook: boulder heave, ape gait; queen: horns and wings (`anatomy/monsterWings`); king: horns and wall call (`anatomy/monsterHorns`) | `skinSurface.ts`, `anatomy/monsterSurfaces`, `anatomy/gradeMonsters` |
| `wizards` | `scene/wizards.ts`, `scene/portraits.ts` (scanned heads, robes) | staff heads (`anatomy/staffHeads`); props per rank (`anatomy/handProps`): bishop fireball, rook pebbles, knight tome; queen gown and flowers (`anatomy/queenGown`, `queenFlowers`); king orbs, monocle, regalia (`anatomy/orbs`, `regalia.ts`) | `anatomy/wizardSurfaces`, `anatomy/gradeWizards`, `anatomy/wizardFinish` |

### `scene/anatomy/` by purpose

- **Grading and surfaces:** `gradeMonsters`, `gradeTemplars`, `gradeWizards`, `wizardFinish`, `queenFinish`, `monsterSurfaces`, `templarSurfaces`, `wizardSurfaces`, `machined`.
- **Baked shading:** `occlusion`, `edges`, `hide`.
- **Clothing:** `cloak`, `drape`, `robeHem`, `sleeves`, `knightCape`, `queenGown`, `queenVeil`, `ladyBodice`, `ladySleeve`, `skirtFall`, `loinStride`.
- **Hands, grips, held props:** `hands` (`buildHand`), `mount` (`placeHand`, `HOLDS`), `supportGrip`, `handProps`, `staffHeads`, `candle`, `orbs`.
- **Body shape:** `proportions`, `stretch`, `slim`, `torsoShape`, `templarQueenShape`, `feet`, `sdf`.
- **Army-specific parts:** `monsterHorns`, `monsterWings`, `queenFlowers`, `beard`, `coreFlame`.

### Animation clips

| Clip | Made by |
| --- | --- |
| `idle`, `walk`, `run` | `bindArmy` → `cycle()` in `scene/armyRig.ts`, sampling `scene/periodMotion.json`. Per-army motion: `prowl` (monsters), `ape` (monster rook), `servo` (robots), follow-through on elbows and wrists in `loose()` |
| `attack` | `combatClip` in `scene/combatMotion.ts`; monster knight, bishop and king in `scene/summonClips.ts`; otherwise `strikeMotion` in `scene/armyFigures.ts` |
| `death` | `scene/armyFigures.ts` |

## Maps

`scene/arena.ts`: `ARENA_ORDER = forest, jungle, dawn, frost, dusk`; `DEFAULT_ARENA = "forest"`.

| Id | Name | What changes |
| --- | --- | --- |
| `forest` | Wildwood (default) | `look.wilds`: `ForestOverlay` (`forest.ts`) shows; `CastleHall` hides its floor, colonnade and light shafts |
| `jungle` | Sun Temple | `look.flora`: `JungleOverlay` (`jungle.ts`) |
| `dawn` | Dawn Court | hall relit |
| `frost` | Frostfall | hall relit |
| `dusk` | Siege at Dusk | `look.siegeEngines`: `Battlefield.showSiege` |

Each era picks an arena in `scene/eras.ts`: classic → forest, rome → frost, sengoku → dusk, egypt → dawn.

## Keyboard

Handled in `ui/GameShell.tsx` (only while playing, ignored while typing or with modifier keys), plus `ui/Hud.tsx` and `ui/GameOverModal.tsx`.

| Key | Action |
| --- | --- |
| F | flip the camera |
| T | 2D tactical view |
| C | cinema mode (hide the interface) |
| H | move record |
| O | showcase orbit on/off (showcase only) |
| Space | pause showcase; play/pause a replay |
| ← / → | replay: previous / next move |
| Home / End | replay: opening / final move |
| Esc | leave the replay; close settings and menus; fold the victory card |

## URL parameters

Parsed in `scene/reviewState.ts` (plus `room` in `ui/GameShell.tsx`).

| Param | Effect |
| --- | --- |
| `probe=1` | installs `window.__kg` (see below) |
| `review=1` | skips the intro and menu into a hotseat board, clock frozen |
| `fen=` / `scenario=capture\|mate\|promote\|castle\|enpassant` | start position; a scenario may auto-play a move |
| `cam=white\|black\|top\|cinematic` | fix the camera to a named shot |
| `seed=` | seeded randomness |
| `quality=low\|medium\|high\|ultra` | preset, and pins it |
| `pinquality`, `nopost`, `freeze` | pin quality; plain render without post-processing; hold animation time at 0 for reproducible captures |
| `era=`, `arena=` | start era and map |
| `room=ABCDE` | open the online lobby for that room |

`window.__kg` members include `ready()`, `controller`, `__engine`, `combat()`, `setArena`, `setQuality`, `setCamera`, `cameraState`, `squareScreen`, `pickAt`, `perf`, `frameTimes`, `census`, `showcase`, `roster`.

Figure lab: `web/figure-lab.html?army=&rank=&side=w|b&clip=idle|walk|run|attack|death&t=0..1&yaw=&zoom=&f=&cx=`, and a parts view with `parts=hands|feet`.

## Commands

Run from `web/` unless noted.

| Task | Command |
| --- | --- |
| Dev server (the port the team uses) | `npm run dev -- --host 127.0.0.1 --port 5186 --strictPort` (or `web/start-dev.ps1`; plain `npm run dev` uses 8080 from `vite.config.ts`) |
| Type check | `npx tsc --noEmit -p tsconfig.app.json` (the root `tsconfig.json` checks nothing) |
| Unit tests | `npx vitest run` (add `--testTimeout=60000` on slow machines) |
| Browser tests | `npm run test:browser:run` |
| Lint | `npm run lint` |
| Build | `npm run build` (set `PUBLIC_BASE` for a sub-path) |
| Desktop window | `node tools/start-game.cjs` (5187; `--dev` uses 5186; `--check` opens no window) |
| Relay server | `cd server && npm install && npm start` (port 8787); the dev server proxies `/ws` and `/health` to it |
| Online end to end | `node server/e2e-multiplayer.mjs` |

## Tool folders

- `web/tools/s4-*`: performance, shadow, leak and late-shader diagnostics.
- `web/tools/s5-*`: QA journey matrix and battle timing diagnostics.
- `web/tools/s6-*`, `s6f-*`: publish gate checks.
- `web/tools/gate-*`, `web/gate-s3*.mjs`: era, asset and combat gates.
- `web/tools/bake-*.cjs`: offline bakes for motion, garments and portraits (`periodMotion.json`, `garments.json`, `portraits.json`).
- `web/scripts/tf_*`: one-shot patchers from earlier work; some hard-code paths from another machine. Don't rerun them blindly.
