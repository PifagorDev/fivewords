// SPDX-License-Identifier: AGPL-3.0-only

import { WORDS_COUNT } from './protocol.js';
import { detectPhraseScript, detectWordScript, normalizeWord } from './word-script.js';

/**
 * Пять слотов слов — общий модуль для экрана получения записки и входа в
 * комнату. Поведение: вставка раскладывает слова по очереди с шагом 110 мс,
 * слово из списка получает галочку, Backspace возвращает к предыдущему полю.
 */

// Разделители слов во фразе: пробелы и знаки, которые встречаются при копировании.
const SEPARATORS = /[\s,.;:\-–—]+/u;
const TRAILING_SEPARATOR = /[\s,.;:\-–—]$/u;
const SLOT_STEP_MS = 110;

/**
 * Разбивает строку на слова в каноническом виде.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function splitWords(text) {
  return String(text ?? '')
    .split(SEPARATORS)
    .map(normalizeWord)
    .filter(Boolean);
}

/**
 * Разбирает значение поля слота. Firefox на Android может вставить всю фразу
 * не событием paste, а обычным вводом — тогда слова нужно разложить по слотам,
 * а не оставлять фразу целиком в первом поле (отзыв 22.12.2026).
 *
 * @param {string} raw - значение поля после ввода.
 * @returns {{ current: string, rest: string[], trailingSeparator: boolean }}
 */
export function planSlotInput(raw) {
  const value = String(raw ?? '');
  const tokens = splitWords(value);
  return {
    current: tokens[0] ?? '',
    rest: tokens.slice(1),
    trailingSeparator: tokens.length > 0 && TRAILING_SEPARATOR.test(value),
  };
}

/**
 * Подключает пять слотов к DOM-контейнеру и возвращает управление экраном.
 *
 * @param {object} options
 * @param {Element} options.container - контейнер `.slots` с пятью `.slot`.
 * @param {Element} options.hint - строка-подсказка под слотами.
 * @param {HTMLButtonElement} options.submit - кнопка, активная при пяти словах.
 * @param {(key: string, vars?: Record<string, string|number>) => string} options.t - локализация.
 * @param {(lang: string) => Promise<Set<string>>} options.getWordSet - список слов языка.
 * @param {boolean} [options.reducedMotion]
 * @param {(complete: boolean) => void} [options.onStateChange]
 */
