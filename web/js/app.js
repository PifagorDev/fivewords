// SPDX-License-Identifier: AGPL-3.0-only

import { ApiError, createSecret, deleteSecret, getStatus, openSecret } from './api.js';
import { initAboutSheet } from './about-sheet.js';
import { copyToClipboard } from './clipboard.js';
import { initDonateSheet } from './donate-sheet.js';
import { checkDevice } from './device-check.js';
import { getLang, initI18n, t } from './i18n.js';
import { initRoom } from './room.js';
import { createWordSlots } from './slots.js';
import { clearActive, loadActive, saveActive } from './storage.js';
import { showToast } from './toast.js';
import { CryptoClient } from './worker-client.js';
import { TEXT_MAX_BYTES } from './protocol.js';

const byId = (id) => document.getElementById(id);
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const WAIT_SEAL_MS = 2300;
const WAIT_OPEN_MS = 2200;
const POLL_MS = 15_000;

const chest = byId('chest');
const toast = showToast;
const textarea = byId('txt');
const recvSlots = createWordSlots({
  container: byId('slots'),
  hint: byId('hint'),
  submit: byId('open'),
  t,
  getWordSet,
  reducedMotion: RM,
});

const modeEl = byId('mode');
const homeBlocks = { notes: byId('home-notes'), room: byId('home-room') };

let currentView = byId('v-home');
let cryptoClient = null;
const wordSets = new Map();
let active = null;
let pollTimer = null;
let expiryTimer = null;
let countdownTimer = null;
let ttl = '24h';
let installPrompt = null;
let viewTimer = null;
let pendingView = null;
let waitMode = null;
let sealing = false;
let opening = false;
let roomApi = null;
let homeMode = 'notes';
let homeModeTimer = null;
let homePending = null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, RM ? 0 : ms));
const serverNow = () => Date.now() + (active?.serverOffsetMs ?? 0);

/**
 * Плавно переключает экран, как в прототипе.
 * Новый переход отменяет предыдущий: иначе два setTimeout могут
 * оставить на экране сразу «Открываем» и «Не найдено».
 */
function go(id) {
  const next = byId(id);
  if (!next) return;

  if (viewTimer !== null) {
    clearTimeout(viewTimer);
    viewTimer = null;
    if (pendingView) {
      pendingView.hidden = true;
      pendingView.classList.remove('on', 'out');
      pendingView = null;
    }
    currentView.classList.remove('out');
  }

  if (next === currentView) return;

  const previous = currentView;
  previous.classList.add('out');
  pendingView = next;
  viewTimer = setTimeout(
    () => {
      previous.classList.remove('on', 'out');
      previous.hidden = true;
      next.hidden = false;
      requestAnimationFrame(() => requestAnimationFrame(() => next.classList.add('on')));
      currentView = next;
      pendingView = null;
      viewTimer = null;
    },
    RM ? 0 : 200,
  );
}

function setChest(state) {
  chest.dataset.state = state;
}

/** Выравнивает ARIA и roving tabindex переключателя режима. */
function syncModeSwitch() {
  for (const button of modeEl.querySelectorAll('[data-mode-btn]')) {
    const activeButton = button.dataset.modeBtn === homeMode;
    button.setAttribute('aria-checked', String(activeButton));
    button.tabIndex = activeButton ? 0 : -1;
  }
}

/** Доводит незавершённый переход режима главной до конца. */
function settleHomeMode() {
  if (homePending) {
    homePending.from.classList.remove('on', 'out');
    homePending.from.hidden = true;
    homePending.to.hidden = false;
    homePending.to.classList.add('on');
    homePending = null;
  }
  if (homeModeTimer !== null) {
    clearTimeout(homeModeTimer);
    homeModeTimer = null;
  }
}

/**
 * Переключает блок главной «Записка | Диалог» с той же анимацией, что у экранов.
 *
 * @param {string} next - 'notes' или 'room'.
 */
