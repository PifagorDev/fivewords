# Architecture

<img src="flags/en.svg" width="18" height="12" alt=""> **English** <img src="flags/ru.svg" width="18" height="12" alt=""> [Русский](ARCHITECTURE.ru.md)

Date: 11.12.2026; updated 27.12.2026. Version: v1 (RU/EN) and the Dialogue mode (v2.0.0). This document describes how the service is built and where the trust boundaries are. Threat model — `docs/THREAT_MODEL.md`, installation — `docs/SELF_HOST.md`, privacy — `PRIVACY.md`.

## 1. Overview

```text
Sender's browser                             Recipient's browser
┌──────────────────────────┐               ┌──────────────────────────┐
│ UI: index.html, app.js   │               │ UI: same screens         │
│ crypto-worker.js         │               │ crypto-worker.js         │
│ libsodium (vendor)       │               │ libsodium (vendor)       │
│ Argon2id 64 MiB/3 → KDF  │               │ same words → same keys   │
│ XChaCha20-Poly1305       │               │ XChaCha20-Poly1305       │
└────────────┬─────────────┘               └────────────┬─────────────┘
             │ HTTPS                                      │ HTTPS
             └───────────────┬────────────────────────────┘
                             ▼
                    nginx (TLS, HSTS from the app)
                             │ 127.0.0.1:3000
                             ▼
                 Fastify 5 (server/app.js)
                 /api/v1/secrets…  + web/ and words/ static
                             │ 127.0.0.1:3306
                             ▼
                 MariaDB 11.4 (fivewords.secrets)
```

- TLS terminates at nginx; the app listens on localhost only.
- Static files and the word list are served by Fastify (`server/static.js`), not nginx: fewer differences between environments.
- The service worker caches the PWA shell but does **not** touch `/api/`.

## 2. Components

### 2.1 Browser

| File | Role |
| --- | --- |
| `web/index.html` | All screens and sheets; SVG icon sprite |
| `web/js/app.js` | Screen state, transitions, form handling, TTL, "Last sent" |
| `web/js/api.js` | `fetch` to `/api/v1`, error handling without leaking details |
| `web/js/crypto-worker.js` | Web Worker: Argon2id, KDF, encryption and decryption; prepared-key cache; room operations (`room-create`, `room-join`, `room-seal`, `room-open`, `room-wipe`) |
| `web/js/worker-client.js` | Messaging with the worker, timeouts and errors |
| `web/js/room.js` | Dialogue room flows: creating and joining by words, the long-poll loop with `AbortController`, statuses, timer, closing, return to the room |
| `web/js/room-crypto.js` | Room cryptography: KDF subkeys 3/4/5/6, per-message keys, AD `FWROOM01`, frame v2, `RoomCryptoError` |
| `web/js/slots.js` | Shared five word slots for the note and the room join: paste spreading, word list check, Backspace |
| `web/js/storage.js` | `localStorage`: address, revoke token, `expiresAt`; room session `fivewords-room-v1` (address, token, role, expiry and, for a full room only, the room key until the end of its hour); words and text are not stored |
| `web/js/device-check.js` | Critical feature check and tiny WASM; "not supported" / "not enough memory" screens |
| `web/js/sheet.js`, `about-sheet.js`, `donate-sheet.js` | Shared sheet: focus trap, Esc, `inert`, focus restore |
| `web/js/clipboard.js`, `toast.js` | Clipboard with fallback and unobtrusive messages |
| `web/js/protocol.js` | Shared protocol constants for browser and server (notes and `ROOM_*` for the room) |
| `web/sw.js`, `web/manifest.webmanifest` | PWA: shell cache, cache version, installation |

Cryptography runs only in the browser. The server never sees the words or the master key, the address is not tied to the text in the clear, and the server cannot decrypt the blob.

### 2.2 Server

