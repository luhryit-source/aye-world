# Stage 5: doors, shutters, furniture and oil lamps

World id unchanged: `aye-world-16:2948b3f988e792df`. Protocol still v1 (additive: `act`, `act_ok`, `act_no`, `objs`).

## Data (`server/data/portals.json`, per interior `objects`, 37 per house)
4 doors (courtyard-facing rooms; shut by default, swing into their own room), 6 shuttered windows, beds x3, chairs, stools, tables, chests, shelves, 7 oil lamps. Server and client validators (identical, differential-tested) enforce: footprints inside rooms and not overlapping, 0.6 m clear around every doorway, door swings kept clear, stand-up points free for a full 0.45 m body, windows on outer walls away from doorways, lamps on a table or on a stand, and **closing every door can never lock a room off**.

## Server (`server/spaces.mjs`, hub, protocol, config)
Object state lives in the instance (starts from the plan, shared by everyone inside, gone when the building empties). `act {id,obj,a}`: open/close, sit/lie/sleep/stand, inspect, light/snuff, checked for: inside the building, object exists, action fits the type, reach (2.2 m, 1.8 m for seats), fresh position, 150 ms cooldown, one occupant per seat or bed, one seat at a time, a seated body cannot be moved or leave, a door is never shut on someone standing in it. Seat released when a player is dropped. `objs` goes only to members of that instance: full list on entry and on resume, then changes.

## Client (`index.html` portals chunk, `aye-net.js`)
- Windows are real holes in the plaster (the wall collider still spans them); shutters and door leaves swing; closed doors and chests are real colliders or lids; every furniture piece has one footprint collider.
- Oil lamps: clay lamp, flame mesh that flutters, a fixed pool of three point lights (added only while inside, so the open world pays nothing) given to the nearest lit lamps with a flicker; no lamp casts shadows (see below). Indoors the sun and sky are turned down to 38% / 50% so the lamps are the light; they fade back on leaving.
- E / tap prompt names the action: Open door, Close shutter, Sit, Lie down, Snuff lamp, Inspect, Stand up. `AYE.portals.act(id, action)` is the single hook for all of it (also `sleep`).
- Sit and lie reuse the game's own avatar limbs (legs forward, body flat on the mat), posed after the walk animation each frame; walking keys do nothing while seated.
- Offline play uses the same rules locally; a conformance test checks it gives the same answers as the server for a 17-step script.

## Decisions and limits
- Lamp lights cast no shadows: a point-light shadow is six extra renders per frame; I would rather see the frame rate on a phone first. The courtyard sun still casts shadows.
- Anything 0.4 m or lower is stepped over by the game's own collision, so stools are 0.5 m.
- Removed the stools I had put in the courtyard and sitting room: they cut walkways off (the reachability test found it).
- Not done: other players are drawn upright at their seat (no seated or lying figure for peers); the bed prompt offers Lie down only (Sleep is available through `act`); object state is not persisted past the instance.

## Tests (102 total, all passing)
`npm test`: 61 fast (server, client, spaces 23) then `npm run test:world`: portals 30 + portals-net 11. Mutation-checked: two on one seat, no reach check, shutting a door on a person, seats never released, closed doors without colliders, and sky never dimmed each make tests fail.
