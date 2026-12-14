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
