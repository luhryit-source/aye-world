# Stage 2: universal building portal foundation

World id unchanged: `aye-world-15:bcd184663f51dee1`. Nothing here adds `rnd()` calls, permanent colliders or hashed data.

## What exists
- `server/data/portals.json` is the canonical definition file: 4 Oyo house portals, each with `portalId`, `propertyId`, `interiorId`, door position and normal, approach radius, return anchor and an `access.mode` seam; plus one interior per portal with local bounds, entry point and exit portal. The server reads this file in Stage 3.
- `index.html` chunk `16p` (between the bridge and `tick()`): definition validation (invalid data disables portals), door visuals that swing open on approach, approach prompt (E key, or a tappable pill on touch), entry and exit requests, return-anchor restoration with a free-ground search, fast travel locked inside, `window.AYE.portals` API. A compact copy of `portals.json` is embedded between the `AYE-PORTALS:DATA` markers; refresh it with `node tools/sync-portals.mjs`.
- Seams: `AYE.portals.setTransport()` (Stage 3 supplies the server transport), `registerProvider()` (Stage 4 supplies the real interior), `onChange()`, `state()` (reconnect), `AYE.frameHooks` (several per-frame hooks share the single `AYE.onFrame` slot).
- A request carries ids and a claimed position only. The reply decides where the player goes. The client rejects a spawn outside the room.

## Placeholder
`stub-room` is a bare 8x6 m room (floor, four solid walls, no roof, no furniture) built locally only while a player is inside, at a reserved flat stage in Kush (256, -272). It exists to exercise entry, exit and return. Stage 4 replaces it.

## Tests
`npm test`: 38 server/client tests plus 13 in `tests/portals.test.mjs` (`npm run test:world`, own 240 s timeout because loading the world headless takes about a minute).
