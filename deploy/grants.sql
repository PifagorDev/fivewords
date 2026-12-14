-- SPDX-License-Identifier: AGPL-3.0-only
-- Сужает права приложения с sunduk.* до sunduk.secrets.
-- Выполнять от администратора MariaDB после schema.sql.

REVOKE ALL PRIVILEGES ON sunduk.* FROM 'sunduk_app'@'localhost';
REVOKE ALL PRIVILEGES ON sunduk.* FROM 'sunduk_app'@'127.0.0.1';

GRANT SELECT, INSERT, UPDATE, DELETE ON sunduk.secrets TO 'sunduk_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON sunduk.secrets TO 'sunduk_app'@'127.0.0.1';

FLUSH PRIVILEGES;
