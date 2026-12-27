// SPDX-License-Identifier: AGPL-3.0-only

import { ipKey } from './client-ip.js';

const MAX_BUCKETS = 50_000;

/**
 * Пределы по умолчанию: записки — создание 10/мин, открытие 30/мин, статус и
 * удаление 60/мин; комнаты — создание 10/мин, вход 30/мин, статус 60/мин,
 * ожидание (long-poll) 120/мин, отправка 30/мин, получение/ack/закрытие 60/мин.
 * Хранится только в памяти процесса, на диск ничего не пишется.
 */
export const DEFAULT_RATE_LIMITS = Object.freeze({
  create: Object.freeze({ capacity: 10, refillPerSecond: 10 / 60 }),
  open: Object.freeze({ capacity: 30, refillPerSecond: 30 / 60 }),
  status: Object.freeze({ capacity: 60, refillPerSecond: 1 }),
  delete: Object.freeze({ capacity: 60, refillPerSecond: 1 }),
  room_create: Object.freeze({ capacity: 10, refillPerSecond: 10 / 60 }),
  room_join: Object.freeze({ capacity: 30, refillPerSecond: 30 / 60 }),
  room_status: Object.freeze({ capacity: 60, refillPerSecond: 1 }),
  room_wait: Object.freeze({ capacity: 120, refillPerSecond: 2 }),
  room_send: Object.freeze({ capacity: 30, refillPerSecond: 30 / 60 }),
  room_fetch: Object.freeze({ capacity: 60, refillPerSecond: 1 }),
  room_ack: Object.freeze({ capacity: 60, refillPerSecond: 1 }),
  room_close: Object.freeze({ capacity: 60, refillPerSecond: 1 }),
});

/**
 * Token bucket по IP и типу запроса. Ключ — IP из Fastify (trustProxy решает,
 * откуда его брать), IPv6-адреса группируются по префиксу /64 (см. ipKey);
 * сами IP нигде не логируются и не сохраняются.
 */
export class RateLimiter {
  #limits;
  #now;
  #buckets = new Map();

  /**
   * @param {typeof DEFAULT_RATE_LIMITS} limits
   * @param {() => number} [now] - часы для тестов.
   */
  constructor(limits = DEFAULT_RATE_LIMITS, now = () => Date.now()) {
    this.#limits = limits;
    this.#now = now;
  }

  /**
   * Проверяет и списывает одну попытку.
   *
   * @param {keyof typeof DEFAULT_RATE_LIMITS} kind
   * @param {string} key - обычно IP клиента.
   * @returns {{ allowed: true } | { allowed: false, retryAfter: number }}
   */
  consume(kind, key) {
    const limit = this.#limits[kind];
    if (!limit) throw new Error(`RateLimiter: неизвестный тип ${kind}`);

    const nowMs = this.#now();
    const bucketKey = `${kind}\0${ipKey(key)}`;
    let bucket = this.#buckets.get(bucketKey);
    if (bucket) {
      // LRU: порядок Map — свежесть обращения, поэтому обращение переносит
      // бакет в конец. prune() удаляет самые давние с начала без сортировки.
      this.#buckets.delete(bucketKey);
    } else {
      bucket = { tokens: limit.capacity, lastMs: nowMs };
    }
    this.#buckets.set(bucketKey, bucket);

    const elapsedSeconds = Math.max(0, (nowMs - bucket.lastMs) / 1000);
    bucket.tokens = Math.min(
      limit.capacity,
      bucket.tokens + elapsedSeconds * limit.refillPerSecond,
    );
    bucket.lastMs = nowMs;

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return { allowed: true };
    }

    const retryAfter = Math.max(1, Math.ceil((1 - bucket.tokens) / limit.refillPerSecond));
    return { allowed: false, retryAfter };
  }

  /**
   * Не даёт карте расти бесконечно при массовых уникальных IP: при переполнении
   * удаляются самые давние по последней активности бакеты (а не первые
   * вставленные), чтобы флуд с чужих адресов не обнулял лимиты активных.
   * Map хранит бакеты в LRU-порядке (consume переносит ключ в конец), поэтому
   * чистка — один проход с начала карты, без полной сортировки 50 000 записей
   * на каждом новом ключе.
   */
  prune() {
    if (this.#buckets.size <= MAX_BUCKETS) return;
    let excess = this.#buckets.size - MAX_BUCKETS;
    for (const key of this.#buckets.keys()) {
      this.#buckets.delete(key);
      excess -= 1;
      if (excess <= 0) break;
    }
  }
}
