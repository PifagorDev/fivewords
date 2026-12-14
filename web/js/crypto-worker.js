// SPDX-License-Identifier: AGPL-3.0-only

import {
  AD_STRING,
  ADDRESS_BYTES,
  ARGON2ID_MEM_LIMIT_BYTES,
  ARGON2ID_OPS_LIMIT,
  BLOB_BYTES,
  BLOB_VERSION,
  KDF_CONTEXT,
  KDF_SUBKEY_ADDRESS,
  KDF_SUBKEY_KEY,
  NONCE_BYTES,
  REVOKE_TOKEN_BYTES,
  SALT_BYTES,
  SALT_STRING,
  TEXT_FRAME_BYTES,
  TEXT_MAX_BYTES,
  WORDLIST_SIZE,
  WORD_RANDOM_LIMIT,
  WORDS_COUNT,
} from './protocol.js';

const WORDLIST_URL = (lang) => `/words/${lang}.txt`;
const SODIUM_URL = '/vendor/libsodium-wrappers.mjs';

/** Разрешённые языки слов; неизвестное значение безопасно сводим к русскому. */
function wordLanguage(value) {
  return value === 'en' ? 'en' : 'ru';
}

/** Ошибка с машинным кодом: main решает, какой экран показать. */
class WorkerError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

let sodiumPromise = null;
const wordListPromises = new Map();
let salt = null;
let prepared = null;

/** Загружает libsodium лениво: первый экран без него остаётся лёгким. */
function loadSodium() {
  if (!sodiumPromise) {
    sodiumPromise = import(SODIUM_URL).then(async (module) => {
      const sodium = module.default;
      await sodium.ready;
      return sodium;
    });
  }
  return sodiumPromise;
}

/**
 * Загружает утверждённый список слов нужного языка и кэширует его в памяти воркера.
 *
 * @param {string} value - 'ru' или 'en'.
 * @returns {Promise<string[]>}
 */
function loadWords(value) {
  const lang = wordLanguage(value);
  if (!wordListPromises.has(lang)) {
    const promise = fetch(WORDLIST_URL(lang), { cache: 'force-cache' })
      .then(async (response) => {
        if (!response.ok) throw new WorkerError('words');
        const text = await response.text();
        const words = text.split(/\r?\n/u).filter(Boolean);
        if (words.length !== WORDLIST_SIZE) throw new WorkerError('words');
        return words;
      })
      .catch((error) => {
        wordListPromises.delete(lang);
        throw error;
      });
    wordListPromises.set(lang, promise);
  }
  return wordListPromises.get(lang);
}

/**
 * Генерирует пять слов без modulo-смещения: uint16 и отбраковка ≥ 62208.
 *
 * @param {string} lang
 * @returns {Promise<string[]>}
 */
async function generateWords(lang) {
  const words = await loadWords(lang);
  const random = new Uint16Array(1);
  const indices = [];

  while (indices.length < WORDS_COUNT) {
    crypto.getRandomValues(random);
    if (random[0] < WORD_RANDOM_LIMIT) indices.push(random[0] % WORDLIST_SIZE);
  }

  return indices.map((index) => words[index]);
}

/**
 * Выводит master/address/key из канонической фразы.
 *
 * @param {string} phrase
 * @returns {Promise<{ master: Uint8Array, address: Uint8Array, key: Uint8Array }>}
 */
async function deriveKeys(phrase) {
  const sodium = await loadSodium();
  if (!salt) {
    salt = sodium.crypto_hash_sha256(sodium.from_string(SALT_STRING)).slice(0, SALT_BYTES);
  }

  const master = sodium.crypto_pwhash(
    32,
    sodium.from_string(phrase),
    salt,
    ARGON2ID_OPS_LIMIT,
    ARGON2ID_MEM_LIMIT_BYTES,
    sodium.crypto_pwhash_ALG_ARGON2ID13,
  );
  const address = sodium.crypto_kdf_derive_from_key(
    ADDRESS_BYTES,
    KDF_SUBKEY_ADDRESS,
    KDF_CONTEXT,
    master,
  );
  const key = sodium.crypto_kdf_derive_from_key(32, KDF_SUBKEY_KEY, KDF_CONTEXT, master);
  return { master, address, key };
}

/** @param {Uint8Array} bytes */
function toBase64Url(sodium, bytes) {
  return sodium.to_base64(bytes, sodium.base64_variants.URLSAFE_NO_PADDING);
}

/**
 * Запечатывает текст: возвращает слова, адрес, блоб и данные отзыва.
 *
 * @param {string} text
 * @param {string} lang - язык списка слов.
 */
