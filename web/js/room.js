// SPDX-License-Identifier: AGPL-3.0-only

import {
  ApiError,
  ackRoomMessage,
  closeRoom,
  createRoom,
  fetchRoomBlob,
  getRoomStatus,
  joinRoom,
  sendRoomMessage,
  waitRoom,
} from './api.js';
import { t } from './i18n.js';
import {
  ROOM_DIRECTION_CREATOR_TO_GUEST,
  ROOM_DIRECTION_GUEST_TO_CREATOR,
  ROOM_KIND_CODE,
  ROOM_KIND_TEXT,
  TEXT_MAX_BYTES,
} from './protocol.js';
import { createWordSlots } from './slots.js';
import { clearRoomSession, loadRoomSession, saveRoomSession } from './storage.js';
import { showToast } from './toast.js';

/**
 * Комната «Диалог»: создание, вход по словам, long-poll, таймеры, статусы.
 * Состояние живёт в памяти страницы, master — в воркере; на устройстве
 * остаётся сессия (адрес, токен, роль, срок) и — только у полной комнаты,
 * до конца её часа — ключ комнаты (master), чтобы вернуться без слов.
 */

const WAIT_SEAL_MS = 2300;
const WAIT_OPEN_MS = 2200;
const WAIT_RETRY_MS = 2000;
const CLOSE_ARM_MS = 3000;
const EXPIRE_SECONDS = 5;
const EXPIRE_STEP_MS = 1000;
const MSG_HIDE_MS = 340;
const SLOT_MIN_H = 158;
const SLOT_MAX_H = 320;
const SLOT_STAGE_H = 520;
const SLOT_GAP = 14;
const ACK_RETRY_MS = 700;
const ACK_ATTEMPTS = 4;
const LOCK_GRANT_WAIT_MS = 250;
const REPLACED_BACKOFF_MS = 3000;
const REPLACED_JITTER_MS = 1000;
const ROOM_LOCK_PREFIX = 'fivewords-room-lock-v1:';
const STATUS_KEYS = Object.freeze({
  sent: 'room.msg.status.sent',
  delivered: 'room.msg.status.delivered',
  read: 'room.msg.status.read',
});

/**
 * Подключает сценарии комнаты к уже работающему интерфейсу приложения.
 *
 * @param {object} options
 * @param {(id: string) => void} options.go - переход между экранами.
 * @param {(state: string) => void} options.setChest - состояние сундука.
 * @param {(delay?: number) => void} options.buzz - вибрация.
 * @param {(text: string, successMessage: string) => Promise<void>} options.copyText - копирование с тостом.
 * @param {() => import('./worker-client.js').CryptoClient} options.getCrypto - крипто-воркер.
 * @param {(lang: string) => Promise<Set<string>>} options.getWordSet - список слов языка.
 * @param {(error: unknown) => boolean} options.handleCryptoFailure - экраны памяти/браузера.
 * @param {(lang?: string) => void} options.warmCrypto - прогрев воркера.
 * @param {() => 'ru'|'en'} options.wordLang - язык слов равен языку интерфейса.
 * @param {boolean} options.reducedMotion - prefers-reduced-motion.
 * @param {(ms: number) => Promise<void>} options.sleep - пауза церемонии (с учётом RM).
 * @returns {{ syncLanguage: () => void }}
 */
