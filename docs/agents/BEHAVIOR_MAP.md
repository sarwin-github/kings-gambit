# Behavior map

What happens at runtime, in order, and which function does each step. Paths are relative to `web/src/`. "SE" means `scene/sceneEngine.ts`, "GC" means `core/gameController.ts`, "CM" means `core/combatMachine.ts`.

For where features live, read [FEATURE_MAP.md](FEATURE_MAP.md).

## 1. Boot

1. `ui/GameShell.tsx` creates `new SceneEngine(...)`, then calls `engine.load()` and `engine.playIntro()`. When ready, the shell enters the `menu` phase.
2. With `?review`, `?fen` or `?scenario`, the menu is skipped: `controller.start({ mode: "hotseat", fen })`. With `?room=`, the lobby opens, but only when `ONLINE_PLAY` (`net/onlineFeature.ts`) is true; it is false for now.
3. After 30 s idle on the menu, attract mode starts an engine-vs-engine game behind it. It doesn't start during review or online play.

## 2. Starting a match

`MainMenu` (tab: ai / hotseat / demo; the online tab shows only when `ONLINE_PLAY` is true) → `ArmyPicker` → `GameShell.startMatch`:

1. Shows "Mustering the armies…" while `engine.prepareArmies` builds the 12 figure templates (`PieceFactory.prepareArmies` → `templateFor` → `figure()`).
2. Calls `setArmies`, `setShowcase`, `setShowcaseOrbit` and `setCameraPreset`.
3. Calls `controller.start(...)` (GC): resets chess, clocks and any replay, emits `reset` (SE rebuilds the pieces), publishes a snapshot, checks for game end, starts the clock, and lets the engine move if it is its turn.

## 3. A move

```
click/drag ─▶ SE.commitMove ─▶ (promotion picker) ─▶ GC.tryMove ─▶ GC.commit
                                                         │
     online: moveSink → relay → "moved" → GC.applyRemoteMove ┘
GC.commit: chess.js applies the move → builds MoveEvent → emits "move"
         → await withWatchdog(animator(event), 12 s) → publish → checkEnd → engine's turn
```

- The animator is `SE.animateMove`. Because the controller awaits it, the AI never moves while a figure is still walking.
- chess.js has already applied the move before any animation runs. If the animation times out, the board state is still right.

### Quiet move (`SE.animateMove`)

1. The piece moves from `pieces` into `motion` so its mixer keeps ticking.
2. `glide`: turn to face, march on the walk/run clip with footstep sounds. Knights hand off to `leap`: a 0.14 s crouch (squash, forward lean) on the run clip pinned at its widest stride, a push-off, then about 0.82 s of flight on a parabola `0.5 + 0.1·distance` high, the ground discs hidden and the legs playing one slow bounding step (never running in the air), leaning forward off the ground and back before a square landing; `landOn` adds the squash and dust. A charge into a stand-off (`hurry > 1`) settles itself.
3. `landOn`: dust and a settle. Then turn home.
4. Castling: the rook gets its own `glide`. Promotion: the piece is disposed and the new one grows in.
5. Last-move highlights, check sound and shake. In hotseat with board rotation on, `swingCamera`.

### Capture (`SE.animateMove`)

1. `contacts.claim(moveId)`. If this move id was already claimed, the piece snaps to its square: no second strike, no second death.
2. If capture cinematics are on and the tactical view is off:
   - `specForCapture` (CM) → `new CaptureMachine(...)` becomes `this.beat`.
   - The beat budget is `spec.budget` (seconds) ÷ `min(1, playbackRate)`.
   - If kill zoom is on, `beginKillZoom(attacker, defender)`.
   - **Ranged or melee** is chosen by the army (`killsAtRange`):

     | Army | Ranged (`playSpellCinematic`) | Melee (`playCaptureCinematic`) |
     | --- | --- | --- |
     | wizards | every rank | — |
     | robots | every rank | — |
     | templars | bishop, knight | pawn, rook, queen, king |
     | monsters | knight, bishop, rook, king | pawn, queen |
     | no lineup (era sculpts) | queen, bishop (`RANGED_KINDS`) | the rest |

   - The beat runs inside `withWatchdog(beat, budget)`.
3. If cinematics are off or the tactical view is on: `glide` → `strikeImpact` → `crumble`.
4. `sendToTray(victim)`: removes it from `motion` and disposes it. **Captured figures don't stay on screen.**

