// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import QRCode from 'qrcode';

import { DONATIONS } from '../web/js/donate-data.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = JSON.parse(readFileSync(join(ROOT, 'deploy', 'donate-config.json'), 'utf8'));
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');

test('конфиг донатов содержит шесть публичных адресов без заглушек', () => {
  assert.equal(CONFIG.coins.length, 6);
  assert.equal(DONATIONS.length, 6);

  const ids = new Set();
  const addresses = new Set();

  for (const coin of CONFIG.coins) {
    assert.match(coin.id, /^[a-z0-9-]+$/u);
    assert.ok(coin.tab.length > 0 && coin.tab.length <= 6);
    assert.ok(coin.name.length > 0);
    assert.ok(coin.network.length > 0);
    assert.ok(coin.address.length > 20);
    assert.ok(coin.warning.length > 0);
    assert.ok(!coin.address.includes('ЗАМЕНИТЬ'));
    assert.ok(!coin.address.includes('change-me'));
    assert.ok(!Object.hasOwn(coin, 'memo'));
    assert.ok(!Object.hasOwn(coin, 'tag'));
    assert.ok(!ids.has(coin.id), `повторяется id ${coin.id}`);
    assert.ok(!addresses.has(coin.address), `повторяется адрес ${coin.address}`);
    ids.add(coin.id);
    addresses.add(coin.address);
  }
});

test('сгенерированные данные и QR совпадают с конфигом', async () => {
  for (const [index, coin] of CONFIG.coins.entries()) {
    const generated = DONATIONS[index];
    assert.deepEqual(generated, {
      ...coin,
      qr: `/assets/donate/${coin.id}.svg`,
    });

    const qrPath = join(ROOT, 'web', generated.qr);
    const file = readFileSync(qrPath, 'utf8');
    assert.match(file, /^<svg/u);

    // Тот же адрес и те же параметры, что в scripts/build-donate.mjs:
    // тест ловит QR, оставшийся от старого адреса.
    const expected = await QRCode.toString(coin.address, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 4,
      width: 512,
      color: { dark: '#0b1f33', light: '#ffffff' },
    });
    assert.equal(file, expected);
  }
});

test('адреса донатов продублированы в README', () => {
  for (const coin of CONFIG.coins) {
    assert.ok(README.includes(coin.address), `в README нет адреса ${coin.name}`);
  }
  assert.ok(README.includes('PifagorDev'));
  assert.ok(README.includes('XMR — subaddress Cake Wallet'));
});
