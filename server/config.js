// SPDX-License-Identifier: AGPL-3.0-only

import { isIP } from 'node:net';

import {
  MAX_LIVE_SECRETS_DEFAULT,
  MAX_ROOMS_DEFAULT,
  MAX_ROOM_WAITERS_DEFAULT,
} from '../web/js/protocol.js';

// Имена диапазонов, которые понимает @fastify/proxy-addr.
const TRUST_PROXY_RANGES = Object.freeze(['loopback', 'linklocal', 'uniquelocal']);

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
  // Только цифры: parseInt принял бы «3000abc» за 3000, и опечатка в env
  // молча расходилась бы с ожиданием.
  if (!/^\d+$/u.test(raw)) {
    throw new Error(`${name}: ожидается целое число от ${min} до ${max}`);
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name}: ожидается целое число от ${min} до ${max}`);
  }
  return value;
}

/**
 * Читает TRUST_PROXY: false — напрямую (заголовкам прокси не верим); true —
 * доверять всем хопам (только если все прокси под вашим контролем); иначе —
 * список доверенных подсетей прокси через запятую: имена диапазонов
 * loopback / linklocal / uniquelocal или IP/CIDR (например, loopback для
 * nginx на хосте, uniquelocal для Docker). Fastify доверяет X-Forwarded-For
 * только если непосредственный пир входит в список, и берёт правый адрес
 * цепочки — подставленный клиентом адрес слева не действует.
 *
 * @param {NodeJS.ProcessEnv} env
 * @returns {boolean|string}
 */
function readTrustProxy(env) {
  const raw = env.TRUST_PROXY;
  if (raw === undefined || raw === '') return false;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  const tokens = raw.split(',').map((token) => token.trim());
  if (tokens.some((token) => token === '')) {
    throw new Error('TRUST_PROXY: пустой элемент в списке подсетей');
  }
  for (const token of tokens) {
    if (TRUST_PROXY_RANGES.includes(token)) continue;
    const slash = token.indexOf('/');
    const address = slash >= 0 ? token.slice(0, slash) : token;
    const family = isIP(address);
    if (family === 0) {
      throw new Error(
        'TRUST_PROXY: ожидается false, true или список подсетей (loopback, uniquelocal, IP или CIDR через запятую)',
      );
    }
    if (slash >= 0) {
      const prefix = token.slice(slash + 1);
      const max = family === 4 ? 32 : 128;
      if (!/^\d{1,3}$/u.test(prefix) || Number(prefix) < 1 || Number(prefix) > max) {
        throw new Error('TRUST_PROXY: неверная длина префикса подсети');
      }
    }
  }
  return tokens.join(',');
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
 *   trustProxy: boolean|string,
 *   maxSecrets: number,
 *   maxRooms: number,
 *   maxRoomWaiters: number,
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
    trustProxy: readTrustProxy(env),
    maxSecrets: readInteger(env, 'MAX_SECRETS', MAX_LIVE_SECRETS_DEFAULT, 1, 10_000_000),
    // Комнаты живут только в памяти: MAX_ROOMS ограничивает их число (503 при пределе).
    maxRooms: readInteger(env, 'MAX_ROOMS', MAX_ROOMS_DEFAULT, 1, 100_000),
    // Общий предел одновременных long-poll ожиданий (сверх него — 429).
    maxRoomWaiters: readInteger(env, 'MAX_ROOM_WAITERS', MAX_ROOM_WAITERS_DEFAULT, 1, 100_000),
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
