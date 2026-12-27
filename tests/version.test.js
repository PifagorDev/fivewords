// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));

test('чип версии в футере совпадает с package.json', () => {
  for (const file of ['web/index.html', 'web/about.html']) {
    const html = readFileSync(join(REPO_ROOT, file), 'utf8');
    const tag = /<a\b[^>]*\bdata-version\b[^>]*>/u.exec(html);
    assert.ok(tag, `${file}: нет чипа версии (data-version)`);

    const after = html.slice(tag.index + tag[0].length);
    const closeIndex = after.indexOf('</a');
    assert.ok(closeIndex >= 0, `${file}: чип версии не закрыт`);
    const text = after.slice(0, closeIndex).trim();
    assert.equal(text, `v${pkg.version}`, `${file}: текст чипа версии`);

    const href = /href="([^"]+)"/u.exec(tag[0])?.[1] ?? '';
    assert.ok(
      href.endsWith(`/releases/tag/v${pkg.version}`),
      `${file}: ссылка чипа должна вести на Release v${pkg.version}`,
    );
  }
});
