// SPDX-License-Identifier: AGPL-3.0-only

// Готовит MariaDB для CI: создаёт пользователя приложения и применяет
// deploy/schema.sql и deploy/grants.sql. На боевом сервере эти шаги
// выполняются вручную по docs/SELF_HOST.md; здесь только тестовые значения.

import { readFile } from 'node:fs/promises';

import mysql from 'mysql2/promise';

const host = process.env.DB_HOST ?? '127.0.0.1';
const port = Number(process.env.DB_PORT ?? 3306);
const database = process.env.DB_NAME ?? 'fivewords';
const user = process.env.DB_USER ?? 'fivewords_app';
const password = process.env.DB_PASSWORD ?? '';
const rootPassword = process.env.MARIADB_ROOT_PASSWORD ?? '';

if (password === '' || rootPassword === '') {
  throw new Error('CI: нужны DB_PASSWORD и MARIADB_ROOT_PASSWORD');
}

// deploy/grants.sql написан под фиксированные имена; менять их здесь нельзя.
if (database !== 'fivewords' || user !== 'fivewords_app') {
  throw new Error('CI: deploy/grants.sql рассчитан на fivewords и fivewords_app');
}

const connection = await mysql.createConnection({
  host,
  port,
  user: 'root',
  password: rootPassword,
  multipleStatements: true,
});

try {
  const quotedDatabase = `\`${database.replaceAll('`', '``')}\``;

  await connection.query(
    `CREATE DATABASE IF NOT EXISTS ${quotedDatabase} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  );

  // Тесты в CI подключаются к контейнеру MariaDB через Docker-мост,
  // поэтому нужен пользователь '%', а не только localhost/127.0.0.1.
  for (const hostPart of ['%', '127.0.0.1', 'localhost']) {
    const account = `${connection.escape(user)}@${connection.escape(hostPart)}`;
    const quotedPassword = connection.escape(password);
    await connection.query(`CREATE USER IF NOT EXISTS ${account} IDENTIFIED BY ${quotedPassword}`);
    await connection.query(`ALTER USER ${account} IDENTIFIED BY ${quotedPassword}`);
    await connection.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ${quotedDatabase}.* TO ${account}`,
    );
  }

  // schema.sql не содержит USE: выбираем базу явно, иначе MariaDB
  // отвечает ER_NO_DB_ERROR.
  await connection.query(`USE ${quotedDatabase}`);
  await connection.query(await readFile('deploy/schema.sql', 'utf8'));
  await connection.query(await readFile('deploy/grants.sql', 'utf8'));

  // grants.sql сужает localhost и 127.0.0.1; пользователя '%' сужаем здесь,
  // чтобы тесты не работали с лишними правами на всю базу.
  const percentAccount = `${connection.escape(user)}@${connection.escape('%')}`;
  await connection.query(`REVOKE ALL PRIVILEGES ON ${quotedDatabase}.* FROM ${percentAccount}`);
  await connection.query(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ${quotedDatabase}.\`secrets\` TO ${percentAccount}`,
  );

  console.log('CI: база, пользователь и схема готовы');
} finally {
  await connection.end();
}
