// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';

import {
  RoomAuthError,
  RoomCapacityError,
  RoomExistsError,
  RoomIpLimitError,
  RoomNotFoundError,
  RoomRegistry,
  RoomTurnError,
  RoomWaitersError,
} from '../server/room-registry.js';
import { ROOM_TTL_HOURS } from '../web/js/protocol.js';

const HOUR_MS = 60 * 60 * 1000;

function makeProof(seed = 1) {
  return Buffer.alloc(32, seed);
}

function hash(data) {
  return createHash('sha256').update(data).digest();
}

function newRegistry(options = {}) {
  return new RoomRegistry({ sweepIntervalMs: 0, pollTimeoutMs: 1000, ...options });
}

function setup(options = {}) {
  const registry = newRegistry(options);
  const address = Buffer.alloc(32, 1).toString('base64url');
  const proof = makeProof(7);
  const created = registry.create({ address, verifierHash: hash(proof) });
  return { registry, address, proof, creatorToken: created.token, created };
}

test('комната создаётся, адрес уникален, предел MAX_ROOMS вытесняет комнату без ожидающих', async () => {
  const registry = newRegistry({ maxRooms: 1 });
  const proof = makeProof(3);
  const first = Buffer.alloc(32, 1).toString('base64url');
  const second = Buffer.alloc(32, 2).toString('base64url');

  const created = registry.create({ address: first, verifierHash: hash(proof) });
  assert.equal(created.token.length, 32);
  assert.equal(registry.size, 1);
  assert.equal(
    created.expiresAt.getTime() - created.serverTime.getTime(),
    ROOM_TTL_HOURS * HOUR_MS,
  );

  assert.throws(
    () => registry.create({ address: first, verifierHash: hash(proof) }),
    RoomExistsError,
  );

  // Пул полон, но первая комната без активных ожидающих — вытесняется, а не 503.
  const secondCreated = registry.create({ address: second, verifierHash: hash(proof) });
  assert.equal(secondCreated.token.length, 32);
  assert.equal(registry.size, 1);
  assert.equal(registry.status(first, created.token), null);

  // Комнату, которую кто-то ждёт, вытеснять нельзя — только тогда RoomCapacityError.
  const waiter = registry.wait(second, secondCreated.token, { timeoutMs: 5000 });
  assert.throws(
    () => registry.create({ address: first, verifierHash: hash(proof) }),
    RoomCapacityError,
  );
  waiter.cancel();
  assert.deepEqual(await waiter.promise, { aborted: true });
  const again = registry.create({ address: first, verifierHash: hash(proof) });
  assert.equal(again.token.length, 32);
  assert.equal(registry.size, 1);
  registry.close(first, again.token);
  assert.equal(registry.size, 0);
});

test('мягкий лимит активных комнат на IP освобождается при закрытии', () => {
  const registry = newRegistry({ maxPerIp: 2 });
  const proof = makeProof(5);
  const addresses = [Buffer.alloc(32, 11), Buffer.alloc(32, 12), Buffer.alloc(32, 13)].map((b) =>
    b.toString('base64url'),
  );

  const first = registry.create({
    address: addresses[0],
    verifierHash: hash(proof),
    ip: '203.0.113.7',
  });
  registry.create({ address: addresses[1], verifierHash: hash(proof), ip: '203.0.113.7' });
  assert.throws(
    () => registry.create({ address: addresses[2], verifierHash: hash(proof), ip: '203.0.113.7' }),
    RoomIpLimitError,
  );

  registry.close(addresses[0], first.token);
  assert.equal(
    registry.create({
      address: addresses[2],
      verifierHash: hash(proof),
      ip: '203.0.113.7',
    }).token.length,
    32,
  );
});

test('мягкий лимит комнат на IP считает IPv6 по префиксу /64', () => {
  const registry = newRegistry({ maxPerIp: 1 });
  const proof = makeProof(8);
  const first = Buffer.alloc(32, 21).toString('base64url');
  const second = Buffer.alloc(32, 22).toString('base64url');

  registry.create({ address: first, verifierHash: hash(proof), ip: '2001:db8:5:6::1' });
  assert.throws(
    () =>
      registry.create({
        address: second,
        verifierHash: hash(proof),
        ip: '2001:db8:5:6:ffff::2',
      }),
    RoomIpLimitError,
  );
  assert.equal(
    registry.create({ address: second, verifierHash: hash(proof), ip: '2001:db8:5:7::1' }).token
      .length,
    32,
  );
});

