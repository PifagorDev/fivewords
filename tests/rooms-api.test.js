// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';

import { buildApp } from '../server/app.js';
import { DEFAULT_RATE_LIMITS, RateLimiter } from '../server/rate-limit.js';
import { RoomRegistry } from '../server/room-registry.js';
import { BLOB_BYTES } from '../web/js/protocol.js';

const fakeStore = {
  create: async () => new Date(),
  open: async () => null,
  status: async () => ({ state: 'gone' }),
  delete: async () => {},
};

function hash(data) {
  return createHash('sha256').update(data).digest();
}

function b64url(bytes) {
  return Buffer.from(bytes).toString('base64url');
}

/**
 * Приложение с заглушкой записей и своим реестром комнат (без sweep-таймера).
 *
 * @param {import('node:test').TestContext} t
 * @param {{ registry?: object, rateLimiter?: object }} [options]
 */
function buildRoomsApp(t, options = {}) {
  const registry = new RoomRegistry({
    sweepIntervalMs: 0,
    pollTimeoutMs: 50,
    ...options.registry,
  });
  const app = buildApp({
    store: fakeStore,
    serverSecret: Buffer.alloc(32, 1),
    roomRegistry: registry,
    rateLimiter: options.rateLimiter,
  });
  t.after(async () => {
    registry.destroy();
    await app.close();
  });
  return { app, registry };
}

function newRoom() {
  const address = b64url(randomBytes(32));
  const proof = randomBytes(32);
  return { address, proof, verifierHash: b64url(hash(proof)) };
}

function post(app, url, payload) {
  return app.inject({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/json' },
    payload,
  });
}

test('комната через API: create → join → send → fetch → ack → close', async (t) => {
  const { app } = buildRoomsApp(t);
  const { address, proof, verifierHash } = newRoom();

  const created = await post(app, '/api/v1/rooms', { address, verifierHash });
  assert.equal(created.statusCode, 201);
  assert.equal(created.headers['cache-control'], 'no-store');
  const creator = created.json();
  assert.equal(typeof creator.token, 'string');
  assert.equal(creator.token.length, 43);
  assert.ok(!Number.isNaN(Date.parse(creator.expiresAt)));

  const dup = await post(app, '/api/v1/rooms', { address, verifierHash });
  assert.equal(dup.statusCode, 409);
  assert.deepEqual(dup.json(), { error: 'conflict' });

  const badProof = await post(app, `/api/v1/rooms/${address}/join`, {
    proof: b64url(randomBytes(32)),
  });
  assert.equal(badProof.statusCode, 404);
  assert.deepEqual(badProof.json(), { error: 'not_found' });

  const joined = await post(app, `/api/v1/rooms/${address}/join`, { proof: b64url(proof) });
  assert.equal(joined.statusCode, 200);
  const guest = joined.json();
  assert.equal(guest.role, 'guest');
  assert.equal(guest.snapshot.state, 'ready');
  assert.equal(guest.snapshot.turn, 'creator');

  const status = await post(app, `/api/v1/rooms/${address}/status`, { token: creator.token });
  assert.equal(status.statusCode, 200);
  assert.equal(status.json().snapshot.role, 'creator');

  const gone = await post(app, `/api/v1/rooms/${address}/status`, {
    token: b64url(randomBytes(32)),
  });
  assert.equal(gone.statusCode, 200);
  assert.deepEqual(gone.json(), { state: 'gone' });

  const blob = Buffer.alloc(BLOB_BYTES, 7).toString('base64');
  const sent = await post(app, `/api/v1/rooms/${address}/send`, {
    token: creator.token,
    blob,
  });
  assert.equal(sent.statusCode, 201);
  assert.equal(sent.json().seq, 1);

  const outOfTurn = await post(app, `/api/v1/rooms/${address}/send`, {
    token: guest.token,
    blob,
  });
  assert.equal(outOfTurn.statusCode, 409);

  const fetched = await post(app, `/api/v1/rooms/${address}/fetch`, { token: guest.token });
  assert.equal(fetched.statusCode, 200);
  assert.equal(fetched.headers['content-type'], 'application/octet-stream');
  assert.equal(fetched.rawPayload.length, BLOB_BYTES);

  const again = await post(app, `/api/v1/rooms/${address}/fetch`, { token: guest.token });
  assert.equal(again.statusCode, 204);

  const acked = await post(app, `/api/v1/rooms/${address}/ack`, {
    token: guest.token,
    seq: 1,
  });
  assert.equal(acked.statusCode, 204);

  const closed = await post(app, `/api/v1/rooms/${address}/close`, { token: guest.token });
  assert.equal(closed.statusCode, 204);
  const afterClose = await post(app, `/api/v1/rooms/${address}/status`, {
    token: creator.token,
  });
  assert.deepEqual(afterClose.json(), { state: 'gone' });
});

