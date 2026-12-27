# Threat Model

<img src="flags/en.svg" width="18" height="12" alt=""> **English** <img src="flags/ru.svg" width="18" height="12" alt=""> [Русский](THREAT_MODEL.ru.md)

Date: 11.12.2026; updated 27.12.2026. Scope: notes and the Dialogue mode (RU/EN), the hosted instance and personal self-hosting. This document complements `docs/ARCHITECTURE.md` and `PRIVACY.md`; how to report a vulnerability — `SECURITY.md`.

**Contents**

- [1. What we protect](#1-what-we-protect)
- [2. Actors and assumptions](#2-actors-and-assumptions)
- [3. What the server sees](#3-what-the-server-sees)
- [4. Threats and mitigations](#4-threats-and-mitigations)
- [5. Residual risks](#5-residual-risks)
- [6. Out of scope](#6-out-of-scope)
- [7. How we verify](#7-how-we-verify)
- [8. Reporting a vulnerability](#8-reporting-a-vulnerability)

## 1. What we protect

- **Plaintext** of the secret (up to 4000 bytes UTF-8).
- **The five words** — the only carrier of the key; intercepting them is equivalent to reading.
- **The master key, encryption key and revoke token** — exist only in the browser.
- **The address** — 32 bytes derived from the words; links requests but does not reveal the text.
- **Metadata**: existence, lifetime, creation and read times.
- **Dialogue room messages** — each turn is protected like a note; the room session token exists only in the browser and as a SHA-256 on the server.
- **Availability** of the service and the **integrity of the code** served to the browser.

Not protected: the user's device, the channel used to pass the words (voice, messenger, paper) and the self-host operator who controls their own server.

## 2. Actors and assumptions

| Actor | Capabilities |
| --- | --- |
| Sender | Knows the text and the words; passes the words outside the server |
| Recipient | Knows the words; types them into the site |
| Server operator | Sees the address, blob, metadata; can change the code of their instance |
| VPS provider | Sees disk and network; may keep snapshots/backups (R15) |
| Network attacker | Can observe and tamper with traffic without TLS |
| Malicious client | Can send arbitrary requests to the API |
| Compromised device | Keylogger, extensions, malware |

Assumptions:

- TLS is configured correctly, the certificate is valid, HSTS is served over HTTPS.
- The browser and libsodium are not compromised; CSP is enforced.
- The word list is public; knowing it gives no advantage without the words of a specific message.
- The words are passed over a separate channel and do not end up in the same channel as a service link (the service has no links).
- The official instance operator follows the described architecture; a self-host operator is trusted by the user.

## 3. What the server sees

| Data | Sees it | Comment |
| --- | --- | --- |
| Plaintext | **No** | Only ciphertext |
| Words | **No** | Words are never sent |
| Keys | **No** | Derived in the browser |
| Revoke token | **No** | Only its SHA-256 is stored |
| Address | Yes | 32 random bytes derived from the words |
| Blob | Yes | Always 4137 bytes |
| Lifetime and operation times | Yes | `created_at`, `expires_at`, `read_at`, `deleted_at` |
| IP | In RAM | For rate limits; never written to logs |
| Access logs | No | `access_log off`; errors — crit in journald |

The server sees the correlation "address — creation time — read time", but does not know who the sender or recipient is and cannot tie the address to the text without the words.

**Dialogue rooms** (server RAM only): the room address, lifetime and state, the turn and sequence number, SHA-256 of the session tokens, presence with a grace window of about 35 seconds, delivery and read times of the current message and at most one 4137-byte blob. The message kind (text or code) is encrypted inside the frame. Nothing about rooms is written to the database, disk, logs or provider backups; a restart or update ends active rooms.

## 4. Threats and mitigations

**T1 — Intercepting the words**

- Mitigations: Words are passed outside the server; TTL; one-time read; revocation
- Residual risk: The main risk: the word-passing channel is outside the service's control

**T2 — Guessing the words**

- Mitigations: 7776^5 ≈ 64.6 bits; Argon2id 64 MiB/3; open limit 30/min per IP
- Residual risk: Distributed guessing, IP changes, NAT neighbours

**T3 — Address enumeration**

- Mitigations: 2^256 space; deterministic fake of the same size
- Residual risk: Response time may differ (see R3)

**T4 — Server compromise**

- Mitigations: Ciphertext without keys; token stored as a hash; logs off
- Residual risk: Metadata and blobs are available to the operator/attacker

**T5 — XSS and injection**

- Mitigations: Strict CSP without inline; no CDN; `textContent`; COOP/CORP/XFO
- Residual risk: A bug in code or the browser may bypass protection

**T6 — Supply chain**

- Mitigations: Lockfile, exact versions, `npm audit`, Dependabot, vendored libsodium
- Residual risk: A malicious update before review

**T7 — DoS and exhaustion**

- Mitigations: 8 KB body limit, token bucket, `MAX_SECRETS` + 503
- Residual risk: Network DoS and distributed attacks — provider level

**T8 — Revoke-token theft**

- Mitigations: Token never in URLs; `localStorage` only; XSS protection; status and delete by token
- Residual risk: XSS/extension on the sender's device

**T9 — Re-opening**

- Mitigations: `SELECT … FOR UPDATE`, `read_at`, blob wipe; fake after read
- Residual risk: Races excluded by the transaction; to be checked on the VPS

**T10 — Metadata correlation**

- Mitigations: No logs, constant size, address not tied to text
- Residual risk: A live-traffic observer and the operator see timing and volume

**T11 — Clipboard and screenshots**

- Mitigations: UI warning; copy by button
- Residual risk: OS clipboard history, screenshots, camera — outside the model

**T12 — Self-host code substitution**

- Mitigations: Open code, AGPL, reproducible builds, official domain separate
- Residual risk: The user trusts the specific instance

**T13 — Telling a real blob from a fake**

- Mitigations: Same size and first byte; determinism by address
- Residual risk: Different transaction execution time (R3)

**T14 — Read/expired/deleted race**

- Mitigations: `expires_at` check in every operation; idempotent responses
- Residual risk: Client/server clock skew (handled via `serverTime`)

**T15 — Leaking through errors**

- Mitigations: Generic `{error:…}` responses without details, including router 400/414/500 errors, raw HTTP parser errors (TRACK, duplicate `Content-Length`, oversized headers) and nginx-generated 400/405/413/414/429 (same JSON and security headers); logs without bodies and IPs
- Residual risk: 409/429/503 code differences by design; nginx 502/503/504 keep its HTML page

**T16 — Weak word list**

- Mitigations: Approved 7776-word list; Levenshtein ≥ 2; blocklist; tests
- Residual risk: Users could pick predictable words manually? No: words are generated

**T17 — Service worker cache**

- Mitigations: Only the shell is cached; `/api/` is not; cache version; `/sw.js` is `no-cache`, the shell is fetched with `cache: 'reload'`
- Residual risk: A stale tab until reload

**T18 — Donation address substitution**

- Mitigations: Single config, a test checks README and QR
- Residual risk: Malicious repository change before release

**T19 — Live dialogue metadata**

- Mitigations: Rooms live in RAM only (no database, disk, logs or backups); at most one blob per turn, deleted on fetch; the message kind is encrypted inside the frame; presence is a boolean with a grace window; either participant can close the room
- Residual risk: The operator sees that a room exists and when messages are exchanged (timing and volume) — R16; a process memory dump — R17

**T20 — Room pool and long-poll exhaustion**

- Mitigations: `room_create` 10/min and `room_join` 30/min per IP; soft cap 20 rooms per IP; `MAX_ROOMS` with eviction of the oldest room without active waiters; ghost rooms (no messages, no waiters) close after 10 minutes; waits capped at 16 per IP and `MAX_ROOM_WAITERS` (300) in total, `room_wait` 120/min; nginx `limit_conn` 32 connections per IP (nginx counts IPv6 per /128 address — no prefix grouping; the application's IP keys group IPv6 by /64)
- Residual risk: A distributed attack with many IPv6 /64 prefixes or proxies can still occupy the global wait cap or the pool for a while — R19

## 5. Residual risks

**R1 — Intercepting the five words**

- Why it remains: The word-passing channel is not controlled by the service
- What can be done: Pass them in person or over a secure channel; short TTL; revocation

**R2 — Metadata and timing**

- Why it remains: The server must know the address and the lifetime to serve the blob
- What can be done: No logs; constant size; keep personal data out of the text

**R3 — Different response time real/fake**

- Why it remains: The real blob goes through a locking transaction, the fake does not
- What can be done: Measure on the VPS; equalise the delay if needed (future)

**R4 — Token in `localStorage`**

- Why it remains: Needed for status and delete without an account
- What can be done: CSP and no XSS; do not open the site with third-party extensions

**R5 — Per-IP limit**

- Why it remains: NAT and shared IPs share a budget; changing IP bypasses the limit
- What can be done: Per-IP limits are a v1 compromise; WAF/provider — later

**R6 — Self-host operator**

- Why it remains: Can change the code and observe traffic
- What can be done: Trust in the specific instance; the official domain is separate

**R7 — The user's device**

- Why it remains: Keyloggers, extensions, malware
- What can be done: Outside the model; device hygiene

**R8 — TTL up to 7 days**

- Why it remains: The blob lives longer — the attack window is longer
- What can be done: Choose 1 hour/24 hours when possible

**R9 — No proof-of-knowledge on open (notes)**

- Why it remains: The address is derived from the words; anyone who knows the address can "burn" the message
- What can be done: The address is not published; TLS; in dialogue rooms (v2.0.0) joining requires proof of knowing the words — R9 is closed for rooms, notes are unchanged

**R10 — Browser and libsodium bugs**

- Why it remains: Third-party code, WASM
- What can be done: Pinned versions, vendor, tests, updates via Dependabot

**R11 — Legal compulsion**

- Why it remains: The operator may hand over metadata
- What can be done: Data minimisation; provider-backup warning; legal review before public launch

**R12 — Capacity and memory**

- Why it remains: 2 GB Android and 2 GB VPS are the lower bound
- What can be done: The "Not enough memory" screen; 50 000 records; VPS from 2 GB

**R13 — Rate limiter: >50k unique IPs**

- Why it remains: Memory is capped at 50k buckets; the least recently used ones are evicted; IPv6 is grouped by /64
- What can be done: WAF/provider; IPv4 address rotation and many /64 prefixes on a botnet remain outside the limiter

**R14 — DB pool queue is unbounded**

- Why it remains: `queueLimit: 0` in mysql2
- What can be done: Observe on the VPS; cap the queue and return 503 if needed

**R15 — Provider snapshots and backups**

- Why it remains: The installation does not disable them; disk copies may keep ciphertext and metadata longer than the lifetime and after read/delete
- What can be done: Warning in `docs/SELF_HOST.md` and `PRIVACY.md`; disable in the provider panel or choose a provider without them; plaintext stays unreadable without the five words; dialogue rooms are never written to disk and do not reach snapshots or backups

**R16 — Presence and timings of a dialogue**

- Why it remains: Long-poll and the presence pill require the server to know who is waiting right now
- What can be done: Do not put sensitive facts into the pattern of messages; close the room when the conversation is over; the room lives one hour

**R17 — Process memory dump**

- Why it remains: Room state (address, token hashes, presence, the current blob while it sits on the server) lives in the memory of the server process
- What can be done: Host-level protection (systemd hardening, `LimitCORE=0`, no swap); a compromised host is outside the model; close the room when done

**R18 — Room key in `localStorage`**

- Why it remains: Needed to return to the room after closing the tab without the words; kept only for a full room (the guest has joined) until the end of its hour
- What can be done: The key appears only after the second participant joins; deleted on close, expiry and with "Forget room"; the words are not stored; the key gives no words, notes or other rooms; CSP and no XSS

**R19 — Distributed room flood**

- Why it remains: Room and wait caps are global; many IPv6 /64 prefixes or proxies can fill the wait cap (`MAX_ROOM_WAITERS`) or the room pool for a while
- What can be done: Keep `MAX_ROOM_WAITERS` and nginx `limit_conn` close to the instance capacity; for a public instance add provider/WAF rate limits in front; idle rooms are evicted and every room ends after an hour

## 6. Out of scope

- A compromised device, keyloggers, malicious extensions and root access.
- OS clipboard history, screenshots, screen capture, social engineering.
- Network attacks at the provider level, BGP, DNS spoofing with a valid TLS certificate.
- Compelling the operator to hand over data (covered by the legal review).
- Code substitution on a self-host instance: the user trusts whoever installed it.
- Availability guarantees under distributed DoS.

## 7. How we verify

- 169 node tests and 44 E2E in CI: API, one-time reading, fake blob, rate limits, headers, CSP, generic errors (API, router, HTTP parser, nginx templates), strict schema types, canonical base64, no Cyrillic in English strings, no external requests, EN interface without Cyrillic, the room registry (eviction, ghosts, wait caps), room API, room cryptography, slots, the room session with its key, the room leader-tab lock, the IPv6 /64 client keys and `TRUST_PROXY` subnet trust, and the dialogue E2E suite (`tests/`). `npm audit` — 0 vulnerabilities.
- `docs/SELF_HOST.md` — operational checks on the VPS; `PRIVACY.md` — what data is stored and for how long.
- At a public launch: log checks on the VPS, grep for the test client's IP, snapshot warning in the documentation; an independent security review is invited (see `SECURITY_AUDITS.md`).
- The threat model is revisited when the API, cryptography or storage changes or a language is added.

## 8. Reporting a vulnerability

Only through the private channel: the **Security** tab → **Report a vulnerability** in the repository. Details and timelines — `SECURITY.md`. Do not create a public issue describing a vulnerability.
