# Dahomey Phase 5: outskirts, night lighting and ambient life

Branch: `dahomey-phase-5` (on top of merged `main`). World version `aye-world-10` (hash in `world-manifest_2.json`, regenerated with the game's own `AYE.world.manifestJSON()`; two independent loads are byte-identical).

## Terrain facts that shaped the design
Dahomey sits in a bowl: a flat plain about 195 units wide, with the lagoon to the west and hills or open water beyond. Land to the north ends at a coast about 190 units out, so the "Songhai" road runs north-east over the eastern hills and stops at a waystone. Terrain is part of the shared world hash, so no rivers were carved; the lagoon already provides the water.

## Outskirts
- 9 rural compounds in a northern hamlet row and a southern hamlet (reusing the Phase 4 compound designs), wells, shade trees, two ridged farm fields with stalk rows and field huts, footpaths.
- Lagoon fishing settlement on the west shore: 4 houses, 3 canoes, drying racks, net frame, jetty, fish stakes, reeds.
- Horse Gate paddock (plank fence with a gate, trough, shade shelter, hay, 3 horses).
- Caravan stop outside the East Gate (3 open shelters, hitching posts).
- Roads towards Songhai (north-east over the hills) and Benin (south-east), both on dry land and clear for horses, each ending at a waystone; a waystone toward Oyo near the East Gate.
- 34 rocks and 14 termite mounds on rough ground, never on sites or roads.
- All vegetation the original scatter had placed on these sites was removed; every other kingdom is unchanged.

## Night lighting and ambient life (feeds the game's own systems)
- 137 lanterns across gates, streets, palace, market, craft quarter, sacred precinct, stables, compounds, outskirts and waystones.
- 62 glowing windows and fires (windows glow at night, dark by day; kilns and the forge hearth).
- 29 smoke sources (kitchens, kilns, forge chimney, food stalls, fish-drying racks).
- 9 banners (palace poles, each gate roof, main gateway, ceremony shelter).
- 30 ambient people (guards, merchants, shoppers, craftspeople, a hammering smith, priest, fishers, farmers) and 13 static horses (8 stalls, yard, paddock).

## Not done
- Per-lantern shadows (the game uses six unshadowed point lights near the player); rivers; birds specific to Dahomey (the game's global fireflies already work around vegetation).

## Performance (headless counts, not a device measurement)
Visible meshes 4,564 -> 4,914 (+350): about 210 are the 30 people (7 parts each), the rest environment. Triangles +145,000 (about 1.8%). Needs a phone check.

## Tests
`cd test && npm install && node dahomey.test.js`: all earlier checks plus outskirts compounds and fishing houses reachable, paddock gate, both roads on dry land and clear at horse width, every site level, waystones, no stray colliders in the walls, and counts of lanterns, glows, smoke, banners, people and horses.
