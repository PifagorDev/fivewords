# Ручная установка на VPS и установщик install.sh (v2.0)

<img src="flags/en.svg" width="18" height="12" alt=""> [English](SELF_HOST.md) <img src="flags/ru.svg" width="18" height="12" alt=""> **Русский**

Дата: 11.12.2026; обновлено 27.12.2026. Проверено на VPS: Ubuntu 24.04.5, Webdock Essential 2 ГБ/15 ГБ; реальные iPhone iOS 16+ и Android 10+ — без замечаний; версия 2.0.1 ставится так же — см. «Обновление до 2.0.1» в разделе 10.

Статус: ручная установка проверена на бете; установщик `deploy/install.sh` прошёл полный цикл 15.12.2026 на тестовых VPS и доменах:

- **v1.1.0**, Ubuntu 24.04.4/24.04.5 x86_64 (KVM, 2 ГБ) — установка (включая интерактивный мастер в TTY), пост-проверки, Playwright RU/EN, `--update` 1.0.0 → 1.1.0, повторный идемпотентный запуск, откат при сбое `--update`, `--uninstall --keep-db`/`--drop-db`;
- **Debian 12** на новом поддомене — тот же полный цикл;
- **v1.2.0**, Ubuntu 22.04.5 x86_64 (KVM, 2 ГБ) — `--dry-run`, non-interactive установка из локального архива, пост-проверки, Playwright RU/EN, `--update` 1.2.0 → 1.2.0, откат при сбое `--update`, `--uninstall --drop-db`;
- **v1.2.0**, Debian 13 (trixie) x86_64 (KVM, 2 ГБ) — тот же цикл с MariaDB 11.8 LTS из репозитория Debian;
- **v1.2.0**, Ubuntu 24.04.5 x86_64 (KVM, 2 ГБ) — тот же цикл с MariaDB 11.4 LTS из официального репозитория;
- **v1.2.0**, Ubuntu 26.04.1 x86_64 (KVM, 2 ГБ) — тот же цикл с MariaDB 11.8 LTS из репозитория Ubuntu;
- **arm64** ожидает проверки.

Экземпляр ставится сразу двуязычным: RU и EN, один `install.sh` и `--default-lang`; ручные шаги ниже остаются запасным вариантом и описанием того, что автоматизирует установщик.

Если на сервере уже что-то работает или не хочется ставить пакеты в систему — используйте Docker: `docs/DOCKER.md` (по-русски — `docs/DOCKER.ru.md`). Эта инструкция и `install.sh` рассчитаны на чистый VPS.

Матрица: Ubuntu 22.04/24.04/26.04 LTS, Debian 12/13; x86_64 или arm64; KVM/VMware/Hyper-V/bare metal; минимум 1 vCPU (2 рекомендуется), 2 ГБ RAM, 15 ГБ SSD (проверено на бете; рекомендуется 20 ГБ); публичный IPv4; порты 80/443; домен; root/sudo; чистый VPS. Не поддерживается: Windows, shared hosting, PaaS, Kubernetes, установка только через Docker (Docker-развёртывание — отдельный способ, см. `docs/DOCKER.md`), OpenVZ/LXC без systemd, 1 ГБ RAM, 32-bit, боевой сервис за Cloudflare-прокси.

Файлы из репозитория, которые здесь используются:

| Файл | Куда попадает |
| --- | --- |
| `deploy/nginx.conf` | `/etc/nginx/sites-available/fivewords` |
| `deploy/fivewords.service` | `/etc/systemd/system/fivewords.service` |
| `deploy/schema.sql` | применяется к базе `fivewords` |
| `deploy/grants.sql` | сужает права `fivewords_app` до `fivewords.secrets` |
| `deploy/.env.example` | основа для `/etc/fivewords/fivewords.env` |

Пароли и `SERVER_SECRET` не печатаются в чат и не коммитятся. В репозитории их нет; на сервере они лежат только в `/etc/fivewords/fivewords.env` с правами `root:root 0600`.

**Содержание**

