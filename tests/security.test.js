// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { Writable } from 'node:stream';
import { test } from 'node:test';

import { buildApp } from '../server/app.js';
import { RateLimiter } from '../server/rate-limit.js';
import { CapacityError } from '../server/secret-store.js';
import { BLOB_BYTES, BLOB_VERSION } from '../web/js/protocol.js';

/**
 * Заглушка хранилища: security-тесты не требуют MariaDB.
 *
 * @param {Partial<{ create: Function, open: Function, status: Function, delete: Function }>} [overrides]
 */
function makeStore(overrides = {}) {
  return {
    create: async () => new Date(),
    open: async () => null,
    status: async () => ({ state: 'gone' }),
    delete: async () => {},
    ...overrides,
  };
}

/**
 * @param {ReturnType<typeof makeStore>} [store]
 * @param {object} [options]
 */
function buildTestApp(store = makeStore(), options = {}) {
  return buildApp({
    store,
    serverSecret: Buffer.alloc(32, 1),
    ...options,
  });
}

/**
 * Меняет младший бит последнего символа base64url: байты декодируются те же,
 * но строковое представление становится неканоническим.
 *
 * @param {string} value
 * @returns {string}
 */
function flipBase64UrlTail(value) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const index = alphabet.indexOf(value.at(-1));
  if (index < 0) return value;
  return value.slice(0, -1) + alphabet[index ^ 1];
}

function makePayload() {
  const token = randomBytes(32);
  const address = randomBytes(32);
  const blob = randomBytes(BLOB_BYTES);
  return {
    address,
    token,
    blob,
    body: {
      address: address.toString('base64url'),
      blob: blob.toString('base64'),
      ttl: '1h',
      revokeHash: randomBytes(32).toString('base64url'),
    },
  };
}

test('security-заголовки стоят на статике, API и ошибках', async () => {
  const app = buildTestApp();

  try {
    for (const url of ['/', '/about.html', '/api/v1/unknown']) {
      const response = await app.inject({ method: 'GET', url });
      assert.equal(response.headers['x-content-type-options'], 'nosniff');
      assert.equal(response.headers['x-frame-options'], 'DENY');
      assert.equal(response.headers['cross-origin-opener-policy'], 'same-origin');
      assert.equal(response.headers['cross-origin-resource-policy'], 'same-origin');
      assert.equal(response.headers['referrer-policy'], 'no-referrer');
      assert.equal(
        response.headers['strict-transport-security'],
        'max-age=63072000; includeSubDomains',
      );
      assert.equal(
        response.headers['permissions-policy'],
        'camera=(), microphone=(), geolocation=()',
      );
      assert.match(response.headers['content-security-policy'], /default-src 'none'/u);
      assert.match(
        response.headers['content-security-policy'],
        /script-src 'self' 'wasm-unsafe-eval'/u,
      );
      assert.match(response.headers['content-security-policy'], /frame-ancestors 'none'/u);
      assert.equal(response.headers['access-control-allow-origin'], undefined);
    }

    const api = await app.inject({
      method: 'POST',
      url: '/api/v1/secrets',
      payload: makePayload().body,
    });
    assert.equal(api.statusCode, 201);
    assert.equal(api.headers['cache-control'], 'no-store');
    assert.equal(api.headers['access-control-allow-origin'], undefined);
  } finally {
    await app.close();
  }
});

test('create отклоняет битые адреса, блобы, ttl и лишние поля', async () => {
  const app = buildTestApp();
  const { body } = makePayload();
  const nonCanonical = flipBase64UrlTail(body.address);
  const cases = [
    {},
    { ...body, extra: true },
    { ...body, address: 'short' },
    { ...body, address: '!'.repeat(43) },
    { ...body, address: nonCanonical },
    { ...body, revokeHash: 'short' },
    { ...body, revokeHash: flipBase64UrlTail(body.revokeHash) },
    { ...body, blob: 'not-base64!!!' },
    { ...body, blob: `${body.blob}=` },
    { ...body, blob: Buffer.alloc(BLOB_BYTES - 1).toString('base64') },
    { ...body, blob: Buffer.alloc(BLOB_BYTES + 1).toString('base64') },
    { ...body, ttl: '2h' },
  ];

  try {
    for (const payload of cases) {
      const response = await app.inject({ method: 'POST', url: '/api/v1/secrets', payload });
      assert.equal(response.statusCode, 400);
      assert.equal(response.headers['cache-control'], 'no-store');
    }
  } finally {
    await app.close();
  }
});

