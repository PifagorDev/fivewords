// SPDX-License-Identifier: AGPL-3.0-only

import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db.js';
import { DEFAULT_RATE_LIMITS, RateLimiter } from './rate-limit.js';
import { RoomRegistry } from './room-registry.js';
import { SecretStore } from './secret-store.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENV_PATH = join(REPO_ROOT, '.env');

// .env не обязателен для тестов, но сервер без него не стартует:
// loadConfig упадёт с понятным сообщением о DB_PASSWORD/SERVER_SECRET.
if (existsSync(ENV_PATH)) process.loadEnvFile(ENV_PATH);

let config;
try {
  config = loadConfig();
} catch (error) {
  process.stderr.write(`Конфигурация: ${error.message}\n`);
  process.exit(1);
}

const pool = createPool(config.db);
try {
  await pool.query('SELECT 1');
} catch {
  process.stderr.write('Не удалось подключиться к MariaDB: проверь .env и службу MariaDB.\n');
  await pool.end();
  process.exit(1);
}

const store = new SecretStore(pool, { maxSecrets: config.maxSecrets });
const roomRegistry = new RoomRegistry({
  maxRooms: config.maxRooms,
  maxWaiters: config.maxRoomWaiters,
});
const app = buildApp({
  logger: { level: 'info' },
  trustProxy: config.trustProxy,
  appLang: config.appLang,
  store,
  roomRegistry,
  rateLimiter: new RateLimiter(DEFAULT_RATE_LIMITS),
  serverSecret: config.serverSecret,
});

try {
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  app.log.error(error);
  await pool.end();
  process.exit(1);
}

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  // Сначала завершаем long-poll ожидания комнат, чтобы app.close() не ждал 25 с.
  roomRegistry.destroy();
  await app.close();
  await pool.end();
}

process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});
