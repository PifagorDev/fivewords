# Five Words design: developer package

English · [Русский](DESIGN.ru.md)

The project's design. **Source of truth: `prototype.html`.** Open it on a phone and touch it: that is how the real service should look and move.

## Package contents

| File | What it is |
| --- | --- |
| `prototype.html` | Working prototype of looks and motion. Do not take logic from it: encryption and words there are demo-only. |
| `tokens.css` | Colour variables, light and dark themes, safe areas. |
| `app.css` | Styles for screens, components and the chest animation. Include after `tokens.css`. |
| `chest.svg.html` | Chest markup. Insert into the page **inline**. |
| `icon.svg` | Source PWA icon (512×512, full square). |
| `donate-config.example.json` | Example structure of the coin config for donations. The author fills in real addresses. |

## Rules

1. **The chest is inserted inline, not as an `<img>`.** Colours come from CSS variables, and the animation is driven by the `data-state` attribute on the `#chest` element.
2. **Chest states:** `idle`, `sealing`, `sealed`, `opening`, `opened`, `notfound`. Screens switch as in `prototype.html` (function `go()`: fade out, 200 ms pause, fade in).
3. **Timing.** The sealing animation runs about 2.3 s, opening about 2.2 s: this is the intended "ceremony". The real work (Argon2id) runs in parallel, and the interface waits for **the longer of the two**: the work or the animation. If the work takes longer (a weak phone), the chest stays in `sealing` or `opening` and the progress bar keeps moving. Do not shorten the animation below one second and do not stretch it artificially.
4. **Vibration.** `navigator.vibrate(12)` at the lock click (about 1.25 s from the start of sealing) and on opening (about 0.9 s), only if the API is available.
5. **Fonts.** Unbounded 500 (name and headings) and Onest 400/500/600 (text). In the prototype they are linked from Google Fonts, **the service must not do that**: download the woff2 (Cyrillic and Latin, subset), put it in `/fonts/`, connect via `@font-face` with `font-display: swap`, remove the Google links (CSP forbids them). OFL licence: add the licence text to the repository.
6. **Theme.** Light and dark switch themselves by `prefers-color-scheme`. There is no switcher.
7. **Motion.** Only `transform` and `opacity`. Do not remove the `prefers-reduced-motion` block in `app.css`.
8. **Safe areas.** Keep `viewport-fit=cover` and `env(safe-area-inset-*)` paddings.

9. **UI texts** come from the prototype: informal "you", action verbs (Send, Receive, Seal, Open, Copy). Change only by agreement.
10. **Radii** follow the hierarchy: panel 28, fields and buttons 16, chips 14. Do not unify them.
11. **Field hints** (`::placeholder`) are not grey: the interface text colour at 0.74 opacity, 0.38 on focus. The send field text (Russian UI): «Вставь ссылку, пароль или любой текст, который нужно передать»; English UI: "Paste a link, a password, or any text you want to send".
12. **CSP and inline styles.** Strict CSP (`style-src 'self'`) blocks `style=""` attributes in markup and in `innerHTML` strings. The prototype has them (gradient stops in SVG, `--i` on word chips, `--k` on sparks, the header logo). In the package `chest.svg.html` and `app.css` are already converted to classes. Move the rest like this: no `style=""` in markup or HTML strings, and user variables (`--i`, `--d`, `--mx`, `--my`) are set from code via `el.style.setProperty(...)`, which CSP allows. Take the header logo from `prototype.html`, replacing `style` with the classes `st-a1` and `st-a3`. Check: no CSP violations in the console on any screen.
13. **Not allowed:** animation libraries and icon sets, heavy background images, changing the palette and the chest look.

## Brand and icons (11.12.2026)

- The logo is a single lockup: a 32 px mark and 18 px Unbounded 500 text, 12 px gap. On a narrow screen the mark is 30–34 px, the text 17–19 px; the text does not wrap and does not shrink below 17 px.
- Under the wordmark — a thin line "A secret without a link": Onest 400, 10–11 px, colour `--mut`, no wrapping.
- Action icons — one 20×20 grid, 1.7 stroke, `currentColor`, no fill: 18 px in buttons, 16 px in text links.
- An icon is placed only where it helps to understand the action: send, receive, lock, copy, delete, back, home, refresh, info, shield. Do not duplicate the obvious and do not mix stroke weights.
- Do not use colour logos, emoji, icon sets or different styles in one interface.

## Language switcher (13.12.2026)

- In the header to the right of the brand — a RU/EN segment (`.lang-switch`): two buttons with 44×44 tap targets, the active one is an `--a1` → `--a3` gradient with white text, the inactive one is `--mut` on `--chip`.
- One bilingual site: the switcher changes the interface language and the language in which the sender gets the five words; entered words and plaintext are not erased. There is no separate word-language selector (13.12.2026). The default language is the browser language, the choice is remembered.
- Russian and English texts live in the root `locales/ru.json` and `locales/en.json`; markup uses `data-i18n`, switching happens without a page reload.

## Receiving screen: five slots