| Module | Role |
| --- | --- |
| `server/main.js` | Entry point: `.env`, config, DB pool, app assembly, graceful shutdown |
| `server/app.js` | Fastify: strict CSP, security headers, `Cache-Control: no-store` for the API, request logs off, 8 KB body limit, strict JSON types (no Ajv type coercion), generic errors for router and HTTP-parser errors |
| `server/config.js` | Env validation: `HOST`/`PORT` (default `127.0.0.1:3000`), `APP_LANG=ru\|en` (default interface language), `SERVER_SECRET` exactly 43 base64url chars, `DB_HOST`/`DB_PORT`/`DB_NAME`/`DB_USER`/`DB_PASSWORD`, `DB_POOL_SIZE` (1..100, default 10), `MAX_SECRETS` (1..10 000 000, default 50 000), `MAX_ROOMS` (1..100000, default 5000), `MAX_ROOM_WAITERS` (1..100000, default 300), `TRUST_PROXY` (false, true or a list of trusted proxy subnets) |
| `server/client-ip.js` | Client IP key for limits: IPv4 as is, IPv6 grouped by the /64 prefix, IPv4-mapped IPv6 as IPv4 (rate limits, room cap, wait caps) |
| `server/db.js` | `mysql2` pool, parameters from env |
| `server/secret-store.js` | Create, one-time open, status, delete; transactions and `SELECT … FOR UPDATE` |
| `server/fake-blob.js` | Deterministic fake blob for missing and already-read addresses |
| `server/room-registry.js` | Dialogue rooms in RAM: state machine, one blob, turns, events by snapshot diff, long-poll, presence grace, `MAX_ROOMS` with eviction of the oldest room without waiters, per-IP cap (/64 for IPv6), ghost reaper, wait caps (per IP and `MAX_ROOM_WAITERS`), sweep |
| `server/rate-limit.js` | Per-IP (IPv6 by /64) and per-operation token bucket with LRU pruning: create 10/min, open 30/min, status/delete 60/min, `room_*` kinds |
| `server/routes/secrets.js` | Schema validation and `/api/v1/secrets` routes |
| `server/routes/rooms.js` | Schema validation and `/api/v1/rooms` routes |
| `server/static.js` | Serving `web/` and `words/{ru,en}.txt`, path traversal protection, MIME and `Cache-Control` |

Key API responses:

- `POST /api/v1/secrets` → `201 {expiresAt}`, `409` when the address is taken, `429`, `503` at the record limit;
- `POST /api/v1/secrets/:address/open` → always `200` and exactly 4137 bytes (real or fake blob);
- `POST /api/v1/secrets/:address/status` → `{state, expiresAt, serverTime}` for the right token; for a wrong one — only `{state:"gone"}`;
- `POST /api/v1/secrets/:address/delete` → always `204`.

### 2.3 Database

Table `fivewords.secrets` (`deploy/schema.sql`):

| Column | Type | Meaning |
| --- | --- | --- |
| `address` | `BINARY(32)` PK | Address derived from the words |
| `blob` | `VARBINARY(4200)` | 4137-byte ciphertext; `NULL` after a read |
| `revoke_hash` | `BINARY(32)` | SHA-256 of the revoke token; the token itself is not stored |
| `created_at`, `expires_at` | `DATETIME` | Lifetime |
| `read_at` | `DATETIME NULL` | When it was read |
| `deleted_at` | `DATETIME NULL` | Tombstone after the sender deletes it |

- Cleanup: `EVENT secrets_cleanup` removes expired rows every minute in batches of 5000; requires `event_scheduler=ON`.
- App privileges: only `SELECT, INSERT, UPDATE, DELETE` on `fivewords.secrets` (`deploy/grants.sql`); DDL — root only during installation.
- A read record stays as a tombstone until `expires_at`: the "Read" status does not become "not found" after deletion.

### 2.4 Deployment

