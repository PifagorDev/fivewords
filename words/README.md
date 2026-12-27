# Word lists

<img src="../docs/flags/en.svg" width="18" height="12" alt=""> **English** <img src="../docs/flags/ru.svg" width="18" height="12" alt=""> [Русский](README.ru.md)

- `ru.txt` — exactly 7776 Russian nouns in their base form, lowercase, no ё. Frozen as v1 (04.12.2026); changes only by a separate decision.
- `en.txt` — exactly 7776 English words, lowercase, `a–z`. Frozen as v1 (13.12.2026); the list was reviewed by the project author personally, no independent native-speaker proofreading was done — a deliberate exception.

Five words give about 64.6 bits. One site instance is bilingual: the word language follows the sender's interface language, the recipient types the words, and the client detects the list by alphabet. The server does not know the language.

## Sources and licences

| List | Sources | Data licence |
| --- | --- | --- |
| `ru.txt` | Harrix/Russian-Nouns (MIT) + FrequencyWords (frequencies) | CC BY-SA 4.0 |
| `en.txt` | English Speller Database / SCOWL 60 (MIT-like) + FrequencyWords en_50k | CC BY-SA 4.0 |

- FrequencyWords frequency data is distributed under CC BY-SA 4.0 (repository README); MIT covers the repository code.
- Derived lists, samples and frequency files are **CC BY-SA 4.0**: `words/LICENSE`. Attribution is in `words/en/README.md` and `words/source/README.md`.
- The blocklist `blocklist-en.txt` includes LDNOOBW terms (CC BY 4.0); curation is `words/` data under CC BY-SA 4.0.
- Machine translation and transliteration of the lists are forbidden. No independent native-speaker proofreading of the English list was done — the list was approved by the project author on 13.12.2026; proofreading can be done later by a separate decision if desired.

## Selection rules

- exactly 7776 words, all unique;
- 4–9 letters, lowercase letters of the language's alphabet only: `а–я` without ё for Russian, `a–z` for English;
- the Russian list is base forms of nouns; the English one is words from ESDB with a non-zero frequency in `en_50k.txt`; ESDB lines starting with a capital letter (proper nouns) are dropped;
- `blocklist.txt` — 824 Russian words, `blocklist-en.txt` — 985 English words: profanity, violence, medical, political, religious and function words, subtitle noise and brands;
- Levenshtein distance ≥ 2 between any two words: both lists have **0 pairs** at distance 1, concession (a) was not needed;
- frequent words first: for Russian the minimum is 13, the median 114 in full FrequencyWords; for English the minimum is 689, the median 2744 in `en_50k.txt`.

## How the build works

```powershell
npm run words:build                 # ru: source + blocklist → ru.txt
npm run words:build:en              # en: source + blocklist-en → en.txt
npm run words:validate              # both lists
npm run words:validate -- --strict  # fail on distance-1 pairs
```

No network is needed: everything lives in `words/source/`. The build is deterministic — the same sources and blocklists give the same lists.

`npm run words:build` also creates local `sample.md` and `sample-en.md` — 300 words evenly across the alphabet for review (they are not in the repository). Remarks ("remove a word", "unclear word") become lines in the blocklist, after which the build is repeated.

## Limitations

- Sources are dictionaries and frequency corpora; occasionally outdated or narrow words appear. Blocklists remove clearly unsuitable ones but do not make the list perfect.
- Russian words with ё are excluded by the task requirement.
- The English list was approved by the project author on 13.12.2026 as v1; no independent native-speaker proofreading was done — a deliberate exception to the plan.