function setHomeMode(next) {
  if (next !== 'notes' && next !== 'room') return;
  settleHomeMode();
  if (next === homeMode) {
    syncModeSwitch();
    return;
  }
  const from = homeBlocks[homeMode];
  const to = homeBlocks[next];
  homeMode = next;
  modeEl.dataset.mode = next;
  syncModeSwitch();
  roomApi?.onHomeMode?.(next);
  from.classList.add('out');
  homePending = { from, to };
  homeModeTimer = setTimeout(
    () => {
      const pending = homePending;
      homePending = null;
      homeModeTimer = null;
      if (!pending) return;
      pending.from.classList.remove('on', 'out');
      pending.from.hidden = true;
      pending.to.hidden = false;
      requestAnimationFrame(() => requestAnimationFrame(() => pending.to.classList.add('on')));
    },
    RM ? 0 : 200,
  );
}

function buzz(delay = 0) {
  if (!navigator.vibrate) return;
  setTimeout(() => navigator.vibrate(12), RM ? 0 : delay);
}

/**
 * Меняет подпись элемента, не трогая иконку SVG.
 *
 * @param {Element} element
 * @param {string} text
 */
function setLabel(element, text) {
  const nodes = [...element.childNodes].filter(
    (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== '',
  );
  if (nodes.length === 0) {
    element.append(document.createTextNode(text));
    return;
  }
  nodes[0].textContent = text;
  for (const node of nodes.slice(1)) node.remove();
}

/** Копирует и показывает подтверждение только при реальном успехе. */
async function copyText(text, successMessage) {
  if (!text) return;
  const copied = await copyToClipboard(text);
  toast(copied ? successMessage : t('toasts.copyFailed'));
}

/**
 * Загружает список слов языка и кэширует его на странице.
 *
 * @param {'ru'|'en'} lang
 * @returns {Promise<Set<string>>}
 */
async function getWordSet(lang) {
  if (!wordSets.has(lang)) {
    const promise = fetch(`/words/${lang}.txt`, { cache: 'force-cache' })
      .then(async (response) => {
        if (!response.ok) throw new Error('words');
        const text = await response.text();
        const words = text.split(/\r?\n/u).filter(Boolean);
        return new Set(words);
      })
      .catch((error) => {
        wordSets.delete(lang);
        throw error;
      });
    wordSets.set(lang, promise);
  }
  return wordSets.get(lang);
}

function getCrypto() {
  // Упавший или зависший воркер не переиспользуем: новый клиент даст понятную
  // ошибку вместо экрана ожидания, который висит до перезагрузки страницы.
  if (!cryptoClient || cryptoClient.dead) cryptoClient = new CryptoClient();
  return cryptoClient;
}

/**
 * Заранее готовит воркер: libsodium и, если передан язык, список слов.
 *
 * @param {'ru'|'en'|null} [lang]
 */
function warmCrypto(lang = null) {
  try {
    getCrypto()
      .warmup(lang)
      .catch(() => {});
  } catch {
    // Проверка устройства уже должна была отсечь неподдерживаемые браузеры.
  }
}

/**
 * Язык слов совпадает с языком интерфейса: отдельного выбора нет.
 *
 * @returns {'ru'|'en'}
 */
function wordLang() {
  return getLang() === 'en' ? 'en' : 'ru';
}

/** Убирает сохранённый выбор из версии с ручным селектором слов. */
function forgetLegacyWordLang() {
  try {
    localStorage.removeItem('fivewords-wordlang-v1');
  } catch {
    // Приватный режим: удалять нечего.
  }
}

function handleCryptoFailure(error) {
  if (error?.code === 'memory') {
    setChest('idle');
    go('v-memory');
    return true;
  }
  if (error?.code === 'worker') {
    setChest('idle');
    go('v-unsupported');
    return true;
  }
  return false;
}

function setPill(state) {
  const pill = byId('pill');
  pill.dataset.s = state;
  pill.lastElementChild.textContent = t(`sealed.pill.${state}`);
  byId('del').disabled = state !== 'waiting';
}

function stopPolling() {
  clearInterval(pollTimer);
  pollTimer = null;
}

function scheduleExpiry() {
  clearTimeout(expiryTimer);
  expiryTimer = null;
  if (!active) return;

  const left = Date.parse(active.expiresAt) - serverNow();
  if (left <= 0) {
    if (byId('pill').dataset.s === 'waiting') setPill('expired');
    return;
  }

  expiryTimer = setTimeout(
    () => {
      if (byId('pill').dataset.s === 'waiting') setPill('expired');
      stopPolling();
    },
    Math.min(left + 50, 2 ** 31 - 1),
  );
}

async function refreshStatus({ silent = false } = {}) {
  if (!active) return;

  try {
    const result = await getStatus(active.address, active.token);
    if (result.serverTime) {
      active.serverOffsetMs = Date.parse(result.serverTime) - Date.now();
    }
    if (result.expiresAt) active.expiresAt = result.expiresAt;
    persistActive();

    let state = result.state;
    if (state === 'waiting' && Date.parse(active.expiresAt) <= serverNow()) state = 'expired';
    if (state === 'gone' && Date.parse(active.expiresAt) <= serverNow()) state = 'expired';

    setPill(state);
    if (state === 'waiting') scheduleExpiry();
    else stopPolling();
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 429) {
      if (!silent) toast(t('toasts.statusFailed'));
    }
  }
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(() => {
    void refreshStatus({ silent: true });
  }, POLL_MS);
}

