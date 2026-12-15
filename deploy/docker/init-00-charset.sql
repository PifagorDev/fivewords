-- SPDX-License-Identifier: AGPL-3.0-only
-- Docker: база fivewords создаётся образом MariaDB (MARIADB_DATABASE);
-- явно фиксируем кодировку до применения deploy/schema.sql.

ALTER DATABASE `fivewords` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
