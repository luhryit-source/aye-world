# Stage 3: shared multiplayer interior instances

World id unchanged: `aye-world-15:bcd184663f51dee1`. Protocol stays v1 (the new messages are additive).

## Server (new: `server/portals.mjs`, `server/spaces.mjs`; changed: hub, protocol, sessions, world, config, index)
- The server records every player's location: `'x'` (open world) or an instance key `propertyId|interiorId` with room-local coordinates. A new guest starts at the server spawn (default 4, 32, the game's own start).
- `pos {sp,x,z,yaw}` reports are checked for bounds and speed (14 m/s plus 2.5 m slack); a bad one gets `snap` back to the last accepted position. Reports tagged for a different space are ignored.
- `enter {id,portalId}` / `exit {id}` carry no coordinates. The server decides from its own record: known portal, fresh position (4 s), within the door radius plus 2.5 m, door open to this player (`checkAccess` seam), instance not full (24), 400 ms cooldown. It answers `enter_ok` / `exit_ok` / `portal_no`; spawn and return anchor come from `portals.json`.
- One instance per `(propertyId, interiorId)`: created by the first entrant, shared by everyone after, destroyed when the last member leaves. Dropped players keep their place for the reconnect grace period; `welcome.loc` tells a resuming client where it is (inside a building too).
- `peers` messages go only to members of the same instance and list only those members. Nothing is sent about the open world or other buildings.

## Client (`index.html` chunk 16p, `aye-net.js`)
- Online (after `welcome`): fast travel off, network door transport installed, position reports every ~125 ms (1 s heartbeat), server `loc` applied (reconnect restore, including re-building the room), `snap` handled, `peers` drawn as simple figures that exist only inside the matching building.
- Offline play is unchanged.

## Tests (75 total, all passing)
`npm test`: server 38 + client (in that count) + `tests/spaces.test.mjs` 14 (fast, real WebSockets), then `npm run test:world`: `tests/portals.test.mjs` 14 + `tests/portals-net.test.mjs` 9 (real game + real aye-net.js + real server + bot players).
Mutation-checked: skipping the door distance check, one instance per visitor, cross-instance peers, and leaking membership each make tests fail.

## Not done / known limits
- Exterior players do not see each other yet; only interior presence is synced.
- Instance state lives in memory (lost on server restart); persistence seams are Stage 6.
- The first position of a guest is trusted only relative to the server spawn; real identity arrives with accounts.
- `verify:stage0` was not re-run after this stage.
