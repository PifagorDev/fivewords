// SPDX-License-Identifier: AGPL-3.0-only

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import {
  MAX_ROOMS_DEFAULT,
  MAX_ROOM_WAITERS_DEFAULT,
  ROOM_GHOST_TIMEOUT_MS,
  ROOM_MAX_PER_IP,
  ROOM_MAX_WAITERS_PER_IP,
  ROOM_POLL_TIMEOUT_MS,
  ROOM_SWEEP_INTERVAL_MS,
  ROOM_TTL_HOURS,
} from '../web/js/protocol.js';

import { ipKey } from './client-ip.js';

const HOUR_MS = 60 * 60 * 1000;
const TOKEN_BYTES = 32;
const ROLES = Object.freeze(['creator', 'guest']);
// Присутствие «онлайн» живёт не только пока висит long-poll: после события или
// таймаута (204) клиент сразу переподключается, и точка не должна мигать.
// Дольше этого окна без нового wait — участник считается отключившимся.
const PRESENCE_GRACE_MS = 35_000;

/** Комната с таким адресом уже жива. */
export class RoomExistsError extends Error {
  constructor() {
    super('room_exists');
    this.name = 'RoomExistsError';
  }
}

/** Достигнут предел комнат в памяти (MAX_ROOMS). */
export class RoomCapacityError extends Error {
  constructor() {
    super('room_capacity');
    this.name = 'RoomCapacityError';
  }
}

/** Превышен мягкий лимит активных комнат на один IP. */
export class RoomIpLimitError extends Error {
  constructor() {
    super('room_ip_limit');
    this.name = 'RoomIpLimitError';
  }
}

/** Комната не найдена, закрыта, истекла или вход отклонён — без деталей. */
export class RoomNotFoundError extends Error {
  constructor() {
    super('room_not_found');
    this.name = 'RoomNotFoundError';
  }
}

/** Токен не принадлежит ни одному слоту комнаты. */
export class RoomAuthError extends Error {
  constructor() {
    super('room_auth');
    this.name = 'RoomAuthError';
  }
}

/** Нарушен порядок ходов: не твой ход или сообщение уже лежит на сервере. */
export class RoomTurnError extends Error {
  constructor() {
    super('room_turn');
    this.name = 'RoomTurnError';
  }
}

/** Слишком много одновременных long-poll ожиданий: на IP (/64) или в сервисе. */
export class RoomWaitersError extends Error {
  constructor() {
    super('room_waiters');
    this.name = 'RoomWaitersError';
  }
}

function sha256(data) {
  return createHash('sha256').update(data).digest();
}

function safeEqual(left, right) {
  if (!Buffer.isBuffer(left) || !Buffer.isBuffer(right) || left.length !== right.length) {
    return false;
  }
  return timingSafeEqual(left, right);
}

function otherRole(role) {
  return role === 'creator' ? 'guest' : 'creator';
}

/**
 * Участник онлайн: держит long-poll или недавно получал ответ (событие,
 * таймаут 204) и вот-вот переподключится; обрыв соединения сбрасывает отметку.
 *
 * @param {object} room
 * @param {'creator'|'guest'} role
 * @param {number} now
 * @returns {boolean}
 */
function isOnline(room, role, now) {
  if (room.waiters[role] !== null) return true;
  return room.lastActive[role] > 0 && now - room.lastActive[role] <= PRESENCE_GRACE_MS;
}

/**
 * Снимок комнаты для участника: без блоба и без kind — только состояние.
 * По нему клиент рисует экран и восстанавливается после reload.
 */
function snapshotFor(room, role, now) {
  const message = room.message;
  return {
    state: room.state,
    turn: room.turn,
    seq: room.seq,
    pending: room.blob !== null,
    last: message
      ? {
          seq: message.seq,
          byMe: message.sender === role,
          delivered: message.deliveredAt !== null,
          read: message.readAt !== null,
        }
      : null,
    presence: {
      creator: isOnline(room, 'creator', now),
      guest: isOnline(room, 'guest', now),
    },
    role,
    expiresAt: new Date(room.expiresAt).toISOString(),
    serverTime: new Date(now).toISOString(),
  };
}

