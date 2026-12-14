// SPDX-License-Identifier: AGPL-3.0-only

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import QRCode from 'qrcode';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = join(ROOT, 'deploy', 'donate-config.json');
const DATA_PATH = join(ROOT, 'web', 'js', 'donate-data.js');
const QR_DIR = join(ROOT, 'web', 'assets', 'donate');

const ALLOWED_KEYS = new Set(['id', 'tab', 'name', 'network', 'address', 'warning']);
const ID_PATTERN = /^[a-z0-9-]+$/u;

// Базовые проверки форматов: не заменяют проверку адреса в кошельке,
// но ловят опечатки и чужую сеть до генерации QR.
const ADDRESS_PATTERNS = {
  btc: /^(bc1q[a-z0-9]{38,58}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/u,
  usdt: /^T[1-9A-HJ-NP-Za-km-z]{33}$/u,
  gram: /^(EQ|UQ)[A-Za-z0-9_-]{46}$/u,
  sol: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/u,
  xmr: /^[48][1-9A-HJ-NP-Za-km-z]{94}$/u,
  ltc: /^(ltc1[a-z0-9]{25,60}|[LM3][1-9A-HJ-NP-Za-km-z]{25,34})$/u,
};

/**
 * @param {unknown} value
 * @param {string} field
 * @returns {string}
 */
function requireString(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${field}: ожидается непустая строка`);
  }
  return value.trim();
}

/**
 * @param {unknown} coin
 * @param {number} index
 * @returns {{ id: string, tab: string, name: string, network: string, address: string, warning: string }}
 */
function validateCoin(coin, index) {
  if (!coin || typeof coin !== 'object' || Array.isArray(coin)) {
    throw new Error(`coins[${index}]: ожидается объект`);
  }

  for (const key of Object.keys(coin)) {
    if (!ALLOWED_KEYS.has(key)) {
      throw new Error(`coins[${index}]: лишнее поле ${key}`);
    }
  }

  const id = requireString(coin.id, `coins[${index}].id`);
  if (!ID_PATTERN.test(id)) throw new Error(`coins[${index}].id: недопустимый id`);
  if (!ADDRESS_PATTERNS[id]) throw new Error(`coins[${index}].id: неизвестная монета ${id}`);

  const address = requireString(coin.address, `coins[${index}].address`);
  if (!ADDRESS_PATTERNS[id].test(address)) {
    throw new Error(`coins[${index}].address: адрес не похож на ${id}`);
  }

  return {
    id,
    tab: requireString(coin.tab, `coins[${index}].tab`),
    name: requireString(coin.name, `coins[${index}].name`),
    network: requireString(coin.network, `coins[${index}].network`),
    address,
    warning: requireString(coin.warning, `coins[${index}].warning`),
  };
}

/**
 * Собирает donate-data.js и статические QR из deploy/donate-config.json.
 *
 * @returns {Promise<void>}
 */
async function buildDonations() {
  const config = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
  if (!Array.isArray(config.coins) || config.coins.length === 0) {
    throw new Error('coins: нужен непустой массив');
  }

  const ids = new Set();
  const coins = config.coins.map((coin, index) => {
    const validated = validateCoin(coin, index);
    if (ids.has(validated.id)) throw new Error(`coins: повторяется id ${validated.id}`);
    ids.add(validated.id);
    return validated;
  });

  await mkdir(QR_DIR, { recursive: true });

  const donations = [];
  for (const coin of coins) {
    const qr = await QRCode.toString(coin.address, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 4,
      width: 512,
      color: { dark: '#0b1f33', light: '#ffffff' },
    });
    await writeFile(join(QR_DIR, `${coin.id}.svg`), qr, 'utf8');
    donations.push({
      ...coin,
      qr: `/assets/donate/${coin.id}.svg`,
    });
  }

  const generated = `// SPDX-License-Identifier: AGPL-3.0-only
// Сгенерировано scripts/build-donate.mjs из deploy/donate-config.json.
// Не редактировать вручную: измени конфиг и запусти npm run donate:build.

// prettier-ignore
export const DONATIONS = Object.freeze(${JSON.stringify(donations, null, 2)});
`;

  await writeFile(DATA_PATH, generated, 'utf8');
  console.log(
    `Донаты: ${coins.length} монет, QR в web/assets/donate, данные в web/js/donate-data.js`,
  );
}

try {
  await buildDonations();
} catch (error) {
  console.error(`Донаты: ${error.message}`);
  process.exitCode = 1;
}