test('wait при закрытии комнаты: активный wait получает причину и событие, следующий — только state gone (F-01)', async (t) => {
  const { app } = buildRoomsApp(t);
  const { address, proof, verifierHash } = newRoom();
  const created = (await post(app, '/api/v1/rooms', { address, verifierHash })).json();
  const joined = (
    await post(app, `/api/v1/rooms/${address}/join`, { proof: b64url(proof) })
  ).json();

  const first = await post(app, `/api/v1/rooms/${address}/wait`, { token: created.token });
  assert.equal(first.statusCode, 200);
  assert.ok(first.json().events.includes('peer_joined'));

  const waiting = post(app, `/api/v1/rooms/${address}/wait`, { token: created.token });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const closed = await post(app, `/api/v1/rooms/${address}/close`, { token: joined.token });
  assert.equal(closed.statusCode, 204);

  const active = await waiting;
  assert.equal(active.statusCode, 200);
  assert.deepEqual(active.json(), {
    state: 'gone',
    closed: 'closed',
    events: ['room_closed'],
  });

  // Комната удалена при закрытии: причина не хранится, повторный wait и status — bare gone.
  const later = await post(app, `/api/v1/rooms/${address}/wait`, { token: created.token });
  assert.equal(later.statusCode, 200);
  assert.deepEqual(later.json(), { state: 'gone' });
  const laterStatus = await post(app, `/api/v1/rooms/${address}/status`, {
    token: created.token,
  });
  assert.equal(laterStatus.statusCode, 200);
  assert.deepEqual(laterStatus.json(), { state: 'gone' });
});

test('ack: seq вне диапазона — 400, будущий seq — 204 no-op (F-02)', async (t) => {
  const { app } = buildRoomsApp(t);
  const { address, proof, verifierHash } = newRoom();
  const created = (await post(app, '/api/v1/rooms', { address, verifierHash })).json();
  const guest = (await post(app, `/api/v1/rooms/${address}/join`, { proof: b64url(proof) })).json();
  const blob = Buffer.alloc(BLOB_BYTES, 9).toString('base64');
  const sent = await post(app, `/api/v1/rooms/${address}/send`, {
    token: created.token,
    blob,
  });
  assert.equal(sent.statusCode, 201);

  for (const seq of [-1, 0, 4294967296]) {
    const bad = await post(app, `/api/v1/rooms/${address}/ack`, { token: guest.token, seq });
    assert.equal(bad.statusCode, 400, `seq ${seq}`);
    assert.deepEqual(bad.json(), { error: 'invalid_request' });
  }

  // Корректный по форме, но будущий seq — идемпотентный no-op: 204, состояние не меняется.
  const future = await post(app, `/api/v1/rooms/${address}/ack`, {
    token: guest.token,
    seq: 999999,
  });
  assert.equal(future.statusCode, 204);

  const status = await post(app, `/api/v1/rooms/${address}/status`, { token: created.token });
  assert.equal(status.statusCode, 200);
  assert.equal(status.json().snapshot.last.seq, 1);
  assert.equal(status.json().snapshot.last.read, false);
});

