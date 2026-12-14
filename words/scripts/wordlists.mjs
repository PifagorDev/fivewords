// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Конфигурация списков слов по языкам: пути, алфавит, источники и правила.
 * Сборщик и валидатор берут всё отсюда, чтобы правила не расходились.
 *
 * Один экземпляр сайта двуязычный: words/ru.txt и words/en.txt собираются
 * независимо, но по одинаковым размерам и расстоянию Левенштейна >= 2.
 */

import { WORD_MAX_LENGTH, WORD_MIN_LENGTH } from '../../web/js/protocol.js';
import { EN_ALPHABET, RU_ALPHABET } from './wordlist-core.mjs';

/**
 * Строит регулярное выражение слова для алфавита языка.
 * Алфавиты состоят только из строчных букв, поэтому класс символов безопасен.
 *
 * @param {string} alphabet
 * @returns {RegExp}
 */
export function buildWordPattern(alphabet) {
  return new RegExp(`^[${alphabet}]{${WORD_MIN_LENGTH},${WORD_MAX_LENGTH}}$`, 'u');
}

/** Списки слов по кодам языков. Пути — относительно корня репозитория. */
export const WORDLISTS = Object.freeze({
  ru: {
    code: 'ru',
    title: 'Сборка списка слов (ru)',
    alphabet: RU_ALPHABET,
    locale: 'ru',
    wordsPath: 'words/ru.txt',
    samplePath: 'words/sample.md',
    blocklistPath: 'words/blocklist.txt',
    dictionaryPaths: ['words/source/russian_nouns.txt'],
    // Исходный список существительных приводим к нижнему регистру.
    lowercaseSource: true,
    frequencyPaths: [
      'words/source/noun_frequencies.txt',
      'words/source/ru_full.txt',
      'words/source/ru_50k.txt',
    ],
    // Производный частотный файл заменяет 29 МБ ru_full.txt и делает сборку
    // воспроизводимой; создаётся только при наличии полного файла.
    derivedFrequency: {
      outputPath: 'words/source/noun_frequencies.txt',
      fullFrequencyPath: 'words/source/ru_full.txt',
    },
    // Как и раньше, частота не отсекает кандидатов: все выбранные слова
    // и так имеют ненулевую частоту, но проверка списка это только сообщает.
    requireFrequency: false,
  },
  en: {
    code: 'en',
    title: 'Сборка списка слов (en)',
    alphabet: EN_ALPHABET,
    locale: 'en',
    wordsPath: 'words/en.txt',
    samplePath: 'words/sample-en.md',
    blocklistPath: 'words/blocklist-en.txt',
    dictionaryPaths: ['words/source/en/scowl60.txt'],
    // В ESDB есть имена собственные с заглавной буквы: берём только строчные
    // слова, иначе в список попадут имена и названия.
    lowercaseSource: false,
    frequencyPaths: ['words/source/en/en_50k.txt'],
    derivedFrequency: null,
    // Английский словарь большой: берём только слова с ненулевой частотой,
    // иначе в список попадут редкие и устаревшие слова без употребления.
    requireFrequency: true,
  },
});

/**
 * Возвращает конфиг одного языка из аргументов CLI.
 *
 * @param {string[]} argv - обычно process.argv.
 * @param {string} [fallbackCode] - язык по умолчанию.
 * @returns {(typeof WORDLISTS)[keyof typeof WORDLISTS]}
 */
export function parseLangArg(argv, fallbackCode = 'ru') {
  const index = argv.indexOf('--lang');
  const code = index === -1 ? fallbackCode : argv[index + 1];
  const config = WORDLISTS[code];
  if (!config) {
    throw new Error(
      `Неизвестный язык «${code ?? ''}». Доступны: ${Object.keys(WORDLISTS).join(', ')}.`,
    );
  }
  return config;
}

/**
 * Возвращает конфиги для проверки: один язык из --lang или оба сразу.
 *
 * @param {string[]} argv
 * @returns {Array<(typeof WORDLISTS)[keyof typeof WORDLISTS]>}
 */
export function selectWordlists(argv) {
  const index = argv.indexOf('--lang');
  if (index === -1) return Object.values(WORDLISTS);
  return [parseLangArg(argv)];
}