**Melee, `playCaptureCinematic`:**
1. Field-of-view punch-in (`STRIKES[kind].zoom`).
2. The attacker walks to striking distance while the victim turns to face it. Then the threat, a wind-up pause, and for kings a pillar of light (`passSentence`).
3. The attack clip plays. The hit lands on the tween clock at the blade's impact time.
4. On the hit: `strikeImpact`, flash, burst, `detonate` (camera shake), slash, shockwave, hold, recover.
5. `slay` and the attacker's recovery run together. The FOV is restored.
6. `banish` and the attacker's final step onto the square run together.

**Ranged, `playSpellCinematic`:**
1. FOV punch, both figures face each other, threat, cast clip.
2. The charge-up (orb, wind-up), then the army and rank effect (table below), then `detonate`, `slay`, and the FOV is restored.
3. The victim is removed (via `banish`, with a direct `swallow` for the monster bishop against legacy victims). The attacker then walks the full distance to the square.

**Victim removal:**
- `slay`: hit reaction, blood, death cry, death clip (or a topple), dust.
- Animated fantasy victims use `lastStand` and `finishArmyDeath`. Robots and monsters fracture in their hit pose. Wizards kneel and are dragged down into a hellmouth that cracks open across the whole tile over 2.8 s (`WIZARD_DEATH`; other armies take 1.25 s) (`underworld` shader in `armyDeath.ts`, whose `flow` uniform keeps the fire moving at its own pace however long the drag lasts: cracks spread, the floor opens onto a shaft of black rock underlit by a lava sea, flames lick up the walls, embers rise, smoke rolls off the lip, then it seals). Fourteen clawed arms (`hellHands.ts`, one instanced draw, fingers curled in the vertex shader) come up out of the pit, each clamps onto one limb (head, arms, elbows, wrists, torso, hips, a knee; read from the figure's bones every frame) and they haul the body down hand over hand. Two teams take turns: one heaves while the other lets go, climbs and grabs again. `wizardPull` drops the body in five jolts, four short ones and a last yank under, and `wizardThrash` wrenches it side to side on each heave. Without the bones the hands close on a ring round the `Torso`. Templars kneel and fade. Effects use the simulation clock and release their resources on cancellation.
- Held props are renamed `<name>Release<n>` by the death clip (`lastStand`), so look them up by prefix, as `tomePoint` does.
- Legacy `banish`: king, queen and rook sink (`swallow`); the others are thrown and burn away (`hurl`).

### Checkmate finale (`SE.kingFinale`)

On a mating move with army lineups (not in tactical view), `animateMove` awaits `kingFinale` after the move itself:
1. The losing king and the checking piece (`GameController.checkingPieces`) turn to face each other. The king takes a hit and fights back with its army's royal attack (Templar blade lunge, monster spike walls, robot volley, wizard holy light). The checker staggers.
2. The checker then kills the king with its own capture beat: `playCaptureCinematic` or `playSpellCinematic` (chosen by `killsAtRange`, the same rule a capture uses), with `home` set to its own square so it walks back instead of onto the king's.
3. The beat is bounded by a 9 s watchdog (scaled by replay speed). If it fails or runs over, the king is finished with `crumble`.
4. `playEndCinematic` then skips its dolly, since the king is already slain. The controller's animation ceiling is 8 s longer for a mating move.

### Kill style per army and rank

| Army | Pawn | Knight | Bishop | Rook | Queen | King |
| --- | --- | --- | --- | --- | --- | --- |
| wizards | staff stomp + `throwFireball` | `lightningStrike` (`wizardLightning.ts`) | `meteorShower` | `rockfall` | `bloom` | `holyLight` |
| robots | `robotVolley` | `robotKnives` | `robotVolley` | `robotVolley` | `robotVolley` + `atomicCloud` | `robotVolley` |
| templars | melee | `throwSpear` | `flamingArrow` | melee | melee + venom (`venomDrip`, `poisonCut`, `toxicPool`) | melee + `fallingSword` |
| monsters | melee + `flippedSlab` | `fallingSpikes` | `rootVines` | `boulderThrow` | melee + `floorSpikes` (curved, grained horn talons from `queenHorns.ts`) | `spikeWalls` |

- `rockfall` (its rocks are the monster boulder's fieldstone, `fallingRock.ts`), `meteorShower` (each meteor is that boulder shape charred black with glowing lava cracks, `meteorRock` in `fallingRock.ts`), `bloom`, `holyLight`, `throwSpear`, `flamingArrow`, `fallingSword`, `flippedSlab` and the venom effects live in `scene/royalSpells.ts`. The others are in files of the same name in `scene/`.
- Robot kills also run `robotImpact` (`robotImpact.ts`). Monster melee kills add `spawnGroundWave` (`strikes.ts`).
- Shared effects: `effects.ts` (bursts, flash, dissolve, shake), `impactFx.ts` (`ImpactKit`: hit-stop and the telegraph), `captureBlood.ts`, `combatEffects.ts`, `groundDebris.ts`, `spells.ts`.

## 4. Clocks and timing

- **Frame loop (`SE.frame`):** `sim = delta × impact.clock(delta) × playbackRate`.
  - Tweens, effects, blood and figure animations run on `sim`, so they slow during hit-stop and follow the replay speed.
  - The camera, the hall and the screen shake run on real time (`delta`).
- **Hit-stop:** `ImpactKit.freeze` scales sim time by `FREEZE_SCALE` (0.035).
- **`wait()` in `scene/tween.ts`** is a plain `setTimeout`. It ignores both hit-stop and the replay speed. Use `tweens.to(...)` when timing must follow the simulation.
- **Phase windows:** `RANK_WINDOWS` (CM) lists arm, approach, startup, active, recovery and resolve per rank. Ranged ranks have no approach.
- **Budgets:** CM computes `total × 2 + (ranged ? 6.6 : 4)` seconds. It must clear the measured cost of a beat by 10% and stay under the controller's 12 s ceiling. `test/beatBudget.test.ts` enforces this.
- **Two watchdogs:**
  - the scene's beat watchdog (`withWatchdog`, never rejects);
  - the controller's `ANIMATION_WATCHDOG_MS = 12_000`, stretched for slow replays.
- **Cleanup when a beat is cut short:** the FOV is reset, the strike tilt cleared, and `crumble` runs if the victim isn't dead yet. The `finally` always does: kill zoom target → 0, `impact.release()`, `stopRumble()`, `beat.abort()`, `this.beat = null`.
- **Board rebuild mid-move:** `rebuildPieces` bumps `boardGeneration` and disposes `motion`. `animateMove` checks `stale()` and stops.

## 5. Camera

| Behavior | How |
| --- | --- |
| Presets | `CAMERA_SHOTS` (white, black, top, cinematic) via `setCameraPreset`; HUD camera menu |
| Flip | `flipCamera` → `orbitBy(π)`; key F |
| Hotseat swing | `swingCamera` after each move when `rotateBoard` is on |
| Tactical view | `setTacticalView`: overhead, flat counters; turns off the capture cinematic, kill zoom and the end dolly |
| Showcase orbit | auto-rotate when showcase + orbit on and idle for 3.2 s, or in attract mode |
| Capture punch-in | FOV tween in each cinematic; `detonate` adds `shake.punch`; shake is applied for the draw only |
| **Kill zoom** | `applyKillZoom` frames both fighters from their live positions, heights, lens and viewport. It holds the last shot during banishment and restores the orbit camera after each draw. |
| End of game | `playEndCinematic` on `gameover`: fanfare, then depth of field and a dolly to the losing king (not in tactical view) |
| Intro | `playIntro` / `skipIntro` |

## 6. Replay

1. `GC.startReplay()` is allowed when the game is over, has moves, isn't online and nothing is animating (`canReplay`).
2. It stops the AI and any showcase rematch timer, saves the finished game, then `seek(0)`.
3. `seek(ply)` rebuilds chess.js from the start position to `ply` and emits `"jump"`. SE handles `"jump"` by clearing kill zoom and the end cinematic, then `resync()` (clears blood, rebuilds pieces).
4. `runReplay` plays the next move every `REPLAY_GAP_MS / speed` (700 ms at 1×) through the normal `commit` path, so battles play in full. During a replay, `commit` skips the game-end check and the AI.
5. The shell sets `engine.setPlaybackRate(speed)`, so 0.5×–4× also slows or speeds the battles.
6. Stepping back and seeking wait for any battle on screen to end. Play/pause always works.
7. `exitReplay()` restores the finished game, emits `"jump"`, and the victory card returns.
8. Battles in a replay won't match the original frame for frame, because the effects use randomness. The moves are exact.

## 7. Online

Online play is switched off: `ONLINE_PLAY = false` in `net/onlineFeature.ts` hides the menu tab and the `?room=` link. The rest of this section describes the code as it stands, for when it is turned back on.

- `net/protocol.ts` defines the messages (`t` field).
  - Client to server: create, join, resume, move, resign, rematch, leave, ping.
  - Server to client: hello, seated, state, moved, over, peer, rematch-offer, clock, error, pong.
- The server is authoritative: it validates moves with chess.js and owns turns, clocks and the result.
- The client never applies a move optimistically. It sends the move and waits for the echoed `moved`.
- Seats are held by colour for a grace period using a reconnect token.
- The relay URL is `VITE_MULTIPLAYER_URL`, or same-origin `/ws`. Online play is off on `*.github.io`.

## 8. Invariants (don't break these)

1. `core/` never imports three.js.
2. The capture logic only ever reads the resolved `MoveEvent`, never animation state.
3. A capture deals its kill exactly once per move id (`contacts.claim`).
4. A beat never outlives its budget, and the scene watchdog stays under the controller's 12 s ceiling. `CaptureMachine.advance()` must not allocate.
5. An aborted capture must not apply damage afterwards.
6. A broken effect must never strand a figure: finish with `crumble`.
7. Figures mid-move live in `motion`, or their clips freeze. A rebuild must dispose `motion`.
8. Hit-stop freezes the simulation, not the camera or the hall.
9. Kill zoom (and shake) are draw-only. The orbit controls never see them.
10. Correct the lens from `baseFov`, never from `camera.fov`.
11. New effects must be added to `rehearseEffects` (`scene/effectRehearsal.ts`), which pre-compiles shaders. Otherwise the first use stalls for 0.3–1.9 s on Direct3D.
12. Every module disposes its GPU resources. Textures shared between figures must be tagged `__shared`, or `disposeOwnedTextures` frees them.

## 9. Figure build and clone gotchas

- **Pipeline:** `figure(army, side, rank)` builds parts → `bindArmy` skins them into one `SkinnedMesh` → post passes (portraits, regalia, staff heads, proportions) → `cachedStep` bakes (occlusion, edges, hide) → army grade → attack and death clips. Then `normalize()` scales it to `PIECE_HEIGHT[kind] × 1.2`.
- **Per board piece:** `PieceFactory.create` makes `SkeletonUtils.clone(template)`, then `new PieceView(...)`, which clones the materials.
- **What clones lose and share:**
  - **Geometry is shared** between clones. Never change it per piece.
  - **`onBeforeRender` is not copied** by the clone, so hooks set on a template only run on the template. Use a shared ticker, as `coreFlame` does.
  - **Materials are cloned**, so template `onBeforeCompile` patches are lost. Bake looks into vertex colours instead.
  - `userData` is JSON-copied.
- **Figure cache (`scene/figureCache.ts`):**
  - Only active in production builds. Dev, the figure lab and tests always rebuild.
  - The key includes a content hash, so source edits invalidate it.
  - A `cachedStep` may only write vertex attributes, bounds and matrices, and steps must keep their order.
- **Builder rules:**
  - `templarHand` goes between `handProps(true)` and `handProps(false)`.
  - Props with `userData.posed` skip the hand pivot.
- **Fix-it pointers:**
  - Stiff monster arms: `prowl` / `loose` in `scene/armyRig.ts`.
  - Hand poses: `anatomy/hands.ts` and `anatomy/mount.ts`.
  - Weapon holds: each army builder plus `anatomy/supportGrip.ts`.

## 10. Known gaps

- `server/protocolConstants.js` says a unit test checks it against `net/protocol.ts`; no such test exists.
- `handSpears` (monster bishop) is wired into the melee path, but the monster bishop always takes the ranged path, so it looks unreachable.
- `onBeforeRender` flicker in `anatomy/candle.ts` and `anatomy/staffHeads.ts` only runs on templates, not on board pieces.
- On the Low preset, `?probe=1&scenario=capture` still compiles about 8 shader programs during the first capture (136 → 144), causing a 1–1.5 s hitch on a built-in GPU. Some capture effect is missing from `rehearseEffects`.
- WebGL `powerPreference: "high-performance"` is ignored by Chrome on Windows laptops with two GPUs, so the game can land on the built-in chip. `ui/GpuTip.tsx` explains the Windows setting; the desktop launcher's bundled Chrome already runs on the dedicated GPU.