test('типы полей строгие: массив вместо строки — 400, а не приведение (F-01)', async () => {
  const app = buildTestApp();
  const { body, token } = makePayload();
  const tokenText = token.toString('base64url');
  const cases = [
    { url: '/api/v1/secrets', payload: { ...body, address: [body.address] } },
    { url: '/api/v1/secrets', payload: { ...body, blob: [body.blob] } },
    { url: '/api/v1/secrets', payload: { ...body, ttl: ['1h'] } },
    { url: '/api/v1/secrets', payload: { ...body, revokeHash: [body.revokeHash] } },
    { url: `/api/v1/secrets/${body.address}/status`, payload: { token: [tokenText] } },
    { url: `/api/v1/secrets/${body.address}/delete`, payload: { token: [tokenText] } },
  ];

  try {
    for (const request of cases) {
      const response = await app.inject({ method: 'POST', ...request });
      assert.equal(response.statusCode, 400, `${request.url}: ${response.body}`);
      assert.deepEqual(response.json(), { error: 'invalid_request' });
      assert.equal(response.headers['cache-control'], 'no-store');
    }
  } finally {
    await app.close();
  }
});

test('open всегда отдаёт 4137 байт и не различает отсутствие записи', async () => {
  const app = buildTestApp();
  const unknown = randomBytes(32).toString('base64url');
  const malformed = 'short';

  try {
    for (const address of [unknown, malformed]) {
      const response = await app.inject({
        method: 'POST',
        url: `/api/v1/secrets/${address}/open`,
      });
      assert.equal(response.statusCode, 200);
      assert.match(response.headers['content-type'], /^application\/octet-stream/u);
      assert.equal(response.headers['cache-control'], 'no-store');
      assert.equal(response.rawPayload.length, BLOB_BYTES);
      assert.equal(response.rawPayload[0], BLOB_VERSION);
    }
  } finally {
    await app.close();
  }
});

test('status и delete не раскрывают существование записи', async () => {
  const calls = { status: 0, delete: 0 };
  const store = makeStore({
    status: async () => {
      calls.status += 1;
      return { state: 'gone' };
    },
    delete: async () => {
      calls.delete += 1;
    },
  });
  const app = buildTestApp(store);
  const { body, token } = makePayload();

  try {
    const status = await app.inject({
      method: 'POST',
      url: `/api/v1/secrets/${body.address}/status`,
      payload: { token: token.toString('base64url') },
    });
    assert.equal(status.statusCode, 200);
    assert.deepEqual(status.json(), { state: 'gone' });
    assert.equal(status.headers['cache-control'], 'no-store');

    const deleted = await app.inject({
      method: 'POST',
      url: `/api/v1/secrets/${body.address}/delete`,
      payload: { token: token.toString('base64url') },
    });
    assert.equal(deleted.statusCode, 204);
    assert.equal(calls.delete, 1);
  } finally {
    await app.close();
  }
});

test('лимиты отвечают 429 и Retry-After на всех четырёх методах', async () => {
  const limiter = new RateLimiter({
    create: { capacity: 0, refillPerSecond: 1 / 60 },
    open: { capacity: 0, refillPerSecond: 1 / 60 },
    status: { capacity: 0, refillPerSecond: 1 / 60 },
    delete: { capacity: 0, refillPerSecond: 1 / 60 },
  });
  const app = buildTestApp(makeStore(), { rateLimiter: limiter });
  const { body, token } = makePayload();

  try {
    const requests = [
      { url: '/api/v1/secrets', payload: body },
      { url: `/api/v1/secrets/${body.address}/open` },
      {
        url: `/api/v1/secrets/${body.address}/status`,
        payload: { token: token.toString('base64url') },
      },
      {
        url: `/api/v1/secrets/${body.address}/delete`,
        payload: { token: token.toString('base64url') },
      },
    ];

    for (const request of requests) {
      const response = await app.inject({ method: 'POST', ...request });
      assert.equal(response.statusCode, 429);
      assert.equal(response.headers['retry-after'], '60');
      assert.equal(response.headers['cache-control'], 'no-store');
      assert.deepEqual(response.json(), { error: 'rate_limited' });
    }
  } finally {
    await app.close();
  }
});

