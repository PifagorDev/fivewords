// SPDX-License-Identifier: AGPL-3.0-only

const STORAGE_KEY = 'fivewords-active-v1';
// Ключ времён v1.0–v1.1: одноразово переносим запись на новый ключ, чтобы
// у тех, кто уже отправил сообщение, не пропало «Последнее отправленное».
const LEGACY_STORAGE_KEY = 'sunduk-active-v1';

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
      typeof data?.address !== 'string' ||
      typeof data?.token !== 'string' ||
      typeof data?.expiresAt !== 'string' ||
      !Number.isFinite(new Date(data.expiresAt).getTime())
    ) {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      return null;
    }
    return data;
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
