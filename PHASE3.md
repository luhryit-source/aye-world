# Oyo Phase 3: royal compound and market (builds on Phase 2)

World id: `aye-world-3:d324790e4240681b` (Phase 2 was `aye-world-2:d2ed979a4f4e0f6e`). Only the collision hash changed; terrain, grass, animals, constants and all nodes are identical to Phase 2.

## Royal compound (Aafin), replaces the Phase 0 palace block
- Walled compound (x +-11.8, z -30 to -6): south gatehouse (4.2 walkable), rear gate to the north royal route (4.1), four corner towers.
- Entrance courtyard with a ceremonial way, two banner standards and two flanking reception pavilions.
- Throne hall: walled on all sides with open front and back doorways, so the interior is walkable (dais and throne block inside). Front veranda of six columns, stepped two-tier thatch roof, clerestory, gold finial.
- Rear quarters: two dwellings and a treasury tower with passages around them. Hall interior, rear court and courtyard are the spaces reserved for future interiors and NPC interactions.

## Market (east of the forecourt)
- Seven stalls (3 per side facing in, 1 at the north end) round an open trading court, with a central standard. Two storehouses at the north corners.
- Entrances: from the cross street on the south, and a west gap joined to the east lane.
- `OYO_SLOTS` lists stall anchors for future merchant NPCs and player businesses (not in the hash).

## Other edits
- East and west lanes moved out to x=13.8 / -14.3 so they clear the compound walls. Market entrance strips added.
- Collision platform list is now empty (the Phase 0 palace plinth is gone). `WORLD_VER` is `aye-world-3`. Uses no `rnd()`.

## Tests: `node tools/phase3-nav.mjs index.html` (57 checks, all pass)
Everything from Phase 2, plus: compound sealed when its two gates are closed; gate and doorway widths; tick-style walks spawn to S gate to avenue to palace gate to courtyard to hall to rear court to rear gate to north route, and cross street to market and out; stall counters solid. This caught a real pinch behind the treasury tower (fixed).
Cost vs Phase 2: +0 draw calls (no new materials), about +1,800 static triangles, colliders 285 to 321.

## Not verified here
No browser or GPU, so rendering and phone frame rate are unchecked. Look at it on device before merging.

## Apply (I cannot push from my environment)
    git checkout -b phase-3-oyo-palace-market   # from the Phase 2 branch
    git apply phase3.diff
    node tools/export-manifest.mjs > world-manifest.json   # id must be aye-world-3:d324790e4240681b
    node tools/verify-stage0.mjs
