# web/vendor

English · [Русский](README.ru.md)

Local copy of libsodium for the browser, no CDN.

- `libsodium-wrappers.mjs` — wrapper `libsodium-wrappers-sumo` 0.8.4 (ISC);
- `libsodium-sumo.mjs` — `libsodium-sumo` 0.8.4 (ISC), WASM inside the file;
- licences are next to them.

The files are produced from `node_modules` with `npm run vendor:build`. In the wrapper the `libsodium-sumo` import is replaced with a relative path so the ES module works in the browser without a bundler or an import map.

The worker loads these files **lazily** on the first sealing or opening; the first page load does not pull them.
