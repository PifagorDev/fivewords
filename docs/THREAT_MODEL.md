# Threat Model

English · [Русский](THREAT_MODEL.ru.md)

Date: 11.12.2026; updated 14.12.2026. Scope: v1 (RU/EN), the hosted instance and personal self-hosting. This document complements `docs/ARCHITECTURE.md` and `PRIVACY.md`; how to report a vulnerability — `SECURITY.md`.

## 1. What we protect

- **Plaintext** of the secret (up to 4000 bytes UTF-8).
- **The five words** — the only carrier of the key; intercepting them is equivalent to reading.
- **The master key, encryption key and revoke token** — exist only in the browser.
- **The address** — 32 bytes derived from the words; links requests but does not reveal the text.
- **Metadata**: existence, lifetime, creation and read times.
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

## 4. Threats and mitigations

| ID | Threat | Mitigations | Residual risk |
| --- | --- | --- | --- |
| T1 | Intercepting the words | Words are passed outside the server; TTL; one-time read; revocation | The main risk: the word-passing channel is outside the service's control |
| T2 | Guessing the words | 7776^5 ≈ 64.6 bits; Argon2id 64 MiB/3; open limit 30/min per IP | Distributed guessing, IP changes, NAT neighbours |
| T3 | Address enumeration | 2^256 space; deterministic fake of the same size | Response time may differ (see R3) |
| T4 | Server compromise | Ciphertext without keys; token stored as a hash; logs off | Metadata and blobs are available to the operator/attacker |
| T5 | XSS and injection | Strict CSP without inline; no CDN; `textContent`; COOP/CORP/XFO | A bug in code or the browser may bypass protection |
| T6 | Supply chain | Lockfile, exact versions, `npm audit`, Dependabot, vendored libsodium | A malicious update before review |
| T7 | DoS and exhaustion | 8 KB body limit, token bucket, `MAX_SECRETS` + 503 | Network DoS and distributed attacks — provider level |
| T8 | Revoke-token theft | Token never in URLs; `localStorage` only; XSS protection; status and delete by token | XSS/extension on the sender's device |
| T9 | Re-opening | `SELECT … FOR UPDATE`, `read_at`, blob wipe; fake after read | Races excluded by the transaction; to be checked on the VPS |
| T10 | Metadata correlation | No logs, constant size, address not tied to text | A live-traffic observer and the operator see timing and volume |
| T11 | Clipboard and screenshots | UI warning; copy by button | OS clipboard history, screenshots, camera — outside the model |
| T12 | Self-host code substitution | Open code, AGPL, reproducible builds, official domain separate | The user trusts the specific instance |
| T13 | Telling a real blob from a fake | Same size and first byte; determinism by address | Different transaction execution time (R3) |
| T14 | Read/expired/deleted race | `expires_at` check in every operation; idempotent responses | Client/server clock skew (handled via `serverTime`) |
| T15 | Leaking through errors | Generic `{error:…}` responses without details, including router 400/414/500 errors; logs without bodies and IPs | 409/429/503 code differences by design |
| T16 | Weak word list | Approved 7776-word list; Levenshtein ≥ 2; blocklist; tests | Users could pick predictable words manually? No: words are generated |
| T17 | Service worker cache | Only the shell is cached; `/api/` is not; cache version; `/sw.js` is `no-cache`, the shell is fetched with `cache: 'reload'` | A stale tab until reload |
| T18 | Donation address substitution | Single config, a test checks README and QR | Malicious repository change before release |

## 5. Residual risks

| ID | Risk | Why it remains | What can be done |
| --- | --- | --- | --- |
| R1 | Intercepting the five words | The word-passing channel is not controlled by the service | Pass them in person or over a secure channel; short TTL; revocation |
| R2 | Metadata and timing | The server must know the address and the lifetime to serve the blob | No logs; constant size; keep personal data out of the text |
| R3 | Different response time real/fake | The real blob goes through a locking transaction, the fake does not | Measure on the VPS; equalise the delay if needed (future) |
| R4 | Token in `localStorage` | Needed for status and delete without an account | CSP and no XSS; do not open the site with third-party extensions |
| R5 | Per-IP limit | NAT and shared IPs share a budget; changing IP bypasses the limit | Per-IP limits are a v1 compromise; WAF/provider — later |
| R6 | Self-host operator | Can change the code and observe traffic | Trust in the specific instance; the official domain is separate |
| R7 | The user's device | Keyloggers, extensions, malware | Outside the model; device hygiene |
| R8 | TTL up to 7 days | The blob lives longer — the attack window is longer | Choose 1 hour/24 hours when possible |
| R9 | No proof-of-knowledge on open | The address is derived from the words; anyone who knows the address can "burn" the message | The address is not published; TLS; v2 may add a proof |
| R10 | Browser and libsodium bugs | Third-party code, WASM | Pinned versions, vendor, tests, updates via Dependabot |
| R11 | Legal compulsion | The operator may hand over metadata | Data minimisation; provider-backup warning; legal review before public launch |
| R12 | Capacity and memory | 2 GB Android and 2 GB VPS are the lower bound | The "Not enough memory" screen; 50 000 records; VPS from 2 GB |
| R13 | Rate limiter: >50k unique IPs | Memory is capped at 50k buckets; old ones are evicted | WAF/provider; per-subnet limits — later |
| R14 | DB pool queue is unbounded | `queueLimit: 0` in mysql2 | Observe on the VPS; cap the queue and return 503 if needed |
| R15 | Provider snapshots and backups | The installation does not disable them; disk copies may keep ciphertext and metadata longer than the lifetime and after read/delete | Warning in `docs/SELF_HOST.md` and `PRIVACY.md`; disable in the provider panel or choose a provider without them; plaintext stays unreadable without the five words |

## 6. Out of scope

- A compromised device, keyloggers, malicious extensions and root access.
- OS clipboard history, screenshots, screen capture, social engineering.
- Network attacks at the provider level, BGP, DNS spoofing with a valid TLS certificate.
- Compelling the operator to hand over data (covered by the legal review).
- Code substitution on a self-host instance: the user trusts whoever installed it.
- Availability guarantees under distributed DoS.

## 7. How we verify

- 54 node tests and 27 E2E in CI: API, one-time reading, fake blob, rate limits, headers, CSP, generic errors, canonical base64, no external requests, EN interface without Cyrillic (`tests/`). `npm audit` — 0 vulnerabilities.
- `docs/SELF_HOST.md` — operational checks on the VPS; `PRIVACY.md` — what data is stored and for how long.
- Before a public launch: log checks on the VPS, grep for the test client's IP, snapshot warning in the documentation, an independent security review if possible.
- The threat model is revisited when the API, cryptography or storage changes or a language is added.

## 8. Reporting a vulnerability

Only through the private channel: the **Security** tab → **Report a vulnerability** in the repository. Details and timelines — `SECURITY.md`. Do not create a public issue describing a vulnerability.
