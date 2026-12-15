# Oyo Phase 2: walls, gates, streets and collision greybox

World id: `aye-world-2:d2ed979a4f4e0f6e` (was `aye-world-1:5987631bfa796f8a`).

## What changed
- Oval rampart (31 x 34 about the Oyo anchor), 72-sided, 4.4 high with a cap band and buttress piers. Collision is a chain of small squares along it.
- Four gatehouses: S (main), N (royal), W and E (trade). Each has a 6-wide passage, two stepped towers with thatch roofs, a lintel and gate posts. The lintel is visual only, so nothing blocks the passage.
- Streets: central avenue S gate to palace forecourt, E-W cross street with a plaza and pillar, north royal route, two main lanes, short branch lanes, and an inner ring lane. These are thin ground decals with no collision.
- Plots (ground plates only, no buildings): palace precinct, forecourt, market, west and north-east residential, shrine court, stables, craft quarter, two reserve plots.
- Removed: the Phase 0 44x44 compound wall, its four corner towers, its four huts and the ring of outlying huts. The palace block, platform and columns are unchanged.
- Dirt ground radius widened from 27 to 36 (colour only). Grass blades inside the rampart are zeroed.
- 9 acacia trees cleared (6 on the wall line, 3 in gate approaches). `acacia` nodes 220 -> 211.
- `WORLD_VER` bumped to `aye-world-2`.

## Unchanged (verified against your committed manifest)
terrain, grass, animals and constants hashes are identical, and so is every node kind except `acacia`. The Phase 0 hut ring still makes its original `rnd()` draws, so no later kingdom's scatter moved. Phase 2 uses no `rnd()`.

## Tests (tools/phase2-*.mjs, headless, THREE stubbed)
Run `node tools/phase2-nav.mjs index.html`.
- Baseline rebuilt from your upload plus Stage 0 edits reproduces `aye-world-1:5987631bfa796f8a` and your manifest byte for byte.
- Flood-fill from spawn (4,32) reaches the forecourt, plaza, market, shrine, stables, craft quarter, residential and reserve plots, and all gate outsides.
- Rampart seal test: with the four passages closed, no interior point is reachable (found and fixed a real leak at the W gate).
- Each gate: 5.05 walkable width, tick-style axis-separated walk-through from both sides at 5 lateral offsets.
- Street centrelines have no blocked samples (apart from the plaza pillar). Every plot sits inside the wall with a 2.5 margin.
- Cost vs baseline: +6 draw calls (new materials), about +2,100 static triangles, colliders 155 -> 285.

## Not verified here
No browser or GPU was available, so I did not look at the rendered scene or measure frame rate on a phone. Check on device before merging.

## To apply (I cannot push from my environment)
    git checkout -b phase-2-oyo-walls-gates
    git apply phase2.diff        # or replace index.html with the one provided
    node tools/export-manifest.mjs > world-manifest.json   # your own tool
    # its world id must equal aye-world-2:d2ed979a4f4e0f6e
    node tools/verify-stage0.mjs
Then replace the manifest wherever STAGE0.md says the server reads it, and check that `aye-net.js` and the server do not hard-code `aye-world-1`.