test('вход по proof: неверный proof и повторный вход дают одну ошибку', () => {
  const { registry, address, proof, creatorToken } = setup();

  assert.throws(() => registry.join({ address, proof: makeProof(99) }), RoomNotFoundError);
  assert.throws(
    () => registry.join({ address: Buffer.alloc(32, 55).toString('base64url'), proof }),
    RoomNotFoundError,
  );

  const joined = registry.join({ address, proof });
  assert.equal(joined.role, 'guest');
  assert.equal(joined.token.length, 32);
  assert.equal(joined.snapshot.state, 'ready');
  assert.equal(joined.snapshot.turn, 'creator');
  assert.equal(joined.snapshot.role, 'guest');
  assert.notEqual(joined.token.toString('hex'), creatorToken.toString('hex'));

  assert.throws(() => registry.join({ address, proof }), RoomNotFoundError);

  const status = registry.status(address, creatorToken);
  assert.equal(status.role, 'creator');
  assert.equal(status.state, 'ready');
  assert.equal(status.presence.guest, false);
});

test('статус: чужой токен и несуществующая комната — null', () => {
  const { registry, address, creatorToken } = setup();
  assert.equal(registry.status(address, randomBytes(32)), null);
  assert.equal(registry.status(Buffer.alloc(32, 200).toString('base64url'), creatorToken), null);
});

test('полный ход: join → wait(peer_joined) → send → fetch → ack и статусы', async () => {
  const { registry, address, proof, creatorToken } = setup();

  const creatorWaitJoined = registry.wait(address, creatorToken);
  const joined = registry.join({ address, proof });
  const guestToken = joined.token;
  const joinedEvent = await creatorWaitJoined.promise;
  assert.deepEqual(joinedEvent.events, ['peer_joined']);
  assert.equal(joinedEvent.snapshot.state, 'ready');

  const blob = Buffer.alloc(4137, 9);
  const guestWait = registry.wait(address, guestToken);
  const sent = registry.send(address, creatorToken, blob);
  assert.equal(sent.seq, 1);

  const guestEvent = await guestWait.promise;
  assert.deepEqual(guestEvent.events, ['message_waiting']);
  assert.equal(guestEvent.snapshot.pending, true);
  assert.equal(guestEvent.snapshot.turn, 'guest');
  assert.equal(guestEvent.snapshot.last.byMe, false);
  assert.equal(guestEvent.snapshot.last.seq, 1);

  const senderWait = registry.wait(address, creatorToken);
  // Отправитель не может забрать собственный блоб; только получатель.
  assert.equal(registry.fetch(address, creatorToken), null);
  const received = registry.fetch(address, guestToken);
  assert.deepEqual(received, blob);
  assert.equal(registry.fetch(address, guestToken), null);

  const delivered = await senderWait.promise;
  assert.deepEqual(delivered.events, ['message_delivered']);
  assert.equal(delivered.snapshot.pending, false);
  assert.equal(delivered.snapshot.last.delivered, true);
  assert.equal(delivered.snapshot.last.read, false);
  assert.equal(delivered.snapshot.turn, 'guest');

  const readWait = registry.wait(address, creatorToken);
  registry.ack(address, guestToken, 1);
  registry.ack(address, guestToken, 1);
  const read = await readWait.promise;
  assert.deepEqual(read.events, ['message_read']);
  assert.equal(read.snapshot.last.read, true);
});

test('создатель получает peer_joined, даже если гость вошёл до его первого wait', async () => {
  const { registry, address, proof, creatorToken } = setup();

  const joined = registry.join({ address, proof });
  assert.equal(joined.snapshot.state, 'ready');

  // Гость уже в комнате к первому wait создателя: событие входа не теряется.
  const first = registry.wait(address, creatorToken);
  const event = await first.promise;
  assert.deepEqual(event.events, ['peer_joined']);
  assert.equal(event.snapshot.state, 'ready');
});

