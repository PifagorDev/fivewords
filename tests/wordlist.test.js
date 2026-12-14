// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { WORDLIST_SIZE } from '../web/js/protocol.js';
import { countClosePairs, loadBlocklist, readLines } from '../words/scripts/wordlist-core.mjs';
import { buildWordPattern, WORDLISTS } from '../words/scripts/wordlists.mjs';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

for (const config of Object.values(WORDLISTS)) {
  const words = readLines(join(REPO_ROOT, config.wordsPath));
  const blocklist = loadBlocklist(join(REPO_ROOT, config.blocklistPath));
  const wordPattern = buildWordPattern(config.alphabet);

  test(`${config.code}: список содержит ровно 7776 уникальных слов`, () => {
    assert.equal(words.length, WORDLIST_SIZE);
    assert.equal(new Set(words).size, words.length);
  });

  test(`${config.code}: слова состоят из букв алфавита языка и подходят по длине`, () => {
    for (const word of words) {
      assert.match(word, wordPattern, `недопустимое слово: ${word}`);
    }
  });

  test(`${config.code}: в списке нет слов из блоклиста`, () => {
    const hits = words.filter((word) => blocklist.has(word));
    assert.deepEqual(hits, []);
  });

  test(`${config.code}: между словами нет пар на расстоянии Левенштейна 1`, () => {
    assert.equal(countClosePairs(words, config.alphabet), 0);
  });
}
