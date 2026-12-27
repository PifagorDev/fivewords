# web/

<img src="../docs/flags/en.svg" width="18" height="12" alt=""> [English](README.md) <img src="../docs/flags/ru.svg" width="18" height="12" alt=""> **Русский**

Фронтенд v1: чистый JavaScript, ES-модули, без внешних CDN.

- `index.html`, `about.html`, `offline.html` — экраны по `design/prototype.html`;
  `about.html` остаётся запасной страницей для прямых ссылок; в `index.html` —
  SVG-спрайт иконок действий (`i-*`) и бренд 32/18;
- `css/tokens.css`, `css/app.css` — дизайн-пакет; `css/fonts.css` — локальные
  Unbounded/Onest (OFL), `css/extra.css` — новые состояния сервиса и шторка
  «Как это устроено»;
- `js/app.js` — интерфейс и сценарии; `js/crypto-worker.js` — Argon2id,
  KDF, XChaCha20-Poly1305; `js/room-crypto.js` — рамка комнаты v2, ключи по
  ходам, AD `FWROOM01`; `js/protocol.js` — общие константы v1 и `ROOM_*` (v2.0.0);
- `js/room.js` — сценарии комнаты «Диалог» (создание, вход по словам,
  long-poll, статусы, таймер, закрытие, возврат в комнату); `js/slots.js` —
  общие пять слотов для записки и входа в комнату (включая мобильную вставку
  без события `paste`);
- `js/sheet.js` — общий контроллер модальной шторки (фокус-трап, Esc, возврат
  фокуса, `inert`/`aria-hidden`, `body.no-scroll`); `js/about-sheet.js` —
  загрузка текста из `about.html` в шторку; `js/donate-sheet.js` — вкладки,
  стрелки, QR и копирование адреса; `js/donate-data.js` — сгенерированные данные;
- `js/clipboard.js` — общее копирование с fallback; `js/toast.js` — общий `#toast`;
- `js/api.js`, `js/storage.js`, `js/device-check.js`, `js/worker-client.js` — API,
  localStorage, проверка возможностей и обёртка воркера;
- `js/i18n.js` — локали RU/EN, переключатель языка и `localStorage`; `js/page-i18n.js`
  — локализация `about.html`/`offline.html`; `js/word-script.js` — определение
  алфавита слов, язык слов автоматически следует за языком интерфейса; строки —
  в корневых `locales/ru.json` и `locales/en.json`;
- `assets/` — tiny WASM для проверки CSP, иконка и QR донатов; `icons/` — PNG для PWA;
- `fonts/` — woff2 и лицензии OFL;
- `vendor/` — libsodium 0.8.4, ленивая загрузка (см. README внутри);
- `sw.js`, `manifest.webmanifest` — PWA; API service worker не кэширует; локали
  и модули i18n входят в оболочку, манифест нейтральный «Five Words / Пять слов».

Служебные команды: `npm run vendor:build` — обновить libsodium,
`npm run icons:build` — пересобрать PNG-иконки из `design/icon.svg`,
`npm run donate:build` — пересобрать данные донатов и QR из
`deploy/donate-config.json`, `npm run test:e2e` — сценарии отправки/получения,
шторки «Как это устроено», донатов и переключения RU/EN в Chromium.
