// SPDX-License-Identifier: AGPL-3.0-only

import {
  ADDRESS_BYTES,
  BLOB_BYTES,
  KDF_CONTEXT,
  NONCE_BYTES,
  ROOM_AD_STRING,
  ROOM_DIRECTION_CREATOR_TO_GUEST,
  ROOM_DIRECTION_GUEST_TO_CREATOR,
  ROOM_FRAME_HEADER_BYTES,
  ROOM_KDF_SUBKEY_ADDRESS,
  ROOM_KDF_SUBKEY_DIRECTIONS,
  ROOM_KDF_SUBKEY_PROOF,
  ROOM_KIND_CODE,
  ROOM_KIND_TEXT,
  ROOM_VERSION,
  TEXT_FRAME_BYTES,
  TEXT_MAX_BYTES,
} from './protocol.js';

/**
 * Криптография комнаты «Диалог» без привязки к воркеру: те же функции
 * использует crypto-worker.js и юнит-тесты (sodium передаётся параметром).
 *
 * Ключи: master — из Argon2id, как у записей; подключи KDF 3 (адрес) и
 * 6 (proof) — из master; ключ каждого сообщения — (base << 32) + seq,
 * где base — подключ направления (4 или 5). AD связывает лейбл, адрес,
 * направление и номер хода: подмена, отражение и повтор блоба ломают AEAD.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const ROOM_KEY_BYTES = 32;
const POLY1305_TAG_BYTES = 16;
const AD_LABEL_BYTES = encoder.encode(ROOM_AD_STRING);
const AD_DIRECTION_OFFSET = AD_LABEL_BYTES.length + ADDRESS_BYTES;
const AD_SEQ_OFFSET = AD_DIRECTION_OFFSET + 1;
const AD_BYTES = AD_SEQ_OFFSET + 4;
const MAX_SEQ = 0xffffffff;

/** Ошибка криптографии комнаты: код машинный, деталей наружу не отдаём. */
export class RoomCryptoError extends Error {
  constructor(code) {
    super(code);
    this.name = 'RoomCryptoError';
    this.code = code;
  }
}

function assertDirection(direction) {
  if (
    direction !== ROOM_DIRECTION_CREATOR_TO_GUEST &&
    direction !== ROOM_DIRECTION_GUEST_TO_CREATOR
  ) {
    throw new RoomCryptoError('room_direction');
  }
}

function assertSeq(seq) {
  if (!Number.isInteger(seq) || seq < 1 || seq > MAX_SEQ) {
    throw new RoomCryptoError('room_seq');
  }
}

function assertMaster(master) {
  if (!(master instanceof Uint8Array) || master.length !== ROOM_KEY_BYTES) {
    throw new RoomCryptoError('room_key');
  }
}

function assertKind(kind) {
  if (kind !== ROOM_KIND_TEXT && kind !== ROOM_KIND_CODE) {
    throw new RoomCryptoError('room_kind');
  }
}

/**
 * Выводит адрес комнаты (подключ 3) и proof знания слов (подключ 6) из master.
 *
 * @param {object} sodium - готовый libsodium.
 * @param {Uint8Array} master - 32 байта после Argon2id.
 * @returns {{ address: Uint8Array, proof: Uint8Array }}
 */
export function deriveRoomIdentity(sodium, master) {
  assertMaster(master);
  return {
    address: sodium.crypto_kdf_derive_from_key(
      ADDRESS_BYTES,
      ROOM_KDF_SUBKEY_ADDRESS,
      KDF_CONTEXT,
      master,
    ),
    proof: sodium.crypto_kdf_derive_from_key(
      ROOM_KEY_BYTES,
      ROOM_KDF_SUBKEY_PROOF,
      KDF_CONTEXT,
      master,
    ),
  };
}

/**
 * Строит AD сообщения: лейбл FWROOM01 (8) + адрес (32) + направление (1) +
 * seq (4, big-endian) = 45 байт.
 *
 * @param {Uint8Array} address
 * @param {number} direction - 0: создатель → гость, 1: гость → создатель.
 * @param {number} seq - номер хода с 1.
 * @returns {Uint8Array}
 */
export function buildRoomAd(address, direction, seq) {
  if (!(address instanceof Uint8Array) || address.length !== ADDRESS_BYTES) {
    throw new RoomCryptoError('room_address');
  }
  assertDirection(direction);
  assertSeq(seq);
  const ad = new Uint8Array(AD_BYTES);
  ad.set(AD_LABEL_BYTES, 0);
  ad.set(address, AD_LABEL_BYTES.length);
  ad[AD_DIRECTION_OFFSET] = direction;
  new DataView(ad.buffer).setUint32(AD_SEQ_OFFSET, seq, false);
  return ad;
}

