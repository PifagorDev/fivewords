// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Запасной путь для браузеров без Clipboard API или без разрешения.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function fallbackCopy(text) {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.className = 'copy-src';
  document.body.appendChild(area);
  area.select();
  area.setSelectionRange(0, text.length);

  let copied;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }

  area.remove();
  return copied;
}

/**
 * Копирует текст и честно сообщает, удалось ли это.
 *
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyToClipboard(text) {
  if (!text) return false;

  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Safari может не дать доступ без жеста: пробуем запасной путь.
    }
  }

  return fallbackCopy(text);
}
