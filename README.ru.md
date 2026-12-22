<p align="center">
  <img src="docs/media/hero-ru.png" alt="Пять слов — секрет без ссылки" width="100%">
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Русский</b>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-22d3c5?style=flat-square&labelColor=0b1f33" alt="Лицензия: AGPL-3.0-only"></a>
  <a href="https://github.com/PifagorDev/fivewords/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/PifagorDev/fivewords/ci.yml?branch=main&style=flat-square&label=CI" alt="CI"></a>
  <img src="https://img.shields.io/badge/node-22%20%7C%2024%20%7C%2026-3b8cff?style=flat-square&labelColor=0b1f33&logo=node.js&logoColor=white" alt="Node 22 | 24 | 26">
  <img src="https://img.shields.io/badge/PWA-ready-14b8c4?style=flat-square&labelColor=0b1f33" alt="PWA">
  <a href="https://fivewords.dev"><img src="https://img.shields.io/badge/demo-fivewords.dev-4ade9a?style=flat-square&labelColor=0b1f33" alt="Живое демо"></a>
  <a href="https://github.com/PifagorDev/fivewords/releases"><img src="https://img.shields.io/github/v/release/PifagorDev/fivewords?style=flat-square&labelColor=0b1f33&color=22d3c5" alt="Релиз"></a>
</p>

# Пять слов

**Сервис передачи секретов, построенный вокруг пяти слов вместо ссылки.**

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

Полная история и принципы — в **[MANIFESTO.ru.md](MANIFESTO.ru.md)**.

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

«Пять слов» работают одним двуязычным экземпляром на вашем сервере. Два поддерживаемых способа:

- **Docker** — для любого сервера, в том числе где уже работают nginx, Caddy, Traefik, другая база или контейнеры. На хост ничего не ставится, чужие сервисы не трогаются. Нужен Docker Engine с плагином compose (и `git` для клонирования ниже).
- **Установщик одной командой** — для чистой Linux-виртуалки, целиком отданной «Пяти словам»: Ubuntu 22.04/24.04/26.04 LTS или Debian 12/13, x86_64 или arm64, 2 ГБ RAM, 15+ ГБ SSD (рекомендуется 20 ГБ), публичный IPv4, порты 80/443, домен с A-записью на сервер, systemd.

### Docker (рекомендуется; работает рядом с существующими сервисами)

```bash
git clone --depth 1 --branch v1.2.0 https://github.com/PifagorDev/fivewords.git
cd fivewords
./deploy/docker/up.sh secret.example.com
```

`up.sh` сам определяет режим по портам 80/443. Если они свободны — запускает приложение, MariaDB 11.4 и Caddy, который сам получает и продлевает сертификат Let's Encrypt. Если заняты (уже есть реверс-прокси) — запускает только приложение и MariaDB, публикует приложение на `127.0.0.1:3000` (или следующем свободном порту 3000–3020), сохраняет готовые сниппеты с подставленным доменом в `.fivewords-snippets/` и печатает их для nginx, Caddy и Traefik; чужая конфигурация прокси не редактируется; на хосте с nginx и certbot `sudo ./deploy/docker/up.sh secret.example.com --setup-nginx` может сам добавить отдельный файл сайта nginx (с `nginx -t` и откатом при ошибке). Секреты один раз генерируются в `.env` (0600) и не печатаются; данные лежат в именованных томах. Остановка — `./deploy/docker/up.sh --down` (с `--volumes` — удалить базу и сертификаты). Полное руководство и примеры: **[docs/DOCKER.ru.md](docs/DOCKER.ru.md)**.

### Установка одной командой (v1.2.0, чистый VPS)

Скачайте установщик, сверьте SHA-256 и запустите:

```bash
curl -fsSLO https://github.com/PifagorDev/fivewords/releases/download/v1.2.0/install.sh && curl -fsSLO https://github.com/PifagorDev/fivewords/releases/download/v1.2.0/SHA256SUMS.txt && sha256sum -c --ignore-missing SHA256SUMS.txt && sudo bash install.sh
```

Интерактивный мастер спросит домен и необязательный email для Let's Encrypt, покажет сводку и попросит подтверждение до любых изменений. Он установит Node.js 26.14.0 (закреплён и проверяется по SHA-256), MariaDB 11.4, nginx, сертификат Let's Encrypt, systemd-сервис с hardening и правила firewall; сгенерирует случайные секреты, не выводя их; и проверит сайт, API, заголовки, права БД и логи. Релизный архив установщик скачает сам и сверит с закреплённым SHA-256. Управление: `sudo fivewords-install --update` и `sudo fivewords-install --uninstall`. Исходник установщика — [`deploy/install.sh`](deploy/install.sh); из исходников он требует `--source`, а релизный ассет — нет.

Установщик проверен на Ubuntu 22.04, Ubuntu 24.04, Ubuntu 26.04, Debian 12 и Debian 13 x86_64 (чистая установка, проверки, обновление, откат, удаление); на Debian 13 и Ubuntu 26.04 он ставит MariaDB 11.8 LTS из репозитория дистрибутива. arm64 поддерживается установщиком, но ещё не проверялся.

Пошаговая инструкция — nginx, Let's Encrypt, MariaDB 11.4/11.8, Node.js, hardening systemd, проверки приватности — остаётся в **[docs/SELF_HOST.ru.md](docs/SELF_HOST.ru.md)**.

> **Снапшоты провайдера.** Установка не отключает и не проверяет автоматические снапшоты и бэкапы вашего VPS-провайдера. Если они включены, копии диска могут хранить зашифрованный блоб и метаданные дольше срока жизни секрета — открытый текст без пяти слов остаётся нечитаемым. Подробности: [docs/SELF_HOST.ru.md](docs/SELF_HOST.ru.md).

