#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
#
# install.sh — установщик «Пять слов» / Five Words v1.2.
#
# Поддерживается: Ubuntu 22.04/24.04/26.04 LTS, Debian 12/13, x86_64/arm64,
# KVM/VMware/Hyper-V/bare metal, 1 vCPU (2 рекомендуется), 2 ГБ RAM,
# 15+ ГБ SSD, публичный IPv4, порты 80/443, домен, systemd, root/sudo,
# чистый VPS. Чужие nginx/MariaDB и существующие базы не поддерживаются.
#
# Запуск: скачайте install.sh, сверьте SHA-256 с опубликованным и запустите.
# Без флагов скрипт задаёт два вопроса (домен и email) и всё делает сам:
#   sudo bash install.sh
# Автоматизация и продвинутые сценарии — флаги, см. --help.
# Никакого «curl | bash»: скрипт запускается только как файл.
#
# Язык сообщений: английский по умолчанию; русский, если системная локаль ru_*.
# Переопределение: INSTALL_LANG=en|ru. Цвета отключаются через NO_COLOR=1.
#
# Секреты (пароль БД, SERVER_SECRET) генерируются на сервере и пишутся только
# в /etc/fivewords/fivewords.env (root:root, 0600); в лог и на экран они не попадают.

set -Eeuo pipefail

# Локаль для выбора языка интерфейса запоминаем до LC_ALL=C.
RAW_LOCALE="${LC_ALL:-${LC_MESSAGES:-${LANG:-${LANGUAGE:-}}}}"
export LC_ALL=C
umask 022

# Путь к самому скрипту: нужен для sudo-перезапуска и копии в /usr/local/sbin.
SELF=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SELF="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/$(basename -- "${BASH_SOURCE[0]}")"
fi

readonly INSTALLER_VERSION="2.0.1"

# --- Закреплённые версии и контрольные суммы ---------------------------------
# Node.js скачивается с nodejs.org и проверяется по SHA-256 (linux-x64/arm64).
readonly NODE_VERSION="26.14.0"
readonly NODE_SHA256_X64="9d71dc178e15eb59247e7acfc863b1ad501d0c8feffbec81ff775d43cfb0e8f1"
readonly NODE_SHA256_ARM64="99064162db575e6a4cf77a6c34ea278b41d535808078766ec6ebd833915e872b"
# Релизный архив приложения: URL и SHA-256. Пока публичного релиза нет,
# SHA-256 нулевой: установка без --source честно откажется работать
# (fail-closed), а тесты до публикации используют --source.
readonly SOURCE_URL="https://github.com/PifagorDev/fivewords/releases/download/v2.0.1/fivewords-2.0.1.tar.gz"
readonly SOURCE_SHA256_PLACEHOLDER="0000000000000000000000000000000000000000000000000000000000000000"
readonly SOURCE_SHA256="${SOURCE_SHA256_PLACEHOLDER}"
# Официальный скрипт репозитория MariaDB: URL и закреплённый SHA-256. Скрипт
# вендора меняется со временем; при несовпадении установка останавливается
# (fail-closed), и константу обновляют вместе с установщиком (W-16).
readonly MARIADB_SETUP_URL="https://r.mariadb.com/downloads/mariadb_repo_setup"
readonly MARIADB_SETUP_SHA256="8481e29c97100ed53465c0444e35eba044085dd7cea9c20f2484d12e73528d16"

readonly APP_USER="fivewords"
readonly APP_GROUP="fivewords"
readonly APP_DIR="/opt/fivewords"
readonly STAGE_DIR="/opt/fivewords.new"
readonly PREV_DIR="/opt/fivewords.prev"
readonly STATE_DIR="/etc/fivewords"
readonly ENV_FILE="${STATE_DIR}/fivewords.env"
readonly STATE_FILE="${STATE_DIR}/install.env"
readonly UNIT_FILE="/etc/systemd/system/fivewords.service"
readonly NGINX_SITE="/etc/nginx/sites-available/fivewords"
readonly NGINX_LINK="/etc/nginx/sites-enabled/fivewords"
readonly NGINX_DEFAULT_LINK="/etc/nginx/sites-enabled/default"
readonly NGINX_DEFAULT_SITE="/etc/nginx/sites-available/default"
readonly INSTALLED_BIN="/usr/local/sbin/fivewords-install"
readonly LOCK_FILE="/run/lock/fivewords-install.lock"
# State установки v1.1.0 (старые имена «sunduk»): нужен только для честной
# подсказки при апгрейде, см. check_legacy_installation.
readonly LEGACY_STATE_FILE="/etc/sunduk/install.env"
readonly APP_HOST="127.0.0.1"
readonly APP_PORT="3000"
readonly MIN_RAM_MB=1500
readonly EXPECTED_RAM_MB=2000
readonly MIN_DISK_TOTAL_BYTES=15000000000
readonly MIN_DISK_FREE_BYTES=3000000000
readonly SUPPORTED_UBUNTU_VERSIONS=" 22.04 24.04 26.04 "
readonly SUPPORTED_DEBIAN_VERSIONS=" 12 13 "

# --- Режим и параметры -------------------------------------------------------
MODE="install"
DOMAIN=""
EMAIL=""
DEFAULT_LANG="en"
DEFAULT_LANG_SET=0
DRY_RUN=0
NON_INTERACTIVE=0
CERTBOT_STAGING=0
KEEP_DB=0
DROP_DB=0
SOURCE=""
ORIGINAL_ARGS=()

WORK_DIR=""
NOW=""
CHECK_FAILURES=0
WARN_COUNT=0
UI_LANG="en"
READ_EOF=0

# Состояние прошлой установки (из /etc/fivewords/install.env).
STATE_PRESENT=0
ST_INSTALLER_VERSION=""
ST_INSTALLED_AT=""
ST_UPDATED_AT=""
ST_DOMAIN=""
ST_EMAIL=""
ST_DEFAULT_LANG=""
ST_DB_NAME=""
ST_DB_USER=""
ST_APP_VERSION=""
ST_SOURCE_REF=""

# Факты о сервере, собранные проверками.
OS_ID=""
OS_VERSION_ID=""
OS_PRETTY=""
ARCH=""
NODE_ARCH=""
VIRT=""
SERVER_IPV4=""
SERVER_IPV6=""
IPV6_AVAILABLE=0

# Секреты существуют только как переменные процесса и в /etc/fivewords/fivewords.env.
DB_NAME=""
DB_USER=""
DB_PASSWORD=""
SERVER_SECRET=""

# Флаги отката: выставляются по мере выполнения изменений.
ROLLBACK_NEEDED=0
APP_REPLACED=0
UNIT_INSTALLED=0
UNIT_WAS_ENABLED=0
UNIT_BACKUP=""
NGINX_CONFIGURED=0
NGINX_PKG_INSTALLED=0
NGINX_DEFAULT_REMOVED=0
NGINX_RENDERED=0
NGINX_BACKUP=""
CERT_CREATED=0
DB_CREATED=0
USER_CREATED=0
GROUP_CREATED=0
ENV_CREATED=0
NODE_CREATED=0
SELF_INSTALLED=0
SELF_UPDATED=0
SELF_BACKUP=""
STATE_WRITTEN=0
STATE_BACKUP=""
NEW_APP_VERSION=""
SOURCE_REF=""
LOCK_HELD=0

# --- Язык интерфейса и оформление -------------------------------------------
detect_ui_lang() {
  case "${INSTALL_LANG:-}" in
    ru | en) UI_LANG="${INSTALL_LANG}" ;;
    *)
      case "${RAW_LOCALE,,}" in
        ru* | *_ru* | *ru_*) UI_LANG="ru" ;;
        *) UI_LANG="en" ;;
      esac
      ;;
  esac
}

# L "English" "Русский" — выбирает строку интерфейса установщика.
L() {
  if [ "$UI_LANG" = "ru" ]; then
    printf '%s' "$2"
  else
    printf '%s' "$1"
  fi
}

setup_terminal() {
  C_RESET=""
  C_BOLD=""
  C_DIM=""
  C_CYAN=""
  C_GREEN=""
  C_YELLOW=""
  C_RED=""
  if [ -t 1 ] && [ -t 2 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-dumb}" != "dumb" ]; then
    C_RESET=$'\033[0m'
    C_BOLD=$'\033[1m'
    C_DIM=$'\033[2m'
    C_CYAN=$'\033[36m'
    C_GREEN=$'\033[32m'
    C_YELLOW=$'\033[33m'
    C_RED=$'\033[31m'
  fi
}

# --- Вывод -------------------------------------------------------------------
say() { printf '%s\n' "$*"; }
info() { printf '  %s\n' "$*"; }
ok() { printf '  %s✔%s %s\n' "$C_GREEN" "$C_RESET" "$*"; }
warn() {
  printf '  %s▲%s %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2
  WARN_COUNT=$((WARN_COUNT + 1))
}
check_fail() {
  printf '  %s✖%s %s\n' "$C_RED" "$C_RESET" "$*" >&2
  CHECK_FAILURES=$((CHECK_FAILURES + 1))
}
step() {
  printf '\n%s▸ %s%s\n' "${C_BOLD}${C_CYAN}" "$*" "${C_RESET}"
  printf '%s────────────────────────────────────────────────────────%s\n' "$C_DIM" "$C_RESET"
}
die() {
  printf '\n%s%s%s %s\n' "$C_RED" "$(L "Error:" "Ошибка:")" "$C_RESET" "$*" >&2
  exit 1
}
die_usage() {
  printf '\n%s%s%s %s\n\n' "$C_RED" "$(L "Error:" "Ошибка:")" "$C_RESET" "$*" >&2
  usage >&2
  exit 2
}
fatal() {
  printf '\n%s%s%s %s\n' "$C_RED" "$(L "Error:" "Ошибка:")" "$C_RESET" "$*" >&2
  ROLLBACK_NEEDED=1
  exit 1
}

print_banner() {
  say ""
  say "  ${C_BOLD}Five Words${C_RESET} ${C_DIM}·${C_RESET} ${C_BOLD}$(L "installer v${INSTALLER_VERSION}" "установщик v${INSTALLER_VERSION}")${C_RESET}"
  if [ "$UI_LANG" = "ru" ]; then
    say "  ${C_DIM}Свой сервер для передачи секретов пятью словами${C_RESET}"
  else
    say "  ${C_DIM}Self-hosted secret sharing in five words${C_RESET}"
  fi
  say ""
}

usage_en() {
  cat <<'EOF'
Five Words — installer v2.0 (Ubuntu 22.04/24.04/26.04 LTS, Debian 12/13)

Usage:
  sudo bash install.sh                      # interactive wizard (recommended)
  sudo bash install.sh --domain example.com [--email you@example.com]
  sudo bash install.sh --dry-run ...        # checks and plan only, no changes
  sudo bash install.sh --update [--source path]
  sudo bash install.sh --uninstall [--keep-db | --drop-db]

Install options:
  --domain <fqdn>         domain (its A record must point to this server)
  --email <address>       Let's Encrypt email (optional)
  --default-lang <en|ru>  fallback UI language for browsers that are neither
                          Russian nor English (default: en)
  --source <path>         local directory or tar(.gz) with the code
                          (for testing before the public release)
  --certbot-staging       use Let's Encrypt staging certificates (debugging only)
  --non-interactive       ask no questions; fail if required values are missing

Other options:
  --dry-run               run checks and print the plan without changing anything
  --update                update the application from --source or the pinned release
  --uninstall             remove the app (nginx/MariaDB/Node packages stay)
  --keep-db               with --uninstall: keep the database and DB user
  --drop-db               with --uninstall: drop the database and DB user
  --help, -h              show this help
  --version               print installer version

Messages follow the system locale (ru_* → Russian, otherwise English).
Override with INSTALL_LANG=en|ru; set NO_COLOR=1 to disable colors.

After installation a copy is available as /usr/local/sbin/fivewords-install:
  sudo fivewords-install --update --source /root/fivewords-2.0.1.tar.gz
  sudo fivewords-install --uninstall
EOF
}

usage_ru() {
  cat <<'EOF'
«Пять слов» / Five Words — установщик v2.0 (Ubuntu 22.04/24.04/26.04 LTS, Debian 12/13)

Использование:
  sudo bash install.sh                      # интерактивный мастер (рекомендуется)
  sudo bash install.sh --domain example.com [--email you@example.com]
  sudo bash install.sh --dry-run ...        # только проверки и план, без изменений
  sudo bash install.sh --update [--source путь]
  sudo bash install.sh --uninstall [--keep-db | --drop-db]

Параметры установки:
  --domain <fqdn>         домен (A-запись должна указывать на этот сервер)
  --email <address>       email для Let's Encrypt (необязательно)
  --default-lang <en|ru>  язык по умолчанию для браузеров, которые не русские
                          и не английские (по умолчанию: en)
  --source <путь>         локальный каталог или tar(.gz) с кодом
                          (для тестов до публичного релиза)
  --certbot-staging       тестовый сертификат Let's Encrypt (только для отладки)
  --non-interactive       не задавать вопросов; без обязательных значений — ошибка

Другие параметры:
  --dry-run               только проверки и план, сервер не меняется
  --update                обновить приложение из --source или закреплённого релиза
  --uninstall             удалить приложение (пакеты nginx/MariaDB/Node остаются)
  --keep-db               при --uninstall оставить базу данных и пользователя
  --drop-db               при --uninstall удалить базу данных и пользователя
  --help, -h              эта справка
  --version               версия установщика

Язык сообщений следует системной локали (ru_* → русский, иначе английский).
Переопределение: INSTALL_LANG=en|ru; цвета отключаются через NO_COLOR=1.

После установки копия скрипта доступна как /usr/local/sbin/fivewords-install:
  sudo fivewords-install --update --source /root/fivewords-2.0.1.tar.gz
  sudo fivewords-install --uninstall
EOF
}

usage() {
  if [ "$UI_LANG" = "ru" ]; then
    usage_ru
  else
    usage_en
  fi
}

# --- Ввод --------------------------------------------------------------------
ask_input() {
  printf '%s?%s %s: ' "${C_BOLD}${C_CYAN}" "${C_RESET}" "$1"
  READ_EOF=0
  if ! read -r REPLY; then
    READ_EOF=1
    REPLY=""
  fi
}

ask_yes_no() {
  # $1 — вопрос, $2 — ответ по умолчанию: y или n. 0 = да, 1 = нет.
  local default="$2"
  local hint="[y/N]"
  local answer=""
  if [ "$default" = "y" ]; then hint="[Y/n]"; fi
  printf '%s?%s %s %s ' "${C_BOLD}${C_CYAN}" "${C_RESET}" "$1" "$hint"
  READ_EOF=0
  if ! read -r answer; then
    READ_EOF=1
    answer=""
  fi
  if [ -z "$answer" ]; then answer="$default"; fi
  answer="${answer,,}"
  case "$answer" in
    y | yes | д | да) return 0 ;;
    *) return 1 ;;
  esac
}

