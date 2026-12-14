// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { detectPhraseScript, detectWordScript, normalizeWord } from '../web/js/word-script.js';

test('normalizeWord приводит регистр и заменяет ё', () => {
  assert.equal(normalizeWord('  Ёлка '), 'елка');
  assert.equal(normalizeWord('Secret'), 'secret');
  assert.equal(normalizeWord(''), '');
});

test('detectWordScript различает кириллицу и латиницу', () => {
  assert.equal(detectWordScript('пора'), 'ru');
  assert.equal(detectWordScript('ЁЖИК'), 'ru');
  assert.equal(detectWordScript('peace'), 'en');
  assert.equal(detectWordScript('WORD'), 'en');
  assert.equal(detectWordScript(''), null);
});

test('detectWordScript отвергает смешанные и посторонние символы', () => {
  assert.equal(detectWordScript('pора'), 'invalid');
  assert.equal(detectWordScript('word1'), 'invalid');
  assert.equal(detectWordScript('при-вет'), 'invalid');
});

test('detectPhraseScript требует один алфавит на всю фразу', () => {
  assert.equal(detectPhraseScript(['дом', 'свет', 'окно']), 'ru');
  assert.equal(detectPhraseScript(['house', 'light', 'window']), 'en');
  assert.equal(detectPhraseScript(['дом', 'light']), 'mixed');
  assert.equal(detectPhraseScript(['дом', 'word1']), 'invalid');
  assert.equal(detectPhraseScript(['', '']), null);
});
