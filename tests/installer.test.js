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

test('install.sh: nginx-шаблон — TLS только ECDHE+AEAD и JSON-ошибки самого nginx', () => {
  const source = readFileSync(INSTALLER, 'utf8');
  assert.match(source, /ssl_protocols TLSv1\.2 TLSv1\.3;/u);
  assert.match(source, /ssl_ciphers 'ECDHE\+AESGCM:ECDHE\+CHACHA20';/u);
  assert.match(source, /ssl_prefer_server_ciphers on;/u);
  assert.equal(source.includes('ssl_prefer_server_ciphers off;'), false);
  for (const page of [
    'error_page 400 @fw_400;',
    'error_page 405 @fw_405;',
    'error_page 413 @fw_413;',
    'error_page 414 /__fw_414;',
    'error_page 429 @fw_429;',
  ]) {
    assert.ok(source.includes(page), `нет директивы ${page}`);
  }
  // 414 приходит с пустым r->uri: только внутренний URI-локейшн, не named.
  assert.match(source, /location = \/__fw_414 \{\r?\n {8}internal;/u);
  assert.equal(source.includes('location @fw_414'), false);
  assert.match(source, /return 400 '\{"error":"invalid_request"\}';/u);
  assert.match(source, /return 413 '\{"error":"payload_too_large"\}';/u);
  assert.match(source, /return 414 '\{"error":"invalid_request"\}';/u);
  assert.match(source, /return 429 '\{"error":"rate_limited"\}';/u);
  assert.match(source, /add_header Retry-After "3" always;/u);
  // Пост-проверка установки: CBC-набор отклонён, ECDHE+AEAD согласуется.
  assert.match(source, /-tls1_2 -cipher AES128-SHA/u);
  assert.match(source, /Cipher \*: \*ECDHE-\(ECDSA\|RSA\)-/u);
});

test('install.sh: --update перерисовывает nginx-шаблон и обновляет копию установщика', () => {
  const source = readFileSync(INSTALLER, 'utf8');
  // При --update сайт nginx остаётся от прошлой версии: run_update вызывает
  // update_nginx_config до verify_public и сохраняет прежний файл для отката.
  const updateStart = source.indexOf('run_update() {');
  const updateEnd = source.indexOf('run_uninstall() {');
  assert.notEqual(updateStart, -1, 'нет run_update');
  assert.notEqual(updateEnd, -1, 'нет run_uninstall');
  const updateBody = source.slice(updateStart, updateEnd);
  assert.match(updateBody, /check_local_api\r?\n {2}update_nginx_config\r?\n {2}verify_public/u);
  assert.match(source, /^update_nginx_config\(\) \{$/mu);
  assert.ok(source.includes('NGINX_BACKUP="${WORK_DIR}/fivewords.nginx.bak"'));
  assert.match(source, /\[ "\$NGINX_RENDERED" = 1 \] && \[ -n "\$NGINX_BACKUP" \]/u);
  // --update из установленной копии (SELF == INSTALLED_BIN) берёт установщик
  // из развёрнутого релиза: следующий апдейт идёт уже новым установщиком.
  assert.ok(source.includes('source="${APP_DIR}/deploy/install.sh"'));
  assert.match(source, /\[ "\$SELF_UPDATED" = 1 \]/u);
});

test('install.sh: W-14 — CERT_CREATED без опечатки, откат обновления сохраняет enabled юнита', () => {
  const source = readFileSync(INSTALLER, 'utf8');
  // Опечатка CREATED_CERT оставляла флаг сертификата нулём — он не удалялся откатом.
  assert.equal(source.includes('CREATED_CERT'), false);
  assert.match(source, /obtain_certificate\(\) \{[\s\S]*?CERT_CREATED=1/u);
  assert.match(source, /UNIT_WAS_ENABLED=0/u);
  assert.match(source, /systemctl is-enabled --quiet fivewords/u);
  const rollbackStart = source.indexOf('rollback() {');
  const rollbackEnd = source.indexOf('on_error() {');
  assert.notEqual(rollbackStart, -1, 'нет rollback');
  assert.notEqual(rollbackEnd, -1, 'нет on_error');
  const rollbackBody = source.slice(rollbackStart, rollbackEnd);
  assert.match(rollbackBody, /if \[ "\$CERT_CREATED" = 1 \] && command -v certbot/u);
  assert.match(rollbackBody, /if \[ "\$UNIT_WAS_ENABLED" = 1 \]; then/u);
  assert.match(rollbackBody, /restored the previous systemd unit/u);
});

test('install.sh: W-16/W-18 — mariadb_repo_setup скачивается в WORK_DIR и проверяется по SHA-256', () => {
  const source = readFileSync(INSTALLER, 'utf8');
  assert.equal(source.includes('/tmp/mariadb_repo_setup'), false);
  assert.match(
    source,
    /readonly MARIADB_SETUP_URL="https:\/\/r\.mariadb\.com\/downloads\/mariadb_repo_setup"/u,
  );
  assert.match(source, /readonly MARIADB_SETUP_SHA256="[0-9a-f]{64}"/u);
  assert.match(source, /setup_script="\$\(mktemp "\$\{WORK_DIR\}\/mariadb_repo_setup\.XXXXXX"\)"/u);
  const start = source.indexOf('install_mariadb() {');
  const end = source.indexOf('install_systemd_unit() {');
  assert.notEqual(start, -1, 'нет install_mariadb');
  assert.notEqual(end, -1, 'нет install_systemd_unit');
  const body = source.slice(start, end);
  assert.match(body, /if \[ "\$actual_sha" != "\$MARIADB_SETUP_SHA256" \]; then/u);
  // Сверка SHA-256 идёт до запуска скрипта от root.
  assert.ok(body.indexOf('MARIADB_SETUP_SHA256') < body.indexOf('bash "$setup_script"'));
});

test('install.sh: W-15 — редирект HTTP → HTTPS строится из домена, а не из Host', () => {
  const source = readFileSync(INSTALLER, 'utf8');
  assert.equal(source.includes('https://$host$request_uri'), false);
  assert.equal(source.includes('return 301 https://${DOMAIN}\\$request_uri;'), true);
});

test('install.sh: W-17 — закреплённая копия установщика не заменяется копией из архива', () => {
  const source = readFileSync(INSTALLER, 'utf8');
  assert.match(source, /^installer_is_pinned\(\) \{$/mu);
  // Закреплённость определяется по значению объявления: 64 hex-символа SHA-256
  // архива против ссылки на нулевую заглушку в архивной копии.
  assert.match(source, /^readonly SOURCE_SHA256="\$\{SOURCE_SHA256_PLACEHOLDER\}"$/mu);
  assert.match(source, /line="\$\(grep -m1 '\^readonly SOURCE_SHA256=' "\$file"/u);
  assert.match(source, /\^readonly SOURCE_SHA256="\[0-9a-f\]\{64\}"\$/u);
  const start = source.indexOf('install_self_copy() {');
  const end = source.indexOf('run_install() {');
  assert.notEqual(start, -1, 'нет install_self_copy');
  assert.notEqual(end, -1, 'нет run_install');
  const body = source.slice(start, end);
  assert.match(body, /installer_is_pinned "\$INSTALLED_BIN"/u);
  assert.match(body, /! installer_is_pinned "\$source"/u);
  assert.match(body, /stays pinned to its release/u);
});

test('install.sh: W-11 — --uninstall убирает certbot deploy-hook и ACME-каталог', () => {
  const source = readFileSync(INSTALLER, 'utf8');
  const start = source.indexOf('run_uninstall() {');
  const end = source.indexOf('print_plan() {');
  assert.notEqual(start, -1, 'нет run_uninstall');
  assert.notEqual(end, -1, 'нет print_plan');
  const body = source.slice(start, end);
  assert.match(
    body,
    /rm -f \/etc\/letsencrypt\/renewal-hooks\/deploy\/fivewords-reload-nginx\.sh/u,
  );
  assert.match(body, /rmdir \/var\/www\/fivewords-acme/u);
});