test('пропущенные события не теряются: доставка и прочтение без активного wait', async () => {
  const { registry, address, proof, creatorToken } = setup();
  const guestToken = registry.join({ address, proof }).token;
  // Гость вошёл до первого wait создателя — событие входа отдаётся сразу.
  const joined = await registry.wait(address, creatorToken).promise;
  assert.deepEqual(joined.events, ['peer_joined']);
  const blob = Buffer.alloc(4137, 3);

  // Создатель ждёт, отправляет и получает снимок «Отправлено».
  const creatorWait = registry.wait(address, creatorToken);
  registry.send(address, creatorToken, blob);
  const sent = await creatorWait.promise;
  assert.deepEqual(sent.events, []);
  assert.equal(sent.snapshot.last.byMe, true);
  assert.equal(sent.snapshot.last.delivered, false);

  // Гость забирает блоб и подтверждает, пока создатель ещё не поставил новый wait.
  assert.equal(registry.fetch(address, guestToken).length, 4137);
  registry.ack(address, guestToken, 1);

  // Новый wait сразу отдаёт пропущенные «Доставлено» и «Прочитано».
  const missed = await registry.wait(address, creatorToken).promise;
  assert.deepEqual(missed.events, ['message_delivered', 'message_read']);
  assert.equal(missed.snapshot.last.delivered, true);
  assert.equal(missed.snapshot.last.read, true);
});

test('пропущенное окно с ответом: message_waiting приходит сразу, а не через таймаут', async () => {
  const { registry, address, proof, creatorToken } = setup();
  const guestToken = registry.join({ address, proof }).token;
  // Гость вошёл до первого wait создателя — событие входа отдаётся сразу.
  const joined = await registry.wait(address, creatorToken).promise;
  assert.deepEqual(joined.events, ['peer_joined']);
  const blob = Buffer.alloc(4137, 5);

  // Создатель отправил и получил снимок «Отправлено» (pending = true, своё сообщение).
  const creatorWait = registry.wait(address, creatorToken);
  registry.send(address, creatorToken, blob);
  const sent = await creatorWait.promise;
  assert.equal(sent.snapshot.pending, true);
  assert.equal(sent.snapshot.last.byMe, true);

  // Пока создатель не ждёт: гость забирает блоб, подтверждает и отвечает.
  assert.equal(registry.fetch(address, guestToken).length, 4137);
  registry.ack(address, guestToken, 1);
  registry.send(address, guestToken, Buffer.alloc(4137, 6));

  // Новый wait будится сразу событием message_waiting, а не таймаутом.
  const waitStart = Date.now();
  const missed = await registry.wait(address, creatorToken).promise;
  assert.ok(Date.now() - waitStart < 500, 'wait не должен ждать таймаут');
  assert.deepEqual(missed.events, ['message_waiting']);
  assert.equal(missed.snapshot.pending, true);
  assert.equal(missed.snapshot.last.byMe, false);
  assert.equal(missed.snapshot.last.seq, 2);
});

test('первый wait гостя отдаёт сообщение, отправленное до начала ожидания', async () => {
  const { registry, address, proof, creatorToken } = setup();
  const guestToken = registry.join({ address, proof }).token;
  registry.send(address, creatorToken, Buffer.alloc(4137, 4));

  const first = await registry.wait(address, guestToken).promise;
  assert.deepEqual(first.events, ['message_waiting']);
  assert.equal(first.snapshot.pending, true);
  assert.equal(first.snapshot.last.byMe, false);
  assert.equal(first.snapshot.last.seq, 1);
});

