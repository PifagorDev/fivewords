// SPDX-License-Identifier: AGPL-3.0-only

import Fastify, { LogController } from 'fastify';

import { API_PREFIX, MAX_REQUEST_BODY_BYTES } from '../web/js/protocol.js';
import { DEFAULT_RATE_LIMITS, RateLimiter } from './rate-limit.js';
import { registerSecretRoutes } from './routes/secrets.js';
import { registerStaticRoutes } from './static.js';

/**
 * Ставит защитные заголовки на любой ответ, включая ошибки роутера.
 *
 * @param {import('fastify').FastifyReply} reply
 */
function applySecurityHeaders(reply) {
  // Строгая CSP из ТЗ: без inline-стилей и скриптов, WASM разрешён отдельно.
  reply.header(
    'Content-Security-Policy',
    "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  );
  reply.header('Referrer-Policy', 'no-referrer');
  reply.header('X-Content-Type-Options', 'nosniff');
  // Дополнительно к CSP: не даём встроить сайт и изолируем browsing context.
  reply.header('X-Frame-Options', 'DENY');
  reply.header('Cross-Origin-Opener-Policy', 'same-origin');
  reply.header('Cross-Origin-Resource-Policy', 'same-origin');
  reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  reply.header('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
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
 * @param {boolean|object} [options.logger] - настройки логгера Fastify.
 * @param {boolean} [options.trustProxy] - доверять ли заголовкам прокси.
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
    // Fastify по умолчанию вырезает лишние поля; нам нужно их отклонять,
    // иначе клиент может незаметно прислать что-то ещё.
    ajv: { customOptions: { removeAdditional: false } },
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

  app.register(registerSecretRoutes, {
    store: options.store,
    rateLimiter: options.rateLimiter ?? new RateLimiter(DEFAULT_RATE_LIMITS),
    serverSecret: options.serverSecret,
  });
  registerStaticRoutes(app, { appLang: options.appLang ?? 'ru' });

  return app;
}
