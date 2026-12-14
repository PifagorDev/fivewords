// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Копирует libsodium ESM в web/vendor и патчит импорт на относительный путь.
 * Запускать после обновления libsodium-wrappers-sumo: npm run vendor:build.
 */

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = join(ROOT, 'web', 'vendor');
const WRAPPERS = join(
  ROOT,
  'node_modules',
  'libsodium-wrappers-sumo',
  'dist',
  'modules-sumo-esm',
  'libsodium-wrappers.mjs',
);
const SUMO = join(
  ROOT,
  'node_modules',
  'libsodium-sumo',
  'dist',
  'modules-sumo-esm',
  'libsodium-sumo.mjs',
);

mkdirSync(VENDOR, { recursive: true });

const source = readFileSync(WRAPPERS, 'utf8');
const patched = source.replace('from"libsodium-sumo"', 'from"./libsodium-sumo.mjs"');
if (patched === source) {
  throw new Error('Не найден импорт libsodium-sumo: проверь версию пакета');
}

writeFileSync(join(VENDOR, 'libsodium-wrappers.mjs'), patched, 'utf8');
copyFileSync(SUMO, join(VENDOR, 'libsodium-sumo.mjs'));
copyFileSync(
  join(ROOT, 'node_modules', 'libsodium-wrappers-sumo', 'LICENSE'),
  join(VENDOR, 'LICENSE-libsodium-wrappers-sumo.txt'),
);
copyFileSync(
  join(ROOT, 'node_modules', 'libsodium-sumo', 'LICENSE'),
  join(VENDOR, 'LICENSE-libsodium-sumo.txt'),
);

console.log('web/vendor обновлён: libsodium-wrappers 0.8.4 + libsodium-sumo');