/**
 * Ключ одного сообщения: подключ направления (4/5) со сдвигом на 32 бита
 * плюс номер хода. libsodium-wrappers принимает subkey_id больше 32 бит
 * только как BigInt.
 *
 * @param {object} sodium
 * @param {Uint8Array} master
 * @param {number} direction
 * @param {number} seq
 * @returns {Uint8Array}
 */
export function deriveRoomMessageKey(sodium, master, direction, seq) {
  assertMaster(master);
  assertDirection(direction);
  assertSeq(seq);
  const base = ROOM_KDF_SUBKEY_DIRECTIONS[direction];
  const subkeyId = (BigInt(base) << 32n) + BigInt(seq);
  return sodium.crypto_kdf_derive_from_key(ROOM_KEY_BYTES, subkeyId, KDF_CONTEXT, master);
}

/**
 * Запечатывает сообщение комнаты в блоб 4137 байт.
 * Рамка v2: [0x02][kind: 0 текст / 1 код][длина uint16 BE][текст] + нули.
 *
 * @param {object} sodium
 * @param {{ master: Uint8Array, address: Uint8Array, direction: number, seq: number, kind: number, text: string }} input
 * @returns {Uint8Array} блоб ровно 4137 байт.
 */
export function sealRoomMessage(sodium, { master, address, direction, seq, kind, text }) {
  assertKind(kind);
  const encoded = encoder.encode(String(text ?? ''));
  if (encoded.length > TEXT_MAX_BYTES) throw new RoomCryptoError('input');

  const key = deriveRoomMessageKey(sodium, master, direction, seq);
  const ad = buildRoomAd(address, direction, seq);
  const frame = new Uint8Array(TEXT_FRAME_BYTES);
  frame[0] = ROOM_VERSION;
  frame[1] = kind;
  new DataView(frame.buffer).setUint16(2, encoded.length, false);
  frame.set(encoded, ROOM_FRAME_HEADER_BYTES);

  try {
    const nonce = sodium.randombytes_buf(NONCE_BYTES);
    const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
      frame,
      ad,
      null,
      nonce,
      key,
    );
    if (ciphertext.length !== TEXT_FRAME_BYTES + POLY1305_TAG_BYTES) {
      throw new RoomCryptoError('room_seal');
    }
    const blob = new Uint8Array(BLOB_BYTES);
    blob[0] = ROOM_VERSION;
    blob.set(nonce, 1);
    blob.set(ciphertext, 1 + NONCE_BYTES);
    return blob;
  } finally {
    sodium.memzero(frame);
    sodium.memzero(ad);
    sodium.memzero(key);
  }
}

/**
 * Расшифровывает блоб сообщения комнаты. Любая ошибка — RoomCryptoError
 * 'room_notfound': клиент не различает подмену, повтор и порчу блоба.
 *
 * @param {object} sodium
 * @param {{ master: Uint8Array, address: Uint8Array, direction: number, seq: number, blob: Uint8Array }} input
 * @returns {{ kind: number, text: string }}
 */
export function openRoomMessage(sodium, { master, address, direction, seq, blob }) {
  if (!(blob instanceof Uint8Array) || blob.length !== BLOB_BYTES || blob[0] !== ROOM_VERSION) {
    throw new RoomCryptoError('room_notfound');
  }

  const key = deriveRoomMessageKey(sodium, master, direction, seq);
  const ad = buildRoomAd(address, direction, seq);
  const nonce = blob.slice(1, 1 + NONCE_BYTES);
  const ciphertext = blob.slice(1 + NONCE_BYTES);
  let frame = null;

  try {
    frame = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, ciphertext, ad, nonce, key);
    if (frame.length !== TEXT_FRAME_BYTES || frame[0] !== ROOM_VERSION) {
      throw new RoomCryptoError('room_notfound');
    }
    const kind = frame[1];
    if (kind !== ROOM_KIND_TEXT && kind !== ROOM_KIND_CODE) {
      throw new RoomCryptoError('room_notfound');
    }
    const length = new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint16(
      2,
      false,
    );
    if (length > TEXT_MAX_BYTES) throw new RoomCryptoError('room_notfound');
    const text = decoder.decode(
      frame.subarray(ROOM_FRAME_HEADER_BYTES, ROOM_FRAME_HEADER_BYTES + length),
    );
    return { kind, text };
  } catch (error) {
    if (error instanceof RoomCryptoError) throw error;
    throw new RoomCryptoError('room_notfound');
  } finally {
    sodium.memzero(ad);
    sodium.memzero(key);
    if (frame) sodium.memzero(frame);
  }
}
