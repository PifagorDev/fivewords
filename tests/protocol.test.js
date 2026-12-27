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
  ROOM_AD_STRING,
  ROOM_FRAME_HEADER_BYTES,
  ROOM_KDF_SUBKEY_ADDRESS,
  ROOM_KDF_SUBKEY_DIRECTIONS,
  ROOM_KDF_SUBKEY_PROOF,
  ROOM_KIND_CODE,
  ROOM_KIND_TEXT,
  ROOM_TTL_HOURS,
  ROOM_VERSION,
  TEXT_FRAME_BYTES,
  TEXT_MAX_BYTES,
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

test('константы комнаты «Диалог» (v2.0.0) зафиксированы', () => {
  assert.equal(ROOM_TTL_HOURS, 1);
  assert.equal(ROOM_VERSION, 0x02);
  assert.equal(ROOM_FRAME_HEADER_BYTES, 4);
  assert.equal(ROOM_KIND_TEXT, 0);
  assert.equal(ROOM_KIND_CODE, 1);
  assert.equal(ROOM_KDF_SUBKEY_ADDRESS, 3);
  assert.equal(ROOM_KDF_SUBKEY_PROOF, 6);
  assert.deepEqual([...ROOM_KDF_SUBKEY_DIRECTIONS], [4, 5]);
  assert.equal(ROOM_AD_STRING, 'FWROOM01');
  // Заголовок рамки и 4000 байт текста обязаны влезать в рамку 4096.
  assert.ok(ROOM_FRAME_HEADER_BYTES + TEXT_MAX_BYTES <= TEXT_FRAME_BYTES);
});
