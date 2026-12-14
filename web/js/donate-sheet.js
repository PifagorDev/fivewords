// SPDX-License-Identifier: AGPL-3.0-only

import { copyToClipboard } from './clipboard.js';
import { DONATIONS } from './donate-data.js';
import { t } from './i18n.js';
import { createSheet } from './sheet.js';
import { showToast } from './toast.js';

const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Монохромные штриховые марки: не копируем цветные логотипы,
// но оставляем узнаваемый символ у каждой монеты.
const COIN_ICONS = {
  usdt: '<path d="M4 6h12M10 6v9M7 10h6"/>',
  btc: '<path d="M7 4v12M7 4h4a3 3 0 0 1 0 6H7M7 10h4.5a3 3 0 0 1 0 6H7M9 2v2M12 2v2M9 16v2M12 16v2"/>',
  gram: '<path d="M10 3l6 5-6 9-6-9 6-5zM4 8h12M10 3v14"/>',
  sol: '<path d="M4 6h11M6 10h11M4 14h11"/>',
  xmr: '<path d="M4 15V6l6 6 6-6v9M4 15h3M13 15h3"/>',
  ltc: '<path d="M8 4v12h7M6 12l8-3"/>',
  default: '<circle cx="10" cy="10" r="7"/>',
};

let controller = null;
let sheet = null;
let tabs = null;
let qrBox = null;
let qrImage = null;
let networkEl = null;
let addressEl = null;
let copyButton = null;
let prevButton = null;
let nextButton = null;
let activeIndex = 0;

/**
 * @param {string} id
 * @returns {SVGSVGElement}
 */
function createCoinIcon(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('class', 'coin-icon');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = COIN_ICONS[id] ?? COIN_ICONS.default;
  return svg;
}

function updateArrows() {
  if (!tabs || !prevButton || !nextButton) return;

  const max = tabs.scrollWidth - tabs.clientWidth;
  const overflow = max > 1;
  const atStart = tabs.scrollLeft <= 1;
  const atEnd = tabs.scrollLeft >= max - 1;

  tabs.classList.toggle('is-scrollable', overflow);
  tabs.classList.toggle('is-at-start', !overflow || atStart);
  tabs.classList.toggle('is-at-end', !overflow || atEnd);

  prevButton.hidden = !overflow;
  nextButton.hidden = !overflow;
  if (!overflow) return;

  prevButton.disabled = atStart;
  nextButton.disabled = atEnd;
}

/**
 * Возвращает предупреждение о сети на языке интерфейса.
 *
 * @param {typeof DONATIONS[number]} coin
 * @returns {string}
 */
function warningFor(coin) {
  const key = `donateSheet.warnings.${coin.id}`;
  const text = t(key);
  return text === key ? coin.warning : text;
}

/**
 * Выбирает монету, обновляет QR, сеть, адрес и доступные состояния вкладок.
 *
 * @param {number} index
 * @param {{ focus?: boolean }} [options]
 */
function selectCoin(index, { focus = false } = {}) {
  const coin = DONATIONS[index];
  if (!coin) return;

  activeIndex = index;
  for (const [tabIndex, tab] of [...tabs.children].entries()) {
    const selected = tabIndex === index;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
  }

  qrBox.setAttribute('aria-labelledby', `donate-tab-${index}`);
  qrImage.src = coin.qr;
  qrImage.alt = t('donateSheet.qrAlt', { name: coin.name });
  networkEl.textContent = warningFor(coin);
  addressEl.textContent = coin.address;

  qrBox.classList.remove('in');
  void qrBox.offsetWidth;
  qrBox.classList.add('in');
  updateArrows();

  const tab = tabs.children[index];
  if (focus) tab.focus({ preventScroll: true });
  tab.scrollIntoView({
    block: 'nearest',
    inline: 'nearest',
    behavior: RM ? 'auto' : 'smooth',
  });
}

function scrollTabs(direction) {
  const tab = tabs.querySelector('.donate-tab');
  const step = tab ? tab.offsetWidth + 8 : 120;
  tabs.scrollBy({ left: direction * step, behavior: RM ? 'auto' : 'smooth' });
}

/**
 * @param {typeof DONATIONS[number]} coin
 * @param {number} index
 * @returns {HTMLButtonElement}
 */
