# Ручная установка на VPS (v1, до установщика)

Дата: 11.12.2026; обновлено 14.12.2026 (проверено на VPS: Ubuntu 24.04.5, Webdock Essential 2 ГБ/15 ГБ; реальные iPhone iOS 16+ и Android 10+ — без замечаний). Статус: рабочий черновик для этапа 6 — беты на VPS и реальных телефонах. Установщик одной командой (`deploy/install.sh`) появится в v1.1 и автоматизирует ровно эти шаги; до него ставим вручную.

Экземпляр ставится сразу двуязычным: RU и EN, один `install.sh` и `--default-lang` в v1.1; до установщика — ручные шаги ниже.

Матрица: Ubuntu 22.04/24.04/26.04 LTS, Debian 12/13; x86_64 или arm64; KVM/VMware/Hyper-V/bare metal; минимум 1 vCPU (2 рекомендуется), 2 ГБ RAM, 15 ГБ SSD (проверено на бете; рекомендуется 20 ГБ); публичный IPv4; порты 80/443; домен; root/sudo; чистый VPS. Не поддерживается: Windows, shared hosting, PaaS, Kubernetes, Docker-only, OpenVZ/LXC без systemd, 1 ГБ RAM, 32-bit, боевой сервис за Cloudflare-прокси.

Файлы из репозитория, которые здесь используются:

| Файл | Куда попадает |
| --- | --- |
| `deploy/nginx.conf` | `/etc/nginx/sites-available/sunduk` |
| `deploy/sunduk.service` | `/etc/systemd/system/sunduk.service` |
| `deploy/schema.sql` | применяется к базе `sunduk` |
| `deploy/grants.sql` | сужает права `sunduk_app` до `sunduk.secrets` |
| `deploy/.env.example` | основа для `/etc/sunduk/sunduk.env` |

Пароли и `SERVER_SECRET` не печатаются в чат и не коммитятся. В репозитории их нет; на сервере они лежат только в `/etc/sunduk/sunduk.env` с правами `root:root 0600`.

## Снапшоты и бэкапы провайдера — предупреждение

Установка не отключает и не проверяет автоматические снапшоты и резервные копии VPS-провайдера: проект открытый и ставится на самые разные серверы, у каждого провайдера свои правила. Это не блокер установки, но риск, о котором нужно знать:

- снапшот и бэкап — копия всего диска: в ней остаются база с шифртекстами и метаданными (`address`, `revoke_hash`, сроки), файл `/etc/sunduk/sunduk.env` и конфиги;
- копия может жить дольше срока жизни секрета и после его прочтения или удаления: обещание «исчезает по TTL / после чтения» относится к живому серверу, а не к архивам провайдера;
- открытый текст при этом не раскрывается: на сервере только шифртекст, ключ выводится из пяти слов в браузере; риск — долгое хранение шифртекста и метаданных и доступ к ним провайдера или атакующего;
- восстановление старого снапшота возвращает прочитанный блоб (шифртекст) — открыть его сможет только тот, у кого есть пять слов;
- собственные резервные копии (`mysqldump` и т. п.) не должны включать таблицу `secrets` (`--ignore-table=sunduk.secrets`).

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
printf '* hard core 0\n' > /etc/security/limits.d/90-sunduk.conf

# journald в память: логи не выживают перезагрузку.
mkdir -p /etc/systemd/journald.conf.d
printf '[Journal]\nStorage=volatile\nSystemMaxUse=64M\n' > /etc/systemd/journald.conf.d/90-sunduk.conf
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

Версию взять актуальную 26.x с nodejs.org; для arm64 заменить `x64` на `arm64`.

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

## 4. MariaDB 11.4 LTS

Официальный скрипт добавления репозитория сначала скачиваем и просматриваем, потом запускаем:

