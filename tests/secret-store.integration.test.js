// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';

import { AddressConflictError, SecretStore } from '../server/secret-store.js';
import { BLOB_BYTES } from '../web/js/protocol.js';
import { ensureSchema, skipReason, withPool } from './integration-helpers.js';

/**
 * Готовит случайный набор данных секрета.
 *
 * @returns {{ address: Buffer, blob: Buffer, token: Buffer, revokeHash: Buffer }}
 */
function makeSecret() {
  const token = randomBytes(32);
  return {
    address: randomBytes(32),
    blob: randomBytes(BLOB_BYTES),
    token,
    revokeHash: createHash('sha256').update(token).digest(),
  };
}

async function cleanup(pool, address) {
  await pool.execute('DELETE FROM secrets WHERE address = ?', [address]);
}

test('создание, дубликат, одноразовое чтение и статусы', { skip: skipReason }, async () => {
  await withPool(async (pool) => {
    await ensureSchema(pool);
    const store = new SecretStore(pool, { maxSecrets: 50000 });
    const secret = makeSecret();

    try {
      const expiresAt = await store.create({ ...secret, ttlHours: 1 });
      assert.ok(expiresAt instanceof Date);
      assert.ok(expiresAt.getTime() > Date.now() + 50 * 60 * 1000);

      await assert.rejects(() => store.create({ ...secret, ttlHours: 1 }), AddressConflictError);

      const waiting = await store.status(secret.address, secret.revokeHash);
      assert.equal(waiting.state, 'waiting');
      assert.ok(waiting.expiresAt instanceof Date);
      assert.ok(waiting.serverTime instanceof Date);

      const wrong = await store.status(secret.address, randomBytes(32));
      assert.deepEqual(wrong, { state: 'gone' });

      assert.deepEqual(await store.open(secret.address), secret.blob);
      assert.equal(await store.open(secret.address), null);

      const read = await store.status(secret.address, secret.revokeHash);
      assert.equal(read.state, 'read');

      // Неверный токен удаления ничего не меняет.
      await store.delete(secret.address, randomBytes(32));
      assert.equal((await store.status(secret.address, secret.revokeHash)).state, 'read');
    } finally {
      await cleanup(pool, secret.address);
    }
  });
});

test('удаление стирает блоб и оставляет надгробие', { skip: skipReason }, async () => {
  await withPool(async (pool) => {
    await ensureSchema(pool);
    const store = new SecretStore(pool, { maxSecrets: 50000 });
    const secret = makeSecret();

    try {
      await store.create({ ...secret, ttlHours: 1 });
      await store.delete(secret.address, secret.revokeHash);

      const status = await store.status(secret.address, secret.revokeHash);
      assert.equal(status.state, 'gone');
      assert.ok(status.expiresAt instanceof Date);
      assert.equal(await store.open(secret.address), null);
    } finally {
      await cleanup(pool, secret.address);
    }
  });
});

test('параллельное создание одного адреса даёт один успех', { skip: skipReason }, async () => {
  await withPool(async (pool) => {
    await ensureSchema(pool);
    const store = new SecretStore(pool, { maxSecrets: 50000 });
    const address = randomBytes(32);
    const attempts = 8;

    try {
      const results = await Promise.allSettled(
        Array.from({ length: attempts }, () =>
          store.create({
            address,
            blob: randomBytes(BLOB_BYTES),
            revokeHash: randomBytes(32),
            ttlHours: 1,
          }),
        ),
      );

      assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
      const conflicts = results.filter(
        (result) => result.status === 'rejected' && result.reason instanceof AddressConflictError,
      );
      assert.equal(conflicts.length, attempts - 1);
    } finally {
      await cleanup(pool, address);
    }
  });
});

test('параллельное открытие отдаёт блоб ровно один раз', { skip: skipReason }, async () => {
  await withPool(async (pool) => {
    await ensureSchema(pool);
    const store = new SecretStore(pool, { maxSecrets: 50000 });
    const secret = makeSecret();

    try {
      await store.create({ ...secret, ttlHours: 1 });
      const results = await Promise.all(
        Array.from({ length: 8 }, () => store.open(secret.address)),
      );
      const opened = results.filter((blob) => blob !== null);

      assert.equal(opened.length, 1);
      assert.deepEqual(opened[0], secret.blob);
      assert.equal((await store.status(secret.address, secret.revokeHash)).state, 'read');
    } finally {
      await cleanup(pool, secret.address);
    }
  });
});

test('истёкшая запись не отдаётся и не раскрывает блоб', { skip: skipReason }, async () => {
  await withPool(async (pool) => {
    await ensureSchema(pool);
    const store = new SecretStore(pool, { maxSecrets: 50000 });
    const secret = makeSecret();

    try {
      await pool.execute(
        `INSERT INTO secrets (address, \`blob\`, revoke_hash, created_at, expires_at)
         VALUES (?, ?, ?, NOW(), DATE_SUB(NOW(), INTERVAL 1 MINUTE))`,
        [secret.address, secret.blob, secret.revokeHash],
      );

      assert.equal(await store.open(secret.address), null);
      const status = await store.status(secret.address, secret.revokeHash);
      assert.equal(status.state, 'gone');
      assert.ok(status.expiresAt instanceof Date);
    } finally {
      await cleanup(pool, secret.address);
    }
  });
});