/** События между двумя снимками одного участника (клиент не теряет их). */
function diffSnapshots(prev, next, role) {
  const events = [];
  if (!prev) return events;
  if (role === 'creator' && prev.state === 'waiting' && next.state !== 'waiting') {
    events.push('peer_joined');
  }
  const other = otherRole(role);
  if (prev.presence?.[other] && !next.presence?.[other]) events.push('peer_left');
  const prevLast = prev.last;
  const nextLast = next.last;
  // Входящее в pending, которого участник ещё не видел. Сравниваем и seq: после
  // пропущенного окна (своё непрочитанное → fetch/ack → ответ собеседника,
  // seq+1) pending остаётся true, и без сравнения seq событие терялось до
  // таймаута wait, хотя клиент потом всё равно сверялся по status.
  const knownIncoming = Boolean(
    prev.pending && prevLast && !prevLast.byMe && nextLast && prevLast.seq === nextLast.seq,
  );
  if (next.pending && nextLast && !nextLast.byMe && !knownIncoming) events.push('message_waiting');
  if (
    prevLast &&
    nextLast &&
    prevLast.seq === nextLast.seq &&
    nextLast.byMe &&
    !prevLast.delivered &&
    nextLast.delivered
  ) {
    events.push('message_delivered');
  }
  if (
    prevLast &&
    nextLast &&
    prevLast.seq === nextLast.seq &&
    nextLast.byMe &&
    !prevLast.read &&
    nextLast.read
  ) {
    events.push('message_read');
  }
  return events;
}

/**
 * Реестр комнат «Диалог» в памяти процесса: MariaDB не участвует, на диск
 * ничего не пишется. На комнату в каждый момент максимум один блоб: после
 * fetch блоб удаляется и ход переходит получателю; ack только отмечает
 * «прочитано». Рестарт/обновление сервиса завершает активные комнаты.
 * Учёт IP — по ipKey (IPv6 группируется по /64); одновременные long-poll
 * ожидания ограничены на IP и общим пределом.
 */
export class RoomRegistry {
  #rooms = new Map();
  #ipRooms = new Map();
  #ipWaiters = new Map();
  #waiters = 0;
  #now;
  #ttlMs;
  #maxRooms;
  #maxPerIp;
  #maxWaiters;
  #maxWaitersPerIp;
  #pollTimeoutMs;
  #ghostTimeoutMs;
  #sweepTimer = null;

  /**
   * @param {object} [options]
   * @param {() => number} [options.now] - часы для тестов.
   * @param {number} [options.ttlHours] - срок жизни комнаты, часов.
   * @param {number} [options.maxRooms] - предел комнат в памяти.
   * @param {number} [options.maxPerIp] - мягкий лимит комнат на IP (/64 для IPv6).
   * @param {number} [options.maxWaiters] - общий предел одновременных ожиданий.
   * @param {number} [options.maxWaitersPerIp] - предел ожиданий на IP (/64 для IPv6).
   * @param {number} [options.pollTimeoutMs] - сколько держится long-poll.
   * @param {number} [options.ghostTimeoutMs] - жизнь брошенной комнаты без переписки.
   * @param {number} [options.sweepIntervalMs] - период чистки; 0 — без таймера.
   */
  constructor(options = {}) {
    this.#now = options.now ?? (() => Date.now());
    this.#ttlMs = (options.ttlHours ?? ROOM_TTL_HOURS) * HOUR_MS;
    this.#maxRooms = options.maxRooms ?? MAX_ROOMS_DEFAULT;
    this.#maxPerIp = options.maxPerIp ?? ROOM_MAX_PER_IP;
    this.#maxWaiters = options.maxWaiters ?? MAX_ROOM_WAITERS_DEFAULT;
    this.#maxWaitersPerIp = options.maxWaitersPerIp ?? ROOM_MAX_WAITERS_PER_IP;
    this.#pollTimeoutMs = options.pollTimeoutMs ?? ROOM_POLL_TIMEOUT_MS;
    this.#ghostTimeoutMs = options.ghostTimeoutMs ?? ROOM_GHOST_TIMEOUT_MS;
    const sweepMs = options.sweepIntervalMs ?? ROOM_SWEEP_INTERVAL_MS;
    if (sweepMs > 0) {
      this.#sweepTimer = setInterval(() => this.sweep(), sweepMs);
      this.#sweepTimer.unref?.();
    }
  }