```bash
curl -fsSL -o /tmp/mariadb_repo_setup https://r.mariadb.com/downloads/mariadb_repo_setup
less /tmp/mariadb_repo_setup
bash /tmp/mariadb_repo_setup --mariadb-server-version=11.4

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get -y install mariadb-server
mariadb --version
```

Конфигурация: слушать только localhost, включить планировщик событий (очистка истёкших записей), отключить тяжёлый performance_schema для 2 ГБ VPS. General/slow/binlog по умолчанию выключены.

```bash
cat > /etc/mysql/mariadb.conf.d/90-sunduk.cnf <<'EOF'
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
useradd --system --no-create-home --home-dir /opt/sunduk --shell /usr/sbin/nologin sunduk

# Вариант А: приватный репозиторий и deploy key только на сервере.
git clone --depth 1 git@github.com:<owner>/sunduk.git /opt/sunduk

# Вариант Б: rsync с локальной машины, без .git и .env.
# rsync -a --exclude .git --exclude .env --exclude node_modules ./ user@server:/opt/sunduk/

cd /opt/sunduk
npm ci --omit=dev --no-audit --no-fund
```

Вендорные файлы (`web/vendor/libsodium`), QR и `web/js/donate-data.js` лежат в репозитории — на сервере ничего собирать не нужно.

Права: приложение только читает свои файлы.

```bash
chown -R root:root /opt/sunduk
find /opt/sunduk -type d -exec chmod 755 {} \;
find /opt/sunduk -type f -exec chmod 644 {} \;
```

База и пользователь. Пароль сгенерировать здесь и сохранить в менеджере паролей; в чат и репозиторий его не копировать.

```bash
DB_PASSWORD="$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')"
echo "$DB_PASSWORD"

mariadb -u root <<SQL
CREATE DATABASE IF NOT EXISTS sunduk CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'sunduk_app'@'localhost' IDENTIFIED BY '${DB_PASSWORD}';
CREATE USER IF NOT EXISTS 'sunduk_app'@'127.0.0.1' IDENTIFIED BY '${DB_PASSWORD}';
GRANT SELECT, INSERT, UPDATE, DELETE ON sunduk.* TO 'sunduk_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON sunduk.* TO 'sunduk_app'@'127.0.0.1';
SQL

mariadb -u root sunduk < /opt/sunduk/deploy/schema.sql
mariadb -u root < /opt/sunduk/deploy/grants.sql
```

`grants.sql` сужает права с `sunduk.*` до `sunduk.secrets`; порядок важен — сначала схема, потом grants.

## 6. Секреты и `/etc/sunduk/sunduk.env`

```bash
install -d -m 0755 /etc/sunduk
cp /opt/sunduk/deploy/.env.example /etc/sunduk/sunduk.env

# 32 случайных байта в base64url: ровно 43 символа, как требует config.js.
openssl rand -base64 32 | tr '+/' '-_' | tr -d '='
```

Открыть `/etc/sunduk/sunduk.env` в редакторе и заполнить:

| Переменная | Значение на VPS |
| --- | --- |
| `HOST` | `127.0.0.1` — приложение не должно слушать наружу |
| `PORT` | `3000` |
| `APP_LANG` | `ru` — язык интерфейса по умолчанию; клиент переключает RU/EN |
| `TRUST_PROXY` | `true` — приложение стоит за nginx |
| `DB_HOST` | `127.0.0.1` |
| `DB_PORT` | `3306` (стандартный порт MariaDB) |
| `DB_NAME` | `sunduk` |
| `DB_USER` | `sunduk_app` |
| `DB_PASSWORD` | сгенерированный пароль из шага 5 |
| `DB_POOL_SIZE` | `10` |
| `MAX_SECRETS` | `50000` |
| `SERVER_SECRET` | 43 символа base64url из команды выше |

```bash
chown root:root /etc/sunduk/sunduk.env
chmod 600 /etc/sunduk/sunduk.env
ls -l /etc/sunduk/sunduk.env
```