- nginx: TLS, HTTP→HTTPS, `X-Forwarded-For` is rewritten, `access_log off`, error log to journald at crit level.
- systemd: user `fivewords` without a shell, `ProtectSystem=strict`, `PrivateTmp`, `LimitCORE=0`; secrets — `/etc/fivewords/fivewords.env` (`root:root 0600`).
- MariaDB listens on `127.0.0.1`; provider snapshots and automatic backups are not disabled by the installation — that is the operator's responsibility (warning — `docs/SELF_HOST.md`).
- The app writes nothing to its files; static files and word lists are read from `/opt/fivewords`.

## 3. Data flows

### 3.1 Creating a secret

1. The client loads the word list of the chosen language (`/words/ru.txt` or `/words/en.txt`, 7776 words) and picks five indices without repetition; the phrase is the words separated by single spaces.
2. Argon2id (64 MiB, 3 passes, fixed salt — the first 16 bytes of SHA-256 of `secret-chest/v1/salt`) derives the master key. The salt string is a historical name from the project's original working title Secret Chest («Тайный сундук»); it is a protocol constant and must not change — previously sealed secrets would stop decrypting.
3. From the master key, `crypto_kdf_derive_from_key` (context `SCHEST01`) derives the address (subkey 1, 32 bytes) and the encryption key (subkey 2).
4. UTF-8 text (≤ 4000 bytes) is packed into a 4096-byte frame: version, length, text, zeros.
5. A random 24-byte nonce; additional data — `SCHEST1` + address; XChaCha20-Poly1305 produces a blob of exactly 4137 bytes (1 + 24 + 4096 + 16).
6. The client generates a revoke token (32 random bytes), computes SHA-256 and sends `{address, blob, ttl, revokeHash}`.
7. The server replies `201 {expiresAt}`; `409` means the address is taken, `429` — rate limited, `503` — record limit.
8. The client stores the address, token and `expiresAt` in `localStorage`; the words are shown once and are not stored.

On a network error during creation the client checks `status` with the token first, so an already created secret is not lost.

### 3.2 Reading a secret

1. The recipient types five words; the client builds the same phrase and derives the address and key (Argon2id + KDF).
2. `POST /secrets/:address/open` in a `SELECT … FOR UPDATE` transaction:
   - the record exists, is unread, not deleted and not expired → the server returns the blob, sets `read_at`, erases `blob`;
   - otherwise → a deterministic fake blob of the same 4137 bytes.
3. The client decrypts; on success it clears the word slots and shows the text, on failure — "Not found" without revealing why.
4. The read message disappears from the server; opening it again gives "Not found".

### 3.3 Status and deletion

- **status**: the server hashes the supplied token and compares it with `revoke_hash`. Right token → `state` (`active`, `read`, `gone`), `expiresAt` and server time; wrong token → only `{state:"gone"}`.
- **delete**: with the right token erases the blob and sets `deleted_at`; the response is always `204`.
- Deleting after a read does not turn the "Read" status into "not found".

### 3.4 Expiry and cleanup

- `expires_at` is checked on every open/status/delete; an expired record is never served.
- `EVENT` removes expired rows once a minute; until then they remain tombstones and reveal no content.
- "Expired" on the client is computed from the server time in `status`, so a reload or clock skew does not break the flow.

## 4. Trust boundaries

| Where | What lives there | Who can see it |
| --- | --- | --- |
| Browser | Plaintext, words, master key, address, token; `localStorage` — address/token/expiry only | The user and their device |
| Network | TLS traffic | The provider sees that a connection happened; the content is protected by TLS |
| Application server | Address, blob, token hash, metadata, IP in RAM for rate limits | Server operator |
| MariaDB | Same as the server, plus transaction logs | Server operator |
| Server RAM (rooms) | Room address, token hashes, presence and timings, the current blob; nothing is written to disk or to MariaDB | Server operator (RAM only; vanishes on restart) |
| nginx | TLS, routing; access logs off | Operator sees crit errors only |

The server **does not see**: plaintext, the words, the master key, the encryption key or the revoke token. It sees the address (not tied to the text), the size (always 4137), the expiry, the fact of reading and the operation times.

