# Architecture

English · [Русский](ARCHITECTURE.ru.md)

Date: 11.12.2026; updated 14.12.2026. Version: v1 (RU/EN). This document describes how the service is built and where the trust boundaries are. Threat model — `docs/THREAT_MODEL.md`, installation — `docs/SELF_HOST.md`, privacy — `PRIVACY.md`.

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
| `web/js/crypto-worker.js` | Web Worker: Argon2id, KDF, encryption and decryption; prepared-key cache |
| `web/js/worker-client.js` | Messaging with the worker, timeouts and errors |
| `web/js/storage.js` | `localStorage`: address, revoke token, `expiresAt`; words and text are not stored |
| `web/js/device-check.js` | Critical feature check and tiny WASM; "not supported" / "not enough memory" screens |
| `web/js/sheet.js`, `about-sheet.js`, `donate-sheet.js` | Shared sheet: focus trap, Esc, `inert`, focus restore |
| `web/js/clipboard.js`, `toast.js` | Clipboard with fallback and unobtrusive messages |
| `web/js/protocol.js` | Shared protocol constants for browser and server |
| `web/sw.js`, `web/manifest.webmanifest` | PWA: shell cache, cache version, installation |

Cryptography runs only in the browser. The server never sees the words or the master key, the address is not tied to the text in the clear, and the server cannot decrypt the blob.

### 2.2 Server

| Module | Role |
| --- | --- |
| `server/main.js` | Entry point: `.env`, config, DB pool, app assembly, graceful shutdown |
| `server/app.js` | Fastify: strict CSP, security headers, `Cache-Control: no-store` for the API, request logs off, 8 KB body limit |
| `server/config.js` | Env validation: `APP_LANG=ru\|en` (default interface language), `SERVER_SECRET` exactly 43 base64url chars, DB password |
| `server/db.js` | `mysql2` pool, parameters from env |
| `server/secret-store.js` | Create, one-time open, status, delete; transactions and `SELECT … FOR UPDATE` |
| `server/fake-blob.js` | Deterministic fake blob for missing and already-read addresses |
| `server/rate-limit.js` | Per-IP and per-operation token bucket: create 10/min, open 30/min, status/delete 60/min |
| `server/routes/secrets.js` | Schema validation and `/api/v1/secrets` routes |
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

## 9. References

- `docs/THREAT_MODEL.md` — threat model and residual risks.
- `docs/SELF_HOST.md` — manual installation and the beta checklist.
- `docs/DOCKER.md` — Docker deployment.
- `PRIVACY.md` — what data is stored and for how long.
- `SECURITY.md` — how to report a vulnerability.
- `CHANGELOG.md` — change history.