function persistActive() {
  if (!active) return;
  saveActive({
    address: active.address,
    token: active.token,
    expiresAt: active.expiresAt,
    serverOffsetMs: active.serverOffsetMs,
  });
}

function restoreActive() {
  const stored = loadActive();
  if (!stored) return;

  active = { ...stored };
  if (Date.parse(active.expiresAt) <= serverNow()) {
    clearActive();
    active = null;
    return;
  }
  byId('last').hidden = false;
}

function updateCounter() {
  const bytes = new TextEncoder().encode(textarea.value).length;
  byId('cnt').textContent = t('send.counter', { bytes, max: TEXT_MAX_BYTES });
  byId('cnt').classList.toggle('bad', bytes > TEXT_MAX_BYTES);
  byId('seal').disabled = bytes === 0 || bytes > TEXT_MAX_BYTES;
}

function resetSend() {
  textarea.value = '';
  updateCounter();
  setTtl('24h');
}

function setTtl(value) {
  ttl = value;
  for (const button of document.querySelectorAll('[data-ttl]')) {
    const checked = button.dataset.ttl === value;
    button.setAttribute('aria-checked', String(checked));
    button.tabIndex = checked ? 0 : -1;
  }
}

function pulseWords() {
  document.querySelectorAll('#words .w').forEach((node, index) => {
    node.classList.remove('pulse');
    void node.offsetWidth;
    node.style.setProperty('--d', `${index * 60}ms`);
    node.classList.add('pulse');
  });
}

/**
 * Показывает экран со словами. words=null — восстановленное сообщение:
 * слова не сохраняются на устройстве и после перезагрузки недоступны.
 *
 * @param {string[]|null} words
 */
function showSealed(words) {
  const container = byId('words');
  container.replaceChildren();

  if (words && words.length > 0) {
    words.forEach((word, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'w';
      button.style.setProperty('--i', String(index));
      button.textContent = word;
      container.append(button);
    });
    active.words = [...words];
  } else if (active) {
    active.words = null;
  }

  byId('sealed-note').hidden = Boolean(words && words.length > 0);
  byId('cpw').hidden = !(words && words.length > 0);
  setChest('sealed');
  setPill('waiting');
  go('v-sealed');
  startPolling();
  scheduleExpiry();
  void refreshStatus({ silent: true });
}

