// SPDX-License-Identifier: AGPL-3.0-only

const MIN_TOAST_MS = 1800;
let toastTimer = null;

/**
 * Показывает короткое подтверждение в общем #toast.
 * Один таймер на всё приложение: новая плашка не оставляет старую висеть.
 *
 * @param {string} message
 */
export function showToast(message) {
  const element = document.getElementById('toast');
  if (!element) return;

  element.textContent = message;
  element.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(
    () => element.classList.remove('on'),
    Math.max(MIN_TOAST_MS, message.length * 60),
  );
}