- [0. Установщик одной командой (v2.0)](#0-установщик-одной-командой-v20)
- [Снапшоты и бэкапы провайдера — предупреждение](#снапшоты-и-бэкапы-провайдера--предупреждение)
- [1. Проверить сервер](#1-проверить-сервер)
- [2. Хост: обновления, swap, логи, firewall](#2-хост-обновления-swap-логи-firewall)
- [3. Node.js 26 LTS (pinned, с проверкой SHA-256)](#3-nodejs-26-lts-pinned-с-проверкой-sha-256)
- [4. MariaDB 11.4 LTS (11.8 LTS на Debian 13 и Ubuntu 26.04)](#4-mariadb-114-lts-118-lts-на-debian-13-и-ubuntu-2604)
- [5. Код, пользователь приложения и база](#5-код-пользователь-приложения-и-база)
- [6. Секреты и /etc/fivewords/fivewords.env](#6-секреты-и-etcfivewordsfivewordsenv)
- [7. systemd](#7-systemd)
- [8. nginx и HTTPS](#8-nginx-и-https)
- [9. Чек-лист беты (этап 6)](#9-чек-лист-беты-этап-6)
- [10. Обновление и удаление](#10-обновление-и-удаление)
- [11. Ограничения v1](#11-ограничения-v1)
- [12. Нагрузка и масштабирование (режим «Диалог»)](#12-нагрузка-и-масштабирование-режим-диалог)

## 0. Установщик одной командой (v2.0)

`deploy/install.sh` автоматизирует шаги 1–8 ниже и добавляет проверки, откат и управление установкой. Никакого `curl | bash`: скрипт скачивается, сверяется по SHA-256 и запускается как файл.

Установка из GitHub Release одной строкой (скачивание → проверка SHA-256 → запуск мастера):

```bash
curl -fsSLO https://github.com/PifagorDev/fivewords/releases/download/v2.0.1/install.sh && curl -fsSLO https://github.com/PifagorDev/fivewords/releases/download/v2.0.1/SHA256SUMS.txt && sha256sum -c --ignore-missing SHA256SUMS.txt && sudo bash install.sh
```

```bash
sudo bash install.sh                                   # интерактивный мастер: спросит домен и email
sudo bash install.sh --domain example.com --email admin@example.com
sudo bash install.sh --dry-run --domain example.com    # только проверки и план, без изменений
sudo bash install.sh --update --source /root/fivewords-2.0.1.tar.gz
sudo bash install.sh --uninstall --keep-db             # или --drop-db
```

Без флагов запускается интерактивный мастер:

- спрашивает домен и email (с проверкой и повтором при ошибке), после проверок показывает сводку и спрашивает подтверждение `Start installation? [Y/n]`; при повторном запуске домен и email берутся из состояния;
- язык сообщений установщика — английский по умолчанию (репозиторий англоязычный), русский включается автоматически при системной локали `ru_*`; переопределение — `INSTALL_LANG=en|ru`;
- цвета отключаются через `NO_COLOR=1`;
- вопрос про язык сайта при установке не задаётся: экземпляр всегда двуязычный.

| Флаг | Назначение |
| --- | --- |
| `--domain <fqdn>` | домен; A-запись должна уже указывать на IPv4 сервера, AAAA лучше убрать |
| `--email <address>` | email для Let's Encrypt (необязательно; без него — `--register-unsafely-without-email`) |
| `--default-lang ru\|en` | `APP_LANG`: язык интерфейса по умолчанию для браузеров, чей язык не ru и не en (по умолчанию `en`); ru/en-браузеры получают свой язык, переключатель RU/EN в шапке |
| `--source <путь>` | локальный каталог или tar(.gz) с кодом — для тестов до публикации (или если не хотите ждать релизного URL) |
| `--dry-run` | только проверки и план; сервер не меняется |
| `--non-interactive` | не задавать вопросов; отсутствующие значения — ошибка |
| `--update` | обновить код приложения из `--source` или закреплённого релизного архива |
| `--uninstall` | удалить приложение; БД — по вопросу или `--keep-db` / `--drop-db` (в `--non-interactive` без флага сохраняется) |
| `--certbot-staging` | тестовый сертификат Let's Encrypt staging (только для отладки) |
| `--help`, `--version` | справка и версия установщика |

Что проверяется до любых изменений:

- ОС (Ubuntu 22.04/24.04/26.04 LTS, Debian 12/13), архитектура (x86_64/arm64), systemd и отсутствие контейнера;
- RAM (минимум: ядро должно видеть не меньше 1500 МиБ; у Webdock Essential «2 ГБ» ядро видит ~1672 МиБ — это нормально и даёт предупреждение) и диск (15+ ГБ всего, 3+ ГБ свободно);
- порты 80/443/3000, отсутствие чужих nginx-сайтов, пользовательских баз MariaDB и чужого Node.js;
- DNS (A → IPv4 сервера; AAAA с чужим IPv6 — предупреждение) и доступность источника кода.

При ошибке проверок установка не начинается.

Что делает установка:

- хост: `apt update/upgrade`, базовые пакеты и `libatomic1`; swap off, core-дампы 0, journald volatile; ufw (SSH, 80/443);
- Node.js **v26.14.0** с проверкой SHA-256 (x64/arm64);
- MariaDB 11.4 LTS из официального репозитория (скрипт вендора `mariadb_repo_setup` скачивается во временный файл с приватными правами и сверяется с закреплённым SHA-256 до запуска) или MariaDB 11.8 LTS из репозитория Debian на Debian 13 и из репозитория Ubuntu на Ubuntu 26.04 (`bind-address=127.0.0.1`, `event_scheduler=ON`, `performance_schema=OFF`);
- приложение: системный пользователь `fivewords`; код в `/opt/fivewords` (`root:root`, 755/644, `npm ci --omit=dev`); случайные `fivewords_<12 hex>`, `fivewords_<8 hex>`, пароль БД и `SERVER_SECRET` (генерируются на сервере и не выводятся); `/etc/fivewords/fivewords.env` (`root:root 0600`); `schema.sql` и права только `SELECT/INSERT/UPDATE/DELETE` на `<db>.secrets`; `fivewords.service` с hardening;
- веб: nginx + сертификат Let's Encrypt (`certbot certonly --nginx`), финальный конфиг с редиректом HTTP → HTTPS, `server_tokens off`, `access_log off`, `error_log stderr crit`, deploy-hook перезагрузки nginx;
- проверки главной, API, HTTPS/HSTS/CSP, локалей и слов, прав БД, логов, `certbot renew --dry-run`.

Состояние — `/etc/fivewords/install.env`; копия установщика — `/usr/local/sbin/fivewords-install`.

Повторный запуск поверх своей установки идемпотентен: секреты, база и сертификат сохраняются.

- `--update` собирает новый код в `/opt/fivewords.new`, останавливает сервис, подменяет каталог (старый — `/opt/fivewords.prev`), применяет `schema.sql` (идемпотентно) и запускает; при ошибке возвращает предыдущую версию и перезапускает её.
- `--uninstall` удаляет службу, юнит, сайт nginx, сертификат, `fivewords.env` (shred), код, копию установщика и пользователя; пакеты (nginx, MariaDB, certbot, ufw), Node.js в `/opt/node` и правила ufw остаются.
- `--default-lang` при повторном запуске меняет только `APP_LANG` в существующем `fivewords.env`.
- После `--uninstall --keep-db` на сервере остаётся БД, поэтому повторная установка потребует сначала удалить её вручную (установщик печатает готовую команду и предупреждение).

При ошибке на чистой установке выполняется откат: удаляются созданные служба, сайт nginx, сертификат, база и пользователь БД, `fivewords.env`, код, пользователь `fivewords`, Node.js (если его ставил установщик); пакеты apt остаются, повторный запуск разрешён.

- В исходниках `deploy/install.sh` `SOURCE_SHA256` — нулевая заглушка: без `--source` такой скрипт честно отказывается работать (fail-closed).
- В релизном ассете `install.sh` из GitHub Release закреплён SHA-256 архива `fivewords-2.0.1.tar.gz`; скрипт сам скачивает архив по `SOURCE_URL` и проверяет его SHA-256.

## Снапшоты и бэкапы провайдера — предупреждение

Установка не отключает и не проверяет автоматические снапшоты и резервные копии VPS-провайдера: проект открытый и ставится на самые разные серверы, у каждого провайдера свои правила. Это не блокер установки, но риск, о котором нужно знать:

- снапшот и бэкап — копия всего диска: в ней остаются база с шифртекстами и метаданными (`address`, `revoke_hash`, сроки), файл `/etc/fivewords/fivewords.env` и конфиги;
- копия может жить дольше срока жизни секрета и после его прочтения или удаления: обещание «исчезает по TTL / после чтения» относится к живому серверу, а не к архивам провайдера;
- открытый текст при этом не раскрывается: на сервере только шифртекст, ключ выводится из пяти слов в браузере; риск — долгое хранение шифртекста и метаданных и доступ к ним провайдера или атакующего;
- восстановление старого снапшота возвращает прочитанный блоб (шифртекст) — открыть его сможет только тот, у кого есть пять слов;
- собственные резервные копии (`mysqldump` и т. п.) не должны включать таблицу `secrets` (`--ignore-table=fivewords.secrets`).

Если это неприемлемо — отключите снапшоты и бэкапы в панели провайдера (если он это позволяет) или выберите провайдера без них. Для особенно чувствительных секретов не используйте инстанс с включёнными автобэкапами. Подробнее — `PRIVACY.md` и `docs/THREAT_MODEL.md` (R15).

## 1. Проверить сервер

```bash
cat /etc/os-release
uname -m
free -h
df -h /
systemctl --version | head -n 1
ss -ltnp 'sport = :80 or sport = :443'
```

Ожидаем: поддерживаемая ОС, x86_64 или aarch64, RAM ≥ 2 ГБ, диск ≥ 20 ГБ, порты 80/443 свободны, systemd есть. Если на сервере уже стоят чужие nginx или MariaDB с боевыми конфигурациями — остановиться: v1 такие случаи не поддерживает (как и будущий установщик).

DNS домена должен указывать на этот сервер до выпуска сертификата:

```bash
dig +short example.com A
dig +short example.com AAAA
```

Если AAAA не нужен, уберите AAAA-запись у регистратора, чтобы Let's Encrypt не ходил по IPv6. Снапшоты и автобэкапы провайдера установка не отключает и не проверяет — см. предупреждение в начале документа.

## 2. Хост: обновления, swap, логи, firewall

```bash
apt-get update && apt-get -y upgrade

# swap и core-дампы не нужны: в подкачку и дампы могут попасть данные из памяти.
swapoff -a
sed -i '/\sswap\s/d' /etc/fstab
printf '* hard core 0\n' > /etc/security/limits.d/90-fivewords.conf

# journald в память: логи не выживают перезагрузку.
mkdir -p /etc/systemd/journald.conf.d
printf '[Journal]\nStorage=volatile\nSystemMaxUse=64M\n' > /etc/systemd/journald.conf.d/90-fivewords.conf
systemctl restart systemd-journald

# Firewall: наружу только SSH, HTTP и HTTPS. Порт приложения 3000 закрыт.
# Порты открываем явно: профиль 'Nginx Full' появляется только после установки nginx.
apt-get -y install ufw
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
ufw status verbose
```

## 3. Node.js 26 LTS (pinned, с проверкой SHA-256)

Версию взять актуальную 26.x с nodejs.org; для arm64 заменить `x64` на `arm64`. Приложению достаточно любой актуальной LTS-линии Node.js — 22, 24 или 26 (все три проверяются в CI); ниже закреплён рекомендуемый 26.14.0 с проверкой SHA-256.

На минимальном Ubuntu 24.04 нет `libatomic1` — без него `node` не запускается (`error while loading shared libraries: libatomic.so.1`). Установка занимает секунды.

```bash
apt-get -y install libatomic1
NODE_VERSION=v26.14.0
ARCH=x64
cd /tmp

curl -fsSLO "https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-linux-${ARCH}.tar.xz"
curl -fsSLO "https://nodejs.org/dist/${NODE_VERSION}/SHASUMS256.txt"
grep " node-${NODE_VERSION}-linux-${ARCH}.tar.xz\$" SHASUMS256.txt | sha256sum -c -

tar -xJf "node-${NODE_VERSION}-linux-${ARCH}.tar.xz"
mv "node-${NODE_VERSION}-linux-${ARCH}" /opt/node
ln -sf /opt/node/bin/node /usr/local/bin/node
ln -sf /opt/node/bin/npm /usr/local/bin/npm
ln -sf /opt/node/bin/npx /usr/local/bin/npx
node -v && npm -v
```

## 4. MariaDB 11.4 LTS (11.8 LTS на Debian 13 и Ubuntu 26.04)

Официальный скрипт добавления репозитория сначала скачиваем и просматриваем, потом запускаем:

```bash
curl -fsSL -o /tmp/mariadb_repo_setup https://r.mariadb.com/downloads/mariadb_repo_setup
less /tmp/mariadb_repo_setup
bash /tmp/mariadb_repo_setup --mariadb-server-version=11.4

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get -y install mariadb-server
mariadb --version
```

На Debian 13 (trixie) и Ubuntu 26.04 (resolute) в официальном репозитории MariaDB 11.4 нет пакетов — ставьте MariaDB 11.8 LTS из репозитория дистрибутива:

```bash
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get -y install mariadb-server
mariadb --version
```

Конфигурация: слушать только localhost, включить планировщик событий (очистка истёкших записей), отключить тяжёлый performance_schema для 2 ГБ VPS. General/slow/binlog по умолчанию выключены.

```bash
cat > /etc/mysql/mariadb.conf.d/90-fivewords.cnf <<'EOF'
[mysqld]
bind-address = 127.0.0.1
event_scheduler = ON
performance_schema = OFF
EOF

systemctl enable mariadb
systemctl restart mariadb
mariadb -e "SHOW VARIABLES LIKE 'event_scheduler'; SHOW VARIABLES LIKE 'bind_address';"
```

## 5. Код, пользователь приложения и база

```bash
useradd --system --no-create-home --home-dir /opt/fivewords --shell /usr/sbin/nologin fivewords

# Вариант А: приватный репозиторий и deploy key только на сервере.
git clone --depth 1 git@github.com:<owner>/fivewords.git /opt/fivewords

# Вариант Б: rsync с локальной машины, без .git и .env.
# rsync -a --exclude .git --exclude .env --exclude node_modules ./ user@server:/opt/fivewords/

cd /opt/fivewords
npm ci --omit=dev --no-audit --no-fund
```

Вендорные файлы (`web/vendor/libsodium`), QR и `web/js/donate-data.js` лежат в репозитории — на сервере ничего собирать не нужно.

Права: приложение только читает свои файлы.

```bash
chown -R root:root /opt/fivewords
find /opt/fivewords -type d -exec chmod 755 {} \;
find /opt/fivewords -type f -exec chmod 644 {} \;
```

База и пользователь. Пароль сгенерировать здесь и сохранить в менеджере паролей; в чат и репозиторий его не копировать.

```bash
DB_PASSWORD="$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')"
echo "$DB_PASSWORD"

mariadb -u root <<SQL
CREATE DATABASE IF NOT EXISTS fivewords CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'fivewords_app'@'localhost' IDENTIFIED BY '${DB_PASSWORD}';
CREATE USER IF NOT EXISTS 'fivewords_app'@'127.0.0.1' IDENTIFIED BY '${DB_PASSWORD}';
GRANT SELECT, INSERT, UPDATE, DELETE ON fivewords.* TO 'fivewords_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON fivewords.* TO 'fivewords_app'@'127.0.0.1';
SQL

mariadb -u root fivewords < /opt/fivewords/deploy/schema.sql
mariadb -u root < /opt/fivewords/deploy/grants.sql
```

`grants.sql` сужает права с `fivewords.*` до `fivewords.secrets`; порядок важен — сначала схема, потом grants.

## 6. Секреты и `/etc/fivewords/fivewords.env`

```bash
install -d -m 0755 /etc/fivewords
cp /opt/fivewords/deploy/.env.example /etc/fivewords/fivewords.env

# 32 случайных байта в base64url: ровно 43 символа, как требует config.js.
openssl rand -base64 32 | tr '+/' '-_' | tr -d '='
```

Открыть `/etc/fivewords/fivewords.env` в редакторе и заполнить:

| Переменная | Значение на VPS |
| --- | --- |
| `HOST` | `127.0.0.1` — приложение не должно слушать наружу |
| `PORT` | `3000` |
| `APP_LANG` | `ru` или `en` — язык интерфейса по умолчанию для браузеров с другими языками; клиент переключает RU/EN |
| `TRUST_PROXY` | `loopback` — nginx на хосте (дефолт установщика); `uniquelocal` — Docker; или список подсетей прокси через запятую: приложение доверяет `X-Forwarded-For` только им и берёт правый адрес цепочки (`true` доверяет всем хопам — только когда все прокси ваши) |
| `DB_HOST` | `127.0.0.1` |
| `DB_PORT` | `3306` (стандартный порт MariaDB) |
| `DB_NAME` | `fivewords` |
| `DB_USER` | `fivewords_app` |
| `DB_PASSWORD` | сгенерированный пароль из шага 5 |
| `DB_POOL_SIZE` | `10` |
| `MAX_SECRETS` | `50000` |
| `MAX_ROOM_WAITERS` | `300` — общий предел одновременных long-poll «Диалога» (необязательно; выше — `429`) |
| `SERVER_SECRET` | 43 символа base64url из команды выше |

```bash
chown root:root /etc/fivewords/fivewords.env
chmod 600 /etc/fivewords/fivewords.env
ls -l /etc/fivewords/fivewords.env
```

Приложение откажется стартовать, если `DB_PASSWORD` пустой или равен `change-me`, а `SERVER_SECRET` не ровно 43 символа base64url. Это защита от случайного запуска с заглушками.

## 7. systemd

```bash
install -m 0644 /opt/fivewords/deploy/fivewords.service /etc/systemd/system/fivewords.service
systemctl daemon-reload
systemctl enable --now fivewords

systemctl status fivewords --no-pager
journalctl -u fivewords -n 30 --no-pager
ss -ltnp | grep 3000
curl -sI http://127.0.0.1:3000/ | head -n 1
```

Ожидаем `active (running)`, порт `127.0.0.1:3000` (не `0.0.0.0`) и ответ `200` на главной. Если сервис падает, смотреть `journalctl -u fivewords`: типичные причины — неверный пароль/порт MariaDB, `SERVER_SECRET` неверной длины, нет прав на `/opt/fivewords`.

## 8. nginx и HTTPS

```bash
apt-get -y install nginx certbot python3-certbot-nginx

install -m 0644 /opt/fivewords/deploy/nginx.conf /etc/nginx/sites-available/fivewords
sed -i 's/example\.com/ваш-домен/g' /etc/nginx/sites-available/fivewords
ln -sf /etc/nginx/sites-available/fivewords /etc/nginx/sites-enabled/fivewords
rm -f /etc/nginx/sites-enabled/default

nginx -t
systemctl reload nginx
```

Если IPv6 на сервере выключен, уберите из конфига строку `listen [::]:80;` — иначе `nginx -t` пройдёт, а запуск упадёт с `Address family not supported`.

Сертификат:

```bash
certbot --nginx -d ваш-домен --redirect --agree-tos -m admin@ваш-домен -n
```

`certbot` сам добавит TLS-блок и редирект HTTP → HTTPS. Флаг `--hsts` не используем: HSTS уже отдаёт приложение, дублировать заголовок не нужно. Если email для Let's Encrypt не нужен (на бете использовался `--register-unsafely-without-email`: письма об истечении Let's Encrypt больше не рассылает), его можно добавить позже через `certbot update_account`.

**Проверьте блок редиректа.** Certbot создаёт отдельный `server`-блок для порта 80 и не переносит в него `server_tokens off` и `access_log off` из основного конфига: в ответе 301 светится версия nginx, а запросы по HTTP попадают в `/var/log/nginx/access.log`. Добавьте в этот блок:

```nginx
    server_tokens off;
    access_log off;
    error_log stderr crit;
```

Затем `nginx -t && systemctl reload nginx` и удалите старые файлы логов: `rm -f /var/log/nginx/access.log /var/log/nginx/error.log`. Проверено на VPS 14.12.2026.

**TLS-наборы и ошибки nginx.** В `deploy/nginx.conf` уже стоят `ssl_protocols TLSv1.2 TLSv1.3;`, `ssl_ciphers 'ECDHE+AESGCM:ECDHE+CHACHA20';`, `ssl_prefer_server_ciphers on;` и блок `error_page` с JSON (ошибки самого nginx 400/405/413/414/429 отдаются тем же `{error:…}` JSON и security-заголовками, что и приложение; при ручной установке оставьте эти директивы в HTTPS-блоке `server` — установщик пишет тот же шаблон сам). Non-PFS CBC-набор должен отклоняться:

```bash
echo | openssl s_client -connect ваш-домен:443 -servername ваш-домен -tls1_2 -cipher AES128-SHA 2>&1 | grep 'Cipher is'
```

Ожидаем `Cipher is (NONE)`.

Проверки:

```bash
curl -sI http://ваш-домен | head -n 3
curl -sI https://ваш-домен | grep -iE 'HTTP/|strict-transport-security|content-security-policy|x-frame-options|referrer-policy'
```

Ожидаем редирект с HTTP, `200` по HTTPS и заголовки `Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.

## 9. Чек-лист беты (этап 6)

Проверить на реальном iPhone iOS 16+ и Android 10+ (рекомендуется 3 ГБ+), не только в эмуляторе. Статус беты 14.12.2026: проверено на реальных iPhone и Android — пункты ниже прошли без замечаний.

- отправить текст, получить пять слов, ввести их на втором устройстве, прочитать;
- повторное открытие по тем же словам — «Не найдено»; статус у отправителя — «Прочитано»;
- удаление до прочтения — получатель видит ту же generic-ошибку;
- истечение TTL (1 час) — «Прочитано»/«Не найдено», без раскрытия причины;
- PWA: установка на Android через `beforeinstallprompt`, на iPhone — вручную «На экран Домой»;
- офлайн-экран и сохранность введённых слов;
- тёмная и светлая темы, клавиатурная навигация по выбору срока;
- донаты: шесть монет, QR, копирование адреса;
- «Как это устроено» открывается шторкой.

Приватность и эксплуатация:

```bash
# В логах не должно быть IP тестового клиента, слов и токенов.
grep -rF "<IP телефона>" /var/log/nginx || echo "в nginx-логах IP нет"
journalctl -u fivewords --since today | grep -F "<IP телефона>" || echo "в journald IP нет"

# В базе только шифртекст и метаданные.
mariadb -u root fivewords -e "SELECT COUNT(*) AS live, MIN(expires_at) AS min_exp, MAX(expires_at) AS max_exp FROM secrets;"

# Приложение слушает только localhost.
ss -ltnp | grep 3000
```

Проверить, что swap отключён (`swapon --show` пуст). Снапшоты и автобэкапы провайдера установка не отключает и не проверяет: если они включены, помните о рисках из предупреждения в начале документа.

## 10. Обновление и удаление

Если установка сделана через `install.sh`, используйте `/usr/local/sbin/fivewords-install --update` и `--uninstall` (раздел 0). Команды ниже — для ручной установки.

### Обновление до 2.0.1

У установки 1.2.0 своя копия установщика закреплена на архиве v1.2.0, поэтому для перехода на 2.0.x используйте установщик v2.0.1 (способ A). Установка 2.0.0 обновляется так же, способом A: установленная копия закреплена на архиве v2.0.0 и заменяется установщиком v2.0.1:

```bash
# A (рекомендуется): релизный установщик v2.0.1 (скачивание → проверка SHA-256 → обновление)
curl -fsSLO https://github.com/PifagorDev/fivewords/releases/download/v2.0.1/install.sh && curl -fsSLO https://github.com/PifagorDev/fivewords/releases/download/v2.0.1/SHA256SUMS.txt && sha256sum -c --ignore-missing SHA256SUMS.txt && sudo bash install.sh --update

# B: установленная копия 1.2.0 с новым архивом — обновляется только приложение
sudo fivewords-install --update --source /root/fivewords-2.0.1.tar.gz
```

Способ A обновляет всё: приложение, конфиг nginx перерисовывается шаблоном v2.0.1 (TLS 1.2 только ECDHE+AEAD, JSON-ответы на собственные ошибки nginx 400/405/413/414/429, `limit_conn`; прежний файл сохраняется и возвращается, если `nginx -t` не прошёл или обновление откатилось) и копию установщика — `/usr/local/sbin/fivewords-install` становится установщиком v2.0.1 с закреплённым архивом v2.0.1, а в `install.env` пишется `INSTALLER_VERSION=2.0.1`.

Способ B выполняет код установщика 1.2.0, поэтому обновляет только приложение: конфигурация сайта nginx и `/usr/local/sbin/fivewords-install` остаются от 1.2.0 (в шаблоне v1.2.0 нет ECDHE-only списка для TLS 1.2 и JSON-ответов на собственные ошибки nginx). После B не запускайте `fivewords-install --update` без `--source` — старая копия закреплена на архиве v1.2.0 и вернёт 1.2.0; дозавершите переход способом A.

Оба способа сохраняют `.env`, сертификат, `install.env` и базу; записки, созданные до обновления, открываются как раньше (схема и API записок не менялись). Активные комнаты «Диалога» живут в RAM и завершаются при перезапуске сервиса, который входит в обновление: на диске данных комнат нет.

- **Установленная копия остаётся закреплённой.** `--update`, запущенный из установленной копии, сохраняет эту копию: установщик внутри релизного архива несёт нулевую заглушку SHA-256 (fail-closed) и никогда не заменяет закреплённый `/usr/local/sbin/fivewords-install`. Копия обновляется только закреплённым релизным установщиком (`install.sh` из GitHub Release, способ A): переход копии на новый релиз делает `install.sh --update` этого релиза, а `fivewords-install --update` обновляет приложение до релиза, за которым закреплена копия.
- **Лимиты комнат.** `MAX_ROOMS` (по умолчанию 5000) или `MAX_ROOM_WAITERS` (по умолчанию 300) при необходимости добавляются в `/etc/fivewords/fivewords.env`.
- **Доверие к прокси.** Установщик v2.0 пишет `TRUST_PROXY=loopback`; существующий `.env` с `TRUST_PROXY=true` за nginx продолжает работать (nginx перезаписывает `X-Forwarded-For`), но `loopback` рекомендуется — приложение доверяет заголовку только локальному прокси и берёт правый адрес цепочки.

Обновление вручную:

```bash
systemctl stop fivewords
cd /opt/fivewords
git fetch --depth 1 origin main
git reset --hard origin/main
npm ci --omit=dev --no-audit --no-fund
chown -R root:root /opt/fivewords
systemctl start fivewords
systemctl status fivewords --no-pager
```

Если менялась схема — повторно применить `deploy/schema.sql` (он идемпотентный, `IF NOT EXISTS`) и при необходимости `deploy/grants.sql`.

Удаление:

```bash
systemctl disable --now fivewords
rm -f /etc/systemd/system/fivewords.service
systemctl daemon-reload

rm -f /etc/nginx/sites-enabled/fivewords /etc/nginx/sites-available/fivewords
nginx -t && systemctl reload nginx
certbot delete --cert-name ваш-домен

shred -u /etc/fivewords/fivewords.env 2>/dev/null || rm -f /etc/fivewords/fivewords.env
mariadb -u root -e "DROP DATABASE fivewords; DROP USER 'fivewords_app'@'localhost'; DROP USER 'fivewords_app'@'127.0.0.1';"
rm -rf /opt/fivewords
```

## 11. Ограничения v1

- Установщик `install.sh` (v2.0) автоматизирует шаги этого документа; ручная установка остаётся запасным вариантом. Чужие nginx/MariaDB и существующие базы данных установщик не поддерживает — нужен чистый VPS.
- Один экземпляр двуязычный: RU/EN-интерфейс и два списка слов; язык слов следует за интерфейсом.
- Боевой сервис не ставится за Cloudflare-прокси; без CDN и внешних скриптов.
- iPhone 7 Plus / iOS 15 не поддерживаются; 2 ГБ Android не гарантируется.
- Windows, shared hosting, PaaS, Kubernetes и Docker-only не поддерживаются.
- Установщик проверен 15.12.2026 полным циклом на Ubuntu 22.04, Ubuntu 24.04, Ubuntu 26.04, Debian 12 и Debian 13 x86_64: чистая установка, пост-проверки, Playwright RU/EN, `--update`, откат, `--uninstall`; на Debian 13 и Ubuntu 26.04 ставится MariaDB 11.8 LTS из репозитория дистрибутива; arm64 ожидает проверки.

## 12. Нагрузка и масштабирование (режим «Диалог»)

Режим «Диалог» работает без WebSocket: клиенты держат long-poll (`POST /api/v1/rooms/:address/wait`, до 25 с, внутри nginx `proxy_read_timeout 30s`), а комнаты живут только в RAM сервера — запросов к MariaDB нет.

- Память: комната — около 0,5–1 КБ; блоб добавляет 4,2 КБ только пока лежит на сервере; ожидающий запрос — около 0,5–1 КБ плюс сокет. 5000 комнат ≈ 5–10 МБ (≤ ~30 МБ с блобами). Предел задаёт `MAX_ROOMS` (по умолчанию 5000): при заполнении вытесняется самая старая комната без активных ожидающих, а `503` с `Retry-After` возвращается, только если ожидающие есть у всех комнат.
- Запросы: в простое ожидающий клиент шлёт около 2,4 запроса в минуту (long-poll 25 с + одна сверка `status` после каждого `204`) — около 40 req/s на 1000 ожидающих. События будят только запросы своей комнаты.
- Самое узкое место — nginx: дефолт `worker_connections 768` при `worker_processes auto`; один проксируемый long-poll занимает два соединения — около 380 одновременных ожиданий на воркер (1 vCPU ≈ 380, 2 vCPU ≈ 760). Приложение ограничивает одновременные ожидания: 16 на IP и `MAX_ROOM_WAITERS` (по умолчанию 300) всего — держите этот предел ниже лимита nginx (`429` сверх него); в nginx-шаблонах добавлен `limit_conn` (32 соединения на IP, `limit_conn_status 429`). Для личного экземпляра этого с запасом; для публичного поднимите `worker_connections` (например, 4096), `MAX_ROOM_WAITERS` и `MAX_ROOMS` в `/etc/fivewords/fivewords.env` либо используйте Docker с Caddy, где такого лимита nginx нет.
- Другие ограничения: один ожидающий на участника (новый `wait` заменяет старый), мягкий лимит 20 комнат на IP (IPv6-адреса группируются по префиксу /64), «призрачная» комната — без единого сообщения (`waiting` или `ready` с `seq = 0`) и без ожидающих — закрывается через 10 минут, sweep идёт раз в 30 секунд; при заполнении `MAX_ROOMS` вытесняется самая старая комната без активных ожидающих (и только затем `503`); лимиты `room_wait` 120/мин и `room_create` 10/мин защищают процесс.
- Перезапуск или обновление сервиса завершает активные комнаты: на диске они не хранятся, восстанавливать нечего.

Модель угроз — `docs/THREAT_MODEL.md`, приватность — `PRIVACY.md`.

