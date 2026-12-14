// SPDX-License-Identifier: AGPL-3.0-only

import { createCipheriv, createHmac } from 'node:crypto';

import { BLOB_BYTES, BLOB_VERSION } from '../web/js/protocol.js';

/** Nonce оригинального ChaCha20 (не IETF): 16 байт, ключ уникален для адреса. */
const CHACHA20_NONCE_BYTES = 16;

/**
 * Строит детерминированный фальшивый блоб для open.
 *
 * Ключ потока — HMAC-SHA256(SERVER_SECRET, address); nonce нулевой, потому что
 * ключ уже уникален для каждого адреса. Первый байт — версия блоба, чтобы
 * фальшивка была неотличима от настоящей по структуре. Повторный запрос на
 * один адрес даёт те же байты и ничего не раскрывает.
 *
 * @param {Buffer} serverSecret - 32 байта.
 * @param {Buffer|string} address - адрес 32 байта или исходная строка.
 * @returns {Buffer} ровно BLOB_BYTES байт.
 */
export function buildFakeBlob(serverSecret, address) {
  const key = createHmac('sha256', serverSecret).update(address).digest();
  const cipher = createCipheriv('chacha20', key, Buffer.alloc(CHACHA20_NONCE_BYTES));
  const blob = Buffer.concat([cipher.update(Buffer.alloc(BLOB_BYTES)), cipher.final()]);
  blob[0] = BLOB_VERSION;
  return blob;
}
