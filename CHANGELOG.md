# Changelog

English · [Русский](CHANGELOG.ru.md)

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [Semantic Versioning](https://semver.org/). Dates are added at release time.

## [1.2.0] — 15.12.2026

### Added

- CI tests Node.js 22 alongside 24 and 26; `engines.node` is `^22 || ^24 || ^26`. The installer still installs the pinned Node.js 26.14.0 with a SHA-256 check.
- `tests/storage.test.js` — `localStorage` key migration, new-key precedence, cleanup of broken data.
- Session contact for reaching the owner — in `SECURITY.md` and `CONTRIBUTING.md` (no email is published).
- One-command Docker deployment: `deploy/docker/up.sh <domain>` — picks the mode by ports 80/443 (turnkey Caddy or next to an existing proxy on `127.0.0.1`), `Dockerfile`, `compose.yaml` with `compose.caddy.yaml`/`compose.proxy.yaml` overlays, MariaDB 11.4 with privileges only on `secrets`, nginx/Caddy/Traefik snippets, `docs/DOCKER.md` and `docs/DOCKER.ru.md`, `tests/docker.test.js`; CI now builds the image and validates the compose files. In proxy mode ready snippets with the domain and port already filled in are saved to `.fivewords-snippets/`; optional `--setup-nginx` adds its own site file to the host nginx (never edits existing files, checks `nginx -t`, rolls back on any failure, runs certbot).
- English is the primary language of all public documentation; Russian versions live next to it as `*.ru.md` with a language switcher (SECURITY, CONTRIBUTING, LICENSING, TRADEMARK, THIRD_PARTY_NOTICES, PRIVACY, CHANGELOG, docs/ARCHITECTURE, docs/THREAT_MODEL, docs/SELF_HOST, docs/CODE_STYLE, design/DESIGN, words/web/licenses READMEs; Docker docs were bilingual from the start).
- Public `MANIFESTO.md` and `MANIFESTO.ru.md` — why the project exists, why five words instead of a link, the blind-server and read-once principles, and honest boundaries.

### Changed

- Internal identifiers renamed from `sunduk` to `fivewords`: the package, the `fivewords-install` command, `fivewords.service`, `/opt/fivewords` and `/etc/fivewords`, `/etc/fivewords/fivewords.env`, the `fivewords_<hex>` database and user, the `fivewords-active-v1` `localStorage` key. The old `sunduk-active-v1` key is migrated automatically once. The project began as Secret Chest («Тайный сундук»); the fixed protocol salt `secret-chest/v1/salt` is intentionally unchanged — changing it would make previously sealed secrets undecryptable.
- A v1.1.0 installation with the `sunduk` names is not migrated automatically: when `/etc/sunduk/install.env` is present the new installer stops and asks to run `sudo sunduk-install --uninstall` first (with `--keep-db` if needed).

### Fixed

- Installer on Debian 13 (trixie) and Ubuntu 26.04 (resolute): installs MariaDB 11.8 LTS from the distribution repositories because the official MariaDB 11.4 repository has no packages for these releases; an existing MariaDB 11.4 or 11.8 is accepted.

## [1.1.0] — 15.12.2026

### Added

- Installer `deploy/install.sh` (v1.1): an interactive wizard with no flags (asks for the domain and email, shows a summary and asks for confirmation), English-first output with automatic Russian (`INSTALL_LANG`, `ru_*` locale) and colours (`NO_COLOR`), `--domain`, `--email`, `--default-lang en|ru`, `--dry-run`, `--non-interactive`, `--update`, `--uninstall`, `--source`, `--keep-db`, `--drop-db`, `--certbot-staging`; checks for OS/architecture/systemd/RAM/disk/ports/DNS and for foreign nginx/MariaDB; Node.js 26.14.0 with SHA-256, MariaDB 11.4 LTS, nginx and certbot; random database name, user, password and `SERVER_SECRET` (never printed); `/etc/sunduk/sunduk.env` 0600; privileges only on `secrets`; systemd hardening; HTTPS via Let's Encrypt with a redirect; idempotency, rollback, installation state and a copy at `/usr/local/sbin/sunduk-install`.

### Changed

- `APP_LANG` accepts `ru` and `en`, default `en`: the instance's default language is passed in the HTML (`data-default-lang`) and used for browsers whose language is neither ru nor en; ru/en browsers still get their own language, and the RU/EN switcher stays in the header.

### Fixed

- Installer: `certbot renew --dry-run` runs with `--no-random-sleep-on-renew` and `timeout 180` — installation and updates no longer wait for certbot's random delay of up to 8 minutes.
- Installer: the lock file `/run/lock/sunduk-install.lock` is removed on a normal exit (only by the lock owner).
- Installer: after `--uninstall --keep-db` a warning explains that a new installation on this server needs the kept database and user removed first.

## [1.0.0] — 14.12.2026

### Added

- Five words from the Russian or English 7776-word list instead of a link: about 64.6 bits, word order matters.
- Bilingual RU/EN interface: a switcher in the header, browser language by default, the word language follows the interface; the recipient detects the word language by alphabet; locales `locales/ru.json` and `locales/en.json` (144 keys), `web/js/i18n.js`, `web/js/word-script.js`; the server serves `/locales/*.json` and `/words/en.txt`.
- Client-side encryption: Argon2id 64 MiB / 3 → KDF → XChaCha20-Poly1305; the blob is always 4137 bytes.
- Text up to 4000 bytes UTF-8; lifetime 1 hour / 24 hours / 7 days.
- API `/api/v1/secrets`: create, one-time open, status, delete; a fake blob for missing and already-read addresses.
- One-time reading via a transaction; after a read the blob is erased and the "Read" status is kept until expiry.
- Rate limits: 10 creates/min, 30 opens/min, 60 status and delete calls/min; 50 000 live records max with `503` and `Retry-After`.
- PWA: installable, offline screen, shell-only cache; dark and light themes.
- Screens "Not found", "Expired", "Device not supported", "Not enough memory".
- Sheets "How it works" and "Buy the author a coffee"; six-coin donations with QR codes and address copying; footer with the licence and a repository link.
- Manual installation on Ubuntu/Debian: nginx, systemd, TLS, MariaDB, `docs/SELF_HOST.md`; VPS beta on 14.12.2026 at https://fivewords.dev (Webdock, Denmark) and testing on real iPhone iOS 16+ and Android 10+ devices.
- GitHub Actions CI: Node 24/26, MariaDB 11.4, format, lint, tests, Chromium E2E and dependency audit; Dependabot for npm and GitHub Actions; `SECURITY.md`.
- Documents `docs/SELF_HOST.md`, `docs/ARCHITECTURE.md`, `docs/THREAT_MODEL.md`, `PRIVACY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`.
- VPS kit: `deploy/nginx.conf`, `deploy/sunduk.service`.
- English word list `words/en.txt`: 7776 words, 0 pairs at distance 1; sources ESDB/SCOWL and FrequencyWords, licences and SHA-256 in `words/en/README.md`; approved by the project author on 13.12.2026 as v1 after a personal review (no independent native-speaker proofreading — a deliberate exception).

### Changed

- Brand renamed to **Five Words** / «Пять слов», slogan "A secret without a link"; web, PWA manifest, documentation and the service worker cache `fivewords-shell-v15` updated.
- The interface became bilingual: RU/EN in one instance, a switcher in the header, browser language by default, the choice is remembered in `localStorage`; the PWA manifest is neutral "Five Words / Пять слов".
- The word language automatically matches the interface language: there is no separate word selector. The recipient detects the word language by alphabet, and mixed input gives a clear error.
- English copy was edited into natural English: interface, about/offline, errors, donations, meta and the PWA manifest; an E2E test checks that no Cyrillic appears in the EN interface and labels.
- Labels refined: EN `Support` → `Donate`, the `Seal` button → `Seal message`; RU «Поддержать» → «Поддержать проект».
- The footer "Repository" link now points to https://github.com/PifagorDev/fivewords (instead of a placeholder).
- `docs/SELF_HOST.md` refined after the Ubuntu 24.04.5 installation (VPS beta 14.12.2026): `libatomic1` for Node, explicit 80/443 ports in ufw instead of the `Nginx Full` profile, post-processing of the redirect block certbot creates (`server_tokens off`, `access_log off`, `error_log stderr crit`).

### Security

- Strict CSP without inline scripts or styles; `'wasm-unsafe-eval'` only for WASM.
- Headers `X-Frame-Options`, `Referrer-Policy`, COOP, CORP, `Permissions-Policy`, HSTS.
- Fastify request logs and nginx access logs disabled; errors without IPs and request bodies.
- Secrets only in the local `.env` / `/etc/sunduk/sunduk.env`; none in the repository.
- AGPL-3.0-only licence; brand and official domain are separate (`TRADEMARK.md`).
- The installation neither disables nor checks VPS provider snapshots and backups; `docs/SELF_HOST.md`, `PRIVACY.md` and the threat model (R15) carry a risk warning: disk copies may hold ciphertext and metadata longer than the lifetime, while plaintext stays unreadable without the five words.
- A single generic error handler for API and framework errors (400/413/414/415/500) with security headers and `Cache-Control: no-store`; Ajv messages, Fastify codes (`FST_ERR_*`) and URL echoes never leak out.
- Strict canonical base64/base64url validation for addresses, tokens, `revokeHash` and blobs.
- `/sw.js` is served with `no-cache`, and the service worker installation fetches the shell with `cache: 'reload'` — updates and security fixes arrive immediately.

### Known limitations

- The English word list was approved by the project author after a personal review; no independent native-speaker proofreading was done — a deliberate exception.
- iPhone 7 / iOS 15 are not supported; 2 GB Android devices are not guaranteed.
- The one-command installer is v1.1; v1 installation was manual.
- OS clipboard history and a compromised device are outside the threat model.

## [0.1.0] — internal development

- Skeleton, API/database, interface/PWA, security, donations, word list, CI. Never released publicly.
