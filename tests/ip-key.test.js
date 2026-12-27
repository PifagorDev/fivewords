// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ipKey } from '../server/client-ip.js';

test('ipKey: IPv4 остаётся как есть', () => {
  assert.equal(ipKey('203.0.113.7'), '203.0.113.7');
  assert.equal(ipKey(' 203.0.113.7 '), '203.0.113.7');
});

test('ipKey: IPv6 группируется по префиксу /64', () => {
  assert.equal(ipKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd'), '2001:db8:1:2::/64');
  assert.equal(ipKey('2001:0db8:0001:0002:0:0:0:1'), '2001:db8:1:2::/64');
  assert.equal(ipKey('2001:db8:1:2::'), '2001:db8:1:2::/64');
  assert.equal(ipKey('2001:db8:1:2::1%eth0'), '2001:db8:1:2::/64');
  assert.notEqual(ipKey('2001:db8:1:3::1'), ipKey('2001:db8:1:2::1'));
  assert.equal(ipKey('2001:db8:1:2::1'), '2001:db8:1:2::/64');
});

test('ipKey: IPv4-mapped IPv6 сводится к IPv4', () => {
  assert.equal(ipKey('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(ipKey('::FFFF:203.0.113.7'), '203.0.113.7');
  assert.equal(ipKey('::ffff:cb00:7107'), '203.0.113.7');
});

test('ipKey: не-IP ключи и пустые значения не меняются', () => {
  assert.equal(ipKey('ip-1'), 'ip-1');
  assert.equal(ipKey(''), '');
  assert.equal(ipKey(undefined), '');
  assert.equal(ipKey(null), '');
});