test('capacity отвечает 503, внутренняя ошибка не раскрывает детали', async () => {
  const capacityStore = makeStore({
    create: async () => {
      throw new CapacityError();
    },
  });
  const app = buildTestApp(capacityStore);

  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/secrets',
      payload: makePayload().body,
    });
    assert.equal(response.statusCode, 503);
    assert.equal(response.headers['retry-after'], '60');
    assert.deepEqual(response.json(), { error: 'capacity' });
  } finally {
    await app.close();
  }

  const failingStore = makeStore({
    create: async () => {
      throw Object.assign(new Error('LEAK_SECRET_VALUE'), { code: 'E_TEST' });
    },
  });
  const failingApp = buildTestApp(failingStore);

  try {
    const response = await failingApp.inject({
      method: 'POST',
      url: '/api/v1/secrets',
      payload: makePayload().body,
    });
    assert.equal(response.statusCode, 500);
    assert.deepEqual(response.json(), { error: 'internal' });
    assert.doesNotMatch(response.body, /LEAK_SECRET_VALUE/u);
  } finally {
    await failingApp.close();
  }
});

test('ошибки API отдают generic-ответ и не раскрывают детали в теле и логах', async () => {
  const chunks = [];
  const stream = new Writable({
    write(chunk, encoding, callback) {
      chunks.push(chunk.toString());
      callback();
    },
  });
  const app = buildTestApp(makeStore(), { logger: { level: 'info', stream } });
  app.get('/boom', async () => {
    throw Object.assign(new Error('LEAK_SECRET_VALUE'), { code: 'E_BOOM' });
  });

  try {
    const badJson = await app.inject({
      method: 'POST',
      url: '/api/v1/secrets',
      headers: { 'content-type': 'application/json' },
      payload: '{"address":"LEAK_SECRET_VALUE"',
    });
    assert.equal(badJson.statusCode, 400);
    assert.deepEqual(badJson.json(), { error: 'invalid_request' });
    assert.doesNotMatch(badJson.body, /LEAK_SECRET_VALUE|Unexpected|JSON/iu);
    assert.equal(badJson.headers['cache-control'], 'no-store');

    const invalid = await app.inject({
      method: 'POST',
      url: '/api/v1/secrets',
      payload: { ...makePayload().body, extra: 'LEAK_SECRET_VALUE' },
    });
    assert.equal(invalid.statusCode, 400);
    assert.deepEqual(invalid.json(), { error: 'invalid_request' });
    assert.doesNotMatch(invalid.body, /LEAK_SECRET_VALUE|extra/u);

    const tooLarge = await app.inject({
      method: 'POST',
      url: '/api/v1/secrets',
      headers: { 'content-type': 'application/json' },
      payload: 'x'.repeat(9000),
    });
    assert.equal(tooLarge.statusCode, 413);
    assert.deepEqual(tooLarge.json(), { error: 'payload_too_large' });

    const boom = await app.inject({ method: 'GET', url: '/boom' });
    assert.equal(boom.statusCode, 500);
    assert.deepEqual(boom.json(), { error: 'internal' });
    assert.doesNotMatch(boom.body, /LEAK_SECRET_VALUE|E_BOOM/u);

    const missing = await app.inject({ method: 'POST', url: '/unknown' });
    assert.equal(missing.statusCode, 404);
    assert.deepEqual(missing.json(), { error: 'not_found' });

    // text/plain больше не разбирается: 415, как и у остальных не-JSON типов.
    const textPlain = await app.inject({
      method: 'POST',
      url: '/api/v1/secrets',
      headers: { 'content-type': 'text/plain' },
      payload: JSON.stringify(makePayload().body),
    });
    assert.equal(textPlain.statusCode, 415);
    assert.deepEqual(textPlain.json(), { error: 'unsupported_media_type' });
    assert.equal(textPlain.headers['cache-control'], 'no-store');

    const longAddress = 'a'.repeat(101);
    const tooLong = await app.inject({
      method: 'POST',
      url: `/api/v1/secrets/${longAddress}/open`,
    });
    assert.equal(tooLong.statusCode, 414);
    assert.deepEqual(tooLong.json(), { error: 'invalid_request' });
    assert.doesNotMatch(tooLong.body, /FST_ERR|aaaa/u);
    assert.equal(tooLong.headers['cache-control'], 'no-store');
    assert.equal(tooLong.headers['x-content-type-options'], 'nosniff');
  } finally {
    await app.close();
  }

  const output = chunks.join('');
  assert.match(output, /E_BOOM/u);
  assert.equal(output.includes('LEAK_SECRET_VALUE'), false);
  assert.equal(output.includes('/boom'), false);
});

