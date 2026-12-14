// SPDX-License-Identifier: AGPL-3.0-only

import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadConfig } from '../server/config.js';
import { createPool } from '../server/db.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENV_PATH = join(ROOT, '.env');

// Тесты читают тот же .env, что и сервер, но никогда не печатают его значения.
if (existsSync(ENV_PATH)) process.loadEnvFile(ENV_PATH);

let config = null;
try {
  config = loadConfig();
} catch {
  config = null;
}

/** false — тесты выполняются; строка — причина пропуска. */
export const skipReason = config ? false : 'нет .env с DB_PASSWORD и SERVER_SECRET';

/**
 * @returns {ReturnType<typeof loadConfig>}
 */
export function getConfig() {
  if (!config) throw new Error('интеграционные тесты без конфигурации');
  return config;
}

/**
 * Выполняет колбэк с пулом и всегда закрывает его.
 *
 * @template T
 * @param {(pool: import('mysql2/promise').Pool) => Promise<T>} callback
 * @returns {Promise<T>}
 */
export async function withPool(callback) {
  const pool = createPool(getConfig().db);
  try {
    return await callback(pool);
  } finally {
    await pool.end();
  }
}

/**
 * Проверяет, что схема применена; иначе тест падает с понятной ошибкой.
 *
 * @param {import('mysql2/promise').Pool} pool
 * @returns {Promise<void>}
 */
export async function ensureSchema(pool) {
  await pool.query('SELECT 1 FROM secrets LIMIT 1');
}
