// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createSecret, waitRoom } from '../web/js/api.js';
import { ROOM_POLL_TIMEOUT_MS } from '../web/js/protocol.js';

/**
 * Подменяет fetch: запрос «висит», пока не отменят signal.
 *
 * @returns {() => void} восстановление исходного fetch.
 */
function stubHangingFetch() {
  const original = globalThis.fetch;
  globalThis.fetch = (url, options) =>
    new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    });
  return () => {
    globalThis.fetch = original;
  };
}

test('api: молчащий сервер — запрос отклоняется по таймауту как ApiError(0)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const restore = stubHangingFetch();
  t.after(restore);

  const pending = createSecret({ address: 'a', blob: 'b', ttl: '24h', revokeHash: 'c' });
  t.mock.timers.tick(15_000);
  await assert.rejects(pending, (error) => error.status === 0);
});

test('api: long-poll не обрывается раньше серверного удержания 25 с', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const restore = stubHangingFetch();
  t.after(restore);

  let settled = false;
  const pending = waitRoom('a'.repeat(43), 't'.repeat(43));
  void pending.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );

  t.mock.timers.tick(ROOM_POLL_TIMEOUT_MS);
  await Promise.resolve();
  assert.equal(settled, false);

  t.mock.timers.tick(4_999);
  await Promise.resolve();
  assert.equal(settled, false);

  t.mock.timers.tick(1);
  await assert.rejects(pending, (error) => error.status === 0);
});

test('api: отмена long-poll вызывающим кодом отдаётся как AbortError, а не ApiError', async () => {
  const restore = stubHangingFetch();
  try {
    const controller = new AbortController();
    const pending = waitRoom('a'.repeat(43), 't'.repeat(43), { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, (error) => error.name === 'AbortError');
  } finally {
    restore();
  }
});
