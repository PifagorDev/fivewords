// SPDX-License-Identifier: AGPL-3.0-only

import {
  ADDRESS_BASE64URL_LENGTH,
  ADDRESS_BYTES,
  API_PREFIX,
  BLOB_BYTES,
  ROOM_SESSION_TOKEN_BYTES,
} from '../../web/js/protocol.js';
import {
  RoomAuthError,
  RoomCapacityError,
  RoomExistsError,
  RoomIpLimitError,
  RoomNotFoundError,
  RoomTurnError,
  RoomWaitersError,
} from '../room-registry.js';

const ADDRESS_PATTERN = `^[A-Za-z0-9_-]{${ADDRESS_BASE64URL_LENGTH}}$`;
const ADDRESS_REGEX = new RegExp(ADDRESS_PATTERN, 'u');
const BASE64_BLOB_REGEX = /^[A-Za-z0-9+/]+={0,2}$/u;
const HASH_BYTES = 32;

const createBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['address', 'verifierHash'],
  properties: {
    address: { type: 'string', pattern: ADDRESS_PATTERN },
    verifierHash: { type: 'string', pattern: ADDRESS_PATTERN },
  },
};

const proofBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['proof'],
  properties: {
    proof: { type: 'string', pattern: ADDRESS_PATTERN },
  },
};

const tokenBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['token'],
  properties: {
    token: { type: 'string', pattern: ADDRESS_PATTERN },
  },
};

const sendBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['token', 'blob'],
  properties: {
    token: { type: 'string', pattern: ADDRESS_PATTERN },
    blob: { type: 'string', pattern: '^[A-Za-z0-9+/]+={0,2}$' },
  },
};

const ackBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['token', 'seq'],
  properties: {
    token: { type: 'string', pattern: ADDRESS_PATTERN },
    seq: { type: 'integer', minimum: 1, maximum: 4294967295 },
  },
};

/**
 * Декодирует base64url ровно ожидаемой длины (канонические хвостовые биты).
 *
 * @param {unknown} value
 * @param {number} expectedBytes
 * @returns {Buffer|null}
 */
function decodeBase64Url(value, expectedBytes) {
  if (typeof value !== 'string' || !ADDRESS_REGEX.test(value)) return null;
  const buffer = Buffer.from(value, 'base64url');
  if (buffer.length !== expectedBytes) return null;
  return buffer.toString('base64url') === value ? buffer : null;
}

/**
 * Декодирует стандартный base64 и проверяет размер блоба.
 *
 * @param {unknown} value
 * @returns {Buffer|null}
 */
function decodeBlob(value) {
  if (typeof value !== 'string' || !BASE64_BLOB_REGEX.test(value)) return null;
  const buffer = Buffer.from(value, 'base64');
  if (buffer.length !== BLOB_BYTES) return null;
  return buffer.toString('base64') === value ? buffer : null;
}

/**
 * Списывает попытку из лимитера или отвечает 429.
 *
 * @param {import('../rate-limit.js').RateLimiter} rateLimiter
 * @param {keyof typeof import('../rate-limit.js').DEFAULT_RATE_LIMITS} kind
 * @param {import('fastify').FastifyRequest} request
 * @param {import('fastify').FastifyReply} reply
 * @returns {boolean}
 */
function allowRequest(rateLimiter, kind, request, reply) {
  rateLimiter.prune();
  const result = rateLimiter.consume(kind, request.ip);
  if (result.allowed) return true;
  reply.header('Retry-After', String(result.retryAfter)).code(429).send({ error: 'rate_limited' });
  return false;
}

/**
 * Регистрирует маршруты /api/v1/rooms: комната «Диалог».
 * Все ответы без деталей; чужие токены получают обезличенный отказ.
 *
 * @param {import('fastify').FastifyInstance} app
 * @param {{ registry: import('../room-registry.js').RoomRegistry, rateLimiter: import('../rate-limit.js').RateLimiter }} options
 */
