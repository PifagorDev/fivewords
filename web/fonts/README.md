# web/fonts

<img src="../../docs/flags/en.svg" width="18" height="12" alt=""> **English** <img src="../../docs/flags/ru.svg" width="18" height="12" alt=""> [Русский](README.ru.md)

Local fonts, no Google Fonts, no external requests.

- **Unbounded** — variable, OFL licence (`OFL-Unbounded.txt`);
- **Onest** — variable, OFL licence (`OFL-Onest.txt`).

Source: Google Fonts, CSS API with `display=swap`; the woff2 files are downloaded and connected via `web/css/fonts.css`. Latin subsets of Unbounded are not connected in v1: the first-load budget mattered more. They can be added later as a separate decision.
