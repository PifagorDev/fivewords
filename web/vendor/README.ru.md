# web/vendor

[English](README.md) · **Русский**

Локальная копия libsodium для браузера, без CDN.

- `libsodium-wrappers.mjs` — обёртка `libsodium-wrappers-sumo` 0.8.4 (ISC);
- `libsodium-sumo.mjs` — `libsodium-sumo` 0.8.4 (ISC), WASM внутри файла;
- лицензии — рядом.

Файлы получаются из `node_modules` командой `npm run vendor:build`.
В обёртке импорт `libsodium-sumo` заменён на относительный путь, чтобы
ES-модуль работал в браузере без сборщика и import map.

Воркер загружает эти файлы **лениво** при первом запечатывании или открытии;
первая загрузка страницы их не тянет.
