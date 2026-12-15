// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const INSTALLER = join(REPO_ROOT, 'deploy', 'install.sh');
const BASH_AVAILABLE = spawnSync('bash', ['--version'], { stdio: 'ignore' }).status === 0;

const FLAGS = [
  '--domain',
  '--email',
  '--default-lang',
  '--dry-run',
  '--non-interactive',
  '--update',
  '--uninstall',
  '--source',
  '--keep-db',
  '--drop-db',
  '--certbot-staging',
];

/**
 * Запускает install.sh через bash: только разбор аргументов и справка,
 * без root и без изменений системы.
 *
 * @param {string[]} args
 * @param {Record<string, string>} [env]
 */
function runInstaller(args, env = {}) {
  return spawnSync('bash', [INSTALLER, ...args], {
    encoding: 'utf8',
    env: { ...process.env, INSTALL_LANG: 'en', ...env },
  });
}

test('install.sh: синтаксис bash корректен и переводы строк LF', { skip: !BASH_AVAILABLE }, () => {
  const source = readFileSync(INSTALLER, 'utf8');
  assert.equal(source.includes('\r'), false, 'в install.sh не должно быть CRLF');

  const result = spawnSync('bash', ['-n', INSTALLER], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test(
  'install.sh: справка по умолчанию на английском и перечисляет все флаги',
  { skip: !BASH_AVAILABLE },
  () => {
    const result = runInstaller(['--help']);
    assert.equal(result.status, 0, result.stderr);
    const { version } = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
    const shortVersion = version.split('.').slice(0, 2).join('.');
    assert.match(
      result.stdout,
      new RegExp(`^Five Words — installer v${shortVersion.replaceAll('.', '\\.')}`, 'u'),
    );
    assert.match(result.stdout, /Usage:/u);
    for (const flag of FLAGS) {
      assert.match(result.stdout, new RegExp(`${flag}\\b`, 'u'), `нет флага ${flag}`);
    }
  },
);

test(
  'install.sh: справка на русском при INSTALL_LANG=ru или ru-локали',
  { skip: !BASH_AVAILABLE },
  () => {
    const explicit = runInstaller(['--help'], { INSTALL_LANG: 'ru' });
    assert.equal(explicit.status, 0, explicit.stderr);
    assert.match(explicit.stdout, /Использование:/u);
    for (const flag of FLAGS) {
      assert.match(explicit.stdout, new RegExp(`${flag}\\b`, 'u'), `нет флага ${flag}`);
    }

    const locale = runInstaller(['--help'], {
      INSTALL_LANG: '',
      LC_ALL: 'ru_RU.UTF-8',
      LANG: 'ru_RU.UTF-8',
    });
    assert.equal(locale.status, 0, locale.stderr);
    assert.match(locale.stdout, /Использование:/u);
  },
);

test('install.sh: версия печатается и совпадает с package.json', { skip: !BASH_AVAILABLE }, () => {
  const { version } = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
  const result = runInstaller(['--version']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), `fivewords install.sh ${version}`);

  const source = readFileSync(INSTALLER, 'utf8');
  assert.ok(source.includes(`readonly INSTALLER_VERSION="${version}"`));
});

test(
  'install.sh: отклоняет неподдерживаемый язык, режимы и неизвестный флаг',
  { skip: !BASH_AVAILABLE },
  () => {
    const lang = runInstaller(['--domain', 'example.com', '--default-lang', 'de']);
    assert.equal(lang.status, 2);
    assert.match(lang.stderr, /--default-lang/u);
    assert.match(lang.stderr, /only ru and en/u);

    const langRu = runInstaller(['--domain', 'example.com', '--default-lang', 'de'], {
      INSTALL_LANG: 'ru',
    });
    assert.equal(langRu.status, 2);
    assert.match(langRu.stderr, /поддерживаются только ru и en/u);

    const modes = runInstaller(['--update', '--uninstall']);
    assert.equal(modes.status, 2);
    assert.match(modes.stderr, /choose only one mode/u);

    const unknown = runInstaller(['--nope']);
    assert.equal(unknown.status, 2);
    assert.match(unknown.stderr, /unknown flag/u);
  },
);

test(
  'install.sh: некорректный домен и email отклоняются до запроса root',
  { skip: !BASH_AVAILABLE },
  () => {
    const domain = runInstaller(['--domain', 'http://bad/domain']);
    assert.equal(domain.status, 2);
    assert.match(domain.stderr, /invalid domain/u);

    const email = runInstaller(['--domain', 'example.com', '--email', 'not-an-email']);
    assert.equal(email.status, 2);
    assert.match(email.stderr, /invalid email/u);
  },
);

test(
  'install.sh: без --domain в --non-interactive установка не начинается',
  { skip: !BASH_AVAILABLE },
  () => {
    const result = runInstaller(['--non-interactive', '--dry-run']);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--domain|root|sudo/u);
  },
);

test(
  'install.sh: несовместимые и неприменимые флаги отклоняются до запроса root',
  { skip: !BASH_AVAILABLE },
  () => {
    const bothDb = runInstaller(['--uninstall', '--keep-db', '--drop-db']);
    assert.equal(bothDb.status, 2);
    assert.match(bothDb.stderr, /mutually exclusive/u);

    const keepWithoutUninstall = runInstaller(['--domain', 'example.com', '--keep-db']);
    assert.equal(keepWithoutUninstall.status, 2);
    assert.match(keepWithoutUninstall.stderr, /only valid with --uninstall/u);

    const domainWithUpdate = runInstaller(['--update', '--domain', 'example.com']);
    assert.equal(domainWithUpdate.status, 2);
    assert.match(domainWithUpdate.stderr, /--domain is not used with --update/u);

    const emailWithUninstall = runInstaller(['--uninstall', '--email', 'a@example.com']);
    assert.equal(emailWithUninstall.status, 2);
    assert.match(emailWithUninstall.stderr, /--email is not used with --uninstall/u);

    const langWithUpdate = runInstaller(['--update', '--default-lang', 'ru']);
    assert.equal(langWithUpdate.status, 2);
    assert.match(langWithUpdate.stderr, /--default-lang is not used with --update/u);

    const stagingWithUpdate = runInstaller(['--update', '--certbot-staging']);
    assert.equal(stagingWithUpdate.status, 2);
    assert.match(stagingWithUpdate.stderr, /only valid for a fresh install/u);
  },
);

test(
  'install.sh: certbot renew --dry-run не ждёт случайную задержку',
  { skip: !BASH_AVAILABLE },
  () => {
    const source = readFileSync(INSTALLER, 'utf8');
    assert.match(source, /certbot renew --dry-run --no-random-sleep-on-renew/u);
  },
);

test('install.sh: Debian 13 ставит MariaDB 11.8 LTS из репозитория Debian', () => {
  const source = readFileSync(INSTALLER, 'utf8');
  assert.match(source, /\[ "\$OS_ID" = debian \] && \[ "\$OS_VERSION_ID" = 13 \]/u);
  assert.match(source, /MariaDB 11\.8 LTS/u);
  assert.match(source, /\*11\.4\.\* \| \*11\.8\.\*\)/u);
  assert.match(source, /mariadb-server-version=11\.4/u);
});

test('install.sh: Ubuntu 26.04 ставит MariaDB 11.8 LTS из репозитория Ubuntu', () => {
  const source = readFileSync(INSTALLER, 'utf8');
  assert.match(source, /\[ "\$OS_ID" = ubuntu \] && \[ "\$OS_VERSION_ID" = 26\.04 \]/u);
  assert.match(source, /MariaDB 11\.8 LTS \(Ubuntu repositories\)/u);
  assert.match(source, /Installing MariaDB 11\.8 LTS from Ubuntu repositories/u);
});
