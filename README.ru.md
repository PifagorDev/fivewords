<p align="center">
  <img src="docs/media/hero-ru.png" alt="Пять слов — секрет без ссылки" width="100%">
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Русский</b>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-22d3c5?style=flat-square&labelColor=0b1f33" alt="Лицензия: AGPL-3.0-only"></a>
  <a href="https://github.com/PifagorDev/fivewords/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/PifagorDev/fivewords/ci.yml?branch=main&style=flat-square&label=CI" alt="CI"></a>
  <img src="https://img.shields.io/badge/node-24%20%7C%2026-3b8cff?style=flat-square&labelColor=0b1f33&logo=node.js&logoColor=white" alt="Node 24 | 26">
  <img src="https://img.shields.io/badge/PWA-ready-14b8c4?style=flat-square&labelColor=0b1f33" alt="PWA">
  <a href="https://fivewords.dev"><img src="https://img.shields.io/badge/demo-fivewords.dev-4ade9a?style=flat-square&labelColor=0b1f33" alt="Живое демо"></a>
  <a href="https://github.com/PifagorDev/fivewords/releases"><img src="https://img.shields.io/github/v/release/PifagorDev/fivewords?style=flat-square&labelColor=0b1f33&color=22d3c5" alt="Релиз"></a>
</p>

# Пять слов

**Первый в мире сервис передачи секретов, построенный вокруг пяти слов вместо ссылки.**

«Пять слов» позволяют передать пароль, ключ, фрагмент конфига или любой текст до 4000 байт — в виде пяти запоминающихся слов. Получатель вводит их на том же сайте и читает сообщение. Шифрование и расшифровка происходят целиком в браузере. Сервер не видит текст, слова и ключи — только нечитаемый зашифрованный блоб, который уничтожается после первого прочтения. Без аккаунтов, ссылок и трекеров.

