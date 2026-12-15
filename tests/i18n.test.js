// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { resolveLang } from '../web/js/i18n.js';

test('сохранённый выбор важнее языка браузера и языка экземпляра', () => {
  assert.equal(resolveLang('ru', 'en-US', 'en'), 'ru');
  assert.equal(resolveLang('en', 'ru-RU', 'ru'), 'en');
  assert.equal(resolveLang('de', 'de-DE', 'en'), 'en');
});

test('язык браузера ru и en определяется по префиксу', () => {
  assert.equal(resolveLang(null, 'ru-RU', 'en'), 'ru');
  assert.equal(resolveLang(null, 'ru', 'en'), 'ru');
  assert.equal(resolveLang(null, 'en-GB', 'ru'), 'en');
  assert.equal(resolveLang(null, 'EN', 'ru'), 'en');
});

test('неподдерживаемый язык браузера получает язык экземпляра по умолчанию', () => {
  assert.equal(resolveLang(null, 'de-DE', 'ru'), 'ru');
  assert.equal(resolveLang(null, 'fr-FR', 'en'), 'en');
  assert.equal(resolveLang(null, 'de-DE', 'xx'), 'en');
});

test('пустой язык браузера даёт английский, как и раньше', () => {
  assert.equal(resolveLang(null, '', 'ru'), 'en');
  assert.equal(resolveLang(null, '', 'en'), 'en');
});
