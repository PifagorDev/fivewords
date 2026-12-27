// SPDX-License-Identifier: AGPL-3.0-only

const STORAGE_KEY = 'fivewords-active-v1';
// Ключ времён v1.0–v1.1: одноразово переносим запись на новый ключ, чтобы
// у тех, кто уже отправил сообщение, не пропало «Последнее отправленное».
const LEGACY_STORAGE_KEY = 'sunduk-active-v1';

// Адрес и токен — 32 байта в base64url без паддинга: ровно 43 символа.
const ID_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
// Ключ комнаты (master) — тоже 32 байта: последний символ несёт только 4
// значащих бита, поэтому каноническая запись заканчивается одним из этих символов.
const CANONICAL_KEY_PATTERN = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u;

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isId(value) {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

/**
 * Читает сырое значение активного сообщения, при необходимости перенося
 * запись со старого ключа на новый.
 *
 * @returns {string|null}
 */
function readRawActive() {
  try {
    const current = localStorage.getItem(STORAGE_KEY);
    if (current !== null) {
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      return current;
    }
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy === null) return null;
    localStorage.setItem(STORAGE_KEY, legacy);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    return legacy;
  } catch {
    return null;
  }
}

/**
 * Загружает активное отправленное сообщение. Слова и ключи не хранятся:
 * только адрес, токен отзыва и срок, чтобы можно было узнать статус.
 *
 * @returns {{ address: string, token: string, expiresAt: string, serverOffsetMs?: number }|null}
 */
export function loadActive() {
  try {
    const raw = readRawActive();
    if (!raw) return null;
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      return null;
    }
    if (
      !isId(data?.address) ||
      !isId(data?.token) ||
      typeof data?.expiresAt !== 'string' ||
      !Number.isFinite(new Date(data.expiresAt).getTime())
    ) {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      return null;
    }
    const active = { address: data.address, token: data.token, expiresAt: data.expiresAt };
    // Смещение часов — только подсказка для таймеров: битое значение отбрасываем.
    if (Number.isFinite(data.serverOffsetMs)) active.serverOffsetMs = data.serverOffsetMs;
    return active;
  } catch {
    return null;
  }
}

/**
 * @param {{ address: string, token: string, expiresAt: string, serverOffsetMs?: number }} active
 */
export function saveActive(active) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(active));
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // В приватном режиме localStorage может быть недоступен: отправка не блокируется.
  }
}

export function clearActive() {
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // ignore
  }
}

// Сессия комнаты «Диалог»: адрес, токен, роль, срок и ключ комнаты (master,
// 32 байта base64url). Слова на устройстве не хранятся. Ключ появляется только
// у полной комнаты (гость вошёл) и живёт до конца её часа — чтобы вернуться
// после закрытия вкладки без слов; стирается при закрытии, истечении и
// по кнопке «Забыть комнату».
const ROOM_STORAGE_KEY = 'fivewords-room-v1';
const ROOM_ROLES = Object.freeze(['creator', 'guest']);

/**
 * Загружает сессию комнаты. Битая запись удаляется. Срок здесь не проверяется
 * по локальным часам (T14: часы устройства могут врать) — жива ли комната,
 * решает сервер по `status`, и до этого ответа запись не стирается.
 *
 * @returns {{ address: string, token: string, role: 'creator'|'guest', expiresAt: string, key: string|null }|null}
 */
export function loadRoomSession() {
  try {
    const raw = localStorage.getItem(ROOM_STORAGE_KEY);
    if (!raw) return null;
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      localStorage.removeItem(ROOM_STORAGE_KEY);
      return null;
    }
    if (
      !isId(data?.address) ||
      !isId(data?.token) ||
      !ROOM_ROLES.includes(data?.role) ||
      typeof data?.expiresAt !== 'string' ||
      !Number.isFinite(new Date(data.expiresAt).getTime())
    ) {
      localStorage.removeItem(ROOM_STORAGE_KEY);
      return null;
    }
    let key = null;
    if (data.key !== undefined && data.key !== null) {
      if (typeof data.key !== 'string' || !CANONICAL_KEY_PATTERN.test(data.key)) {
        localStorage.removeItem(ROOM_STORAGE_KEY);
        return null;
      }
      key = data.key;
    }
    return {
      address: data.address,
      token: data.token,
      role: data.role,
      expiresAt: data.expiresAt,
      key,
    };
  } catch {
    return null;
  }
}

/**
 * @param {{ address: string, token: string, role: 'creator'|'guest', expiresAt: string, key?: string|null }} session
 */
export function saveRoomSession(session) {
  try {
    const data = {
      address: session.address,
      token: session.token,
      role: session.role,
      expiresAt: session.expiresAt,
    };
    if (typeof session.key === 'string' && CANONICAL_KEY_PATTERN.test(session.key)) {
      data.key = session.key;
    }
    localStorage.setItem(ROOM_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Приватный режим: сессия не сохранится, работа комнаты не блокируется.
  }
}

export function clearRoomSession() {
  try {
    localStorage.removeItem(ROOM_STORAGE_KEY);
  } catch {
    // ignore
  }
}
