// SPDX-License-Identifier: AGPL-3.0-only

import { timingSafeEqual } from 'node:crypto';

/** Адрес уже занят живым или непрочитанным сообщением. */
export class AddressConflictError extends Error {
  constructor() {
    super('address_conflict');
    this.name = 'AddressConflictError';
  }
}

/** Достигнут глобальный предел живых записей. */
export class CapacityError extends Error {
  constructor() {
    super('capacity_exceeded');
    this.name = 'CapacityError';
  }
}

/**
 * Сравнивает два буфера за постоянное время. Длины и типы проверяются
 * заранее: timingSafeEqual требует одинаковую длину.
 *
 * @param {Buffer|unknown} left
 * @param {Buffer|unknown} right
 * @returns {boolean}
 */
function safeEqual(left, right) {
  if (!Buffer.isBuffer(left) || !Buffer.isBuffer(right) || left.length !== right.length) {
    return false;
  }
  return timingSafeEqual(left, right);
}

/**
 * Хранилище секретов поверх MariaDB. Вся работа с блобом и токеном — здесь,
 * маршруты не знают деталей SQL. Чтение одноразовое: SELECT ... FOR UPDATE,
 * запись read_at и обнуление blob в одной транзакции.
 */
export class SecretStore {
  #pool;
  #maxSecrets;

  /**
   * @param {import('mysql2/promise').Pool} pool
   * @param {{ maxSecrets: number }} options
   */
  constructor(pool, { maxSecrets }) {
    this.#pool = pool;
    this.#maxSecrets = maxSecrets;
  }

  /**
   * Создаёт запись. Дубликат адреса — AddressConflictError, предел — CapacityError.
   *
   * @param {{ address: Buffer, blob: Buffer, revokeHash: Buffer, ttlHours: number }} secret
   * @returns {Promise<Date>} expiresAt по времени базы.
   */
  async create({ address, blob, revokeHash, ttlHours }) {
    // COUNT и INSERT не в одной транзакции: при массовых параллельных create
    // мягкий предел MAX_SECRETS может быть превышен на число одновременных
    // запросов. Это защита ёмкости, а не граница безопасности; поток
    // ограничивают per-IP rate limit и размер VPS.
    const [countRows] = await this.#pool.query(
      'SELECT COUNT(*) AS live FROM secrets WHERE expires_at > NOW()',
    );
    if (Number(countRows[0].live) >= this.#maxSecrets) {
      throw new CapacityError();
    }

    try {
      // Только INSERT: REPLACE и ON DUPLICATE KEY UPDATE нарушили бы
      // гарантию уникальности слов и позволили бы подменить чужой блоб.
      await this.#pool.execute(
        `INSERT INTO secrets (address, \`blob\`, revoke_hash, created_at, expires_at)
         VALUES (?, ?, ?, NOW(), DATE_ADD(NOW(), INTERVAL ? HOUR))`,
        [address, blob, revokeHash, ttlHours],
      );
    } catch (error) {
      if (error?.code === 'ER_DUP_ENTRY') throw new AddressConflictError();
      throw error;
    }

    const [rows] = await this.#pool.execute('SELECT expires_at FROM secrets WHERE address = ?', [
      address,
    ]);
    return rows[0].expires_at;
  }

  /**
   * Отдаёт настоящий блоб ровно один раз. Если записи нет, она прочитана,
   * удалена или истекла — возвращает null; решение о фальшивке принимает маршрут.
   *
   * @param {Buffer} address
   * @returns {Promise<Buffer|null>}
   */
  async open(address) {
    const connection = await this.#pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        `SELECT \`blob\`, read_at, deleted_at, (expires_at <= NOW()) AS expired
         FROM secrets WHERE address = ? FOR UPDATE`,
        [address],
      );

      if (rows.length === 0) {
        await connection.commit();
        return null;
      }

      const row = rows[0];
      const isAlive =
        row.blob !== null &&
        row.read_at === null &&
        row.deleted_at === null &&
        !Number(row.expired);

      if (!isAlive) {
        await connection.commit();
        return null;
      }

      await connection.execute(
        'UPDATE secrets SET read_at = NOW(), `blob` = NULL WHERE address = ?',
        [address],
      );
      await connection.commit();
      return Buffer.from(row.blob);
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  /**
   * Возвращает состояние для отправителя. При неверном токене — только gone,
   * без expiresAt и serverTime: иначе можно узнать, существует ли сообщение.
   *
   * @param {Buffer} address
   * @param {Buffer} tokenHash - SHA-256 от 32 байт токена.
   * @returns {Promise<{ state: 'waiting'|'read'|'gone', expiresAt?: Date, serverTime?: Date }>}
   */
  async status(address, tokenHash) {
    const [rows] = await this.#pool.execute(
      `SELECT revoke_hash, read_at, deleted_at, expires_at, NOW() AS server_time,
              (expires_at <= NOW()) AS expired
       FROM secrets WHERE address = ?`,
      [address],
    );

    if (rows.length === 0) return { state: 'gone' };

    const row = rows[0];
    if (!safeEqual(row.revoke_hash, tokenHash)) return { state: 'gone' };

    // Если сообщение прочитано и срок истёк — показываем «Прочитано»:
    // отправитель должен узнать о факте чтения, а не только о сроке.
    let state = 'waiting';
    if (row.read_at !== null) state = 'read';
    else if (row.deleted_at !== null || Number(row.expired) === 1) state = 'gone';

    return { state, expiresAt: row.expires_at, serverTime: row.server_time };
  }

  /**
   * Удаление отправителем. Строка остаётся надгробием до expires_at,
   * блоб обнуляется. Неверный токен ничего не меняет; ответ всегда 204.
   *
   * @param {Buffer} address
   * @param {Buffer} tokenHash
   * @returns {Promise<void>}
   */
  async delete(address, tokenHash) {
    const connection = await this.#pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        'SELECT revoke_hash FROM secrets WHERE address = ? FOR UPDATE',
        [address],
      );

      if (rows.length > 0 && safeEqual(rows[0].revoke_hash, tokenHash)) {
        await connection.execute(
          'UPDATE secrets SET `blob` = NULL, deleted_at = COALESCE(deleted_at, NOW()) WHERE address = ?',
          [address],
        );
      }

      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
}
