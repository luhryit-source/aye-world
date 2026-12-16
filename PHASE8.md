# Phase 8: Oyo capital rebuilt as a planned city

World id: `aye-world-6:5a0d8f22a3a8c773`. This build is the Oyo city (approved) merged with the graphics edits from `index_1.html`.
Compared with `index_1.html` (`aye-world-5:34e85b2b8f907df1`) only the **collision** section hash changed (19 of 20 sections identical: terrain, grass, animals, constants and all 15 node sets), so the other five kingdoms are untouched.
`WORLD_VER` is bumped to `aye-world-6` because this world differs from both earlier `aye-world-5` builds. No `rnd()` calls were added or removed.
Not deployed, not merged. The layout is invented and Yoruba-inspired, not a historical reconstruction.

## District arrangement (x east, z south; flat ground at y 0.75)
- **One wall, four gates.** The inner oval wall and its four gatehouses were removed. The outer wall (66x72) is the only perimeter: gates N (0,-82), S (0,62), W/E (+-66, 3.5), corner towers every 5th vertex.
- **Streets.** Royal Avenue (8 wide, S gate to palace gate), Trade Street (8, W gate to E gate), north royal route (6, palace rear gate to N gate), rear lane behind the Aafin, side streets at x=+-27.5, ward lanes (3 wide), ring-lane fragments. Plaza at the crossing with the one solid pillar.
- **Aafin** (x +-24, z -56..-6, tallest structure): front gate, large front court (48x18) with administrative ranges, reception pavilions and standards; inner gate; throne court with the throne hall (existing design, shifted), council houses; rear court with attendants' compounds, treasury, rear quarters, rear gate. Guard posts at the inner and rear gates, NPC guards at the front gate.
- **Oja Oba market** (x +-26, z 9..37, facing the palace across the plaza): 48 permanent stalls in four rows with aisles. West half: food/produce and household goods; east half: cloth and pottery. Avenue left clear (spawn at (4,32) is in the open aisle). South plaza with well, tree and benches.
- **Craft quarter** (x 30..54, z -8..25): smithy, carving workshop, pottery with kiln, weaving with dye vats around a shared yard, two storehouses north of Trade Street. Joined to the market by Trade Street and the east side street.
- **Sacred quarter** (NW): existing Sango shrine court kept, plus a paved approach way, diviners' (Ifa) compound and priests' compound facing it. Far from the market, no lanterns on the approach.
- **Royal and general stables** (NE, x 31..52, z -30..-15): fenced yard, six-stall shelter, hay barn, handlers' house, trough, mounting block; lane along x=27.5 to the rear lane and N gate. Horses moved into the stalls and yard. Existing guard yard kept next to it.
- **Caravan inn** (SW, x -42..-32, z 25..36) on the west side street.
- **Granary and dye rows** kept at z=44, either side of the south plaza.
- **Residential wards** (13 street-fronted plots): west ward (three columns on a lane and the side street, Trade Street frontage), two north wards behind the Aafin, one south-east ward. Compounds open towards their lane in any direction (new `cmp2`), mixed with small houses and long houses.

## Modified files
`index.html` (P2, P3, P4 and P7 blocks edited, new P8 block; `WORLD_VER`; horse positions), `world-manifest.json` and `server/data/world-manifest.json` (identical, regenerated), new: `tools/phase8-check.mjs`, `tools/harness-chunked.mjs` (your updated harness), `phase8.diff` (against `index_1.html`), `PHASE8.md`, `oyo-before-after.png`.

## Graphics edits merged from `index_1.html`
Three-way merge, original `index.html` as base, no conflicts. Brought across unchanged: smoothed terrain (AYE-SMOOTH), new water shader, new sky and round sun (AYE-ST2), soft billboard clouds, PCF soft shadows and day/night hemisphere light, organic trees, bushes, rocks, palms, reeds, crops and baobabs (blobG, tkG, stalkG, baoG, rockG, frondG), round thatch roofs, bevelled boxes (`?aye_soft=off` still works). The new city code uses the same `box()` and `roof()` helpers, so it picks up the round roofs and bevels automatically. Terrain inside the walls stays flat at 0.75 after smoothing.

## Test results (headless)
| Check | Result |
|---|---|
| Repo suite `npm test` (server + client, with merged index and manifest) | 38/38 pass |
| Section hashes vs `index_1.html` | 19 of 20 identical, collision changed |
| Walkability at player radius .45 from spawn | 99.9% of open cells reachable; all four gates and every district reachable |
| Building-vs-building overlaps | 0 (65 wall/tower joints are intended) |
| Enclosed open pockets | 3 tiny (<=6 cells), alcoves inside workshop sheds |
| Draw calls for city boxes | 76 colour batches before and after (palette reused, no new materials) |
| Box/roof instances (index_1 -> merged) | 2590 -> 2649 |
| Estimated triangles in city meshes (bevels and round roofs included) | 181,924 -> 186,140 |
| City colliders / total AB | 196 -> 241 / 937 -> 834 |
| NPC avatars / banners / lanterns | 29 -> 33 / 13 -> 9 / 80 -> 51 |

## Before and after
See `oyo-before-after.png`. Before: two nested walls and eight gates, a small inner market, craft quarter, shrine and stables squeezed into the inner ring, two small markets, a randomly typed housing lattice. After: one wall, four gates, the districts above on a connected street network.

## Remaining limitations
- Nothing was rendered: look, roof proportions, night lighting and phone frame rate are unchecked on a real device.
- Housing is thin: 13 street-fronted plots. The institutions use most of the oval, so the old lattice held more buildings. More homes means shrinking the market, palace or guard yard, or a larger wall.
- The market and craft quarter have only a few NPCs; the avatar count is the main remaining per-frame cost.
- Compound gates are 2 wide (player radius .45).
- The old harness cannot load the chunked `index.html`; `tools/harness-chunked.mjs` adds the missing stubs.
- Deploying needs `index.html` and `server/data/world-manifest.json` together; the server refuses mismatched clients.
