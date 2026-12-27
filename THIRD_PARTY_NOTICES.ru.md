# Сторонние компоненты и лицензии

<img src="docs/flags/en.svg" width="18" height="12" alt=""> [English](THIRD_PARTY_NOTICES.md) <img src="docs/flags/ru.svg" width="18" height="12" alt=""> **Русский**

Проект распространяется по `AGPL-3.0-only` (см. [`LICENSE`](LICENSE) и [`LICENSING.ru.md`](LICENSING.ru.md)). Ниже — основные сторонние компоненты. Полные тексты лицензий основных компонентов собраны в каталоге [`licenses/`](licenses/README.ru.md); тексты шрифтов, слов и вендорного libsodium лежат в `web/fonts/`, `words/`, `words/en/`, `words/source/` и `web/vendor/`.

- **Node.js** — 22/24/26, среда выполнения; MIT; не входит в исходники проекта.

- **Fastify** — 5.12.10; MIT; сервер; `licenses/fastify-MIT.txt`.

- **mysql2** — 3.26.7; MIT; драйвер MariaDB; `licenses/mysql2-MIT.txt`.

- **libsodium-wrappers-sumo** — 0.8.4; ISC; `web/vendor/`, `licenses/libsodium-ISC.txt`.

- **Font Onest** — `web/fonts/`; SIL OFL 1.1; `web/fonts/OFL-Onest.txt`.

- **Font Unbounded** — `web/fonts/`; SIL OFL 1.1; `web/fonts/OFL-Unbounded.txt`.

- **Harrix/Russian-Nouns** — `words/source/`; MIT; `words/source/Harrix-Russian-Nouns-LICENSE.md`.

- **FrequencyWords** — `words/source/`, `words/source/en/`; MIT (код репозитория), CC BY-SA 4.0 (частотные данные); `words/en/LICENSE-FrequencyWords-MIT.txt`; данные — по `words/LICENSE`.

- **English Speller Database (ESDB, SCOWL v2)** — `words/source/en/scowl60.txt`; MIT-like; `words/en/COPYRIGHT-ESDB.txt`.

- **LDNOOBW (List of Dirty… Bad Words)** — основа `words/blocklist-en.txt`; CC BY 4.0; `words/en/LICENSE-LDNOOBW-CC-BY-4.0.txt`.

- **Списки слов `ru.txt`, `en.txt` и выборки** — `words/`; CC BY-SA 4.0; производные данные; `words/LICENSE`.
- **Simple Icons** — глиф Node.js в `docs/badges/node.svg`; CC0 1.0; https://simpleicons.org.

- **qrcode** — 1.5.4, dev/built; MIT; только сборка QR; `licenses/qrcode-MIT.txt`.

- **Playwright** — 1.66.1, dev; Apache-2.0; E2E.

- **ESLint** — 10.17.0, dev; MIT; линтер.

- **Prettier** — 3.10.3, dev; MIT; форматтер.

- **MariaDB** — отдельный сервис; GPLv2; не входит в сборку приложения.

Версии зафиксированы в `package-lock.json`. Транзитивные npm-зависимости сохраняют собственные лицензии в своих пакетах; перед релизом проверено, что среди них нет компонентов с несовместимыми лицензиями. Обновляйте этот файл при изменении зависимостей.

Если вы используете форк или сторонние шрифты/словари, проверьте их лицензии отдельно.
