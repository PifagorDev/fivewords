-- SPDX-License-Identifier: AGPL-3.0-only
-- Схема БД v1. Выполнять от администратора MariaDB:
-- у пользователя fivewords_app нет прав DDL.
-- blob — зарезервированное слово MariaDB 11.4, поэтому колонка в обратных кавычках.

CREATE TABLE IF NOT EXISTS secrets (
  address     BINARY(32)      NOT NULL,
  `blob`      VARBINARY(4200) NULL,
  revoke_hash BINARY(32)      NOT NULL,
  created_at  DATETIME        NOT NULL,
  expires_at  DATETIME        NOT NULL,
  read_at     DATETIME        NULL,
  deleted_at  DATETIME        NULL,
  PRIMARY KEY (address),
  KEY idx_expires (expires_at)
) ENGINE=InnoDB;

-- Очистка истёкших записей раз в минуту. Требует event_scheduler=ON.
-- LIMIT не даёт одной транзакции заблокировать таблицу надолго.
CREATE EVENT IF NOT EXISTS secrets_cleanup
  ON SCHEDULE EVERY 1 MINUTE
  DO
    DELETE FROM secrets WHERE expires_at < NOW() LIMIT 5000;