test('wait: таймаут — 204, событие приходит после join', async (t) => {
  const { app } = buildRoomsApp(t);
  const { address, proof, verifierHash } = newRoom();
  const created = (await post(app, '/api/v1/rooms', { address, verifierHash })).json();

  const timeout = await post(app, `/api/v1/rooms/${address}/wait`, { token: created.token });
  assert.equal(timeout.statusCode, 204);

  const waitPromise = post(app, `/api/v1/rooms/${address}/wait`, { token: created.token });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const joined = await post(app, `/api/v1/rooms/${address}/join`, { proof: b64url(proof) });
  assert.equal(joined.statusCode, 200);

  const waited = await waitPromise;
  assert.equal(waited.statusCode, 200);
  const body = waited.json();
  assert.ok(body.events.includes('peer_joined'));
  assert.equal(body.snapshot.state, 'ready');
});

test('wait: заменённое ожидание получает replaced: true, новое — нет', async (t) => {
  const { app } = buildRoomsApp(t);
  const { address, verifierHash } = newRoom();
  const created = (await post(app, '/api/v1/rooms', { address, verifierHash })).json();

  const first = post(app, `/api/v1/rooms/${address}/wait`, { token: created.token });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const second = post(app, `/api/v1/rooms/${address}/wait`, { token: created.token });

  const replaced = await first;
  assert.equal(replaced.statusCode, 200);
  assert.equal(replaced.json().replaced, true);
  assert.deepEqual(replaced.json().events, []);

  const timeout = await second;
  assert.equal(timeout.statusCode, 204);
});

test('wait и status с чужим токеном — обезличенно state gone', async (t) => {
  const { app } = buildRoomsApp(t);
  const { address, verifierHash } = newRoom();
  const created = await post(app, '/api/v1/rooms', { address, verifierHash });
  assert.equal(created.statusCode, 201);
  const stranger = b64url(randomBytes(32));

  const waited = await post(app, `/api/v1/rooms/${address}/wait`, { token: stranger });
  assert.equal(waited.statusCode, 200);
  assert.deepEqual(waited.json(), { state: 'gone' });

  const unknownAddress = b64url(randomBytes(32));
  const missing = await post(app, `/api/v1/rooms/${unknownAddress}/wait`, { token: stranger });
  assert.equal(missing.statusCode, 200);
  assert.deepEqual(missing.json(), { state: 'gone' });
});

test('лимит создания комнат отвечает 429 с Retry-After', async (t) => {
  const limiter = new RateLimiter({
    ...DEFAULT_RATE_LIMITS,
    room_create: { capacity: 1, refillPerSecond: 1 / 60 },
  });
  const { app } = buildRoomsApp(t, { rateLimiter: limiter });
  const first = newRoom();
  const second = newRoom();

  const created = await post(app, '/api/v1/rooms', {
    address: first.address,
    verifierHash: first.verifierHash,
  });
  assert.equal(created.statusCode, 201);

  const limited = await post(app, '/api/v1/rooms', {
    address: second.address,
    verifierHash: second.verifierHash,
  });
  assert.equal(limited.statusCode, 429);
  assert.deepEqual(limited.json(), { error: 'rate_limited' });
  assert.ok(Number(limited.headers['retry-after']) >= 1);
});

test('TRUST_PROXY=loopback: берётся правый адрес X-Forwarded-For, подделка слева не действует', async (t) => {
  const registry = new RoomRegistry({ sweepIntervalMs: 0, pollTimeoutMs: 50 });
  const limiter = new RateLimiter(
    {
      ...DEFAULT_RATE_LIMITS,
      room_create: { capacity: 1, refillPerSecond: 1 / 60 },
    },
    () => 1000,
  );
  const app = buildApp({
    store: fakeStore,
    serverSecret: Buffer.alloc(32, 1),
    roomRegistry: registry,
    rateLimiter: limiter,
    trustProxy: 'loopback',
  });
  t.after(async () => {
    registry.destroy();
    await app.close();
  });
  const postXff = (room, xff, remoteAddress = '127.0.0.1') =>
    app.inject({
      method: 'POST',
      url: '/api/v1/rooms',
      remoteAddress,
      headers: { 'content-type': 'application/json', 'x-forwarded-for': xff },
      payload: { address: room.address, verifierHash: room.verifierHash },
    });

  const first = await postXff(newRoom(), '203.0.113.9, 198.51.100.7');
  assert.equal(first.statusCode, 201);
  // Подделанный левый адрес не помогает: правый (реальный клиент от прокси) тот же.
  const spoofed = await postXff(newRoom(), '203.0.113.99, 198.51.100.7');
  assert.equal(spoofed.statusCode, 429);
  // Другой реальный клиент — свой бакет.
  const other = await postXff(newRoom(), '203.0.113.9, 198.51.100.8');
  assert.equal(other.statusCode, 201);
  // Пир не из доверенной подсети: X-Forwarded-For игнорируется, ключ — адрес пира.
  const direct = await postXff(newRoom(), '198.51.100.7', '203.0.113.55');
  assert.equal(direct.statusCode, 201);
});

