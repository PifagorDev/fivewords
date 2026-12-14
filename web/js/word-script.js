// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Определение языка слов по алфавиту: кириллица — русский список,
 * латиница — английский. Сервер язык не знает; это чисто клиентская проверка.
 *
 * Транслитерации нет: слово должно целиком состоять из букв одного алфавита.
 */

const RU_WORD = /^[а-яё]+$/u;
const EN_WORD = /^[a-z]+$/u;

/**
 * Приводит слово к каноническому виду: нижний регистр, ё → е, без пробелов.
 *
 * @param {string} value
 * @returns {string}
 */
export function normalizeWord(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/ё/gu, 'е')
    .trim();
}

/**
 * Определяет алфавит одного слова.
 *
 * @param {string} value
 * @returns {'ru'|'en'|'invalid'|null} null — пустое слово.
 */
export function detectWordScript(value) {
  const word = normalizeWord(value);
  if (!word) return null;
  if (RU_WORD.test(word)) return 'ru';
  if (EN_WORD.test(word)) return 'en';
  return 'invalid';
}

/**
 * Определяет общий язык фразы: все слова должны быть на одном алфавите.
 *
 * @param {string[]} words
 * @returns {'ru'|'en'|'mixed'|'invalid'|null} null — слов нет.
 */
export function detectPhraseScript(words) {
  const scripts = words.map(detectWordScript).filter((script) => script !== null);
  if (scripts.length === 0) return null;
  const unique = new Set(scripts);
  if (unique.has('invalid')) return 'invalid';
  return unique.size === 1 ? scripts[0] : 'mixed';
}
