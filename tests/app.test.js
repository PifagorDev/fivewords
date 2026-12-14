// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildApp } from '../server/app.js';
import { MAX_REQUEST_BODY_BYTES } from '../web/js/protocol.js';

const fakeStore = {
  create: async () => new Date(),
  open: async () => null,
  status: async () => ({ state: 'gone' }),
  delete: async () => {},
};

/** Собирает приложение с заглушкой хранилища: БД для smoke-тестов не нужна. */
function buildTestApp() {
  return buildApp({ store: fakeStore, serverSecret: Buffer.alloc(32, 1) });
}

test('приложение собирается и отвечает 404 на неизвестный маршрут', async (t) => {
  const app = buildTestApp();
  t.after(async () => {
    await app.close();
  });

  const response = await app.inject({ method: 'GET', url: '/api/v1/unknown' });
  assert.equal(response.statusCode, 404);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.deepEqual(response.json(), { error: 'not_found' });

  const root = await app.inject({ method: 'GET', url: '/api/v1' });
  assert.equal(root.statusCode, 404);
  assert.equal(root.headers['cache-control'], 'no-store');
  assert.deepEqual(root.json(), { error: 'not_found' });
});

test('тело запроса больше лимита отклоняется с 413', async (t) => {
  const app = buildTestApp();
  t.after(async () => {
    await app.close();
  });

  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/secrets',
    headers: { 'content-type': 'application/json' },
    payload: 'x'.repeat(MAX_REQUEST_BODY_BYTES + 1),
  });

  assert.equal(response.statusCode, 413);
});
