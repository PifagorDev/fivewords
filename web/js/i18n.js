// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Локали интерфейса: русский и английский в одном экземпляре сайта.
 * Язык по умолчанию — язык браузера (ru → русский, иначе английский),
 * выбор пользователя запоминается в localStorage. Без GeoIP.
 */

const SUPPORTED = Object.freeze(['ru', 'en']);
const DEFAULT_LANG = 'en';
const STORAGE_KEY = 'fivewords-lang-v1';
const LOCALE_URL = (lang) => `/locales/${lang}.json`;

let currentLang = null;
let dictionary = null;
let loadToken = 0;
let switchBound = false;
const dictionaries = new Map();

/**
 * Приводит язык браузера к поддерживаемому: только ru или en.
 *
 * @param {string} value
 * @returns {'ru'|'en'}
 */
function normalizeLang(value) {
  return String(value ?? '')
    .toLowerCase()
    .startsWith('ru')
    ? 'ru'
    : 'en';
}

/**
 * Определяет стартовый язык: сохранённый выбор, иначе язык браузера.
 *
 * @returns {'ru'|'en'}
 */
export function detectLang() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (SUPPORTED.includes(saved)) return saved;
  } catch {
    // Приватный режим: выбор не сохраняется, работаем от языка браузера.
  }

  const preferred = navigator.languages?.[0] ?? navigator.language ?? '';
  return normalizeLang(preferred);
}

/**
 * Загружает и кэширует словарь языка.
 *
 * @param {'ru'|'en'} lang
 * @returns {Promise<object>}
 */
function loadDictionary(lang) {
  if (!dictionaries.has(lang)) {
    const promise = fetch(LOCALE_URL(lang), {
      cache: 'force-cache',
      credentials: 'same-origin',
    })
      .then((response) => {
        if (!response.ok) throw new Error('locale_load_failed');
        return response.json();
      })
      .catch((error) => {
        dictionaries.delete(lang);
        throw error;
      });
    dictionaries.set(lang, promise);
  }
  return dictionaries.get(lang);
}

/**
 * Ищет строку по ключу вида "home.title".
 *
 * @param {object} source
 * @param {string} key
 * @returns {string|undefined}
 */
function lookup(source, key) {
  let value = source;
  for (const part of key.split('.')) {
    if (!value || typeof value !== 'object') return undefined;
    value = value[part];
  }
  return typeof value === 'string' ? value : undefined;
}

/**
 * Возвращает перевод с подстановкой {переменных}.
 * Если ключа нет, возвращает сам ключ: так ошибка видна в тестах, а не молчит.
 *
 * @param {string} key
 * @param {Record<string, string|number>} [vars]
 * @returns {string}
 */
export function t(key, vars = {}) {
  const template = dictionary ? lookup(dictionary, key) : undefined;
  if (template === undefined) return key;
  return template.replace(/\{(\w+)\}/gu, (_, name) => String(vars[name] ?? ''));
}

/**
 * Заменяет текст элемента, не трогая дочерние элементы (иконки SVG).
 * Для элементов без текстовых узлов текст добавляется в конец.
 *
 * @param {Element} element
 * @param {string} key
 */
function applyText(element, key) {
  const text = t(key);
  const textNodes = [...element.childNodes].filter(
    (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== '',
  );

  if (textNodes.length === 0) {
    element.append(document.createTextNode(text));
    return;
  }

  textNodes[0].textContent = text;
  for (const node of textNodes.slice(1)) node.remove();
}

/**
 * Возвращает элементы внутри root (и сам root, если подходит).
 *
 * @param {Document|Element} root
 * @param {string} selector
 * @returns {Element[]}
 */
function elements(root, selector) {
  const list = [...root.querySelectorAll(selector)];
  if (root instanceof Element && root.matches(selector)) list.unshift(root);
  return list;
}

/**
 * Применяет переводы к разметке: текст, placeholder, title, aria-label,
 * заголовок вкладки и meta description.
 *
 * @param {Document|Element} [root]
 */
export function translate(root = document) {
  if (!dictionary) return;

  for (const element of elements(root, '[data-i18n]')) {
    applyText(element, element.dataset.i18n);
  }
  for (const element of elements(root, '[data-i18n-placeholder]')) {
    element.setAttribute('placeholder', t(element.dataset.i18nPlaceholder));
  }
  for (const element of elements(root, '[data-i18n-title]')) {
    element.setAttribute('title', t(element.dataset.i18nTitle));
  }
  for (const element of elements(root, '[data-i18n-aria-label]')) {
    element.setAttribute('aria-label', t(element.dataset.i18nAriaLabel));
  }

  const titleKey = document.documentElement.dataset.titleKey;
  if (titleKey) document.title = t(titleKey);

  const description = document.querySelector('meta[name="description"]');
  if (description) description.setAttribute('content', t('meta.description'));
}

/** Обновляет состояние кнопок переключателя языка. */
function updateSwitcher() {
  for (const button of document.querySelectorAll('[data-lang-switch]')) {
    const active = button.dataset.langSwitch === currentLang;
    button.setAttribute('aria-pressed', String(active));
  }
}

/** Подключает кнопки RU/EN один раз. */
function bindSwitcher() {
  if (switchBound) return;
  switchBound = true;

  for (const button of document.querySelectorAll('[data-lang-switch]')) {
    button.addEventListener('click', () => {
      if (button.dataset.langSwitch === currentLang) return;
      void setLang(button.dataset.langSwitch);
    });
  }
}

/**
 * Переключает язык без перезагрузки страницы.
 *
 * @param {string} lang
 * @param {{ persist?: boolean }} [options]
 */
export async function setLang(lang, { persist = true } = {}) {
  const code = SUPPORTED.includes(lang) ? lang : DEFAULT_LANG;
  const token = ++loadToken;
  const nextDictionary = await loadDictionary(code);
  if (token !== loadToken) return;

  dictionary = nextDictionary;
  currentLang = code;
  document.documentElement.lang = code;

  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEY, code);
    } catch {
      // Приватный режим: выбор не запомнится, но интерфейс переключится.
    }
  }

  translate(document);
  updateSwitcher();
  document.dispatchEvent(new CustomEvent('i18n:change', { detail: { lang: code } }));
}

/** @returns {'ru'|'en'|null} */
export function getLang() {
  return currentLang;
}

/**
 * Запускает локализацию страницы: выбор из localStorage или язык браузера.
 * При ошибке загрузки остаётся русский текст в разметке.
 */
export async function initI18n() {
  bindSwitcher();
  try {
    await setLang(detectLang(), { persist: false });
  } catch {
    // Сеть недоступна: статический текст страницы остаётся запасным вариантом.
  }
}