# --- Аргументы ---------------------------------------------------------------
parse_args() {
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --domain)
        [ "$#" -ge 2 ] || die_usage "$(L "--domain requires a value" "флаг --domain требует значение")"
        DOMAIN="$2"
        shift 2
        ;;
      --domain=*)
        DOMAIN="${1#*=}"
        shift
        ;;
      --email)
        [ "$#" -ge 2 ] || die_usage "$(L "--email requires a value" "флаг --email требует значение")"
        EMAIL="$2"
        shift 2
        ;;
      --email=*)
        EMAIL="${1#*=}"
        shift
        ;;
      --default-lang)
        [ "$#" -ge 2 ] || die_usage "$(L "--default-lang requires a value" "флаг --default-lang требует значение")"
        DEFAULT_LANG="$2"
        DEFAULT_LANG_SET=1
        shift 2
        ;;
      --default-lang=*)
        DEFAULT_LANG="${1#*=}"
        DEFAULT_LANG_SET=1
        shift
        ;;
      --source)
        [ "$#" -ge 2 ] || die_usage "$(L "--source requires a value" "флаг --source требует значение")"
        SOURCE="$2"
        shift 2
        ;;
      --source=*)
        SOURCE="${1#*=}"
        shift
        ;;
      --dry-run)
        DRY_RUN=1
        shift
        ;;
      --non-interactive)
        NON_INTERACTIVE=1
        shift
        ;;
      --update)
        [ "$MODE" = "install" ] || die_usage "$(L "choose only one mode: --update or --uninstall" "укажите только один режим: --update или --uninstall")"
        MODE="update"
        shift
        ;;
      --uninstall)
        [ "$MODE" = "install" ] || die_usage "$(L "choose only one mode: --update or --uninstall" "укажите только один режим: --update или --uninstall")"
        MODE="uninstall"
        shift
        ;;
      --keep-db)
        KEEP_DB=1
        shift
        ;;
      --drop-db)
        DROP_DB=1
        shift
        ;;
      --certbot-staging)
        CERTBOT_STAGING=1
        shift
        ;;
      --help | -h)
        usage
        exit 0
        ;;
      --version)
        printf 'fivewords install.sh %s\n' "$INSTALLER_VERSION"
        exit 0
        ;;
      --)
        shift
        [ "$#" -eq 0 ] || die_usage "$(L "unexpected arguments: $*" "лишние аргументы: $*")"
        ;;
      -*)
        die_usage "$(L "unknown flag: $1" "неизвестный флаг: $1")"
        ;;
      *)
        die_usage "$(L "unexpected argument: $1" "лишний аргумент: $1")"
        ;;
    esac
  done
}

validate_domain() {
  local candidate="$1"
  [ -n "$candidate" ] || return 1
  [ "${#candidate}" -le 253 ] || return 1
  [[ "$candidate" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]] || return 1
  return 0
}

validate_email() {
  local candidate="$1"
  [[ "$candidate" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]] || return 1
  return 0
}

normalize_arguments() {
  DOMAIN="${DOMAIN,,}"
  DOMAIN="${DOMAIN%.}"
  EMAIL="${EMAIL#"${EMAIL%%[![:space:]]*}"}"
  EMAIL="${EMAIL%"${EMAIL##*[![:space:]]}"}"
  SOURCE="${SOURCE#"${SOURCE%%[![:space:]]*}"}"
  SOURCE="${SOURCE%"${SOURCE##*[![:space:]]}"}"
}

validate_arguments() {
  case "$DEFAULT_LANG" in
    ru | en) ;;
    *) die_usage "$(L "--default-lang: only ru and en are supported" "--default-lang: поддерживаются только ru и en")" ;;
  esac
  if [ "$KEEP_DB" = 1 ] && [ "$DROP_DB" = 1 ]; then
    die_usage "$(L "--keep-db and --drop-db are mutually exclusive" "--keep-db и --drop-db несовместимы")"
  fi
  if [ "$MODE" != "uninstall" ] && { [ "$KEEP_DB" = 1 ] || [ "$DROP_DB" = 1 ]; }; then
    die_usage "$(L "--keep-db and --drop-db are only valid with --uninstall" "--keep-db и --drop-db используются только с --uninstall")"
  fi
  if [ "$MODE" != "install" ] && [ "$CERTBOT_STAGING" = 1 ]; then
    die_usage "$(L "--certbot-staging is only valid for a fresh install" "--certbot-staging используется только при установке")"
  fi
  if [ "$MODE" != "install" ] && [ -n "$DOMAIN" ]; then
    die_usage "$(L "--domain is not used with --${MODE}: the domain is taken from the installation state" "--domain не используется с --${MODE}: домен берётся из состояния установки")"
  fi
  if [ "$MODE" != "install" ] && [ -n "$EMAIL" ]; then
    die_usage "$(L "--email is not used with --${MODE}" "--email не используется с --${MODE}")"
  fi
  if [ "$MODE" != "install" ] && [ "$DEFAULT_LANG_SET" = 1 ]; then
    die_usage "$(L "--default-lang is not used with --${MODE}" "--default-lang не используется с --${MODE}")"
  fi
  if [ -n "$DOMAIN" ] && ! validate_domain "$DOMAIN"; then
    die_usage "$(L "invalid domain: ${DOMAIN} (expected a name like example.com, no http:// or paths)" "некорректный домен: ${DOMAIN} (нужен вид example.com, без http:// и путей)")"
  fi
  if [ -n "$EMAIL" ] && ! validate_email "$EMAIL"; then
    die_usage "$(L "invalid email: ${EMAIL}" "некорректный email: ${EMAIL}")"
  fi
}

# --- Совместимость с установкой v1.1.0 (старые имена «sunduk») ---------------
# В v1.2.0 внутренние имена переименованы в fivewords. Если на сервере осталась
# установка v1.1.0, молча ставить рядом второй комплект нельзя: заняты порты,
# systemd-юнит и каталоги. Автоматической миграции путей нет — просим сначала
# удалить старую установку её же командой (с --keep-db база сохранится).
check_legacy_installation() {
  if [ -f "$LEGACY_STATE_FILE" ] && [ ! -f "$STATE_FILE" ]; then
    die "$(L "legacy v1.1.0 installation found (${LEGACY_STATE_FILE}): uninstall it first with 'sudo sunduk-install --uninstall' (add --keep-db to keep the database), then run this installer again" "найдена установка v1.1.0 (${LEGACY_STATE_FILE}): сначала удалите её командой 'sudo sunduk-install --uninstall' (можно добавить --keep-db, чтобы сохранить базу), затем запустите этот установщик снова")"
  fi
  return 0
}

# --- Состояние установки -----------------------------------------------------
load_state() {
  STATE_PRESENT=0
  [ -f "$STATE_FILE" ] || return 0
  STATE_PRESENT=1
  local key value
  while IFS='=' read -r key value; do
    case "$key" in
      INSTALLER_VERSION) ST_INSTALLER_VERSION="$value" ;;
      INSTALLED_AT) ST_INSTALLED_AT="$value" ;;
      UPDATED_AT) ST_UPDATED_AT="$value" ;;
      DOMAIN) ST_DOMAIN="$value" ;;
      EMAIL) ST_EMAIL="$value" ;;
      DEFAULT_LANG) ST_DEFAULT_LANG="$value" ;;
      DB_NAME) ST_DB_NAME="$value" ;;
      DB_USER) ST_DB_USER="$value" ;;
      APP_VERSION) ST_APP_VERSION="$value" ;;
      SOURCE_REF) ST_SOURCE_REF="$value" ;;
    esac
  done <"$STATE_FILE"
  return 0
}

apply_state_defaults() {
  case "$MODE" in
    update | uninstall)
      if [ "$STATE_PRESENT" != 1 ]; then
        die "$(L "installation not found: ${STATE_FILE} is missing (run the installer first)" "установка не найдена: нет ${STATE_FILE} (сначала выполните установку)")"
      fi
      DOMAIN="$ST_DOMAIN"
      EMAIL="$ST_EMAIL"
      DEFAULT_LANG="${ST_DEFAULT_LANG:-en}"
      DB_NAME="$ST_DB_NAME"
      DB_USER="$ST_DB_USER"
      ;;
    install)
      if [ "$STATE_PRESENT" = 1 ]; then
        if [ -z "$DOMAIN" ]; then
          DOMAIN="$ST_DOMAIN"
        elif [ "$DOMAIN" != "$ST_DOMAIN" ]; then
          die "$(L "already installed for ${ST_DOMAIN}; changing the domain is not supported (run --uninstall first)" "уже установлен с доменом ${ST_DOMAIN}; смена домена не поддерживается (сначала --uninstall)")"
        fi
        if [ -z "$EMAIL" ]; then EMAIL="$ST_EMAIL"; fi
        if [ "$DEFAULT_LANG_SET" != 1 ]; then DEFAULT_LANG="${ST_DEFAULT_LANG:-en}"; fi
        DB_NAME="$ST_DB_NAME"
        DB_USER="$ST_DB_USER"
      fi
      ;;
  esac
  return 0
}

# --- root/sudo ---------------------------------------------------------------
ensure_root() {
  if [ "$(id -u)" -eq 0 ]; then
    return 0
  fi
  if ! command -v sudo >/dev/null 2>&1; then
    die "$(L "root privileges required: install sudo or run as root" "нужны права root: установите sudo или запустите скрипт от root")"
  fi
  if [ -z "$SELF" ] || [ ! -f "$SELF" ]; then
    die "$(L "run the script as a file: sudo bash install.sh ..." "запустите скрипт как файл: sudo bash install.sh ...")"
  fi
  if [ "$NON_INTERACTIVE" = 1 ]; then
    exec sudo -n -E -- bash "$SELF" "${ORIGINAL_ARGS[@]}"
  fi
  exec sudo -E -- bash "$SELF" "${ORIGINAL_ARGS[@]}"
}

# --- Интерактивный мастер ----------------------------------------------------
prompt_install_values() {
  [ "$MODE" = "install" ] || return 0
  if [ "$NON_INTERACTIVE" = 1 ]; then
    if [ -z "$DOMAIN" ]; then
      die "$(L "missing --domain in --non-interactive mode" "в режиме --non-interactive нужен --domain")"
    fi
    return 0
  fi
  if [ "$STATE_PRESENT" = 1 ]; then
    info "$(L "Existing installation found: ${ST_DOMAIN} (v${ST_APP_VERSION:-?}); re-running is idempotent." "Найдена установка: ${ST_DOMAIN} (v${ST_APP_VERSION:-?}); повторный запуск идемпотентен.")"
    if [ -z "$DOMAIN" ]; then DOMAIN="$ST_DOMAIN"; fi
    if [ -z "$EMAIL" ]; then EMAIL="$ST_EMAIL"; fi
    if [ "$DEFAULT_LANG_SET" != 1 ]; then DEFAULT_LANG="${ST_DEFAULT_LANG:-en}"; fi
    return 0
  fi
  if [ ! -t 0 ]; then
    die "$(L "no terminal for interactive questions: pass flags and --non-interactive" "нет терминала для вопросов: укажите флаги и --non-interactive")"
  fi
  say "  ${C_BOLD}$(L "Configuration" "Настройка")${C_RESET}"
  if [ -z "$DOMAIN" ]; then
    while true; do
      ask_input "$(L "Domain (e.g. example.com)" "Домен (например, example.com)")"
      if [ "$READ_EOF" = 1 ]; then die "$(L "input closed" "ввод закрыт")"; fi
      DOMAIN="${REPLY,,}"
      DOMAIN="${DOMAIN%.}"
      if validate_domain "$DOMAIN"; then break; fi
      printf '  %s%s%s\n' "$C_RED" "$(L "Please enter a valid domain like example.com" "Введите корректный домен вида example.com")" "$C_RESET" >&2
    done
  fi
  if [ -z "$EMAIL" ]; then
    while true; do
      ask_input "$(L "Email for Let's Encrypt (optional, Enter to skip)" "Email для Let's Encrypt (необязательно, Enter — пропустить)")"
      if [ "$READ_EOF" = 1 ]; then die "$(L "input closed" "ввод закрыт")"; fi
      EMAIL="${REPLY// /}"
      if [ -z "$EMAIL" ] || validate_email "$EMAIL"; then break; fi
      printf '  %s%s%s\n' "$C_RED" "$(L "Please enter a valid email or press Enter" "Введите корректный email или нажмите Enter")" "$C_RESET" >&2
    done
  fi
  say ""
  return 0
}

validate_final_arguments() {
  case "$DEFAULT_LANG" in
    ru | en) ;;
    *) die "$(L "--default-lang: only ru and en are supported" "--default-lang: поддерживаются только ru и en")" ;;
  esac
  if [ -z "$DOMAIN" ] || ! validate_domain "$DOMAIN"; then
    die "$(L "invalid or missing domain: '${DOMAIN}' (expected a name like example.com)" "некорректный или не заданный домен: '${DOMAIN}' (нужен вид example.com)")"
  fi
  if [ -n "$EMAIL" ] && ! validate_email "$EMAIL"; then
    die "$(L "invalid email: ${EMAIL}" "некорректный email: ${EMAIL}")"
  fi
  return 0
}

print_install_summary() {
  say ""
  say "  ${C_DIM}$(L "Summary" "Сводка")${C_RESET}"
  say "  $(L "Domain" "Домен"):    ${C_BOLD}${DOMAIN}${C_RESET}"
  say "  $(L "Email" "Email"):     ${EMAIL:-$(L "not set" "не указан")}"
  say "  $(L "Fallback UI language" "Язык интерфейса (fallback)"): ${DEFAULT_LANG}"
  if [ -n "$SOURCE" ]; then
    say "  $(L "Source" "Источник"):    ${SOURCE}"
  else
    say "  $(L "Source" "Источник"):    ${SOURCE_URL}"
  fi
  say ""
}

# --- Проверки сервера --------------------------------------------------------
detect_system() {
  if [ -r /etc/os-release ]; then
    # shellcheck disable=SC1091
    . /etc/os-release
    OS_ID="${ID:-}"
    OS_VERSION_ID="${VERSION_ID:-}"
    OS_PRETTY="${PRETTY_NAME:-unknown}"
  else
    OS_ID=""
    OS_VERSION_ID=""
    OS_PRETTY="unknown"
  fi

  ARCH="$(uname -m)"
  NODE_ARCH=""
  case "$ARCH" in
    x86_64) NODE_ARCH="x64" ;;
    aarch64 | arm64) NODE_ARCH="arm64" ;;
  esac

  SERVER_IPV4="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i <= NF; i++) if ($i == "src") { print $(i + 1); exit }}' || true)"
  if [ -z "$SERVER_IPV4" ]; then
    SERVER_IPV4="$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' | head -n 1 || true)"
  fi
  SERVER_IPV6="$(ip -6 -o addr show scope global 2>/dev/null | awk '{split($4, a, "/"); print a[1]}' | tr '\n' ' ' || true)"
  IPV6_AVAILABLE=0
  if [ -n "${SERVER_IPV6// /}" ]; then IPV6_AVAILABLE=1; fi
}

check_os() {
  local supported=0
  case "$OS_ID" in
    ubuntu)
      case "$SUPPORTED_UBUNTU_VERSIONS" in *" $OS_VERSION_ID "*) supported=1 ;; esac
      ;;
    debian)
      case "$SUPPORTED_DEBIAN_VERSIONS" in *" $OS_VERSION_ID "*) supported=1 ;; esac
      ;;
  esac
  if [ "$supported" = 1 ]; then
    ok "$(L "OS: ${OS_PRETTY}" "ОС: ${OS_PRETTY}")"
  else
    check_fail "$(L "Unsupported OS: ${OS_PRETTY}. Ubuntu 22.04/24.04/26.04 LTS or Debian 12/13 required" "ОС не поддерживается: ${OS_PRETTY}. Нужны Ubuntu 22.04/24.04/26.04 LTS или Debian 12/13")"
  fi
}