## Безопасность и приватность

- Строгий CSP без inline-скриптов и стилей; `'wasm-unsafe-eval'` только для WASM.
- `X-Frame-Options: DENY`, COOP/CORP, `Referrer-Policy: no-referrer`, `Permissions-Policy`, HSTS и `Cache-Control: no-store` для API.
- Без CDN, внешних шрифтов, аналитики и сторонних запросов.
- Лимиты: 10 созданий/мин, 30 открытий/мин, 60 статусов и удалений в минуту с IP; максимум 50 000 живых записей (`503` + `Retry-After`).
- Об уязвимостях сообщайте приватно — см. [SECURITY.md](SECURITY.md). Никогда не публикуйте слова, секреты и токены в открытых issue.
- Честные ограничения: история буфера обмена ОС и заражённое устройство вне модели угроз; поддерживаются iOS 16+ и Android 10+ (iPhone 7 / iOS 15 и Android с 2 ГБ не гарантируются).

## Стек

Чистый JavaScript и WebAssembly (libsodium-wrappers-sumo) в браузере; Node.js 22 / 24 / 26 LTS (все проверяются в CI; установщик ставит закреплённый Node.js 26.14.0 с SHA-256) + Fastify 5 + MariaDB 11.4 LTS (11.8 LTS на Debian 13 и Ubuntu 26.04) на сервере; nginx + systemd или Docker (приложение + MariaDB + опционально Caddy) в продакшене; PWA, service worker которого кэширует только оболочку.

## Документация

Основной язык документации — английский; русские версии (`*.ru.md`) лежат рядом с каждым документом.

| Документ | Что внутри |
| --- | --- |
| [MANIFESTO.ru.md](MANIFESTO.ru.md) | Зачем существует проект: приватность, пять слов вместо ссылок и принципы, на которых он построен |
| [docs/ARCHITECTURE.ru.md](docs/ARCHITECTURE.ru.md) | Компоненты, потоки данных, границы доверия, ёмкость |
| [docs/THREAT_MODEL.ru.md](docs/THREAT_MODEL.ru.md) | Активы, угрозы, меры, остаточные риски (R1–R15) |
| [docs/DOCKER.ru.md](docs/DOCKER.ru.md) | Docker-развёртывание: режим «под ключ» с Caddy, режим рядом с существующим прокси, сниппеты, тома |
| [docs/SELF_HOST.ru.md](docs/SELF_HOST.ru.md) | Установщик одной командой, ручная установка на VPS и чек-лист беты |
| [PRIVACY.ru.md](PRIVACY.ru.md) | Что хранится, сколько, права пользователя, self-host |
| [SECURITY.ru.md](SECURITY.ru.md) | Как сообщить об уязвимости; контакты |
| [CONTRIBUTING.ru.md](CONTRIBUTING.ru.md) | Локальный запуск, команды, стандарты, pull request |
| [docs/CODE_STYLE.ru.md](docs/CODE_STYLE.ru.md) | Стандарты кода и Definition of Done |
| [design/DESIGN.ru.md](design/DESIGN.ru.md) | Правила интерфейса, состояния, доступность, прототип |
| [CHANGELOG.ru.md](CHANGELOG.ru.md) | История релизов |
| [AI_DECLARATION.ru.md](AI_DECLARATION.ru.md) | Декларация об использовании ИИ: что делал автор, что ИИ-ассистент, уровни по областям |
| [LICENSING.ru.md](LICENSING.ru.md) · [TRADEMARK.ru.md](TRADEMARK.ru.md) | AGPL-3.0-only простыми словами; бренд и домен |
| [THIRD_PARTY_NOTICES.ru.md](THIRD_PARTY_NOTICES.ru.md) · [licenses/README.ru.md](licenses/README.ru.md) | Сторонние компоненты и полные тексты лицензий |

## Разработка

```bash
npm ci
npm run lint
npm run format:check
npm test            # 86 node-тестов (интеграционные требуют MariaDB и .env)
npm run test:e2e    # Playwright Chromium
npm run words:validate
```

Требования: Node.js 22, 24 или 26, MariaDB 11.4+ для интеграционных тестов, npm 11+. Локальный запуск — в [CONTRIBUTING.ru.md](CONTRIBUTING.ru.md).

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

## Контакты

Вопросы, отзывы и всё, что требует приватного канала: Session ID `05bfb2c757cb47f5ec51b024eec8e2183aefda91ad68c387c332ef0935679d3b79`. Об уязвимостях — см. [SECURITY.ru.md](SECURITY.ru.md); никогда не публикуйте слова, секреты и токены в открытых issue.

## О названии

«Пять слов» начинали как Secret Chest / «Тайный сундук». Сундук остался логотипом и визуальным символом, а название стало «Пять слов» — пять слов вместо ссылки. Старое имя осталось только в истории и в одной константе протокола, которую нельзя менять без поломки уже созданных секретов.

## Лицензия

Исходный код распространяется по **GNU AGPL-3.0-only** — это OSI-лицензия открытого исходного кода. Используйте, изучайте, изменяйте, ставьте свой экземпляр, в том числе коммерчески; если вы предоставляете изменённую версию как сетевой сервис, вы должны предоставить её исходный код, а уведомления об авторских правах и лицензии — сохранять. Подробности — [LICENSE](LICENSE) и [LICENSING.md](LICENSING.md).

Название **Five Words / Пять слов**, логотип и официальный домен `fivewords.dev` не входят в лицензию кода — см. [TRADEMARK.md](TRADEMARK.md).

<p align="center"><em>All is number. Privacy is a fundamental human right. Zero-Knowledge by design.</em><br>— PifagorDev</p>
