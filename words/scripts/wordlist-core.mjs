// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Общие функции сборки (build-wordlist) и проверки (validate-wordlist).
 * Держим правила в одном месте, чтобы сборка и валидатор не расходились.
 */

import { existsSync, readFileSync } from 'node:fs';

/** Русский алфавит без ё: слова с ё в список не попадают. */
export const RU_ALPHABET = 'абвгдежзийклмнопрстуфхцчшщъыьэюя';

/** Английский алфавит: только строчные латинские буквы. */
export const EN_ALPHABET = 'abcdefghijklmnopqrstuvwxyz';

/** Алфавит русского списка по умолчанию: им пользуются старые вызовы. */
export const ALPHABET = RU_ALPHABET;

/**
 * Выбирает частотный список: сначала производный по существительным,
 * затем полный ru_full.txt, затем компактный ru_50k.txt.
 * Так сборка воспроизводима и без 29 МБ исходника.
 *
 * @param {string[]} paths - пути в порядке приоритета.
 * @returns {string} первый существующий путь.
 */
export function resolveFrequenciesPath(paths) {
  for (const path of paths) {
    if (existsSync(path)) return path;
  }
  return paths[paths.length - 1];
}

/**
 * Читает текстовый файл построчно: без BOM, пустых строк и пробелов по краям.
 *
 * @param {string} path - абсолютный путь к файлу.
 * @returns {string[]}
 */
export function readLines(path) {
  return readFileSync(path, 'utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/**
 * Загружает запрещённые слова: по одному в строке, строки с # — комментарии.
 *
 * @param {string} path - абсолютный путь к blocklist.txt.
 * @returns {Set<string>}
 */
export function loadBlocklist(path) {
  return new Set(
    readLines(path)
      .filter((line) => !line.startsWith('#'))
      .map((line) => line.toLowerCase()),
  );
}

/**
 * Загружает частоты словоформ FrequencyWords.
 *
 * @param {string} path - абсолютный путь к ru_50k.txt.
 * @returns {Map<string, number>}
 */
export function loadFrequencies(path) {
  const frequencies = new Map();
  for (const line of readLines(path)) {
    const [word, count] = line.split(/\s+/);
    if (!word || !count) continue;
    const value = Number.parseInt(count, 10);
    if (Number.isFinite(value)) frequencies.set(word.toLowerCase(), value);
  }
  return frequencies;
}

/**
 * Перебирает все слова на расстоянии Левенштейна 1: замены, удаления, вставки.
 *
 * @param {string} word
 * @param {string} [alphabet] - алфавит языка; по умолчанию русский.
 * @returns {Generator<string>}
 */
export function* distanceOneVariants(word, alphabet = ALPHABET) {
  for (let index = 0; index < word.length; index += 1) {
    for (const letter of alphabet) {
      if (letter !== word[index]) {
        yield word.slice(0, index) + letter + word.slice(index + 1);
      }
    }
    yield word.slice(0, index) + word.slice(index + 1);
  }
  for (let index = 0; index <= word.length; index += 1) {
    for (const letter of alphabet) {
      yield word.slice(0, index) + letter + word.slice(index);
    }
  }
}

/**
 * Проверяет, есть ли среди уже выбранных слов слово на расстоянии 1.
 * Так мы гарантируем Левенштейна ≥ 2 без попарного сравнения всех слов.
 *
 * @param {string} word - проверяемое слово.
 * @param {Set<string>} chosen - уже выбранные слова.
 * @param {string} [alphabet] - алфавит языка; по умолчанию русский.
 * @returns {boolean}
 */
export function hasCloseWord(word, chosen, alphabet = ALPHABET) {
  for (const variant of distanceOneVariants(word, alphabet)) {
    if (chosen.has(variant)) return true;
  }
  return false;
}

/**
 * Считает пары слов с расстоянием Левенштейна 1. Каждая пара считается один раз.
 *
 * @param {string[]} words
 * @param {string} [alphabet] - алфавит языка; по умолчанию русский.
 * @returns {number}
 */
export function countClosePairs(words, alphabet = ALPHABET) {
  const set = new Set(words);
  let pairs = 0;
  for (const word of words) {
    for (const variant of distanceOneVariants(word, alphabet)) {
      if (set.has(variant)) pairs += 1;
    }
  }
  return pairs / 2;
}
