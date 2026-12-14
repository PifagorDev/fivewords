// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Проверяет списки слов: размер, уникальность, длины, алфавит, блоклист,
 * происхождение из источника, частоту и расстояние Левенштейна.
 *
 * Запуск:
 *   npm run words:validate             — оба списка (ru и en);
 *   npm run words:validate -- --lang en — только английский;
 *   npm run words:validate -- --strict  — падать на парах на расстоянии 1.
 */

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { WORDLIST_SIZE } from '../../web/js/protocol.js';
import {
  countClosePairs,
  loadBlocklist,
  loadFrequencies,
  readLines,
  resolveFrequenciesPath,
} from './wordlist-core.mjs';
import { buildWordPattern, selectWordlists } from './wordlists.mjs';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MAX_REPORTED_PROBLEMS = 20;

/**
 * Печатает до MAX_REPORTED_PROBLEMS проблем, затем счётчик остальных.
 *
 * @param {string[]} problems
 */
function printProblems(problems) {
  for (const problem of problems.slice(0, MAX_REPORTED_PROBLEMS)) {
    console.error(`  - ${problem}`);
  }
  if (problems.length > MAX_REPORTED_PROBLEMS) {
    console.error(`  - и ещё ${problems.length - MAX_REPORTED_PROBLEMS}`);
  }
}

/**
 * Проверяет один список слов и печатает отчёт.
 *
 * @param {object} config - конфиг языка из wordlists.mjs.
 * @param {boolean} strict - падать ли на парах на расстоянии 1.
 * @returns {boolean} true, если проблем нет.
 */
function validateList(config, strict) {
  const absolute = (path) => join(REPO_ROOT, path);
  const pattern = buildWordPattern(config.alphabet);
  const words = readLines(absolute(config.wordsPath));
  const blocklist = loadBlocklist(absolute(config.blocklistPath));
  const dictionary = new Set(
    config.dictionaryPaths.flatMap((path) =>
      readLines(absolute(path)).map((word) => (config.lowercaseSource ? word.toLowerCase() : word)),
    ),
  );
  const frequencyPath = resolveFrequenciesPath(config.frequencyPaths.map(absolute));
  const frequencies = loadFrequencies(frequencyPath);

  const problems = [];

  if (words.length !== WORDLIST_SIZE) {
    problems.push(`размер списка ${words.length}, ожидается ${WORDLIST_SIZE}`);
  }

  const unique = new Set(words);
  if (unique.size !== words.length) {
    problems.push(`дубликатов: ${words.length - unique.size}`);
  }

  for (const word of words) {
    if (!pattern.test(word)) problems.push(`недопустимое слово: ${word}`);
    if (blocklist.has(word)) problems.push(`слово из блоклиста: ${word}`);
    if (!dictionary.has(word)) problems.push(`слова нет в источнике: ${word}`);
    if (config.requireFrequency && (frequencies.get(word) ?? 0) <= 0) {
      problems.push(`слово без частоты: ${word}`);
    }
  }

  const closePairs = countClosePairs(words, config.alphabet);
  if (closePairs > 0) {
    const message = `пар слов на расстоянии Левенштейна 1: ${closePairs}`;
    if (strict) problems.push(message);
    else console.warn(`Предупреждение: ${message} (уступка а; запусти с --strict, чтобы падать)`);
  }

  const withFrequency = words.filter((word) => (frequencies.get(word) ?? 0) > 0).length;
  const lengths = words.map((word) => [...word].length);

  console.log(config.title.replace('Сборка', 'Проверка'));
  console.log(`  частотный список: ${frequencyPath.split(/[\\/]/u).pop()}`);
  console.log(`  слов: ${words.length}`);
  console.log(`  уникальных: ${unique.size}`);
  console.log(`  длина от ${Math.min(...lengths)} до ${Math.max(...lengths)}`);
  console.log(`  с ненулевой частотой: ${withFrequency}`);
  console.log(`  пар на расстоянии 1: ${closePairs}`);

  if (problems.length > 0) {
    console.error(`Проблемы (${problems.length}):`);
    printProblems(problems);
    return false;
  }

  console.log('Список слов в порядке.');
  return true;
}

function main() {
  const strict = process.argv.includes('--strict');
  const configs = selectWordlists(process.argv);
  let failed = false;

  for (const config of configs) {
    if (!validateList(config, strict)) failed = true;
  }

  if (failed) process.exitCode = 1;
}

main();
