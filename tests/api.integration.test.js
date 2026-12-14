// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';

import { buildApp } from '../server/app.js';
import { RateLimiter } from '../server/rate-limit.js';
import { SecretStore } from '../server/secret-store.js';
import { BLOB_BYTES } from '../web/js/protocol.js';
import { ensureSchema, getConfig, skipReason, withPool } from './integration-helpers.js';

/**
 * @param {import('mysql2/promise').Pool} pool
 * @param {RateLimiter} [rateLimiter]
 */
function buildApi(pool, rateLimiter = new RateLimiter()) {
  return buildApp({
    store: new SecretStore(pool, { maxSecrets: 50000 }),
    rateLimiter,
    serverSecret: getConfig().serverSecret,
  });
}

/** Готовит тело create и сырые значения для проверок. */
function makePayload() {
  const token = randomBytes(32);
  const address = randomBytes(32);
  const blob = randomBytes(BLOB_BYTES);
  return {
    address,
    blob,
    token,
    body: {
      address: address.toString('base64url'),
      blob: blob.toString('base64'),
      ttl: '1h',
      revokeHash: createHash('sha256').update(token).digest().toString('base64url'),
    },
  };
}

async function cleanup(pool, address) {
  await pool.execute('DELETE FROM secrets WHERE address = ?', [address]);
}

test('полный сценарий API: create, open, status, delete', { skip: skipReason }, async () => {
  await withPool(async (pool) => {
    await ensureSchema(pool);
    const app = buildApi(pool);
    const payload = makePayload();
    const unread = makePayload();

    try {
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/secrets',
        payload: payload.body,
      });
      assert.equal(created.statusCode, 201);
      assert.ok(new Date(created.json().expiresAt).getTime() > Date.now());

      const duplicate = await app.inject({
        method: 'POST',
        url: '/api/v1/secrets',
        payload: payload.body,
      });
      assert.equal(duplicate.statusCode, 409);

      const waiting = await app.inject({
        method: 'POST',
        url: `/api/v1/secrets/${payload.body.address}/status`,
        payload: { token: payload.token.toString('base64url') },
      });
      assert.equal(waiting.statusCode, 200);
      assert.equal(waiting.json().state, 'waiting');
      assert.ok(waiting.json().expiresAt);
      assert.ok(waiting.json().serverTime);

      const wrongToken = await app.inject({
        method: 'POST',
        url: `/api/v1/secrets/${payload.body.address}/status`,
        payload: { token: randomBytes(32).toString('base64url') },
      });
      assert.deepEqual(wrongToken.json(), { state: 'gone' });

      const opened = await app.inject({
        method: 'POST',
        url: `/api/v1/secrets/${payload.body.address}/open`,
      });
      assert.equal(opened.statusCode, 200);
      assert.match(opened.headers['content-type'], /^application\/octet-stream/);
      assert.equal(opened.headers['cache-control'], 'no-store');
      assert.equal(opened.rawPayload.length, BLOB_BYTES);
      assert.deepEqual(opened.rawPayload, payload.blob);

      // Второе открытие — фальшивка того же размера с теми же заголовками.
      const fake = await app.inject({
        method: 'POST',
        url: `/api/v1/secrets/${payload.body.address}/open`,
      });
      assert.equal(fake.statusCode, 200);
      assert.equal(fake.rawPayload.length, BLOB_BYTES);
      assert.notDeepEqual(fake.rawPayload, payload.blob);

      const read = await app.inject({
        method: 'POST',
        url: `/api/v1/secrets/${payload.body.address}/status`,
        payload: { token: payload.token.toString('base64url') },
      });
      assert.equal(read.json().state, 'read');

      const deleted = await app.inject({
        method: 'POST',
        url: `/api/v1/secrets/${payload.body.address}/delete`,
        payload: { token: payload.token.toString('base64url') },
      });
      assert.equal(deleted.statusCode, 204);

      // Сообщение уже прочитано: удаление отправителем не должно
      // затирать факт чтения, статус остаётся «Прочитано».
      const readAfterDelete = await app.inject({
        method: 'POST',
        url: `/api/v1/secrets/${payload.body.address}/status`,
        payload: { token: payload.token.toString('base64url') },
      });
      assert.equal(readAfterDelete.json().state, 'read');
      assert.ok(readAfterDelete.json().expiresAt);

      // Удаление до чтения — статус gone, open отдаёт фальшивку.
      const createdUnread = await app.inject({
        method: 'POST',
        url: '/api/v1/secrets',
        payload: unread.body,
      });
      assert.equal(createdUnread.statusCode, 201);

      const deletedUnread = await app.inject({
        method: 'POST',
        url: `/api/v1/secrets/${unread.body.address}/delete`,
        payload: { token: unread.token.toString('base64url') },
      });
      assert.equal(deletedUnread.statusCode, 204);

      const goneUnread = await app.inject({
        method: 'POST',
        url: `/api/v1/secrets/${unread.body.address}/status`,
        payload: { token: unread.token.toString('base64url') },
      });
      assert.equal(goneUnread.json().state, 'gone');
      assert.ok(goneUnread.json().expiresAt);
    } finally {
      await cleanup(pool, payload.address);
      await cleanup(pool, unread.address);
      await app.close();
    }
  });
});

test(
  'битый запрос create отклоняется, open неизвестного адреса — 4137 байт',
  { skip: skipReason },
  async () => {
    await withPool(async (pool) => {
      await ensureSchema(pool);
      const app = buildApi(pool);
      const payload = makePayload();

      try {
        const shortBlob = { ...payload.body, blob: Buffer.alloc(10).toString('base64') };
        const badBlob = await app.inject({
          method: 'POST',
          url: '/api/v1/secrets',
          payload: shortBlob,
        });
        assert.equal(badBlob.statusCode, 400);

        const extra = await app.inject({
          method: 'POST',
          url: '/api/v1/secrets',
          payload: { ...payload.body, extra: 1 },
        });
        assert.equal(extra.statusCode, 400);

        const unknownAddress = randomBytes(32).toString('base64url');
        const fake = await app.inject({
          method: 'POST',
          url: `/api/v1/secrets/${unknownAddress}/open`,
        });
        assert.equal(fake.statusCode, 200);
        assert.equal(fake.rawPayload.length, BLOB_BYTES);
        assert.equal(fake.headers['cache-control'], 'no-store');
      } finally {
        await app.close();
      }
    });
  },
);

test('лимит создания отвечает 429 и Retry-After', { skip: skipReason }, async () => {
  await withPool(async (pool) => {
    await ensureSchema(pool);
    const limiter = new RateLimiter({ create: { capacity: 1, refillPerSecond: 1 / 60 } });
    const app = buildApi(pool, limiter);
    const first = makePayload();
    const second = makePayload();

    try {
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/secrets',
        payload: first.body,
      });
      assert.equal(created.statusCode, 201);

      const limited = await app.inject({
        method: 'POST',
        url: '/api/v1/secrets',
        payload: second.body,
      });
      assert.equal(limited.statusCode, 429);
      assert.equal(limited.headers['retry-after'], '60');
    } finally {
      await cleanup(pool, first.address);
      await app.close();
    }
  });
});
