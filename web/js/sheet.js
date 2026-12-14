// SPDX-License-Identifier: AGPL-3.0-only

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const CLOSE_MS = 400;
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Открытая шторка: новая закрывает предыдущую, чтобы фон не остался заблокированным. */
let activeSheet = null;

/**
 * Создаёт контроллер модальной шторки: фокус-трап, Esc, возврат фокуса,
 * блокировка фона и прокрутки страницы. Один контроллер — одна шторка.
 *
 * @param {HTMLElement} sheet
 * @param {{ background?: HTMLElement|null }} [options]
 * @returns {{ open: () => void, close: () => void, isOpen: () => boolean, destroy: () => void }}
 */
export function createSheet(sheet, options = {}) {
  if (!(sheet instanceof HTMLElement)) throw new Error('createSheet: нужен элемент шторки');

  const background = options.background ?? document.querySelector('.app');
  const closeButton = sheet.querySelector('.x[data-sheet-close]');
  const scrollBody = sheet.querySelector('[data-sheet-content]');
  let openState = false;
  let lastFocused = null;
  let closeTimer = null;

  /** @returns {HTMLElement[]} */
  function getFocusable() {
    return [...sheet.querySelectorAll(FOCUSABLE_SELECTOR)].filter(
      (element) => element.getClientRects().length > 0,
    );
  }

  function clearCloseTimer() {
    clearTimeout(closeTimer);
    closeTimer = null;
  }

  function restoreBackground() {
    if (background) {
      background.removeAttribute('inert');
      background.removeAttribute('aria-hidden');
    }
    document.body.classList.remove('no-scroll');
  }

  function finishClose() {
    clearCloseTimer();
    if (openState) return;

    sheet.hidden = true;
    const canRestoreBackground = !activeSheet;
    if (canRestoreBackground) restoreBackground();

    const target = canRestoreBackground ? lastFocused : null;
    lastFocused = null;
    if (target?.isConnected) target.focus({ preventScroll: true });
  }

  function close() {
    if (!openState) return;

    openState = false;
    if (activeSheet === api) activeSheet = null;
    sheet.classList.remove('on');
    clearCloseTimer();
    closeTimer = setTimeout(finishClose, RM ? 0 : CLOSE_MS);
  }

  function open() {
    if (openState) return;
    if (activeSheet && activeSheet !== api) activeSheet.close();

    activeSheet = api;
    lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    clearCloseTimer();

    sheet.hidden = false;
    document.body.classList.add('no-scroll');
    if (background) {
      background.setAttribute('inert', '');
      background.setAttribute('aria-hidden', 'true');
    }
    if (scrollBody) scrollBody.scrollTop = 0;

    openState = true;
    // Фокус ставим сразу, пока шторка ещё за кадром: фоновый .app уже inert,
    // и фокус не должен оставаться в скрытой для скринридера области.
    const target = closeButton ?? getFocusable()[0];
    target?.focus({ preventScroll: true });

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (openState) sheet.classList.add('on');
      });
    });
  }

  function onKeydown(event) {
    if (!openState) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'Tab') return;

    const focusable = getFocusable();
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const current = document.activeElement;

    if (event.shiftKey) {
      if (current === first || !sheet.contains(current)) {
        event.preventDefault();
        last.focus();
      }
    } else if (current === last || !sheet.contains(current)) {
      event.preventDefault();
      first.focus();
    }
  }

  function onBackdropClick(event) {
    const element = event.target instanceof Element ? event.target : null;
    if (element?.closest('[data-sheet-close]')) close();
  }

  function destroy() {
    clearCloseTimer();
    document.removeEventListener('keydown', onKeydown);
    sheet.removeEventListener('click', onBackdropClick);
    if (openState) close();
  }

  sheet.addEventListener('click', onBackdropClick);
  document.addEventListener('keydown', onKeydown);

  const api = { open, close, isOpen: () => openState, destroy };
  return api;
}
