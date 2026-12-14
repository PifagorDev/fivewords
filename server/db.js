// SPDX-License-Identifier: AGPL-3.0-only

import mysql from 'mysql2/promise';

/**
 * Создаёт пул соединений MariaDB. Никаких запросов в лог не пишем:
 * тела, адреса и токены не должны попадать на диск.
 *
 * @param {object} dbConfig
 * @param {string} dbConfig.host
 * @param {number} dbConfig.port
 * @param {string} dbConfig.database
 * @param {string} dbConfig.user
 * @param {string} dbConfig.password
 * @param {number} dbConfig.connectionLimit
 * @returns {import('mysql2/promise').Pool}
 */
export function createPool(dbConfig) {
  return mysql.createPool({
    host: dbConfig.host,
    port: dbConfig.port,
    database: dbConfig.database,
    user: dbConfig.user,
    password: dbConfig.password,
    connectionLimit: dbConfig.connectionLimit,
    waitForConnections: true,
    queueLimit: 0,
    charset: 'utf8mb4',
  });
}