test('ошибки HTTP-парсера (TRACK, дубли Content-Length) — generic JSON с заголовками', async () => {
  const app = buildTestApp();
  await app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = app.server.address();

  /**
   * Сырой запрос в сокет: ошибки парсера Node.js через app.inject не поднять.
   *
   * @param {string} payload
   * @returns {Promise<string>}
   */
  const rawHttp = (payload) =>
    new Promise((resolve) => {
      const socket = net.connect(port, '127.0.0.1', () => socket.write(payload));
      let data = '';
      const done = () => {
        socket.destroy();
        resolve(data);
      };
      socket.on('data', (chunk) => {
        data += chunk.toString('latin1');
      });
      socket.on('close', done);
      socket.on('error', done);
      socket.setTimeout(1000, done);
    });

  try {
    const track = await rawHttp('TRACK / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n');
    assert.match(track, /^HTTP\/1\.1 400 /u);
    assert.match(track, /\r\ncache-control: no-store\r\n/iu);
    assert.match(track, /\r\ncontent-type: application\/json; charset=utf-8\r\n/iu);
    assert.match(track, /\r\nx-content-type-options: nosniff\r\n/iu);
    assert.match(track, /\r\nstrict-transport-security: max-age=63072000; includeSubDomains\r\n/iu);
    assert.equal(track.includes('"message"'), false);
    assert.equal(track.includes('"statusCode"'), false);
    assert.ok(track.endsWith('{"error":"invalid_request"}'));

    const duplicateLength = await rawHttp(
      'POST /api/v1/secrets HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: 2\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}',
    );
    assert.match(duplicateLength, /^HTTP\/1\.1 400 /u);
    assert.match(duplicateLength, /\r\ncache-control: no-store\r\n/iu);
    assert.ok(duplicateLength.endsWith('{"error":"invalid_request"}'));
  } finally {
    await app.close();
  }
});

test('статика не выходит за web/ и не отдаёт .env', async () => {
  const app = buildTestApp();

  try {
    for (const url of [
      '/%2e%2e%2fserver%2fconfig.js',
      '/..%2fserver%2fconfig.js',
      '/server/config.js',
      '/.env',
      '/js/',
    ]) {
      const response = await app.inject({ method: 'GET', url });
      assert.equal(response.statusCode, 404);
      assert.doesNotMatch(response.body, /DB_PASSWORD|SERVER_SECRET|DB_USER/u);
    }

    const sw = await app.inject({ method: 'GET', url: '/sw.js' });
    assert.equal(sw.statusCode, 200);
    assert.equal(sw.headers['cache-control'], 'no-cache');

    for (const url of ['/words/ru.txt', '/words/en.txt']) {
      const words = await app.inject({ method: 'GET', url });
      assert.equal(words.statusCode, 200);
      assert.match(words.headers['content-type'], /^text\/plain/u);
      assert.ok(words.body.length > 1000);
    }

    for (const url of ['/locales/ru.json', '/locales/en.json']) {
      const locale = await app.inject({ method: 'GET', url });
      assert.equal(locale.statusCode, 200);
      assert.match(locale.headers['content-type'], /^application\/json/u);
      assert.equal(typeof JSON.parse(locale.body).meta.title, 'string');
    }
  } finally {
    await app.close();
  }
});

test('request-логи отключены, а ошибки не пишут секреты и IP', async () => {
  const chunks = [];
  const stream = new Writable({
    write(chunk, encoding, callback) {
      chunks.push(chunk.toString());
      callback();
    },
  });
  let shouldFail = false;
  const store = makeStore({
    create: async () => {
      if (shouldFail) throw Object.assign(new Error('LEAK_SECRET_VALUE'), { code: 'E_TEST' });
      return new Date();
    },
  });
  const app = buildTestApp(store, { logger: { level: 'info', stream } });
  const payload = makePayload();

  try {
    await app.inject({ method: 'POST', url: '/api/v1/secrets', payload: payload.body });
    await app.inject({
      method: 'POST',
      url: `/api/v1/secrets/${payload.body.address}/open`,
    });

    shouldFail = true;
    await app.inject({ method: 'POST', url: '/api/v1/secrets', payload: payload.body });
  } finally {
    await app.close();
  }

  const output = chunks.join('');
  assert.match(output, /E_TEST/u);
  assert.match(output, /secret create failed/u);

  for (const secret of [
    payload.body.address,
    payload.body.blob,
    payload.body.revokeHash,
    payload.token.toString('base64url'),
    'LEAK_SECRET_VALUE',
    '127.0.0.1',
    '/api/v1/secrets',
  ]) {
    assert.equal(output.includes(secret), false);
  }
});
