// SPDX-License-Identifier: AGPL-3.0-only

const MAX_BUCKETS = 50_000;

/**
 * Пределы по умолчанию: создание 10/мин, открытие 30/мин, статус и удаление
 * 60/мин. Хранится только в памяти процесса, на диск ничего не пишется.
 */
export const DEFAULT_RATE_LIMITS = Object.freeze({
  create: Object.freeze({ capacity: 10, refillPerSecond: 10 / 60 }),
  open: Object.freeze({ capacity: 30, refillPerSecond: 30 / 60 }),
  status: Object.freeze({ capacity: 60, refillPerSecond: 1 }),
  delete: Object.freeze({ capacity: 60, refillPerSecond: 1 }),
});

/**
 * Token bucket по IP и типу запроса. Ключ — IP из Fastify (trustProxy решает,
 * откуда его брать); сами IP нигде не логируются и не сохраняются.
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
   * @param {'create'|'open'|'status'|'delete'} kind
   * @param {string} key - обычно IP клиента.
   * @returns {{ allowed: true } | { allowed: false, retryAfter: number }}
   */
  consume(kind, key) {
    const limit = this.#limits[kind];
    if (!limit) throw new Error(`RateLimiter: неизвестный тип ${kind}`);

    const nowMs = this.#now();
    const bucketKey = `${kind}\0${key}`;
    let bucket = this.#buckets.get(bucketKey);
    if (!bucket) {
      bucket = { tokens: limit.capacity, lastMs: nowMs };
      this.#buckets.set(bucketKey, bucket);
    }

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

  /** Не даёт карте расти бесконечно при массовых уникальных IP. */
  prune() {
    if (this.#buckets.size <= MAX_BUCKETS) return;
    const excess = this.#buckets.size - MAX_BUCKETS;
    let removed = 0;
    for (const key of this.#buckets.keys()) {
      this.#buckets.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}