check_arch() {
  if [ -n "$NODE_ARCH" ]; then
    ok "$(L "Architecture: ${ARCH}" "Архитектура: ${ARCH}")"
  else
    check_fail "$(L "Unsupported architecture: ${ARCH} (x86_64 or arm64 required)" "архитектура не поддерживается: ${ARCH} (нужны x86_64 или arm64)")"
  fi
}

check_systemd() {
  local version_line
  version_line="$(systemctl --version 2>/dev/null | head -n 1 || true)"
  if [ -d /run/systemd/system ] && command -v systemctl >/dev/null 2>&1; then
    ok "$(L "systemd: ${version_line:-present}" "systemd: ${version_line:-есть}")"
  else
    check_fail "$(L "systemd not found: containers and OpenVZ/LXC without systemd are not supported" "systemd не обнаружен: контейнеры и OpenVZ/LXC без systemd не поддерживаются")"
    return 0
  fi
  if command -v systemd-detect-virt >/dev/null 2>&1; then
    if systemd-detect-virt --container >/dev/null 2>&1; then
      local container
      container="$(systemd-detect-virt --container 2>/dev/null || echo '?')"
      check_fail "$(L "container detected (${container}): KVM/VMware/Hyper-V/bare metal required" "обнаружен контейнер (${container}): нужен KVM/VMware/Hyper-V/bare metal")"
      return 0
    fi
    VIRT="$(systemd-detect-virt 2>/dev/null || true)"
    case "$VIRT" in
      openvz | lxc | lxc-libvirt | systemd-nspawn | docker | podman | wsl)
        check_fail "$(L "virtualization ${VIRT} is not supported" "виртуализация ${VIRT} не поддерживается")"
        ;;
      *)
        ok "$(L "Virtualization: ${VIRT:-none}" "Виртуализация: ${VIRT:-none}")"
        ;;
    esac
  fi
  return 0
}

check_ram() {
  local mem_kb mem_mb
  mem_kb="$(awk '/^MemTotal:/ { print $2 }' /proc/meminfo 2>/dev/null || echo 0)"
  mem_mb=$((mem_kb / 1024))
  if [ "$mem_mb" -lt "$MIN_RAM_MB" ]; then
    check_fail "$(L "RAM: ${mem_mb} MiB is below the minimum (a 2 GB plan is required; the kernel must report at least ${MIN_RAM_MB} MiB)" "RAM: ${mem_mb} МиБ — меньше минимума (нужен тариф от 2 ГБ; фактически ядро должно видеть не меньше ${MIN_RAM_MB} МиБ)")"
  elif [ "$mem_mb" -lt "$EXPECTED_RAM_MB" ]; then
    warn "$(L "RAM: ${mem_mb} MiB — the kernel reports less than the nominal 2 GB (normal for Webdock Essential; acceptable)" "RAM: ${mem_mb} МиБ — ядро видит меньше номинальных 2 ГБ (на Webdock Essential так и есть; допустимо)")"
  else
    ok "$(L "RAM: ${mem_mb} MiB" "RAM: ${mem_mb} МиБ")"
  fi
}

bytes_to_gb() {
  awk -v bytes="${1:-0}" 'BEGIN { printf "%.1f", bytes / 1000000000 }'
}

check_disk() {
  local total avail
  total="$(df -B1 --output=size / 2>/dev/null | tail -n 1 | tr -d ' ' || echo 0)"
  avail="$(df -B1 --output=avail / 2>/dev/null | tail -n 1 | tr -d ' ' || echo 0)"
  total="${total:-0}"
  avail="${avail:-0}"
  if [ "$total" -lt "$MIN_DISK_TOTAL_BYTES" ]; then
    check_fail "$(L "Disk: $(bytes_to_gb "$total") GB — below the 15 GB minimum" "диск: $(bytes_to_gb "$total") ГБ — меньше минимума 15 ГБ")"
  elif [ "$avail" -lt "$MIN_DISK_FREE_BYTES" ]; then
    check_fail "$(L "Disk: $(bytes_to_gb "$avail") GB free — at least 3 GB of free space required" "диск: свободно $(bytes_to_gb "$avail") ГБ — нужно не меньше 3 ГБ свободного места")"
  else
    ok "$(L "Disk: $(bytes_to_gb "$total") GB total, $(bytes_to_gb "$avail") GB free" "Диск: $(bytes_to_gb "$total") ГБ всего, свободно $(bytes_to_gb "$avail") ГБ")"
  fi
}

check_existing_software() {
  if [ "$STATE_PRESENT" = 1 ]; then
    ok "$(L "Existing Five Words installation found (${STATE_FILE}); re-run is idempotent" "Установка Five Words уже есть (${STATE_FILE}); повторный запуск идемпотентен")"
  fi

  if command -v nginx >/dev/null 2>&1; then
    if [ "$STATE_PRESENT" = 1 ]; then
      ok "$(L "nginx is installed (serves our installation)" "nginx установлен (обслуживает нашу установку)")"
    else
      local foreign=""
      local entry name
      if [ -d /etc/nginx/sites-enabled ]; then
        for entry in /etc/nginx/sites-enabled/*; do
          [ -e "$entry" ] || continue
          name="$(basename "$entry")"
          case "$name" in
            default) ;;
            fivewords)
              # Конфигурацию fivewords считаем своей только при наличии состояния установки.
              if [ "$STATE_PRESENT" != 1 ]; then
                foreign="${foreign} sites-enabled/${name}"
              fi
              ;;
            *) foreign="${foreign} sites-enabled/${name}" ;;
          esac
        done
      fi
      if [ -d /etc/nginx/conf.d ]; then
        for entry in /etc/nginx/conf.d/*; do
          [ -e "$entry" ] || continue
          foreign="${foreign} conf.d/$(basename "$entry")"
        done
      fi
      if [ -n "$foreign" ]; then
        check_fail "$(L "nginx already has foreign configuration:${foreign} — existing nginx is not supported (a clean VPS is required)" "на сервере уже есть nginx с чужими конфигурациями:${foreign} — v1 не поддерживает существующие nginx (нужен чистый VPS)")"
      else
        ok "$(L "nginx is installed without foreign sites (safe to use)" "nginx установлен без чужих сайтов (можно использовать)")"
      fi
    fi
  else
    ok "$(L "nginx is not installed (will be installed)" "nginx не установлен (будет установлен)")"
  fi

  if [ -d /var/lib/mysql ]; then
    if [ "$STATE_PRESENT" = 1 ]; then
      ok "$(L "MariaDB: using the database of our installation" "MariaDB: используется база нашей установки")"
    else
      local dbs=""
      dbs="$(find /var/lib/mysql -mindepth 1 -maxdepth 1 -type d -printf '%f\n' 2>/dev/null | grep -Ev '^(mysql|performance_schema|sys)$' | tr '\n' ' ' || true)"
      if [ -n "${dbs// /}" ]; then
        check_fail "$(L "MariaDB already contains databases: ${dbs}— existing data is not supported (a clean VPS is required)" "в MariaDB уже есть базы данных: ${dbs}— v1 не поддерживает существующие данные (нужен чистый VPS)")"
      else
        ok "$(L "MariaDB has no user databases (safe to use)" "MariaDB без пользовательских баз (можно использовать)")"
      fi
    fi
  else
    ok "$(L "MariaDB is not installed (will be installed)" "MariaDB не установлена (будет установлена)")"
  fi
  return 0
}

port_listener_line() {
  local port="$1"
  ss -ltnpH 2>/dev/null | awk -v p="$port" '{ n = split($4, a, ":"); if (a[n] == p) { print $0; exit } }' || true
}

port_listener_process() {
  local port="$1"
  local line
  line="$(port_listener_line "$port")"
  if [ -z "$line" ]; then
    return 0
  fi
  printf '%s' "$line" | sed -n 's/.*users:(("\([^"]*\)".*/\1/p' | head -n 1
}

check_ports() {
  local port proc
  for port in 80 443; do
    if [ -z "$(port_listener_line "$port")" ]; then
      ok "$(L "Port ${port} is free" "порт ${port} свободен")"
      continue
    fi
    proc="$(port_listener_process "$port")"
    if [ "$STATE_PRESENT" = 1 ] && [ "$proc" = "nginx" ]; then
      ok "$(L "Port ${port} is used by our nginx" "порт ${port} занят нашим nginx")"
    else
      check_fail "$(L "Port ${port} is in use by ${proc:-unknown}: a clean VPS is required (foreign nginx/MariaDB is not supported)" "порт ${port} занят процессом ${proc:-неизвестно}: нужен чистый VPS (чужие nginx/MariaDB не поддерживаются)")"
    fi
  done
  if [ -z "$(port_listener_line "$APP_PORT")" ]; then
    ok "$(L "Port ${APP_PORT} is free" "порт ${APP_PORT} свободен")"
  else
    proc="$(port_listener_process "$APP_PORT")"
    case "$proc" in
      node*)
        if [ "$STATE_PRESENT" = 1 ]; then
          ok "$(L "Port ${APP_PORT} is used by our application" "порт ${APP_PORT} занят нашим приложением")"
        else
          check_fail "$(L "Port ${APP_PORT} is in use by ${proc}: a clean VPS is required" "порт ${APP_PORT} занят процессом ${proc}: нужен чистый VPS")"
        fi
        ;;
      *)
        check_fail "$(L "Port ${APP_PORT} is in use by ${proc:-unknown}: a clean VPS is required" "порт ${APP_PORT} занят процессом ${proc:-неизвестно}: нужен чистый VPS")"
        ;;
    esac
  fi
  return 0
}

check_dns() {
  local domain="$1"
  local ips aaaa first_aaaa
  if ! command -v getent >/dev/null 2>&1; then
    check_fail "$(L "getent not found: cannot check DNS for ${domain}" "getent не найден: не могу проверить DNS домена ${domain}")"
    return 0
  fi
  ips="$(getent ahostsv4 "$domain" 2>/dev/null | awk '{ print $1 }' | sort -u | tr '\n' ' ' || true)"
  if [ -z "${ips// /}" ]; then
    check_fail "$(L "DNS: ${domain} does not resolve to IPv4 (no A record found)" "DNS: домен ${domain} не разрешается в IPv4 (A-запись не найдена)")"
    return 0
  fi
  if [ -z "$SERVER_IPV4" ]; then
    check_fail "$(L "DNS: could not determine the server's public IPv4" "DNS: не удалось определить публичный IPv4 сервера")"
    return 0
  fi
  if printf ' %s ' "$ips" | grep -q " ${SERVER_IPV4} "; then
    ok "$(L "DNS: ${domain} → ${ips}(matches the server IPv4)" "DNS: ${domain} → ${ips}(совпадает с IPv4 сервера)")"
  else
    check_fail "$(L "DNS: the A record of ${domain} points to ${ips}, while the server IPv4 is ${SERVER_IPV4}; point the A record to this server and wait for DNS propagation" "DNS: A-запись ${domain} указывает на ${ips}, а IPv4 сервера — ${SERVER_IPV4}; направьте A-запись на сервер и дождитесь обновления DNS")"
  fi
  # glibc может вернуть IPv4-mapped адрес (::ffff:...) даже без AAAA-записи — отфильтровываем.
  aaaa="$(getent ahostsv6 "$domain" 2>/dev/null | awk '{ print $1 }' | grep -v '^::ffff:' | sort -u | tr '\n' ' ' || true)"
  if [ -n "${aaaa// /}" ]; then
    first_aaaa="$(printf '%s' "$aaaa" | awk '{ print $1 }')"
    if [ "$IPV6_AVAILABLE" = 1 ] && printf ' %s ' "$SERVER_IPV6" | grep -q " ${first_aaaa} "; then
      ok "$(L "DNS: AAAA ${domain} → ${aaaa}(matches the server IPv6)" "DNS: AAAA ${domain} → ${aaaa}(совпадает с IPv6 сервера)")"
    else
      warn "$(L "DNS: ${domain} has an AAAA record (${aaaa}) that does not match the server's global IPv6 — remove it at the registrar, otherwise Let's Encrypt validation may fail" "DNS: у ${domain} есть AAAA-запись (${aaaa}), не совпадающая с глобальным IPv6 сервера — уберите AAAA у регистратора, иначе Let's Encrypt может не пройти проверку")"
    fi
  fi
  return 0
}

check_source_spec() {
  if [ -n "$SOURCE" ]; then
    if [ -d "$SOURCE" ]; then
      ok "$(L "Code source: directory ${SOURCE}" "источник кода: каталог ${SOURCE}")"
    elif [ -f "$SOURCE" ] && tar -tf "$SOURCE" >/dev/null 2>&1; then
      ok "$(L "Code source: archive ${SOURCE}" "источник кода: архив ${SOURCE}")"
    else
      check_fail "$(L "Source not found or not a readable tar archive/directory: ${SOURCE}" "источник не найден или не читается как tar-архив/каталог: ${SOURCE}")"
    fi
    return 0
  fi
  if [ -z "$SOURCE_URL" ] || [ "$SOURCE_SHA256" = "$SOURCE_SHA256_PLACEHOLDER" ]; then
    check_fail "$(L "this installer build has no pinned SHA-256 for the release archive; use --source <archive.tar.gz|dir> before the public release" "в этой сборке установщика не задан SHA-256 релизного архива; до публикации используйте --source <архив.tar.gz|каталог>")"
  else
    ok "$(L "Default source: ${SOURCE_URL} (SHA-256 pinned)" "источник по умолчанию: ${SOURCE_URL} (SHA-256 закреплён)")"
  fi
  return 0
}

check_update_prereqs() {
  if [ -d "$APP_DIR" ] && [ -f "$UNIT_FILE" ]; then
    ok "$(L "Installation found: ${APP_DIR}, version ${ST_APP_VERSION:-?}" "установка найдена: ${APP_DIR}, версия ${ST_APP_VERSION:-?}")"
  else
    check_fail "$(L "Missing ${APP_DIR} or ${UNIT_FILE}: the installation is damaged" "не найдены ${APP_DIR} или ${UNIT_FILE}: установка повреждена")"
  fi
  if mariadb -u root -N -B -e 'SELECT 1' >/dev/null 2>&1; then
    ok "$(L "MariaDB is reachable" "MariaDB доступна")"
  else
    check_fail "$(L "MariaDB does not respond (mariadb -u root); cannot update" "MariaDB не отвечает (mariadb -u root); обновление невозможно")"
  fi
  if command -v nginx >/dev/null 2>&1 && systemctl is-active --quiet nginx 2>/dev/null; then
    ok "$(L "nginx is active" "nginx активен")"
  else
    check_fail "$(L "nginx is not active — update expects a working installation" "nginx не активен — обновление ожидает рабочую установку")"
  fi
  if id -u "$APP_USER" >/dev/null 2>&1; then
    ok "$(L "User ${APP_USER} exists" "пользователь ${APP_USER} существует")"
  else
    check_fail "$(L "User ${APP_USER} not found: the installation is damaged" "пользователь ${APP_USER} не найден: установка повреждена")"
  fi
  return 0
}

check_uninstall_prereqs() {
  ok "$(L "Installation found: domain ${ST_DOMAIN:-?}, database ${ST_DB_NAME:-?}" "установка найдена: домен ${ST_DOMAIN:-?}, база ${ST_DB_NAME:-?}")"
  return 0
}