Приложение откажется стартовать, если `DB_PASSWORD` пустой или равен `change-me`, а `SERVER_SECRET` не ровно 43 символа base64url. Это защита от случайного запуска с заглушками.

## 7. systemd

```bash
install -m 0644 /opt/sunduk/deploy/sunduk.service /etc/systemd/system/sunduk.service
systemctl daemon-reload
systemctl enable --now sunduk

systemctl status sunduk --no-pager
journalctl -u sunduk -n 30 --no-pager
ss -ltnp | grep 3000
curl -sI http://127.0.0.1:3000/ | head -n 1
```

Ожидаем `active (running)`, порт `127.0.0.1:3000` (не `0.0.0.0`) и ответ `200` на главной. Если сервис падает, смотреть `journalctl -u sunduk`: типичные причины — неверный пароль/порт MariaDB, `SERVER_SECRET` неверной длины, нет прав на `/opt/sunduk`.

## 8. nginx и HTTPS

```bash
apt-get -y install nginx certbot python3-certbot-nginx

install -m 0644 /opt/sunduk/deploy/nginx.conf /etc/nginx/sites-available/sunduk
sed -i 's/example\.com/ваш-домен/g' /etc/nginx/sites-available/sunduk
ln -sf /etc/nginx/sites-available/sunduk /etc/nginx/sites-enabled/sunduk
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
journalctl -u sunduk --since today | grep -F "<IP телефона>" || echo "в journald IP нет"

# В базе только шифртекст и метаданные.
mariadb -u root sunduk -e "SELECT COUNT(*) AS live, MIN(expires_at) AS min_exp, MAX(expires_at) AS max_exp FROM secrets;"

# Приложение слушает только localhost.
ss -ltnp | grep 3000
```

Проверить, что swap отключён (`swapon --show` пуст). Снапшоты и автобэкапы провайдера установка не отключает и не проверяет: если они включены, помните о рисках из предупреждения в начале документа.

## 10. Обновление и удаление

Обновление (пока вручную; v1.1 автоматизирует):

```bash
systemctl stop sunduk
cd /opt/sunduk
git fetch --depth 1 origin main
git reset --hard origin/main
npm ci --omit=dev --no-audit --no-fund
chown -R root:root /opt/sunduk
systemctl start sunduk
systemctl status sunduk --no-pager
```

Если менялась схема — повторно применить `deploy/schema.sql` (он идемпотентный, `IF NOT EXISTS`) и при необходимости `deploy/grants.sql`.

Удаление:

```bash
systemctl disable --now sunduk
rm -f /etc/systemd/system/sunduk.service
systemctl daemon-reload

rm -f /etc/nginx/sites-enabled/sunduk /etc/nginx/sites-available/sunduk
nginx -t && systemctl reload nginx
certbot delete --cert-name ваш-домен

shred -u /etc/sunduk/sunduk.env 2>/dev/null || rm -f /etc/sunduk/sunduk.env
mariadb -u root -e "DROP DATABASE sunduk; DROP USER 'sunduk_app'@'localhost'; DROP USER 'sunduk_app'@'127.0.0.1';"
rm -rf /opt/sunduk
```

## 11. Ограничения v1

- Установка ручная; `install.sh` появится в v1.1 после стабилизации беты и будет автоматизировать эти шаги.
- Существующие nginx/MariaDB с чужими конфигурациями не поддерживаются.
- Один экземпляр двуязычный: RU/EN-интерфейс и два списка слов; язык слов следует за интерфейсом.
- Боевой сервис не ставится за Cloudflare-прокси; без CDN и внешних скриптов.
- iPhone 7 Plus / iOS 15 не поддерживаются; 2 ГБ Android не гарантируется.
- Windows, shared hosting, PaaS, Kubernetes и Docker-only не поддерживаются.

После беты: собрать расхождения, обновить этот документ и только потом переносить шаги в `install.sh`. Модель угроз — `docs/THREAT_MODEL.md`, приватность — `PRIVACY.md`.

