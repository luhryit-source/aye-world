# Stage 2: player presence and movement

Players now see each other (stable `Guest-xxxx` label and look, smooth movement, fast travel). Builds on Stage 0/1 without changing them: `index.html`, the manifest, terrain, wildlife and visuals are byte-identical; offline play, `?aye_net=off` and presence-less servers behave as before. **Do not merge until the Railway checks below are confirmed.**

## Commits (review in this order)
1. **Docs and verification fix**: `verify-stage0`/`export-manifest` assumed a `tools/` layout, so the manifest-currency check was silently skipped (it now runs, passes, and fails when the manifest is missing); docs match the real layout. No behaviour change.
2. **Stage 2a server**: `server/presence.mjs` (area of interest, snapshots, movement sanity gate, validated fast travel), additive protocol v1 messages, `PRESENCE=off` kill switch.
3. **2a refinements** found while testing the real client: idle allowance hole closed, moving flag, fast-travel burst 8 / 1.5 s.
4. **Stage 2b client**: `aye-players.js`, additive hooks in `aye-net.js`, staging fix, end-to-end tests, `STAGE2.md`.

## Decisions implemented (as approved)
Sanity gate (speed, bounds, anchor-validated fast travel) · `Guest-xxxx` label from the player id · draw at most 24 nearest, **server never limits joins** · AOI 120 units, configurable · 120 ms interpolation with capped extrapolation · no shadows on remote avatars · reconnect/tab replacement leave exactly one avatar · map open/close handled.

## Test evidence
- `npm test`: 64 unit/integration + 13 end-to-end, all passing. The end-to-end tests run several instances of the **real game** with the real client modules against the real server over real WebSockets (walking, sprint/jump, six fast-travel jumps, map, real-client cheats, network loss, tab replacement, 40-player crowd, AOI, presence off/opt-out).
- `npm run verify:stage0`: all checks pass.
- Load (worst case, everyone in range and moving): 50 clients 16 KB/s each, 4% of a core; 200 clients 23.5 KB/s each, 20% of a core; 0 false corrections.

## Before merging: Railway
- **Required code fix (included):** `tools/stage-public.mjs` now stages `aye-players.js`. Without it production would 404 the module and Stage 2 would silently do nothing (a test now guards this).
- **Please confirm in the dashboard:** Settings → Build and Deploy has no custom Build/Start command overriding the defaults (`npm run build`, then `npm start`). No other Railway setting needs to change. Optional env vars are listed in `STAGE2.md`; `PRESENCE=off` is the instant kill switch.

## Known limitations (documented in STAGE2.md)
- The server has no terrain/collision, so it validates plausibility, not walkability. Joining is unrestricted (offline play continues while disconnected), so disconnect/reconnect is a visible teleport. Real authority = server-side terrain, a Stage 3 candidate.
- iPhone GPU cost is not covered by automated tests; check frame rate with a crowd on a real device.
