// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { test } from 'node:test';

import sodium from 'libsodium-wrappers-sumo';

import {
  RoomCryptoError,
  buildRoomAd,
  deriveRoomIdentity,
  deriveRoomMessageKey,
  openRoomMessage,
  sealRoomMessage,
} from '../web/js/room-crypto.js';
import {
  BLOB_BYTES,
  ROOM_DIRECTION_CREATOR_TO_GUEST,
  ROOM_DIRECTION_GUEST_TO_CREATOR,
  ROOM_KIND_CODE,
  ROOM_KIND_TEXT,
  ROOM_VERSION,
  TEXT_MAX_BYTES,
} from '../web/js/protocol.js';

await sodium.ready;

function setup() {
  const master = sodium.randombytes_buf(32);
  const { address, proof } = deriveRoomIdentity(sodium, master);
  return { master, address, proof };
}

function expectRoomError(fn, code) {
  assert.throws(fn, (error) => error instanceof RoomCryptoError && error.code === code);
}

test('адрес комнаты и proof выводятся из master детерминированно и независимо', () => {
  const master = sodium.randombytes_buf(32);
  const first = deriveRoomIdentity(sodium, master);
  const second = deriveRoomIdentity(sodium, master);
  assert.equal(first.address.length, 32);
  assert.equal(first.proof.length, 32);
  assert.deepEqual(first.address, second.address);
  assert.deepEqual(first.proof, second.proof);
  assert.notDeepEqual(first.address, first.proof);
  assert.notDeepEqual(
    first.address,
    deriveRoomIdentity(sodium, sodium.randombytes_buf(32)).address,
  );
});

test('AD связывает лейбл FWROOM01, адрес, направление и seq', () => {
  const { address } = setup();
  const ad = buildRoomAd(address, ROOM_DIRECTION_CREATOR_TO_GUEST, 1);
  assert.equal(ad.length, 45);
  assert.equal(new TextDecoder().decode(ad.slice(0, 8)), 'FWROOM01');
  assert.deepEqual(ad.slice(8, 40), address);
  assert.equal(ad[40], ROOM_DIRECTION_CREATOR_TO_GUEST);
  assert.equal(new DataView(ad.buffer).getUint32(41, false), 1);

  const otherSeq = buildRoomAd(address, ROOM_DIRECTION_CREATOR_TO_GUEST, 2);
  const otherDir = buildRoomAd(address, ROOM_DIRECTION_GUEST_TO_CREATOR, 1);
  const otherAddress = buildRoomAd(sodium.randombytes_buf(32), ROOM_DIRECTION_CREATOR_TO_GUEST, 1);
  assert.notDeepEqual(ad, otherSeq);
  assert.notDeepEqual(ad, otherDir);
  assert.notDeepEqual(ad, otherAddress);
});

test('ключ сообщения уникален для направления и хода', () => {
  const { master } = setup();
  const keys = [
    deriveRoomMessageKey(sodium, master, ROOM_DIRECTION_CREATOR_TO_GUEST, 1),
    deriveRoomMessageKey(sodium, master, ROOM_DIRECTION_CREATOR_TO_GUEST, 2),
    deriveRoomMessageKey(sodium, master, ROOM_DIRECTION_GUEST_TO_CREATOR, 1),
    deriveRoomMessageKey(sodium, master, ROOM_DIRECTION_GUEST_TO_CREATOR, 2),
  ];
  const hex = new Set(keys.map((key) => sodium.to_hex(key)));
  assert.equal(hex.size, 4);
  assert.deepEqual(
    keys[0],
    deriveRoomMessageKey(sodium, master, ROOM_DIRECTION_CREATOR_TO_GUEST, 1),
  );
});

test('рамка v2: текст и код шифруются и расшифровываются, блоб 4137 байт', () => {
  const { master, address } = setup();
  for (const [kind, text] of [
    [ROOM_KIND_TEXT, 'привет, это текст'],
    [ROOM_KIND_CODE, 'line 1\n  line 2\n\t<tag>'],
  ]) {
    const blob = sealRoomMessage(sodium, {
      master,
      address,
      direction: ROOM_DIRECTION_CREATOR_TO_GUEST,
      seq: 1,
      kind,
      text,
    });
    assert.equal(blob.length, BLOB_BYTES);
    assert.equal(blob[0], ROOM_VERSION);
    const opened = openRoomMessage(sodium, {
      master,
      address,
      direction: ROOM_DIRECTION_CREATOR_TO_GUEST,
      seq: 1,
      blob,
    });
    assert.deepEqual(opened, { kind, text });
  }
});

