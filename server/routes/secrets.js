// SPDX-License-Identifier: AGPL-3.0-only

import { createHash } from 'node:crypto';

import {
  ADDRESS_BASE64URL_LENGTH,
  ADDRESS_BYTES,
  API_PREFIX,
  BLOB_BYTES,
  TTL_HOURS,
} from '../../web/js/protocol.js';
import { buildFakeBlob } from '../fake-blob.js';
import { AddressConflictError, CapacityError } from '../secret-store.js';

const ADDRESS_PATTERN = `^[A-Za-z0-9_-]{${ADDRESS_BASE64URL_LENGTH}}$`;
const ADDRESS_REGEX = new RegExp(ADDRESS_PATTERN, 'u');
const BASE64_BLOB_REGEX = /^[A-Za-z0-9+/]+={0,2}$/u;
const TOKEN_BYTES = 32;

const createBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['address', 'blob', 'ttl', 'revokeHash'],
  properties: {
    address: { type: 'string', pattern: ADDRESS_PATTERN },
    blob: { type: 'string', pattern: '^[A-Za-z0-9+/]+={0,2}$' },
    ttl: { type: 'string', enum: Object.keys(TTL_HOURS) },
    revokeHash: { type: 'string', pattern: ADDRESS_PATTERN },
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

/**
 * Декодирует base64url ровно ожидаемой длины.
 *
 * @param {unknown} value
 * @param {number} expectedBytes
 * @returns {Buffer|null}
 */
function decodeBase64Url(value, expectedBytes) {
  if (typeof value !== 'string' || !ADDRESS_REGEX.test(value)) return null;
  const buffer = Buffer.from(value, 'base64url');
  if (buffer.length !== expectedBytes) return null;
  // Отклоняем неканонические хвостовые биты: иначе одна и та же запись
  // имела бы несколько разных строковых представлений адреса или токена.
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
 * @param {Buffer} token
 * @returns {Buffer}
 */
function hashToken(token) {
  return createHash('sha256').update(token).digest();
}

/**
 * Списывает попытку из лимитера или отвечает 429.
 *
 * @param {import('../rate-limit.js').RateLimiter} rateLimiter
 * @param {'create'|'open'|'status'|'delete'} kind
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
 * Регистрирует маршруты /api/v1/secrets.
 *
 * @param {import('fastify').FastifyInstance} app
 * @param {{ store: import('../secret-store.js').SecretStore, rateLimiter: import('../rate-limit.js').RateLimiter, serverSecret: Buffer }} options
 */
export function registerSecretRoutes(app, options) {
  const { store, rateLimiter, serverSecret } = options;
  if (!store || !rateLimiter || !Buffer.isBuffer(serverSecret)) {
    throw new Error('registerSecretRoutes: нужны store, rateLimiter и serverSecret');
  }

  app.post(
    `${API_PREFIX}/secrets`,
    { schema: { body: createBodySchema } },
    async (request, reply) => {
      if (!allowRequest(rateLimiter, 'create', request, reply)) return;

      const { address, blob, ttl, revokeHash } = request.body;
      const addressBytes = decodeBase64Url(address, ADDRESS_BYTES);
      const revokeHashBytes = decodeBase64Url(revokeHash, TOKEN_BYTES);
      const blobBytes = decodeBlob(blob);

      if (!addressBytes || !revokeHashBytes || !blobBytes) {
        return reply.code(400).send({ error: 'invalid_request' });
      }

      try {
        const expiresAt = await store.create({
          address: addressBytes,
          blob: blobBytes,
          revokeHash: revokeHashBytes,
          ttlHours: TTL_HOURS[ttl],
        });
        return reply.code(201).send({ expiresAt: expiresAt.toISOString() });
      } catch (error) {
        if (error instanceof AddressConflictError) {
          return reply.code(409).send({ error: 'conflict' });
        }
        if (error instanceof CapacityError) {
          return reply.header('Retry-After', '60').code(503).send({ error: 'capacity' });
        }
        request.log.error({ code: error?.code }, 'secret create failed');
        return reply.code(500).send({ error: 'internal' });
      }
    },
  );

  app.post(`${API_PREFIX}/secrets/:address/open`, async (request, reply) => {
    if (!allowRequest(rateLimiter, 'open', request, reply)) return;

    const rawAddress = request.params.address;
    const addressBytes = decodeBase64Url(rawAddress, ADDRESS_BYTES);

    let blob = null;
    if (addressBytes) {
      try {
        blob = await store.open(addressBytes);
      } catch (error) {
        request.log.error({ code: error?.code }, 'secret open failed');
        return reply.code(500).send({ error: 'internal' });
      }
    }

    // Битая запись не должна отдавать наружу неверный размер.
    if (blob && blob.length !== BLOB_BYTES) blob = null;

    const fakeKey = addressBytes ?? rawAddress;
    return reply
      .code(200)
      .type('application/octet-stream')
      .send(blob ?? buildFakeBlob(serverSecret, fakeKey));
  });

  app.post(
    `${API_PREFIX}/secrets/:address/status`,
    { schema: { body: tokenBodySchema } },
    async (request, reply) => {
      if (!allowRequest(rateLimiter, 'status', request, reply)) return;

      const addressBytes = decodeBase64Url(request.params.address, ADDRESS_BYTES);
      const tokenBytes = decodeBase64Url(request.body.token, TOKEN_BYTES);

      if (!addressBytes || !tokenBytes) {
        return reply.code(200).send({ state: 'gone' });
      }

      try {
        const result = await store.status(addressBytes, hashToken(tokenBytes));
        if (result.expiresAt === undefined) return reply.send({ state: result.state });
        return reply.send({
          state: result.state,
          expiresAt: result.expiresAt.toISOString(),
          serverTime: result.serverTime.toISOString(),
        });
      } catch (error) {
        request.log.error({ code: error?.code }, 'secret status failed');
        return reply.code(500).send({ error: 'internal' });
      }
    },
  );

  app.post(
    `${API_PREFIX}/secrets/:address/delete`,
    { schema: { body: tokenBodySchema } },
    async (request, reply) => {
      if (!allowRequest(rateLimiter, 'delete', request, reply)) return;

      const addressBytes = decodeBase64Url(request.params.address, ADDRESS_BYTES);
      const tokenBytes = decodeBase64Url(request.body.token, TOKEN_BYTES);

      if (addressBytes && tokenBytes) {
        try {
          await store.delete(addressBytes, hashToken(tokenBytes));
        } catch (error) {
          request.log.error({ code: error?.code }, 'secret delete failed');
          return reply.code(500).send({ error: 'internal' });
        }
      }

      return reply.code(204).send();
    },
  );
}