  /** Число живых комнат в памяти (для тестов и наблюдения). */
  get size() {
    return this.#rooms.size;
  }

  /**
   * Создаёт комнату. Создатель получает сессионный токен; сервер хранит
   * только его SHA-256. verifierHash — SHA-256(proof) для входа гостя.
   * IP учитывается по ipKey. Когда пул заполнен (MAX_ROOMS), сначала
   * вытесняется самая старая комната без активных ожидающих; 503 — только
   * если вытеснять некого (все комнаты кто-то ждёт).
   *
   * @param {{ address: string, verifierHash: Buffer, ip?: string|null }} room
   * @returns {{ token: Buffer, expiresAt: Date, serverTime: Date }}
   */
  create({ address, verifierHash, ip = null }) {
    const now = this.#now();
    const existing = this.#rooms.get(address);
    if (existing) {
      if (existing.expiresAt > now) throw new RoomExistsError();
      this.#closeRoom(existing, 'expired');
    }
    const ipTag = ip ? ipKey(ip) : null;
    if (ipTag) {
      const owned = this.#ipRooms.get(ipTag);
      if (owned && owned.size >= this.#maxPerIp) throw new RoomIpLimitError();
    }
    if (this.#rooms.size >= this.#maxRooms && !this.#evictIdleRoom()) {
      throw new RoomCapacityError();
    }

    const token = randomBytes(TOKEN_BYTES);
    const room = {
      address,
      ip: ipTag,
      createdAt: now,
      expiresAt: now + this.#ttlMs,
      verifierHash: Buffer.from(verifierHash),
      slots: { creator: { tokenHash: sha256(token) }, guest: { tokenHash: null } },
      state: 'waiting',
      turn: 'creator',
      seq: 0,
      blob: null,
      message: null,
      lastActivityAt: now,
      waiters: { creator: null, guest: null },
      lastActive: { creator: 0, guest: 0 },
      online: { creator: false, guest: false },
      // Последний снимок, который уже известен участнику (create/join/send или
      // прошлый wait): по нему вычисляются события, случившиеся без ожидания.
      sent: { creator: null, guest: null },
    };
    // Создатель знает исходное состояние (waiting): тогда первый wait после
    // раннего входа гостя сразу отдаёт peer_joined, а не ждёт таймаута.
    room.sent.creator = snapshotFor(room, 'creator', now);
    this.#rooms.set(address, room);
    if (ipTag) {
      let owned = this.#ipRooms.get(ipTag);
      if (!owned) {
        owned = new Set();
        this.#ipRooms.set(ipTag, owned);
      }
      owned.add(address);
    }
    return { token, expiresAt: new Date(room.expiresAt), serverTime: new Date(now) };
  }

  /**
   * Вход гостя по proof знания слов; при успехе выдаётся токен гостя.
   * Любой отказ — одна ошибка без деталей (нет комнаты / неверный proof / занято).
   *
   * @param {{ address: string, proof: Buffer }} input
   * @returns {{ token: Buffer, role: 'guest', snapshot: object }}
   */
  join({ address, proof }) {
    const now = this.#now();
    const room = this.#liveRoom(address, now);
    if (!room) throw new RoomNotFoundError();
    if (!safeEqual(sha256(proof), room.verifierHash)) throw new RoomNotFoundError();
    if (room.state !== 'waiting' || room.slots.guest.tokenHash !== null) {
      throw new RoomNotFoundError();
    }
    const token = randomBytes(TOKEN_BYTES);
    room.slots.guest.tokenHash = sha256(token);
    room.state = 'ready';
    room.turn = 'creator';
    room.lastActivityAt = now;
    const snapshot = snapshotFor(room, 'guest', now);
    room.sent.guest = snapshot;
    this.#notify(room, now);
    return { token, role: 'guest', snapshot };
  }

  /**
   * Снимок состояния для участника или null (нет комнаты / чужой токен).
   *
   * @param {string} address
   * @param {Buffer} token
   * @returns {object|null}
   */
  status(address, token) {
    const now = this.#now();
    const room = this.#liveRoom(address, now);
    if (!room) return null;
    const role = this.#role(room, token);
    if (!role) return null;
    // Обращение к status — признак живой вкладки: комната не должна стать
    // «призраком», пока участник опрашивает статус в паузе между wait.
    room.lastActivityAt = now;
    return snapshotFor(room, role, now);
  }

  /**
   * Long-poll ожидание события. Возвращает обещание и функцию отмены (обрыв).
   * Новый wait того же участника заменяет старый. Одновременные ожидания
   * ограничены: на IP (/64 для IPv6) и общим пределом — сверх них RoomWaitersError.
   *
   * @param {string} address
   * @param {Buffer} token
   * @param {{ timeoutMs?: number, ip?: string|null }} [options]
   * @returns {{ promise: Promise<object>, cancel: () => void }}
   */
  wait(address, token, options = {}) {
    const now = this.#now();
    const room = this.#liveRoom(address, now);
    if (!room) throw new RoomAuthError();
    const role = this.#role(room, token);
    if (!role) throw new RoomAuthError();

    const previous = room.waiters[role];
    if (previous) {
      // Заменённый wait получает пометку replaced: клиент другой вкладки
      // делает паузу перед следующим запросом, иначе две вкладки с одним
      // токеном затевают пинг-понг и выедают лимит room_wait.
      this.#settle(room, role, previous, {
        snapshot: snapshotFor(room, role, now),
        events: [],
        replaced: true,
      });
    }