export function createWordSlots({
  container,
  hint,
  submit,
  t,
  getWordSet,
  reducedMotion = false,
  onStateChange = null,
}) {
  const slots = [...container.querySelectorAll('.slot')];
  const inputs = slots.map((slot) => slot.querySelector('input'));

  /**
   * Проверяет слово в слоте по списку его алфавита.
   * После ожидания сверяет значение: быстрый ввод не должен перебивать результат.
   *
   * @param {number} index
   * @param {boolean} [final]
   */
  async function markSlot(index, final = false) {
    const input = inputs[index];
    const value = normalizeWord(input.value);
    const script = detectWordScript(value);
    let known = false;

    if (value && (script === 'ru' || script === 'en')) {
      try {
        const set = await getWordSet(script);
        if (normalizeWord(input.value) !== value) return;
        known = set.has(value);
      } catch {
        if (normalizeWord(input.value) !== value) return;
      }
    }

    slots[index].classList.toggle('ok', known);
    slots[index].classList.toggle('bad', Boolean(final && value && !known));
    slots[index].firstElementChild.textContent = known ? '✓' : String(index + 1);
    update();
  }

  /**
   * Текущие значения слотов и язык фразы без побочных эффектов.
   *
   * @returns {{ values: string[], script: 'ru'|'en'|'mixed'|'invalid'|null }}
   */
  function readState() {
    const values = inputs.map((input) => normalizeWord(input.value));
    return { values, script: detectPhraseScript(values) };
  }

  /** Обновляет подсказку и доступность кнопки; возвращает разобранное состояние. */
  function update() {
    const { values, script } = readState();
    const count = values.filter(Boolean).length;
    const allFilled = count === WORDS_COUNT;
    const allOk = slots.every((slot) => slot.classList.contains('ok'));
    // Все пять заполнены настоящими буквами, но часть слов не из списка:
    // показываем причину, а не «Определён русский список слов».
    const unknown = allFilled && !allOk && (script === 'ru' || script === 'en');

    let text = t('recv.filled', { count, total: WORDS_COUNT });
    let bad = false;
    if (allFilled) {
      if (script === 'mixed') {
        text = t('recv.mixed');
        bad = true;
      } else if (script === 'invalid') {
        text = t('recv.invalid');
        bad = true;
      } else if (unknown) {
        text = t('recv.unknown');
        bad = true;
      } else if (script === 'ru') text = t('recv.detectedRu');
      else if (script === 'en') text = t('recv.detectedEn');
    }

    hint.textContent = text;
    hint.classList.toggle('bad', bad);
    slots.forEach((slot, index) => {
      const invalid = unknown && values[index] !== '' && !slot.classList.contains('ok');
      if (invalid) inputs[index].setAttribute('aria-invalid', 'true');
      else inputs[index].removeAttribute('aria-invalid');
    });
    const complete = allFilled && allOk && (script === 'ru' || script === 'en');
    submit.disabled = !complete;
    if (onStateChange) onStateChange(complete);
    return { values, count, script, complete };
  }

  function clear() {
    inputs.forEach((input, index) => {
      input.value = '';
      slots[index].classList.remove('ok', 'bad', 'fill');
      slots[index].firstElementChild.textContent = String(index + 1);
    });
    update();
  }

  /**
   * Раскладывает слова из текста по слотам начиная с позиции from.
   * Если слов больше пяти, берутся только слова из списка определённого языка.
   *
   * @param {string} text
   * @param {number} [from]
   */
  async function fill(text, from = 0) {
    const tokens = splitWords(text);
    if (tokens.length === 0) return;

    const script = detectPhraseScript(tokens);
    let known = [];
    if (script === 'ru' || script === 'en') {
      try {
        const set = await getWordSet(script);
        known = tokens.filter((word) => set.has(word));
      } catch {
        known = [];
      }
    }

    const chosen = (known.length > 0 ? known : tokens).slice(0, WORDS_COUNT - from);
    if (chosen.length === 0) return;

    if (from === 0) clear();

    for (const [offset, word] of chosen.entries()) {
      const index = from + offset;
      inputs[index].value = word;
      slots[index].classList.remove('fill');
      void slots[index].offsetWidth;
      slots[index].style.setProperty('--d', `${reducedMotion ? 0 : offset * SLOT_STEP_MS}ms`);
      slots[index].classList.add('fill');
      await markSlot(index);
    }

    update();
    const next = from + chosen.length;
    if (next < WORDS_COUNT) inputs[next].focus();
    else document.activeElement?.blur();
  }

  /**
   * Вставляет слова из буфера обмена.
   *
   * @returns {Promise<'empty'|'filled'|'denied'>}
   */
  async function pasteFromClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text || splitWords(text).length === 0) return 'empty';
      await fill(text, 0);
      return 'filled';
    } catch {
      inputs[0]?.focus();
      return 'denied';
    }
  }

  /** Перепроверяет все слоты (например, после смены языка или возврата на экран). */
  function refresh() {
    inputs.forEach((_, index) => void markSlot(index));
    update();
  }

  function focusFirst() {
    inputs[0]?.focus();
  }

  inputs.forEach((input, index) => {
    input.addEventListener('input', () => {
      const raw = input.value;
      const plan = planSlotInput(raw);
      // Мобильная вставка без события paste: фраза пришла обычным вводом —
      // первое слово остаётся в текущем слоте, остальные раскладываются дальше.
      if (plan.rest.length > 0) {
        input.value = plan.current;
        void markSlot(index);
        void fill(plan.rest.join(' '), index + 1);
        return;
      }
      if (plan.trailingSeparator && index < WORDS_COUNT - 1) {
        input.value = plan.current;
        void markSlot(index);
        inputs[index + 1].focus();
        return;
      }
      if (plan.current !== input.value) input.value = plan.current;
      void markSlot(index);
    });
    input.addEventListener('blur', () => void markSlot(index, true));
    input.addEventListener('keydown', (event) => {
      if ([' ', ',', ';', 'Enter'].includes(event.key)) {
        event.preventDefault();
        void markSlot(index, true);
        if (index < WORDS_COUNT - 1) inputs[index + 1].focus();
      } else if (event.key === 'Backspace' && input.value === '' && index > 0) {
        event.preventDefault();
        inputs[index - 1].focus();
      }
    });
    input.addEventListener('paste', (event) => {
      const text = event.clipboardData?.getData('text') ?? '';
      // Если браузер не отдал данные буфера (Firefox Android), не мешаем
      // обычной вставке: input-обработчик разложит слова по слотам.
      if (!text) return;
      event.preventDefault();
      const tokens = splitWords(text);
      const from = index === 0 || tokens.length >= WORDS_COUNT ? 0 : index;
      void fill(text, from);
    });
  });

  return {
    inputs,
    clear,
    update,
    refresh,
    fill,
    readState,
    pasteFromClipboard,
    focusFirst,
  };
}
