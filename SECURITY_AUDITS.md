# Security reviews and audits

<img src="docs/flags/en.svg" width="18" height="12" alt=""> **English** <img src="docs/flags/ru.svg" width="18" height="12" alt=""> [Русский](SECURITY_AUDITS.ru.md)

Summary as of 25.12.2026 (cut-off date for this page).

**Contents**

- [What this is and what it is not](#what-this-is-and-what-it-is-not)
- [What was reviewed](#what-was-reviewed)
- [What was not checked](#what-was-not-checked)
- [How we checked](#how-we-checked)
- [Independent review is welcome](#independent-review-is-welcome)
- [See also](#see-also)

## What this is and what it is not

- **Who did the work.** The security work on Five Words v2.0.0 was done by the project author (PifagorDev) together with AI coding assistants and AI agents — Cline during development, and OpenCode and Antares agents for the separate review runs, on DeepSeek models. This is an internal security review and AI-assisted audit effort: the author set the scope, triaged findings, made the fixes and accepted the result. See [AI_DECLARATION.md](AI_DECLARATION.md).
- **What it is not.** This is not an independent audit, not a third-party penetration test, not a certification and not a guarantee. No external security company or independent researcher has reviewed Five Words yet. Severity levels below are our own; another reviewer may rate the same item differently.
- **Raw reports.** Full reports and working materials are kept outside the repository and are not published.
- **State at the cut-off.** As of 25.12.2026, there are no known unfixed Critical, High or Medium issues in v2.0.0 according to the reviews below. Lower-severity items were fixed or, where they describe intended behaviour or a deliberate trade-off, documented as known limitations.
- **Reporting.** To report a vulnerability privately, use [SECURITY.md](SECURITY.md). Never post words, secrets or tokens in a public issue.

## What was reviewed

**White-box code review** — 25.12.2026

- Who and how: Cline (AI coding assistant), read-only, six areas: crypto and protocol, server and API, rooms, limiter and IP, static and client, deployment and infrastructure
- Result: 0 Critical, 0 High, 0 Medium; 4 Low (crypto worker failure left the screen waiting; rate-limiter prune sorted the whole map; certificate rollback flag typo; `mariadb_repo_setup` ran without a SHA-256 check) and 7 informational notes. All four Low items fixed; the informational notes were addressed where actionable or documented

**Blind white-box runs 1–3** — 25.12.2026

- Who and how: OpenCode agent (AI): a separate server with only the v2.0.0 source archive, no earlier reports or hints, read-only; a checksum confirmed the code was not modified
- Result: Run 1: 1 Medium, 2 Low, 2 Info. Run 2: 2 Medium, 6 Low, 3 Info. Run 3: 2 Medium, 11 Low, 7 Info. No Critical or High. Every finding was triaged; Medium and actionable Low items were fixed, the rest were documented as known limitations or accepted behaviour

**Functional audit on a live stand** — 25.12.2026

- Who and how: OpenCode agent (AI), maximum reasoning setting; Node 26 + MariaDB 10.11, Chromium, Firefox and WebKit, axe and Lighthouse
- Result: 10 issues: 1 High (a double click on “Open” could lose a one-time note), 3 Medium (double click on “Seal”; no API timeout when the server stays silent; unknown-words hint and `aria-invalid`), 6 Low (offline navigation, HTML 404 page, three accessibility items, meta descriptions) and 5 observations. All 10 issues fixed

**Scripted black-box checks** — 24.12.2026

- Who and how: Our own Node and Playwright scripts against a v2.0.0 test installation
- Result: API 65/68 (two “failures” were test artifacts; one Low reliability finding: a missed room event could delay `wait` up to 25 s — fixed with a unit test); UI/XSS 12/12 — payloads rendered as text, CSP intact

**Black-box review by an AI agent** — 24.12.2026

- Who and how: Antares agent (AI), about 600 requests against a test installation: recon, notes API, rooms API, races, limits, TLS, client review
- Result: 0 Critical, 0 High; 2 Low (JSON Schema type coercion; TLS 1.2 allowed non-PFS CBC suites), 3 Info (error-layer fingerprint; closing a room drops an unfetched blob — by design; the client was reviewed only statically). Both Low fixed; Info fixed or documented

**Second black-box review by an AI agent** — 25.12.2026

- Who and how: OpenCode agent (AI) against a Docker test installation, more than 550 requests: API, raw HTTP, Playwright UI and dialogue, connection limits
- Result: 0 Critical, 0 High, 0 Medium; 2 Info about the room API contract (`wait` after close; `ack` sequence bounds). Both closed by documenting the contract and adding tests, without a code change

**Final acceptance** — 25.12.2026

- Who and how: Clean installs, Docker and upgrades on test VPSes (Ubuntu 24.04.5 and 22.04.5, x86_64)
- Result: `install.sh` clean install and Docker turnkey: 50/50 live smoke checks each; upgrade 1.2.0 → 2.0.0 with a note created before and opened after; uninstall leaves no service, site, certificate, database or certbot hook. Automated checks at the cut-off: 169 node tests, 44 Playwright scenarios, `npm audit` 0

## What was not checked

- **No independent review.** No external security company, independent researcher or certification body has reviewed Five Words. All reviews above are internal or AI-assisted.
- **Cryptography internals.** The design uses Argon2id → KDF → XChaCha20-Poly1305 via libsodium WASM; the reviews covered our use of the primitives and the protocol, not the mathematics or the implementations of Argon2id and libsodium. There is no formal cryptographic proof and no third-party cryptography audit.
- **Mobile devices in v2.0.0.** The note flow was manually accepted on real iPhone (iOS 16+) and Android (10+) devices on 14.12.2026. The v2.0.0 Dialogue mode was not manually tested on real phones; its screens and scenarios were checked in desktop Chromium, Firefox and WebKit and in a live Playwright Chromium smoke on test installations.
- **Scale and availability.** Per-IP limits, room caps, simultaneous wait caps, an nginx connection cap and a small load smoke (300 static requests, a burst of 12 opens, rate-limit checks) were tested. Distributed denial-of-service, long-duration soak, HTTP/2-specific testing and provider-level network testing were not done.
- **Platforms.** v2.0.0 acceptance was run on Ubuntu 22.04 and 24.04 x86_64 (installer and Docker). Debian 12/13, Ubuntu 26.04 and arm64 were not re-run for 2.0.0; earlier 1.x lines were tested on those releases as noted in [docs/SELF_HOST.md](docs/SELF_HOST.md).
- **Supply chain and environment.** `npm audit` reports 0 at the cut-off date and lockfile integrity is used, but upstream packages, Docker image contents and the hosting provider were not audited. Docker images are pinned by tag, not by digest, and `npm ci` runs package lifecycle scripts — both are listed in the Known limitations. GitHub settings, Actions and branch protection were checked by configuration only.
- **Tools and methods.** White-box runs read code; they did not run the application. Black-box runs used one origin from one IP without proxies. AI agents can miss issues and can over- or under-estimate severity; the checklists and the “not checked” sections of their reports are not a guarantee of completeness.
- **Process.** There is no bug bounty and no legal or compliance audit. Residual risks and out-of-scope areas are listed in [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) (§5–§6); known limitations are in [CHANGELOG.md](CHANGELOG.md).

## How we checked

1. **White-box code reading** with a fixed list of areas and a findings template (ID, severity, file:line, proof, impact, fix). Findings were triaged by the author and fixed in separate change sets with tests and CHANGELOG entries.
2. **Blind runs** on a disposable server: only the source archive was copied, without earlier reports or hints; the agent could read code and write a report outside the source tree; a manifest check confirmed the code was not modified.
3. **Functional audit** on a live stand with real browsers: the main scenarios for Note and Dialogue, edge cases, double clicks, offline, accessibility (axe), Lighthouse and cross-browser checks.
4. **Black-box reviews** against test installations over the public internet: API and raw HTTP, Playwright UI scenarios, XSS payloads, races, rate limits, headers and TLS.
5. **Re-checks and acceptance.** Every fix was covered by unit, integration or E2E tests; the full suite, lint, formatting, `npm audit` and word-list validation were run; fresh installs, Docker deployment and a 1.2.0 → 2.0.0 upgrade were repeated on test VPSes after the fixes.
6. **Routine checks** in the public repository: GitHub Actions CI on Node 22, 24 and 26 (lint, format, tests, E2E, `npm audit`, Docker build), Dependabot, CodeQL and secret scanning.

## Independent review is welcome

Five Words is open source under AGPL-3.0-only; the code, tests and documentation are public. An independent security review has not been commissioned. If you are a security researcher and want to look at the project, please do — and report anything you find privately via [SECURITY.md](SECURITY.md). This page will be updated when new reviews are done.

## See also

- [SECURITY.md](SECURITY.md) — how to report a vulnerability.
- [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) — assets, threats, mitigations, residual risks and out-of-scope areas.
- [PRIVACY.md](PRIVACY.md) — what is stored and for how long.
- [CHANGELOG.md](CHANGELOG.md) — changes and Known limitations for v2.0.0.
- [AI_DECLARATION.md](AI_DECLARATION.md) — how AI was used in the project.
