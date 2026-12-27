# web/

<img src="../docs/flags/en.svg" width="18" height="12" alt=""> **English** <img src="../docs/flags/ru.svg" width="18" height="12" alt=""> [Русский](README.ru.md)

v1 frontend: vanilla JavaScript, ES modules, no external CDNs.

- `index.html`, `about.html`, `offline.html` — screens from `design/prototype.html`; `about.html` remains a fallback page for direct links; `index.html` holds the SVG sprite of action icons (`i-*`) and the 32/18 brand;
- `css/tokens.css`, `css/app.css` — design package; `css/fonts.css` — local Unbounded/Onest (OFL), `css/extra.css` — new service states and the "How it works" sheet;
- `js/app.js` — interface and flows; `js/crypto-worker.js` — Argon2id, KDF, XChaCha20-Poly1305; `js/room-crypto.js` — room frame v2, per-turn keys, AD `FWROOM01`; `js/protocol.js` — shared v1 constants and `ROOM_*` (v2.0.0);
- `js/room.js` — Dialogue room flows (creation, joining by words, long-poll, statuses, timer, closing, return to the room); `js/slots.js` — shared five word slots for the note and room join (including mobile paste without a `paste` event);
- `js/sheet.js` — shared modal sheet controller (focus trap, Esc, focus restore, `inert`/`aria-hidden`, `body.no-scroll`); `js/about-sheet.js` — loads text from `about.html` into the sheet; `js/donate-sheet.js` — tabs, arrows, QR and address copying; `js/donate-data.js` — generated data;
- `js/clipboard.js` — shared copy with fallback; `js/toast.js` — shared `#toast`;
- `js/api.js`, `js/storage.js`, `js/device-check.js`, `js/worker-client.js` — API, localStorage, capability check and the worker wrapper;
- `js/i18n.js` — RU/EN locales, the language switcher and `localStorage`; `js/page-i18n.js` — localisation of `about.html`/`offline.html`; `js/word-script.js` — word alphabet detection, the word language follows the interface language automatically; strings live in the root `locales/ru.json` and `locales/en.json`;
- `assets/` — tiny WASM for the CSP check, the donation icon and QR codes; `icons/` — PNGs for the PWA;
- `fonts/` — woff2 and OFL licences;
- `vendor/` — libsodium 0.8.4, lazy-loaded (see the README inside);
- `sw.js`, `manifest.webmanifest` — PWA; the service worker does not cache the API; locales and i18n modules are part of the shell, the manifest is neutral "Five Words / Пять слов".

Service commands: `npm run vendor:build` — update libsodium, `npm run icons:build` — rebuild PNG icons from `design/icon.svg`, `npm run donate:build` — rebuild donation data and QR codes from `deploy/donate-config.json`, `npm run test:e2e` — send/receive flows, the "How it works" sheet, donations and the RU/EN switcher in Chromium.
