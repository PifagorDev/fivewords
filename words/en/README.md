# English word list

<img src="../../docs/flags/en.svg" width="18" height="12" alt=""> **English** <img src="../../docs/flags/ru.svg" width="18" height="12" alt=""> [Русский](README.ru.md)

`words/en.txt` — exactly 7776 English words, one per line, lowercase, only `a–z`, length 4–9. Five words give about 64.6 bits.

**Status:** approved as v1 on 13.12.2026. The project author personally reviewed the English words and confirmed everything is fine. No independent native-speaker proofreading was done — a deliberate exception to the original plan. The list is frozen; changes only by a separate decision, remarks go into `words/blocklist-en.txt`, then the build is repeated.

## Sources

| File | Source | Licence |
| --- | --- | --- |
| `words/source/en/scowl60.txt` | English Speller Database (ESDB, formerly SCOWL v2), [app.aspell.net](https://app.aspell.net/create), `max_size=60`, `spelling=US`, diacritics strip | MIT-like, text in `COPYRIGHT-ESDB.txt` |
| `words/source/en/en_50k.txt` | [hermitdave/FrequencyWords](https://github.com/hermitdave/FrequencyWords), `content/2018/en/en_50k.txt`, OpenSubtitles2018 corpus | MIT for the repository code; frequency data — CC BY-SA 4.0 (per the repository README), text in `../../LICENSE` |
| `words/blocklist-en.txt` | curated list; base — [LDNOOBW](https://github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words) | CC BY-SA 4.0 for the curation (`words/` data); included LDNOOBW terms — CC BY 4.0, text in `LICENSE-LDNOOBW-CC-BY-4.0.txt` |

ESDB was generated on 13.12.2026; the file records the revisions `ESDB Git Revision: Thu Dec 3 19:08:18 2026 -0500 [92f7c7b]` and `App Git Revision: Sun Dec 6 21:44:43 2026 -0500 [cb27e14]`. Generation can be repeated at `app.aspell.net/create` with the same parameters; the SHA-256 below pins the result.

## Selection rules

- exactly 7776 words, all unique;
- lowercase `a–z` only, 4–9 letters; ESDB capitalised lines (proper nouns) are dropped rather than lowercased;
- a candidate must be in ESDB and have a non-zero frequency in `en_50k.txt`;
- `words/blocklist-en.txt` — 985 words: profanity and sexual terms, violence and weapons, medicine and mental health, addictions, politics and religion, function words, subtitle noise and brands; extended after reviews and remarks;
- Levenshtein distance ≥ 2 between any two words: **0 pairs** at distance 1, concession (a) was not needed;
- frequent words first: minimum 689, median 2744 in `en_50k.txt`;
- lengths: 4 — 458, 5 — 1000, 6 — 1523, 7 — 1759, 8 — 1641, 9 — 1395.

## Build

```powershell
npm run words:build:en          # source + blocklist-en.txt → en.txt
npm run words:validate -- --lang en
```

No network is needed: the sources live in `words/source/en/`. The build is deterministic — the same sources and blocklist give the same `en.txt`. The build also creates a local `words/sample-en.md` — 300 words evenly across the alphabet for review and remarks (not in the repository); no independent native-speaker proofreading was done.

## SHA-256

| File | SHA-256 |
| --- | --- |
| `words/en.txt` | `e45248762c3fb065574f940644abec6d64a24e097ac6bf760a6e520fbbd3810a` |
| `words/blocklist-en.txt` | `209b4b24ce735fc6e21597785529bbbcec56d44595ffbcf95daf8ac1a8f49276` |
| `words/source/en/scowl60.txt` | `3c45bb8fc1a8078ea0d12be09014f5642b3818a2e09997991ee6805a8ae78f50` |
| `words/source/en/en_50k.txt` | `5351ff405b1126ef555791dd4d9798a48e3e9a501a9fc481a9da957752cfb458` |

## Licences and attribution

- The lists `words/ru.txt`, `words/en.txt` and samples are derived data distributed under **CC BY-SA 4.0**: `words/LICENSE`.
- Attribution: FrequencyWords (Hermit Dave, OpenSubtitles2018), English Speller Database (Kevin Atkinson), LDNOOBW (Shutterstock).
- ESDB: text `COPYRIGHT-ESDB.txt`; FrequencyWords: MIT text `LICENSE-FrequencyWords-MIT.txt`; LDNOOBW: `LICENSE-LDNOOBW-CC-BY-4.0.txt`.
- The application code stays `AGPL-3.0-only`; the data in `words/` has a separate CC BY-SA 4.0 licence, as the project rule allows.
- Machine translation and transliteration of the list are forbidden.
