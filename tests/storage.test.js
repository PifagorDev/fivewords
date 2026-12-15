// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { clearActive, loadActive, saveActive } from '../web/js/storage.js';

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