A self-host operator controls the code and metadata, but without the words cannot decrypt the blob; the words are exchanged outside the server. Code substitution by the operator is outside the threat model: the user trusts the instance they visited.

## 5. Security properties in the architecture

| Property | How it is ensured |
| --- | --- |
| One-time reading | `SELECT … FOR UPDATE` transaction; `read_at` and clearing `blob` in the same transaction |
| Missing and read are indistinguishable | 4137-byte fake blob: HMAC-SHA256(`SERVER_SECRET`, address) as the ChaCha20 key, first byte — version |
| Constant size | 4096 frame + 24 nonce + 16 tag + 1 version = 4137 bytes for any text |
| Secrets never reach the server disk | No Fastify request logs, `access_log off`, crit error log in journald; the DB holds only ciphertext and metadata |
| Brute-force resistance | 7776^5 ≈ 64.6 bits, Argon2id 64 MiB/3, rate limits 30 opens/min per IP |
| XSS and third-party request protection | Strict CSP without inline, `'wasm-unsafe-eval'` for WASM only, local fonts, no CDN or analytics |
| Blob integrity | AEAD with AD = `SCHEST1` + address: swapping the address or the blob breaks decryption |
| Revocation | 32-byte token; the server stores only its SHA-256; the right token is required for status/delete |
| Load limiting | Token bucket per IP and operation; `MAX_SECRETS` and `503` + `Retry-After`; body ≤ 8 KB |

## 6. v1 limitations

- Text up to 4000 bytes UTF-8; the blob is always 4137 bytes; files are not supported.
- Lifetimes: 1 hour, 24 hours, 7 days; the default is 24 hours.
- Up to 50 000 live records by default; about 210 MB of data; VPS from 2 GB RAM.
- One instance serves both languages: Russian and English lists of 7776 words each; the word language follows the interface language, and the recipient detects it by alphabet.
- No accounts, message history, per-message links or word recovery.
- Support: iOS 16+, Android 10+ (3 GB+ recommended), modern Chrome/Edge/Firefox; iPhone 7 / iOS 15 are out of support.
- Words and text do not survive clearing the tab or the device: pass them on or save them before closing.

## 7. Operations and capacity

- The only health check is `GET /` and a successful API call; there is no metrics page and none is planned (do not expose metadata).
- Logs: the app does not log requests; nginx does not write access logs; errors — crit only and only to memory/journald.
- Capacity: 50 000 records ≈ 210 MB; 200 000 ≈ 900 MB–1 GB and 4 GB RAM — unrealistic on a 1 GB VPS.
- Updating: stop the service, `npm ci --omit=dev`, apply `schema.sql` when it changed, start; details — `docs/SELF_HOST.md`.
- Backups and provider snapshots are left alone by the installation: disk copies may keep ciphertext and metadata longer than the lifetime. Operators are advised to disable them or account for the risk — warning in `docs/SELF_HOST.md`, `PRIVACY.md`, `docs/THREAT_MODEL.md` (R15).

## 8. What changed: one bilingual site (v1.0)

- Added `words/en.txt` (7776 English words, approved by the project author on 13.12.2026 as v1 after a personal review; no independent native-speaker proofreading — a deliberate exception), `locales/ru.json` + `locales/en.json`, `web/js/i18n.js` and the RU/EN switcher; the service worker caches the locales; the word language follows the interface language. `APP_LANG` (ru|en) is the default interface language: the server passes it in the HTML as `data-default-lang`, and the client picks the saved choice → browser language (ru/en) → `APP_LANG` → English.
- One site and one domain: RU and EN inside; the language choice is remembered in `localStorage`; no GeoIP.
- The word language automatically matches the interface language (no separate selector); the recipient types the words, the client detects the list by alphabet (Cyrillic/Latin), mixed input gives a clear error; API, DB, cryptography and sizes are unchanged.
- The `install.sh` installer installs both languages in one command; `--lang` is replaced by `--default-lang`.
- The RU/EN switcher is available in the header at any time.

