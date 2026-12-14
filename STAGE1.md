# AYÉ — Stage 1 (multiplayer server skeleton)

Node + `ws`. Hosts the client, issues anonymous guest sessions, keeps connections healthy, serves the shared clock for the day/night cycle, and refuses clients whose world differs. **No** avatars, movement sync, inventory, gathering or animal sync. Offline play is unchanged.

## Layout
| Path | |
|---|---|
| `server/index.mjs` | boot, HTTP+WS wiring, graceful shutdown |
| `server/config.mjs` | every tunable, from env vars (validated at start-up) |
| `server/http.mjs` | allow-listed static hosting (`public/` only), gzip/brotli, ETag, `/healthz` |
| `server/hub.mjs` | upgrade gate, handshake, heartbeat, validation, rate limits, cleanup |
| `server/sessions.mjs` | guest sessions, hashed tokens, reconnect grace |
| `server/protocol.mjs` · `ratelimit.mjs` · `ip.mjs` · `world.mjs` · `log.mjs` | schemas/close codes · token buckets · client IP · manifest+clock · logging |
| `public/aye-net.js` | client: connect, session, reconnect, clock sync, day/night slew → `AYE.net` |
| `public/index.html` | **+1 line** (`stage1.diff`): deferred `<script src="aye-net.js">` |
| `tests/` · `tools/loadtest.mjs` | 38 automated tests · load test |
Stage 0 files (`world-manifest.json`, `stage0.diff`, `tools/*`, baseline) are byte-identical to before.

## Run
```
npm ci
npm start                    # http://localhost:8080  (PORT=… HOST=…)
npm test                     # 38 tests, ~20 s
npm run verify:stage0        # Stage 0 regression suite (~1 min)
npm run loadtest -- 200 20   # 200 clients for 20 s
```
Needs Node ≥ 20 (tested on 22). Single dependency: `ws@8.18.3` (pinned).
On a phone: open `https://<host>/?aye=net` for a small panel (state, player id, RTT, clock offset, sky error). `?aye_net=off` forces pure offline mode; `?aye=hash` still works.

## Protocol v1 (JSON text frames, ≤ 4 KB)
- `hello {pv, worldVer, hash, session?{id,token}}` must be first (5 s).
- `welcome {pid, token?, resumed, serverTime, epoch, dayLen, todStart, tod, …}`; `token` only on creation.
- `ping {c}` → `pong {c, s}` (`s` = server ms). Client keeps the lowest-RTT of its last 8 samples.
- `reject {code}` + close: `world_mismatch` 4001, `protocol` 4002, `rate_limited` 4429, `server_full` 4503.
- Other closes: 4003 no hello, 4004 hello timeout, 4009 replaced by newer connection, 4400 repeated bad messages, 4429 flooding, 1003 binary, 1009 too big, 1001 shutdown.
- Time of day = `(todStart + ((serverTime − epoch) mod dayLen)/dayLen) mod 1`, a pure function of wall-clock time (epoch 2026-01-01Z), so restarts and multiple instances agree. The client snaps once, then slews (never backwards, ≤ 2× sun speed).

## Configuration (env)
| Var | Default | |
|---|---|---|
| `PORT` `HOST` | 8080 `0.0.0.0` | |
| `MAX_CONNECTIONS` | 200 | total sockets; beyond → HTTP 503 |
| `MAX_CONNECTIONS_PER_IP` | 20 | beyond → 429 (carrier NAT shares IPs; keep generous) |
| `GUESTS_PER_IP_PER_MIN` | 30 | new-guest creation limit |
| `MAX_SESSIONS` | 2000 | includes players in reconnect grace |
| `RECONNECT_GRACE_MS` | 120000 | how long a dropped player can resume |
| `SESSION_MAX_AGE_MS` | 86400000 | hard token lifetime |
| `HEARTBEAT_MS` | 20000 | ws ping interval; silent for one full interval → terminated |
| `MSG_RATE` `MSG_BURST` `BYTE_RATE` `BYTE_BURST` `STRIKE_LIMIT` | 20 / 40 / 8192 / 16384 / 10 | per connection |
| `TRUST_PROXY` | 0 | number of reverse-proxy hops (enables `X-Forwarded-For`) |
| `ALLOWED_ORIGINS` | (same host only) | extra WebSocket origins, comma-separated |
| `CSP` | `report` | `off` · `report` · `enforce` |
| `HSTS` · `TLS_CERT`/`TLS_KEY` · `LOG_LEVEL` · `DEV` | | `HSTS=1` after HTTPS works; direct TLS optional; `DEV=1` re-reads `public/` per request |

## Deployment requirements
1. **HTTPS/WSS is mandatory.** An https page can only open `wss://`, and iOS Safari effectively requires a secure context. Terminate TLS at a reverse proxy (or set `TLS_CERT`/`TLS_KEY`).
2. Proxy must forward WebSocket upgrades, preserve `Host` (the Origin check compares it), pass the client IP, and keep idle connections open longer than `HEARTBEAT_MS` (≥ 60 s).
3. Set `TRUST_PROXY=1` behind exactly one proxy, otherwise all players share the proxy's IP and its limits.
4. Host clock should be NTP-synced (all players' sky derives from it). Process supervisor (systemd/Docker/PM2) restarting on exit; raise `ulimit -n` ≥ 4096.
5. After any world change: bump `WORLD_VER` in `index.html`, run `node tools/export-manifest.mjs`, redeploy. The server enforces `server/data/world-manifest.json`, and warns at boot if `index.html`'s `WORLD_VER` differs.

Caddy (automatic HTTPS; WebSockets and client IP work out of the box):
```
game.example.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:8080
}
```
nginx location:
```
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;   # map $http_upgrade $connection_upgrade { default upgrade; '' close; }
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 75s;
}
```
systemd: `ExecStart=/usr/bin/node server/index.mjs`, `Environment=PORT=8080 TRUST_PROXY=1`, `Restart=always`, `LimitNOFILE=8192`.

## Revert
`patch -R public/index.html stage1.diff` and delete `server/` pieces; Stage 0 is untouched.
