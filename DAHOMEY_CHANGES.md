# Dahomey settlement: merged changes (Phases 2 to 4)

State of `main` after merging `dahomey-phase-2`, `-3` and `-4` (fast-forward, in order). World version `aye-world-6` -> `aye-world-9`; hash is in `world-manifest_2.json` (`worldId`).

## Files
- `index.html`: all Dahomey changes (every edit is marked `AYE-D2`, `AYE-D3` or `AYE-D4`).
- `world-manifest_2.json`: regenerated with the game's own `AYE.world.manifestJSON()`.
- `aye-server.js`: unchanged from your upload.
- `test/`: headless loader and test suite. `node dahomey.test.js` runs 100+ checks against the original files (git tag `baseline-uploaded`).
- `DAHOMEY_PHASE2.md`, `DAHOMEY_PHASE3.md`, `DAHOMEY_PHASE4.md`: per-phase detail.

## Built so far
Phase 2: chamfered earth wall, five gates, street network, courts, zone plots, thorn belt, collision.
Phase 3: royal palace precinct and central market (32 stalls).
Phase 4: 11 family compounds, craft quarter, sacred precinct and threshold shrines, stables.

## Not built yet (Phase 5)
Outskirts (rural compounds, farms, lagoon settlement, roads to other kingdoms), night lighting for Dahomey, and ambient life (smoke, banners, placeholders, animals). The game's lantern, smoke and banner systems exist and are used by Oyo; Dahomey has none yet.

## Unchanged and verified
Terrain, grass, constants, and every other kingdom's node lists and colliders are identical to the original. Only Dahomey's palm, crop and acacia lists, collision and 12 animals that spawned inside the walls differ.

## Before deploying
Nothing has been pushed or deployed. The manifest and `WORLD_VER` changed, so confirm your production hash verification expects the new manifest (that code was not in the files I received) before releasing to Railway.
