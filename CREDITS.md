# Credits

Third-party assets used by King's Gambit. The in-game list is `web/src/ui/Credits.tsx` (main menu, "Credits"); keep both in step.

## Sounds

All CC0 (public domain): no credit is required, but the authors have our thanks. `web/tools/bake-creatures.mjs` slows, layers and levels them into `web/public/audio/creatures.mp3`, the dinosaur and monster voices. Every other attack sound is synthesised in `web/src/audio/sfx/`.

| Recording | Author | Source |
| --- | --- | --- |
| T-Rex Calls | CaveboyTup | https://opengameart.org/content/t-rex-calls |
| Small Dino Raspy Calls | CaveboyTup | https://opengameart.org/content/small-dino-raspy-calls |
| 80 CC0 creature SFX | rubberduck | https://opengameart.org/content/80-cc0-creature-sfx |
| 80 CC0 creature SFX #2 | rubberduck | https://opengameart.org/content/80-cc0-creture-sfx-2 |

## 3D models

All four are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The files in `web/public/models/dinosaurs/` are modified versions.

| Piece | Model | Author | Source | Changes |
| --- | --- | --- | --- | --- |
| Dinosaur king | Tyrannosaurus rex | AnimalAnimator.com (https://animalanimator.com) | https://sketchfab.com/3d-models/tyrannosaurus-rex-animated-3f39bdd3b5ee4e9494700c6addf51c23 | repacked as GLB, jaw rest pose closed, motion retargeted from the game's rig |
| Dinosaur queen | Carnotaurus | PAndras (@PusztaiAndras) | https://sketchfab.com/3d-models/carnotaurus-1e9631d0fa534b049b64e6e97f7d307b | specular/gloss converted to metal/rough, a jaw joint split from the head, motion retargeted |
| Dinosaur knight | Velociraptor | Tomas Ibar (https://sketchfab.com/tomasibar) | https://sketchfab.com/3d-models/velociraptor-b227da6c817043ab9a249dbbd127db67 | rigged to the game's skeleton, textures resized |
| Dinosaur rook | Triceratops dinosaur | wojciechmiedziocha | https://sketchfab.com/3d-models/triceratops-dinosaur-87527079bad44917ab1b98a456b46c7e | rigged to the game's rook skeleton |

Attribution lines as the authors ask for them:

- "Tyrannosaurus rex 3D model by AnimalAnimator.com (https://animalanimator.com), licensed under CC BY 4.0"
- "Carnotaurus" by PAndras (@PusztaiAndras), licensed under CC BY 4.0
- "Velociraptor" by Tomas Ibar, licensed under CC BY 4.0, modified (rigged, textures resized)
- "Triceratops dinosaur" by wojciechmiedziocha, licensed under CC BY 4.0, modified (rigged)
