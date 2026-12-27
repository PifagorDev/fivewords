# Third-party components and licences

<img src="docs/flags/en.svg" width="18" height="12" alt=""> **English** <img src="docs/flags/ru.svg" width="18" height="12" alt=""> [Русский](THIRD_PARTY_NOTICES.ru.md)

The project is distributed under `AGPL-3.0-only` (see [`LICENSE`](LICENSE) and [`LICENSING.md`](LICENSING.md)). Below are the main third-party components. Full licence texts for the main components are collected in [`licenses/`](licenses/README.md); font, word-list and vendored libsodium texts live in `web/fonts/`, `words/`, `words/en/`, `words/source/` and `web/vendor/`.

- **Node.js** — 22/24/26, runtime; MIT; not part of the project sources.

- **Fastify** — 5.12.10; MIT; server; `licenses/fastify-MIT.txt`.

- **mysql2** — 3.26.7; MIT; MariaDB driver; `licenses/mysql2-MIT.txt`.

- **libsodium-wrappers-sumo** — 0.8.4; ISC; `web/vendor/`, `licenses/libsodium-ISC.txt`.

- **Font Onest** — `web/fonts/`; SIL OFL 1.1; `web/fonts/OFL-Onest.txt`.

- **Font Unbounded** — `web/fonts/`; SIL OFL 1.1; `web/fonts/OFL-Unbounded.txt`.

- **Harrix/Russian-Nouns** — `words/source/`; MIT; `words/source/Harrix-Russian-Nouns-LICENSE.md`.

- **FrequencyWords** — `words/source/`, `words/source/en/`; MIT (repository code), CC BY-SA 4.0 (frequency data); `words/en/LICENSE-FrequencyWords-MIT.txt`; data under `words/LICENSE`.

- **English Speller Database (ESDB, SCOWL v2)** — `words/source/en/scowl60.txt`; MIT-like; `words/en/COPYRIGHT-ESDB.txt`.

- **LDNOOBW (List of Dirty… Bad Words)** — base for `words/blocklist-en.txt`; CC BY 4.0; `words/en/LICENSE-LDNOOBW-CC-BY-4.0.txt`.

- **Word lists `ru.txt`, `en.txt` and samples** — `words/`; CC BY-SA 4.0; derived data; `words/LICENSE`.
- **Simple Icons** — the Node.js glyph in `docs/badges/node.svg`; CC0 1.0; https://simpleicons.org.

- **qrcode** — 1.5.4, dev/build; MIT; QR generation only; `licenses/qrcode-MIT.txt`.

- **Playwright** — 1.66.1, dev; Apache-2.0; E2E.

- **ESLint** — 10.17.0, dev; MIT; linter.

- **Prettier** — 3.10.3, dev; MIT; formatter.

- **MariaDB** — separate service; GPLv2; not part of the application build.

Versions are pinned in `package-lock.json`. Transitive npm dependencies keep their own licences inside their packages; before the release it was verified that none of them has an incompatible licence. Update this file when dependencies change.

If you use a fork or third-party fonts or word lists, check their licences separately.
