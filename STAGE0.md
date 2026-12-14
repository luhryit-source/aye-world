# AYÉ — Stage 0 (multiplayer preparation)

No server, no remote players, no gameplay changes. Offline play is unchanged (verified, see below).

## Files
| File | Status |
|---|---|
| `public/index.html` | modified: +77 / −5 lines, every edit tagged `AYE-S0` |
| `stage0.diff` | the exact change; `patch -R public/index.html stage0.diff` restores the original byte-for-byte |
| `server/data/world-manifest.json` | generated (173 KB), world id `aye-world-1:5987631bfa796f8a` |
| `tools/harness.mjs` | headless runner (Node, no dependencies, THREE stubbed — no rendering) |
| `tools/export-manifest.mjs` | `node tools/export-manifest.mjs` regenerates the manifest |
| `tools/verify-stage0.mjs` | `node tools/verify-stage0.mjs` runs all checks (~1 min) |
| `tools/compare-manifest.mjs` | compares the committed manifest with one downloaded from a device |
| `tools/baseline/original-prototype.html` | your untouched upload, used as the regression baseline |

## Edits in `public/index.html`
| Line | What |
|---|---|
| 43 / 64 | `PURE-BEGIN` / `PURE-END` comments around the terrain math (no THREE/DOM) |
| 102–109 | `inst()` records, per item, its mesh and slot and placed x,z (`SLOTS`); grass excluded |
| 252 | `makeAvatar(opts)`; the player is built from it with default colours |
| 402 | one guarded line in `tick()`: `AYE.onFrame(dt,t)` — a no-op while `null` |
| 439–503 | the `AYE` bridge, just before the first `tick()` |

## Bridge (`window.AYE`)
`version`, `onFrame`, `player`, `animals`, `scene`, `camera`, `localAvatar`; `terrain` (`gh`, `ground`, `blocked`, `onRoad`, `regionOf`, anchors);
`time` (`get/set`, `dayLength` 420 s); `view`; `avatar` (`make`, `add`, `remove`, `pose`);
`nodes` (`kinds`, `count`, `id/parse`, `pos`, `setVisible`, `isVisible`, `showAll`); `world` (`hash`, `id`, `report`, `manifest`, `manifestJSON`, `exportManifest`); `debug`.
Node ids are `kind:index`, e.g. `acacia:0` (15 kinds, 8,968 nodes).

## World hash
`aye-world-1:<16 hex>`. Built from: world version string, the 151×151 height grid (as integer multiples of Q), grass positions, all colliders (AB/TR/PL), animal spawns, region anchors/day length, and every node position. All floats are rounded to 1/1000 first. Per-section hashes are kept so a mismatch says *where* it diverged.

## Checking a real device
1. Open `…/index.html?aye=hash`. A small panel shows the world id, section hashes and a float probe (raw `Math.sin/cos/hypot` values). Compare with the id above.
2. `?aye=export` adds a **Download manifest** button. Then `node tools/compare-manifest.mjs server/data/world-manifest.json downloaded.json`.

## Revert
`patch -R public/index.html stage0.diff`, or copy `tools/baseline/original-prototype.html` back.
