<p align="center">
  <img src="docs/media/hero.png" alt="Five Words — a secret without a link" width="100%">
</p>

<p align="center">
  <b>English</b> · <a href="README.ru.md">Русский</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-22d3c5?style=flat-square&labelColor=0b1f33" alt="License: AGPL-3.0-only"></a>
  <a href="https://github.com/PifagorDev/fivewords/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/PifagorDev/fivewords/ci.yml?branch=main&style=flat-square&label=CI" alt="CI"></a>
  <img src="https://img.shields.io/badge/node-24%20%7C%2026-3b8cff?style=flat-square&labelColor=0b1f33&logo=node.js&logoColor=white" alt="Node 24 | 26">
  <img src="https://img.shields.io/badge/PWA-ready-14b8c4?style=flat-square&labelColor=0b1f33" alt="PWA">
  <a href="https://fivewords.dev"><img src="https://img.shields.io/badge/demo-fivewords.dev-4ade9a?style=flat-square&labelColor=0b1f33" alt="Live demo"></a>
  <a href="https://github.com/PifagorDev/fivewords/releases"><img src="https://img.shields.io/github/v/release/PifagorDev/fivewords?style=flat-square&labelColor=0b1f33&color=22d3c5" alt="Release"></a>
</p>

# Five Words

**The first secret-sharing service built around five words instead of a link.**

Five Words lets you send a password, a key, a config snippet, or any text up to 4000 bytes — as five memorable words. The recipient types them on the same site and reads the message. Encryption and decryption happen entirely in the browser. The server never sees your text, your words, or your keys — only an unreadable encrypted blob that is destroyed after the first read. No accounts, no links, no trackers.