export function initRoom({
  go,
  setChest,
  buzz,
  copyText,
  getCrypto,
  getWordSet,
  handleCryptoFailure,
  warmCrypto,
  wordLang,
  reducedMotion,
  sleep,
}) {
  const $ = (id) => document.getElementById(id);
  const ui = {
    words: $('rwords'),
    wordsCopy: $('rcopy'),
    wordsClose: $('rclose-words'),
    wordsHome: $('rwords-home'),
    join: $('v-room-join'),
    joinSubmit: $('rjoin-btn'),
    joinPaste: $('rpaste'),
    joinBack: $('rjoin-back'),
    room: $('v-room'),
    presence: $('r-presence'),
    msgIn: $('r-msg-in'),
    msgOut: $('r-msg-out'),
    inText: $('r-in-text'),
    outText: $('r-out-text'),
    inCopy: $('r-in-copy'),
    inExpand: $('r-in-expand'),
    outCopy: $('r-out-copy'),
    outExpand: $('r-out-expand'),
    inExpire: $('r-in-expire'),
    inExpireText: $('r-in-expire-text'),
    outExpire: $('r-out-expire'),
    outExpireText: $('r-out-expire-text'),
    status: $('r-status'),
    statusText: $('r-status-text'),
    wait: $('r-wait'),
    ghost: $('r-ghost'),
    scene: $('r-scene'),
    dock: $('r-dock'),
    compose: $('r-compose'),
    kind: $('r-kind'),
    kindHint: $('r-kind-hint'),
    textarea: $('r-txt'),
    counter: $('r-cnt'),
    send: $('r-send'),
    close: $('r-close'),
    nfRetry: $('rnf-retry'),
    nfHome: $('rnf-home'),
    closedHome: $('rclosed-home'),
    expiredHome: $('rexpired-home'),
    busyHome: $('rbusy-home'),
    restore: $('room-restore'),
    forget: $('room-forget'),
    create: $('room-new'),
    joinHome: $('room-join'),
  };

  const state = {
    active: false,
    screen: null,
    role: null,
    address: null,
    token: null,
    key: null,
    expiresAt: '',
    expiresAtMs: 0,
    offsetMs: 0,
    snapshot: null,
    words: null,
    restoring: false,
    waitGeneration: 0,
    waitAbort: null,
    clockTimer: null,
    waitScreen: null,
    creating: false,
    joining: false,
    sending: false,
    receiving: false,
    handledIncomingSeq: 0,
    ackPending: 0,
    acking: false,
    leader: false,
    lockGeneration: 0,
    lockAbort: null,
    lockRelease: null,
    lockResume: null,
    busyResume: null,
    outgoing: null,
    outVisible: false,
    outReadScheduled: false,
    outStatus: 'sent',
    incoming: null,
    kind: ROOM_KIND_TEXT,
    expanded: false,
    dockH: 348,
  };

  const closeButtons = [ui.wordsClose, ui.close];
  const armedClose = new Map();
  const delays = new Set();
  const expireRuns = new Map();

  const joinSlots = createWordSlots({
    container: $('rslots'),
    hint: $('rhint'),
    submit: ui.joinSubmit,
    t,
    getWordSet,
    reducedMotion,
  });

  const roomTime = (msLeft) => {
    const total = Math.max(0, Math.floor(msLeft / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  };
  const serverNow = () => Date.now() + state.offsetMs;

  /** Пауза, которую можно прервать при уходе с экрана комнаты. */
  function waitDelay(ms) {
    return new Promise((resolve) => {
      const entry = { timer: null, resolve };
      entry.timer = setTimeout(() => {
        delays.delete(entry);
        resolve();
      }, ms);
      delays.add(entry);
    });
  }

  function cancelDelays() {
    for (const entry of delays) {
      clearTimeout(entry.timer);
      entry.resolve();
    }
    delays.clear();
  }

  function setCloseLabel(button, armed) {
    const label = button.querySelector('span[data-i18n]') ?? button;
    label.textContent = t(armed ? 'room.closeConfirm' : 'room.close');
  }

  function resetCloseButton(button) {
    const timer = armedClose.get(button);
    if (timer) clearTimeout(timer);
    armedClose.delete(button);
    button.classList.remove('danger');
    setCloseLabel(button, false);
  }

  function resetCloseButtons() {
    for (const button of closeButtons) resetCloseButton(button);
  }

  function armClose(button, action) {
    if (armedClose.has(button)) {
      resetCloseButton(button);
      action();
      return;
    }
    resetCloseButtons();
    button.classList.add('danger');
    setCloseLabel(button, true);
    const timer = setTimeout(() => resetCloseButton(button), CLOSE_ARM_MS);
    armedClose.set(button, timer);
  }

  function expireBox(kind) {
    return kind === 'out'
      ? { box: ui.outExpire, text: ui.outExpireText }
      : { box: ui.inExpire, text: ui.inExpireText };
  }

  function paintExpire(kind) {
    const run = expireRuns.get(kind);
    if (!run) return;
    expireBox(kind).text.textContent = t('room.msg.expireIn', { seconds: run.left });
  }

  function stopExpire(kind) {
    const run = expireRuns.get(kind);
    if (run) {
      clearInterval(run.timer);
      expireRuns.delete(kind);
    }
    const { box } = expireBox(kind);
    box.classList.remove('on');
    box.hidden = true;
    paintSlot();
  }

  function stopExpires() {
    stopExpire('in');
    stopExpire('out');
  }

  /**
   * Запускает обратный отсчёт под сообщением («Исчезнет через N с»).
   * Повторный вызов не перезапускает уже идущий отсчёт; onDone вызывается
   * по достижении нуля после скрытия подписи.
   */
  function startExpire(kind, onDone) {
    if (expireRuns.has(kind)) return;
    const { box } = expireBox(kind);
    const run = { left: EXPIRE_SECONDS, timer: null };
    expireRuns.set(kind, run);
    paintExpire(kind);
    box.hidden = false;
    box.classList.remove('on');
    void box.offsetWidth;
    box.classList.add('on');
    paintSlot();
    run.timer = setInterval(() => {
      run.left -= 1;
      if (run.left <= 0) {
        stopExpire(kind);
        onDone();
        return;
      }
      paintExpire(kind);
    }, EXPIRE_STEP_MS);
  }

  function setKind(kind) {
    state.kind = kind === ROOM_KIND_CODE ? ROOM_KIND_CODE : ROOM_KIND_TEXT;
    const isCode = state.kind === ROOM_KIND_CODE;
    ui.kind.dataset.kind = isCode ? 'code' : 'text';
    for (const button of ui.kind.querySelectorAll('[data-kind-btn]')) {
      const active = (button.dataset.kindBtn === 'code') === isCode;
      button.setAttribute('aria-checked', String(active));
      button.tabIndex = active ? 0 : -1;
    }
    ui.kindHint.textContent = t(isCode ? 'room.compose.hintCode' : 'room.compose.hintText');
  }

  function paintPresence(snapshot) {
    const other = snapshot.role === 'creator' ? 'guest' : 'creator';
    const online = Boolean(snapshot.presence?.[other]);
    ui.presence.dataset.p = online ? 'online' : 'offline';
    ui.presence.lastElementChild.textContent = t(
      online ? 'room.presence.online' : 'room.presence.offline',
    );
  }

  function buildWords(words) {
    ui.words.replaceChildren();
    for (const [index, word] of words.entries()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'w';
      button.style.setProperty('--i', String(index));
      button.textContent = word;
      ui.words.append(button);
    }
  }

  function pulseWords() {
    ui.words.querySelectorAll('.w').forEach((node, index) => {
      node.classList.remove('pulse');
      void node.offsetWidth;
      node.style.setProperty('--d', `${index * 60}ms`);
      node.classList.add('pulse');
    });
  }

  function copyWords() {
    if (!state.words) return;
    void copyText(state.words.join(' '), t('toasts.wordsCopied'));
    pulseWords();
  }

  function setStatus(status) {
    state.outStatus = status;
    ui.status.dataset.s = status;
    ui.statusText.textContent = t(STATUS_KEYS[status] ?? STATUS_KEYS.sent);
  }

  function prepareCard(card) {
    state.expanded = false;
    ui.scene.classList.remove('expanded');
    card.classList.remove('gone', 'at-end');
    card.hidden = false;
    const scroll = card.querySelector('.msg-scroll');
    if (scroll) scroll.scrollTop = 0;
    card.classList.remove('in');
    void card.offsetWidth;
    card.classList.add('in');
  }

  function hideCard(card, ms) {
    card.classList.add('gone');
    setTimeout(
      () => {
        if (card.classList.contains('gone')) {
          card.hidden = true;
          card.classList.remove('gone', 'in');
        }
      },
      reducedMotion ? 0 : ms,
    );
  }

  /** Карточка на сцене: видима и ещё не растворяется. */
  function stageCard() {
    return (
      [ui.msgIn, ui.msgOut].find((card) => !card.hidden && !card.classList.contains('gone')) ?? null
    );
  }

  /** Естественная высота карточки без ограничения слота (проба-клон). */
  function naturalCardHeight(card, withExpand) {
    const probe = card.cloneNode(true);
    probe.classList.remove('in', 'gone', 'scrolls', 'at-end');
    probe.classList.add('probe');
    probe.removeAttribute('id');
    probe.hidden = false;
    for (const node of probe.querySelectorAll('[id]')) node.removeAttribute('id');
    const expand = probe.querySelector('.msg-expand');
    if (expand) expand.hidden = !withExpand;
    ui.scene.append(probe);
    const height = Math.ceil(probe.getBoundingClientRect().height);
    probe.remove();
    return height;
  }

  /** Градиент-подсказка внизу карточки: виден, пока прокрутка не в конце. */
  function syncScrollFade(card) {
    const scroll = card.querySelector('.msg-scroll');
    if (!scroll) return;
    const atEnd = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 4;
    card.classList.toggle('at-end', atEnd);
  }

  /**
   * Слот сообщения: «призрак», когда карточки нет; короткая карточка остаётся
   * в 158 px, длинная плавно раскрывает слот до min(320px, 40vh); кнопка
   * «Развернуть» у переполненной карточки отдаёт ей всю сцену (док скрыт,
   * высота окна не меняется).
   */
  function paintSlot() {
    const card = stageCard();
    ui.ghost.hidden = Boolean(card);
    if (!card) {
      state.expanded = false;
      ui.scene.classList.remove('expanded');
      ui.scene.style.removeProperty('--slot-h');
      return;
    }
    if (!ui.scene.classList.contains('expanded')) {
      state.dockH = ui.dock.offsetHeight || state.dockH;
    }
    const normalMax = Math.min(SLOT_MAX_H, Math.round(window.innerHeight * 0.4));
    const base = naturalCardHeight(card, false);
    const expandable = base > normalMax;
    const natural = expandable ? naturalCardHeight(card, true) : base;
    if (!expandable) state.expanded = false;
    let target = Math.max(SLOT_MIN_H, Math.min(natural, normalMax));
    if (state.expanded) {
      target = Math.max(SLOT_STAGE_H, target + SLOT_GAP + state.dockH);
    }
    const expand = card.querySelector('.msg-expand');
    if (expand) {
      expand.hidden = !expandable;
      expand.setAttribute('aria-expanded', String(state.expanded));
      expand.setAttribute(
        'aria-label',
        t(state.expanded ? 'room.msg.collapse' : 'room.msg.expand'),
      );
      expand
        .querySelector('use')
        ?.setAttribute('href', state.expanded ? '#i-collapse' : '#i-expand');
    }
    ui.scene.classList.toggle('expanded', state.expanded);
    ui.scene.style.setProperty('--slot-h', `${target}px`);
    card.classList.toggle('scrolls', natural > target);
    syncScrollFade(card);
  }

  /** «Развернуть»/«Свернуть»: карточка занимает всю сцену без сдвига окна. */
  function toggleExpand() {
    const card = stageCard();
    if (!card) return;
    state.expanded = !state.expanded;
    if (state.expanded) {
      const scroll = card.querySelector('.msg-scroll');
      if (scroll) scroll.scrollTop = 0;
    }
    ui.scene.classList.add('no-anim');
    paintSlot();
    void ui.scene.offsetWidth;
    ui.scene.classList.remove('no-anim');
  }

  /** Входящее заменило исходящее: своя карточка уходит сразу. */
  function dropOutgoingCard() {
    if (!state.outVisible && ui.msgOut.hidden) return;
    stopExpire('out');
    if (!ui.msgOut.hidden && !ui.msgOut.classList.contains('gone')) {
      hideCard(ui.msgOut, MSG_HIDE_MS);
    }
    state.outVisible = false;
    state.outgoing = null;
    state.outReadScheduled = false;
  }

  function showIncomingCard(text, kind, seq) {
    dropOutgoingCard();
    stopExpire('in');
    prepareCard(ui.msgIn);
    ui.inText.textContent = text;
    ui.inText.classList.toggle('code', kind === ROOM_KIND_CODE);
    ui.inCopy.hidden = kind !== ROOM_KIND_CODE;
    state.incoming = { seq, kind, text };
    // Входящее сообщение — короткая вибрация, как щелчок замка сундука.
    buzz();
  }

  function dismissIncoming() {
    if (!state.incoming || ui.msgIn.hidden || ui.msgIn.classList.contains('gone')) return;
    stopExpire('in');
    hideCard(ui.msgIn, MSG_HIDE_MS);
    paintSlot();
  }

  /** Начало ответа запускает обратный отсчёт исчезновения входящего. */
  function scheduleIncomingDismiss() {
    if (!state.incoming || ui.msgIn.hidden || ui.msgIn.classList.contains('gone')) return;
    startExpire('in', dismissIncoming);
  }

  function showOutgoingCard(text, kind) {
    stopExpire('out');
    prepareCard(ui.msgOut);
    ui.outText.textContent = text;
    ui.outText.classList.toggle('code', kind === ROOM_KIND_CODE);
    ui.outCopy.hidden = kind !== ROOM_KIND_CODE;
    setStatus('sent');
    state.outVisible = true;
    state.outReadScheduled = false;
  }

  function isMyTurn() {
    const snapshot = state.snapshot;
    return Boolean(
      snapshot &&
      snapshot.state !== 'waiting' &&
      snapshot.turn === snapshot.role &&
      !snapshot.pending &&
      !state.receiving,
    );
  }

  function updateComposerCounter() {
    const bytes = new TextEncoder().encode(ui.textarea.value).length;
    ui.counter.textContent = t('send.counter', { bytes, max: TEXT_MAX_BYTES });
    ui.counter.classList.toggle('bad', bytes > TEXT_MAX_BYTES);
    ui.send.disabled = !(bytes > 0 && bytes <= TEXT_MAX_BYTES && isMyTurn() && !state.sending);
  }

  function paintTimers() {
    const text = roomTime(state.expiresAtMs - serverNow());
    for (const element of document.querySelectorAll('[data-room-timer]')) {
      element.textContent = text;
    }
  }

  function stopClock() {
    if (state.clockTimer) clearInterval(state.clockTimer);
    state.clockTimer = null;
  }

  function startClock() {
    stopClock();
    paintTimers();
    state.clockTimer = setInterval(() => {
      paintTimers();
      if (state.active && state.expiresAtMs > 0 && serverNow() >= state.expiresAtMs) {
        endSession('expired');
      }
    }, 1000);
  }

  function persistSession() {
    if (!state.address || !state.token || !state.role) return;
    saveRoomSession({
      address: state.address,
      token: state.token,
      role: state.role,
      expiresAt: state.expiresAt,
      key: state.key,
    });
  }

  /**
   * Запоминает ключ комнаты в сессии на устройстве. Вызывается только у
   * полной комнаты (гость уже вошёл): до этого ключ на устройстве не лежит.
   * Слова не сохраняются.
   */
  async function captureRoomKey() {
    if (state.key) return;
    try {
      const exported = await getCrypto().roomExport();
      if (typeof exported?.key === 'string') {
        state.key = exported.key;
        persistSession();
      }
    } catch {
      // Воркер недоступен: комната не запомнится на устройстве — вернуться в неё нельзя.
    }
  }

  function updateRestoreLink() {
    const stored = loadRoomSession();
    ui.restore.hidden = !(stored && stored.key);
    ui.forget.hidden = !stored;
  }

  /**
   * Тихая проверка сохранённой сессии на главной «Диалога»: просроченная,
   * без ключа или уже закрытая на сервере сессия удаляется, ссылка скрывается.
   */
  async function checkStoredSession() {
    if (state.active) return;
    const stored = loadRoomSession();
    if (!stored) {
      updateRestoreLink();
      return;
    }
    if (!stored.key) {
      // Создатель ещё ждал гостя (или старая запись): вернуться нельзя.
      clearRoomSession();
      updateRestoreLink();
      return;
    }
    try {
      const result = await getRoomStatus(stored.address, stored.token);
      if (state.active) return;
      if (result?.state === 'gone') {
        clearRoomSession();
        updateRestoreLink();
        return;
      }
      if (result?.snapshot) {
        // Срок сверяем с временем сервера, а не локальными часами: при сдвиге
        // часов валидная сессия и ключ комнаты не должны стираться (T14).
        const expiresMs = Date.parse(result.snapshot.expiresAt);
        const serverMs = Date.parse(result.snapshot.serverTime);
        if (Number.isFinite(expiresMs) && Number.isFinite(serverMs) && expiresMs <= serverMs) {
          clearRoomSession();
        }
        updateRestoreLink();
      }
    } catch {
      // Сеть или лимит: ссылку не трогаем, проверим при следующем заходе.
    }
  }

  /** «Забыть комнату»: стереть сессию и ключ на этом устройстве. */
  function forgetRoom() {
    const stored = loadRoomSession();
    clearRoomSession();
    wipeRoomCrypto();
    updateRestoreLink();
    if (stored) showToast(t('toasts.roomForgotten'));
  }

  /**
   * Возврат в комнату без слов: ключ из сессии импортируется в воркер,
   * `status` по токену подтверждает слот. Мёртвая комната даёт экран
   * «Комната закрыта» или «Срок комнаты истёк».
   */
  async function handleRestore() {
    if (state.restoring) return;
    const stored = loadRoomSession();
    if (!stored || !stored.key) {
      updateRestoreLink();
      return;
    }
    state.restoring = true;
    try {
      const claim = await claimRoomLeader(stored.address, stored.role, () => void resumeBusyRoom());
      if (claim === 'cancelled') return;
      if (claim === 'waiting') {
        showRoomBusy('restore');
        return;
      }
      await restoreStoredRoom();
    } finally {
      state.restoring = false;
    }
  }

  /** Вход в сохранённую комнату; блокировка роли уже у этой вкладки. */
  async function restoreStoredRoom() {
    const stored = loadRoomSession();
    if (!stored || !stored.key) {
      updateRestoreLink();
      leaveToHome();
      return;
    }
    try {
      const result = await getRoomStatus(stored.address, stored.token);
      if (result?.snapshot) {
        try {
          await getCrypto().roomRestore({ key: stored.key, address: stored.address });
        } catch {
          clearRoomSession();
          updateRestoreLink();
          showToast(t('toasts.roomRestoreFailed'));
          leaveToHome();
          return;
        }
        state.address = stored.address;
        state.token = stored.token;
        state.role = result.snapshot.role;
        state.key = stored.key;
        state.expiresAt = result.snapshot.expiresAt;
        state.expiresAtMs = Date.parse(result.snapshot.expiresAt);
        const serverMs = Date.parse(result.snapshot.serverTime);
        state.offsetMs = Number.isFinite(serverMs) ? serverMs - Date.now() : 0;
        persistSession();
        await enterRoom(result.snapshot);
        return;
      }
      if (result?.state === 'gone') {
        const expiresMs = Date.parse(stored.expiresAt);
        const expired = Number.isFinite(expiresMs) && expiresMs <= Date.now();
        endSession(expired ? 'expired' : 'closed');
        return;
      }
      leaveToHome();
    } catch (error) {
      if (error instanceof ApiError && error.status === 429) showToast(t('toasts.rateLimited'));
      else if (error instanceof ApiError && error.status === 0) {
        showToast(t('toasts.noConnection'));
      } else showToast(t('toasts.roomRestoreFailed'));
      leaveToHome();
    }
  }

  function wipeRoomCrypto() {
    try {
      void getCrypto()
        .roomWipe()
        .catch(() => {});
    } catch {
      // Воркер уже недоступен: затирать нечего.
    }
  }

  function resetRoomDom() {
    for (const card of [ui.msgIn, ui.msgOut]) {
      card.hidden = true;
      card.classList.remove('in', 'gone');
    }
    ui.inText.textContent = '';
    ui.outText.textContent = '';
    ui.inText.classList.remove('code');
    ui.outText.classList.remove('code');
    ui.inCopy.hidden = true;
    ui.outCopy.hidden = true;
    stopExpires();
    ui.inExpireText.textContent = '';
    ui.outExpireText.textContent = '';
    setStatus('sent');
    ui.textarea.value = '';
    ui.wait.hidden = true;
    ui.ghost.hidden = false;
    state.expanded = false;
    ui.scene.classList.remove('expanded');
    ui.compose.hidden = true;
    ui.presence.dataset.p = 'online';
    ui.presence.lastElementChild.textContent = t('room.presence.online');
    setKind(ROOM_KIND_TEXT);
    resetCloseButtons();
    updateComposerCounter();
  }

  function renderRoom() {
    const snapshot = state.snapshot;
    if (!snapshot) return;
    paintPresence(snapshot);
    const myTurn = isMyTurn();
    ui.compose.hidden = !myTurn;
    ui.wait.hidden = !(snapshot.state !== 'waiting' && !myTurn);
    paintSlot();
    const last = snapshot.last;
    if (last && last.byMe && state.outgoing && last.seq === state.outgoing.seq) {
      const status = last.read ? 'read' : last.delivered ? 'delivered' : 'sent';
      setStatus(status);
      if (last.read && state.outVisible && !state.outReadScheduled) {
        state.outReadScheduled = true;
        startExpire('out', () => {
          if (!state.active) return;
          hideCard(ui.msgOut, MSG_HIDE_MS);
          state.outVisible = false;
          state.outgoing = null;
          renderRoom();
        });
      }
    }
    updateComposerCounter();
  }

  function applySnapshot(snapshot) {
    state.snapshot = snapshot;
    state.role = snapshot.role;
    const serverMs = Date.parse(snapshot.serverTime);
    if (Number.isFinite(serverMs)) state.offsetMs = serverMs - Date.now();
    const expiresMs = Date.parse(snapshot.expiresAt);
    if (Number.isFinite(expiresMs)) {
      state.expiresAtMs = expiresMs;
      state.expiresAt = snapshot.expiresAt;
    }
  }

  async function sendAck(seq) {
    if (state.acking) return;
    state.acking = true;
    const address = state.address;
    const token = state.token;
    try {
      for (let attempt = 0; attempt < ACK_ATTEMPTS; attempt += 1) {
        if (!state.active || state.address !== address || state.token !== token) return;
        try {
          await ackRoomMessage(address, token, seq);
          if (state.ackPending === seq) state.ackPending = 0;
          return;
        } catch (error) {
          if (!state.active || state.address !== address || state.token !== token) return;
          if (error instanceof ApiError && error.status === 429) {
            await waitDelay(Math.max(1, error.retryAfter || 5) * 1000);
            continue;
          }
          if (attempt + 1 < ACK_ATTEMPTS) await waitDelay(ACK_RETRY_MS * 2 ** attempt);
        }
      }
    } finally {
      state.acking = false;
    }
  }

  async function fetchBlobWithRetry(generation) {
    while (state.active && generation === state.waitGeneration) {
      try {
        return await fetchRoomBlob(state.address, state.token);
      } catch (error) {
        if (error instanceof ApiError && error.status === 429) {
          await waitDelay(Math.max(1, error.retryAfter || 5) * 1000);
          continue;
        }
        if (error instanceof ApiError && error.status === 0) {
          await waitDelay(WAIT_RETRY_MS);
          continue;
        }
        throw error;
      }
    }
    return null;
  }

  async function receiveIncoming(seq, generation) {
    state.receiving = true;
    renderRoom();
    try {
      const blob = await fetchBlobWithRetry(generation);
      if (generation !== state.waitGeneration || !state.active) return;
      state.handledIncomingSeq = seq;
      if (!blob) return;
      if (state.snapshot?.last) {
        state.snapshot = {
          ...state.snapshot,
          pending: false,
          state: 'ready',
          last: { ...state.snapshot.last, delivered: true },
        };
      }
      const direction =
        state.role === 'creator'
          ? ROOM_DIRECTION_GUEST_TO_CREATOR
          : ROOM_DIRECTION_CREATOR_TO_GUEST;
      const opened = await getCrypto().roomOpen({ blob, direction, seq });
      if (generation !== state.waitGeneration || !state.active) return;
      if (state.snapshot?.last) {
        state.snapshot = { ...state.snapshot, last: { ...state.snapshot.last, read: true } };
      }
      showIncomingCard(opened.text, opened.kind, seq);
      state.ackPending = seq;
      void sendAck(seq);
    } catch (error) {
      if (error?.code === 'memory' || error?.code === 'worker') {
        abortForCryptoFailure();
        handleCryptoFailure(error);
        return;
      }
      showToast(t('toasts.roomOpenFailed'));
    } finally {
      state.receiving = false;
      if (state.active) renderRoom();
    }
  }

  async function processSnapshot(snapshot, generation) {
    paintPresence(snapshot);
    const last = snapshot.last;
    if (
      snapshot.pending &&
      last &&
      !last.byMe &&
      last.seq > state.handledIncomingSeq &&
      !state.receiving
    ) {
      await receiveIncoming(last.seq, generation);
      if (generation !== state.waitGeneration || !state.active) return;
    }
    // Если подтверждение прочтения не дошло (сеть, лимит), следующий снимок
    // снова попробует подтвердить уже показанное сообщение.
    if (
      last &&
      !last.byMe &&
      last.delivered &&
      !last.read &&
      last.seq === state.ackPending &&
      !state.acking
    ) {
      void sendAck(last.seq);
    }
    renderRoom();
  }

  function stopWait() {
    state.waitGeneration += 1;
    if (state.waitAbort) {
      try {
        state.waitAbort.abort();
      } catch {
        // Запрос уже завершился.
      }
      state.waitAbort = null;
    }
  }

  function startWaitLoop() {
    stopWait();
    const generation = state.waitGeneration;
    void waitLoop(generation);
  }

  async function waitLoop(generation) {
    while (state.active && generation === state.waitGeneration) {
      const controller = new AbortController();
      state.waitAbort = controller;
      let result;
      try {
        result = await waitRoom(state.address, state.token, { signal: controller.signal });
      } catch (error) {
        if (generation !== state.waitGeneration || !state.active) return;
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 429) {
          await waitDelay(Math.max(1, error.retryAfter || 5) * 1000);
          continue;
        }
        await waitDelay(WAIT_RETRY_MS);
        continue;
      } finally {
        if (state.waitAbort === controller) state.waitAbort = null;
      }
      if (generation !== state.waitGeneration || !state.active) return;
      if (result.type === 'gone') {
        handleGone(result.closed);
        return;
      }
      if (result.type === 'timeout') {
        // 204 не несёт снимка: сверяемся по status, чтобы не потерять событие,
        // случившееся в окне между двумя long-poll запросами.
        await refreshStatus();
        continue;
      }
      applySnapshot(result.snapshot);
      paintTimers();
      if (state.screen === 'words') {
        if (result.snapshot.state !== 'waiting' || result.events.includes('peer_joined')) {
          await enterRoom(result.snapshot, { startWait: false });
        }
      } else if (state.screen === 'room') {
        await processSnapshot(result.snapshot, generation);
      }
      if (result.replaced) {
        // Ожидание заменила другая вкладка с тем же токеном (браузер без Web
        // Locks): пауза, чтобы вкладки не затевали пинг-понг и не выедали
        // лимит room_wait.
        await waitDelay(REPLACED_BACKOFF_MS + Math.floor(Math.random() * REPLACED_JITTER_MS));
      }
    }
  }

  function handleGone(closed) {
    if (!state.active) return;
    let reason = closed;
    if (reason !== 'closed' && reason !== 'expired') {
      reason = state.expiresAtMs > 0 && serverNow() >= state.expiresAtMs ? 'expired' : 'closed';
    }
    endSession(reason);
  }

  function hasWebLocks() {
    return typeof navigator !== 'undefined' && Boolean(navigator.locks?.request);
  }

  /**
   * Снимает блокировку лидер-вкладки и отменяет запрос в очереди. При
   * закрытии вкладки браузер освобождает блокировку сам.
   */
  function releaseRoomLock() {
    state.lockGeneration += 1;
    state.lockResume = null;
    if (state.lockAbort) {
      try {
        state.lockAbort.abort();
      } catch {
        // Запрос уже завершился.
      }
      state.lockAbort = null;
    }
    if (state.lockRelease) {
      const release = state.lockRelease;
      state.lockRelease = null;
      release();
    }
    state.leader = false;
  }

  /**
   * Одна комната — одна лидер-вкладка на роль: только она держит long-poll и
   * забирает сообщения. Блокировка Web Locks освобождается сама при закрытии
   * вкладки, поэтому вторая вкладка того же браузера ждёт в очереди
   * ('waiting') и подхватывает комнату через onResume, когда первая
   * закрывается. Без Web Locks — 'granted', а от пинг-понга страхует бэкофф
   * на replaced-ответы wait.
   *
   * @param {string} address
   * @param {'creator'|'guest'} role
   * @param {() => void} onResume - вызов, когда блокировка дошла до ждавшей вкладки.
   * @returns {Promise<'granted'|'waiting'|'cancelled'>}
   */
  async function claimRoomLeader(address, role, onResume) {
    releaseRoomLock();
    const generation = state.lockGeneration;
    if (!hasWebLocks()) {
      state.leader = true;
      return 'granted';
    }
    const controller = new AbortController();
    state.lockAbort = controller;
    let resolveGranted;
    const granted = new Promise((resolve) => {
      resolveGranted = resolve;
    });
    const request = navigator.locks.request(
      `${ROOM_LOCK_PREFIX}${address}:${role}`,
      { mode: 'exclusive', signal: controller.signal },
      () => {
        if (generation !== state.lockGeneration) return Promise.resolve();
        state.leader = true;
        state.lockAbort = null;
        resolveGranted(true);
        const resume = state.lockResume;
        if (resume) {
          state.lockResume = null;
          void resume();
        }
        return new Promise((resolve) => {
          state.lockRelease = resolve;
        });
      },
    );
    void request.catch(() => {
      // Запрос отменён до получения блокировки (ушли с экрана).
    });
    let timer = null;
    const won = await Promise.race([
      granted,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(false), LOCK_GRANT_WAIT_MS);
      }),
    ]);
    if (timer !== null) clearTimeout(timer);
    if (won) return 'granted';
    if (generation !== state.lockGeneration) return 'cancelled';
    state.lockResume = onResume;
    if (state.leader) {
      // Блокировка досталась между таймером и этой строкой.
      state.lockResume = null;
      void onResume();
      return 'granted';
    }
    return 'waiting';
  }

  function showWait(kind) {
    state.waitScreen = kind;
    $('v-wait').dataset.art = 'room';
    $('wt').textContent = t(kind === 'roomCreate' ? 'wait.roomCreateTitle' : 'wait.roomJoinTitle');
    $('ws').textContent = t(kind === 'roomCreate' ? 'wait.roomCreateText' : 'wait.roomJoinText');
  }

  function clearWait() {
    state.waitScreen = null;
  }

  async function waitMin(started, ms) {
    await sleep(Math.max(0, ms - (Date.now() - started)));
  }

  async function enterWords(words) {
    state.active = true;
    state.words = words;
    state.snapshot = null;
    state.outgoing = null;
    state.outVisible = false;
    state.incoming = null;
    state.handledIncomingSeq = 0;
    state.ackPending = 0;
    buildWords(words);
    const claim = await claimRoomLeader(state.address, 'creator', () => void resumeBusyRoom());
    if (claim === 'cancelled' || !state.active) return;
    if (claim === 'waiting') {
      showRoomBusy('words');
      return;
    }
    showWordsScreen();
  }

  function showWordsScreen() {
    state.screen = 'words';
    resetCloseButtons();
    setChest('sealed');
    updateRestoreLink();
    go('v-room-words');
    startClock();
    startWaitLoop();
  }

  /**
   * Экран «Комната открыта в другой вкладке»: эту роль уже ведёт другая
   * вкладка этого браузера. Когда она закроется, блокировка освободится и
   * эта вкладка подхватит комнату сама (resume: 'words' — слова создателя,
   * 'restore' — возврат в сохранённую комнату).
   *
   * @param {'words'|'restore'} resume
   */
  function showRoomBusy(resume) {
    state.screen = 'busy';
    state.active = true;
    state.busyResume = resume;
    resetCloseButtons();
    setChest('idle');
    go('v-room-busy');
  }

  async function resumeBusyRoom() {
    if (!state.active || state.screen !== 'busy') return;
    const resume = state.busyResume;
    state.busyResume = null;
    if (resume === 'words') {
      if (state.words) showWordsScreen();
      else leaveToHome();
      return;
    }
    await restoreStoredRoom();
  }

  async function enterRoom(snapshot, { startWait = true } = {}) {
    state.screen = 'room';
    state.active = true;
    applySnapshot(snapshot);
    await captureRoomKey();
    resetRoomDom();
    setChest('idle');
    updateRestoreLink();
    go('v-room');
    startClock();
    // Сначала запускаем цикл ожидания (он поднимает поколение waitGeneration),
    // и только потом забираем входящее из снимка: иначе fetch успеет забрать
    // блоб, а receiveIncoming отбросит результат как устаревший.
    if (startWait) startWaitLoop();
    void processSnapshot(snapshot, state.waitGeneration);
  }

  async function handleSend() {
    if (state.sending) return;
    const text = ui.textarea.value;
    if (!text) return;
    const bytes = new TextEncoder().encode(text).length;
    if (bytes > TEXT_MAX_BYTES) return;
    const snapshot = state.snapshot;
    if (!snapshot || !isMyTurn()) return;

    const direction =
      state.role === 'creator' ? ROOM_DIRECTION_CREATOR_TO_GUEST : ROOM_DIRECTION_GUEST_TO_CREATOR;
    const seq = snapshot.seq + 1;
    const kind = state.kind;
    state.sending = true;
    updateComposerCounter();
    try {
      const sealed = await getCrypto().roomSeal({ kind, text, direction, seq });
      const sent = await sendRoomMessage(state.address, state.token, sealed.blob);
      const sentSeq = Number.isInteger(sent?.seq) ? sent.seq : seq;
      const serverMs = Date.parse(sent?.serverTime);
      if (Number.isFinite(serverMs)) state.offsetMs = serverMs - Date.now();
      const base = state.snapshot ?? snapshot;
      const alreadyFresh = Boolean(base.last && base.last.seq === sentSeq && base.last.byMe);
      if (!alreadyFresh) {
        // Событие ещё не пришло: показываем «Отправлено» сразу, не дожидаясь wait.
        state.snapshot = {
          ...base,
          state: 'holding',
          seq: sentSeq,
          pending: true,
          turn: base.role === 'creator' ? 'guest' : 'creator',
          last: { seq: sentSeq, byMe: true, delivered: false, read: false },
        };
      }
      state.outgoing = { seq: sentSeq, kind, text };
      state.outReadScheduled = false;
      ui.textarea.value = '';
      dismissIncoming();
      showOutgoingCard(text, kind);
      renderRoom();
    } catch (error) {
      if (error?.code === 'memory' || error?.code === 'worker') {
        wipeRoomCrypto();
        handleCryptoFailure(error);
        return;
      }
      if (error instanceof ApiError && error.status === 429) {
        showToast(t('toasts.rateLimited'));
      } else {
        showToast(t('toasts.roomSendFailed'));
        void refreshStatus();
      }
    } finally {
      state.sending = false;
      if (state.active) updateComposerCounter();
    }
  }

  async function refreshStatus() {
    if (!state.active || !state.address || !state.token) return;
    try {
      const result = await getRoomStatus(state.address, state.token);
      if (result?.snapshot) {
        applySnapshot(result.snapshot);
        paintTimers();
        if (state.screen === 'words') {
          if (result.snapshot.state !== 'waiting') {
            await enterRoom(result.snapshot, { startWait: false });
          }
          return;
        }
        if (state.screen === 'room') await processSnapshot(result.snapshot, state.waitGeneration);
      } else if (result?.state === 'gone') {
        handleGone(null);
      }
    } catch {
      // Временная сеть: следующий wait повторит запрос сам.
    }
  }

  async function handleCreate() {
    if (state.creating) return;
    state.creating = true;
    const started = Date.now();
    showWait('roomCreate');
    go('v-wait');
    setChest('sealing');
    buzz(1250);
    try {
      let info = null;
      let created = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        info = await getCrypto().roomCreate(wordLang());
        try {
          created = await createRoom({ address: info.address, verifierHash: info.verifierHash });
          break;
        } catch (error) {
          if (error instanceof ApiError && error.status === 409) continue;
          throw error;
        }
      }
      if (!created) throw Object.assign(new Error('conflict'), { code: 'conflict' });
      await waitMin(started, WAIT_SEAL_MS);
      clearWait();
      state.creating = false;
      state.role = 'creator';
      state.address = info.address;
      state.token = created.token;
      // Приглашение ещё не полное: ключ на устройстве не храним до входа гостя.
      state.key = null;
      state.expiresAt = created.expiresAt;
      state.expiresAtMs = Date.parse(created.expiresAt);
      const serverMs = Date.parse(created.serverTime);
      state.offsetMs = Number.isFinite(serverMs) ? serverMs - Date.now() : 0;
      persistSession();
      await enterWords(info.words);
    } catch (error) {
      clearWait();
      state.creating = false;
      if (error?.code === 'memory' || error?.code === 'worker') {
        wipeRoomCrypto();
        handleCryptoFailure(error);
        return;
      }
      wipeRoomCrypto();
      setChest('idle');
      go('v-home');
      if (error instanceof ApiError && error.status === 429) showToast(t('toasts.rateLimited'));
      else if (error instanceof ApiError && error.status === 503) {
        showToast(t('toasts.overloaded'));
      } else if (error instanceof ApiError && error.status === 0) {
        showToast(t('toasts.noConnection'));
      } else showToast(t('toasts.roomCreateFailed'));
    }
  }

  async function tryRestoreSession(address) {
    const stored = loadRoomSession();
    if (!stored || stored.address !== address) return null;
    try {
      const result = await getRoomStatus(address, stored.token);
      if (result?.snapshot) {
        state.address = address;
        state.token = stored.token;
        state.role = result.snapshot.role;
        state.expiresAt = result.snapshot.expiresAt;
        state.expiresAtMs = Date.parse(result.snapshot.expiresAt);
        persistSession();
        return result.snapshot;
      }
      if (result?.state === 'gone') {
        clearRoomSession();
        updateRestoreLink();
      }
      return null;
    } catch (error) {
      if (error instanceof ApiError && (error.status === 429 || error.status === 0)) throw error;
      return null;
    }
  }

  async function handleJoin() {
    if (state.joining) return;
    const { values, script } = joinSlots.readState();
    if (script !== 'ru' && script !== 'en') {
      joinSlots.update();
      return;
    }
    let wordSet;
    try {
      wordSet = await getWordSet(script);
    } catch {
      showToast(t('toasts.wordsFailed'));
      return;
    }
    if (!values.every((word) => wordSet.has(word))) {
      joinSlots.update();
      return;
    }
    const phrase = values.join(' ');
    const started = Date.now();
    state.joining = true;
    showWait('roomJoin');
    go('v-wait');
    setChest('opening');
    buzz(900);
    try {
      const identity = await getCrypto().roomJoin(phrase);
      try {
        const exported = await getCrypto().roomExport();
        if (typeof exported?.key === 'string') state.key = exported.key;
      } catch {
        // Ключ не экспортирован: комната не запомнится, но вход продолжится.
      }
      const restored = await tryRestoreSession(identity.address);
      if (restored) {
        await waitMin(started, WAIT_OPEN_MS);
        clearWait();
        state.joining = false;
        joinSlots.clear();
        const claim = await claimRoomLeader(
          identity.address,
          restored.role,
          () => void resumeBusyRoom(),
        );
        if (claim === 'waiting') {
          showRoomBusy('restore');
          return;
        }
        if (claim === 'granted') await enterRoom(restored);
        return;
      }
      let joined;
      try {
        joined = await joinRoom(identity.address, identity.proof);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          await waitMin(started, WAIT_OPEN_MS);
          clearWait();
          state.joining = false;
          wipeRoomCrypto();
          setChest('idle');
          go('v-room-nf');
          return;
        }
        throw error;
      }
      await waitMin(started, WAIT_OPEN_MS);
      clearWait();
      state.joining = false;
      state.address = identity.address;
      state.token = joined.token;
      state.role = joined.role;
      state.expiresAt = joined.snapshot.expiresAt;
      state.expiresAtMs = Date.parse(joined.snapshot.expiresAt);
      persistSession();
      joinSlots.clear();
      const claim = await claimRoomLeader(
        identity.address,
        joined.role,
        () => void resumeBusyRoom(),
      );
      if (claim === 'waiting') {
        showRoomBusy('restore');
        return;
      }
      if (claim === 'granted') await enterRoom(joined.snapshot);
    } catch (error) {
      clearWait();
      state.joining = false;
      if (error?.code === 'memory' || error?.code === 'worker') {
        wipeRoomCrypto();
        handleCryptoFailure(error);
        return;
      }
      wipeRoomCrypto();
      setChest('idle');
      go('v-room-join');
      if (error instanceof ApiError && error.status === 429) showToast(t('toasts.rateLimited'));
      else if (error instanceof ApiError && error.status === 0) {
        showToast(t('toasts.noConnection'));
      } else showToast(t('toasts.roomJoinFailed'));
    }
  }

  function openJoinScreen() {
    joinSlots.update();
    warmCrypto();
    go('v-room-join');
    window.setTimeout(
      () => {
        if (!ui.join.hidden) {
          joinSlots.refresh();
          joinSlots.focusFirst();
        }
      },
      reducedMotion ? 0 : 240,
    );
  }

  async function handleJoinPaste() {
    const result = await joinSlots.pasteFromClipboard();
    if (result === 'empty') showToast(t('toasts.clipboardEmpty'));
    else if (result === 'denied') showToast(t('toasts.pasteHint'));
  }

  function resetRoomState() {
    state.role = null;
    state.address = null;
    state.token = null;
    state.key = null;
    state.expiresAt = '';
    state.expiresAtMs = 0;
    state.offsetMs = 0;
    state.snapshot = null;
    state.words = null;
    state.outgoing = null;
    state.outVisible = false;
    state.outReadScheduled = false;
    state.incoming = null;
    state.handledIncomingSeq = 0;
    state.ackPending = 0;
    state.acking = false;
    state.busyResume = null;
    state.waitScreen = null;
  }

  function stopActivity() {
    state.active = false;
    state.screen = null;
    releaseRoomLock();
    stopWait();
    stopClock();
    stopExpires();
    cancelDelays();
  }

  function abortForCryptoFailure() {
    stopActivity();
    clearRoomSession();
    updateRestoreLink();
    resetCloseButtons();
    setChest('idle');
    wipeRoomCrypto();
  }

  function endSession(reason) {
    stopActivity();
    clearRoomSession();
    updateRestoreLink();
    resetRoomDom();
    resetRoomState();
    wipeRoomCrypto();
    setChest('idle');
    go(reason === 'expired' ? 'v-room-expired' : 'v-room-closed');
  }

  function leaveToHome() {
    stopActivity();
    resetRoomDom();
    resetRoomState();
    wipeRoomCrypto();
    updateRestoreLink();
    setChest('idle');
    go('v-home');
  }

  /**
   * Уход с экрана слов: слова — одноразовое приглашение и показываются один
   * раз, вернуться к ним после ухода нельзя. Поэтому пустую комнату закрываем,
   * чтобы в неё не вошёл собеседник, которого создатель уже не увидит.
   */
  async function leaveWords() {
    if (!state.active || state.screen !== 'words') {
      leaveToHome();
      return;
    }
    const address = state.address;
    const token = state.token;
    stopActivity();
    if (address && token) {
      try {
        await closeRoom(address, token);
      } catch {
        // Сеть подвела — комната всё равно истечёт сама.
      }
    }
    clearRoomSession();
    resetRoomDom();
    resetRoomState();
    wipeRoomCrypto();
    updateRestoreLink();
    setChest('idle');
    go('v-home');
  }

  async function closeRoomNow() {
    if (!state.address || !state.token) return;
    const address = state.address;
    const token = state.token;
    try {
      await closeRoom(address, token);
    } catch (error) {
      if (error instanceof ApiError && error.status === 429) showToast(t('toasts.rateLimited'));
      else showToast(t('toasts.roomCloseFailed'));
      resetCloseButtons();
      return;
    }
    endSession('closed');
  }

  function syncLanguage() {
    if (state.waitScreen) showWait(state.waitScreen);
    for (const button of closeButtons) {
      const armed = armedClose.has(button);
      button.classList.toggle('danger', armed);
      setCloseLabel(button, armed);
    }
    setKind(state.kind);
    if (state.snapshot && state.active) {
      paintPresence(state.snapshot);
      setStatus(state.outStatus);
      renderRoom();
    }
    paintExpire('in');
    paintExpire('out');
    joinSlots.update();
    updateComposerCounter();
  }

  ui.create.addEventListener('click', () => void handleCreate());
  ui.joinHome.addEventListener('click', openJoinScreen);
  ui.restore.addEventListener('click', () => void handleRestore());
  ui.forget.addEventListener('click', forgetRoom);
  ui.joinSubmit.addEventListener('click', () => void handleJoin());
  ui.joinPaste.addEventListener('click', () => void handleJoinPaste());
  ui.joinBack.addEventListener('click', () => {
    joinSlots.clear();
    go('v-home');
  });
  ui.nfRetry.addEventListener('click', openJoinScreen);
  ui.nfHome.addEventListener('click', leaveToHome);
  ui.closedHome.addEventListener('click', leaveToHome);
  ui.expiredHome.addEventListener('click', leaveToHome);
  ui.busyHome.addEventListener('click', leaveToHome);
  ui.wordsHome.addEventListener('click', () => void leaveWords());
  ui.wordsCopy.addEventListener('click', copyWords);
  ui.words.addEventListener('click', (event) => {
    if (event.target.closest('.w')) copyWords();
  });
  ui.wordsClose.addEventListener('click', () => armClose(ui.wordsClose, () => void closeRoomNow()));
  ui.close.addEventListener('click', () => armClose(ui.close, () => void closeRoomNow()));
  ui.send.addEventListener('click', () => void handleSend());
  ui.textarea.addEventListener('input', () => {
    updateComposerCounter();
    if (ui.textarea.value.trim() !== '') scheduleIncomingDismiss();
  });
  ui.inCopy.addEventListener('click', () => {
    void copyText(ui.inText.textContent, t('toasts.codeCopied'));
  });
  ui.outCopy.addEventListener('click', () => {
    void copyText(ui.outText.textContent, t('toasts.codeCopied'));
  });
  ui.kind.addEventListener('click', (event) => {
    const button = event.target.closest('[data-kind-btn]');
    if (!button) return;
    setKind(button.dataset.kindBtn === 'code' ? ROOM_KIND_CODE : ROOM_KIND_TEXT);
  });
  ui.kind.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = state.kind === ROOM_KIND_CODE ? ROOM_KIND_TEXT : ROOM_KIND_CODE;
    setKind(next);
    const selector = next === ROOM_KIND_CODE ? '[data-kind-btn="code"]' : '[data-kind-btn="text"]';
    ui.kind.querySelector(selector)?.focus();
  });

  /**
   * Хук смены блока главной: при открытии «Диалога» тихо проверяем
   * сохранённую сессию, чтобы «залипшая» ссылка возврата исчезла.
   *
   * @param {'notes'|'room'} mode
   */
  function onHomeMode(mode) {
    if (mode === 'room') void checkStoredSession();
  }

  for (const card of [ui.msgIn, ui.msgOut]) {
    const scroll = card.querySelector('.msg-scroll');
    scroll?.addEventListener('scroll', () => syncScrollFade(card));
  }
  ui.inExpand.addEventListener('click', toggleExpand);
  ui.outExpand.addEventListener('click', toggleExpand);
  window.addEventListener('resize', () => {
    if (state.active && state.screen === 'room') paintSlot();
  });

  updateRestoreLink();
  resetRoomDom();
  joinSlots.update();
  void checkStoredSession();

  return { syncLanguage, onHomeMode };
}
