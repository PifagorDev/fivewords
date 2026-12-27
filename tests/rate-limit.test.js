// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { RateLimiter } from '../server/rate-limit.js';

test('лимитер списывает попытки и возвращает Retry-After', () => {
  let now = 0;
  const limiter = new RateLimiter({ create: { capacity: 2, refillPerSecond: 2 / 60 } }, () => now);

  assert.deepEqual(limiter.consume('create', 'ip-1'), { allowed: true });
  assert.deepEqual(limiter.consume('create', 'ip-1'), { allowed: true });

  const blocked = limiter.consume('create', 'ip-1');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfter, 30);

  now = 30_000;
  assert.deepEqual(limiter.consume('create', 'ip-1'), { allowed: true });
});

test('лимитер считает ключи и типы запросов раздельно', () => {
  const limiter = new RateLimiter({
    create: { capacity: 1, refillPerSecond: 1 / 60 },
    open: { capacity: 1, refillPerSecond: 1 / 60 },
  });

  assert.equal(limiter.consume('create', 'ip-1').allowed, true);
  assert.equal(limiter.consume('create', 'ip-1').allowed, false);
  assert.equal(limiter.consume('create', 'ip-2').allowed, true);
  assert.equal(limiter.consume('open', 'ip-1').allowed, true);
});

test('неизвестный тип запроса — ошибка', () => {
  const limiter = new RateLimiter({ create: { capacity: 1, refillPerSecond: 1 / 60 } });
  assert.throws(() => limiter.consume('unknown', 'ip-1'), /неизвестный тип/);
});

test('лимитер группирует IPv6 по /64, IPv4-mapped — вместе с IPv4', () => {
  const limiter = new RateLimiter({ create: { capacity: 1, refillPerSecond: 1 / 60 } });
  assert.equal(limiter.consume('create', '2001:db8:1:2::1').allowed, true);
  assert.equal(limiter.consume('create', '2001:db8:1:2::ffff').allowed, false);
  assert.equal(limiter.consume('create', '2001:db8:1:3::1').allowed, true);
  assert.equal(limiter.consume('create', '203.0.113.7').allowed, true);
  assert.equal(limiter.consume('create', '::ffff:203.0.113.7').allowed, false);
});

test('prune удаляет давние по активности бакеты, а не первые вставленные', () => {
  let now = 0;
  const limiter = new RateLimiter({ create: { capacity: 1, refillPerSecond: 1 / 60 } }, () => now);
  assert.equal(limiter.consume('create', 'a').allowed, true);
  now = 500;
  assert.equal(limiter.consume('create', 'b').allowed, true);
  now = 61_000;
  // 'a' вставлен первым, но использован позже — он свежее давно не тронутого 'b'.
  assert.equal(limiter.consume('create', 'a').allowed, true);
  for (let i = 0; i < 49_999; i += 1) limiter.consume('create', `k${i}`);
  limiter.prune();
  assert.equal(limiter.consume('create', 'b').allowed, true);
  assert.equal(limiter.consume('create', 'a').allowed, false);
});

test('prune чистит LRU-порядок без сортировки: свежий бакет остаётся, давний уходит', () => {
  let now = 0;
  const limiter = new RateLimiter({ create: { capacity: 1, refillPerSecond: 1 / 60 } }, () => now);
  assert.equal(limiter.consume('create', 'old').allowed, true);
  now = 30_000;
  assert.equal(limiter.consume('create', 'fresh').allowed, true);
  now = 61_000;
  // 'old' снова в деле — он становится свежее 'fresh', хотя вставлен раньше.
  assert.equal(limiter.consume('create', 'old').allowed, true);
  for (let i = 0; i < 49_998; i += 1) limiter.consume('create', `k${i}`);
  assert.equal(limiter.consume('create', 'new').allowed, true);
  limiter.prune();
  // Вытеснен самый давний по обращению 'fresh', а 'old' сохранил свои нули.
  assert.equal(limiter.consume('create', 'old').allowed, false);
  assert.equal(limiter.consume('create', 'fresh').allowed, true);
});
