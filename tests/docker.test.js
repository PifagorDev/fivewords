// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const UP = join(REPO_ROOT, 'deploy', 'docker', 'up.sh');
const BASH_AVAILABLE = spawnSync('bash', ['--version'], { stdio: 'ignore' }).status === 0;

function read(relative) {
  return readFileSync(join(REPO_ROOT, relative), 'utf8');
}

function runUp(args, env = {}) {
  return spawnSync('bash', [UP, ...args], {
    encoding: 'utf8',
    env: { ...process.env, INSTALL_LANG: 'en', ...env },
  });
}

test('docker: обязательные файлы комплекта на месте', () => {
  const files = [
    'Dockerfile',
    '.dockerignore',
    'compose.yaml',
    'compose.proxy.yaml',
    'compose.caddy.yaml',
    'deploy/docker/Caddyfile',
    'deploy/docker/up.sh',
    'deploy/docker/init-00-charset.sql',
    'deploy/docker/init-02-grants.sql',
    'deploy/docker/snippets/nginx.conf',
    'deploy/docker/snippets/Caddyfile',
    'deploy/docker/snippets/traefik.yml',
    'docs/DOCKER.md',
    'docs/DOCKER.ru.md',
  ];
  for (const file of files) {
    assert.equal(existsSync(join(REPO_ROOT, file)), true, `нет файла ${file}`);
  }
});

test('docker: Dockerfile — закреплённый Node slim, non-root, runtime-only', () => {
  const dockerfile = read('Dockerfile');
  assert.match(dockerfile, /^FROM node:26\.14\.0-bookworm-slim$/mu);
  assert.match(dockerfile, /^USER node$/mu);
  assert.match(dockerfile, /npm ci --omit=dev/u);
  assert.match(dockerfile, /^HEALTHCHECK /mu);
  assert.equal(
    /^\s*(COPY|ADD)\s+.*\.env/mu.test(dockerfile),
    false,
    'Dockerfile не должен копировать .env',
  );
});

test('docker: .dockerignore исключает секреты и лишние каталоги', () => {
  const ignore = read('.dockerignore').split(/\r?\n/u);
  for (const pattern of [
    '.git',
    'node_modules',
    'tests',
    'docs',
    'deploy',
    '.env',
    '.env.*',
    'words/source',
  ]) {
    assert.ok(ignore.includes(pattern), `нет шаблона ${pattern}`);
  }
});