test('очередь ходов: чужой ход и повторная отправка отклоняются', () => {
  const { registry, address, proof, creatorToken } = setup();
  const guestToken = registry.join({ address, proof }).token;
  const blob = Buffer.alloc(4137, 5);

  assert.throws(() => registry.send(address, guestToken, blob), RoomTurnError);
  registry.send(address, creatorToken, blob);
  assert.throws(() => registry.send(address, creatorToken, blob), RoomTurnError);
  assert.throws(() => registry.send(address, guestToken, blob), RoomTurnError);

  registry.fetch(address, guestToken);
  // После получения ход у гостя — он отвечает следующим.
  assert.throws(() => registry.send(address, creatorToken, blob), RoomTurnError);
  assert.equal(registry.send(address, guestToken, blob).seq, 2);
  assert.equal(registry.fetch(address, creatorToken).length, 4137);
});

test('чужой токен: send и wait — RoomAuthError, fetch молчит', () => {
  const { registry, address } = setup();
  const stranger = randomBytes(32);
  const blob = Buffer.alloc(4137, 1);
  assert.throws(() => registry.send(address, stranger, blob), RoomAuthError);
  assert.throws(() => registry.wait(address, stranger), RoomAuthError);
  assert.equal(registry.fetch(address, stranger), null);
});

test('закрыть комнату может любой участник, второй получает room_closed', async () => {
  const { registry, address, proof, creatorToken } = setup();
  const guestToken = registry.join({ address, proof }).token;
  // Первый wait создателя отдаёт вход гостя, следующий — уже ждёт событий.
  const joined = await registry.wait(address, creatorToken).promise;
  assert.deepEqual(joined.events, ['peer_joined']);

  const creatorWait = registry.wait(address, creatorToken);
  registry.close(address, guestToken);
  const result = await creatorWait.promise;
  assert.deepEqual(result, { closed: 'closed' });
  assert.equal(registry.size, 0);
  assert.equal(registry.status(address, creatorToken), null);

  // Повторное закрытие и чужой токен — молча.
  registry.close(address, creatorToken);
});

test('long-poll: таймаут и отмена при обрыве', async () => {
  const { registry, address, creatorToken } = setup();

  const timedOut = await registry.wait(address, creatorToken, { timeoutMs: 20 }).promise;
  assert.equal(timedOut.timeout, true);
  assert.equal(timedOut.snapshot.state, 'waiting');
  assert.deepEqual(timedOut.events, []);

  const pending = registry.wait(address, creatorToken, { timeoutMs: 5000 });
  pending.cancel();
  assert.deepEqual(await pending.promise, { aborted: true });
});

test('ожидание заменяется: новый wait того же участника будит старый', async () => {
  const { registry, address, creatorToken } = setup();
  const first = registry.wait(address, creatorToken, { timeoutMs: 5000 });
  const second = registry.wait(address, creatorToken, { timeoutMs: 5000 });
  const replaced = await first.promise;
  assert.equal(replaced.replaced, true);
  assert.deepEqual(replaced.events, []);
  second.cancel();
  assert.deepEqual(await second.promise, { aborted: true });
});

test('присутствие в снимке и уведомление собеседника при подключении', async () => {
  const { registry, address, proof, creatorToken } = setup();
  const guestToken = registry.join({ address, proof }).token;
  // Вход гостя создатель узнаёт сразу, затем оба подключают ожидания.
  const joined = await registry.wait(address, creatorToken).promise;
  assert.deepEqual(joined.events, ['peer_joined']);

  const creatorWait = registry.wait(address, creatorToken, { timeoutMs: 5000 });
  const guestWait = registry.wait(address, guestToken, { timeoutMs: 5000 });
  const creatorResult = await creatorWait.promise;
  assert.equal(creatorResult.snapshot.presence.creator, true);
  assert.equal(creatorResult.snapshot.presence.guest, true);

  guestWait.cancel();
  assert.deepEqual(await guestWait.promise, { aborted: true });
});

