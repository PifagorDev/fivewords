#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
#
# up.sh — запуск Five Words в Docker (одна команда).
#
# Режим выбирается автоматически по занятости портов 80/443:
#   «под ключ» (caddy) — порты свободны: приложение + MariaDB + Caddy (HTTPS сам);
#   «рядом с чужим прокси» (proxy) — порты заняты: приложение на 127.0.0.1:<порт>,
#     чужие nginx/Caddy/Traefik не трогаются, нужен только сниппет из deploy/docker/snippets/.
#
# Примеры:
#   ./deploy/docker/up.sh secret.example.com     # установка или обновление
#   ./deploy/docker/up.sh --down                 # остановить (данные БД сохраняются)
#   ./deploy/docker/up.sh --down --volumes       # остановить и удалить данные
#   ./deploy/docker/up.sh --help
#
# Пароли и SERVER_SECRET генерируются в .env (0600) и никогда не печатаются.
# Никакого «curl | bash»: скрипт лежит в репозитории и запускается как файл.

set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/../.." && pwd)"
cd "$REPO_ROOT"

ENV_FILE="${REPO_ROOT}/.env"

# Язык сообщений: английский по умолчанию; русский при локали ru_* или INSTALL_LANG=ru.
RAW_LOCALE="${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}"
UI_LANG=en
case "${INSTALL_LANG:-$RAW_LOCALE}" in
  ru*) UI_LANG=ru ;;
esac
L() {
  if [ "$UI_LANG" = ru ]; then
    printf '%s' "$2"
  else
    printf '%s' "$1"
  fi
}
say() { printf '%s\n' "$*"; }
die() {
  printf '%s\n' "$*" >&2
  exit 1
}

usage() {
  if [ "$UI_LANG" = ru ]; then
    cat <<'EOF'
Five Words в Docker — одна команда.

Использование:
  ./deploy/docker/up.sh <домен>          установить или обновить (режим выберется сам)
  ./deploy/docker/up.sh <домен> --setup-nginx
                                         в режиме proxy также добавить сайт в nginx хоста
                                         (свой файл, nginx -t, откат при ошибке, certbot)
  ./deploy/docker/up.sh --down           остановить и удалить контейнеры (данные БД остаются)
  ./deploy/docker/up.sh --down --volumes остановить и удалить также данные БД и сертификаты
  ./deploy/docker/up.sh --help           эта справка

Как выбирается режим (по занятости портов 80/443):
  · свободны  → «под ключ»: приложение + MariaDB + Caddy (сертификат Let's Encrypt сам);
  · заняты    → «рядом с чужим прокси»: приложение на 127.0.0.1:<порт>, порты 80/443
                не трогаются; готовые сниппеты с подставленным доменом сохраняются
                в .fivewords-snippets/; с --setup-nginx сайт в nginx хоста настраивается
                автоматически (нужны root/sudo, установленные nginx и certbot).

Требования: Docker Engine с плагином compose (docker compose version), openssl для
генерации секретов на первом запуске. Переменные APP_LANG и MAX_SECRETS можно задать
в .env (по умолчанию en и 50000). Секреты генерируются в .env (0600) и не печатаются.
EOF
  else
    cat <<'EOF'
Five Words in Docker — one command.

Usage:
  ./deploy/docker/up.sh <domain>          install or update (the mode is chosen automatically)
  ./deploy/docker/up.sh <domain> --setup-nginx
                                          in proxy mode also add the site to the host nginx
                                          (own file, nginx -t, rollback on failure, certbot)
  ./deploy/docker/up.sh --down            stop and remove containers (database data is kept)
  ./deploy/docker/up.sh --down --volumes  stop and also remove database data and certificates
  ./deploy/docker/up.sh --help            this help

How the mode is chosen (by ports 80/443):
  · free    → turnkey: app + MariaDB + Caddy (Let's Encrypt certificate is automatic);
  · busy    → next to your existing proxy: app on 127.0.0.1:<port>, ports 80/443 are
              left alone; ready snippets with your domain filled in are saved to
              .fivewords-snippets/; with --setup-nginx the site in the host nginx is
              configured automatically (requires root/sudo, installed nginx and certbot).

Requirements: Docker Engine with the compose plugin (docker compose version) and openssl
for first-run secret generation. APP_LANG and MAX_SECRETS can be set in .env (defaults:
en and 50000). Secrets are generated into .env (0600) and never printed.
EOF
  fi
}

env_get() {
  local key="$1"
  if [ -f "$ENV_FILE" ]; then
    sed -n "s/^${key}=//p" "$ENV_FILE" | tail -n 1
  fi
}

set_env() {
  local key="$1" value="$2" tmp
  tmp="$(umask 077 && mktemp)"
  if [ -f "$ENV_FILE" ]; then
    awk -v k="$key" -v v="$value" '
      BEGIN { done = 0 }
      $0 ~ "^" k "=" { if (!done) { print k "=" v; done = 1 } ; next }
      { print }
      END { if (!done) print k "=" v }
    ' "$ENV_FILE" >"$tmp"
  else
    printf '%s=%s\n' "$key" "$value" >"$tmp"
  fi
  mv -f "$tmp" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
}

random_secret() {
  openssl rand -base64 32 | tr '+/' '-_' | tr -d '='
}

port_busy() {
  local port="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -ltnH 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]${port}$"
  elif command -v netstat >/dev/null 2>&1; then
    netstat -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]${port}$"
  else
    (exec 3<>"/dev/tcp/127.0.0.1/${port}") 2>/dev/null
  fi
}

validate_domain() {
  local domain="$1"
  if ! printf '%s' "$domain" | grep -Eq '^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$'; then
    die "$(L "invalid domain: ${domain}" "некорректный домен: ${domain}")"
  fi
}

require_docker() {
  command -v docker >/dev/null 2>&1 ||
    die "$(L "docker is not installed: install Docker Engine and the compose plugin first" "docker не установлен: сначала установите Docker Engine и плагин compose")"
  docker compose version >/dev/null 2>&1 ||
    die "$(L "the Docker compose plugin is missing (docker compose version failed)" "нет плагина compose (docker compose version не работает)")"
  if ! docker info >/dev/null 2>&1; then
    die "$(L "no access to the Docker daemon: run as root, with sudo, or add the user to the docker group" "нет доступа к демону Docker: запустите от root, через sudo или добавьте пользователя в группу docker")"
  fi
}

compose_files() {
  local mode="$1"
  COMPOSE_FILES=(-f "${REPO_ROOT}/compose.yaml")
  case "$mode" in
    caddy) COMPOSE_FILES+=(-f "${REPO_ROOT}/compose.caddy.yaml") ;;
    proxy) COMPOSE_FILES+=(-f "${REPO_ROOT}/compose.proxy.yaml") ;;
    *) die "unknown COMPOSE_MODE: ${mode}" ;;
  esac
}