test('docker: базовый compose изолирован — без container_name и без публикации портов', () => {
  const compose = read('compose.yaml');
  assert.match(compose, /^name: fivewords$/mu);
  assert.equal(/\bcontainer_name\b/u.test(compose), false);
  assert.equal(/\n\s+ports:/u.test(compose), false, 'порты должны публиковаться только оверлеями');
  assert.match(compose, /HOST: 0\.0\.0\.0/u);
  assert.match(compose, /DB_HOST: db/u);
  assert.match(compose, /read_only: true/u);
  assert.match(compose, /cap_drop:\n\s+- ALL/u);
  assert.match(compose, /no-new-privileges:true/u);
  assert.match(compose, /image: mariadb:11\.4/u);
  assert.match(compose, /MARIADB_DATABASE: fivewords/u);
  assert.match(compose, /MARIADB_USER: fivewords_app/u);
  assert.match(compose, /--event-scheduler=ON/u);
  assert.match(compose, /--skip-log-bin/u);
  for (const init of ['init-00-charset.sql', 'deploy/schema.sql', 'init-02-grants.sql']) {
    assert.ok(compose.includes(init), `нет init-скрипта ${init}`);
  }
  assert.match(compose, /DB_PASSWORD: \$\{DB_PASSWORD:\?/u);
  assert.match(compose, /SERVER_SECRET: \$\{SERVER_SECRET:\?/u);
});

test('docker: оверлеи — proxy только на loopback, caddy с 80/443', () => {
  const proxy = read('compose.proxy.yaml');
  assert.match(proxy, /127\.0\.0\.1:\$\{APP_PORT:-3000\}:3000/u);
  const caddy = read('compose.caddy.yaml');
  assert.match(caddy, /image: caddy:2\.10\.2-alpine/u);
  assert.match(caddy, /['"]80:80['"]/u);
  assert.match(caddy, /['"]443:443['"]/u);
  assert.match(caddy, /DOMAIN: \$\{DOMAIN:\?/u);
  assert.match(caddy, /deploy\/docker\/Caddyfile/u);
  assert.match(read('deploy/docker/Caddyfile'), /reverse_proxy app:3000/u);
});

test('docker: nginx-сниппет и up.sh — TLS ECDHE+AEAD и JSON-ошибки nginx', () => {
  for (const file of ['deploy/docker/snippets/nginx.conf', 'deploy/docker/up.sh']) {
    const source = read(file);
    assert.match(source, /ssl_protocols TLSv1\.2 TLSv1\.3;/u, file);
    assert.match(source, /ssl_ciphers 'ECDHE\+AESGCM:ECDHE\+CHACHA20';/u, file);
    assert.match(source, /ssl_prefer_server_ciphers on;/u, file);
    assert.equal(source.includes('ssl_prefer_server_ciphers off;'), false, file);
    for (const page of [
      'error_page 400 @fw_400;',
      'error_page 405 @fw_405;',
      'error_page 413 @fw_413;',
      'error_page 414 /__fw_414;',
      'error_page 429 @fw_429;',
    ]) {
      assert.ok(source.includes(page), `${file}: нет директивы ${page}`);
    }
    // 414 приходит с пустым r->uri: только внутренний URI-локейшн, не named.
    assert.match(source, /location = \/__fw_414 \{\r?\n {8}internal;/u, file);
    assert.equal(source.includes('location @fw_414'), false, file);
    assert.ok(source.includes('return 413 \'{"error":"payload_too_large"}\';'), file);
  }
  const up = read('deploy/docker/up.sh');
  assert.equal(up.split('location @fw_413 {').length - 1, 2, 'в up.sh два nginx-шаблона');
});

test('docker: init-гранты сужают права пользователя % до secrets', () => {
  const grants = read('deploy/docker/init-02-grants.sql');
  assert.match(grants, /REVOKE ALL PRIVILEGES ON `fivewords`\.\* FROM 'fivewords_app'@'%'/u);
  assert.match(
    grants,
    /GRANT SELECT, INSERT, UPDATE, DELETE ON `fivewords`\.`secrets` TO 'fivewords_app'@'%'/u,
  );
});

test(
  'docker: up.sh — синтаксис bash корректен и переводы строк LF',
  { skip: !BASH_AVAILABLE },
  () => {
    const source = readFileSync(UP, 'utf8');
    assert.equal(source.includes('\r'), false, 'в up.sh не должно быть CRLF');
    const result = spawnSync('bash', ['-n', UP], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  },
);

test(
  'docker: up.sh — справка EN/RU и отказ на неверные аргументы',
  { skip: !BASH_AVAILABLE },
  () => {
    const helpEn = runUp(['--help']);
    assert.equal(helpEn.status, 0, helpEn.stderr);
    assert.match(helpEn.stdout, /up\.sh <domain>/u);
    const helpRu = runUp(['--help'], { INSTALL_LANG: 'ru' });
    assert.equal(helpRu.status, 0, helpRu.stderr);
    assert.match(helpRu.stdout, /Использование:/u);
    const bad = runUp(['--unknown-flag']);
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /unknown option/u);
    const volumesOnly = runUp(['--volumes']);
    assert.notEqual(volumesOnly.status, 0);
    assert.match(volumesOnly.stderr, /--down/u);
  },
);

test(
  'docker: up.sh — --setup-nginx только при запуске, готовые сниппеты и безопасный откат',
  { skip: !BASH_AVAILABLE },
  () => {
    const source = read('deploy/docker/up.sh');
    const helpEn = runUp(['--help']);
    assert.match(helpEn.stdout, /--setup-nginx/u);
    const helpRu = runUp(['--help'], { INSTALL_LANG: 'ru' });
    assert.match(helpRu.stdout, /--setup-nginx/u);
    const downConflict = runUp(['--setup-nginx', '--down']);
    assert.notEqual(downConflict.status, 0);
    assert.match(downConflict.stderr, /--setup-nginx/u);
    assert.match(source, /write_ready_snippets/u);
    assert.match(source, /\.fivewords-snippets/u);
    assert.match(source, /SNIPPETS_DIR/u);
    assert.match(source, /Managed by fivewords up\.sh \(--setup-nginx\)/u);
    assert.match(source, /refusing to overwrite existing nginx file/u);
    assert.match(source, /nginx -t/u);
    assert.match(source, /certbot --nginx -d "\$DOMAIN"/u);
    assert.match(source, /check_ok=0/u);
    assert.match(source, /rollback_nginx/u);
    assert.match(read('.gitignore'), /^\.fivewords-snippets\/$/mu);
  },
);

test('docker: шаблоны nginx подсказывают про open redirect из Host (W-15)', () => {
  const snippet = read('deploy/docker/snippets/nginx.conf');
  assert.match(snippet, /open redirect/u);
  const up = read('deploy/docker/up.sh');
  assert.equal(up.split('avoid an open redirect').length - 1, 2, 'в up.sh два nginx-шаблона');
  const manual = read('deploy/nginx.conf');
  assert.match(manual, /open redirect/u);
});