test('присутствие не мигает: переподключение wait не будит собеседника', async () => {
  const { registry, address, proof, creatorToken } = setup();
  const guestToken = registry.join({ address, proof }).token;
  // Гость вошёл до первого wait создателя — событие входа отдаётся сразу.
  const joined = await registry.wait(address, creatorToken).promise;
  assert.deepEqual(joined.events, ['peer_joined']);

  const creatorFirst = registry.wait(address, creatorToken, { timeoutMs: 5000 });
  const guestFirst = registry.wait(address, guestToken, { timeoutMs: 5000 });
  const joinedPresence = await creatorFirst.promise;
  assert.equal(joinedPresence.snapshot.presence.guest, true);
  assert.deepEqual(joinedPresence.events, []);

  // Оба сразу переподключаются после события: пустых снимков и пинг-понга нет.
  const creatorNext = registry.wait(address, creatorToken, { timeoutMs: 5000 });
  const guestNext = registry.wait(address, guestToken, { timeoutMs: 5000 });
  const replaced = await guestFirst.promise;
  assert.equal(replaced.replaced, true);
  assert.deepEqual(replaced.events, []);
  const state = await Promise.race([
    Promise.all([creatorNext.promise, guestNext.promise]).then(() => 'resolved'),
    new Promise((resolve) => setTimeout(() => resolve('pending'), 40)),
  ]);
  assert.equal(state, 'pending');

  const status = registry.status(address, creatorToken);
  assert.equal(status.presence.creator, true);
  assert.equal(status.presence.guest, true);

  // Обрыв соединения гостя: присутствие гаснет, создатель получает peer_left.
  guestNext.cancel();
  const left = await creatorNext.promise;
  assert.ok(left.events.includes('peer_left'));
  assert.equal(left.snapshot.presence.guest, false);
});

test('срок комнаты: истечение закрывает комнату и будит ожидающих', async () => {
  let now = 1_000_000;
  const { registry, address, creatorToken } = setup({ now: () => now });

  const waiter = registry.wait(address, creatorToken, { timeoutMs: 60_000 });
  now += ROOM_TTL_HOURS * HOUR_MS + 1;
  registry.sweep();
  assert.deepEqual(await waiter.promise, { closed: 'expired' });
  assert.equal(registry.size, 0);
  assert.equal(registry.status(address, creatorToken), null);

  // Тот же адрес после истечения можно занять снова.
  const created = registry.create({ address, verifierHash: hash(makeProof(7)) });
  assert.equal(created.token.length, 32);
});

test('призрачная комната без гостя и без ожидающего закрывается sweep, с ожидающим — живёт', async () => {
  let now = 2_000_000;
  const registry = newRegistry({ now: () => now, ghostTimeoutMs: 1000 });
  const proof = makeProof(2);
  const address = Buffer.alloc(32, 77).toString('base64url');
  const created = registry.create({ address, verifierHash: hash(proof) });
  assert.equal(created.token.length, 32);

  now += 2000;
  registry.sweep();
  assert.equal(registry.size, 0);

  const second = Buffer.alloc(32, 78).toString('base64url');
  const again = registry.create({ address: second, verifierHash: hash(proof) });
  const waiter = registry.wait(second, again.token, { timeoutMs: 60_000 });
  now += 2000;
  registry.sweep();
  assert.equal(registry.size, 1);
  waiter.cancel();
  assert.deepEqual(await waiter.promise, { aborted: true });
  registry.sweep();
  assert.equal(registry.size, 0);
});

test('wait и status продлевают жизнь комнаты: sweep не закрывает её в паузе long-poll', async () => {
  let now = 4_000_000;
  const registry = newRegistry({ now: () => now, ghostTimeoutMs: 2000 });
  const proof = makeProof(5);
  const address = Buffer.alloc(32, 84).toString('base64url');
  const created = registry.create({ address, verifierHash: hash(proof) });

  // Пауза между long-poll: status подтверждает живую вкладку и продлевает активность.
  now += 1500;
  registry.status(address, created.token);
  now += 1500;
  registry.sweep();
  assert.equal(registry.size, 1);

  // Активное ожидание тоже держит комнату, даже если ghost-таймаут истёк.
  const waiter = registry.wait(address, created.token, { timeoutMs: 60_000 });
  now += 1500;
  registry.sweep();
  assert.equal(registry.size, 1);
  waiter.cancel();
  assert.deepEqual(await waiter.promise, { aborted: true });

  // А без ожиданий и обращений комната становится призраком и закрывается.
  now += 1500;
  registry.sweep();
  assert.equal(registry.size, 0);
});

