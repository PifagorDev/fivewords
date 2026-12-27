# Английский список слов

<img src="../../docs/flags/en.svg" width="18" height="12" alt=""> [English](README.md) <img src="../../docs/flags/ru.svg" width="18" height="12" alt=""> **Русский**

`words/en.txt` — ровно 7776 английских слов, по одному в строке, нижний
регистр, только `a–z`, длина 4–9. Пять слов дают около 64,6 бита.

**Статус:** утверждён как v1 13.12.2026. Автор проекта лично просмотрел
английские слова и подтвердил, что всё в порядке. Независимая вычитка
носителем языка не проводилась — это осознанное исключение из первоначального
плана. Список заморожен; изменения — только отдельным решением, замечания
пополняют `words/blocklist-en.txt`, после чего сборка повторяется.

## Источники

| Файл | Источник | Лицензия |
| --- | --- | --- |
| `words/source/en/scowl60.txt` | English Speller Database (ESDB, ранее SCOWL v2), [app.aspell.net](https://app.aspell.net/create), `max_size=60`, `spelling=US`, diacritics strip | MIT-like, текст в `COPYRIGHT-ESDB.txt` |
| `words/source/en/en_50k.txt` | [hermitdave/FrequencyWords](https://github.com/hermitdave/FrequencyWords), `content/2018/en/en_50k.txt`, корпус OpenSubtitles2018 | MIT для кода репозитория; частотные данные — CC BY-SA 4.0 (по README репозитория), текст в `../../LICENSE` |
| `words/blocklist-en.txt` | курируемый список; основа — [LDNOOBW](https://github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words) | CC BY-SA 4.0 для курации (данные `words/`); включённые термины LDNOOBW — CC BY 4.0, текст в `LICENSE-LDNOOBW-CC-BY-4.0.txt` |

ESDB сгенерирован 13.12.2026; в файле зафиксированы ревизии
`ESDB Git Revision: Thu Dec 3 19:08:18 2026 -0500 [92f7c7b]` и
`App Git Revision: Sun Dec 6 21:44:43 2026 -0500 [cb27e14]`.
Повторить генерацию можно на `app.aspell.net/create` с теми же параметрами;
SHA-256 списка ниже фиксирует результат.

## Правила отбора

- ровно 7776 слов, все уникальные;
- только строчные `a–z`, 4–9 букв; имена собственные с заглавной буквы
  из ESDB отбрасываются, а не приводятся к нижнему регистру;
- кандидат обязан быть в ESDB и иметь ненулевую частоту в `en_50k.txt`;
- `words/blocklist-en.txt` — 985 слов: грубые и сексуальные, насилие и
  оружие, медицина и психика, зависимости, политика и религия, служебные
  слова, мусор субтитров и бренды; пополняется по итогам просмотра и
  замечаний;
- расстояние Левенштейна ≥ 2 между любыми двумя словами: **0 пар** на
  расстоянии 1, уступка (а) не потребовалась;
- приоритет частым словам: минимум 689, медиана 2744 по `en_50k.txt`;
- длины: 4 — 458, 5 — 1000, 6 — 1523, 7 — 1759, 8 — 1641, 9 — 1395.

## Сборка

```powershell
npm run words:build:en          # source + blocklist-en.txt → en.txt
npm run words:validate -- --lang en
```

Сеть не нужна: источники лежат в `words/source/en/`. Сборка детерминирована —
те же источники и блоклист дают тот же `en.txt`. Сборка также создаёт локальный
`words/sample-en.md` — 300 слов равномерно по алфавиту для просмотра и замечаний
(в репозиторий он не входит); независимая вычитка носителем не проводилась.

## SHA-256

| Файл | SHA-256 |
| --- | --- |
| `words/en.txt` | `e45248762c3fb065574f940644abec6d64a24e097ac6bf760a6e520fbbd3810a` |
| `words/blocklist-en.txt` | `209b4b24ce735fc6e21597785529bbbcec56d44595ffbcf95daf8ac1a8f49276` |
| `words/source/en/scowl60.txt` | `3c45bb8fc1a8078ea0d12be09014f5642b3818a2e09997991ee6805a8ae78f50` |
| `words/source/en/en_50k.txt` | `5351ff405b1126ef555791dd4d9798a48e3e9a501a9fc481a9da957752cfb458` |

## Лицензии и атрибуция

- Списки `words/ru.txt`, `words/en.txt` и выборки — производные данные,
  распространяются по **CC BY-SA 4.0**: `words/LICENSE`.
- Атрибуция: FrequencyWords (Hermit Dave, OpenSubtitles2018),
  English Speller Database (Kevin Atkinson), LDNOOBW (Shutterstock).
- ESDB: текст `COPYRIGHT-ESDB.txt`; FrequencyWords: MIT-текст
  `LICENSE-FrequencyWords-MIT.txt`; LDNOOBW: `LICENSE-LDNOOBW-CC-BY-4.0.txt`.
- Код приложения остаётся `AGPL-3.0-only`; данные в `words/` — отдельная
  лицензия CC BY-SA 4.0, как разрешено правилом проекта.
- Машинный перевод и транслитерация списка запрещены.
