# Stage 4: reference residential interior (Oyo compound house)

World id unchanged: `aye-world-15:bcd184663f51dee1`.

## What was built
- One complete plan, as data (`server/data/portals.json`, interiors `int:oyo:0001`..`0004`, all four Oyo houses use it): 16 x 12 m, 4.4 m ceiling (player is about 2.2 m, so exactly 2x), seven rooms tiling the footprint around a roofless courtyard (àgbàlá): entrance hall (ìloro), sitting room, two bedrooms, guest room, kitchen/store; ten open doorways (2.8 m high, 1.5 to 2.4 m wide) so every room has two routes; a shallow courtyard basin (impluvium) with a low solid rim; two roof posts in the sitting room.
- Oyo look from the game's own palette: red-ochre dado band to 1.1 m, lime-plaster upper walls, timber headers and rafters, thatch-brown ceilings, beaten-earth floors that differ by room.
- Builder (`index.html`, provider `room-set`, replaces the Stage 2 placeholder room): walls are derived from room edges with doorways cut; every wall, post and basin rim has a collider; everything without a collider (lintels, headers, rafters, ceilings) is out of reach (lowest point 2.55 m, player 2.2 m). The plan and the look live in the data, so another kingdom is a new JSON entry rather than new code.
- Validation (server and client, identical): rooms in bounds and not overlapping, doorways on real shared walls with a 0.3 m corner margin and 1.2 to 3.2 m width, every room reachable from the entry room, exit door on the entry room's outer wall, features inside their rooms.
- Exterior portal doors are now 2.6 m high and 1.5 m wide (were 2.1 m and 1.3 m) to suit a 2.2 m player.

## Not in this stage
Furniture, lamps and lighting, window openings, interior door leaves (Stage 5); other kingdoms (Stage 7). Lighting inside is still the sun and sky.

## Tests (80 total, all passing)
`npm test`: 52 fast server/client tests, then `npm run test:world`: `tests/portals.test.mjs` 19 and `tests/portals-net.test.mjs` 9. New in this stage: ceiling is at least 2x the player; headroom; collider set equals built solids; flood fill proves every free floor cell of every room is reachable on foot; every doorway passable at body width; walls, posts and basin rim solid; real-controls walks (hall to courtyard stops at the basin, courtyard to bedroom through a doorway, blind walks into walls never get through); validator differential on plan mutations. Mutation-checked: removing wall colliders and not cutting doorways each make tests fail.