run_checks() {
  step "$(L "Checking server" "Проверка сервера")"
  detect_system
  if [ "$(id -u)" -eq 0 ]; then
    ok "$(L "Root privileges available" "Права root есть")"
  else
    check_fail "$(L "root privileges required" "нужны права root")"
  fi
  check_os
  check_arch
  check_systemd
  case "$MODE" in
    install)
      check_ram
      check_disk
      check_existing_software
      check_ports
      check_dns "$DOMAIN"
      check_source_spec
      ;;
    update)
      check_disk
      check_source_spec
      check_update_prereqs
      ;;
    uninstall)
      check_uninstall_prereqs
      ;;
  esac
  if [ "$CHECK_FAILURES" -gt 0 ]; then
    say ""
    say "  $C_RED$(L "Checks failed: ${CHECK_FAILURES}. Nothing was changed." "Проверки не пройдены: ${CHECK_FAILURES}. Изменения не вносились.")$C_RESET"
    exit 1
  fi
  return 0
}

# --- Откат и завершение ------------------------------------------------------
rollback() {
  set +e
  trap - ERR
  local any=0
  local prev_restored=0
  if [ "$APP_REPLACED" = 1 ] || [ "$UNIT_INSTALLED" = 1 ] || [ "$NGINX_CONFIGURED" = 1 ] ||
    [ "$NGINX_RENDERED" = 1 ] || [ "$CERT_CREATED" = 1 ] || [ "$DB_CREATED" = 1 ] ||
    [ "$USER_CREATED" = 1 ] || [ "$ENV_CREATED" = 1 ] || [ "$NODE_CREATED" = 1 ] ||
    [ "$SELF_INSTALLED" = 1 ] || [ "$SELF_UPDATED" = 1 ] || [ "$STATE_WRITTEN" = 1 ] ||
    [ -d "$STAGE_DIR" ]; then
    any=1
  fi
  [ "$any" = 1 ] || return 0

  say ""
  say "  ${C_BOLD}${C_YELLOW}$(L "Rolling back changes" "Откат изменений")${C_RESET}"
  systemctl stop fivewords >/dev/null 2>&1
  if [ "$APP_REPLACED" = 1 ]; then
    if [ -d "$PREV_DIR" ]; then
      rm -rf "$APP_DIR"
      mv "$PREV_DIR" "$APP_DIR"
      prev_restored=1
      say "  · $(L "restored the previous application version" "приложение восстановлено из предыдущей версии")"
    else
      rm -rf "$APP_DIR"
      say "  · $(L "removed ${APP_DIR}" "каталог ${APP_DIR} удалён")"
    fi
  fi
  rm -rf "$STAGE_DIR" >/dev/null 2>&1

  if [ "$UNIT_INSTALLED" = 1 ]; then
    if [ -n "$UNIT_BACKUP" ] && [ -f "$UNIT_BACKUP" ]; then
      # Откат обновления: юнит был до нас — возвращаем файл и прежнее
      # состояние enabled/disabled, а не отключаем сервис (W-14).
      cp -a "$UNIT_BACKUP" "$UNIT_FILE" >/dev/null 2>&1
      systemctl daemon-reload >/dev/null 2>&1
      if [ "$UNIT_WAS_ENABLED" = 1 ]; then
        systemctl enable fivewords >/dev/null 2>&1
      else
        systemctl disable fivewords >/dev/null 2>&1
      fi
      say "  · $(L "restored the previous systemd unit" "прежний systemd-юнит восстановлен")"
    else
      systemctl disable fivewords >/dev/null 2>&1
      rm -f "$UNIT_FILE"
      systemctl daemon-reload >/dev/null 2>&1
      say "  · $(L "removed the systemd unit" "systemd-юнит удалён")"
    fi
  fi

  if [ "$prev_restored" = 1 ]; then
    systemctl daemon-reload >/dev/null 2>&1
    systemctl start fivewords >/dev/null 2>&1
    if wait_local_http; then
      say "  · $(L "previous version is running again" "предыдущая версия снова запущена")"
    else
      say "  · $(L "could not start the previous version automatically — check journalctl -u fivewords" "не удалось запустить предыдущую версию автоматически — проверьте journalctl -u fivewords")"
    fi
  fi

  if [ "$NGINX_CONFIGURED" = 1 ]; then
    rm -f "$NGINX_LINK" "$NGINX_SITE" >/dev/null 2>&1
    if [ "$NGINX_DEFAULT_REMOVED" = 1 ] && [ -f "$NGINX_DEFAULT_SITE" ]; then
      ln -sfn "$NGINX_DEFAULT_SITE" "$NGINX_DEFAULT_LINK" >/dev/null 2>&1
    fi
    if command -v nginx >/dev/null 2>&1; then
      if nginx -t >/dev/null 2>&1; then
        systemctl reload nginx >/dev/null 2>&1 || true
      fi
    fi
    if [ "$NGINX_PKG_INSTALLED" = 1 ]; then
      systemctl disable --now nginx >/dev/null 2>&1
    fi
    say "  · $(L "removed the nginx site configuration" "конфигурация nginx удалена")"
  fi

  if [ "$NGINX_RENDERED" = 1 ] && [ -n "$NGINX_BACKUP" ] && [ -f "$NGINX_BACKUP" ]; then
    cp -a "$NGINX_BACKUP" "$NGINX_SITE" >/dev/null 2>&1
    if command -v nginx >/dev/null 2>&1 && nginx -t >/dev/null 2>&1; then
      systemctl reload nginx >/dev/null 2>&1 || true
    fi
    say "  · $(L "restored the previous nginx configuration" "восстановлена прежняя конфигурация nginx")"
  fi

  if [ "$CERT_CREATED" = 1 ] && command -v certbot >/dev/null 2>&1; then
    certbot delete --cert-name "$DOMAIN" -n >/dev/null 2>&1
    say "  · $(L "removed the certificate for ${DOMAIN}" "сертификат ${DOMAIN} удалён")"
  fi

  if [ "$DB_CREATED" = 1 ] && [ -n "$DB_NAME" ] && [ -n "$DB_USER" ] && command -v mariadb >/dev/null 2>&1; then
    mariadb -u root >/dev/null 2>&1 <<SQL
DROP DATABASE IF EXISTS \`${DB_NAME}\`;
DROP USER IF EXISTS '${DB_USER}'@'localhost';
DROP USER IF EXISTS '${DB_USER}'@'127.0.0.1';
FLUSH PRIVILEGES;
SQL
    say "  · $(L "dropped database ${DB_NAME} and user ${DB_USER}" "база ${DB_NAME} и пользователь ${DB_USER} удалены")"
  fi

  if [ "$ENV_CREATED" = 1 ] && [ -f "$ENV_FILE" ]; then
    shred -u "$ENV_FILE" >/dev/null 2>&1 || rm -f "$ENV_FILE"
    say "  · $(L "removed ${ENV_FILE}" "${ENV_FILE} удалён")"
  fi
  if [ "$STATE_WRITTEN" = 1 ]; then
    if [ -n "$STATE_BACKUP" ] && [ -f "$STATE_BACKUP" ]; then
      cp -a "$STATE_BACKUP" "$STATE_FILE" >/dev/null 2>&1
      say "  · $(L "restored the installation state" "состояние установки восстановлено")"
    else
      rm -f "$STATE_FILE" >/dev/null 2>&1
      say "  · $(L "removed the installation state" "состояние установки удалено")"
    fi
  fi

  if [ "$USER_CREATED" = 1 ] && id -u "$APP_USER" >/dev/null 2>&1; then
    userdel "$APP_USER" >/dev/null 2>&1
    say "  · $(L "removed system user ${APP_USER}" "пользователь ${APP_USER} удалён")"
  fi
  if [ "$GROUP_CREATED" = 1 ] && getent group "$APP_GROUP" >/dev/null 2>&1; then
    groupdel "$APP_GROUP" >/dev/null 2>&1
  fi

  if [ "$NODE_CREATED" = 1 ]; then
    rm -rf /opt/node >/dev/null 2>&1
    rm -f /usr/local/bin/node /usr/local/bin/npm /usr/local/bin/npx >/dev/null 2>&1
    say "  · $(L "removed Node.js from /opt/node" "Node.js удалён из /opt/node")"
  fi
  if [ "$SELF_INSTALLED" = 1 ]; then
    rm -f "$INSTALLED_BIN" >/dev/null 2>&1
  fi
  if [ "$SELF_UPDATED" = 1 ] && [ -n "$SELF_BACKUP" ] && [ -f "$SELF_BACKUP" ]; then
    cp -a "$SELF_BACKUP" "$INSTALLED_BIN" >/dev/null 2>&1
    say "  · $(L "restored the previous installer copy" "прежняя копия установщика восстановлена")"
  fi
  rmdir "$STATE_DIR" 2>/dev/null

  say "  · $(L "packages (nginx, MariaDB, certbot, ufw) may remain installed — safe; re-running the installer is allowed" "пакеты (nginx, MariaDB, certbot, ufw) могли остаться установленными — это безопасно; повторный запуск установщика разрешён")"
  say "  ${C_BOLD}$(L "Rollback complete" "Откат завершён")${C_RESET}"
  return 0
}

on_error() {
  local rc=$?
  trap - ERR
  printf '\n%s%s%s %s\n' "$C_RED" "$(L "Error:" "Ошибка:")" "$C_RESET" "$(L "command failed with exit code ${rc} (line ${1:-?})" "команда завершилась с кодом ${rc} (строка ${1:-?})")" >&2
  ROLLBACK_NEEDED=1
  exit "$rc"
}

on_exit() {
  local rc=$?
  trap - EXIT
  if [ "$ROLLBACK_NEEDED" = 1 ] && [ "$DRY_RUN" = 0 ]; then
    ROLLBACK_NEEDED=0
    rollback || true
  fi
  if [ -n "${WORK_DIR:-}" ] && [ -d "$WORK_DIR" ]; then
    rm -rf "$WORK_DIR" >/dev/null 2>&1
  fi
  unset DB_PASSWORD SERVER_SECRET 2>/dev/null || true
  # Снимаем lock-файл только если блокировку держали мы: при отказе flock
  # файл принадлежит другому запуску установщика.
  if [ "$LOCK_HELD" = 1 ]; then
    exec 9>&- 2>/dev/null || true
    rm -f "$LOCK_FILE" >/dev/null 2>&1 || true
  fi
  exit "$rc"
}

install_traps() {
  trap 'on_error "$LINENO"' ERR
  trap on_exit EXIT
}

acquire_lock() {
  mkdir -p "$(dirname "$LOCK_FILE")" 2>/dev/null || true
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    die "$(L "another installer run is already in progress (${LOCK_FILE})" "уже выполняется другой запуск установщика (${LOCK_FILE})")"
  fi
  LOCK_HELD=1
}

# --- Исходники приложения ----------------------------------------------------
extract_archive_to() {
  local archive="$1"
  local dest="$2"
  local unpack entries root
  unpack="$(mktemp -d "${WORK_DIR}/unpack.XXXXXX")"
  tar -xf "$archive" -C "$unpack"
  entries="$(find "$unpack" -mindepth 1 -maxdepth 1 -printf '%f\n')"
  if [ "$(printf '%s\n' "$entries" | grep -c . || true)" = "1" ] && [ -d "${unpack}/${entries}" ]; then
    root="${unpack}/${entries}"
    cp -a "${root}/." "$dest/"
  else
    cp -a "${unpack}/." "$dest/"
  fi
  rm -rf "$unpack"
}

validate_source_tree() {
  local dir="$1"
  local missing="" f
  for f in package.json package-lock.json server/main.js server/app.js deploy/schema.sql \
    deploy/fivewords.service web/index.html words/ru.txt words/en.txt locales/ru.json locales/en.json; do
    [ -f "${dir}/${f}" ] || missing="${missing} ${f}"
  done
  if [ -n "$missing" ]; then
    fatal "$(L "the source does not look like Five Words: missing files:${missing}" "источник не похож на Five Words: нет файлов:${missing}")"
  fi
  NEW_APP_VERSION="$(sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "${dir}/package.json" | head -n 1)"
  if [ -z "$NEW_APP_VERSION" ]; then
    fatal "$(L "could not read the application version from package.json" "не удалось определить версию приложения из package.json")"
  fi
}

stage_source() {
  local dest="$1"
  if [ -n "$SOURCE" ]; then
    if [ -d "$SOURCE" ]; then
      SOURCE_REF="local:${SOURCE}"
      info "$(L "Source: directory ${SOURCE}" "Источник: каталог ${SOURCE}")"
      tar -C "$SOURCE" \
        --exclude='./.git' --exclude='./node_modules' --exclude='./.env' \
        --exclude='./test-results' --exclude='./playwright-report' \
        -cf - . | tar -C "$dest" -xf -
    elif [ -f "$SOURCE" ]; then
      SOURCE_REF="local:${SOURCE}"
      local hash
      hash="$(sha256sum "$SOURCE" | awk '{ print $1 }')"
      info "$(L "Source: archive ${SOURCE}" "Источник: архив ${SOURCE}")"
      info "$(L "Archive SHA-256: ${hash}" "SHA-256 архива: ${hash}")"
      extract_archive_to "$SOURCE" "$dest"
    else
      fatal "$(L "source not found: ${SOURCE}" "источник не найден: ${SOURCE}")"
    fi
  else
    if [ -z "$SOURCE_URL" ] || [ "$SOURCE_SHA256" = "$SOURCE_SHA256_PLACEHOLDER" ]; then
      fatal "$(L "this installer build has no pinned SHA-256 for the release archive; use --source" "в этой сборке установщика не задан SHA-256 релизного архива; используйте --source")"
    fi
    SOURCE_REF="$SOURCE_URL"
    local archive="${WORK_DIR}/source.tar.gz"
    info "$(L "Downloading the release archive..." "Скачивание релизного архива...")"
    curl -fsSL --proto '=https' --tlsv1.2 --retry 3 -o "$archive" "$SOURCE_URL"
    if ! printf '%s  %s\n' "$SOURCE_SHA256" "$archive" | sha256sum -c - >/dev/null 2>&1; then
      fatal "$(L "release archive SHA-256 mismatch — extraction cancelled" "SHA-256 релизного архива не совпал — распаковка отменена")"
    fi
    info "$(L "Source: ${SOURCE_URL} (SHA-256 verified)" "Источник: ${SOURCE_URL} (SHA-256 проверен)")"
    extract_archive_to "$archive" "$dest"
  fi
  validate_source_tree "$dest"
}

# --- Система -----------------------------------------------------------------
apt_get_install() {
  DEBIAN_FRONTEND=noninteractive apt-get -qq -y \
    -o Dpkg::Options::=--force-confdef \
    -o Dpkg::Options::=--force-confold \
    install "$@"
}

prepare_host() {
  step "$(L "Preparing the system" "Подготовка системы")"
  export DEBIAN_FRONTEND=noninteractive
  info "$(L "Updating package index and base packages..." "Обновление индекса пакетов и базовых пакетов...")"
  apt-get -qq update
  apt-get -qq -y \
    -o Dpkg::Options::=--force-confdef \
    -o Dpkg::Options::=--force-confold \
    upgrade
  apt_get_install ca-certificates curl xz-utils openssl gnupg ufw libatomic1
  ok "$(L "Base packages installed" "Базовые пакеты установлены")"

  # swap и core-дампы не нужны: в подкачку и дампы могут попасть данные из памяти.
  swapoff -a 2>/dev/null || true
  if [ -f /etc/fstab ]; then
    sed -i '/[[:space:]]swap[[:space:]]/d' /etc/fstab
  fi
  install -d -m 0755 /etc/security/limits.d
  printf '* hard core 0\n' >/etc/security/limits.d/90-fivewords.conf
  chmod 644 /etc/security/limits.d/90-fivewords.conf

  # journald в память: логи не выживают перезагрузку и не копятся на диске.
  install -d -m 0755 /etc/systemd/journald.conf.d
  printf '[Journal]\nStorage=volatile\nSystemMaxUse=64M\n' >/etc/systemd/journald.conf.d/90-fivewords.conf
  chmod 644 /etc/systemd/journald.conf.d/90-fivewords.conf
  systemctl restart systemd-journald
  rm -rf /var/log/journal

  # Firewall: наружу только SSH, HTTP и HTTPS. Порт приложения 3000 закрыт.
  # Порты открываем явно до enable: профиль Nginx Full появляется только после установки nginx.
  if ! ufw allow OpenSSH >/dev/null 2>&1; then
    ufw allow 22/tcp >/dev/null
  fi
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null
  ok "$(L "swap off, core dumps disabled, journald volatile, ufw: SSH/80/443" "swap отключён, core-дампы запрещены, journald в памяти, ufw: SSH/80/443")"
}

install_node() {
  step "$(L "Node.js v${NODE_VERSION}" "Node.js v${NODE_VERSION}")"
  if [ -x /opt/node/bin/node ] && [ "$(/opt/node/bin/node --version 2>/dev/null || true)" = "v${NODE_VERSION}" ]; then
    ln -sfn /opt/node/bin/node /usr/local/bin/node
    ln -sfn /opt/node/bin/npm /usr/local/bin/npm
    ln -sfn /opt/node/bin/npx /usr/local/bin/npx
    ok "$(L "Node.js v${NODE_VERSION} is already installed in /opt/node" "Node.js v${NODE_VERSION} уже установлен в /opt/node")"
    return 0
  fi
  if command -v node >/dev/null 2>&1 && [ ! -x /opt/node/bin/node ]; then
    local current
    current="$(node --version 2>/dev/null || true)"
    if [ "$current" != "v${NODE_VERSION}" ]; then
      fatal "$(L "another Node.js (${current}) is already installed; a clean server is required (expected v${NODE_VERSION})" "на сервере уже установлен Node.js ${current}; нужен чистый сервер (ожидается v${NODE_VERSION})")"
    fi
  fi
  local sha
  case "$NODE_ARCH" in
    x64) sha="$NODE_SHA256_X64" ;;
    arm64) sha="$NODE_SHA256_ARM64" ;;
    *) fatal "$(L "unsupported architecture: ${ARCH}" "неподдерживаемая архитектура: ${ARCH}")" ;;
  esac
  local tmp tarball
  tmp="$(mktemp -d "${WORK_DIR}/node.XXXXXX")"
  tarball="${tmp}/node-v${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz"
  info "$(L "Downloading Node.js v${NODE_VERSION} (${NODE_ARCH})..." "Скачивание Node.js v${NODE_VERSION} (${NODE_ARCH})...")"
  curl -fsSL --proto '=https' --tlsv1.2 --retry 3 -o "$tarball" \
    "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz"
  if ! printf '%s  %s\n' "$sha" "$tarball" | sha256sum -c - >/dev/null 2>&1; then
    fatal "$(L "Node.js v${NODE_VERSION} SHA-256 mismatch — installation aborted" "SHA-256 Node.js v${NODE_VERSION} не совпал — установка прервана")"
  fi
  tar -xJf "$tarball" -C "$tmp"
  rm -rf /opt/node
  mv "${tmp}/node-v${NODE_VERSION}-linux-${NODE_ARCH}" /opt/node
  chown -R root:root /opt/node
  chmod -R go-w /opt/node
  ln -sfn /opt/node/bin/node /usr/local/bin/node
  ln -sfn /opt/node/bin/npm /usr/local/bin/npm
  ln -sfn /opt/node/bin/npx /usr/local/bin/npx
  rm -rf "$tmp"
  NODE_CREATED=1
  if [ "$(/usr/local/bin/node --version 2>/dev/null || true)" != "v${NODE_VERSION}" ]; then
    fatal "$(L "Node.js reported an unexpected version after installation" "Node.js установился с неожиданной версией")"
  fi
  ok "$(L "Node.js v${NODE_VERSION} (${NODE_ARCH}) installed, SHA-256 verified" "Node.js v${NODE_VERSION} (${NODE_ARCH}) установлен, SHA-256 проверен")"
}

install_mariadb() {
  local mariadb_title="MariaDB 11.4 LTS"
  local use_distro_mariadb=0
  if [ "$OS_ID" = debian ] && [ "$OS_VERSION_ID" = 13 ]; then
    use_distro_mariadb=1
    mariadb_title="$(L "MariaDB 11.8 LTS (Debian repositories)" "MariaDB 11.8 LTS (репозиторий Debian)")"
  elif [ "$OS_ID" = ubuntu ] && [ "$OS_VERSION_ID" = 26.04 ]; then
    use_distro_mariadb=1
    mariadb_title="$(L "MariaDB 11.8 LTS (Ubuntu repositories)" "MariaDB 11.8 LTS (репозиторий Ubuntu)")"
  fi
  step "$mariadb_title"
  if command -v mariadb >/dev/null 2>&1 || dpkg -s mariadb-server >/dev/null 2>&1; then
    local version
    version="$(mariadb --version 2>/dev/null || true)"
    case "$version" in
      *11.4.* | *11.8.*) ok "$(L "MariaDB is already installed: ${version}" "MariaDB уже установлена: ${version}")" ;;
      *) fatal "$(L "MariaDB ${version:-unknown version} is installed; v1 supports MariaDB 11.4 or 11.8 LTS" "уже установлена MariaDB ${version:-версия неизвестна}; v1 поддерживает MariaDB 11.4 или 11.8 LTS")" ;;
    esac
  elif [ "$use_distro_mariadb" = 1 ]; then
    if [ "$OS_ID" = debian ]; then
      info "$(L "Installing MariaDB 11.8 LTS from Debian repositories..." "Установка MariaDB 11.8 LTS из репозитория Debian...")"
    else
      info "$(L "Installing MariaDB 11.8 LTS from Ubuntu repositories..." "Установка MariaDB 11.8 LTS из репозитория Ubuntu...")"
    fi
    apt_get_install mariadb-server
  else
    # Скрипт вендора скачивается в приватный WORK_DIR (mktemp) и сверяется с
    # закреплённым SHA-256 до запуска: подмена на стороне r.mariadb.com или
    # зеркала не даёт root-исполнения (W-16/W-18); при несовпадении — fail-closed.
    local setup_script actual_sha
    setup_script="$(mktemp "${WORK_DIR}/mariadb_repo_setup.XXXXXX")"
    info "$(L "Adding the official MariaDB 11.4 repository..." "Подключение официального репозитория MariaDB 11.4...")"
    curl -fsSL --proto '=https' --tlsv1.2 --retry 3 -o "$setup_script" "$MARIADB_SETUP_URL"
    actual_sha="$(sha256sum "$setup_script" | awk '{ print $1 }')"
    if [ "$actual_sha" != "$MARIADB_SETUP_SHA256" ]; then
      rm -f "$setup_script"
      fatal "$(L "mariadb_repo_setup SHA-256 mismatch: expected ${MARIADB_SETUP_SHA256}, got ${actual_sha} — the vendor script changed; update the installer" "SHA-256 mariadb_repo_setup не совпал: ожидался ${MARIADB_SETUP_SHA256}, получен ${actual_sha} — скрипт вендора изменился; обновите установщик")"
    fi
    ok "$(L "mariadb_repo_setup verified by SHA-256" "mariadb_repo_setup проверен по SHA-256")"
    bash "$setup_script" --mariadb-server-version=11.4 >/dev/null
    rm -f "$setup_script"
    apt-get -qq update
    apt_get_install mariadb-server
  fi

  install -d -m 0755 /etc/mysql/mariadb.conf.d
  cat >/etc/mysql/mariadb.conf.d/90-fivewords.cnf <<'EOF'
[mysqld]
bind-address = 127.0.0.1
event_scheduler = ON
performance_schema = OFF
EOF
  chmod 644 /etc/mysql/mariadb.conf.d/90-fivewords.cnf
  systemctl enable mariadb >/dev/null 2>&1
  systemctl restart mariadb

  local attempt
  for attempt in $(seq 1 30); do
    if mariadb -u root -N -B -e 'SELECT 1' >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done
  if ! mariadb -u root -N -B -e 'SELECT 1' >/dev/null 2>&1; then
    fatal "$(L "MariaDB does not respond after start" "MariaDB не отвечает после запуска")"
  fi
  local scheduler
  scheduler="$(mariadb -u root -N -B -e "SHOW VARIABLES LIKE 'event_scheduler'" | awk '{ print $2 }')"
  if [ "$scheduler" != "ON" ]; then
    fatal "$(L "event_scheduler is not ON (got: ${scheduler:-?})" "event_scheduler не включён (получено: ${scheduler:-?})")"
  fi
  ok "$(L "MariaDB: 127.0.0.1, event_scheduler=ON, performance_schema=OFF" "MariaDB: 127.0.0.1, event_scheduler=ON, performance_schema=OFF")"
}

# --- Приложение --------------------------------------------------------------
ensure_app_user() {
  if ! getent group "$APP_GROUP" >/dev/null 2>&1; then
    groupadd --system "$APP_GROUP"
    GROUP_CREATED=1
  fi
  if ! id -u "$APP_USER" >/dev/null 2>&1; then
    useradd --system --gid "$APP_GROUP" --no-create-home --home-dir "$APP_DIR" \
      --shell /usr/sbin/nologin "$APP_USER"
    USER_CREATED=1
    ok "$(L "Created system user ${APP_USER} (no shell, no home)" "создан системный пользователь ${APP_USER} (без shell и домашнего каталога)")"
  else
    ok "$(L "User ${APP_USER} already exists" "пользователь ${APP_USER} уже существует")"
  fi
  return 0
}

generate_secrets() {
  DB_NAME="fivewords_$(openssl rand -hex 6)"
  DB_USER="fivewords_$(openssl rand -hex 4)"
  # 32 случайных байта в base64url без паддинга — ровно 43 символа (как требует server/config.js).
  DB_PASSWORD="$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')"
  SERVER_SECRET="$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')"
  if ! printf '%s' "$SERVER_SECRET" | grep -Eq '^[A-Za-z0-9_-]{43}$'; then
    fatal "$(L "failed to generate SERVER_SECRET" "не удалось сгенерировать SERVER_SECRET")"
  fi
  if ! printf '%s' "$DB_PASSWORD" | grep -Eq '^[A-Za-z0-9_-]{43}$'; then
    fatal "$(L "failed to generate the database password" "не удалось сгенерировать пароль БД")"
  fi
  if ! printf '%s' "$DB_NAME" | grep -Eq '^fivewords_[0-9a-f]{12}$'; then
    fatal "$(L "failed to generate the database name" "не удалось сгенерировать имя базы")"
  fi
  if ! printf '%s' "$DB_USER" | grep -Eq '^fivewords_[0-9a-f]{8}$'; then
    fatal "$(L "failed to generate the database user" "не удалось сгенерировать имя пользователя БД")"
  fi
  ok "$(L "Secrets generated on the server (values are never printed): database ${DB_NAME}, user ${DB_USER}" "Секреты сгенерированы на сервере (значения не выводятся): база ${DB_NAME}, пользователь ${DB_USER}")"
}

stage_app_files() {
  step "$(L "Preparing application code" "Подготовка кода приложения")"
  rm -rf "$STAGE_DIR"
  mkdir -p "$STAGE_DIR"
  stage_source "$STAGE_DIR"
  info "$(L "Application version in the source: ${NEW_APP_VERSION}" "Версия приложения в источнике: ${NEW_APP_VERSION}")"
  rm -f "${STAGE_DIR}/.env"
  info "$(L "Installing production dependencies (npm ci --omit=dev)..." "Установка production-зависимостей (npm ci --omit=dev)...")"
  (cd "$STAGE_DIR" && npm ci --omit=dev --no-audit --no-fund)
  chown -R root:root "$STAGE_DIR"
  find "$STAGE_DIR" -type d -exec chmod 755 {} +
  find "$STAGE_DIR" -type f -exec chmod 644 {} +
  ok "$(L "Code staged in ${STAGE_DIR}: npm ci --omit=dev, root:root, dirs 755, files 644" "Код подготовлен в ${STAGE_DIR}: npm ci --omit=dev, root:root, каталоги 755, файлы 644")"
}

activate_staged_app() {
  systemctl stop fivewords >/dev/null 2>&1 || true
  rm -rf "$PREV_DIR"
  if [ -d "$APP_DIR" ]; then
    mv "$APP_DIR" "$PREV_DIR"
  fi
  mv "$STAGE_DIR" "$APP_DIR"
  APP_REPLACED=1
  ok "$(L "Updated ${APP_DIR}" "Каталог ${APP_DIR} обновлён")"
}

setup_database() {
  step "$(L "Database" "База данных")"
  if [ "$STATE_PRESENT" = 1 ] && [ -f "$ENV_FILE" ]; then
    if ! printf '%s' "$DB_NAME" | grep -Eq '^fivewords_[0-9a-f]{12}$' ||
      ! printf '%s' "$DB_USER" | grep -Eq '^fivewords_[0-9a-f]{8}$'; then
      fatal "$(L "installation state is corrupted: invalid DB_NAME/DB_USER" "состояние установки повреждено: некорректные DB_NAME/DB_USER")"
    fi
    mariadb -u root "$DB_NAME" <"$APP_DIR/deploy/schema.sql"
    ok "$(L "Schema applied (IF NOT EXISTS); database ${DB_NAME} kept" "Схема применена (IF NOT EXISTS); база ${DB_NAME} сохранена")"
    return 0
  fi

  generate_secrets
  DB_CREATED=1
  mariadb -u root <<SQL
CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '${DB_USER}'@'localhost' IDENTIFIED BY '${DB_PASSWORD}';
CREATE USER IF NOT EXISTS '${DB_USER}'@'127.0.0.1' IDENTIFIED BY '${DB_PASSWORD}';
GRANT SELECT, INSERT, UPDATE, DELETE ON \`${DB_NAME}\`.* TO '${DB_USER}'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON \`${DB_NAME}\`.* TO '${DB_USER}'@'127.0.0.1';
SQL
  mariadb -u root "$DB_NAME" <"$APP_DIR/deploy/schema.sql"
  mariadb -u root <<SQL
REVOKE ALL PRIVILEGES ON \`${DB_NAME}\`.* FROM '${DB_USER}'@'localhost';
REVOKE ALL PRIVILEGES ON \`${DB_NAME}\`.* FROM '${DB_USER}'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON \`${DB_NAME}\`.secrets TO '${DB_USER}'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON \`${DB_NAME}\`.secrets TO '${DB_USER}'@'127.0.0.1';
FLUSH PRIVILEGES;
SQL
  ok "$(L "Created database ${DB_NAME} and user ${DB_USER}; privileges only on ${DB_NAME}.secrets (SELECT/INSERT/UPDATE/DELETE)" "Созданы база ${DB_NAME} и пользователь ${DB_USER}; права только на ${DB_NAME}.secrets (SELECT/INSERT/UPDATE/DELETE)")"
}

write_env_file() {
  step "$(L "Configuration ${ENV_FILE}" "Конфигурация ${ENV_FILE}")"
  install -d -m 0755 -o root -g root "$STATE_DIR"
  if [ "$STATE_PRESENT" = 1 ]; then
    if [ ! -f "$ENV_FILE" ]; then
      fatal "$(L "${ENV_FILE} is missing — secrets are lost; restore the file or run --uninstall and install again" "${ENV_FILE} отсутствует — секреты утеряны; восстановите файл или выполните --uninstall и установку заново")"
    fi
    if [ "$DEFAULT_LANG_SET" = 1 ] && [ "${ST_DEFAULT_LANG:-}" != "$DEFAULT_LANG" ]; then
      sed -i "s/^APP_LANG=.*/APP_LANG=${DEFAULT_LANG}/" "$ENV_FILE"
      ok "$(L "APP_LANG set to ${DEFAULT_LANG}; secrets untouched" "APP_LANG изменён на ${DEFAULT_LANG}; секреты не тронуты")"
    else
      ok "$(L "Existing ${ENV_FILE} kept; secrets untouched" "Существующий ${ENV_FILE} сохранён; секреты не менялись")"
    fi
  else
    local tmp
    tmp="$(umask 077 && mktemp "${STATE_DIR}/.fivewords.env.XXXXXX")"
    {
      printf 'HOST=%s\n' "$APP_HOST"
      printf 'PORT=%s\n' "$APP_PORT"
      printf 'APP_LANG=%s\n' "$DEFAULT_LANG"
      printf 'TRUST_PROXY=loopback\n'
      printf 'DB_HOST=127.0.0.1\n'
      printf 'DB_PORT=3306\n'
      printf 'DB_NAME=%s\n' "$DB_NAME"
      printf 'DB_USER=%s\n' "$DB_USER"
      printf 'DB_PASSWORD=%s\n' "$DB_PASSWORD"
      printf 'DB_POOL_SIZE=10\n'
      printf 'MAX_SECRETS=50000\n'
      printf 'SERVER_SECRET=%s\n' "$SERVER_SECRET"
    } >"$tmp"
    chown root:root "$tmp"
    chmod 600 "$tmp"
    mv -f "$tmp" "$ENV_FILE"
    ENV_CREATED=1
    ok "$(L "${ENV_FILE} created (root:root 0600); values not printed" "${ENV_FILE} создан (root:root 0600); значения не выводились")"
  fi
  chown root:root "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  return 0
}

install_systemd_unit() {
  step "$(L "systemd: fivewords.service" "systemd: fivewords.service")"
  if [ -f "$UNIT_FILE" ]; then
    if [ -z "$UNIT_BACKUP" ]; then
      cp -a "$UNIT_FILE" "${WORK_DIR}/fivewords.service.bak"
      UNIT_BACKUP="${WORK_DIR}/fivewords.service.bak"
    fi
    # Запоминаем прежнее состояние автозапуска: rollback обновления вернёт
    # именно его, а не отключит восстановленный юнит (W-14).
    if systemctl is-enabled --quiet fivewords 2>/dev/null; then
      UNIT_WAS_ENABLED=1
    fi
  fi
  install -m 0644 -o root -g root "$APP_DIR/deploy/fivewords.service" "$UNIT_FILE"
  UNIT_INSTALLED=1
  systemctl daemon-reload
  systemctl enable fivewords >/dev/null 2>&1
  ok "$(L "Unit installed: ${UNIT_FILE} (hardening from deploy/fivewords.service)" "Юнит установлен: ${UNIT_FILE} (hardening из deploy/fivewords.service)")"
}

wait_local_http() {
  local attempt
  for attempt in $(seq 1 30); do
    if curl -fsS -o /dev/null --max-time 2 "http://${APP_HOST}:${APP_PORT}/" 2>/dev/null; then
      return 0
    fi
    if ! systemctl is-active --quiet fivewords 2>/dev/null; then
      break
    fi
    sleep 1
  done
  return 1
}

start_service() {
  step "$(L "Starting the service" "Запуск сервиса")"
  systemctl restart fivewords
  if ! wait_local_http; then
    local logs
    logs="$(journalctl -u fivewords -n 20 --no-pager 2>/dev/null || true)"
    if [ -n "$logs" ]; then printf '%s\n' "$logs" >&2; fi
    fatal "$(L "the fivewords service does not respond on http://${APP_HOST}:${APP_PORT}/" "сервис fivewords не отвечает на http://${APP_HOST}:${APP_PORT}/")"
  fi
  systemctl enable fivewords >/dev/null 2>&1
  ok "$(L "fivewords active, listening on ${APP_HOST}:${APP_PORT}" "fivewords active, слушает ${APP_HOST}:${APP_PORT}")"
}

check_local_api() {
  local code
  code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 \
    -X POST -H 'content-type: application/json' --data '{}' \
    "http://${APP_HOST}:${APP_PORT}/api/v1/secrets" || true)"
  if [ "$code" != "400" ]; then
    fatal "$(L "API check failed: POST /api/v1/secrets returned ${code:-no response} instead of 400" "API не прошёл проверку: POST /api/v1/secrets вернул ${code:-нет ответа} вместо 400")"
  fi
  ok "$(L "API responds: POST /api/v1/secrets → 400 invalid_request (expected for an empty body)" "API отвечает: POST /api/v1/secrets → 400 invalid_request (ожидаемо для пустого тела)")"
}

# --- nginx и сертификат ------------------------------------------------------
install_nginx_packages() {
  if ! command -v nginx >/dev/null 2>&1; then
    apt_get_install nginx certbot python3-certbot-nginx
    NGINX_PKG_INSTALLED=1
    ok "$(L "nginx, certbot and python3-certbot-nginx installed" "nginx, certbot и python3-certbot-nginx установлены")"
  else
    if ! command -v certbot >/dev/null 2>&1; then
      apt_get_install certbot python3-certbot-nginx
    fi
    ok "$(L "nginx is already installed" "nginx уже установлен")"
  fi
  systemctl enable nginx >/dev/null 2>&1 || true
}

render_nginx_http() {
  local listen6=""
  if [ "$IPV6_AVAILABLE" = 1 ]; then listen6="    listen [::]:80;"; fi
  cat >"$NGINX_SITE" <<EOF
# SPDX-License-Identifier: AGPL-3.0-only
# Сгенерировано установщиком Five Words (deploy/install.sh); ручные правки будут перезаписаны.
# Зона limit_conn объявляется в http-контексте: этот файл включается в http.
limit_conn_zone \$binary_remote_addr zone=fivewords_conn:10m;
server {
    listen 80;
${listen6}
    server_name ${DOMAIN};

    server_tokens off;
    access_log off;
    error_log stderr crit;

    client_max_body_size 16k;

    # Потолок одновременных соединений с одного IP: long-poll держит соединение
    # до 25 с, поэтому флуд ожиданиями ограничен; браузеру и офисному NAT 32 хватает.
    limit_conn fivewords_conn 32;
    limit_conn_status 429;

    location /.well-known/acme-challenge/ {
        root /var/www/fivewords-acme;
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

    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types text/css text/javascript application/javascript application/json application/manifest+json image/svg+xml application/wasm;
}
EOF
  chmod 644 "$NGINX_SITE"
}

configure_nginx_http() {
  step "$(L "nginx: HTTP before issuing the certificate" "nginx: HTTP перед выпуском сертификата")"
  install_nginx_packages
  mkdir -p /var/www/fivewords-acme
  render_nginx_http
  NGINX_CONFIGURED=1
  ln -sfn "$NGINX_SITE" "$NGINX_LINK"
  if [ -L "$NGINX_DEFAULT_LINK" ] || [ -f "$NGINX_DEFAULT_LINK" ]; then
    rm -f "$NGINX_DEFAULT_LINK"
    NGINX_DEFAULT_REMOVED=1
  fi
  nginx -t
  if systemctl is-active --quiet nginx 2>/dev/null; then
    systemctl reload nginx
  else
    systemctl start nginx
  fi
  ok "$(L "nginx serves ${DOMAIN} over HTTP (ACME challenge and app proxy)" "nginx обслуживает ${DOMAIN} по HTTP (ACME-челлендж и прокси на приложение)")"
}

configure_certbot_hook() {
  install -d -m 0755 /etc/letsencrypt/renewal-hooks/deploy
  cat >/etc/letsencrypt/renewal-hooks/deploy/fivewords-reload-nginx.sh <<'EOF'
#!/bin/sh
# Перезагрузка nginx после продления сертификата (создано установщиком Five Words).
systemctl reload nginx
EOF
  chmod 755 /etc/letsencrypt/renewal-hooks/deploy/fivewords-reload-nginx.sh
  systemctl enable --now certbot.timer >/dev/null 2>&1 || true
}

obtain_certificate() {
  step "$(L "Let's Encrypt certificate for ${DOMAIN}" "Сертификат Let's Encrypt для ${DOMAIN}")"
  local cert_dir="/etc/letsencrypt/live/${DOMAIN}"
  if [ -f "${cert_dir}/fullchain.pem" ] && [ -f "${cert_dir}/privkey.pem" ]; then
    ok "$(L "Certificate already exists — issuance skipped" "Сертификат уже существует — повторный выпуск не требуется")"
    configure_certbot_hook
    return 0
  fi
  configure_certbot_hook
  local args
  args=(certonly --nginx -d "$DOMAIN" --agree-tos -n)
  if [ "$CERTBOT_STAGING" = 1 ]; then
    args+=(--staging)
    info "$(L "Staging mode: Let's Encrypt staging certificate, not trusted by browsers (debugging only)" "Staging-режим: сертификат Let's Encrypt staging, браузеры ему не доверяют (только для отладки)")"
  fi
  if [ -n "$EMAIL" ]; then
    args+=(-m "$EMAIL")
  else
    args+=(--register-unsafely-without-email)
  fi
  info "$(L "Requesting a certificate from Let's Encrypt..." "Запрос сертификата у Let's Encrypt...")"
  if ! certbot "${args[@]}" >/dev/null; then
    fatal "$(L "certbot could not obtain a certificate for ${DOMAIN}; check DNS, ports 80/443 and Let's Encrypt rate limits" "certbot не смог получить сертификат для ${DOMAIN}; проверьте DNS, порты 80/443 и лимиты Let's Encrypt")"
  fi
  CERT_CREATED=1
  if [ ! -f "${cert_dir}/fullchain.pem" ] || [ ! -f "${cert_dir}/privkey.pem" ]; then
    fatal "$(L "the certificate did not appear in ${cert_dir}" "сертификат не появился в ${cert_dir}")"
  fi
  ok "$(L "Let's Encrypt certificate issued" "Сертификат Let's Encrypt выпущен")"
}

render_nginx_tls() {
  local listen6=""
  local listen6_tls=""
  if [ "$IPV6_AVAILABLE" = 1 ]; then
    listen6="    listen [::]:80;"
    listen6_tls="    listen [::]:443 ssl;"
  fi
  cat >"$NGINX_SITE" <<EOF
# SPDX-License-Identifier: AGPL-3.0-only
# Сгенерировано установщиком Five Words (deploy/install.sh); ручные правки будут перезаписаны.
# HSTS и остальные security-заголовки отдаёт приложение (server/app.js).
# Зона limit_conn объявляется в http-контексте: этот файл включается в http.
limit_conn_zone \$binary_remote_addr zone=fivewords_conn:10m;
server {
    listen 80;
${listen6}
    server_name ${DOMAIN};

    server_tokens off;
    access_log off;
    error_log stderr crit;

    location /.well-known/acme-challenge/ {
        root /var/www/fivewords-acme;
    }

    location / {
        return 301 https://${DOMAIN}\$request_uri;
    }
}

server {
    listen 443 ssl;
${listen6_tls}
    server_name ${DOMAIN};

    server_tokens off;
    access_log off;
    error_log stderr crit;

    ssl_certificate /etc/letsencrypt/live/${DOMAIN}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${DOMAIN}/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    # Только ECDHE+AEAD для TLS 1.2: без CBC и non-PFS наборов (AES128-SHA и пр.);
    # у TLS 1.3 свои AEAD-наборы по умолчанию (F-02 black-box проверки).
    ssl_ciphers 'ECDHE+AESGCM:ECDHE+CHACHA20';
    ssl_prefer_server_ciphers on;
    ssl_session_timeout 1d;
    ssl_session_cache shared:fivewords_ssl:10m;
    ssl_session_tickets off;

    client_max_body_size 16k;

    # Потолок одновременных соединений с одного IP: long-poll держит соединение
    # до 25 с, поэтому флуд ожиданиями ограничен; браузеру и офисному NAT 32 хватает.
    limit_conn fivewords_conn 32;
    limit_conn_status 429;

    # Ошибки самого nginx (битый запрос, длинный URI, тело сверх 16 КБ, TRACE,
    # limit_conn) отдаём тем же generic JSON, что и приложение, — без HTML-страниц
    # nginx, с Cache-Control: no-store и security-заголовками (F-03 black-box проверки).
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

    # При 414 (строка запроса длиннее буфера) r->uri ещё пуст: named location
    # дал бы 500, поэтому внутренний URI-локейшн с internal.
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

    location /.well-known/acme-challenge/ {
        root /var/www/fivewords-acme;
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

    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types text/css text/javascript application/javascript application/json application/manifest+json image/svg+xml application/wasm;
}
EOF
  chmod 644 "$NGINX_SITE"
}

configure_nginx_tls() {
  step "$(L "nginx: HTTPS and redirect" "nginx: HTTPS и редирект")"
  render_nginx_tls
  nginx -t
  systemctl reload nginx
  ok "$(L "nginx: HTTPS for ${DOMAIN}, HTTP → HTTPS, server_tokens off, access_log off, error_log stderr crit" "nginx: HTTPS для ${DOMAIN}, HTTP → HTTPS, server_tokens off, access_log off, error_log stderr crit")"
}

# При --update сайт nginx остаётся от прошлой версии: перерисовываем его текущим
# шаблоном, чтобы обновление получало поздние ужесточения (TLS 1.2 только
# ECDHE+AEAD, JSON-ответы самого nginx, limit_conn). Прежний файл сохраняется
# в WORK_DIR: rollback() вернёт его при откате, а при отказе nginx — сразу.
update_nginx_config() {
  if [ ! -f "$NGINX_SITE" ] || ! command -v nginx >/dev/null 2>&1; then
    info "$(L "nginx site ${NGINX_SITE} not found (manual installation) — the web server config is left as is" "сайт nginx ${NGINX_SITE} не найден (ручная установка) — конфигурация веб-сервера не меняется")"
    return 0
  fi
  if [ ! -f "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem" ]; then
    warn "$(L "certificate for ${DOMAIN} not found — the nginx config is left as is" "сертификат для ${DOMAIN} не найден — конфигурация nginx не меняется")"
    return 0
  fi
  step "$(L "nginx: current config template" "nginx: актуальный шаблон конфигурации")"
  NGINX_BACKUP="${WORK_DIR}/fivewords.nginx.bak"
  cp -a "$NGINX_SITE" "$NGINX_BACKUP"
  NGINX_RENDERED=1
  render_nginx_tls
  if ! nginx -t; then
    cp -a "$NGINX_BACKUP" "$NGINX_SITE"
    NGINX_RENDERED=0
    fatal "$(L "nginx rejected the updated configuration — the previous file is back" "nginx не принял обновлённую конфигурацию — прежний файл возвращён")"
  fi
  systemctl reload nginx
  ok "$(L "nginx config is up to date: TLS 1.2 ECDHE-only, nginx JSON errors, limit_conn" "конфиг nginx актуален: TLS 1.2 только ECDHE, JSON-ошибки самого nginx, limit_conn")"
}

# --- Проверки после установки и состояние ------------------------------------
verify_public() {
  step "$(L "Post-install checks" "Проверки после установки")"
  if systemctl is-active --quiet fivewords; then
    ok "$(L "systemd: fivewords active" "systemd: fivewords active")"
  else
    fatal "$(L "the fivewords service is not active" "служба fivewords не активна")"
  fi
  if ! wait_local_http; then
    fatal "$(L "the application does not respond locally on http://${APP_HOST}:${APP_PORT}/" "приложение не отвечает локально на http://${APP_HOST}:${APP_PORT}/")"
  fi
  ok "$(L "the application responds locally: http://${APP_HOST}:${APP_PORT}/" "приложение отвечает локально: http://${APP_HOST}:${APP_PORT}/")"

  # Приложение не должно слушать наружу.
  local bad_listen
  bad_listen="$(ss -ltnH 2>/dev/null | awk -v p="$APP_PORT" '{ n = split($4, a, ":"); if (a[n] == p) print $4 }' | grep -v "^127\\.0\\.0\\.1:${APP_PORT}$" || true)"
  if [ -n "$bad_listen" ]; then
    fatal "$(L "port ${APP_PORT} listens on more than 127.0.0.1: ${bad_listen}" "порт ${APP_PORT} слушается не только на 127.0.0.1: ${bad_listen}")"
  fi
  ok "$(L "port ${APP_PORT} listens on 127.0.0.1 only" "порт ${APP_PORT} слушается только на 127.0.0.1")"

  local code attempt
  code=""
  for attempt in $(seq 1 10); do
    code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "http://${DOMAIN}/" 2>/dev/null || true)"
    if [ "$code" = "301" ]; then break; fi
    sleep 2
  done
  if [ "$code" != "301" ]; then
    fatal "$(L "http://${DOMAIN}/ returned ${code:-no response} instead of a 301 redirect to HTTPS" "http://${DOMAIN}/ вернул ${code:-нет ответа} вместо 301 на HTTPS")"
  fi
  ok "$(L "http://${DOMAIN}/ → 301 (redirect to HTTPS)" "http://${DOMAIN}/ → 301 (редирект на HTTPS)")"

  # В staging-режиме сертификат недоверенный: проверяем HTTPS без проверки цепочки.
  local curl_tls=()
  if [ "$CERTBOT_STAGING" = 1 ]; then curl_tls=(-k); fi

  local headers
  headers="$(curl -sSI "${curl_tls[@]}" --max-time 15 "https://${DOMAIN}/" 2>/dev/null || true)"
  if ! printf '%s' "$headers" | head -n 1 | grep -q ' 200'; then
    fatal "$(L "https://${DOMAIN}/ did not return 200: $(printf '%s' "$headers" | head -n 1)" "https://${DOMAIN}/ не вернул 200: $(printf '%s' "$headers" | head -n 1)")"
  fi
  ok "$(L "https://${DOMAIN}/ → 200" "https://${DOMAIN}/ → 200")"
  local header
  for header in 'strict-transport-security' 'content-security-policy' 'x-frame-options: DENY' 'referrer-policy: no-referrer'; do
    if printf '%s' "$headers" | grep -qi "^${header}"; then
      ok "$(L "header: ${header}" "заголовок: ${header}")"
    else
      fatal "$(L "https://${DOMAIN}/ is missing the header: ${header}" "на https://${DOMAIN}/ нет заголовка: ${header}")"
    fi
  done

  if curl -fsS "${curl_tls[@]}" --max-time 10 -o /dev/null "https://${DOMAIN}/locales/en.json" &&
    curl -fsS "${curl_tls[@]}" --max-time 10 -o /dev/null "https://${DOMAIN}/words/en.txt"; then
    ok "$(L "Bilingual resources are available (locales/en.json, words/en.txt)" "двуязычные ресурсы доступны (locales/en.json, words/en.txt)")"
  else
    fatal "$(L "bilingual resources are not available over HTTPS" "двуязычные ресурсы недоступны по HTTPS")"
  fi

  # TLS 1.2: только ECDHE+AEAD — non-PFS CBC-набор (AES128-SHA) не должен согласоваться.
  local tls12 cbc12
  tls12="$(echo | timeout 10 openssl s_client -connect "${DOMAIN}:443" -servername "${DOMAIN}" \
    -tls1_2 2>/dev/null || true)"
  cbc12="$(echo | timeout 10 openssl s_client -connect "${DOMAIN}:443" -servername "${DOMAIN}" \
    -tls1_2 -cipher AES128-SHA 2>/dev/null || true)"
  if printf '%s' "$cbc12" | grep -q 'Cipher is AES128-SHA'; then
    fatal "$(L "TLS 1.2 still accepts the non-PFS CBC cipher AES128-SHA" "TLS 1.2 всё ещё принимает non-PFS CBC-шифр AES128-SHA")"
  fi
  if printf '%s' "$tls12" | grep -Eq 'Protocol *: *TLSv1\.2' &&
    printf '%s' "$tls12" | grep -Eq 'Cipher *: *ECDHE-(ECDSA|RSA)-(AES(128|256)-GCM-SHA(256|384)|CHACHA20-POLY1305)'; then
    ok "$(L "TLS 1.2: only ECDHE+AEAD suites (AES128-SHA rejected)" "TLS 1.2: только ECDHE+AEAD (AES128-SHA отклонён)")"
  else
    fatal "$(L "TLS 1.2 did not negotiate an ECDHE+AEAD suite" "TLS 1.2 не согласовал ECDHE+AEAD-набор")"
  fi

  local grants
  grants="$(mariadb -u root -N -B -e "SHOW GRANTS FOR '${DB_USER}'@'localhost'" 2>/dev/null || true)"
  if printf '%s' "$grants" | grep -q "ON \`${DB_NAME}\`.\`secrets\`" &&
    ! printf '%s' "$grants" | grep -Eq "ON \`${DB_NAME}\`\.\*|ALL PRIVILEGES"; then
    ok "$(L "Database privileges: only SELECT/INSERT/UPDATE/DELETE on ${DB_NAME}.secrets" "права БД: только SELECT/INSERT/UPDATE/DELETE на ${DB_NAME}.secrets")"
  else
    fatal "$(L "database user privileges do not match the expected minimal set" "права пользователя БД не совпадают с ожидаемыми")"
  fi

  local scheduler
  scheduler="$(mariadb -u root -N -B -e "SHOW VARIABLES LIKE 'event_scheduler'" 2>/dev/null | awk '{ print $2 }' || true)"
  if [ "$scheduler" = "ON" ]; then
    ok "$(L "event_scheduler=ON (expired record cleanup)" "event_scheduler=ON (очистка истёкших записей)")"
  else
    fatal "$(L "event_scheduler=${scheduler:-?}: expired record cleanup does not work" "event_scheduler=${scheduler:-?}: очистка истёкших записей не работает")"
  fi

  rm -f /var/log/nginx/access.log /var/log/nginx/error.log
  ok "$(L "no access/error logs in /var/log/nginx" "в /var/log/nginx нет access/error логов")"

  if systemctl is-enabled --quiet certbot.timer 2>/dev/null; then
    ok "$(L "auto-renewal: certbot.timer is enabled" "автопродление: certbot.timer включён")"
  else
    warn "$(L "certbot.timer is not enabled — check certificate auto-renewal" "certbot.timer не включён — проверьте автопродление сертификата")"
  fi
  if timeout 180 certbot renew --dry-run --no-random-sleep-on-renew --cert-name "$DOMAIN" >/dev/null 2>&1; then
    ok "$(L "certbot renew --dry-run succeeded" "certbot renew --dry-run успешен")"
  else
    warn "$(L "certbot renew --dry-run failed (network or Let's Encrypt limits) — check later" "certbot renew --dry-run не прошёл (сеть или лимиты Let's Encrypt) — проверьте позже")"
  fi
  return 0
}

write_state() {
  step "$(L "Saving installation state" "Сохранение состояния")"
  NOW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  local installed_at tmp
  installed_at="${ST_INSTALLED_AT:-$NOW}"
  if [ -f "$STATE_FILE" ] && [ -z "$STATE_BACKUP" ]; then
    cp -a "$STATE_FILE" "${WORK_DIR}/install.env.bak"
    STATE_BACKUP="${WORK_DIR}/install.env.bak"
  fi
  tmp="$(umask 077 && mktemp "${STATE_DIR}/.install.env.XXXXXX")"
  {
    printf 'INSTALLER_VERSION=%s\n' "$INSTALLER_VERSION"
    printf 'INSTALLED_AT=%s\n' "$installed_at"
    printf 'UPDATED_AT=%s\n' "$NOW"
    printf 'DOMAIN=%s\n' "$DOMAIN"
    printf 'EMAIL=%s\n' "$EMAIL"
    printf 'DEFAULT_LANG=%s\n' "$DEFAULT_LANG"
    printf 'DB_NAME=%s\n' "$DB_NAME"
    printf 'DB_USER=%s\n' "$DB_USER"
    printf 'APP_VERSION=%s\n' "${NEW_APP_VERSION:-$ST_APP_VERSION}"
    printf 'SOURCE_REF=%s\n' "${SOURCE_REF:-}"
  } >"$tmp"
  chown root:root "$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$STATE_FILE"
  STATE_WRITTEN=1
  ok "$(L "State saved: ${STATE_FILE}" "Состояние сохранено: ${STATE_FILE}")"
}

# Установщик «закреплён», если его SOURCE_SHA256 — не нулевая заглушка:
# релизный ассет install.sh несёт SHA-256 архива, а deploy/install.sh внутри
# архива — заглушку (самоссылка на архив невозможна, см. docs/SELF_HOST §0).
installer_is_pinned() {
  local file="$1" line
  [ -f "$file" ] || return 1
  # Закреплённый установщик: в объявлении SOURCE_SHA256 — 64 hex-символа архива;
  # у архивной копии там ссылка на нулевую заглушку (fail-closed).
  line="$(grep -m1 '^readonly SOURCE_SHA256=' "$file" 2>/dev/null || true)"
  printf '%s\n' "$line" | grep -Eq '^readonly SOURCE_SHA256="[0-9a-f]{64}"$'
}

install_self_copy() {
  # При --update из установленной копии ($SELF == $INSTALLED_BIN) сама копия
  # осталась от прошлой версии: кандидат — установщик из только что
  # развёрнутого релиза (deploy/install.sh в его архиве).
  local source="$SELF"
  if [ "$source" = "$INSTALLED_BIN" ]; then
    source="${APP_DIR}/deploy/install.sh"
  fi
  if [ -n "$source" ] && [ -f "$source" ] && [ "$source" != "$INSTALLED_BIN" ]; then
    # W-17: копия из релизного архива несёт нулевую заглушку SHA-256 — ею
    # нельзя заменить закреплённую установленную копию, иначе следующий
    # --update без --source откажет (fail-closed). Копию обновляет только
    # закреплённый релизный install.sh; при установке с нуля копия ставится.
    if [ -f "$INSTALLED_BIN" ] && installer_is_pinned "$INSTALLED_BIN" &&
      ! installer_is_pinned "$source"; then
      ok "$(L "Installer copy kept: ${INSTALLED_BIN} stays pinned to its release (the archive copy has no pinned SHA-256)" "Копия установщика сохранена: ${INSTALLED_BIN} остаётся закреплённой за своим релизом (у копии из архива нет закреплённого SHA-256)")"
      return 0
    fi
    local existed=0
    if [ -f "$INSTALLED_BIN" ]; then
      existed=1
      SELF_BACKUP="${WORK_DIR}/fivewords-install.bak"
      cp -a "$INSTALLED_BIN" "$SELF_BACKUP"
    fi
    install -m 0755 -o root -g root "$source" "$INSTALLED_BIN"
    if [ "$existed" = 0 ]; then
      SELF_INSTALLED=1
    else
      SELF_UPDATED=1
    fi
    ok "$(L "Installer copy: ${INSTALLED_BIN} (for --update and --uninstall)" "Копия установщика: ${INSTALLED_BIN} (для --update и --uninstall)")"
  fi
  return 0
}

# --- Режимы ------------------------------------------------------------------
run_install() {
  if [ "$DRY_RUN" = 1 ]; then
    print_plan
    return 0
  fi
  acquire_lock
  ROLLBACK_NEEDED=1
  WORK_DIR="$(mktemp -d /tmp/fivewords-install.XXXXXX)"

  prepare_host
  install_node
  install_mariadb
  ensure_app_user
  stage_app_files
  activate_staged_app
  setup_database
  write_env_file
  install_systemd_unit
  start_service
  check_local_api
  configure_nginx_http
  obtain_certificate
  configure_nginx_tls
  verify_public
  write_state
  install_self_copy

  rm -rf "$PREV_DIR"
  ROLLBACK_NEEDED=0
  say ""
  if [ "$STATE_PRESENT" = 1 ]; then
    ok "$(L "Re-run complete: the installation is in order, version ${NEW_APP_VERSION}" "Повторный запуск завершён: установка в порядке, версия ${NEW_APP_VERSION}")"
  else
    ok "$(L "Installation complete: https://${DOMAIN} (version ${NEW_APP_VERSION})" "Установка завершена: https://${DOMAIN} (версия ${NEW_APP_VERSION})")"
  fi
  say "  $(L "Manage:" "Управление:") ${INSTALLED_BIN} --update | --uninstall"
  if [ "$WARN_COUNT" -gt 0 ]; then
    say "  $(L "Warnings:" "Предупреждений:") ${WARN_COUNT} $(L "(see output above)" "(см. вывод выше)")"
  fi
}

run_update() {
  if [ "$DRY_RUN" = 1 ]; then
    print_plan
    return 0
  fi
  if [ "$NON_INTERACTIVE" != 1 ] && [ -t 0 ]; then
    if ! ask_yes_no "$(L "Update the Five Words installation for ${DOMAIN}?" "Обновить установку Five Words для ${DOMAIN}?")" y; then
      say "  $(L "Cancelled." "Отменено.")"
      exit 0
    fi
  fi
  acquire_lock
  ROLLBACK_NEEDED=1
  WORK_DIR="$(mktemp -d /tmp/fivewords-install.XXXXXX)"

  step "$(L "Updating the application" "Обновление приложения")"
  stage_app_files
  if [ "$NEW_APP_VERSION" = "${ST_APP_VERSION:-}" ]; then
    info "$(L "Version unchanged (${NEW_APP_VERSION}): code is reinstalled from the source" "Версия не изменилась (${NEW_APP_VERSION}): код переустанавливается из источника")"
  else
    info "$(L "Version: ${ST_APP_VERSION:-?} → ${NEW_APP_VERSION}" "Версия: ${ST_APP_VERSION:-?} → ${NEW_APP_VERSION}")"
  fi
  if [ -f "$UNIT_FILE" ]; then
    cp -a "$UNIT_FILE" "${WORK_DIR}/fivewords.service.bak"
    UNIT_BACKUP="${WORK_DIR}/fivewords.service.bak"
  fi
  activate_staged_app
  step "$(L "Database schema (idempotent)" "Схема БД (идемпотентно)")"
  mariadb -u root "$DB_NAME" <"$APP_DIR/deploy/schema.sql"
  ok "$(L "Schema applied (IF NOT EXISTS)" "Схема применена (IF NOT EXISTS)")"
  install_systemd_unit
  start_service
  check_local_api
  update_nginx_config
  verify_public
  write_state
  install_self_copy

  rm -rf "$PREV_DIR"
  ROLLBACK_NEEDED=0
  say ""
  ok "$(L "Update complete: ${ST_APP_VERSION:-?} → ${NEW_APP_VERSION} (https://${DOMAIN})" "Обновление завершено: ${ST_APP_VERSION:-?} → ${NEW_APP_VERSION} (https://${DOMAIN})")"
}

run_uninstall() {
  local drop_choice=0
  if [ "$DROP_DB" = 1 ]; then
    drop_choice=1
  elif [ "$KEEP_DB" = 1 ]; then
    drop_choice=0
  elif [ "$NON_INTERACTIVE" = 0 ] && [ -t 0 ]; then
    local answer=""
    if ask_yes_no "$(L "Delete the database ${DB_NAME} and DB user ${DB_USER}?" "Удалить базу данных ${DB_NAME} и пользователя ${DB_USER}?")" n; then
      drop_choice=1
    else
      drop_choice=0
    fi
  fi

  if [ "$DRY_RUN" = 1 ]; then
    print_plan "$drop_choice"
    return 0
  fi
  if [ "$NON_INTERACTIVE" != 1 ] && [ -t 0 ]; then
    if ! ask_yes_no "$(L "Remove the Five Words installation for ${DOMAIN}?" "Удалить установку Five Words для ${DOMAIN}?")" n; then
      say "  $(L "Cancelled." "Отменено.")"
      exit 0
    fi
  fi
  acquire_lock

  step "$(L "Removing the installation" "Удаление установки")"
  systemctl disable --now fivewords >/dev/null 2>&1 || true
  rm -f "$UNIT_FILE"
  systemctl daemon-reload
  ok "$(L "Service fivewords stopped and removed" "служба fivewords остановлена и удалена")"

  rm -f "$NGINX_LINK" "$NGINX_SITE"
  if command -v nginx >/dev/null 2>&1 && nginx -t >/dev/null 2>&1; then
    systemctl reload nginx >/dev/null 2>&1 || true
  fi
  ok "$(L "nginx site removed" "сайт nginx удалён")"

  if command -v certbot >/dev/null 2>&1 && [ -d "/etc/letsencrypt/live/${DOMAIN}" ]; then
    if certbot delete --cert-name "$DOMAIN" -n >/dev/null 2>&1; then
      ok "$(L "Certificate for ${DOMAIN} removed" "сертификат ${DOMAIN} удалён")"
    else
      warn "$(L "could not remove the certificate for ${DOMAIN} via certbot" "не удалось удалить сертификат ${DOMAIN} через certbot")"
    fi
  fi
  # Следы установки в certbot/ACME: deploy-hook продления и каталог проверки (W-11).
  rm -f /etc/letsencrypt/renewal-hooks/deploy/fivewords-reload-nginx.sh
  rmdir /var/www/fivewords-acme 2>/dev/null || true

  if [ "$drop_choice" = 1 ]; then
    if command -v mariadb >/dev/null 2>&1; then
      mariadb -u root <<SQL
DROP DATABASE IF EXISTS \`${DB_NAME}\`;
DROP USER IF EXISTS '${DB_USER}'@'localhost';
DROP USER IF EXISTS '${DB_USER}'@'127.0.0.1';
FLUSH PRIVILEGES;
SQL
      ok "$(L "Database ${DB_NAME} and user ${DB_USER} dropped" "база ${DB_NAME} и пользователь ${DB_USER} удалены")"
    else
      warn "$(L "mariadb client not found — drop database ${DB_NAME} manually" "клиент mariadb не найден — базу ${DB_NAME} удалите вручную")"
    fi
  else
    say "  $(L "Database ${DB_NAME} and user ${DB_USER} kept. Drop them manually:" "База ${DB_NAME} и пользователь ${DB_USER} сохранены. Удалить вручную:")"
    say "    mariadb -u root -e \"DROP DATABASE IF EXISTS ${DB_NAME}; DROP USER IF EXISTS '${DB_USER}'@'localhost'; DROP USER IF EXISTS '${DB_USER}'@'127.0.0.1';\""
    say "  $(L "Note: a new installation on this server requires a clean database — drop the database and user above first." "Примечание: для новой установки на этом сервере нужна чистая БД — сначала удалите базу и пользователя командой выше.")"
  fi

  if [ -f "$ENV_FILE" ]; then
    shred -u "$ENV_FILE" >/dev/null 2>&1 || rm -f "$ENV_FILE"
  fi
  rm -f "$STATE_FILE"
  rmdir "$STATE_DIR" 2>/dev/null || true
  rm -rf "$APP_DIR" "$STAGE_DIR" "$PREV_DIR"
  rm -f "$INSTALLED_BIN"
  if id -u "$APP_USER" >/dev/null 2>&1; then
    userdel "$APP_USER" >/dev/null 2>&1 || warn "$(L "could not remove user ${APP_USER}" "не удалось удалить пользователя ${APP_USER}")"
  fi
  if getent group "$APP_GROUP" >/dev/null 2>&1; then
    groupdel "$APP_GROUP" >/dev/null 2>&1 || true
  fi
  rm -f /etc/mysql/mariadb.conf.d/90-fivewords.cnf

  say ""
  ok "$(L "Application removed (domain ${DOMAIN})" "Приложение удалено (домен ${DOMAIN})")"
  say "  $(L "Packages nginx, MariaDB, certbot, ufw and Node.js in /opt/node were kept; ufw rules were not changed." "Пакеты nginx, MariaDB, certbot, ufw и Node.js в /opt/node оставлены; правила ufw не менялись.")"
  say "  $(L "MariaDB config 90-fivewords.cnf was removed." "Конфигурация MariaDB 90-fivewords.cnf удалена.")"
}

# --- План для --dry-run ------------------------------------------------------
print_plan() {
  local drop_choice="${1:-0}"
  local cert_note=""
  if [ "$CERTBOT_STAGING" = 1 ]; then cert_note=" (staging)"; fi
  say ""
  say "  ${C_BOLD}$(L "Plan (dry-run): no changes are made" "План (dry-run): изменения не вносятся")${C_RESET}"
  case "$MODE" in
    install)
      if [ "$STATE_PRESENT" = 1 ]; then
        say "  · $(L "Mode: re-run over the existing installation (idempotent), domain ${DOMAIN}" "Режим: повторный запуск поверх существующей установки (идемпотентно), домен ${DOMAIN}")"
      else
        say "  · $(L "Mode: fresh installation, domain ${DOMAIN}" "Режим: чистая установка, домен ${DOMAIN}")"
      fi
      say "  · $(L "Server: ${OS_PRETTY}, ${ARCH}, IPv4 ${SERVER_IPV4:-?}" "Сервер: ${OS_PRETTY}, ${ARCH}, IPv4 ${SERVER_IPV4:-?}")"
      if [ "$OS_ID" = debian ] && [ "$OS_VERSION_ID" = 13 ]; then
        say "  · $(L "Packages: apt update/upgrade; ca-certificates, curl, xz-utils, openssl, gnupg, ufw, libatomic1, nginx, certbot, python3-certbot-nginx, MariaDB 11.8 LTS (Debian repositories)" "Пакеты: apt update/upgrade; ca-certificates, curl, xz-utils, openssl, gnupg, ufw, libatomic1, nginx, certbot, python3-certbot-nginx, MariaDB 11.8 LTS (репозиторий Debian)")"
      elif [ "$OS_ID" = ubuntu ] && [ "$OS_VERSION_ID" = 26.04 ]; then
        say "  · $(L "Packages: apt update/upgrade; ca-certificates, curl, xz-utils, openssl, gnupg, ufw, libatomic1, nginx, certbot, python3-certbot-nginx, MariaDB 11.8 LTS (Ubuntu repositories)" "Пакеты: apt update/upgrade; ca-certificates, curl, xz-utils, openssl, gnupg, ufw, libatomic1, nginx, certbot, python3-certbot-nginx, MariaDB 11.8 LTS (репозиторий Ubuntu)")"
      else
        say "  · $(L "Packages: apt update/upgrade; ca-certificates, curl, xz-utils, openssl, gnupg, ufw, libatomic1, nginx, certbot, python3-certbot-nginx, MariaDB 11.4 LTS" "Пакеты: apt update/upgrade; ca-certificates, curl, xz-utils, openssl, gnupg, ufw, libatomic1, nginx, certbot, python3-certbot-nginx, MariaDB 11.4 LTS")"
      fi
      say "  · $(L "Node.js: v${NODE_VERSION} (${NODE_ARCH}) with SHA-256 verification" "Node.js: v${NODE_VERSION} (${NODE_ARCH}) с проверкой SHA-256")"
      if [ -n "$SOURCE" ]; then
        say "  · $(L "Code: ${SOURCE} → ${APP_DIR} (npm ci --omit=dev)" "Код: ${SOURCE} → ${APP_DIR} (npm ci --omit=dev)")"
      else
        say "  · $(L "Code: ${SOURCE_URL} (SHA-256 pinned) → ${APP_DIR} (npm ci --omit=dev)" "Код: ${SOURCE_URL} (SHA-256 закреплён) → ${APP_DIR} (npm ci --omit=dev)")"
      fi
      say "  · $(L "Host: swap off, core dumps 0, journald volatile, ufw SSH/80/443" "Хост: swap off, core-дампы 0, journald volatile, ufw SSH/80/443")"
      if [ "$STATE_PRESENT" = 1 ]; then
        say "  · $(L "Secrets and DB: existing (${ST_DB_NAME:-?}) kept; schema is idempotent (IF NOT EXISTS)" "Секреты и БД: существующие (${ST_DB_NAME:-?}) сохраняются; схема идемпотентна (IF NOT EXISTS)")"
      else
        say "  · $(L "Secrets: random fivewords_<12 hex>, fivewords_<8 hex>, DB password and SERVER_SECRET — only in ${ENV_FILE} (root:root 0600), never printed" "Секреты: случайные fivewords_<12 hex>, fivewords_<8 hex>, пароль БД и SERVER_SECRET — только в ${ENV_FILE} (root:root 0600), не выводятся")"
        say "  · $(L "Database: new database and user; privileges only SELECT/INSERT/UPDATE/DELETE on <db>.secrets; event_scheduler=ON" "БД: новая база и пользователь; права только SELECT/INSERT/UPDATE/DELETE на <db>.secrets; event_scheduler=ON")"
      fi
      say "  · $(L "systemd: fivewords.service (hardening); app listens on 127.0.0.1:${APP_PORT}" "systemd: fivewords.service (hardening); приложение слушает 127.0.0.1:${APP_PORT}")"
      say "  · $(L "nginx: ${DOMAIN}, HTTP → HTTPS, Let's Encrypt certificate (email: ${EMAIL:-none})${cert_note}" "nginx: ${DOMAIN}, HTTP → HTTPS, сертификат Let's Encrypt (email: ${EMAIL:-нет})${cert_note}")"
      say "  · $(L "Checks: home page, API, HTTPS/HSTS/CSP, locales and word lists, DB grants, nginx logs, certbot renew --dry-run" "Проверки: главная, API, HTTPS/HSTS/CSP, локали и слова, права БД, логи nginx, certbot renew --dry-run")"
      say "  · $(L "State: ${STATE_FILE}; installer copy: ${INSTALLED_BIN}" "Состояние: ${STATE_FILE}; копия установщика: ${INSTALLED_BIN}")"
      ;;
    update)
      say "  · $(L "Mode: update the application (${ST_APP_VERSION:-?} → version from the source)" "Режим: обновление приложения (${ST_APP_VERSION:-?} → версия из источника)")"
      if [ -n "$SOURCE" ]; then
        say "  · $(L "Code: ${SOURCE} → ${STAGE_DIR} → ${APP_DIR} (npm ci --omit=dev)" "Код: ${SOURCE} → ${STAGE_DIR} → ${APP_DIR} (npm ci --omit=dev)")"
      else
        say "  · $(L "Code: ${SOURCE_URL} (SHA-256 pinned) → ${STAGE_DIR} → ${APP_DIR}" "Код: ${SOURCE_URL} (SHA-256 закреплён) → ${STAGE_DIR} → ${APP_DIR}")"
      fi
      say "  · $(L "Schema: deploy/schema.sql (IF NOT EXISTS); the service restarts; old code stays in ${PREV_DIR} until checks pass" "Схема: deploy/schema.sql (IF NOT EXISTS); сервис перезапускается; старый код в ${PREV_DIR} до успешной проверки")"
      say "  · $(L "On failure: roll back to the previous version and restart the service" "При ошибке: откат на предыдущую версию и перезапуск сервиса")"
      ;;
    uninstall)
      say "  · $(L "Mode: remove the application (domain ${DOMAIN}, database ${DB_NAME})" "Режим: удаление приложения (домен ${DOMAIN}, база ${DB_NAME})")"
      say "  · $(L "Will be removed: fivewords service and unit, nginx site, certificate ${DOMAIN}, certbot deploy hook, /var/www/fivewords-acme, ${ENV_FILE} (shred), ${APP_DIR}, ${INSTALLED_BIN}, user ${APP_USER}" "Будут удалены: служба и юнит fivewords, сайт nginx, сертификат ${DOMAIN}, certbot deploy-hook, /var/www/fivewords-acme, ${ENV_FILE} (shred), ${APP_DIR}, ${INSTALLED_BIN}, пользователь ${APP_USER}")"
      if [ "$drop_choice" = 1 ]; then
        say "  · $(L "Database ${DB_NAME} and user ${DB_USER}: will be dropped (--drop-db)" "База ${DB_NAME} и пользователь ${DB_USER}: будут удалены (--drop-db)")"
      else
        say "  · $(L "Database ${DB_NAME} and user ${DB_USER}: kept (--keep-db or default choice)" "База ${DB_NAME} и пользователь ${DB_USER}: сохраняются (--keep-db или выбор по умолчанию)")"
      fi
      say "  · $(L "Packages nginx, MariaDB, certbot, ufw and Node.js in /opt/node stay" "Пакеты nginx, MariaDB, certbot, ufw и Node.js в /opt/node остаются")"
      ;;
  esac
  if [ "$WARN_COUNT" -gt 0 ]; then
    say "  · $(L "Check warnings: ${WARN_COUNT}" "Предупреждений проверок: ${WARN_COUNT}")"
  fi
  say "  ${C_BOLD}$(L "End of plan" "Конец плана")${C_RESET}"
}

# --- Точка входа -------------------------------------------------------------
main() {
  ORIGINAL_ARGS=("$@")
  detect_ui_lang
  setup_terminal
  parse_args "$@"
  normalize_arguments
  validate_arguments
  ensure_root
  print_banner
  load_state
  check_legacy_installation
  apply_state_defaults
  prompt_install_values
  validate_final_arguments
  run_checks
  case "$MODE" in
    install)
      if [ "$DRY_RUN" = 1 ]; then
        run_install
      else
        if [ "$NON_INTERACTIVE" != 1 ] && [ -t 0 ]; then
          print_install_summary
          if ! ask_yes_no "$(L "Start installation?" "Начать установку?")" y; then
            say "  $(L "Cancelled." "Отменено.")"
            exit 0
          fi
          say ""
        fi
        run_install
      fi
      ;;
    update) run_update ;;
    uninstall) run_uninstall ;;
  esac
}

install_traps
main "$@"
