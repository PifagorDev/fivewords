// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CryptoClient } from '../web/js/worker-client.js';

/** Заглушка Worker: запоминает сообщения и умеет «упасть» или «замолчать». */
class FakeWorker {
  static last = null;
  onmessage = null;
  onerror = null;
  messages = [];
  terminated = false;

  constructor() {
    FakeWorker.last = this;
  }

  postMessage(message) {
    this.messages.push(message);
  }

  terminate() {
    this.terminated = true;
  }
}

/**
 * Подменяет глобальный Worker на время теста.
 *
 * @param {() => Promise<void> | void} fn
 */
async function withFakeWorker(fn) {
  const original = globalThis.Worker;
  globalThis.Worker = FakeWorker;
  try {
    await fn();
  } finally {
    globalThis.Worker = original;
  }
}

test('worker-client: вызов без ответа отклоняется по таймауту, клиент становится мёртвым', async () => {
  await withFakeWorker(async () => {
    const client = new CryptoClient({ timeoutMs: 20 });
    await assert.rejects(client.seal('text', 'ru'), (error) => error.code === 'worker');
    assert.equal(client.dead, true);
    assert.equal(FakeWorker.last.terminated, true);

    // Следующий вызов не повисает и не шлёт сообщение в мёртвый воркер.
    const sent = FakeWorker.last.messages.length;
    await assert.rejects(client.prepare('phrase'), (error) => error.code === 'worker');
    assert.equal(FakeWorker.last.messages.length, sent);
  });
});

test('worker-client: ошибка воркера отклоняет ожидающие вызовы и помечает клиент мёртвым', async () => {
  await withFakeWorker(async () => {
    const client = new CryptoClient({ timeoutMs: 1000 });
    const pending = client.seal('text', 'ru');
    FakeWorker.last.onerror();
    await assert.rejects(pending, (error) => error.code === 'worker');
    assert.equal(client.dead, true);
    assert.equal(FakeWorker.last.terminated, true);
  });
});

test('worker-client: ответ воркера разрешает вызов, а terminate() отклоняет ожидающие', async () => {
  await withFakeWorker(async () => {
    const client = new CryptoClient({ timeoutMs: 1000 });
    const pending = client.roomJoin('phrase');
    const worker = FakeWorker.last;
    const { id } = worker.messages.at(-1);
    worker.onmessage({ data: { id, type: 'room-joined', result: { address: 'a', proof: 'p' } } });
    assert.deepEqual(await pending, { address: 'a', proof: 'p' });

    const waiting = client.roomWipe();
    client.terminate();
    await assert.rejects(waiting, (error) => error.code === 'worker');
    assert.equal(client.dead, true);
  });
});
