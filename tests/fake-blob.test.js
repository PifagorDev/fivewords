// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildFakeBlob } from '../server/fake-blob.js';
import { BLOB_BYTES, BLOB_VERSION } from '../web/js/protocol.js';

const secret = Buffer.alloc(32, 1);
const address = Buffer.alloc(32, 2);

test('фальшивый блоб всегда 4137 байт и начинается с версии', () => {
  const blob = buildFakeBlob(secret, address);

  assert.equal(blob.length, BLOB_BYTES);
  assert.equal(blob[0], BLOB_VERSION);
});

test('фальшивый блоб детерминирован для адреса и секрета', () => {
  assert.deepEqual(buildFakeBlob(secret, address), buildFakeBlob(secret, address));
});

test('другой адрес или секрет дают другой блоб', () => {
  const base = buildFakeBlob(secret, address);
  const otherAddress = Buffer.alloc(32, 3);
  const otherSecret = Buffer.alloc(32, 4);

  assert.notDeepEqual(base, buildFakeBlob(secret, otherAddress));
  assert.notDeepEqual(base, buildFakeBlob(otherSecret, address));
});
