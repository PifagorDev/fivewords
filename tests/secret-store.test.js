// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CapacityError, SecretStore } from '../server/secret-store.js';
import { BLOB_BYTES } from '../web/js/protocol.js';

test('при достижении предела живых записей создание отклоняется', async () => {
  const pool = {
    query: async () => [[{ live: 50000 }]],
  };
  const store = new SecretStore(pool, { maxSecrets: 50000 });

  await assert.rejects(
    () =>
      store.create({
        address: Buffer.alloc(32),
        blob: Buffer.alloc(BLOB_BYTES),
        revokeHash: Buffer.alloc(32),
        ttlHours: 1,
      }),
    CapacityError,
  );
});
