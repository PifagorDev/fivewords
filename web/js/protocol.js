// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Константы протокола v1 — единый источник истины для браузера и сервера.
 * Менять значения нельзя без смены версии протокола: уже отправленные
 * сообщения должны оставаться читаемыми.
 */

/** Версия протокола; первый байт рамки и блоба. */
export const PROTOCOL_VERSION = 1;

/** Версия рамки открытого текста и блоба (для v1 совпадает с PROTOCOL_VERSION). */
export const BLOB_VERSION = 0x01;

/** Длина адреса в байтах (в базе BINARY(32)). */
export const ADDRESS_BYTES = 32;

/** Длина адреса в base64url без паддинга: 32 байта → 43 символа. */
export const ADDRESS_BASE64URL_LENGTH = 43;

/** Максимальный размер открытого текста в UTF-8. */
export const TEXT_MAX_BYTES = 4000;

/** Размер рамки открытого текста: версия + длина + текст + нули до 4096. */
export const TEXT_FRAME_BYTES = 4096;

/** Длина nonce XChaCha20-Poly1305. */
export const NONCE_BYTES = 24;

/** Длина тега Poly1305. */
export const AEAD_TAG_BYTES = 16;

/** Итоговый размер блоба: 1 + 24 + 4096 + 16 = 4137 байт, всегда. */
export const BLOB_BYTES = 4137;

/** Токен отзыва: 32 случайных байта; сервер хранит только SHA-256. */
export const REVOKE_TOKEN_BYTES = 32;

// Соль публичная и общая: получатель знает только слова, поэтому защиту
// от перебора даёт цена Argon2id и размер словарного пространства.
/** Строка, из которой выводится FIXED_SALT (первые 16 байт SHA-256). */
export const SALT_STRING = 'secret-chest/v1/salt';

/** Длина FIXED_SALT. */
export const SALT_BYTES = 16;

/** Контекст crypto_kdf_derive_from_key. */
export const KDF_CONTEXT = 'SCHEST01';

/** Идентификатор подключения адреса. */
export const KDF_SUBKEY_ADDRESS = 1;

/** Идентификатор подключения ключа шифрования. */
export const KDF_SUBKEY_KEY = 2;

/** Дополнительные данные AEAD: подпись протокола плюс 32 байта адреса. */
export const AD_STRING = 'SCHEST1';

// Параметры Argon2id v1 зафиксированы после замеров 04.12.2026:
// самый слабый поддерживаемый телефон укладывается примерно в секунду.
/** Число проходов Argon2id. */
export const ARGON2ID_OPS_LIMIT = 3;

/** Память Argon2id в байтах: 64 МиБ. */
export const ARGON2ID_MEM_LIMIT_BYTES = 64 * 1024 * 1024;

/** Слова-пароль: пять слов из списка 7776 (около 64,6 бита). */
export const WORDS_COUNT = 5;

/** Размер списка слов; менять только вместе со списком в words/. */
export const WORDLIST_SIZE = 7776;

/** Минимальная длина слова в списке. */
export const WORD_MIN_LENGTH = 4;

/** Максимальная длина слова в списке. */
export const WORD_MAX_LENGTH = 9;

// 7776 * 8 = 62208: малые значения uint16 распределены равномерно,
// остальные отбрасываются, чтобы не было смещения modulo.
/** Верхняя граница отбраковки случайных значений uint16. */
export const WORD_RANDOM_LIMIT = 62208;

/** Срок жизни сообщения в часах для строкового TTL API. */
export const TTL_HOURS = Object.freeze({
  '1h': 1,
  '24h': 24,
  '7d': 24 * 7,
});

/** Срок жизни по умолчанию — 24 часа. */
export const DEFAULT_TTL = '24h';

/** Базовый путь API. */
export const API_PREFIX = '/api/v1';

/** Общий предел тела запроса: 8 КБ. */
export const MAX_REQUEST_BODY_BYTES = 8 * 1024;

/** Предел живых записей по умолчанию; переопределяется через MAX_SECRETS. */
export const MAX_LIVE_SECRETS_DEFAULT = 50000;

// --- Комната «Диалог» (v2.0.0): протокол комнаты v1 ---
// Записки не меняются: у комнаты свои подключи KDF, свой лейбл AD и своя
// версия блоба. Сервер, как и у записок, не видит слова, ключи и текст.

/** Срок жизни комнаты в часах: ровно один час, без выбора в UI. */
export const ROOM_TTL_HOURS = 1;

/** Версия блоба и рамки сообщения комнаты (у записки — 0x01). */
export const ROOM_VERSION = 0x02;

/** Заголовок рамки комнаты: версия (1) + kind (1) + длина (2, big-endian). */
export const ROOM_FRAME_HEADER_BYTES = 4;

/** Виды сообщений комнаты; kind шифруется внутри рамки и серверу не виден. */
export const ROOM_KIND_TEXT = 0;
export const ROOM_KIND_CODE = 1;

/** Подключи KDF комнаты в общем контексте SCHEST01 (1 и 2 заняты запиской). */
export const ROOM_KDF_SUBKEY_ADDRESS = 3;
export const ROOM_KDF_SUBKEY_PROOF = 6;

/** Направления сообщений и базы подключей ключей: свой ключ на каждый ход. */
export const ROOM_DIRECTION_CREATOR_TO_GUEST = 0;
export const ROOM_DIRECTION_GUEST_TO_CREATOR = 1;
export const ROOM_KDF_SUBKEY_DIRECTIONS = Object.freeze([4, 5]);

/** Лейбл AD сообщения комнаты: лейбл + адрес + направление + seq. */
export const ROOM_AD_STRING = 'FWROOM01';

/** Токен сессии участника комнаты: 32 случайных байта. */
export const ROOM_SESSION_TOKEN_BYTES = 32;

/** Длительность long-poll ожидания на сервере, мс (влезает в proxy_read_timeout 30s). */
export const ROOM_POLL_TIMEOUT_MS = 25_000;

/** Периодичность общей чистки комнат, мс. */
export const ROOM_SWEEP_INTERVAL_MS = 30_000;

/** Сколько «призрачная» комната (без гостя и без ожидающего) живёт до закрытия, мс. */
export const ROOM_GHOST_TIMEOUT_MS = 10 * 60 * 1000;

/** Мягкий лимит активных комнат на один IP (IPv6-адреса — на префикс /64). */
export const ROOM_MAX_PER_IP = 20;

/** Предел одновременных long-poll ожиданий на один IP (IPv6 — на префикс /64). */
export const ROOM_MAX_WAITERS_PER_IP = 16;

/** Общий предел одновременных ожиданий по умолчанию; переопределяется через MAX_ROOM_WAITERS. */
export const MAX_ROOM_WAITERS_DEFAULT = 300;

/** Предел комнат в памяти по умолчанию; переопределяется через MAX_ROOMS. */
export const MAX_ROOMS_DEFAULT = 5000;
