-- SPDX-License-Identifier: AGPL-3.0-only
-- Сужает права приложения с fivewords.* до fivewords.secrets.
-- Выполнять от администратора MariaDB после schema.sql.

REVOKE ALL PRIVILEGES ON fivewords.* FROM 'fivewords_app'@'localhost';
REVOKE ALL PRIVILEGES ON fivewords.* FROM 'fivewords_app'@'127.0.0.1';

GRANT SELECT, INSERT, UPDATE, DELETE ON fivewords.secrets TO 'fivewords_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON fivewords.secrets TO 'fivewords_app'@'127.0.0.1';

FLUSH PRIVILEGES;