/**
 * Повторяет create после сетевой ошибки, проверив status по токену:
 * так уже созданное сообщение не теряется.
 *
 * @param {{ address: string, token: string, blob: string, revokeHash: string }} sealed
 * @returns {Promise<{ expiresAt: string, serverTime?: string }>}
 */
async function createWithRecovery(sealed) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await createSecret({
        address: sealed.address,
        blob: sealed.blob,
        ttl,
        revokeHash: sealed.revokeHash,
      });
    } catch (error) {
      // Ответ сервера (4xx/5xx) повторять незачем; сетевая ошибка — в том числе
      // ApiError(0) от таймаута или обрыва — проверяется через status по токену.
      if (error instanceof ApiError && error.status !== 0) throw error;
      lastError = error;

      try {
        const status = await getStatus(sealed.address, sealed.token);
        if (status.state === 'waiting' || status.state === 'read') {
          return { expiresAt: status.expiresAt, serverTime: status.serverTime };
        }
      } catch {
        // Повторим create: запись не подтверждена.
      }
    }
  }
  throw lastError;
}

async function handleSeal() {
  // Повторный клик, пока идёт запечатывание, игнорируем: иначе на сервере
  // появится вторая запись, а экраны перекроют друг друга.
  if (sealing) return;
  if (!navigator.onLine) {
    go('v-offline');
    return;
  }

  const text = textarea.value;
  if (!text) return;
  sealing = true;

  const lang = wordLang();
  const started = Date.now();
  waitMode = 'seal';
  byId('v-wait').dataset.art = 'note';
  byId('wt').textContent = t('wait.sealTitle');
  byId('ws').textContent = t('wait.sealText');
  go('v-wait');
  setChest('sealing');
  buzz(1250);

  try {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const sealed = await getCrypto().seal(text, lang);

      try {
        const response = await createWithRecovery(sealed);
        await sleep(Math.max(0, WAIT_SEAL_MS - (Date.now() - started)));

        active = {
          address: sealed.address,
          token: sealed.token,
          expiresAt: response.expiresAt,
          serverOffsetMs: response.serverTime ? Date.parse(response.serverTime) - Date.now() : 0,
          words: sealed.words,
        };
        persistActive();
        byId('last').hidden = false;
        showSealed(sealed.words);
        waitMode = null;
        return;
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) continue;
        throw error;
      }
    }

    throw Object.assign(new Error('conflict'), { code: 'conflict' });
  } catch (error) {
    waitMode = null;
    if (handleCryptoFailure(error)) return;

    setChest('idle');
    go('v-send');

    if (error instanceof ApiError && error.status === 429) {
      toast(t('toasts.rateLimited'));
    } else if (error instanceof ApiError && error.status === 503) {
      toast(t('toasts.overloaded'));
    } else if (error?.code === 'conflict') {
      toast(t('toasts.createFailed'));
    } else {
      toast(t('toasts.sealFailed'));
    }
  } finally {
    sealing = false;
  }
}

async function handleDelete() {
  if (!active) return;

  try {
    await deleteSecret(active.address, active.token);
    stopPolling();
    clearTimeout(expiryTimer);
    setPill('gone');
    clearActive();
    active = null;
    byId('last').hidden = true;
    toast(t('toasts.deleted'));
  } catch {
    toast(t('toasts.deleteFailed'));
  }
}

/* Пять слотов вынесены в slots.js: общий модуль для записки и входа в комнату. */

function showSlow(seconds) {
  clearInterval(countdownTimer);
  let left = Math.max(1, Math.ceil(seconds || 20));
  const counter = byId('cd');
  const button = byId('again2');
  counter.textContent = String(left);
  button.disabled = true;
  setLabel(button, t('slow.wait'));
  go('v-slow');
  setChest('idle');

  countdownTimer = setInterval(() => {
    left -= 1;
    counter.textContent = String(Math.max(0, left));
    if (left <= 0) {
      clearInterval(countdownTimer);
      button.disabled = false;
      setLabel(button, t('slow.retry'));
    }
  }, 1000);
}

