// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Собирает список слов выбранного языка: words/ru.txt или words/en.txt.
 *
 * Русский: 7776 существительных из Harrix/Russian-Nouns (MIT) и частоты
 * FrequencyWords (данные CC BY-SA 4.0).
 * Английский: 7776 слов из ESDB/SCOWL 60 (MIT-like) и частоты FrequencyWords
 * en_50k (данные CC BY-SA 4.0).
 *
 * Правила: 4–9 букв, только строчные буквы алфавита языка, без слов из
 * блоклиста, уникальность, расстояние Левенштейна >= 2 между любыми словами
 * (ноль пар на расстоянии 1). Приоритет — частые слова; порядок в файле
 * алфавитный.
 *
 * Если строгий отбор даёт меньше 7776 слов, применяется уступка (а)
 * по решению проекта: остаток добавляется без проверки расстояния.
 * Сборщик всегда печатает, сколько слов добавлено такой уступкой.
 *
 * Запуск:
 *   npm run words:build                 — русский список;
 *   npm run words:build -- --lang en    — английский список.
 */

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { WORDLIST_SIZE } from '../../web/js/protocol.js';
import {
  hasCloseWord,
  loadBlocklist,
  loadFrequencies,
  readLines,
  resolveFrequenciesPath,
} from './wordlist-core.mjs';
import { buildWordPattern, parseLangArg } from './wordlists.mjs';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SAMPLE_SIZE = 300;
const SAMPLE_WORDS_PER_LINE = 10;

/** Вступление к markdown-выборке: русское и английское. */
const SAMPLE_INTROS = {
  ru: (words, stats) => `# Выборка слов для просмотра

Собрано ${words.length} слов из открытых источников (источники и лицензии — в words/README.md).
Строгий отбор с Левенштейном ≥ 2 дал ${stats.strict} слов; уступкой добавлено ${stats.relaxed}.
Слов с ненулевой частотой: ${stats.withFrequency} из ${words.length}.

Полный список — words/ru.txt. Ниже ${stats.sampleLength} слов равномерно по алфавиту.

## Слова`,
  en: (words, stats) => `# English word list sample

Built from open sources: ${words.length} words. Sources, licenses and SHA-256 are in words/en/README.md.
Strict selection with Levenshtein distance ≥ 2 produced ${stats.strict}; added by fallback: ${stats.relaxed}.
Words with non-zero frequency: ${stats.withFrequency} of ${words.length}.

Full list: words/en.txt. Below are ${stats.sampleLength} words spread evenly across the alphabet.

## Words`,
};

/**
 * Путь относительно корня репозитория.
 *
 * @param {string} relativePath
 * @returns {string}
 */
function absolute(relativePath) {
  return join(REPO_ROOT, relativePath);
}

/**
 * Отбирает кандидатов из исходного словаря.
 *
 * @param {string[]} sourceWords - строки исходного файла.
 * @param {Set<string>} blocklist - запрещённые слова.
 * @param {RegExp} pattern - допустимое слово языка.
 * @param {boolean} lowercaseSource - приводить ли исходные строки к нижнему регистру.
 * @returns {{ candidates: string[], skipped: { invalid: number, blocked: number, duplicates: number } }}
 */
function collectCandidates(sourceWords, blocklist, pattern, lowercaseSource) {
  const seen = new Set();
  const candidates = [];
  const skipped = { invalid: 0, blocked: 0, duplicates: 0 };

  for (const rawWord of sourceWords) {
    // ESDB содержит имена собственные с заглавной буквы: для английского
    // списка такие строки отбрасываются, а не приводятся к нижнему регистру.
    const word = lowercaseSource ? rawWord.toLowerCase() : rawWord;
    if (!pattern.test(word)) {
      skipped.invalid += 1;
      continue;
    }
    if (blocklist.has(word)) {
      skipped.blocked += 1;
      continue;
    }
    if (seen.has(word)) {
      skipped.duplicates += 1;
      continue;
    }
    seen.add(word);
    candidates.push(word);
  }

  return { candidates, skipped };
}

/**
 * Сортирует кандидатов по убыванию частоты, затем по алфавиту языка.
 *
 * @param {string[]} candidates
 * @param {Map<string, number>} frequencies
 * @param {string} locale
 * @returns {string[]}
 */
function sortByFrequency(candidates, frequencies, locale) {
  return [...candidates].sort((left, right) => {
    const delta = (frequencies.get(right) ?? 0) - (frequencies.get(left) ?? 0);
    return delta !== 0 ? delta : left.localeCompare(right, locale);
  });
}

/**
 * Сохраняет производный частотный список только для русского языка.
 * Он заменяет 29 МБ ru_full.txt и делает сборку воспроизводимой.
 *
 * @param {object} config
 * @param {string[]} sourceWords
 * @param {Map<string, number>} frequencies
 * @param {string} frequencyPath
 * @returns {number} сколько слов записано.
 */
function writeDerivedFrequencies(config, sourceWords, frequencies, frequencyPath) {
  const derived = config.derivedFrequency;
  if (!derived) return 0;
  if (frequencyPath !== absolute(derived.fullFrequencyPath)) return 0;

  const lines = [];
  for (const rawWord of sourceWords) {
    const word = config.lowercaseSource ? rawWord.toLowerCase() : rawWord;
    const count = frequencies.get(word);
    if (count !== undefined) lines.push(`${word} ${count}`);
  }
  lines.sort();
  writeFileSync(absolute(derived.outputPath), `${lines.join('\n')}\n`, 'utf8');
  return lines.length;
}

