// SPDX-License-Identifier: AGPL-3.0-only

import { ROOM_POLL_TIMEOUT_MS } from './protocol.js';

const API_BASE = '/api/v1';
// Обычный запрос не должен ждать молчащий сервер вечно: по таймауту — сетевая
// ошибка ApiError(0), как при обрыве. Long-poll ждёт дольше сервера (25 с).
const REQUEST_TIMEOUT_MS = 15_000;
const POLL_TIMEOUT_MS = ROOM_POLL_TIMEOUT_MS + 5_000;

/** Ошибка API с HTTP-статусом и Retry-After для 429. */
export class ApiError extends Error {
  constructor(status, { retryAfter = 0 } = {}) {
    super(`api_${status}`);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

/**
 * @param {string} path
 * @param {{ method?: string, body?: object, signal?: AbortSignal, timeoutMs?: number }} [options]
 * @returns {Promise<Response>}
 */
async function request(
  path,
  { method = 'POST', body, signal, timeoutMs = REQUEST_TIMEOUT_MS } = {},
) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', abort, { once: true });
  }
  const timer = setTimeout(abort, timeoutMs);

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      cache: 'no-store',
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (error) {
    // Отмена вызывающим кодом (обрыв long-poll) — не сетевая ошибка: отдаём как есть.
    if (error?.name === 'AbortError' && signal?.aborted) throw error;
    // Обрыв, отказ сети или таймаут молчащего сервера — сетевая ошибка.
    throw new ApiError(0);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }

  if (response.status === 429) {
    throw new ApiError(429, { retryAfter: Number(response.headers.get('Retry-After') ?? 20) });
  }
  if (!response.ok) throw new ApiError(response.status);
  return response;
}

/**
 * @param {{ address: string, blob: string, ttl: string, revokeHash: string }} payload
 * @returns {Promise<{ expiresAt: string }>}
 */
export async function createSecret(payload) {
  const response = await request('/secrets', { body: payload });
  return response.json();
}

/**
 * @param {string} address
 * @returns {Promise<Uint8Array>}
 */
export async function openSecret(address) {
  const response = await request(`/secrets/${encodeURIComponent(address)}/open`);
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * @param {string} address
 * @param {string} token
 * @returns {Promise<{ state: 'waiting'|'read'|'gone', expiresAt?: string, serverTime?: string }>}
 */
export async function getStatus(address, token) {
  const response = await request(`/secrets/${encodeURIComponent(address)}/status`, {
    body: { token },
  });
  return response.json();
}

/**
 * @param {string} address
 * @param {string} token
 * @returns {Promise<void>}
 */
export async function deleteSecret(address, token) {
  await request(`/secrets/${encodeURIComponent(address)}/delete`, { body: { token } });
}

/**
 * Создаёт комнату «Диалог».
 *
 * @param {{ address: string, verifierHash: string }} payload
 * @returns {Promise<{ token: string, expiresAt: string, serverTime: string }>}
 */
export async function createRoom(payload) {
  const response = await request('/rooms', { body: payload });
  return response.json();
}

/**
 * Вход гостя по proof знания слов.
 *
 * @param {string} address
 * @param {string} proof
 * @returns {Promise<{ token: string, role: 'guest', snapshot: object }>}
 */
export async function joinRoom(address, proof) {
  const response = await request(`/rooms/${encodeURIComponent(address)}/join`, {
    body: { proof },
  });
  return response.json();
}

/**
 * Снимок комнаты для возврата в свой слот (после reload или потери сети).
 *
 * @param {string} address
 * @param {string} token
 * @returns {Promise<{ snapshot?: object, state?: 'gone' }>}
 */
export async function getRoomStatus(address, token) {
  const response = await request(`/rooms/${encodeURIComponent(address)}/status`, {
    body: { token },
  });
  return response.json();
}

/**
 * Long-poll ожидания событий комнаты.
 *
 * @param {string} address
 * @param {string} token
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<{ type: 'timeout' } | { type: 'gone', closed: string|null, events: string[] } | { type: 'snapshot', snapshot: object, events: string[], replaced: boolean }>}
 */
export async function waitRoom(address, token, { signal } = {}) {
  const response = await request(`/rooms/${encodeURIComponent(address)}/wait`, {
    body: { token },
    signal,
    timeoutMs: POLL_TIMEOUT_MS,
  });
  if (response.status === 204) return { type: 'timeout' };
  const data = await response.json();
  if (data.state === 'gone') {
    return { type: 'gone', closed: data.closed ?? null, events: data.events ?? [] };
  }
  return {
    type: 'snapshot',
    snapshot: data.snapshot,
    events: data.events ?? [],
    // true — этот wait заменён более новым ожиданием того же участника
    // (другая вкладка): клиент делает паузу перед следующим запросом.
    replaced: data.replaced === true,
  };
}

/**
 * Отправляет зашифрованный блоб сообщения комнаты.
 *
 * @param {string} address
 * @param {string} token
 * @param {string} blob - base64
 * @returns {Promise<{ seq: number, serverTime: string }>}
 */
export async function sendRoomMessage(address, token, blob) {
  const response = await request(`/rooms/${encodeURIComponent(address)}/send`, {
    body: { token, blob },
  });
  return response.json();
}

/**
 * Забирает блоб сообщения (атомарно удаляет его на сервере и передаёт ход).
 *
 * @param {string} address
 * @param {string} token
 * @returns {Promise<Uint8Array|null>} 4137 байт или null, если сообщения нет.
 */
export async function fetchRoomBlob(address, token) {
  const response = await request(`/rooms/${encodeURIComponent(address)}/fetch`, {
    body: { token },
  });
  if (response.status === 204) return null;
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * Подтверждает расшифровку сообщения («Прочитано» у отправителя).
 *
 * @param {string} address
 * @param {string} token
 * @param {number} seq
 * @returns {Promise<void>}
 */
export async function ackRoomMessage(address, token, seq) {
  await request(`/rooms/${encodeURIComponent(address)}/ack`, { body: { token, seq } });
}

/**
 * Закрывает комнату (ответ всегда 204, если сервер доступен).
 *
 * @param {string} address
 * @param {string} token
 * @returns {Promise<void>}
 */
export async function closeRoom(address, token) {
  await request(`/rooms/${encodeURIComponent(address)}/close`, { body: { token } });
}