    // Снимок, который участник уже видел: события, случившиеся, пока он не ждал
    // (например, fetch и ack между двумя wait), отдаём сразу, а не через 25 с.
    const current = snapshotFor(room, role, now);
    const seen = room.sent[role];
    const missed = seen ? diffSnapshots(seen, current, role) : [];
    if (missed.length > 0) {
      room.sent[role] = current;
      room.lastActive[role] = now;
      room.lastActivityAt = now;
      this.#syncPresence(room, now);
      return { promise: Promise.resolve({ snapshot: current, events: missed }), cancel: () => {} };
    }
    if (!seen) room.sent[role] = current;

    const ipTag = options.ip ? ipKey(options.ip) : null;
    if (this.#waiters >= this.#maxWaiters) throw new RoomWaitersError();
    if (ipTag && (this.#ipWaiters.get(ipTag) ?? 0) >= this.#maxWaitersPerIp) {
      throw new RoomWaitersError();
    }

    let resolveFn;
    const promise = new Promise((resolve) => {
      resolveFn = resolve;
    });
    const waiter = { resolve: resolveFn, prev: seen ?? current, timer: null, ipTag, done: false };
    const timeoutMs = Math.max(
      0,
      Math.min(options.timeoutMs ?? this.#pollTimeoutMs, room.expiresAt - now),
    );
    waiter.timer = setTimeout(() => {
      if (room.waiters[role] !== waiter) return;
      const current = this.#now();
      if (current >= room.expiresAt) {
        this.#closeRoom(room, 'expired');
        return;
      }
      this.#settle(room, role, waiter, {
        timeout: true,
        snapshot: snapshotFor(room, role, current),
        events: [],
      });
    }, timeoutMs);
    // Таймер ожидания намеренно не unref: это активный long-poll, а на Node 22
    // раннер node --test завершает процесс, если промис теста разрешается только
    // unref-таймером («Promise resolution is still pending but the event loop has
    // already resolved»). Таймер очищается в #settle (ответ, таймаут, отмена,
    // замена, закрытие комнаты) и в destroy() при остановке сервиса.
    room.waiters[role] = waiter;
    this.#waiters += 1;
    if (ipTag) this.#ipWaiters.set(ipTag, (this.#ipWaiters.get(ipTag) ?? 0) + 1);
    room.lastActive[role] = now;
    // Живой long-poll продлевает активность комнаты: sweep не закроет её как
    // призрак в окне переподключения между двумя wait.
    room.lastActivityAt = now;
    this.#syncPresence(room, now);

    const cancel = () => {
      if (room.waiters[role] !== waiter) return;
      const current = this.#now();
      this.#settle(room, role, waiter, { aborted: true });
      room.lastActive[role] = 0;
      this.#syncPresence(room, current);
    };
    return { promise, cancel };
  }