/**
 * Жадно выбирает слова с расстоянием Левенштейна >= 2.
 *
 * @param {string[]} sorted - кандидаты по убыванию частоты.
 * @param {string} alphabet
 * @returns {string[]}
 */
function selectStrict(sorted, alphabet) {
  const chosen = [];
  const chosenSet = new Set();

  for (const word of sorted) {
    if (chosen.length === WORDLIST_SIZE) break;
    if (hasCloseWord(word, chosenSet, alphabet)) continue;
    chosen.push(word);
    chosenSet.add(word);
  }

  return chosen;
}

/**
 * Формирует markdown-выборку из 300 слов равномерно по алфавитному списку.
 *
 * @param {object} config
 * @param {string[]} words - итоговый алфавитный список.
 * @param {{ strict: number, relaxed: number, withFrequency: number }} stats
 * @returns {string}
 */
function buildSample(config, words, stats) {
  const step = Math.max(1, Math.floor(words.length / SAMPLE_SIZE));
  const sample = [];
  for (let index = 0; index < words.length && sample.length < SAMPLE_SIZE; index += step) {
    sample.push(words[index]);
  }

  const lines = sample
    .reduce((rows, word, index) => {
      if (index % SAMPLE_WORDS_PER_LINE === 0) rows.push([]);
      rows[rows.length - 1].push(word);
      return rows;
    }, [])
    .map((row) => row.join(' · '));

  const intro = SAMPLE_INTROS[config.code](words, { ...stats, sampleLength: sample.length });
  return `${intro}\n\n${lines.join('\n\n')}\n`;
}

/**
 * Печатает отчёт о сборке.
 *
 * @param {object} config
 * @param {object} report
 */
function printReport(config, report) {
  console.log(config.title);
  console.log(`  частотный список: ${report.frequencySource.split(/[\\/]/u).pop()}`);
  if (report.derivedFrequencyCount > 0) {
    console.log(`  сохранён производный частотный файл: ${report.derivedFrequencyCount} слов`);
  }
  console.log(`  строк в источнике: ${report.sourceLines}`);
  console.log(`  отброшено по формату: ${report.skipped.invalid}`);
  console.log(`  отброшено блоклистом: ${report.skipped.blocked}`);
  console.log(`  дубликатов: ${report.skipped.duplicates}`);
  console.log(`  кандидатов после фильтров: ${report.candidates}`);
  console.log(`  из них с ненулевой частотой: ${report.candidatesWithFrequency}`);
  console.log(`  строгий отбор (Левенштейн ≥ 2): ${report.strict}`);
  console.log(`  уступка (а), без проверки расстояния: ${report.relaxed}`);
  console.log(`  итог: ${report.total} слов, без частоты: ${report.withoutFrequency}`);

  if (report.relaxed > 0) {
    console.warn('ВНИМАНИЕ: часть слов добавлена без соблюдения Левенштейна ≥ 2 (уступка а).');
  }
}

function main() {
  const config = parseLangArg(process.argv);
  const pattern = buildWordPattern(config.alphabet);
  const blocklist = loadBlocklist(absolute(config.blocklistPath));
  const frequencyPath = resolveFrequenciesPath(config.frequencyPaths.map((path) => absolute(path)));
  const frequencies = loadFrequencies(frequencyPath);
  const sourceWords = config.dictionaryPaths.flatMap((path) => readLines(absolute(path)));
  const derivedFrequencyCount = writeDerivedFrequencies(
    config,
    sourceWords,
    frequencies,
    frequencyPath,
  );

  const { candidates: sourceCandidates, skipped } = collectCandidates(
    sourceWords,
    blocklist,
    pattern,
    config.lowercaseSource,
  );
  const candidates = config.requireFrequency
    ? sourceCandidates.filter((word) => (frequencies.get(word) ?? 0) > 0)
    : sourceCandidates;
  const candidatesWithFrequency = candidates.filter(
    (word) => (frequencies.get(word) ?? 0) > 0,
  ).length;
  const sorted = sortByFrequency(candidates, frequencies, config.locale);

  const chosen = selectStrict(sorted, config.alphabet);
  const strict = chosen.length;
  const chosenSet = new Set(chosen);

  if (chosen.length < WORDLIST_SIZE) {
    for (const word of sorted) {
      if (chosen.length === WORDLIST_SIZE) break;
      if (chosenSet.has(word)) continue;
      chosen.push(word);
      chosenSet.add(word);
    }
  }

  if (chosen.length < WORDLIST_SIZE) {
    console.error(
      `Недостаточно слов: получено ${chosen.length} из ${WORDLIST_SIZE}. Нужно расширить источник или правила.`,
    );
    process.exitCode = 1;
    return;
  }

  const relaxed = chosen.length - strict;
  const words = [...chosen].sort((left, right) => left.localeCompare(right, config.locale));
  const withFrequency = words.filter((word) => (frequencies.get(word) ?? 0) > 0).length;

  writeFileSync(absolute(config.wordsPath), `${words.join('\n')}\n`, 'utf8');
  writeFileSync(
    absolute(config.samplePath),
    buildSample(config, words, { strict, relaxed, withFrequency }),
    'utf8',
  );

  printReport(config, {
    sourceLines: sourceWords.length,
    skipped,
    candidates: candidates.length,
    candidatesWithFrequency,
    strict,
    relaxed,
    total: words.length,
    withoutFrequency: words.length - withFrequency,
    frequencySource: frequencyPath,
    derivedFrequencyCount,
  });
}

main();
