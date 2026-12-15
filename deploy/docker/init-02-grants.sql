-- SPDX-License-Identifier: AGPL-3.0-only
-- Docker: пользователь приложения создаётся образом MariaDB с хостом '%'
-- (контейнер app подключается по внутренней сети compose), поэтому
-- deploy/grants.sql (localhost/127.0.0.1) здесь не подходит.
-- Сужаем права до SELECT/INSERT/UPDATE/DELETE только на таблице secrets.

REVOKE ALL PRIVILEGES ON `fivewords`.* FROM 'fivewords_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON `fivewords`.`secrets` TO 'fivewords_app'@'%';
FLUSH PRIVILEGES;