export function registerRoomRoutes(app, options) {
  const { registry, rateLimiter } = options;
  if (!registry || !rateLimiter) {
    throw new Error('registerRoomRoutes: нужны registry и rateLimiter');
  }

  app.post(
    `${API_PREFIX}/rooms`,
    { schema: { body: createBodySchema } },
    async (request, reply) => {
      if (!allowRequest(rateLimiter, 'room_create', request, reply)) return;

      const addressBytes = decodeBase64Url(request.body.address, ADDRESS_BYTES);
      const verifierHash = decodeBase64Url(request.body.verifierHash, HASH_BYTES);
      if (!addressBytes || !verifierHash) {
        return reply.code(400).send({ error: 'invalid_request' });
      }

      try {
        const created = registry.create({
          address: addressBytes.toString('base64url'),
          verifierHash,
          ip: request.ip,
        });
        return reply.code(201).send({
          token: created.token.toString('base64url'),
          expiresAt: created.expiresAt.toISOString(),
          serverTime: created.serverTime.toISOString(),
        });
      } catch (error) {
        if (error instanceof RoomExistsError) {
          return reply.code(409).send({ error: 'conflict' });
        }
        if (error instanceof RoomCapacityError) {
          return reply.header('Retry-After', '60').code(503).send({ error: 'capacity' });
        }
        if (error instanceof RoomIpLimitError) {
          return reply.header('Retry-After', '60').code(429).send({ error: 'rate_limited' });
        }
        request.log.error({ code: error?.code }, 'room create failed');
        return reply.code(500).send({ error: 'internal' });
      }
    },
  );

  app.post(
    `${API_PREFIX}/rooms/:address/join`,
    { schema: { body: proofBodySchema } },
    async (request, reply) => {
      if (!allowRequest(rateLimiter, 'room_join', request, reply)) return;

      const addressBytes = decodeBase64Url(request.params.address, ADDRESS_BYTES);
      const proof = decodeBase64Url(request.body.proof, HASH_BYTES);
      if (!addressBytes || !proof) {
        return reply.code(404).send({ error: 'not_found' });
      }

      try {
        const joined = registry.join({ address: addressBytes.toString('base64url'), proof });
        return reply.code(200).send({
          token: joined.token.toString('base64url'),
          role: joined.role,
          snapshot: joined.snapshot,
        });
      } catch (error) {
        if (error instanceof RoomNotFoundError) {
          return reply.code(404).send({ error: 'not_found' });
        }
        request.log.error({ code: error?.code }, 'room join failed');
        return reply.code(500).send({ error: 'internal' });
      }
    },
  );

  app.post(
    `${API_PREFIX}/rooms/:address/status`,
    { schema: { body: tokenBodySchema } },
    async (request, reply) => {
      if (!allowRequest(rateLimiter, 'room_status', request, reply)) return;

      const addressBytes = decodeBase64Url(request.params.address, ADDRESS_BYTES);
      const token = decodeBase64Url(request.body.token, ROOM_SESSION_TOKEN_BYTES);
      if (!addressBytes || !token) return reply.code(200).send({ state: 'gone' });

      const snapshot = registry.status(addressBytes.toString('base64url'), token);
      if (!snapshot) return reply.code(200).send({ state: 'gone' });
      return reply.code(200).send({ snapshot });
    },
  );

  app.post(
    `${API_PREFIX}/rooms/:address/wait`,
    { schema: { body: tokenBodySchema } },
    async (request, reply) => {
      if (!allowRequest(rateLimiter, 'room_wait', request, reply)) return;

      const addressBytes = decodeBase64Url(request.params.address, ADDRESS_BYTES);
      const token = decodeBase64Url(request.body.token, ROOM_SESSION_TOKEN_BYTES);
      if (!addressBytes || !token) return reply.code(200).send({ state: 'gone' });

      let waiter;
      try {
        waiter = registry.wait(addressBytes.toString('base64url'), token, { ip: request.ip });
      } catch (error) {
        if (error instanceof RoomAuthError) return reply.code(200).send({ state: 'gone' });
        if (error instanceof RoomWaitersError) {
          return reply.header('Retry-After', '3').code(429).send({ error: 'rate_limited' });
        }
        request.log.error({ code: error?.code }, 'room wait failed');
        return reply.code(500).send({ error: 'internal' });
      }

      const onClose = () => waiter.cancel();
      reply.raw.once('close', onClose);
      // Соединение могло закрыться ещё до подписки на close (клиент бросил
      // запрос в полёте): тогда событие уже не придёт, и ожидающий провисел бы
      // до таймаута, занимая слот лимитов.
      if (reply.raw.destroyed) waiter.cancel();
      const result = await waiter.promise;
      reply.raw.removeListener('close', onClose);

      if (result.aborted) {
        reply.hijack();
        return;
      }
      if (result.closed) {
        return reply.code(200).send({
          state: 'gone',
          closed: result.closed,
          events: [result.closed === 'closed' ? 'room_closed' : 'room_expired'],
        });
      }
      if (result.timeout) return reply.code(204).send();
      return reply.code(200).send({
        snapshot: result.snapshot,
        events: result.events,
        ...(result.replaced ? { replaced: true } : {}),
      });
    },
  );

  app.post(
    `${API_PREFIX}/rooms/:address/send`,
    { schema: { body: sendBodySchema } },
    async (request, reply) => {
      if (!allowRequest(rateLimiter, 'room_send', request, reply)) return;

      const addressBytes = decodeBase64Url(request.params.address, ADDRESS_BYTES);
      const token = decodeBase64Url(request.body.token, ROOM_SESSION_TOKEN_BYTES);
      const blob = decodeBlob(request.body.blob);
      if (!addressBytes || !token) return reply.code(404).send({ error: 'not_found' });
      if (!blob) return reply.code(400).send({ error: 'invalid_request' });

      try {
        const sent = registry.send(addressBytes.toString('base64url'), token, blob);
        return reply.code(201).send({
          seq: sent.seq,
          serverTime: sent.serverTime.toISOString(),
        });
      } catch (error) {
        if (error instanceof RoomAuthError) {
          return reply.code(404).send({ error: 'not_found' });
        }
        if (error instanceof RoomTurnError) {
          return reply.code(409).send({ error: 'conflict' });
        }
        request.log.error({ code: error?.code }, 'room send failed');
        return reply.code(500).send({ error: 'internal' });
      }
    },
  );

  app.post(
    `${API_PREFIX}/rooms/:address/fetch`,
    { schema: { body: tokenBodySchema } },
    async (request, reply) => {
      if (!allowRequest(rateLimiter, 'room_fetch', request, reply)) return;

      const addressBytes = decodeBase64Url(request.params.address, ADDRESS_BYTES);
      const token = decodeBase64Url(request.body.token, ROOM_SESSION_TOKEN_BYTES);
      if (!addressBytes || !token) return reply.code(204).send();

      let blob;
      try {
        blob = registry.fetch(addressBytes.toString('base64url'), token);
      } catch (error) {
        request.log.error({ code: error?.code }, 'room fetch failed');
        return reply.code(500).send({ error: 'internal' });
      }
      if (!blob) return reply.code(204).send();
      return reply.code(200).type('application/octet-stream').send(blob);
    },
  );

  app.post(
    `${API_PREFIX}/rooms/:address/ack`,
    { schema: { body: ackBodySchema } },
    async (request, reply) => {
      if (!allowRequest(rateLimiter, 'room_ack', request, reply)) return;

      const addressBytes = decodeBase64Url(request.params.address, ADDRESS_BYTES);
      const token = decodeBase64Url(request.body.token, ROOM_SESSION_TOKEN_BYTES);
      if (addressBytes && token) {
        try {
          registry.ack(addressBytes.toString('base64url'), token, request.body.seq);
        } catch (error) {
          request.log.error({ code: error?.code }, 'room ack failed');
          return reply.code(500).send({ error: 'internal' });
        }
      }
      return reply.code(204).send();
    },
  );

  app.post(
    `${API_PREFIX}/rooms/:address/close`,
    { schema: { body: tokenBodySchema } },
    async (request, reply) => {
      if (!allowRequest(rateLimiter, 'room_close', request, reply)) return;

      const addressBytes = decodeBase64Url(request.params.address, ADDRESS_BYTES);
      const token = decodeBase64Url(request.body.token, ROOM_SESSION_TOKEN_BYTES);
      if (addressBytes && token) {
        try {
          registry.close(addressBytes.toString('base64url'), token);
        } catch (error) {
          request.log.error({ code: error?.code }, 'room close failed');
          return reply.code(500).send({ error: 'internal' });
        }
      }
      return reply.code(204).send();
    },
  );
}
