// SPDX-License-Identifier: AGPL-3.0-only

/** Обещание-обёртка над сообщениями крипто-воркера. */
export class CryptoClient {
  #worker;
  #pending = new Map();
  #nextId = 0;

  constructor() {
    this.#worker = new Worker('/js/crypto-worker.js', { type: 'module' });
    this.#worker.onmessage = (event) => {
      const { id, type, ...payload } = event.data ?? {};
      const pending = this.#pending.get(id);
      if (!pending) return;
      this.#pending.delete(id);

      if (type === 'error') pending.reject(Object.assign(new Error(payload.code), payload));
      else pending.resolve(payload);
    };
    this.#worker.onerror = () => {
      for (const pending of this.#pending.values()) {
        pending.reject(Object.assign(new Error('worker'), { code: 'worker' }));
      }
      this.#pending.clear();
    };
  }

  #call(type, payload = {}) {
    const id = ++this.#nextId;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#worker.postMessage({ id, type, ...payload });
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

  terminate() {
    this.#worker.terminate();
    this.#pending.clear();
  }
}