SNIPPETS_DIR="${REPO_ROOT}/.fivewords-snippets"

write_ready_snippets() {
  mkdir -p "$SNIPPETS_DIR"
  cat >"${SNIPPETS_DIR}/nginx.conf" <<EOF
# Generated by deploy/docker/up.sh for ${DOMAIN} (app on 127.0.0.1:${APP_PORT}).
# Copy to /etc/nginx/sites-available/fivewords-${DOMAIN}.conf, enable it, then:
#   sudo nginx -t && sudo systemctl reload nginx
#   sudo certbot --nginx -d ${DOMAIN} --redirect
# certbot adds an HTTP -> HTTPS redirect built from the Host header (\$host);
# replace its `return 301` with https://${DOMAIN}\$request_uri to avoid an open redirect.
# Zone for limit_conn lives in the http context: this file is included into http.
limit_conn_zone \$binary_remote_addr zone=fivewords_conn:10m;
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN};

    server_tokens off;
    access_log off;
    error_log stderr crit;

    # TLS: certbot --nginx adds listen 443 ssl and the certificate to this block.
    # TLS 1.2 allows only ECDHE+AEAD suites (no CBC/non-PFS); TLS 1.3 keeps its
    # default AEAD suites.
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers 'ECDHE+AESGCM:ECDHE+CHACHA20';
    ssl_prefer_server_ciphers on;

    client_max_body_size 16k;

    # Cap simultaneous connections per IP: the Dialogue long-poll holds a
    # connection up to 25 s; 32 is enough for a browser or an office NAT.
    limit_conn fivewords_conn 32;
    limit_conn_status 429;

    # Errors generated by nginx itself (bad request, long URI, body over 16 KB,
    # TRACE, limit_conn) use the same generic JSON as the application: no nginx
    # HTML pages, Cache-Control: no-store and security headers included.
    error_page 400 @fw_400;
    error_page 405 @fw_405;
    error_page 413 @fw_413;
    error_page 414 /__fw_414;
    error_page 429 @fw_429;

    location @fw_400 {
        default_type application/json;
        add_header Cache-Control "no-store" always;
        add_header Content-Security-Policy "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
        add_header Referrer-Policy "no-referrer" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Cross-Origin-Opener-Policy "same-origin" always;
        add_header Cross-Origin-Resource-Policy "same-origin" always;
        add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
        add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
        return 400 '{"error":"invalid_request"}';
    }

    location @fw_405 {
        default_type application/json;
        add_header Cache-Control "no-store" always;
        add_header Content-Security-Policy "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
        add_header Referrer-Policy "no-referrer" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Cross-Origin-Opener-Policy "same-origin" always;
        add_header Cross-Origin-Resource-Policy "same-origin" always;
        add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
        add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
        return 405 '{"error":"invalid_request"}';
    }

    location @fw_413 {
        default_type application/json;
        add_header Cache-Control "no-store" always;
        add_header Content-Security-Policy "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
        add_header Referrer-Policy "no-referrer" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Cross-Origin-Opener-Policy "same-origin" always;
        add_header Cross-Origin-Resource-Policy "same-origin" always;
        add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
        add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
        return 413 '{"error":"payload_too_large"}';
    }

    # With 414 (request line longer than the buffer) r->uri is still empty:
    # a named location would give 500, so an internal URI location is used.
    location = /__fw_414 {
        internal;
        default_type application/json;
        add_header Cache-Control "no-store" always;
        add_header Content-Security-Policy "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
        add_header Referrer-Policy "no-referrer" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Cross-Origin-Opener-Policy "same-origin" always;
        add_header Cross-Origin-Resource-Policy "same-origin" always;
        add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
        add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
        return 414 '{"error":"invalid_request"}';
    }

    location @fw_429 {
        default_type application/json;
        add_header Cache-Control "no-store" always;
        add_header Content-Security-Policy "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
        add_header Referrer-Policy "no-referrer" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Cross-Origin-Opener-Policy "same-origin" always;
        add_header Cross-Origin-Resource-Policy "same-origin" always;
        add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
        add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
        add_header Retry-After "3" always;
        return 429 '{"error":"rate_limited"}';
    }

    location / {
        proxy_pass http://127.0.0.1:${APP_PORT};
        proxy_http_version 1.1;

        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-Real-IP \$remote_addr;

        proxy_read_timeout 30s;
    }
}
EOF
  cat >"${SNIPPETS_DIR}/Caddyfile" <<EOF