function createTab(coin, index) {
  const tab = document.createElement('button');
  tab.type = 'button';
  tab.className = 'donate-tab';
  tab.id = `donate-tab-${index}`;
  tab.setAttribute('role', 'tab');
  tab.setAttribute('aria-controls', 'donate-qr');
  tab.setAttribute(
    'aria-label',
    t('donateSheet.tabAria', { name: coin.name, network: coin.network }),
  );
  tab.append(createCoinIcon(coin.id));

  const label = document.createElement('span');
  label.className = 'coin-label';
  const name = document.createElement('span');
  name.className = 'coin-name';
  name.textContent = coin.tab;
  const network = document.createElement('span');
  network.className = 'coin-net';
  network.textContent = coin.network;
  label.append(name, network);
  tab.append(label);

  tab.addEventListener('click', () => selectCoin(index));
  tab.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();

    const next =
      event.key === 'ArrowLeft'
        ? (index - 1 + DONATIONS.length) % DONATIONS.length
        : event.key === 'ArrowRight'
          ? (index + 1) % DONATIONS.length
          : event.key === 'Home'
            ? 0
            : DONATIONS.length - 1;

    selectCoin(next, { focus: true });
  });

  return tab;
}

function renderTabs() {
  const fragment = document.createDocumentFragment();
  DONATIONS.forEach((coin, index) => fragment.append(createTab(coin, index)));
  tabs.replaceChildren(fragment);
}

function openDonate() {
  if (!controller) return;
  controller.open();
  requestAnimationFrame(() => {
    selectCoin(activeIndex);
    updateArrows();
  });
}

/**
 * Обновляет подписи монет после смены языка интерфейса.
 */
export function refreshDonateLanguage() {
  if (!tabs || !qrImage || !networkEl) return;

  for (const [index, tab] of [...tabs.children].entries()) {
    const coin = DONATIONS[index];
    if (!coin) continue;
    tab.setAttribute(
      'aria-label',
      t('donateSheet.tabAria', { name: coin.name, network: coin.network }),
    );
  }

  const coin = DONATIONS[activeIndex];
  if (!coin) return;
  qrImage.alt = t('donateSheet.qrAlt', { name: coin.name });
  networkEl.textContent = warningFor(coin);
}

/**
 * Подключает кнопки «Угостить автора кофе» и «Поддержать» к общей шторке.
 * Без JavaScript кнопки не показываются как ссылки и ничего не ломают.
 *
 * @returns {{ open: () => void, close: () => void, isOpen: () => boolean, destroy: () => void }|null}
 */
export function initDonateSheet() {
  sheet = document.getElementById('donate-sheet');
  if (!sheet || !DONATIONS.length) return null;

  controller = createSheet(sheet, { background: document.querySelector('.app') });
  tabs = sheet.querySelector('#donate-tabs');
  qrBox = sheet.querySelector('#donate-qr');
  qrImage = qrBox?.querySelector('img');
  networkEl = sheet.querySelector('#donate-network');
  addressEl = sheet.querySelector('#donate-address');
  copyButton = sheet.querySelector('#donate-copy');
  prevButton = sheet.querySelector('[data-donate-prev]');
  nextButton = sheet.querySelector('[data-donate-next]');

  if (!tabs || !qrBox || !qrImage || !networkEl || !addressEl || !copyButton) return null;

  renderTabs();
  selectCoin(0);

  copyButton.addEventListener('click', async () => {
    const copied = await copyToClipboard(DONATIONS[activeIndex].address);
    showToast(copied ? t('toasts.addressCopied') : t('toasts.copyAddressFailed'));
  });

  prevButton?.addEventListener('click', () => scrollTabs(-1));
  nextButton?.addEventListener('click', () => scrollTabs(1));
  tabs.addEventListener('scroll', updateArrows, { passive: true });
  window.addEventListener('resize', updateArrows);
  document.addEventListener('i18n:change', refreshDonateLanguage);

  for (const trigger of document.querySelectorAll('[data-donate]')) {
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-controls', sheet.id);
    trigger.addEventListener('click', (event) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      event.preventDefault();
      openDonate();
    });
  }

  return controller;
}