test('комната с гостем, но без переписки и ожидающих, закрывается sweep', async () => {
  let now = 3_000_000;
  const registry = newRegistry({ now: () => now, ghostTimeoutMs: 1000 });
  const proof = makeProof(4);
  const first = Buffer.alloc(32, 81).toString('base64url');
  registry.create({ address: first, verifierHash: hash(proof) });
  const joined = registry.join({ address: first, proof });
  // Гость вошёл, но переписки нет и никто не ждёт: «закрепить» комнату на час
  // двумя запросами (create + join) нельзя.
  now += 2000;
  registry.sweep();
  assert.equal(registry.size, 0);
  assert.equal(registry.status(first, joined.token), null);

  // С сообщением комнату ghost-таймер не закрывает.
  const second = Buffer.alloc(32, 82).toString('base64url');
  const created = registry.create({ address: second, verifierHash: hash(proof) });
  registry.join({ address: second, proof });
  registry.send(second, created.token, Buffer.alloc(4137, 1));
  now += 2000;
  registry.sweep();
  assert.equal(registry.size, 1);

  // И с активным ожиданием тоже живёт.
  const third = Buffer.alloc(32, 83).toString('base64url');
  const createdThird = registry.create({ address: third, verifierHash: hash(proof) });
  registry.join({ address: third, proof });
  // Сначала событие входа гостя, затем уже активное ожидание.
  const joinedThird = await registry.wait(third, createdThird.token).promise;
  assert.deepEqual(joinedThird.events, ['peer_joined']);
  const waiter = registry.wait(third, createdThird.token, { timeoutMs: 60_000 });
  now += 2000;
  registry.sweep();
  assert.equal(registry.size, 2);
  waiter.cancel();
  assert.deepEqual(await waiter.promise, { aborted: true });
  registry.sweep();
  assert.equal(registry.size, 1);
});

test('ожидания ограничены на IP (/64 для IPv6) и общим пределом', async () => {
  const registry = newRegistry({ maxWaitersPerIp: 2, maxWaiters: 3 });
  const proof = makeProof(6);
  const make = (seed, ip) => {
    const address = Buffer.alloc(32, seed).toString('base64url');
    const created = registry.create({ address, verifierHash: hash(proof), ip });
    return { address, token: created.token };
  };
  const a1 = make(90, '203.0.113.10');
  const a2 = make(91, '203.0.113.10');
  const a3 = make(92, '203.0.113.10');
  const b1 = make(93, '2001:db8:1:2::1');
  const b2 = make(94, '2001:db8:1:2::2');

  const w1 = registry.wait(a1.address, a1.token, { ip: '203.0.113.10', timeoutMs: 5000 });
  const w2 = registry.wait(a2.address, a2.token, { ip: '203.0.113.10', timeoutMs: 5000 });
  assert.throws(
    () => registry.wait(a3.address, a3.token, { ip: '203.0.113.10', timeoutMs: 5000 }),
    RoomWaitersError,
  );

  // Другой /64 — отдельный клиент; но общий предел (3) ещё не достигнут.
  const w3 = registry.wait(b1.address, b1.token, { ip: '2001:db8:1:2::ffff', timeoutMs: 5000 });
  assert.throws(
    () => registry.wait(b2.address, b2.token, { ip: '2001:db8:1:2:aaaa::1', timeoutMs: 5000 }),
    RoomWaitersError,
  );

  w1.cancel();
  assert.deepEqual(await w1.promise, { aborted: true });
  const w4 = registry.wait(b2.address, b2.token, { ip: '2001:db8:1:2:aaaa::1', timeoutMs: 5000 });
  w2.cancel();
  w3.cancel();
  w4.cancel();
  await Promise.all([w2.promise, w3.promise, w4.promise]);
});

test('destroy завершает ожидающих и очищает память', async () => {
  const { registry, address, creatorToken } = setup();
  const waiter = registry.wait(address, creatorToken, { timeoutMs: 60_000 });
  registry.destroy();
  assert.deepEqual(await waiter.promise, { closed: 'closed' });
  assert.equal(registry.size, 0);
});
