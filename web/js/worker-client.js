// SPDX-License-Identifier: AGPL-3.0-only

// Сколько ждём ответ воркера: Argon2id на слабом устройстве занимает секунды,
// а зависший или упавший воркер не должен оставлять экран ожидания навсегда.
const CALL_TIMEOUT_MS = 30_000;

/** Обещание-обёртка над сообщениями крипто-воркера. */
export class CryptoClient {
  #worker;
  #pending = new Map();
  #nextId = 0;
  #dead = false;
  #timeoutMs;

  /**
   * @param {{ timeoutMs?: number }} [options] - таймаут ответа воркера, мс.
   */
  constructor({ timeoutMs = CALL_TIMEOUT_MS } = {}) {
    this.#timeoutMs = timeoutMs;
    this.#worker = new Worker('/js/crypto-worker.js', { type: 'module' });
    this.#worker.onmessage = (event) => {
      const { id, type, ...payload } = event.data ?? {};
      const pending = this.#pending.get(id);
      if (!pending) return;
      this.#pending.delete(id);
      clearTimeout(pending.timer);

      if (type === 'error') pending.reject(Object.assign(new Error(payload.code), payload));
      else pending.resolve(payload);
    };
    this.#worker.onerror = () => {
      // Воркер упал: отклоняем всё, что ждало ответа, и помечаем клиент
      // мёртвым, чтобы следующие вызовы не повисали (getCrypto пересоздаст).
      this.#markDead();
    };
  }

  /** true, если воркер упал или не ответил: клиент нужно пересоздать. */
  get dead() {
    return this.#dead;
  }

  /** Отклоняет все ожидающие вызовы и завершает воркер. */
  #markDead() {
    if (this.#dead) return;
    this.#dead = true;
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(Object.assign(new Error('worker'), { code: 'worker' }));
    }
    this.#pending.clear();
    try {
      this.#worker.terminate();
    } catch {
      // Воркер уже завершён.
    }
  }

  #call(type, payload = {}) {
    if (this.#dead) {
      return Promise.reject(Object.assign(new Error('worker'), { code: 'worker' }));
    }
    const id = ++this.#nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.#pending.has(id)) return;
        this.#pending.delete(id);
        // Ответа нет дольше таймаута: считаем воркер зависшим.
        reject(Object.assign(new Error('worker'), { code: 'worker' }));
        this.#markDead();
      }, this.#timeoutMs);
      this.#pending.set(id, { resolve, reject, timer });
      try {
        this.#worker.postMessage({ id, type, ...payload });
      } catch {
        this.#pending.delete(id);
        clearTimeout(timer);
        reject(Object.assign(new Error('worker'), { code: 'worker' }));
        this.#markDead();
      }
    });
  }

  /**
   * Готовит воркер: libsodium и, если передан язык, список слов.
   *
   * @param {'ru'|'en'|null} [lang]
   */
  warmup(lang = null) {
    return this.#call('warmup', lang ? { lang } : {});
  }

  /**
   * @param {string} text
   * @param {'ru'|'en'} lang
   */
  async seal(text, lang) {
    const data = await this.#call('seal', { text, lang });
    return data.result;
  }

  async prepare(phrase) {
    const data = await this.#call('prepare', { phrase });
    return data.result;
  }

  async unseal(phrase, blob) {
    const data = await this.#call('unseal', { phrase, blob });
    return data.text;
  }

  /**
   * Создаёт базу комнаты: пять слов, адрес (подключ 3), verifierHash proof.
   * master остаётся в памяти воркера до room-wipe.
   *
   * @param {'ru'|'en'} lang
   */
  async roomCreate(lang) {
    const data = await this.#call('room-create', { lang });
    return data.result;
  }

  /**
   * Готовит вход в комнату по фразе: адрес и proof (подключ 6).
   *
   * @param {string} phrase
   */
  async roomJoin(phrase) {
    const data = await this.#call('room-join', { phrase });
    return data.result;
  }

  /**
   * Запечатывает сообщение комнаты в блоб 4137 байт (рамка v2, kind внутри).
   *
   * @param {{ kind: number, text: string, direction: number, seq: number }} payload
   */
  async roomSeal(payload) {
    const data = await this.#call('room-seal', payload);
    return data.result;
  }

  /**
   * Расшифровывает блоб сообщения комнаты.
   *
   * @param {{ blob: Uint8Array, direction: number, seq: number }} payload
   */
  async roomOpen(payload) {
    const data = await this.#call('room-open', payload);
    return data.result;
  }

  /**
   * Отдаёт ключ комнаты (master) и адрес в base64url, чтобы запомнить их
   * в сессии на устройстве до конца часа.
   *
   * @returns {Promise<{ key: string, address: string }>}
   */
  async roomExport() {
    const data = await this.#call('room-export');
    return data.result;
  }

  /**
   * Восстанавливает базу комнаты из сохранённого ключа (без Argon2id).
   *
   * @param {{ key: string, address: string }} payload
   */
  async roomRestore({ key, address }) {
    const data = await this.#call('room-restore', { key, address });
    return data.result;
  }

  /** Затирает master и адрес комнаты в памяти воркера. */
  async roomWipe() {
    await this.#call('room-wipe');
  }

  terminate() {
    this.#markDead();
  }
}
