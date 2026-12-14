// SPDX-License-Identifier: AGPL-3.0-only

const API_BASE = '/api/v1';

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
 * @param {{ method?: string, body?: object }} [options]
 * @returns {Promise<Response>}
 */
async function request(path, { method = 'POST', body } = {}) {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      cache: 'no-store',
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0);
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
