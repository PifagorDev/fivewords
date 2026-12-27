// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { clearActive, loadActive, saveActive } from '../web/js/storage.js';
import { clearRoomSession, loadRoomSession, saveRoomSession } from '../web/js/storage.js';

const NEW_KEY = 'fivewords-active-v1';
const LEGACY_KEY = 'sunduk-active-v1';

/**
 * Подменяет localStorage через defineProperty (не трогая экспериментальный
 * геттер Node 26) и возвращает функцию восстановления прежнего дескриптора.
 */
function setStorage(value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    value,
    configurable: true,
    writable: true,
  });
  return () => {
    if (descriptor) {
      Object.defineProperty(globalThis, 'localStorage', descriptor);
    } else {
      delete globalThis.localStorage;
    }
  };
}

/** Подменяет localStorage на время теста и возвращает его обратно. */
function withStorage(initial, fn) {
  const map = new Map(Object.entries(initial));
  const restore = setStorage({
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
  });
  try {
    fn(map);
  } finally {
    restore();
  }
}

const ACTIVE = {
  address: 'A'.repeat(43),
  token: 'T'.repeat(43),
  expiresAt: '2030-01-01T00:00:00.000Z',
  serverOffsetMs: -120,
};

test('storage: saveActive и loadActive используют новый ключ fivewords-active-v1', () => {
  withStorage({}, (map) => {
    saveActive(ACTIVE);
    assert.equal(map.has(NEW_KEY), true);
    assert.equal(map.has(LEGACY_KEY), false);
    assert.deepEqual(loadActive(), ACTIVE);
  });
});

test('storage: loadActive переносит запись со старого ключа sunduk-active-v1', () => {
  withStorage({ [LEGACY_KEY]: JSON.stringify(ACTIVE) }, (map) => {
    assert.deepEqual(loadActive(), ACTIVE);
    assert.equal(map.get(NEW_KEY), JSON.stringify(ACTIVE));
    assert.equal(map.has(LEGACY_KEY), false);
  });
});

test('storage: новый ключ важнее старого, старый удаляется', () => {
  const legacy = { ...ACTIVE, expiresAt: '2031-01-01T00:00:00.000Z' };
  withStorage(
    { [NEW_KEY]: JSON.stringify(ACTIVE), [LEGACY_KEY]: JSON.stringify(legacy) },
    (map) => {
      assert.deepEqual(loadActive(), ACTIVE);
      assert.equal(map.has(LEGACY_KEY), false);
    },
  );
});

test('storage: битые данные удаляются из обоих ключей', () => {
  withStorage({ [LEGACY_KEY]: '{not-json' }, (map) => {
    assert.equal(loadActive(), null);
    assert.equal(map.has(NEW_KEY), false);
    assert.equal(map.has(LEGACY_KEY), false);
  });
});

test('storage: clearActive удаляет новый и старый ключи', () => {
  withStorage(
    { [NEW_KEY]: JSON.stringify(ACTIVE), [LEGACY_KEY]: JSON.stringify(ACTIVE) },
    (map) => {
      clearActive();
      assert.equal(map.has(NEW_KEY), false);
      assert.equal(map.has(LEGACY_KEY), false);
    },
  );
});

test('storage: недоступный localStorage не ломает загрузку', () => {
  const restore = setStorage({
    getItem: () => {
      throw new Error('denied');
    },
    setItem: () => {
      throw new Error('denied');
    },
    removeItem: () => {
      throw new Error('denied');
    },
  });
  try {
    assert.equal(loadActive(), null);
    assert.doesNotThrow(() => saveActive(ACTIVE));
    assert.doesNotThrow(() => clearActive());
  } finally {
    restore();
  }
});

const ROOM_KEY = 'fivewords-room-v1';
const ROOM_SESSION = {
  address: 'A'.repeat(43),
  token: 'T'.repeat(43),
  role: 'creator',
  expiresAt: '2030-01-01T00:00:00.000Z',
};
// Канонический base64url 32 байт: последний символ — из набора кратных 4.
const ROOM_MASTER = 'A'.repeat(43);

test('storage: сессия комнаты хранится в fivewords-room-v1 без лишних полей', () => {
  withStorage({}, (map) => {
    saveRoomSession({ ...ROOM_SESSION, extra: 'words' });
    assert.equal(map.has(ROOM_KEY), true);
    assert.deepEqual(JSON.parse(map.get(ROOM_KEY)), ROOM_SESSION);
    assert.deepEqual(loadRoomSession(), { ...ROOM_SESSION, key: null });
  });
});