## 9. Dialogue room (v2.0.0)

**Storage.** A room lives only in the memory of the Fastify process (`server/room-registry.js`, a `Map` keyed by the 32-byte room address); MariaDB, its schema and grants are not involved, and a service restart or update ends active rooms. The limit is `MAX_ROOMS` (default 5000): when the pool is full the registry evicts the oldest room without active waiters and answers `503` only if every room has one; the soft cap is 20 rooms per IP. IP keys (`server/client-ip.js`) group IPv6 addresses by the /64 prefix, and an IPv4-mapped IPv6 address counts as IPv4. A sweep runs every 30 seconds and closes expired rooms and ghosts — a room without a single message (`waiting`, or `ready` with `seq = 0`) and without waiters — after 10 minutes.

**State machine.** `waiting` → `ready` → `holding` → `ready`… The server keeps at most one encrypted blob: `POST /rooms/:address/fetch` hands it to the recipient, deletes it, marks it delivered and passes the turn in one step, so there is no deadlock — the turn moves on `fetch` even if the recipient then closes the tab. `ack` marks the message read (idempotent): a well-formed request always answers `204` — `seq` outside `1…4294967295` is `400 invalid_request`, and a `seq` that does not match the pending message is a silent no-op (a repeated or late `ack` never changes state). `fetch` is atomic: if the response is lost after the server has processed it, the blob is already gone and the turn is passed — the recipient will not see that message, and the sender stays at «Delivered»; `ack` is retried by the client up to four times and repeated on the next snapshot if the message was shown but not yet marked read (a lost `ack` with the tab closed before the next snapshot leaves the sender at «Delivered»). Either participant may close the room (`close`, always `204`); the other receives `room_closed`. Closing discards a pending blob that the recipient has not fetched yet: the other side receives `room_closed` without the message (the server holds at most one blob, and closing means ending the dialogue now). The lifetime is exactly one hour (`ROOM_TTL_HOURS = 1`). A `wait` that is active at the moment of closing receives `{state:"gone", closed, events:["room_closed"]}` (or `room_expired`), while any later `wait` or `status` for the same token answers only `{state:"gone"}`: the room is deleted on close, and the reason is not stored after that.

**Cryptography.** The same Argon2id (64 MiB, 3) → `crypto_kdf_derive_from_key` (`SCHEST01`) chain; KDF subkeys: 3 — room address (32 bytes), 4/5 — key bases of the two directions, 6 — proof of knowing the words. Every message key is derived on the fly: `subkey_id = (base << 32) + seq`, where `base` is 4 or 5 and `seq` is the turn number. The server stores `SHA-256(proof)` at creation and compares it in constant time at `join`, so without the words one cannot enter the room even knowing the address. Associated data is `FWROOM01` (8 bytes) + address (32) + direction (1) + seq (4, big-endian); swapping, reordering, reflecting or replaying blobs breaks decryption. The message frame is v2: `[0x02][kind][length uint16 BE][text]`, where `kind` is 0 (text) or 1 (code) and is encrypted inside; 4 + 4000 = 4004 ≤ 4096, the blob is still 4137 bytes.