**[Попробовать → fivewords.dev](https://fivewords.dev)**

<p align="center">
  <img src="docs/media/home-ru.png" width="220" alt="Главный экран «Пять слов»">
  <img src="docs/media/words-ru.png" width="220" alt="Пять слов, сгенерированных для секрета">
  <img src="docs/media/opened-ru.png" width="220" alt="Расшифрованное сообщение на устройстве получателя">
</p>

## Почему пять слов вместо ссылки

- **Ссылка — это след.** Её обходят боты, мессенджеры показывают превью, фильтры блокируют URL (особенно `vless://`), а любой, кто её увидел, может кликнуть.
- **Пять слов — свободный транспорт.** Их можно сказать голосом, написать на бумаге или отправить в любом чате. Нет URL, который можно заблокировать или открыть.
- **64,6 бита энтропии.** Пять слов из списка на 7776 слов (порядок важен) — сложно угадать и легко продиктовать.
- **Сервер не может прочитать.** Argon2id (64 МиБ, 3 итерации) → XChaCha20-Poly1305, всё в браузере через libsodium WASM.
- **Одно прочтение — и сообщение исчезает.** После первого открытия блоб стирается; повторная попытка получает неотличимую фальшивку.

## Как это работает

1. **Отправитель** пишет секрет, выбирает срок жизни (1 час / 24 часа / 7 дней) и получает пять слов, сгенерированных в браузере.
2. Текст шифруется локально; сервер хранит только адрес, зашифрованный блоб ровно 4137 байт, срок и SHA-256-хеш токена отзыва.
3. **Получатель** открывает тот же сайт и вводит пять слов. Сервис определяет язык слов (RU/EN) по алфавиту и расшифровывает сообщение в браузере.
4. Блоб стирается при первом чтении. У отправителя экран показывает «Прочитано». Никто — включая оператора — не сможет восстановить сообщение после этого или по истечении срока.

## Что видит сервер

| Данные | Хранится на сервере | Примечание |
| --- | --- | --- |
| Ваш текст | **Нет** | Шифруется в браузере |
| Пять слов | **Нет** | На сервер не отправляются |
| Ключи | **Нет** | Выводятся в браузере |
| Токен отзыва | **Нет** | Хранится только SHA-256-хеш |
| Адрес | Да | 32 случайных байта, выведенных из слов |
| Зашифрованный блоб | Да, до срока | Всегда 4137 байт; стирается после первого чтения |
| Время операций | Да | создание / срок / чтение / удаление |
| Логи запросов | **Нет** | Нет access-логов, request-логов и аналитики |

Подробнее — [PRIVACY.md](PRIVACY.md) и [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).
## Попробовать

**Живой экземпляр: [fivewords.dev](https://fivewords.dev)** — русский и английский на одном сайте. Интерфейс следует языку браузера; переключить RU/EN можно в шапке в любой момент. Ставится как PWA; оболочка работает офлайн, слова не покидают устройство.

## Поставить себе

Один двуязычный экземпляр работает на чистом Linux VPS: Ubuntu 22.04/24.04/26.04 LTS или Debian 12/13, x86_64 или arm64, 2 ГБ RAM, 15+ ГБ SSD (рекомендуется 20 ГБ), публичный IPv4, порты 80/443, домен с A-записью на сервер, systemd. Сервер должен быть чистым: существующие nginx/MariaDB не поддерживаются.

### Установка одной командой (v1.1.0)

Скачайте установщик, сверьте SHA-256 и запустите:

```bash
curl -fsSLO https://github.com/PifagorDev/fivewords/releases/download/v1.1.0/install.sh && curl -fsSLO https://github.com/PifagorDev/fivewords/releases/download/v1.1.0/SHA256SUMS.txt && sha256sum -c --ignore-missing SHA256SUMS.txt && sudo bash install.sh
```

Интерактивный мастер спросит домен и необязательный email для Let's Encrypt, покажет сводку и попросит подтверждение до любых изменений. Он установит Node.js 26, MariaDB 11.4, nginx, сертификат Let's Encrypt, systemd-сервис с hardening и правила firewall; сгенерирует случайные секреты, не выводя их; и проверит сайт, API, заголовки, права БД и логи. Релизный архив установщик скачает сам и сверит с закреплённым SHA-256. Управление: `sudo sunduk-install --update` и `sudo sunduk-install --uninstall`. Исходник установщика — [`deploy/install.sh`](deploy/install.sh); из исходников он требует `--source`, а релизный ассет — нет.

Проверено в v1.1.0: Ubuntu 24.04 и Debian 12 на x86_64 (чистая установка через интерактивный мастер, обновление, откат, удаление). Debian 13 и arm64 поддерживаются установщиком, но в v1.1.0 ещё не проверялись.

Пошаговая инструкция — nginx, Let's Encrypt, MariaDB 11.4, Node.js 26, hardening systemd, проверки приватности — остаётся в **[docs/SELF_HOST.md](docs/SELF_HOST.md)**.

> **Снапшоты провайдера.** Установка не отключает и не проверяет автоматические снапшоты и бэкапы вашего VPS-провайдера. Если они включены, копии диска могут хранить зашифрованный блоб и метаданные дольше срока жизни секрета — открытый текст без пяти слов остаётся нечитаемым. Подробности: [docs/SELF_HOST.md](docs/SELF_HOST.md).

## Безопасность и приватность

- Строгий CSP без inline-скриптов и стилей; `'wasm-unsafe-eval'` только для WASM.
- `X-Frame-Options: DENY`, COOP/CORP, `Referrer-Policy: no-referrer`, `Permissions-Policy`, HSTS и `Cache-Control: no-store` для API.
- Без CDN, внешних шрифтов, аналитики и сторонних запросов.
- Лимиты: 10 созданий/мин, 30 открытий/мин, 60 статусов и удалений в минуту с IP; максимум 50 000 живых записей (`503` + `Retry-After`).
- Об уязвимостях сообщайте приватно — см. [SECURITY.md](SECURITY.md). Никогда не публикуйте слова, секреты и токены в открытых issue.
- Честные ограничения: история буфера обмена ОС и заражённое устройство вне модели угроз; поддерживаются iOS 16+ и Android 10+ (iPhone 7 / iOS 15 и Android с 2 ГБ не гарантируются).

## Стек

Чистый JavaScript и WebAssembly (libsodium-wrappers-sumo) в браузере; Node.js 26 LTS (запасной 24 LTS) + Fastify 5 + MariaDB 11.4 на сервере; nginx + systemd в продакшене; PWA, service worker которого кэширует только оболочку.

## Документация

| Документ | Что внутри |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Компоненты, потоки данных, границы доверия, ёмкость |
| [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) | Активы, угрозы, меры, остаточные риски (R1–R15) |
| [PRIVACY.md](PRIVACY.md) | Что хранится, сколько, права пользователя, self-host |
| [SECURITY.md](SECURITY.md) | Как сообщить об уязвимости |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Локальный запуск, команды, стандарты, pull request |
| [docs/SELF_HOST.md](docs/SELF_HOST.md) | Установщик одной командой, ручная установка на VPS и чек-лист беты |
| [docs/CODE_STYLE.md](docs/CODE_STYLE.md) | Стандарты кода и Definition of Done |
| [design/DESIGN.md](design/DESIGN.md) | Правила интерфейса, состояния, доступность, прототип |
| [CHANGELOG.md](CHANGELOG.md) | История релизов |
| [LICENSING.md](LICENSING.md) · [TRADEMARK.md](TRADEMARK.md) | AGPL-3.0-only простыми словами; бренд и домен |
| [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) · [licenses/](licenses/README.md) | Сторонние компоненты и полные тексты лицензий |

## Разработка

```bash
npm ci
npm run lint
npm run format:check
npm test            # 69 node-тестов (интеграционные требуют MariaDB и .env)
npm run test:e2e    # Playwright Chromium
npm run words:validate
```

Требования: Node.js 24 или 26, MariaDB 11.4+ для интеграционных тестов, npm 11+. Локальный запуск — в [CONTRIBUTING.md](CONTRIBUTING.md).

## Поддержать

«Пять слов» — бесплатный сервис без рекламы и платных тарифов. Если он выручил, можно поддержать проект напрямую — без посредников и платёжных процессоров. Те же адреса показаны в приложении и лежат в [`deploy/donate-config.json`](deploy/donate-config.json); тест сверяет их с этим README.

| Монета | Сеть | Адрес |
| --- | --- | --- |
| USDT | TRON (TRC-20) | `TD1yakp8562sTpDhdztpGojHNYNvaSr1r4` |
| BTC | Bitcoin | `bc1qred9cwzduap64y4tvfcha03mhcnctllrqmlvpk` |
| GRAM | TON (The Open Network) | `UQBKl3BkWf6ys3Qs_QuS25T-dbM801nVcIsNl3ntaRzkjqSU` |
| SOL | Solana | `7yBWuZDpYn3aB5qr7oxsa2dbUW9bpEz6upnuJk7n27e9` |
| XMR | Monero | `83HEjsfZ1kaemndywuFtXMAUSdpBSCmQdH6PFRJgSNKiHgzHqvXPqF6Zdn31kxBkM3hN1C3iD2mMeBVyhUg3xNjCGW1wUS8` |
| LTC | Litecoin | `ltc1qphu3nsd4stlxt9acm60kpygkw8wysa97una6k8` |

XMR — subaddress Cake Wallet, payment ID не нужен. Адреса только для донатов.

## Лицензия

Исходный код распространяется по **GNU AGPL-3.0-only** — это OSI-лицензия открытого исходного кода. Используйте, изучайте, изменяйте, ставьте свой экземпляр, в том числе коммерчески; если вы предоставляете изменённую версию как сетевой сервис, вы должны предоставить её исходный код, а уведомления об авторских правах и лицензии — сохранять. Подробности — [LICENSE](LICENSE) и [LICENSING.md](LICENSING.md).

Название **Five Words / Пять слов**, логотип и официальный домен `fivewords.dev` не входят в лицензию кода — см. [TRADEMARK.md](TRADEMARK.md).

<p align="center"><em>All is number. Privacy is a fundamental human right. Zero-Knowledge by design.</em><br>— PifagorDev</p>