There is no grey hint text in the fields. The caption under the slots warns in a separate highlighted line: word order matters. Five numbered slots; pasting distributes the words one by one with a 110 ms step (classes `fill`, `ok`, `bad` in `app.css`); a word from the list gets a checkmark instead of its number. See the behaviour in `prototype.html`, the script block after `#cpt` (pasting, typing one by one, Backspace, counter, the "Paste from clipboard" button). In the prototype the word check is simplified (letters only, 3–9 characters); in the service check against the 7776-word list. After opening, the slots are cleared. The "Paste from clipboard" button relies on `navigator.clipboard.readText()`, which browsers may deny (inside the preview window it is forbidden): then focus moves to the first slot and a hint about long-press appears. Copying: `writeText` with an `execCommand` fallback, confirmation only on success.

Words are always shown and copied **separated by spaces**, without hyphens.

**Errors** are already drawn: `#v-nf` ("Not found or already read", the chest slams shut, the lock shudders, state `notfound`) and `#v-slow` ("Too many attempts" with a countdown; in the service take the time from `Retry-After`). In the prototype the message opens once with the same words, and reopening gives "Not found".

## Supporting the project and the footer

- **The "Buy the author a coffee" button** (`.coffee`, attribute `data-sup`): quiet, dotted border, not an accent button. It sits under the main actions on the sender's "Done" screen and on the recipient's "Message" screen. The window never opens by itself.
- **The window** (`#sheet`): a bottom sheet on a phone, a centred window on screens wider than 640 px. Closed by the × button, the Esc key and a click on the background. Focus moves inside, Tab does not leave it, and after closing focus returns to the button that opened the window. Page scrolling under the window is blocked.
- **Coin tabs** (`role="tablist"`, arrow-key switching): in v1 — USDT (TRON / TRC-20), BTC, Gram (GRAM, TON network), SOL, XMR, LTC. The name and network sit on two lines, the strip is horizontal with arrows; the list of coins, networks and addresses comes from one config at build time (`deploy/donate-config.json`, example structure — `donate-config.example.json`). In the prototype it is the `COINS` array.
- **QR** on a white plate so it scans in the dark theme too. In the prototype the QR is drawn as a pattern for looks and does not scan. In the service QR codes are generated **at build time** from the config addresses as static SVG, with no external services or scripts; the QR contains the bare address without an amount.
- Under the QR a network warning ("Send only … on the … network") — a soft danger-colour card with a shield icon, text on the left, no bright red banner; the address in a monospace font, the "Copy address" button with a copy icon (confirmation only on success).
- **The footer** (`footer.foot`): "© year name" and the AGPL-3.0-only licence line — on separate lines; `AGPL-3.0-only` does not break at hyphens (`white-space: nowrap`); the "Repository" and "Donate" links (tap targets at least 44 px). Do not move the "This is a prototype…" line into the service.
- Do not hard-code addresses in the interface code: one config, duplication in the README and a test that the build addresses match the README.
- When implementing: `#toast` must have a `z-index` above the sheet, otherwise the address-copied confirmation is not visible. Scroll locking — with the `body.no-scroll` class, not an inline style. The background under the sheet — `inert` and/or `aria-hidden`; tabs — `aria-controls`/`aria-labelledby`; `#sh-net` and `#sh-addr` — `aria-live="polite"`; a focus trap and focus restore are mandatory.

## Design implementation status (11.12.2026)

Done in stages 4 and 7:

- the "Expired" state for the sender — screen `#v-expired` and the `expired` chip modelled on "Read" and "Deleted";
- "How it works" — the same sheet as donations: header and cross pinned, text scrolls inside; `about.html` remains a fallback page for direct links;
- the "Internet needed" screen — `offline.html` and the PWA hint offline;
- the "Device not supported" screen — `#v-unsupported`: calm text without technical details or input fields, "Why?" opens the sheet;
- the "Not enough memory" screen — `#v-memory`: an honest message and advice to use another device, without weakening the parameters;
- installation for Android — the "Install app" button on the home screen via `beforeinstallprompt`.

Remaining:

- the installation hint for iPhone ("Add to Home Screen") — Safari does not show it itself;
- checking PWA installation and all screens on real iPhone/Android — stage 6.

Verified on 14.12.2026: PWA installation on real iPhone iOS 16+ and Android 10+ works (owner).

## Device check

- Before showing "Send"/"Receive", check the critical capabilities: `WebAssembly`, `Worker`, `crypto.getRandomValues`, `TextEncoder`/`TextDecoder`, `fetch`, ES modules, `isSecureContext`.
- Additionally run a tiny WASM under the strict CSP: this filters out Safari/iOS 15, which lacks `'wasm-unsafe-eval'`.
- Do not block by User-Agent, device model or year: only by actual capabilities.
- On failure — the "Device not supported" screen, without input fields; send nothing.
- Do not block 2 GB Android devices in advance: `navigator.deviceMemory` is unreliable. Allow an attempt; if Argon2id runs out of memory — the "Not enough memory" screen; do not weaken the parameters.
- Optional clipboard/serviceWorker/localStorage/vibrate do not block sending or receiving.

## PWA

- Icon from `icon.svg`: PNG 192 and 512, plus `maskable` (the mark stays inside the central 80%).
- `<meta name="theme-color">` with two values: `#eaf3fb` for the light theme and `#071a33` for the dark one (attribute `media="(prefers-color-scheme: ...)"`). In the manifest `background_color` and `theme_color`: `#071a33`.

## Design acceptance

- The prototype and the service, opened side by side on one phone, match in screens, transitions and chest motion.
- Animations hold 60 frames per second on a weak Android.
- Text contrast is not below WCAG AA in both themes.
