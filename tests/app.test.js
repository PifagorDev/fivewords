// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildApp } from '../server/app.js';
import { MAX_REQUEST_BODY_BYTES } from '../web/js/protocol.js';

const fakeStore = {
  create: async () => new Date(),
  open: async () => null,
  status: async () => ({ state: 'gone' }),
  delete: async () => {},
};

/**
 * Собирает приложение с заглушкой хранилища: БД для smoke-тестов не нужна.
 *
 * @param {object} [options]
 */
function buildTestApp(options = {}) {
  return buildApp({ store: fakeStore, serverSecret: Buffer.alloc(32, 1), ...options });
}

test('приложение собирается и отвечает 404 на неизвестный маршрут', async (t) => {
  const app = buildTestApp();
  t.after(async () => {
    await app.close();
  });

  const response = await app.inject({ method: 'GET', url: '/api/v1/unknown' });
  assert.equal(response.statusCode, 404);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.deepEqual(response.json(), { error: 'not_found' });

  const root = await app.inject({ method: 'GET', url: '/api/v1' });
  assert.equal(root.statusCode, 404);
  assert.equal(root.headers['cache-control'], 'no-store');
  assert.deepEqual(root.json(), { error: 'not_found' });
});

test('тело запроса больше лимита отклоняется с 413', async (t) => {
  const app = buildTestApp();
  t.after(async () => {
    await app.close();
  });

  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/secrets',
    headers: { 'content-type': 'application/json' },
    payload: 'x'.repeat(MAX_REQUEST_BODY_BYTES + 1),
  });

  assert.equal(response.statusCode, 413);
});

test('неизвестный адрес: браузеру HTML-страница 404, API и остальным — JSON', async (t) => {
  const app = buildTestApp();
  t.after(async () => {
    await app.close();
  });

  const html = await app.inject({
    method: 'GET',
    url: '/nope',
    headers: { accept: 'text/html,application/xhtml+xml' },
  });
  assert.equal(html.statusCode, 404);
  assert.match(html.headers['content-type'], /^text\/html/u);
  assert.match(html.headers['cache-control'], /no-cache/u);
  assert.ok(html.headers['content-security-policy']);
  assert.match(html.body, /data-default-lang="ru"/u);
  assert.match(html.body, /data-i18n="notFoundPage\.title"/u);

  const json = await app.inject({ method: 'GET', url: '/nope' });
  assert.equal(json.statusCode, 404);
  assert.deepEqual(json.json(), { error: 'not_found' });

  // API отвечает JSON даже браузеру.
  const api = await app.inject({
    method: 'GET',
    url: '/api/v1/unknown',
    headers: { accept: 'text/html' },
  });
  assert.equal(api.statusCode, 404);
  assert.deepEqual(api.json(), { error: 'not_found' });

  const enApp = buildTestApp({ appLang: 'en' });
  t.after(async () => {
    await enApp.close();
  });
  const enHtml = await enApp.inject({
    method: 'GET',
    url: '/nope',
    headers: { accept: 'text/html' },
  });
  assert.equal(enHtml.statusCode, 404);
  assert.match(enHtml.body, /data-default-lang="en"/u);
});

test('язык экземпляра по умолчанию передаётся в HTML как data-default-lang', async (t) => {
  const enApp = buildTestApp({ appLang: 'en' });
  t.after(async () => {
    await enApp.close();
  });

  for (const url of ['/', '/about.html', '/offline.html']) {
    const response = await enApp.inject({ method: 'GET', url });
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /<html data-default-lang="en" /u, `${url}: нет data-default-lang`);
  }

  const ruApp = buildTestApp();
  t.after(async () => {
    await ruApp.close();
  });
  const ruRoot = await ruApp.inject({ method: 'GET', url: '/' });
  assert.match(ruRoot.body, /<html data-default-lang="ru" /u);

  // Неизвестное значение не попадает в разметку: только ru или en.
  const badApp = buildTestApp({ appLang: '"><script>' });
  t.after(async () => {
    await badApp.close();
  });
  const badRoot = await badApp.inject({ method: 'GET', url: '/' });
  assert.match(badRoot.body, /<html data-default-lang="ru" /u);
  assert.equal(badRoot.body.includes('"><script>'), false);
});
