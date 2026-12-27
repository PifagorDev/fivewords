// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LANGUAGES = ['ru', 'en'];

/**
 * @param {string} lang
 * @returns {object}
 */
function loadLocale(lang) {
  return JSON.parse(readFileSync(join(REPO_ROOT, 'locales', `${lang}.json`), 'utf8'));
}

/**
 * Возвращает плоский список ключей и строковых значений.
 *
 * @param {object} source
 * @param {string} [prefix]
 * @returns {Array<[string, string]>}
 */
function flatten(source, prefix = '') {
  return Object.entries(source).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object') return flatten(value, path);
    return [[path, value]];
  });
}

const locales = Object.fromEntries(LANGUAGES.map((lang) => [lang, loadLocale(lang)]));
const flattened = Object.fromEntries(
  LANGUAGES.map((lang) => [lang, new Map(flatten(locales[lang]))]),
);
const allKeys = new Set([...flattened.ru.keys()]);

test('ru.json и en.json содержат одинаковый набор ключей', () => {
  assert.deepEqual([...flattened.en.keys()].sort(), [...allKeys].sort());
});

test('все значения локалей — непустые строки', () => {
  for (const lang of LANGUAGES) {
    for (const [key, value] of flattened[lang]) {
      assert.equal(typeof value, 'string', `${lang}: ${key} — не строка`);
      assert.ok(value.trim() !== '', `${lang}: ${key} — пустая строка`);
    }
  }
});

test('в английских строках нет кириллицы', () => {
  for (const [key, value] of flattened.en) {
    assert.doesNotMatch(value, /[А-Яа-яЁё]/u, `en: ${key}`);
  }
});

const markupKeys = new Set();
for (const file of ['web/index.html', 'web/about.html', 'web/offline.html', 'web/404.html']) {
  const html = readFileSync(join(REPO_ROOT, file), 'utf8');
  for (const match of html.matchAll(/data-i18n(?:-[a-z-]+)?="([^"]+)"/gu)) {
    markupKeys.add(match[1]);
  }
  for (const match of html.matchAll(/data-title-key="([^"]+)"/gu)) {
    markupKeys.add(match[1]);
  }
  for (const match of html.matchAll(/data-description-key="([^"]+)"/gu)) {
    markupKeys.add(match[1]);
  }
}

test('все ключи разметки есть в обеих локалях', () => {
  for (const key of markupKeys) {
    assert.ok(allKeys.has(key), `нет ключа в локалях: ${key}`);
  }
});

const scriptKeys = new Set();
for (const file of [
  'web/js/app.js',
  'web/js/donate-sheet.js',
  'web/js/about-sheet.js',
  'web/js/room.js',
  'web/js/slots.js',
]) {
  const source = readFileSync(join(REPO_ROOT, file), 'utf8');
  for (const match of source.matchAll(/\bt\('([^']+)'/gu)) {
    scriptKeys.add(match[1]);
  }
}

test('все статические ключи t() есть в локалях', () => {
  for (const key of scriptKeys) {
    assert.ok(allKeys.has(key), `нет ключа в локалях: ${key}`);
  }
});

test('динамические семейства ключей заполнены полностью', () => {
  const families = [
    ...['waiting', 'read', 'gone', 'expired'].map((state) => `sealed.pill.${state}`),
    ...['usdt', 'btc', 'gram', 'sol', 'xmr', 'ltc'].map((id) => `donateSheet.warnings.${id}`),
    ...['sent', 'delivered', 'read'].map((status) => `room.msg.status.${status}`),
    ...['online', 'offline'].map((presence) => `room.presence.${presence}`),
    ...['text', 'code'].map((kind) => `room.kind.${kind}`),
    ...['hintText', 'hintCode'].map((hint) => `room.compose.${hint}`),
    ...['roomCreateTitle', 'roomCreateText', 'roomJoinTitle', 'roomJoinText'].map(
      (key) => `wait.${key}`,
    ),
    ...['close', 'closeConfirm', 'homeLink', 'restore', 'forget'].map((key) => `room.${key}`),
  ];

  for (const key of families) {
    assert.ok(allKeys.has(key), `нет ключа в локалях: ${key}`);
  }
});