async function handleOpen() {
  // Двойной клик «Открыть» не должен слать второй /open: записка одноразовая,
  // и гонка двух запросов теряет сообщение. Флаг держим до конца операции.
  if (opening) return;
  opening = true;
  try {
    if (!navigator.onLine) {
      go('v-offline');
      return;
    }

    const { values, script } = recvSlots.readState();
    if (script !== 'ru' && script !== 'en') {
      recvSlots.update();
      toast(t('toasts.wordLanguage'));
      return;
    }

    let wordSet;
    try {
      wordSet = await getWordSet(script);
    } catch {
      toast(t('toasts.wordsFailed'));
      return;
    }
    if (!values.every((word) => wordSet.has(word))) {
      recvSlots.update();
      return;
    }

    const phrase = values.join(' ');

    const started = Date.now();
    waitMode = 'open';
    byId('v-wait').dataset.art = 'note';
    byId('wt').textContent = t('wait.openTitle');
    byId('ws').textContent = t('wait.openText');
    go('v-wait');
    setChest('opening');
    buzz(900);

    try {
      const prepared = await getCrypto().prepare(phrase);
      const blob = await openSecret(prepared.address);
      const text = await getCrypto().unseal(phrase, blob);
      await sleep(Math.max(0, WAIT_OPEN_MS - (Date.now() - started)));

      recvSlots.clear();
      byId('out').textContent = text;
      setChest('opened');
      go('v-opened');
      waitMode = null;
    } catch (error) {
      waitMode = null;
      if (handleCryptoFailure(error)) return;

      if (error instanceof ApiError && error.status === 429) {
        showSlow(error.retryAfter);
        return;
      }
      if (error?.code === 'notfound') {
        // Не раскрываем ошибку раньше времени: успешное открытие и
        // «не найдено» должны занимать одинаковую церемонию.
        await sleep(Math.max(0, WAIT_OPEN_MS - (Date.now() - started)));
        setChest('notfound');
        go('v-nf');
        return;
      }

      setChest('idle');
      go('v-recv');
      toast(
        error instanceof ApiError && error.status === 0
          ? t('toasts.noConnection')
          : t('toasts.openFailed'),
      );
    }
  } finally {
    opening = false;
  }
}

async function handlePasteButton() {
  const result = await recvSlots.pasteFromClipboard();
  if (result === 'empty') toast(t('toasts.clipboardEmpty'));
  else if (result === 'denied') toast(t('toasts.pasteHint'));
}

function copyWords() {
  if (!active?.words) return;
  void copyText(active.words.join(' '), t('toasts.wordsCopied'));
  pulseWords();
}

function resetAfterLeave() {
  setChest('idle');
  recvSlots.clear();
  stopPolling();
  clearTimeout(expiryTimer);
}

