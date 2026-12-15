// SPDX-License-Identifier: AGPL-3.0-only

import { MAX_LIVE_SECRETS_DEFAULT } from '../web/js/protocol.js';

const PLACEHOLDER = 'change-me';
// Язык интерфейса по умолчанию (APP_LANG): ru или en. Клиент использует его
// только для браузеров с неподдерживаемым языком; список слов определяет по алфавиту.
const APP_LANGS = Object.freeze(['ru', 'en']);
const SERVER_SECRET_BYTES = 32;
// 32 байта в base64url без паддинга — ровно 43 символа.
const SERVER_SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/u;

/**
 * Читает целое число из env.
 *
 * @param {NodeJS.ProcessEnv} env
 * @param {string} name
 * @param {number} fallback
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function readInteger(env, name, fallback, min, max) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name}: ожидается целое число от ${min} до ${max}`);
  }
  return value;
}

/**
 * Читает boolean из env: допустимы только true и false.
 *
 * @param {NodeJS.ProcessEnv} env
 * @param {string} name
 * @param {boolean} fallback
 * @returns {boolean}
 */
function readBoolean(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new Error(`${name}: ожидается true или false`);
}

/**
 * Загружает и проверяет конфигурацию приложения.
 * Приложение не должно стартовать с пустым паролем БД или слабым
 * SERVER_SECRET: лучше упасть сразу, чем отдать наружу неверные данные.
 *
 * @param {NodeJS.ProcessEnv} [env] - обычно process.env.
 * @returns {Readonly<{
 *   host: string,
 *   port: number,
 *   appLang: string,
 *   trustProxy: boolean,
 *   maxSecrets: number,
 *   serverSecret: Buffer,
 *   db: { host: string, port: number, database: string, user: string, password: string, connectionLimit: number }
 * }>}
 */
export function loadConfig(env = process.env) {
  const appLang = env.APP_LANG ?? 'en';
  if (!APP_LANGS.includes(appLang)) {
    throw new Error('APP_LANG: ожидается ru или en');
  }

  const dbPassword = env.DB_PASSWORD ?? '';
  if (dbPassword === '' || dbPassword === PLACEHOLDER) {
    throw new Error('DB_PASSWORD не задан: заполни .env');
  }

  const serverSecretRaw = env.SERVER_SECRET ?? '';
  const serverSecret = Buffer.from(serverSecretRaw, 'base64url');
  if (
    serverSecretRaw === PLACEHOLDER ||
    !SERVER_SECRET_PATTERN.test(serverSecretRaw) ||
    serverSecret.length !== SERVER_SECRET_BYTES
  ) {
    throw new Error('SERVER_SECRET: нужны 32 случайных байта в base64url (43 символа)');
  }

  return Object.freeze({
    host: env.HOST ?? '127.0.0.1',
    port: readInteger(env, 'PORT', 3000, 1, 65535),
    appLang,
    trustProxy: readBoolean(env, 'TRUST_PROXY', false),
    maxSecrets: readInteger(env, 'MAX_SECRETS', MAX_LIVE_SECRETS_DEFAULT, 1, 10_000_000),
    serverSecret,
    db: {
      host: env.DB_HOST ?? '127.0.0.1',
      port: readInteger(env, 'DB_PORT', 3306, 1, 65535),
      database: env.DB_NAME ?? 'fivewords',
      user: env.DB_USER ?? 'fivewords_app',
      password: dbPassword,
      connectionLimit: readInteger(env, 'DB_POOL_SIZE', 10, 1, 100),
    },
  });
}
