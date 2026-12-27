// SPDX-License-Identifier: AGPL-3.0-only

import { isIP } from 'node:net';

/**
 * Разворачивает IPv6-адрес в 8 групп по 16 бит (включая «::» и хвостовой IPv4).
 *
 * @param {string} text - адрес без зоны, уже проверенный isIP() === 6.
 * @returns {number[]|null}
 */
function expandIpv6(text) {
  let source = text;
  const lastColon = source.lastIndexOf(':');
  const tail = source.slice(lastColon + 1);
  if (tail.includes('.')) {
    const octets = tail.split('.').map((part) => Number.parseInt(part, 10));
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    source = `${source.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const gap = source.indexOf('::');
  let parts;
  if (gap >= 0) {
    const head = source.slice(0, gap) === '' ? [] : source.slice(0, gap).split(':');
    const rest = source.slice(gap + 2) === '' ? [] : source.slice(gap + 2).split(':');
    const zeros = 8 - head.length - rest.length;
    if (zeros < 0) return null;
    parts = [...head, ...Array(zeros).fill('0'), ...rest];
  } else {
    parts = source.split(':');
  }
  if (parts.length !== 8) return null;
  const numbers = parts.map((group) => Number.parseInt(group === '' ? '0' : group, 16));
  if (numbers.some((n) => !Number.isInteger(n) || Number.isNaN(n) || n < 0 || n > 0xffff)) {
    return null;
  }
  return numbers;
}

/**
 * Ключ клиента для лимитов и учёта комнат. IPv4 — как есть; IPv6 — префикс /64
 * (ротация адресов внутри /64, в том числе приватные адреса, считается одним
 * клиентом); IPv4-mapped IPv6 (::ffff:a.b.c.d) сводится к IPv4; не-IP строки
 * (ключи в тестах) не меняются.
 *
 * @param {string|null|undefined} ip
 * @returns {string}
 */
export function ipKey(ip) {
  if (typeof ip !== 'string') return '';
  const raw = ip.trim().toLowerCase();
  const zone = raw.indexOf('%');
  const bare = zone >= 0 ? raw.slice(0, zone) : raw;
  const family = isIP(bare);
  if (family === 4) return bare;
  if (family !== 6) return ip;
  const groups = expandIpv6(bare);
  if (!groups) return bare;
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    const high = groups[6];
    const low = groups[7];
    return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
  }
  const prefix = groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(':');
  return `${prefix}::/64`;
}