  /**
   * Отправка сообщения (шифрованный блоб 4137 байт): только в свой ход и
   * только если предыдущее сообщение уже забрано получателем.
   *
   * @param {string} address
   * @param {Buffer} token
   * @param {Buffer} blob
   * @returns {{ seq: number, serverTime: Date }}
   */
  send(address, token, blob) {
    const now = this.#now();
    const room = this.#liveRoom(address, now);
    const role = room ? this.#role(room, token) : null;
    if (!room || !role) throw new RoomAuthError();
    if (room.state === 'waiting' || room.blob !== null || room.turn !== role) {
      throw new RoomTurnError();
    }
    room.seq += 1;
    room.blob = Buffer.from(blob);
    room.message = { seq: room.seq, sender: role, sentAt: now, deliveredAt: null, readAt: null };
    room.state = 'holding';
    room.turn = otherRole(role);
    room.lastActivityAt = now;
    // Отправитель уже знает о своём сообщении («Отправлено» показано сразу).
    room.sent[role] = snapshotFor(room, role, now);
    this.#notify(room, now);
    return { seq: room.seq, serverTime: new Date(now) };
  }

  /**
   * Получение блоба получателем: атомарно блоб удаляется, ход переходит
   * получателю (он отвечает следующим). Любой отказ — null, без деталей.
   *
   * @param {string} address
   * @param {Buffer} token
   * @returns {Buffer|null}
   */
  fetch(address, token) {
    const now = this.#now();
    const room = this.#liveRoom(address, now);
    if (!room) return null;
    const role = this.#role(room, token);
    if (!role || room.blob === null || room.turn !== role) return null;
    const blob = room.blob;
    room.blob = null;
    room.message.deliveredAt = now;
    room.state = 'ready';
    room.lastActivityAt = now;
    this.#notify(room, now);
    return blob;
  }

  /**
   * Подтверждение прочтения получателем; идемпотентно, чужие токены
   * и неверный seq молча игнорируются.
   *
   * @param {string} address
   * @param {Buffer} token
   * @param {number} seq
   */
  ack(address, token, seq) {
    const now = this.#now();
    const room = this.#liveRoom(address, now);
    if (!room) return;
    const role = this.#role(room, token);
    if (!role) return;
    const message = room.message;
    if (!message || message.seq !== seq || message.sender === role) return;
    if (message.deliveredAt === null || message.readAt !== null) return;
    message.readAt = now;
    room.lastActivityAt = now;
    this.#notify(room, now);
  }

  /**
   * Закрытие комнаты любым участником: комната и блоб удаляются, второй
   * получает событие room_closed. Чужой токен молча игнорируется.
   *
   * @param {string} address
   * @param {Buffer} token
   */
  close(address, token) {
    const now = this.#now();
    const room = this.#liveRoom(address, now);
    if (!room) return;
    const role = this.#role(room, token);
    if (!role) return;
    this.#closeRoom(room, 'closed');
  }

