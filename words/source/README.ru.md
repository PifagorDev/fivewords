# words/source

<img src="../../docs/flags/en.svg" width="18" height="12" alt=""> [English](README.md) <img src="../../docs/flags/ru.svg" width="18" height="12" alt=""> **Русский**

Исходные данные для сборки списков. Файлы нужны только для `words:build` и
`words:validate`; в браузер они не попадают. Пути в таблицах — относительно
этого каталога.

## Русский список

| Файл | Источник | Лицензия | SHA-256 |
| --- | --- | --- | --- |
| `russian_nouns.txt` | [Harrix/Russian-Nouns](https://github.com/Harrix/Russian-Nouns), `dist/russian_nouns.txt` | MIT, текст в `Harrix-Russian-Nouns-LICENSE.md` | `661949699919aa968dd0033f7bdd8abbe4db09d161b565f3f0181283fd0d0da7` |
| `ru_50k.txt` | [hermitdave/FrequencyWords](https://github.com/hermitdave/FrequencyWords), `content/2018/ru/ru_50k.txt` | MIT для кода репозитория; частотные данные — CC BY-SA 4.0 (по README), текст в `../LICENSE` | `6095f507cc167488ec66ada5a85ac50433503a08ad24a07c6eabdf54352c4e7f` |
| `noun_frequencies.txt` | производный от `content/2018/ru/ru_full.txt` (FrequencyWords) | CC BY-SA 4.0 | `0c0f7076aa27fb779648fe572a80816c3b15e62f2cb3d729a53b463b415b3f27` |

## Английский список

| Файл | Источник | Лицензия | SHA-256 |
| --- | --- | --- | --- |
| `en/scowl60.txt` | English Speller Database (ESDB), [app.aspell.net](https://app.aspell.net/create), `max_size=60`, `spelling=US` | MIT-like, текст в `../en/COPYRIGHT-ESDB.txt` | `3c45bb8fc1a8078ea0d12be09014f5642b3818a2e09997991ee6805a8ae78f50` |
| `en/en_50k.txt` | [hermitdave/FrequencyWords](https://github.com/hermitdave/FrequencyWords), `content/2018/en/en_50k.txt` | CC BY-SA 4.0 (данные), MIT (код репозитория) | `5351ff405b1126ef555791dd4d9798a48e3e9a501a9fc481a9da957752cfb458` |

Параметры генерации ESDB, лицензии, атрибуция и SHA-256 результатов —
`words/en/README.md`. Лицензия производных списков — `words/LICENSE`
(CC BY-SA 4.0). Тексты MIT и CC BY для источников лежат в `words/en/` и
`words/source/`.

`noun_frequencies.txt` — только начальные формы существительных с частотами,
извлечённые из полного `ru_full.txt` (29 МБ, 1 423 050 строк). Полный файл
в репозиторий не входит: он в `.gitignore` и нужен лишь для обновления
производного файла. Скачать при необходимости:

```powershell
curl.exe -L -o words/source/ru_full.txt `
  https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/ru/ru_full.txt
```

Скачано 04.12.2026 (русские источники) и 13.12.2026 (английские).
Пересборка воспроизводима: при тех же исходниках и блоклистах получаются
те же `words/ru.txt` и `words/en.txt`.