function bindEvents() {
  modeEl.querySelectorAll('[data-mode-btn]').forEach((button) => {
    button.addEventListener('click', () => setHomeMode(button.dataset.modeBtn));
  });
  modeEl.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = homeMode === 'notes' ? 'room' : 'notes';
    setHomeMode(next);
    modeEl.querySelector(`[data-mode-btn="${next}"]`)?.focus();
  });

  for (const button of document.querySelectorAll('[data-go]')) {
    button.addEventListener('click', () => {
      const target = button.dataset.go;
      const shouldReset = Boolean(button.dataset.reset);

      if (target === 'v-home' || shouldReset) {
        resetAfterLeave();
      }
      if (shouldReset) {
        resetSend();
        if (target === 'v-home') byId('out').textContent = '';
        if (target === 'v-send') {
          clearActive();
          active = null;
          byId('last').hidden = true;
          byId('words').replaceChildren();
          byId('sealed-note').hidden = true;
          byId('cpw').hidden = false;
        }
      }
      if (target === 'v-send') warmCrypto(wordLang());
      if (target === 'v-recv') {
        warmCrypto();
        recvSlots.refresh();
        recvSlots.focusFirst();
      }
      go(target);
    });
  }

  textarea.addEventListener('input', updateCounter);
  byId('seal').addEventListener('click', () => void handleSeal());

  byId('cpw').addEventListener('click', copyWords);
  byId('words').addEventListener('click', (event) => {
    if (event.target.closest('.w')) copyWords();
  });
  byId('del').addEventListener('click', () => void handleDelete());

  byId('last').addEventListener('click', () => {
    if (!active) return;
    showSealed(null);
  });

  const ttlButtons = [...document.querySelectorAll('[data-ttl]')];
  for (const button of ttlButtons) {
    button.addEventListener('click', () => setTtl(button.dataset.ttl));
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const index = ttlButtons.indexOf(button);
      const direction = event.key === 'ArrowRight' ? 1 : -1;
      const next = ttlButtons[(index + direction + ttlButtons.length) % ttlButtons.length];
      setTtl(next.dataset.ttl);
      next.focus();
    });
  }

  byId('paste').addEventListener('click', () => void handlePasteButton());
  byId('open').addEventListener('click', () => void handleOpen());
  byId('retry').addEventListener('click', () => {
    setChest('idle');
    go('v-recv');
  });
  byId('again2').addEventListener('click', () => {
    clearInterval(countdownTimer);
    setChest('idle');
    go('v-recv');
  });
  byId('cpt').addEventListener('click', () => {
    void copyText(byId('out').textContent, t('toasts.textCopied'));
  });
  byId('offline-retry').addEventListener('click', () => {
    if (navigator.onLine) go('v-home');
    else toast(t('toasts.stillOffline'));
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && active) void refreshStatus({ silent: true });
  });

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installPrompt = event;
    byId('install').hidden = false;
  });

  byId('install').addEventListener('click', async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    byId('install').hidden = true;
  });
}

function setCurrentYear() {
  const year = String(new Date().getFullYear());
  for (const element of document.querySelectorAll('[data-current-year]')) {
    element.textContent = year;
  }
}

/** Обновляет динамические подписи после смены языка. */
function syncLanguage() {
  updateCounter();
  recvSlots.update();
  warmCrypto(wordLang());

  const pill = byId('pill');
  if (pill?.dataset.s) setPill(pill.dataset.s);

  const slowButton = byId('again2');
  if (slowButton) setLabel(slowButton, slowButton.disabled ? t('slow.wait') : t('slow.retry'));

  if (waitMode && currentView === byId('v-wait')) {
    byId('wt').textContent = t(waitMode === 'seal' ? 'wait.sealTitle' : 'wait.openTitle');
    byId('ws').textContent = t(waitMode === 'seal' ? 'wait.sealText' : 'wait.openText');
  }

  roomApi?.syncLanguage();
}

async function init() {
  await initI18n();
  document.addEventListener('i18n:change', syncLanguage);
  forgetLegacyWordLang();
  bindEvents();
  initAboutSheet();
  initDonateSheet();
  roomApi = initRoom({
    go,
    setChest,
    buzz,
    copyText,
    getCrypto,
    getWordSet,
    handleCryptoFailure,
    warmCrypto,
    wordLang,
    reducedMotion: RM,
    sleep,
  });
  syncModeSwitch();
  setCurrentYear();
  updateCounter();
  setTtl('24h');
  recvSlots.clear();
  restoreActive();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  const result = await checkDevice();
  if (!result.ok) {
    byId('to-send').disabled = true;
    byId('to-recv').disabled = true;
    byId('room-new').disabled = true;
    byId('room-join').disabled = true;
    go('v-unsupported');
    return;
  }

  byId('to-send').disabled = false;
  byId('to-recv').disabled = false;
  byId('room-new').disabled = false;
  byId('room-join').disabled = false;
}

void init();