  /** Общая чистка: истёкшие и брошенные «призрачные» комнаты. */
  sweep() {
    const now = this.#now();
    for (const room of [...this.#rooms.values()]) {
      if (room.expiresAt <= now) {
        this.#closeRoom(room, 'expired');
        continue;
      }
      // Призрак — комната без переписки (waiting или ready с seq 0) и без
      // ожидающих: «создал и вошёл» двумя запросами не держит её час.
      const silent = room.state === 'waiting' || (room.state === 'ready' && room.seq === 0);
      const abandoned =
        silent &&
        !room.waiters.creator &&
        !room.waiters.guest &&
        now - room.lastActivityAt > this.#ghostTimeoutMs;
      if (abandoned) {
        this.#closeRoom(room, 'expired');
        continue;
      }
      // Если участник перестал переподключаться после таймаута wait,
      // присутствие гаснет по грации, и собеседник получает peer_left.
      this.#syncPresence(room, now);
    }
  }

  /** Остановка сервиса: завершает ожидающих и очищает память (комнаты в RAM). */
  destroy() {
    if (this.#sweepTimer) {
      clearInterval(this.#sweepTimer);
      this.#sweepTimer = null;
    }
    for (const room of [...this.#rooms.values()]) this.#closeRoom(room, 'closed');
  }

  /** Живая комната или null; истёкшая закрывается и уведомляет ожидающих. */
  #liveRoom(address, now) {
    const room = this.#rooms.get(address);
    if (!room) return null;
    if (room.expiresAt <= now) {
      this.#closeRoom(room, 'expired');
      return null;
    }
    return room;
  }

  /**
   * Роль участника по токену (сравнение хэшей за постоянное время).
   *
   * @param {object} room
   * @param {Buffer} token
   * @returns {'creator'|'guest'|null}
   */
  #role(room, token) {
    if (!Buffer.isBuffer(token) || token.length !== TOKEN_BYTES) return null;
    const hash = sha256(token);
    if (room.slots.creator.tokenHash && safeEqual(room.slots.creator.tokenHash, hash)) {
      return 'creator';
    }
    if (room.slots.guest.tokenHash && safeEqual(room.slots.guest.tokenHash, hash)) {
      return 'guest';
    }
    return null;
  }

  /**
   * Пересчитывает присутствие и будит собеседника только при смене статуса:
   * иначе каждый новый wait будил бы встречный wait и получался бы пинг-понг.
   */
  #syncPresence(room, now) {
    for (const role of ROLES) {
      const online = isOnline(room, role, now);
      if (room.online[role] === online) continue;
      room.online[role] = online;
      this.#notifyRole(room, otherRole(role), now);
    }
  }

  /** Будит ожидающих обоих участников с новым снимком и событиями. */
  #notify(room, now) {
    for (const role of ROLES) this.#notifyRole(room, role, now);
  }

  #notifyRole(room, role, now) {
    const waiter = room.waiters[role];
    if (!waiter) return;
    const next = snapshotFor(room, role, now);
    const events = diffSnapshots(waiter.prev, next, role);
    this.#settle(room, role, waiter, { snapshot: next, events });
  }

  #settle(room, role, waiter, payload) {
    if (waiter.done) return;
    waiter.done = true;
    if (room.waiters[role] === waiter) room.waiters[role] = null;
    if (waiter.timer) {
      clearTimeout(waiter.timer);
      waiter.timer = null;
    }
    this.#waiters = Math.max(0, this.#waiters - 1);
    if (waiter.ipTag) {
      const left = (this.#ipWaiters.get(waiter.ipTag) ?? 0) - 1;
      if (left > 0) this.#ipWaiters.set(waiter.ipTag, left);
      else this.#ipWaiters.delete(waiter.ipTag);
    }
    if (payload.snapshot) room.sent[role] = payload.snapshot;
    waiter.resolve(payload);
  }

  /**
   * Освобождает место в пуле при пределе MAX_ROOMS: закрывает самую старую
   * комнату без активных ожидающих. Комнаты, которые кто-то сейчас ждёт, не
   * вытесняются — если таких нет, create ответит 503 (RoomCapacityError).
   *
   * @returns {boolean} удалось ли вытеснить комнату.
   */
  #evictIdleRoom() {
    let oldest = null;
    for (const room of this.#rooms.values()) {
      if (room.waiters.creator || room.waiters.guest) continue;
      if (!oldest || room.lastActivityAt < oldest.lastActivityAt) oldest = room;
    }
    if (!oldest) return false;
    this.#closeRoom(oldest, 'closed');
    return true;
  }

  #closeRoom(room, reason) {
    if (!this.#rooms.has(room.address)) return;
    this.#removeRoom(room);
    for (const role of ROLES) {
      const waiter = room.waiters[role];
      if (waiter) this.#settle(room, role, waiter, { closed: reason });
    }
  }

  #removeRoom(room) {
    this.#rooms.delete(room.address);
    if (room.ip) {
      const owned = this.#ipRooms.get(room.ip);
      if (owned) {
        owned.delete(room.address);
        if (owned.size === 0) this.#ipRooms.delete(room.ip);
      }
    }
  }
}