**Sessions and reload.** Creator and guest receive random 32-byte tokens in request bodies; the server keeps only their SHA-256. `localStorage` holds the session `fivewords-room-v1` with the room address, token, role and expiry; the words are never stored. As soon as the room is full (the guest has joined), the same entry also keeps the room key — the 32-byte `master` in base64url — only for this room and only until the end of its hour; it is deleted when the room is closed or expires, when `status` reports `gone`, and with the "Forget room" button (while the creator is still waiting for the guest, no key is stored: the words are shown once). The master lives in the worker memory and is wiped on leaving, closing or expiry. A return to the room imports the stored key into the worker (`room-restore`) and `status` by token restores the participant's slot, so the words are not needed again; a stored session without a key, an expired one or a `gone` answer is dropped quietly. The words are a one-time invitation: after the guest's `join` the server rejects any further `join` for the room. One device keeps one room: the `fivewords-room-v1` record is single, so entering another room replaces it (the previous room is then lost on this device: the words are a one-time invitation, and after the guest's `join` the server rejects any further `join`).

**Long-poll and presence.** `POST /rooms/:address/wait` holds up to 25 seconds (inside the existing nginx `proxy_read_timeout 30s`) and returns a full snapshot and events (`peer_joined`, `peer_left`, `message_waiting`, `message_delivered`, `message_read`, `room_closed`, `room_expired`); a `204` timeout is followed by a `status` check, so an event between two long-polls is not lost. The registry also remembers the last snapshot known to each participant (`sent`): on the next `wait` events that happened while the participant was not waiting are returned at once (for example, `message_delivered` and `message_read` if the recipient fetched and acknowledged the message between two long-polls), and a guest receives a message sent before their first `wait`. Presence is a boolean with a grace window of about 35 seconds (`PRESENCE_GRACE_MS`); notifications happen only when the status changes (otherwise every new `wait` would wake the peer's `wait` in a loop), and a dropped connection sends `peer_left` at once. Simultaneous waits are capped: 16 per IP (/64 for IPv6) and `MAX_ROOM_WAITERS` (default 300) in total; above them `wait` answers `429` with `Retry-After: 3` and the client backs off. The snapshot contains no blob and no message kind. One tab per role leads the wait: the page takes an exclusive Web Locks lock (`fivewords-room-lock-v1:<address>:<role>`), a second tab of the same browser with the same role shows the «Комната открыта в другой вкладке» / "The room is open in another tab" screen (`#v-room-busy`) without sending any long-poll, and it takes over automatically when the first tab is closed (the browser releases the lock). If a `wait` is replaced by a newer wait of the same participant anyway (a browser without Web Locks), the registry marks the replaced response `replaced: true` and the client pauses 3–4 seconds before the next `wait` (no ping-pong: previously two tabs produced ~120 requests in 1.5 s and hit the `room_wait` limit).

**API.** `POST /api/v1/rooms` (`{address, verifierHash}` → `201 {token, expiresAt, serverTime}`; `409`, `503`), `/join` (`{proof}`), `/status` (`{token}`), `/wait`, `/send` (`{token, blob}` → `409` on a wrong turn), `/fetch` (4137-byte octets or `204`), `/ack`, `/close`. Strict schemas without type coercion (a one-element array or a string instead of an integer is `400 invalid_request`), canonical base64url, `Cache-Control: no-store`, generic errors; rate limits `room_create` 10/min, `room_join` 30/min, `room_status` 60/min, `room_wait` 120/min, `room_send` 30/min, `room_fetch`/`room_ack`/`room_close` 60/min.

**Load.** A room in RAM is about 0.5–1 KB; a blob adds 4.2 KB only while it sits on the server; a waiting request is about 0.5–1 KB plus a socket. 5000 rooms ≈ 5–10 MB (≤ ~30 MB with blobs); rooms make no database queries. In idle a waiting client sends about 2.4 requests per minute (≈ 40 req/s for 1000 waiting clients). The narrowest place is nginx `worker_connections 768`: a proxied long-poll takes two connections, about 380 simultaneous waits per worker; Caddy in Docker has no such nginx limit. Details — `docs/SELF_HOST.md` and `docs/DOCKER.md` (section "Load and scaling").

## 10. References

- `docs/THREAT_MODEL.md` — threat model and residual risks.
- `docs/SELF_HOST.md` — manual installation and the beta checklist.
- `docs/DOCKER.md` — Docker deployment.
- `PRIVACY.md` — what data is stored and for how long.
- `SECURITY.md` — how to report a vulnerability.
- `CHANGELOG.md` — change history.