test('лимит 4000 байт UTF-8: ровно 4000 можно, 4001 нельзя', () => {
  const { master, address } = setup();
  const max = 'a'.repeat(TEXT_MAX_BYTES);
  const blob = sealRoomMessage(sodium, {
    master,
    address,
    direction: ROOM_DIRECTION_CREATOR_TO_GUEST,
    seq: 1,
    kind: ROOM_KIND_TEXT,
    text: max,
  });
  const opened = openRoomMessage(sodium, {
    master,
    address,
    direction: ROOM_DIRECTION_CREATOR_TO_GUEST,
    seq: 1,
    blob,
  });
  assert.equal(opened.text.length, TEXT_MAX_BYTES);

  const cyrillicMax = 'а'.repeat(TEXT_MAX_BYTES / 2);
  assert.equal(
    sealRoomMessage(sodium, {
      master,
      address,
      direction: ROOM_DIRECTION_CREATOR_TO_GUEST,
      seq: 2,
      kind: ROOM_KIND_TEXT,
      text: cyrillicMax,
    }).length,
    BLOB_BYTES,
  );

  expectRoomError(
    () =>
      sealRoomMessage(sodium, {
        master,
        address,
        direction: ROOM_DIRECTION_CREATOR_TO_GUEST,
        seq: 1,
        kind: ROOM_KIND_TEXT,
        text: 'a'.repeat(TEXT_MAX_BYTES + 1),
      }),
    'input',
  );
});

test('отражение направления, чужой ход и чужой адрес отвергаются', () => {
  const { master, address } = setup();
  const blob = sealRoomMessage(sodium, {
    master,
    address,
    direction: ROOM_DIRECTION_CREATOR_TO_GUEST,
    seq: 1,
    kind: ROOM_KIND_TEXT,
    text: 'секрет',
  });

  // Отражение: тот же блоб пытаются открыть как сообщение обратного направления.
  expectRoomError(
    () =>
      openRoomMessage(sodium, {
        master,
        address,
        direction: ROOM_DIRECTION_GUEST_TO_CREATOR,
        seq: 1,
        blob,
      }),
    'room_notfound',
  );

  // Перестановка/повтор: блоб первого хода на месте второго.
  expectRoomError(
    () =>
      openRoomMessage(sodium, {
        master,
        address,
        direction: ROOM_DIRECTION_CREATOR_TO_GUEST,
        seq: 2,
        blob,
      }),
    'room_notfound',
  );

  const other = setup();
  expectRoomError(
    () =>
      openRoomMessage(sodium, {
        master: other.master,
        address: other.address,
        direction: ROOM_DIRECTION_CREATOR_TO_GUEST,
        seq: 1,
        blob,
      }),
    'room_notfound',
  );

  expectRoomError(
    () =>
      openRoomMessage(sodium, {
        master,
        address: sodium.randombytes_buf(32),
        direction: ROOM_DIRECTION_CREATOR_TO_GUEST,
        seq: 1,
        blob,
      }),
    'room_notfound',
  );
});

test('подмена блоба, типа kind и неверные параметры отвергаются', () => {
  const { master, address } = setup();
  const blob = sealRoomMessage(sodium, {
    master,
    address,
    direction: ROOM_DIRECTION_CREATOR_TO_GUEST,
    seq: 1,
    kind: ROOM_KIND_TEXT,
    text: 'текст',
  });

  // Порча шифртекста и nonce ломает тег Poly1305.
  const tamperedCipher = Uint8Array.from(blob);
  tamperedCipher[100] ^= 0xff;
  expectRoomError(
    () =>
      openRoomMessage(sodium, {
        master,
        address,
        direction: ROOM_DIRECTION_CREATOR_TO_GUEST,
        seq: 1,
        blob: tamperedCipher,
      }),
    'room_notfound',
  );

  const tamperedNonce = Uint8Array.from(blob);
  tamperedNonce[1] ^= 0xff;
  expectRoomError(
    () =>
      openRoomMessage(sodium, {
        master,
        address,
        direction: ROOM_DIRECTION_CREATOR_TO_GUEST,
        seq: 1,
        blob: tamperedNonce,
      }),
    'room_notfound',
  );

  // Версия блоба записки (0x01) комнатой не принимается.
  const wrongVersion = Uint8Array.from(blob);
  wrongVersion[0] = 0x01;
  expectRoomError(
    () =>
      openRoomMessage(sodium, {
        master,
        address,
        direction: ROOM_DIRECTION_CREATOR_TO_GUEST,
        seq: 1,
        blob: wrongVersion,
      }),
    'room_notfound',
  );

  // Обрезанный блоб и заголовок рамки не того размера.
  expectRoomError(
    () =>
      openRoomMessage(sodium, {
        master,
        address,
        direction: ROOM_DIRECTION_CREATOR_TO_GUEST,
        seq: 1,
        blob: blob.slice(0, 100),
      }),
    'room_notfound',
  );

  expectRoomError(
    () =>
      sealRoomMessage(sodium, {
        master,
        address,
        direction: ROOM_DIRECTION_CREATOR_TO_GUEST,
        seq: 1,
        kind: 7,
        text: 'x',
      }),
    'room_kind',
  );
  expectRoomError(() => deriveRoomMessageKey(sodium, master, 2, 1), 'room_direction');
  expectRoomError(
    () => deriveRoomMessageKey(sodium, master, ROOM_DIRECTION_CREATOR_TO_GUEST, 0),
    'room_seq',
  );
  expectRoomError(
    () => deriveRoomMessageKey(sodium, master, ROOM_DIRECTION_CREATOR_TO_GUEST, 2 ** 32),
    'room_seq',
  );
});