async function sealText(text, lang) {
  const sodium = await loadSodium();
  const encoded = new TextEncoder().encode(text);
  if (encoded.length > TEXT_MAX_BYTES) throw new WorkerError('input');

  const words = await generateWords(lang);
  const phrase = words.join(' ');
  const { master, address, key } = await deriveKeys(phrase);

  const frame = new Uint8Array(TEXT_FRAME_BYTES);
  frame[0] = BLOB_VERSION;
  new DataView(frame.buffer).setUint16(1, encoded.length, false);
  frame.set(encoded, 3);

  const nonce = sodium.randombytes_buf(NONCE_BYTES);
  const ad = new Uint8Array(AD_STRING.length + address.length);
  ad.set(sodium.from_string(AD_STRING), 0);
  ad.set(address, AD_STRING.length);

  try {
    const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
      frame,
      ad,
      null,
      nonce,
      key,
    );
    const blob = new Uint8Array(BLOB_BYTES);
    blob[0] = BLOB_VERSION;
    blob.set(nonce, 1);
    blob.set(ciphertext, 1 + NONCE_BYTES);

    const token = sodium.randombytes_buf(REVOKE_TOKEN_BYTES);
    const revokeHash = sodium.crypto_hash_sha256(token);

    return {
      words,
      address: toBase64Url(sodium, address),
      blob: sodium.to_base64(blob, sodium.base64_variants.ORIGINAL),
      revokeHash: toBase64Url(sodium, revokeHash),
      token: toBase64Url(sodium, token),
    };
  } finally {
    sodium.memzero(frame);
    sodium.memzero(ad);
    sodium.memzero(master);
    sodium.memzero(key);
  }
}

/**
 * Готовит ключ и адрес для получения; ключ остаётся в памяти воркера
 * до unseal, чтобы не платить Argon2id дважды.
 *
 * @param {string} phrase
 */
async function preparePhrase(phrase) {
  const sodium = await loadSodium();

  if (prepared && prepared.phrase === phrase) {
    return { address: toBase64Url(sodium, prepared.address) };
  }

  if (prepared) {
    sodium.memzero(prepared.master);
    sodium.memzero(prepared.key);
    prepared = null;
  }

  const { master, address, key } = await deriveKeys(phrase);
  prepared = { phrase, master, address, key };
  return { address: toBase64Url(sodium, address) };
}

/**
 * Расшифровывает блоб. Любая ошибка AEAD для клиента — notfound.
 *
 * @param {string} phrase
 * @param {Uint8Array} blob
 */
async function unsealBlob(phrase, blob) {
  const sodium = await loadSodium();

  if (blob.length !== BLOB_BYTES || blob[0] !== BLOB_VERSION) {
    throw new WorkerError('notfound');
  }

  if (prepared && prepared.phrase !== phrase) {
    sodium.memzero(prepared.master);
    sodium.memzero(prepared.key);
    prepared = null;
  }

  const usePrepared = prepared !== null;
  const keys = usePrepared ? prepared : await deriveKeys(phrase);
  const nonce = blob.slice(1, 1 + NONCE_BYTES);
  const ciphertext = blob.slice(1 + NONCE_BYTES);
  const ad = new Uint8Array(AD_STRING.length + keys.address.length);
  ad.set(sodium.from_string(AD_STRING), 0);
  ad.set(keys.address, AD_STRING.length);

  try {
    const frame = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      ciphertext,
      ad,
      nonce,
      keys.key,
    );
    if (frame.length !== TEXT_FRAME_BYTES || frame[0] !== BLOB_VERSION) {
      throw new WorkerError('notfound');
    }

    const length = new DataView(frame.buffer).getUint16(1, false);
    if (length > TEXT_MAX_BYTES) throw new WorkerError('notfound');
    const text = new TextDecoder().decode(frame.slice(3, 3 + length));
    sodium.memzero(frame);
    return text;
  } catch (error) {
    if (error instanceof WorkerError) throw error;
    throw new WorkerError('notfound');
  } finally {
    sodium.memzero(ad);
    if (usePrepared) {
      sodium.memzero(keys.master);
      sodium.memzero(keys.key);
      prepared = null;
    } else {
      sodium.memzero(keys.master);
      sodium.memzero(keys.key);
    }
  }
}

function errorCode(error) {
  if (error instanceof WorkerError) return error.code;
  const message = String(error?.message ?? error).toLowerCase();
  if (
    message.includes('memory') ||
    message.includes('alloc') ||
    message.includes('abort') ||
    message.includes('out of bounds')
  ) {
    return 'memory';
  }
  return 'crypto';
}

self.onmessage = async (event) => {
  const { id, type, text, lang, phrase, blob } = event.data ?? {};
  try {
    if (type === 'warmup') {
      await loadSodium();
      if (lang) await loadWords(lang);
      self.postMessage({ id, type: 'ready' });
      return;
    }
    if (type === 'seal') {
      const result = await sealText(text, lang);
      self.postMessage({ id, type: 'sealed', result });
      return;
    }
    if (type === 'prepare') {
      const result = await preparePhrase(phrase);
      self.postMessage({ id, type: 'prepared', result });
      return;
    }
    if (type === 'unseal') {
      const opened = await unsealBlob(phrase, blob);
      self.postMessage({ id, type: 'opened', text: opened });
      return;
    }
    throw new WorkerError('input');
  } catch (error) {
    self.postMessage({ id, type: 'error', code: errorCode(error) });
  }
};
