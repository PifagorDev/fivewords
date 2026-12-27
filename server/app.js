// SPDX-License-Identifier: AGPL-3.0-only

import { STATUS_CODES } from 'node:http';

import Fastify, { LogController } from 'fastify';

import { API_PREFIX, MAX_REQUEST_BODY_BYTES } from '../web/js/protocol.js';
import { DEFAULT_RATE_LIMITS, RateLimiter } from './rate-limit.js';
import { RoomRegistry } from './room-registry.js';
import { registerRoomRoutes } from './routes/rooms.js';
import { registerSecretRoutes } from './routes/secrets.js';
import { registerStaticRoutes } from './static.js';

/**
 * Защитные заголовки, одинаковые для всех ответов приложения (и для ответа
 * на ошибку HTTP-парсера, который пишется в сокет в обход Fastify).
 * Строгая CSP из ТЗ: без inline-стилей и скриптов, WASM разрешён отдельно.
 */
const SECURITY_HEADERS = [
  [
    'Content-Security-Policy',
    "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  ],
  ['Referrer-Policy', 'no-referrer'],
  ['X-Content-Type-Options', 'nosniff'],
  // Дополнительно к CSP: не даём встроить сайт и изолируем browsing context.
  ['X-Frame-Options', 'DENY'],
  ['Cross-Origin-Opener-Policy', 'same-origin'],
  ['Cross-Origin-Resource-Policy', 'same-origin'],
  ['Permissions-Policy', 'camera=(), microphone=(), geolocation=()'],
  ['Strict-Transport-Security', 'max-age=63072000; includeSubDomains'],
];

/**
 * Ставит защитные заголовки на любой ответ, включая ошибки роутера.
 *
 * @param {import('fastify').FastifyReply} reply
 */
function applySecurityHeaders(reply) {
  for (const [name, value] of SECURITY_HEADERS) reply.header(name, value);
}

/**
 * Ответ на ошибку HTTP-парсера Node.js (например, метод TRACK, который парсер
 * не знает, или дубли Content-Length): тот же generic JSON, что и у API, с
 * security-заголовками и Cache-Control: no-store. Штатный обработчик Fastify
 * отвечает здесь своей структурой {error, message, statusCode} без заголовков.
 *
 * @param {Error & { code?: string }} error
 * @param {import('node:stream').Duplex} socket
 */
function handleClientError(error, socket) {
  if (error?.code === 'ECONNRESET' || socket.destroyed) return;

  let status = 400;
  if (error?.code === 'ERR_HTTP_REQUEST_TIMEOUT') status = 408;
  else if (error?.code === 'HPE_HEADER_OVERFLOW') status = 431;

  const body = JSON.stringify({ error: 'invalid_request' });
  const head = [
    `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? 'Bad Request'}`,
    'Content-Type: application/json; charset=utf-8',
    `Content-Length: ${Buffer.byteLength(body)}`,
    'Cache-Control: no-store',
    ...SECURITY_HEADERS.map(([name, value]) => `${name}: ${value}`),
    'Connection: close',
  ];
  if (socket.writable) socket.write(`${head.join('\r\n')}\r\n\r\n${body}`);
  socket.destroy(error);
}

/**
 * API никогда не кэшируется; статика сама ставит свой Cache-Control.
 *
 * @param {import('fastify').FastifyReply} reply
 * @param {unknown} requestUrl
 */
function applyApiNoStore(reply, requestUrl) {
  const pathname = String(requestUrl ?? '').split('?', 1)[0];
  if (pathname === API_PREFIX || pathname.startsWith(`${API_PREFIX}/`)) {
    reply.header('Cache-Control', 'no-store');
  }
}

/**
 * Создаёт экземпляр Fastify без маршрутов API.
 * Маршруты `/api/v1/secrets` появятся на этапе 3; каркас уже задаёт
 * общие для всех ответов ограничения.
 *
 * @param {object} options
 * @param {import('./secret-store.js').SecretStore} options.store - хранилище секретов.
 * @param {Buffer} options.serverSecret - 32 байта для фальшивого блоба.
 * @param {import('./rate-limit.js').RateLimiter} [options.rateLimiter] - лимитер по IP.
 * @param {import('./room-registry.js').RoomRegistry} [options.roomRegistry] - реестр комнат (по умолчанию свой в памяти).
 * @param {boolean|object} [options.logger] - настройки логгера Fastify.
 * @param {boolean|string} [options.trustProxy] - доверять ли заголовкам прокси (true или список подсетей прокси).
 * @param {string} [options.appLang] - язык интерфейса по умолчанию (ru|en).
 * @returns {import('fastify').FastifyInstance}
 */
export function buildApp(options = {}) {
  if (!options.store) throw new Error('buildApp: нужен store');
  if (!Buffer.isBuffer(options.serverSecret)) {
    throw new Error('buildApp: нужен serverSecret 32 байта');
  }

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: MAX_REQUEST_BODY_BYTES,
    // Логи запросов отключены: по умолчанию Fastify пишет IP и URL,
    // а они не должны попадать на диск. logController — новый API Fastify 5.12.
    logController: new LogController({ disableRequestLogging: true }),
    trustProxy: options.trustProxy ?? false,
    // Fastify по умолчанию вырезает лишние поля, а Ajv ещё и приводит типы
    // (coerceTypes: 'array'): ["<строка>"], seq: "1" или true молча проходили
    // схему. Нам нужно отклонять и то и другое: только строка/целое, иначе
    // 400 invalid_request (F-01 black-box проверки).
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
    // Ошибки HTTP-парсера (TRACK, дубли Content-Length, таймаут заголовков) —
    // generic JSON с security-заголовками, как у остальных ошибок.
    clientErrorHandler: handleClientError,
    // Ошибки роутера (слишком длинный :address, битый URL) тоже отдают
    // только машинный код: без эха URL и внутренних кодов Fastify.
    frameworkErrors: (error, request, reply) => {
      const code = error?.code;
      applyApiNoStore(reply, request.url ?? request.raw?.url);
      applySecurityHeaders(reply);
      if (code === 'FST_ERR_MAX_PARAM_LENGTH') {
        return reply.code(414).send({ error: 'invalid_request' });
      }
      if (code === 'FST_ERR_BAD_URL') {
        return reply.code(400).send({ error: 'invalid_request' });
      }
      request.log.error({ code }, 'framework request failed');
      return reply.code(500).send({ error: 'internal' });
    },
  });

  // text/plain Fastify по умолчанию разбирает в строку: JSON-тело всё равно
  // не проходило схему, и клиент получал 400 вместо 415. Убираем парсер —
  // text/plain получает 415 unsupported_media_type, как и любой другой
  // не-JSON тип (F-03 black-box проверки).
  app.removeContentTypeParser('text/plain');

  app.addHook('onSend', async (request, reply, payload) => {
    applyApiNoStore(reply, request.url);
    applySecurityHeaders(reply);
    return payload;
  });

  // Наружу — только машинный код ошибки: без сообщений Ajv, стека и кодов БД.
  // Для 500 в лог пишем только code, без текста ошибки и данных запроса.
  app.setErrorHandler((error, request, reply) => {
    const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
    if (status >= 400 && status < 500) {
      let code = 'invalid_request';
      if (status === 413) code = 'payload_too_large';
      else if (status === 415) code = 'unsupported_media_type';
      return reply.code(status).send({ error: code });
    }
    request.log.error({ code: error?.code }, 'request failed');
    return reply.code(500).send({ error: 'internal' });
  });

  app.setNotFoundHandler((request, reply) => reply.code(404).send({ error: 'not_found' }));

  const rateLimiter = options.rateLimiter ?? new RateLimiter(DEFAULT_RATE_LIMITS);
  // Реестр комнат живёт только в памяти; если его не передали, приложение
  // гасит его ожидающих и таймер чистки на close().
  const ownsRooms = !options.roomRegistry;
  const roomRegistry = options.roomRegistry ?? new RoomRegistry();
  if (ownsRooms) {
    app.addHook('onClose', async () => {
      roomRegistry.destroy();
    });
  }

  app.register(registerSecretRoutes, {
    store: options.store,
    rateLimiter,
    serverSecret: options.serverSecret,
  });
  app.register(registerRoomRoutes, { registry: roomRegistry, rateLimiter });
  registerStaticRoutes(app, { appLang: options.appLang ?? 'ru' });

  return app;
}