**[Try it live → fivewords.dev](https://fivewords.dev)**

<p align="center">
  <img src="docs/media/home-en.png" width="220" alt="Five Words home screen">
  <img src="docs/media/words-en.png" width="220" alt="Five words generated for the secret">
  <img src="docs/media/opened-en.png" width="220" alt="Decrypted message on the recipient's device">
</p>

## Why five words instead of a link

- **A link is a trace.** Bots crawl it, messengers preview it, filters block URLs (especially `vless://`), and anyone who sees it can click.
- **Five words are free transport.** Say them out loud, write them on paper, or send them in any chat. There is no URL to click or block.
- **64.6 bits of entropy.** Five words from a 7776-word list (order matters) — hard to guess, easy to dictate.
- **The server cannot read it.** Argon2id (64 MiB, ops 3) → XChaCha20-Poly1305, all in your browser via libsodium WASM.
- **Read once — then gone.** After the first open the blob is erased; a second attempt gets an indistinguishable fake.

## How it works

1. **Sender** writes a secret, picks a lifetime (1 hour / 24 hours / 7 days) and gets five words generated in the browser.
2. The text is encrypted locally; the server stores only the address, the 4137-byte encrypted blob, the expiry, and a SHA-256 hash of the revoke token.
3. **Recipient** opens the same site and enters the five words. The service detects the word language (RU/EN) by alphabet and decrypts the message in the browser.
4. The blob is wiped on first read. The sender's screen shows "Read". Nobody — including the operator — can recover the message after that or after its expiry.

## What the server sees

| Data | Stored on server | Notes |
| --- | --- | --- |
| Your text | **No** | Encrypted in the browser |
| Five words | **No** | Never sent to the server |
| Keys | **No** | Derived in the browser |
| Revoke token | **No** | Only its SHA-256 hash |
| Address | Yes | 32 random bytes derived from the words |
| Encrypted blob | Yes, until expiry | Always 4137 bytes; erased after first read |
| Timestamps | Yes | created / expires / read / deleted |
| Request logs | **No** | No access logs, no request logs, no analytics |

Read more in [PRIVACY.md](PRIVACY.md) and [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).
## Try it

**Live instance: [fivewords.dev](https://fivewords.dev)** — Russian and English in one site. The interface follows your browser language; switch RU/EN in the header at any time. Installable as a PWA; the shell works offline and the words never leave your device.

## Self-host

One bilingual instance runs on a clean Linux VPS: Ubuntu 22.04/24.04/26.04 LTS or Debian 12/13, x86_64 or arm64, 2 GB RAM, 15+ GB SSD (20 GB recommended), public IPv4, ports 80/443, a domain whose A record points to the server, systemd. The server must be clean: existing nginx/MariaDB installations are not supported.

### One-command install (v1.1.0)

Download the installer, verify its SHA-256, and run it:

```bash
curl -fsSLO https://github.com/PifagorDev/fivewords/releases/download/v1.1.0/install.sh && curl -fsSLO https://github.com/PifagorDev/fivewords/releases/download/v1.1.0/SHA256SUMS.txt && sha256sum -c --ignore-missing SHA256SUMS.txt && sudo bash install.sh
```

The interactive installer asks for your domain and an optional Let's Encrypt email, shows a summary, and asks for confirmation before changing anything. It installs Node.js 26, MariaDB 11.4, nginx, a Let's Encrypt certificate, a hardened systemd service, and firewall rules; generates random secrets without printing them; and verifies the site, API, headers, database privileges, and logs. The release archive is downloaded by the installer and verified against a pinned SHA-256. Manage the installation later with `sudo sunduk-install --update` and `sudo sunduk-install --uninstall`. The installer source is [`deploy/install.sh`](deploy/install.sh) — it requires `--source` when run from a source checkout; the pinned release asset does not.

Tested in v1.1.0: Ubuntu 24.04 and Debian 12 on x86_64 (clean install through the interactive wizard, update, rollback, uninstall). Debian 13 and arm64 are supported by the installer but have not been tested yet in v1.1.0.

The manual step-by-step guide — nginx, Let's Encrypt, MariaDB 11.4, Node.js 26, systemd hardening, privacy checks — remains available in **[docs/SELF_HOST.md](docs/SELF_HOST.md)**.

> **Provider snapshots.** The installation does not disable or check your VPS provider's automatic snapshots or backups. If enabled, disk copies may retain the encrypted blob and metadata longer than the secret's lifetime — plaintext stays unreadable without the five words. Details: [docs/SELF_HOST.md](docs/SELF_HOST.md).

## Security & privacy

- Strict CSP with no inline scripts or styles; `'wasm-unsafe-eval'` only for WASM.
- `X-Frame-Options: DENY`, COOP/CORP, `Referrer-Policy: no-referrer`, `Permissions-Policy`, HSTS, and `Cache-Control: no-store` for the API.
- No CDN, no external fonts, no analytics, no third-party requests.
- Rate limits: 10 creates/min, 30 opens/min, 60 status/delete per minute per IP; 50 000 live records max (`503` + `Retry-After`).
- Report vulnerabilities privately — see [SECURITY.md](SECURITY.md). Never post words, secrets, or tokens in a public issue.
- Honest limits: OS clipboard history and a compromised device are outside the threat model; iOS 16+ and Android 10+ are supported (iPhone 7 / iOS 15 and 2 GB Android are not guaranteed).

## Tech stack

Vanilla JavaScript and WebAssembly (libsodium-wrappers-sumo) in the browser; Node.js 26 LTS (24 LTS fallback) + Fastify 5 + MariaDB 11.4 on the server; nginx + systemd in production; a PWA whose service worker caches only the shell.

## Documentation

Most detailed documents are in Russian for now — English translations are welcome.

| Document | What's inside |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, data flows, trust boundaries, capacity |
| [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) | Assets, threats, mitigations, residual risks (R1–R15) |
| [PRIVACY.md](PRIVACY.md) | What is stored, for how long, user rights, self-host |
| [SECURITY.md](SECURITY.md) | How to report a vulnerability |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Local setup, commands, standards, pull requests |
| [docs/SELF_HOST.md](docs/SELF_HOST.md) | One-command installer, manual VPS installation, and beta checklist |
| [docs/CODE_STYLE.md](docs/CODE_STYLE.md) | Code conventions and Definition of Done |
| [design/DESIGN.md](design/DESIGN.md) | UI rules, states, accessibility, prototype reference |
| [CHANGELOG.md](CHANGELOG.md) | Release history |
| [LICENSING.md](LICENSING.md) · [TRADEMARK.md](TRADEMARK.md) | AGPL-3.0-only in plain words; brand and domain policy |
| [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) · [licenses/](licenses/README.md) | Third-party components and full license texts |

## Development

```bash
npm ci
npm run lint
npm run format:check
npm test            # 69 node tests (integration tests need MariaDB and .env)
npm run test:e2e    # Playwright Chromium
npm run words:validate
```

Requirements: Node.js 24 or 26, MariaDB 11.4+ for integration tests, npm 11+. Local setup details are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Support

Five Words is free, ad-free, and has no paid tiers. If it helped you, you can support the project directly — no middlemen, no payment processors. The same addresses are shown in the app and live in [`deploy/donate-config.json`](deploy/donate-config.json); a test verifies they match this README.

| Coin | Network | Address |
| --- | --- | --- |
| USDT | TRON (TRC-20) | `TD1yakp8562sTpDhdztpGojHNYNvaSr1r4` |
| BTC | Bitcoin | `bc1qred9cwzduap64y4tvfcha03mhcnctllrqmlvpk` |
| GRAM | TON (The Open Network) | `UQBKl3BkWf6ys3Qs_QuS25T-dbM801nVcIsNl3ntaRzkjqSU` |
| SOL | Solana | `7yBWuZDpYn3aB5qr7oxsa2dbUW9bpEz6upnuJk7n27e9` |
| XMR | Monero | `83HEjsfZ1kaemndywuFtXMAUSdpBSCmQdH6PFRJgSNKiHgzHqvXPqF6Zdn31kxBkM3hN1C3iD2mMeBVyhUg3xNjCGW1wUS8` |
| LTC | Litecoin | `ltc1qphu3nsd4stlxt9acm60kpygkw8wysa97una6k8` |

XMR — subaddress Cake Wallet; no payment ID is needed. Addresses are for donations only.

## License

Source code is licensed under **GNU AGPL-3.0-only** — an OSI-approved open-source license. Use it, study it, modify it, self-host it, even commercially; if you run a modified version as a network service, you must offer its source code, and copyright/license notices must be preserved. See [LICENSE](LICENSE) and [LICENSING.md](LICENSING.md).

The name **Five Words / Пять слов**, the logo, and the official domain `fivewords.dev` are not part of the code license — see [TRADEMARK.md](TRADEMARK.md).

<p align="center"><em>All is number. Privacy is a fundamental human right. Zero-Knowledge by design.</em><br>— PifagorDev</p>
