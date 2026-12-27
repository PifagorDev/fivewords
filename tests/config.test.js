// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadConfig } from '../server/config.js';

const SERVER_SECRET = Buffer.alloc(32, 7).toString('base64url');
const validEnv = {
  APP_LANG: 'ru',
  DB_PASSWORD: 'test-password',
  SERVER_SECRET,
};

test('конфигурация читает значения и подставляет безопасные умолчания', () => {
  const config = loadConfig(validEnv);

  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.port, 3000);
  assert.equal(config.appLang, 'ru');
  assert.equal(config.trustProxy, false);
  assert.equal(config.maxSecrets, 50000);
  assert.equal(config.maxRooms, 5000);
  assert.equal(config.maxRoomWaiters, 300);
  assert.equal(config.db.port, 3306);
  assert.equal(config.db.database, 'fivewords');
  assert.equal(config.db.user, 'fivewords_app');
  assert.equal(config.db.password, 'test-password');
  assert.equal(config.serverSecret.length, 32);
});

test('конфигурация уважает явные значения env', () => {
  const config = loadConfig({
    ...validEnv,
    HOST: '0.0.0.0',
    PORT: '8080',
    TRUST_PROXY: 'true',
    MAX_SECRETS: '123',
    MAX_ROOMS: '42',
    DB_HOST: 'db.local',
    DB_PORT: '3306',
    DB_NAME: 'other',
    DB_USER: 'user',
    DB_POOL_SIZE: '5',
  });

  assert.equal(config.host, '0.0.0.0');
  assert.equal(config.port, 8080);
  assert.equal(config.trustProxy, true);
  assert.equal(config.maxSecrets, 123);
  assert.equal(config.maxRooms, 42);
  assert.equal(config.db.host, 'db.local');
  assert.equal(config.db.port, 3306);
  assert.equal(config.db.database, 'other');
  assert.equal(config.db.user, 'user');
  assert.equal(config.db.connectionLimit, 5);
});

test('пустой или заглушечный пароль БД не принимается', () => {
  assert.throws(() => loadConfig({ ...validEnv, DB_PASSWORD: '' }), /DB_PASSWORD/);
  assert.throws(() => loadConfig({ ...validEnv, DB_PASSWORD: 'change-me' }), /DB_PASSWORD/);
});

test('SERVER_SECRET должен быть ровно 32 байта в base64url', () => {
  assert.throws(() => loadConfig({ ...validEnv, SERVER_SECRET: '' }), /SERVER_SECRET/);
  assert.throws(
    () => loadConfig({ ...validEnv, SERVER_SECRET: Buffer.alloc(16, 1).toString('base64url') }),
    /SERVER_SECRET/,
  );
  assert.throws(
    () => loadConfig({ ...validEnv, SERVER_SECRET: `${SERVER_SECRET}!` }),
    /SERVER_SECRET/,
  );
  assert.throws(() => loadConfig({ ...validEnv, SERVER_SECRET: '!'.repeat(43) }), /SERVER_SECRET/);
  assert.throws(() => loadConfig({ ...validEnv, SERVER_SECRET: 'a'.repeat(42) }), /SERVER_SECRET/);
});

test('APP_LANG по умолчанию en, принимает ru и en, остальные значения отклоняются', () => {
  assert.equal(loadConfig({ ...validEnv, APP_LANG: undefined }).appLang, 'en');
  assert.equal(loadConfig(validEnv).appLang, 'ru');
  assert.equal(loadConfig({ ...validEnv, APP_LANG: 'en' }).appLang, 'en');
  assert.throws(() => loadConfig({ ...validEnv, APP_LANG: 'de' }), /APP_LANG/);
  assert.throws(() => loadConfig({ ...validEnv, APP_LANG: 'RU' }), /APP_LANG/);
});

test('неверный порт и boolean отклоняются', () => {
  assert.throws(() => loadConfig({ ...validEnv, PORT: '0' }), /PORT/);
  assert.throws(() => loadConfig({ ...validEnv, PORT: 'abc' }), /PORT/);
  assert.throws(() => loadConfig({ ...validEnv, TRUST_PROXY: 'yes' }), /TRUST_PROXY/);
  assert.throws(() => loadConfig({ ...validEnv, MAX_SECRETS: '0' }), /MAX_SECRETS/);
  assert.throws(() => loadConfig({ ...validEnv, MAX_ROOMS: '0' }), /MAX_ROOMS/);
  assert.throws(() => loadConfig({ ...validEnv, MAX_ROOMS: '100001' }), /MAX_ROOMS/);
  // «Хвостовой мусор» больше не проглатывается parseInt-ом.
  assert.throws(() => loadConfig({ ...validEnv, PORT: '3000abc' }), /PORT/);
  assert.throws(() => loadConfig({ ...validEnv, DB_PORT: '3306x' }), /DB_PORT/);
  assert.throws(() => loadConfig({ ...validEnv, MAX_ROOMS: '5000zzz' }), /MAX_ROOMS/);
});

test('TRUST_PROXY понимает список подсетей, MAX_ROOM_WAITERS читается', () => {
  assert.equal(loadConfig({ ...validEnv, TRUST_PROXY: 'loopback' }).trustProxy, 'loopback');
  assert.equal(
    loadConfig({ ...validEnv, TRUST_PROXY: 'loopback, uniquelocal' }).trustProxy,
    'loopback,uniquelocal',
  );
  assert.equal(
    loadConfig({ ...validEnv, TRUST_PROXY: '127.0.0.1/32, ::1/128' }).trustProxy,
    '127.0.0.1/32,::1/128',
  );
  assert.equal(loadConfig({ ...validEnv, TRUST_PROXY: '10.0.0.0/8' }).trustProxy, '10.0.0.0/8');
  assert.equal(loadConfig({ ...validEnv, MAX_ROOM_WAITERS: '42' }).maxRoomWaiters, 42);
  assert.throws(() => loadConfig({ ...validEnv, TRUST_PROXY: '1' }), /TRUST_PROXY/);
  assert.throws(() => loadConfig({ ...validEnv, TRUST_PROXY: '127.0.0.1/33' }), /TRUST_PROXY/);
  assert.throws(() => loadConfig({ ...validEnv, TRUST_PROXY: '10.0.0.0/0' }), /TRUST_PROXY/);
  assert.throws(() => loadConfig({ ...validEnv, TRUST_PROXY: 'loopback,' }), /TRUST_PROXY/);
  assert.throws(() => loadConfig({ ...validEnv, MAX_ROOM_WAITERS: '0' }), /MAX_ROOM_WAITERS/);
});
