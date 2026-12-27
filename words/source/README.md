# words/source

<img src="../../docs/flags/en.svg" width="18" height="12" alt=""> **English** <img src="../../docs/flags/ru.svg" width="18" height="12" alt=""> [Русский](README.ru.md)

Source data for building the lists. The files are only needed for `words:build` and `words:validate`; they never reach the browser. Paths in the tables are relative to this directory.

## Russian list

| File | Source | Licence | SHA-256 |
| --- | --- | --- | --- |
| `russian_nouns.txt` | [Harrix/Russian-Nouns](https://github.com/Harrix/Russian-Nouns), `dist/russian_nouns.txt` | MIT, text in `Harrix-Russian-Nouns-LICENSE.md` | `661949699919aa968dd0033f7bdd8abbe4db09d161b565f3f0181283fd0d0da7` |
| `ru_50k.txt` | [hermitdave/FrequencyWords](https://github.com/hermitdave/FrequencyWords), `content/2018/ru/ru_50k.txt` | MIT for the repository code; frequency data — CC BY-SA 4.0 (per README), text in `../LICENSE` | `6095f507cc167488ec66ada5a85ac50433503a08ad24a07c6eabdf54352c4e7f` |
| `noun_frequencies.txt` | derived from `content/2018/ru/ru_full.txt` (FrequencyWords) | CC BY-SA 4.0 | `0c0f7076aa27fb779648fe572a80816c3b15e62f2cb3d729a53b463b415b3f27` |

## English list

| File | Source | Licence | SHA-256 |
| --- | --- | --- | --- |
| `en/scowl60.txt` | English Speller Database (ESDB), [app.aspell.net](https://app.aspell.net/create), `max_size=60`, `spelling=US` | MIT-like, text in `../en/COPYRIGHT-ESDB.txt` | `3c45bb8fc1a8078ea0d12be09014f5642b3818a2e09997991ee6805a8ae78f50` |
| `en/en_50k.txt` | [hermitdave/FrequencyWords](https://github.com/hermitdave/FrequencyWords), `content/2018/en/en_50k.txt` | CC BY-SA 4.0 (data), MIT (repository code) | `5351ff405b1126ef555791dd4d9798a48e3e9a501a9fc481a9da957752cfb458` |

ESDB generation parameters, licences, attribution and result SHA-256 — `words/en/README.md`. The derived lists licence — `words/LICENSE` (CC BY-SA 4.0). MIT and CC BY texts for the sources live in `words/en/` and `words/source/`.

`noun_frequencies.txt` holds only base forms of nouns with frequencies extracted from the full `ru_full.txt` (29 MB, 1 423 050 lines). The full file is not in the repository: it is in `.gitignore` and only needed to refresh the derived file. Download when needed:

```powershell
curl.exe -L -o words/source/ru_full.txt `
  https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/ru/ru_full.txt
```

Downloaded on 04.12.2026 (Russian sources) and 13.12.2026 (English sources). Rebuilding is reproducible: the same sources and blocklists give the same `words/ru.txt` and `words/en.txt`.
