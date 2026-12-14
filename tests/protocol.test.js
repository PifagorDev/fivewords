// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ADDRESS_BYTES,
  ARGON2ID_MEM_LIMIT_BYTES,
  ARGON2ID_OPS_LIMIT,
  BLOB_BYTES,
  DEFAULT_TTL,
  KDF_CONTEXT,
  TEXT_FRAME_BYTES,
  TTL_HOURS,
  WORDLIST_SIZE,
  WORD_MAX_LENGTH,
  WORD_MIN_LENGTH,
  WORD_RANDOM_LIMIT,
  WORDS_COUNT,
} from '../web/js/protocol.js';

test('размеры протокола v1 зафиксированы', () => {
  assert.equal(ADDRESS_BYTES, 32);
  assert.equal(TEXT_FRAME_BYTES, 4096);
  assert.equal(BLOB_BYTES, 4137);
  assert.equal(BLOB_BYTES, 1 + 24 + TEXT_FRAME_BYTES + 16);
});

test('параметры Argon2id и слова зафиксированы после замеров', () => {
  assert.equal(ARGON2ID_OPS_LIMIT, 3);
  assert.equal(ARGON2ID_MEM_LIMIT_BYTES, 64 * 1024 * 1024);
  assert.equal(WORDS_COUNT, 5);
  assert.equal(WORDLIST_SIZE, 7776);
  assert.equal(WORD_MIN_LENGTH, 4);
  assert.equal(WORD_MAX_LENGTH, 9);
  assert.equal(WORD_RANDOM_LIMIT, WORDLIST_SIZE * 8);
});

test('контекст KDF и сроки жизни соответствуют ТЗ', () => {
  assert.equal(KDF_CONTEXT, 'SCHEST01');
  assert.equal(DEFAULT_TTL, '24h');
  assert.deepEqual({ ...TTL_HOURS }, { '1h': 1, '24h': 24, '7d': 168 });
});
