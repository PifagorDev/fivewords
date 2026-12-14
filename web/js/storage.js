// SPDX-License-Identifier: AGPL-3.0-only

const STORAGE_KEY = 'sunduk-active-v1';

/**
 * Загружает активное отправленное сообщение. Слова и ключи не хранятся:
 * только адрес, токен отзыва и срок, чтобы можно было узнать статус.
 *
 * @returns {{ address: string, token: string, expiresAt: string, serverOffsetMs?: number }|null}
 */
export function loadActive() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (
      typeof data?.address !== 'string' ||
      typeof data?.token !== 'string' ||
      typeof data?.expiresAt !== 'string' ||
      !Number.isFinite(new Date(data.expiresAt).getTime())
    ) {
      localStorage.removeItem(STORAGE_KEY);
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
  } catch {
    // В приватном режиме localStorage может быть недоступен: отправка не блокируется.
  }
}

export function clearActive() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