# Generated by deploy/docker/up.sh for ${DOMAIN} (app on 127.0.0.1:${APP_PORT}).
${DOMAIN} {
    encode zstd gzip
    reverse_proxy 127.0.0.1:${APP_PORT}
}
EOF
  cat >"${SNIPPETS_DIR}/traefik.yml" <<EOF
# Generated by deploy/docker/up.sh for ${DOMAIN} (app on 127.0.0.1:${APP_PORT}).
# Replace entryPoints/certResolver with your own; see docs/DOCKER.md.
http:
  routers:
    fivewords:
      rule: 'Host(\`${DOMAIN}\`)'
      entryPoints:
        - websecure
      service: fivewords
      tls:
        certResolver: letsencrypt
  services:
    fivewords:
      loadBalancer:
        servers:
          - url: 'http://127.0.0.1:${APP_PORT}'
EOF
  chmod 755 "$SNIPPETS_DIR"
  chmod 644 "${SNIPPETS_DIR}/nginx.conf" "${SNIPPETS_DIR}/Caddyfile" "${SNIPPETS_DIR}/traefik.yml"
}

check_setup_nginx() {
  if [ "$(id -u)" != 0 ]; then
    die "$(L "--setup-nginx must be run as root (use sudo) so it can add an nginx site and run certbot" "для --setup-nginx нужны права root (запустите через sudo), чтобы добавить сайт nginx и запустить certbot")"
  fi
  command -v nginx >/dev/null 2>&1 ||
    die "$(L "--setup-nginx requires nginx installed on the host (not only in Docker)" "--setup-nginx требует установленный на хосте nginx (не только в Docker)")"
  systemctl is-active --quiet nginx 2>/dev/null ||
    die "$(L "--setup-nginx requires a running host nginx (systemctl is-active nginx failed)" "--setup-nginx требует запущенный nginx на хосте (systemctl is-active nginx не прошёл)")"
  command -v certbot >/dev/null 2>&1 ||
    die "$(L "--setup-nginx requires certbot with the nginx plugin (e.g.: apt install certbot python3-certbot-nginx)" "--setup-nginx требует certbot с плагином nginx (например: apt install certbot python3-certbot-nginx)")"
  command -v curl >/dev/null 2>&1 ||
    die "$(L "--setup-nginx requires curl for local checks" "для --setup-nginx нужен curl для локальных проверок")"
  if [ -d /etc/nginx/sites-available ] && [ -d /etc/nginx/sites-enabled ] &&
    grep -Eq 'include[[:space:]]+.*sites-enabled/' /etc/nginx/nginx.conf /etc/nginx/conf.d/*.conf 2>/dev/null; then
    NGINX_SITE_FILE="/etc/nginx/sites-available/fivewords-${DOMAIN}.conf"
    NGINX_SITE_LINK="/etc/nginx/sites-enabled/fivewords-${DOMAIN}.conf"
  elif [ -d /etc/nginx/conf.d ] && grep -Eq 'include[[:space:]]+.*conf\.d/' /etc/nginx/nginx.conf 2>/dev/null; then
    NGINX_SITE_FILE="/etc/nginx/conf.d/fivewords-${DOMAIN}.conf"
    NGINX_SITE_LINK=""
  else
    die "$(L "--setup-nginx cannot find a standard included nginx directory (sites-enabled or conf.d); add the snippet from .fivewords-snippets/nginx.conf manually" "--setup-nginx не нашёл стандартный подключаемый каталог nginx (sites-enabled или conf.d); добавьте сниппет из .fivewords-snippets/nginx.conf вручную")"
  fi
  if [ -e "$NGINX_SITE_FILE" ] && [ ! -f "$NGINX_SITE_FILE" ]; then
    die "$(L "refusing to touch existing nginx path ${NGINX_SITE_FILE} (not a regular file)" "отказ трогать существующий путь nginx ${NGINX_SITE_FILE} (это не обычный файл)")"
  fi
  if [ -f "$NGINX_SITE_FILE" ] && ! grep -q 'Managed by fivewords up.sh (--setup-nginx)' "$NGINX_SITE_FILE" 2>/dev/null; then
    if ! grep -Fq "server_name ${DOMAIN};" "$NGINX_SITE_FILE" 2>/dev/null ||
      ! grep -Fq 'proxy_pass http://127.0.0.1:' "$NGINX_SITE_FILE" 2>/dev/null ||
      ! grep -Fq 'X-Forwarded-For $remote_addr' "$NGINX_SITE_FILE" 2>/dev/null; then
      die "$(L "refusing to overwrite existing nginx file ${NGINX_SITE_FILE} (not created by up.sh); use the snippet manually" "отказ перезаписывать существующий файл nginx ${NGINX_SITE_FILE} (создан не up.sh); используйте сниппет вручную")"
    fi
  fi
  if [ -n "$NGINX_SITE_LINK" ]; then
    if [ -L "$NGINX_SITE_LINK" ] && [ "$(readlink "$NGINX_SITE_LINK" 2>/dev/null || true)" != "$NGINX_SITE_FILE" ]; then
      die "$(L "refusing to replace existing nginx symlink ${NGINX_SITE_LINK} that points elsewhere" "отказ заменять существующий симлинк nginx ${NGINX_SITE_LINK}, указывающий в другое место")"
    fi
    if [ -e "$NGINX_SITE_LINK" ] && [ ! -L "$NGINX_SITE_LINK" ]; then
      die "$(L "refusing to touch existing nginx file ${NGINX_SITE_LINK} (not a symlink created by up.sh)" "отказ трогать существующий файл nginx ${NGINX_SITE_LINK} (это не симлинк, созданный up.sh)")"
    fi
  fi
}

setup_nginx() {
  local backup="" file_existed=0 link_created=0 wrote_file=0
  if [ -f "$NGINX_SITE_FILE" ]; then
    file_existed=1
    if grep -q 'Managed by fivewords up.sh (--setup-nginx)' "$NGINX_SITE_FILE" 2>/dev/null; then
      wrote_file=1
      backup="$(mktemp /tmp/fivewords-nginx.XXXXXX)"
      cp -a "$NGINX_SITE_FILE" "$backup"
    fi
  else
    wrote_file=1
  fi

  rollback_nginx() {
    if [ "$wrote_file" = 1 ]; then
      if [ "$file_existed" = 1 ] && [ -n "$backup" ] && [ -f "$backup" ]; then
        cp -a "$backup" "$NGINX_SITE_FILE" 2>/dev/null || true
      else
        rm -f "$NGINX_SITE_FILE" 2>/dev/null || true
      fi
    fi
    if [ "$link_created" = 1 ] && [ -n "$NGINX_SITE_LINK" ]; then
      rm -f "$NGINX_SITE_LINK" 2>/dev/null || true
    fi
    [ -n "$backup" ] && rm -f "$backup" 2>/dev/null || true
    nginx -t >/dev/null 2>&1 && systemctl reload nginx >/dev/null 2>&1 || true
  }

  if [ "$wrote_file" = 1 ]; then
    cat >"$NGINX_SITE_FILE" <<EOF
# Managed by fivewords up.sh (--setup-nginx).
# Site for ${DOMAIN}; app on 127.0.0.1:${APP_PORT}.
# Zone for limit_conn lives in the http context: this file is included into http.
limit_conn_zone \$binary_remote_addr zone=fivewords_conn:10m;
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN};

    server_tokens off;
    access_log off;
    error_log stderr crit;

    # TLS: certbot --nginx adds listen 443 ssl and the certificate to this block.
    # TLS 1.2 allows only ECDHE+AEAD suites (no CBC/non-PFS); TLS 1.3 keeps its
    # default AEAD suites.
    # The HTTP -> HTTPS redirect certbot adds is built from the Host header
    # (\$host); replace its `return 301` with https://${DOMAIN}\$request_uri
    # to avoid an open redirect.
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers 'ECDHE+AESGCM:ECDHE+CHACHA20';
    ssl_prefer_server_ciphers on;

    client_max_body_size 16k;

    # Cap simultaneous connections per IP: the Dialogue long-poll holds a
    # connection up to 25 s; 32 is enough for a browser or an office NAT.
    limit_conn fivewords_conn 32;
    limit_conn_status 429;

    # Errors generated by nginx itself (bad request, long URI, body over 16 KB,
    # TRACE, limit_conn) use the same generic JSON as the application: no nginx
    # HTML pages, Cache-Control: no-store and security headers included.
    error_page 400 @fw_400;
    error_page 405 @fw_405;
    error_page 413 @fw_413;
    error_page 414 /__fw_414;
    error_page 429 @fw_429;

    location @fw_400 {
        default_type application/json;
        add_header Cache-Control "no-store" always;
        add_header Content-Security-Policy "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
        add_header Referrer-Policy "no-referrer" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Cross-Origin-Opener-Policy "same-origin" always;
        add_header Cross-Origin-Resource-Policy "same-origin" always;
        add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
        add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
        return 400 '{"error":"invalid_request"}';
    }

    location @fw_405 {
        default_type application/json;
        add_header Cache-Control "no-store" always;
        add_header Content-Security-Policy "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
        add_header Referrer-Policy "no-referrer" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Cross-Origin-Opener-Policy "same-origin" always;
        add_header Cross-Origin-Resource-Policy "same-origin" always;
        add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
        add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
        return 405 '{"error":"invalid_request"}';
    }

    location @fw_413 {
        default_type application/json;
        add_header Cache-Control "no-store" always;
        add_header Content-Security-Policy "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
        add_header Referrer-Policy "no-referrer" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Cross-Origin-Opener-Policy "same-origin" always;
        add_header Cross-Origin-Resource-Policy "same-origin" always;
        add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
        add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
        return 413 '{"error":"payload_too_large"}';
    }

    # With 414 (request line longer than the buffer) r->uri is still empty:
    # a named location would give 500, so an internal URI location is used.
    location = /__fw_414 {
        internal;
        default_type application/json;
        add_header Cache-Control "no-store" always;
        add_header Content-Security-Policy "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
        add_header Referrer-Policy "no-referrer" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Cross-Origin-Opener-Policy "same-origin" always;
        add_header Cross-Origin-Resource-Policy "same-origin" always;
        add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
        add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
        return 414 '{"error":"invalid_request"}';
    }

    location @fw_429 {
        default_type application/json;
        add_header Cache-Control "no-store" always;
        add_header Content-Security-Policy "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
        add_header Referrer-Policy "no-referrer" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Cross-Origin-Opener-Policy "same-origin" always;
        add_header Cross-Origin-Resource-Policy "same-origin" always;
        add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
        add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
        add_header Retry-After "3" always;
        return 429 '{"error":"rate_limited"}';
    }

    location / {
        proxy_pass http://127.0.0.1:${APP_PORT};
        proxy_http_version 1.1;

        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-Real-IP \$remote_addr;

        proxy_read_timeout 30s;
    }
}
EOF
    chmod 644 "$NGINX_SITE_FILE"
  fi

  if [ -n "$NGINX_SITE_LINK" ] && [ ! -L "$NGINX_SITE_LINK" ]; then
    if ! ln -s "$NGINX_SITE_FILE" "$NGINX_SITE_LINK"; then
      rollback_nginx
      die "$(L "failed to create nginx symlink ${NGINX_SITE_LINK}; changes rolled back" "не удалось создать симлинк nginx ${NGINX_SITE_LINK}; изменения откатаны")"
    fi
    link_created=1
  fi

  if ! nginx -t >/dev/null 2>&1; then
    local out
    out="$(nginx -t 2>&1 || true)"
    rollback_nginx
    die "$(L "nginx -t failed for the new site; changes rolled back: ${out}" "nginx -t не прошёл для нового сайта; изменения откатаны: ${out}")"
  fi
  if ! systemctl reload nginx >/dev/null 2>&1; then
    rollback_nginx
    die "$(L "nginx reload failed; changes rolled back" "не удалось перезагрузить nginx; изменения откатаны")"
  fi
  local attempt check_ok=0
  for attempt in $(seq 1 20); do
    if curl -fsS -o /dev/null --max-time 5 -H "Host: ${DOMAIN}" http://127.0.0.1/ >/dev/null 2>&1; then
      check_ok=1
      break
    fi
    sleep 0.5
  done
  if [ "$check_ok" != 1 ]; then
    rollback_nginx
    die "$(L "the new nginx site does not respond on port 80; changes rolled back" "новый сайт nginx не отвечает на порту 80; изменения откатаны")"
  fi
  if ! certbot --nginx -d "$DOMAIN" --cert-name "$DOMAIN" --redirect --non-interactive --agree-tos --register-unsafely-without-email; then
    rollback_nginx
    die "$(L "certbot failed to obtain or deploy the certificate; nginx changes rolled back (check DNS, ports 80/443 and Let's Encrypt limits)" "certbot не смог получить или применить сертификат; изменения nginx откатаны (проверьте DNS, порты 80/443 и лимиты Let's Encrypt)")"
  fi
  check_ok=0
  for attempt in $(seq 1 15); do
    if curl -fsS -o /dev/null --max-time 5 --resolve "${DOMAIN}:443:127.0.0.1" "https://${DOMAIN}/" >/dev/null 2>&1; then
      check_ok=1
      break
    fi
    sleep 1
  done
  if [ "$check_ok" != 1 ]; then
    rollback_nginx
    die "$(L "HTTPS check failed after certbot; nginx changes rolled back" "проверка HTTPS после certbot не прошла; изменения nginx откатаны")"
  fi
  [ -n "$backup" ] && rm -f "$backup" 2>/dev/null || true
  say "$(L "HTTPS is configured by host nginx + Let's Encrypt: https://${DOMAIN}" "HTTPS настроен через nginx хоста + Let's Encrypt: https://${DOMAIN}")"
}

# --- Разбор аргументов -------------------------------------------------------
DOWN=0
VOLUMES=0
SETUP_NGINX=0
DOMAIN=""

while [ $# -gt 0 ]; do
  case "$1" in
    -h | --help)
      usage
      exit 0
      ;;
    --down) DOWN=1 ;;
    --volumes) VOLUMES=1 ;;
    --setup-nginx) SETUP_NGINX=1 ;;
    -*)
      die "$(L "unknown option: $1 (see --help)" "неизвестный флаг: $1 (см. --help)")"
      ;;
    *)
      if [ -z "$DOMAIN" ]; then
        DOMAIN="$1"
      else
        die "$(L "unexpected argument: $1" "лишний аргумент: $1")"
      fi
      ;;
  esac
  shift
done

if [ "$VOLUMES" = 1 ] && [ "$DOWN" != 1 ]; then
  die "$(L "--volumes is only valid together with --down" "--volumes допустим только вместе с --down")"
fi
if [ "$SETUP_NGINX" = 1 ] && [ "$DOWN" = 1 ]; then
  die "$(L "--setup-nginx is only valid when starting Five Words" "--setup-nginx допустим только при запуске Five Words")"
fi

# --- Остановка ---------------------------------------------------------------
if [ "$DOWN" = 1 ]; then
  require_docker
  [ -f "$ENV_FILE" ] ||
    die "$(L "no .env found: nothing to stop (run up.sh <domain> first)" "не найден .env: останавливать нечего (сначала запустите up.sh <домен>)")"
  mode="$(env_get COMPOSE_MODE)"
  [ -n "$mode" ] || die "$(L "COMPOSE_MODE is missing in .env" "в .env нет COMPOSE_MODE")"
  compose_files "$mode"
  if [ "$VOLUMES" = 1 ]; then
    docker compose "${COMPOSE_FILES[@]}" down --volumes --remove-orphans
    say "$(L "Five Words stopped; containers, network and data volumes (database, certificates) removed." "Five Words остановлен; контейнеры, сеть и тома данных (база, сертификаты) удалены.")"
  else
    docker compose "${COMPOSE_FILES[@]}" down --remove-orphans
    say "$(L "Five Words stopped; containers and network removed. Data volumes (database, certificates) are kept; add --volumes to delete them." "Five Words остановлен; контейнеры и сеть удалены. Тома данных (база, сертификаты) сохранены; добавьте --volumes, чтобы удалить их.")"
  fi
  exit 0
fi

# --- Запуск / обновление -----------------------------------------------------
require_docker

existing_domain="$(env_get DOMAIN)"
if [ -z "$DOMAIN" ]; then
  DOMAIN="$existing_domain"
fi
if [ -z "$DOMAIN" ]; then
  die "$(L "domain is required: ./deploy/docker/up.sh example.com" "нужен домен: ./deploy/docker/up.sh example.com")"
fi
validate_domain "$DOMAIN"

mode="$(env_get COMPOSE_MODE)"
if [ -z "$mode" ]; then
  if ! port_busy 80 && ! port_busy 443; then
    mode=caddy
  else
    mode=proxy
  fi
fi

if [ "$SETUP_NGINX" = 1 ]; then
  if [ "$mode" != proxy ]; then
    die "$(L "--setup-nginx is only for proxy mode (ports 80/443 are busy and a host reverse proxy is used); in turnkey mode Caddy obtains HTTPS automatically" "флаг --setup-nginx нужен только в режиме proxy (порты 80/443 заняты и используется прокси на хосте); в режиме «под ключ» HTTPS сам делает Caddy")"
  fi
  check_setup_nginx
fi

if [ ! -f "$ENV_FILE" ] || [ -z "$(env_get SERVER_SECRET)" ] || [ -z "$(env_get DB_PASSWORD)" ] || [ -z "$(env_get DB_ROOT_PASSWORD)" ]; then
  command -v openssl >/dev/null 2>&1 ||
    die "$(L "openssl is required to generate secrets on the first run" "для генерации секретов на первом запуске нужен openssl")"
fi

# Секреты создаются один раз и не выводятся; повторный запуск их сохраняет.
umask 077
touch "$ENV_FILE"
[ -n "$(env_get SERVER_SECRET)" ] || set_env SERVER_SECRET "$(random_secret)"
[ -n "$(env_get DB_PASSWORD)" ] || set_env DB_PASSWORD "$(random_secret)"
[ -n "$(env_get DB_ROOT_PASSWORD)" ] || set_env DB_ROOT_PASSWORD "$(random_secret)"
[ -n "$(env_get APP_LANG)" ] || set_env APP_LANG "en"
[ -n "$(env_get MAX_SECRETS)" ] || set_env MAX_SECRETS "50000"
set_env DOMAIN "$DOMAIN"
set_env COMPOSE_MODE "$mode"
chmod 600 "$ENV_FILE"

if ! printf '%s' "$(env_get SERVER_SECRET)" | grep -Eq '^[A-Za-z0-9_-]{43}$'; then
  die "$(L "SERVER_SECRET in .env is invalid: expected 43 base64url characters" "SERVER_SECRET в .env некорректен: нужно 43 символа base64url")"
fi

if [ "$mode" = caddy ]; then
  compose_files caddy
  say "$(L "Starting Five Words in Docker (mode: turnkey, HTTPS via Caddy)..." "Запуск Five Words в Docker (режим: под ключ, HTTPS через Caddy)...")"
else
  compose_files proxy
  APP_PORT="$(env_get APP_PORT)"
  if [ -z "$APP_PORT" ]; then
    APP_PORT=""
    for candidate in $(seq 3000 3020); do
      if ! port_busy "$candidate"; then
        APP_PORT="$candidate"
        break
      fi
    done
    [ -n "$APP_PORT" ] ||
      die "$(L "no free port in 3000-3020 for the app; set APP_PORT in .env manually" "нет свободного порта в 3000–3020 для приложения; задайте APP_PORT в .env вручную")"
    set_env APP_PORT "$APP_PORT"
  fi
  say "$(L "Starting Five Words in Docker (mode: next to your existing proxy, app on 127.0.0.1:${APP_PORT})..." "Запуск Five Words в Docker (режим: рядом с вашим прокси, приложение на 127.0.0.1:${APP_PORT})...")"
fi

if ! docker compose "${COMPOSE_FILES[@]}" up -d --build --wait; then
  die "$(L "docker compose failed to start; check the output above (docker compose logs)" "docker compose не смог запустить сервисы; смотрите вывод выше (docker compose logs)")"
fi

say ""
if [ "$mode" = caddy ]; then
  say "$(L "Five Words is running: https://${DOMAIN}" "Five Words запущен: https://${DOMAIN}")"
  say "$(L "Caddy is requesting a Let's Encrypt certificate now (usually a few seconds). If the site is not up yet, check: docker compose -f compose.yaml -f compose.caddy.yaml logs caddy" "Caddy сейчас получает сертификат Let's Encrypt (обычно несколько секунд). Если сайт ещё не открывается, проверьте: docker compose -f compose.yaml -f compose.caddy.yaml logs caddy")"
else
  write_ready_snippets
  say "$(L "Five Words app is running on 127.0.0.1:${APP_PORT} (ports 80/443 were busy and left untouched)." "Приложение Five Words запущено на 127.0.0.1:${APP_PORT} (порты 80/443 были заняты и не тронуты).")"
  say "$(L "Ready snippets for ${DOMAIN} (domain and port already filled in): .fivewords-snippets/nginx.conf, .fivewords-snippets/Caddyfile, .fivewords-snippets/traefik.yml" "Готовые сниппеты для ${DOMAIN} (домен и порт уже подставлены): .fivewords-snippets/nginx.conf, .fivewords-snippets/Caddyfile, .fivewords-snippets/traefik.yml")"
  say "$(L "Keep X-Forwarded-For overwritten in your proxy (\$remote_addr, not \$proxy_add_x_forwarded_for): TRUST_PROXY=uniquelocal trusts only the local proxy and takes the rightmost address" "Сохраните перезапись X-Forwarded-For в прокси (\$remote_addr, а не \$proxy_add_x_forwarded_for): TRUST_PROXY=uniquelocal доверяет только локальному прокси и берёт правый адрес цепочки")"
  if [ "$SETUP_NGINX" = 1 ]; then
    setup_nginx
  else
    say "$(L "Add a site for ${DOMAIN} to your existing reverse proxy:" "Добавьте сайт ${DOMAIN} в свой существующий прокси:")"
    say "$(L "  · nginx (host): sudo ./deploy/docker/up.sh ${DOMAIN} --setup-nginx  (adds its own site file, nginx -t, rollback on failure, runs certbot)" "  · nginx (хост): sudo ./deploy/docker/up.sh ${DOMAIN} --setup-nginx  (добавит свой файл сайта, nginx -t, откат при ошибке, запустит certbot)")"
    say "$(L "  · or manually: deploy/docker/snippets/nginx.conf (then: sudo certbot --nginx -d ${DOMAIN})" "  · или вручную: deploy/docker/snippets/nginx.conf (затем: sudo certbot --nginx -d ${DOMAIN})")"
    say "$(L "  · Caddy/Traefik: .fivewords-snippets/Caddyfile or .fivewords-snippets/traefik.yml" "  · Caddy/Traefik: .fivewords-snippets/Caddyfile или .fivewords-snippets/traefik.yml")"
  fi
fi
say ""
say "$(L "Logs: docker compose -f compose.yaml -f compose.${mode}.yaml logs -f app" "Логи: docker compose -f compose.yaml -f compose.${mode}.yaml logs -f app")"
say "$(L "Stop: ./deploy/docker/up.sh --down   Update: git pull && ./deploy/docker/up.sh ${DOMAIN}" "Остановить: ./deploy/docker/up.sh --down   Обновить: git pull && ./deploy/docker/up.sh ${DOMAIN}")"
say "$(L "Data is kept until you run --down --volumes." "Данные сохраняются, пока не запустить --down --volumes.")"