test('предел ожиданий на IP: лишний wait получает 429 с Retry-After', async (t) => {
  const { app } = buildRoomsApp(t, { registry: { maxWaitersPerIp: 1, pollTimeoutMs: 500 } });
  const a = newRoom();
  const b = newRoom();
  const createdA = (
    await post(app, '/api/v1/rooms', { address: a.address, verifierHash: a.verifierHash })
  ).json();
  const createdB = (
    await post(app, '/api/v1/rooms', { address: b.address, verifierHash: b.verifierHash })
  ).json();

  const first = post(app, `/api/v1/rooms/${a.address}/wait`, { token: createdA.token });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const blocked = await post(app, `/api/v1/rooms/${b.address}/wait`, { token: createdB.token });
  assert.equal(blocked.statusCode, 429);
  assert.deepEqual(blocked.json(), { error: 'rate_limited' });
  assert.ok(Number(blocked.headers['retry-after']) >= 1);

  assert.equal((await first).statusCode, 204);
  // После освобождения ожидание снова доступно.
  const again = await post(app, `/api/v1/rooms/${b.address}/wait`, { token: createdB.token });
  assert.equal(again.statusCode, 204);
});

test('строгая валидация запросов комнаты', async (t) => {
  const { app } = buildRoomsApp(t);
  const { address } = newRoom();

  const badCreate = await post(app, '/api/v1/rooms', { address, verifierHash: 'short' });
  assert.equal(badCreate.statusCode, 400);
  assert.deepEqual(badCreate.json(), { error: 'invalid_request' });

  const extra = await post(app, '/api/v1/rooms', {
    address,
    verifierHash: b64url(randomBytes(32)),
    extra: 1,
  });
  assert.equal(extra.statusCode, 400);

  const badBlob = await post(app, `/api/v1/rooms/${address}/send`, {
    token: b64url(randomBytes(32)),
    blob: 'AAAA',
  });
  assert.equal(badBlob.statusCode, 400);

  const badAck = await post(app, `/api/v1/rooms/${address}/ack`, {
    token: b64url(randomBytes(32)),
    seq: 0,
  });
  assert.equal(badAck.statusCode, 400);
});

test('типы полей комнаты строгие: массив, строка и булево не приводятся (F-01)', async (t) => {
  const { app } = buildRoomsApp(t);
  const { address, proof, verifierHash } = newRoom();

  const created = await post(app, '/api/v1/rooms', { address, verifierHash });
  assert.equal(created.statusCode, 201);
  const token = created.json().token;

  const cases = [
    // Массив вместо строки: раньше Ajv приводил ["..."] к строке и создавал комнату.
    post(app, '/api/v1/rooms', { address: [address], verifierHash: [verifierHash] }),
    post(app, '/api/v1/rooms', { address, verifierHash: [verifierHash] }),
    post(app, `/api/v1/rooms/${address}/join`, { proof: [b64url(proof)] }),
    post(app, `/api/v1/rooms/${address}/status`, { token: [token] }),
    post(app, `/api/v1/rooms/${address}/wait`, { token: [token] }),
    // seq: строка и булево раньше превращались в 1 и давали 204.
    post(app, `/api/v1/rooms/${address}/ack`, { token, seq: '1' }),
    post(app, `/api/v1/rooms/${address}/ack`, { token, seq: true }),
  ];

  for (const response of await Promise.all(cases)) {
    assert.equal(response.statusCode, 400, response.body);
    assert.deepEqual(response.json(), { error: 'invalid_request' });
    assert.equal(response.headers['cache-control'], 'no-store');
  }
});