test('storage: ключ комнаты сохраняется и читается вместе с сессией', () => {
  withStorage({}, (map) => {
    saveRoomSession({ ...ROOM_SESSION, key: ROOM_MASTER });
    assert.deepEqual(JSON.parse(map.get(ROOM_KEY)), { ...ROOM_SESSION, key: ROOM_MASTER });
    assert.deepEqual(loadRoomSession(), { ...ROOM_SESSION, key: ROOM_MASTER });
  });
});

test('storage: сессия без ключа и с битым ключом обрабатывается по-разному', () => {
  withStorage({ [ROOM_KEY]: JSON.stringify(ROOM_SESSION) }, () => {
    assert.equal(loadRoomSession()?.key, null);
  });
  for (const badKey of ['short', 'K'.repeat(44), `${'K'.repeat(42)}+`, 42]) {
    withStorage({ [ROOM_KEY]: JSON.stringify({ ...ROOM_SESSION, key: badKey }) }, (map) => {
      assert.equal(loadRoomSession(), null);
      assert.equal(map.has(ROOM_KEY), false);
    });
  }
});

test('storage: срок сессии комнаты не проверяется по локальным часам (T14)', () => {
  const expired = { ...ROOM_SESSION, expiresAt: '2000-01-01T00:00:00.000Z', key: ROOM_MASTER };
  withStorage({ [ROOM_KEY]: JSON.stringify(expired) }, (map) => {
    // При сдвиге часов валидная сессия и ключ не должны стираться: жива ли
    // комната, решает сервер по status.
    assert.deepEqual(loadRoomSession(), expired);
    assert.equal(map.has(ROOM_KEY), true);
  });
});

test('storage: сессия комнаты с битым адресом, токеном или неканоническим ключом удаляется', () => {
  for (const bad of [
    { ...ROOM_SESSION, address: 'A'.repeat(42) },
    { ...ROOM_SESSION, token: 'T'.repeat(44) },
    { ...ROOM_SESSION, key: 'K'.repeat(43) },
    { ...ROOM_SESSION, key: `${'A'.repeat(42)}B` },
  ]) {
    withStorage({ [ROOM_KEY]: JSON.stringify(bad) }, (map) => {
      assert.equal(loadRoomSession(), null);
      assert.equal(map.has(ROOM_KEY), false);
    });
  }
});

test('storage: активная запись с битыми id очищается, а битое смещение отбрасывается', () => {
  for (const bad of [
    { ...ACTIVE, address: 'short' },
    { ...ACTIVE, token: 'T'.repeat(44) },
    { ...ACTIVE, address: `${'A'.repeat(42)}+` },
  ]) {
    withStorage({ [NEW_KEY]: JSON.stringify(bad) }, (map) => {
      assert.equal(loadActive(), null);
      assert.equal(map.has(NEW_KEY), false);
    });
  }

  withStorage({ [NEW_KEY]: JSON.stringify({ ...ACTIVE, serverOffsetMs: 'oops' }) }, () => {
    assert.deepEqual(loadActive(), {
      address: ACTIVE.address,
      token: ACTIVE.token,
      expiresAt: ACTIVE.expiresAt,
    });
  });
});

test('storage: битая или чужая сессия комнаты удаляется', () => {
  for (const raw of [
    '{not-json',
    JSON.stringify({ ...ROOM_SESSION, role: 'admin' }),
    JSON.stringify({ ...ROOM_SESSION, expiresAt: 'never' }),
    JSON.stringify({ address: 'A'.repeat(43) }),
  ]) {
    withStorage({ [ROOM_KEY]: raw }, (map) => {
      assert.equal(loadRoomSession(), null);
      assert.equal(map.has(ROOM_KEY), false);
    });
  }
});

test('storage: clearRoomSession удаляет сессию комнаты', () => {
  withStorage({ [ROOM_KEY]: JSON.stringify(ROOM_SESSION) }, (map) => {
    clearRoomSession();
    assert.equal(map.has(ROOM_KEY), false);
  });
});

test('storage: недоступный localStorage не ломает сессию комнаты', () => {
  const restore = setStorage({
    getItem: () => {
      throw new Error('denied');
    },
    setItem: () => {
      throw new Error('denied');
    },
    removeItem: () => {
      throw new Error('denied');
    },
  });
  try {
    assert.equal(loadRoomSession(), null);
    assert.doesNotThrow(() => saveRoomSession(ROOM_SESSION));
    assert.doesNotThrow(() => clearRoomSession());
  } finally {
    restore();
  }
});
