# Manual VPS installation and the install.sh installer (v2.0)

<img src="flags/en.svg" width="18" height="12" alt=""> **English** <img src="flags/ru.svg" width="18" height="12" alt=""> [Русский](SELF_HOST.ru.md)

Date: 11.12.2026; updated 27.12.2026. Verified on a VPS: Ubuntu 24.04.5, Webdock Essential 2 GB/15 GB; real iPhone iOS 16+ and Android 10+ — no issues; version 2.0.1 keeps the same installation — see "Updating to 2.0.1" in section 10.

Status: manual installation is verified on the beta; the `deploy/install.sh` installer completed the full cycle on 15.12.2026 on test VPSes and domains:

- **v1.1.0**, Ubuntu 24.04.4/24.04.5 x86_64 (KVM, 2 GB) — install (including the interactive wizard in a TTY), post-checks, Playwright RU/EN, `--update` 1.0.0 → 1.1.0, idempotent re-run, rollback on a failed `--update`, `--uninstall --keep-db`/`--drop-db`;
- **Debian 12** on a new subdomain — the same full cycle;
- **v1.2.0**, Ubuntu 22.04.5 x86_64 (KVM, 2 GB) — `--dry-run`, non-interactive install from a local archive, post-checks, Playwright RU/EN, `--update` 1.2.0 → 1.2.0, rollback on a failed `--update`, `--uninstall --drop-db`;
- **v1.2.0**, Debian 13 (trixie) x86_64 (KVM, 2 GB) — the same cycle with MariaDB 11.8 LTS from Debian repositories;
- **v1.2.0**, Ubuntu 24.04.5 x86_64 (KVM, 2 GB) — the same cycle with MariaDB 11.4 LTS from the official repository;
- **v1.2.0**, Ubuntu 26.04.1 x86_64 (KVM, 2 GB) — the same cycle with MariaDB 11.8 LTS from Ubuntu repositories;
- **arm64** awaits verification.

An instance is installed bilingual from the start: RU and EN, one `install.sh` and `--default-lang`; the manual steps below remain a fallback and a description of what the installer automates.

If the server already runs something else or you do not want to install packages into the system, use Docker: `docs/DOCKER.md` (in Russian — `docs/DOCKER.ru.md`). This guide and `install.sh` expect a clean VPS.

Matrix: Ubuntu 22.04/24.04/26.04 LTS, Debian 12/13; x86_64 or arm64; KVM/VMware/Hyper-V/bare metal; minimum 1 vCPU (2 recommended), 2 GB RAM, 15 GB SSD (verified on the beta; 20 GB recommended); public IPv4; ports 80/443; a domain; root/sudo; a clean VPS. Not supported: Windows, shared hosting, PaaS, Kubernetes, Docker-only installation (Docker deployment is a separate way, see `docs/DOCKER.md`), OpenVZ/LXC without systemd, 1 GB RAM, 32-bit, a production service behind a Cloudflare proxy.

Repository files used here:

| File | Where it goes |
| --- | --- |
| `deploy/nginx.conf` | `/etc/nginx/sites-available/fivewords` |
| `deploy/fivewords.service` | `/etc/systemd/system/fivewords.service` |
| `deploy/schema.sql` | applied to the `fivewords` database |
| `deploy/grants.sql` | narrows `fivewords_app` privileges to `fivewords.secrets` |
| `deploy/.env.example` | basis for `/etc/fivewords/fivewords.env` |

Passwords and `SERVER_SECRET` are never printed to chat and never committed. They are not in the repository; on the server they live only in `/etc/fivewords/fivewords.env` with `root:root 0600`.

**Contents**

- [0. One-command installer (v2.0)](#0-one-command-installer-v20)
- [Provider snapshots and backups — warning](#provider-snapshots-and-backups--warning)
- [1. Check the server](#1-check-the-server)
- [2. Host: updates, swap, logs, firewall](#2-host-updates-swap-logs-firewall)
- [3. Node.js 26 LTS (pinned, SHA-256 verified)](#3-nodejs-26-lts-pinned-sha-256-verified)
- [4. MariaDB 11.4 LTS (11.8 LTS on Debian 13 and Ubuntu 26.04)](#4-mariadb-114-lts-118-lts-on-debian-13-and-ubuntu-2604)
- [5. Code, application user and database](#5-code-application-user-and-database)
- [6. Secrets and /etc/fivewords/fivewords.env](#6-secrets-and-etcfivewordsfivewordsenv)
- [7. systemd](#7-systemd)
- [8. nginx and HTTPS](#8-nginx-and-https)
- [9. Beta checklist (stage 6)](#9-beta-checklist-stage-6)
- [10. Updating and removing](#10-updating-and-removing)
- [11. v1 limitations](#11-v1-limitations)
- [12. Load and scaling (Dialogue mode)](#12-load-and-scaling-dialogue-mode)

## 0. One-command installer (v2.0)

`deploy/install.sh` automates steps 1–8 below and adds checks, rollback and installation management. No `curl | bash`: the script is downloaded, verified by SHA-256 and run as a file.

One-line install from the GitHub Release (download → SHA-256 check → run the wizard):

```bash
curl -fsSLO https://github.com/PifagorDev/fivewords/releases/download/v2.0.1/install.sh && curl -fsSLO https://github.com/PifagorDev/fivewords/releases/download/v2.0.1/SHA256SUMS.txt && sha256sum -c --ignore-missing SHA256SUMS.txt && sudo bash install.sh
```

```bash
sudo bash install.sh                                   # interactive wizard: asks for domain and email
sudo bash install.sh --domain example.com --email admin@example.com
sudo bash install.sh --dry-run --domain example.com    # checks and plan only, no changes
sudo bash install.sh --update --source /root/fivewords-2.0.1.tar.gz
sudo bash install.sh --uninstall --keep-db             # or --drop-db
```

With no flags the interactive wizard starts:

- it asks for the domain and email (with validation and retries), shows a summary after the checks and asks `Start installation? [Y/n]`; on a re-run the domain and email come from the state;
- the message language is English by default (the repository is English-first); Russian is enabled automatically for a `ru_*` system locale; override with `INSTALL_LANG=en|ru`;
- colours are disabled via `NO_COLOR=1`;
- there is no question about the site language: an instance is always bilingual.

| Flag | Purpose |
| --- | --- |
| `--domain <fqdn>` | domain; the A record must already point to the server's IPv4, AAAA is best removed |
| `--email <address>` | email for Let's Encrypt (optional; without it — `--register-unsafely-without-email`) |
| `--default-lang ru\|en` | `APP_LANG`: default interface language for browsers whose language is not ru or en (default `en`); ru/en browsers get their own language, the RU/EN switcher stays in the header |
| `--source <path>` | local directory or tar(.gz) with the code — for testing before a release (or if you do not want to wait for the release URL) |
| `--dry-run` | checks and plan only; the server is not changed |
| `--non-interactive` | ask no questions; missing values are an error |
| `--update` | update the application code from `--source` or the pinned release archive |
| `--uninstall` | remove the application; the DB — by prompt or `--keep-db` / `--drop-db` (in `--non-interactive` it is kept unless a flag is given) |
| `--certbot-staging` | a test Let's Encrypt staging certificate (debugging only) |
| `--help`, `--version` | installer help and version |

What is checked before any changes:

- OS (Ubuntu 22.04/24.04/26.04 LTS, Debian 12/13) and architecture (x86_64/arm64), systemd and no container;
- RAM (minimum: the kernel must report at least 1500 MiB; on Webdock Essential "2 GB" the kernel reports ~1672 MiB — normal, with a warning) and disk (15+ GB total, 3+ GB free);
- ports 80/443/3000, no foreign nginx sites, user MariaDB databases or foreign Node.js;
- DNS (A → the server's IPv4; AAAA with a foreign IPv6 — warning) and source availability.

If any check fails, installation does not start.

What the installation does:

- host: `apt update/upgrade`, base packages and `libatomic1`; swap off, core dumps 0, volatile journald; ufw (SSH, 80/443);
- Node.js **v26.14.0** with a SHA-256 check (x64/arm64);
- MariaDB 11.4 LTS from the official repository (the vendor's `mariadb_repo_setup` script is downloaded to a private temporary file and verified against the pinned SHA-256 before it is run), or MariaDB 11.8 LTS from Debian repositories on Debian 13 and from Ubuntu repositories on Ubuntu 26.04 (`bind-address=127.0.0.1`, `event_scheduler=ON`, `performance_schema=OFF`);
- application: system user `fivewords`; code in `/opt/fivewords` (`root:root`, 755/644, `npm ci --omit=dev`); random `fivewords_<12 hex>`, `fivewords_<8 hex>`, DB password and `SERVER_SECRET` (generated on the server, never printed); `/etc/fivewords/fivewords.env` (`root:root 0600`); `schema.sql` and privileges only `SELECT/INSERT/UPDATE/DELETE` on `<db>.secrets`; `fivewords.service` with hardening;
- web: nginx + Let's Encrypt certificate (`certbot certonly --nginx`), final config with HTTP → HTTPS redirect, `server_tokens off`, `access_log off`, `error_log stderr crit`, a deploy hook reloading nginx;
- checks of the home page, API, HTTPS/HSTS/CSP, locales and word lists, DB privileges, logs, `certbot renew --dry-run`.

State — `/etc/fivewords/install.env`; installer copy — `/usr/local/sbin/fivewords-install`.

A re-run over our own installation is idempotent: secrets, database and certificate are kept.

- `--update` stages the new code in `/opt/fivewords.new`, stops the service, swaps the directory (the old one is `/opt/fivewords.prev`), applies `schema.sql` (idempotent) and starts; on failure it restores the previous version and restarts it.
- `--uninstall` removes the service, unit, nginx site, certificate, `fivewords.env` (shredded), code, installer copy and user; packages (nginx, MariaDB, certbot, ufw), Node.js in `/opt/node` and ufw rules stay.
- On a re-run `--default-lang` changes only `APP_LANG` in the existing `fivewords.env`.
- After `--uninstall --keep-db` the database stays on the server, so a new installation first requires deleting it manually (the installer prints the ready command and a warning).

On a failure during a clean install a rollback runs: everything created is removed — the service, nginx site, certificate, database and DB user, `fivewords.env`, code, the `fivewords` user, Node.js (if the installer installed it); apt packages stay and a re-run is allowed.

- In the source `deploy/install.sh` `SOURCE_SHA256` is a zero placeholder: without `--source` such a script honestly refuses to work (fail-closed).
- In the release `install.sh` asset from the GitHub Release the SHA-256 of the `fivewords-2.0.1.tar.gz` archive is pinned; the script downloads the archive from `SOURCE_URL` and checks its SHA-256.

## Provider snapshots and backups — warning

The installation neither disables nor checks the VPS provider's automatic snapshots and backups: the project is open and is installed on very different servers, and every provider has its own rules. This is not an installation blocker, but a risk to be aware of:

- a snapshot or backup is a copy of the whole disk: it keeps the database with ciphertexts and metadata (`address`, `revoke_hash`, timestamps), `/etc/fivewords/fivewords.env` and configs;
- a copy may outlive a secret's lifetime and a read or delete: the promise "disappears on TTL / after reading" applies to the live server, not to provider archives;
- plaintext is not exposed: the server holds only ciphertext, and the key is derived from the five words in the browser; the risk is long-term retention of ciphertext and metadata and access to them by the provider or an attacker;
- restoring an old snapshot brings a read blob (ciphertext) back — only someone with the five words can open it;
- your own backups (`mysqldump` and the like) must not include the `secrets` table (`--ignore-table=fivewords.secrets`).

If that is unacceptable, disable snapshots and backups in the provider panel (if the provider allows it) or choose a provider without them. For especially sensitive secrets do not use an instance with automatic backups enabled. More — `PRIVACY.md` and `docs/THREAT_MODEL.md` (R15).

## 1. Check the server

```bash
cat /etc/os-release
uname -m
free -h
df -h /
systemctl --version | head -n 1
ss -ltnp 'sport = :80 or sport = :443'
```

Expect: a supported OS, x86_64 or aarch64, RAM ≥ 2 GB, disk ≥ 20 GB, ports 80/443 free, systemd present. If the server already has foreign nginx or MariaDB with production configs — stop: v1 does not support such cases (nor will the future installer).

The domain's DNS must point to this server before the certificate is issued:

```bash
dig +short example.com A
dig +short example.com AAAA
```

If AAAA is not needed, remove the AAAA record at the registrar so Let's Encrypt does not go over IPv6. The installation does not disable or check provider snapshots and automatic backups — see the warning at the top of this document.

## 2. Host: updates, swap, logs, firewall

```bash
apt-get update && apt-get -y upgrade

# swap and core dumps are not needed: memory data could end up in swap or dumps.
swapoff -a
sed -i '/\sswap\s/d' /etc/fstab
printf '* hard core 0\n' > /etc/security/limits.d/90-fivewords.conf

# journald in memory: logs do not survive a reboot.
mkdir -p /etc/systemd/journald.conf.d
printf '[Journal]\nStorage=volatile\nSystemMaxUse=64M\n' > /etc/systemd/journald.conf.d/90-fivewords.conf
systemctl restart systemd-journald

# Firewall: only SSH, HTTP and HTTPS are public. The app port 3000 stays closed.
# Open the ports explicitly: the 'Nginx Full' profile appears only after nginx is installed.
apt-get -y install ufw
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
ufw status verbose
```

## 3. Node.js 26 LTS (pinned, SHA-256 verified)

Take the current 26.x version from nodejs.org; for arm64 replace `x64` with `arm64`. Any current Node.js LTS line — 22, 24 or 26 — is enough for the app (all three are tested in CI); the recommended 26.14.0 with a SHA-256 check is pinned below.

A minimal Ubuntu 24.04 lacks `libatomic1` — without it `node` does not start (`error while loading shared libraries: libatomic.so.1`). The install takes seconds.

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

## 4. MariaDB 11.4 LTS (11.8 LTS on Debian 13 and Ubuntu 26.04)

The official repository setup script is downloaded and reviewed first, then run:

```bash
curl -fsSL -o /tmp/mariadb_repo_setup https://r.mariadb.com/downloads/mariadb_repo_setup
less /tmp/mariadb_repo_setup
bash /tmp/mariadb_repo_setup --mariadb-server-version=11.4

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get -y install mariadb-server
mariadb --version
```

On Debian 13 (trixie) and Ubuntu 26.04 (resolute) the official MariaDB 11.4 repository has no packages — install MariaDB 11.8 LTS from the distribution repositories instead:

```bash
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get -y install mariadb-server
mariadb --version
```

Configuration: listen on localhost only, enable the event scheduler (cleanup of expired rows), disable the heavy performance_schema for a 2 GB VPS. General/slow/binlog are off by default.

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

## 5. Code, application user and database

```bash
useradd --system --no-create-home --home-dir /opt/fivewords --shell /usr/sbin/nologin fivewords

# Option A: private repository and a deploy key on the server only.
git clone --depth 1 git@github.com:<owner>/fivewords.git /opt/fivewords

# Option B: rsync from your local machine, without .git and .env.
# rsync -a --exclude .git --exclude .env --exclude node_modules ./ user@server:/opt/fivewords/

cd /opt/fivewords
npm ci --omit=dev --no-audit --no-fund
```

Vendor files (`web/vendor/libsodium`), QR codes and `web/js/donate-data.js` are in the repository — nothing needs to be built on the server.

Permissions: the application only reads its files.

```bash
chown -R root:root /opt/fivewords
find /opt/fivewords -type d -exec chmod 755 {} \;
find /opt/fivewords -type f -exec chmod 644 {} \;
```

Database and user. Generate the password here and keep it in a password manager; do not copy it to chat or the repository.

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

`grants.sql` narrows privileges from `fivewords.*` to `fivewords.secrets`; the order matters — schema first, then grants.

## 6. Secrets and `/etc/fivewords/fivewords.env`

```bash
install -d -m 0755 /etc/fivewords
cp /opt/fivewords/deploy/.env.example /etc/fivewords/fivewords.env

# 32 random bytes in base64url: exactly 43 characters, as config.js requires.
openssl rand -base64 32 | tr '+/' '-_' | tr -d '='
```

Open `/etc/fivewords/fivewords.env` in an editor and fill in:

| Variable | Value on the VPS |
| --- | --- |
| `HOST` | `127.0.0.1` — the app must not listen publicly |
| `PORT` | `3000` |
| `APP_LANG` | `ru` or `en` — default interface language for browsers with other languages; the client switches RU/EN |
| `TRUST_PROXY` | `loopback` — nginx on the host (installer default); `uniquelocal` — Docker; or a comma-separated list of proxy subnets: the app trusts `X-Forwarded-For` only from them and takes the rightmost address (`true` trusts every hop — only when all proxies are yours) |
| `DB_HOST` | `127.0.0.1` |
| `DB_PORT` | `3306` (the standard MariaDB port) |
| `DB_NAME` | `fivewords` |
| `DB_USER` | `fivewords_app` |
| `DB_PASSWORD` | the generated password from step 5 |
| `DB_POOL_SIZE` | `10` |
| `MAX_SECRETS` | `50000` |
| `MAX_ROOM_WAITERS` | `300` — total simultaneous Dialogue long-polls (optional; `429` above it) |
| `SERVER_SECRET` | 43 base64url characters from the command above |

```bash
chown root:root /etc/fivewords/fivewords.env
chmod 600 /etc/fivewords/fivewords.env
ls -l /etc/fivewords/fivewords.env
```

The application refuses to start if `DB_PASSWORD` is empty or `change-me`, or if `SERVER_SECRET` is not exactly 43 base64url characters. This protects against accidentally running with placeholders.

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

Expect `active (running)`, port `127.0.0.1:3000` (not `0.0.0.0`) and a `200` on the home page. If the service crashes, check `journalctl -u fivewords`: typical causes — wrong MariaDB password/port, wrong `SERVER_SECRET` length, no permissions on `/opt/fivewords`.

## 8. nginx and HTTPS

```bash
apt-get -y install nginx certbot python3-certbot-nginx

install -m 0644 /opt/fivewords/deploy/nginx.conf /etc/nginx/sites-available/fivewords
sed -i 's/example\.com/your-domain/g' /etc/nginx/sites-available/fivewords
ln -sf /etc/nginx/sites-available/fivewords /etc/nginx/sites-enabled/fivewords
rm -f /etc/nginx/sites-enabled/default

nginx -t
systemctl reload nginx
```

If IPv6 is disabled on the server, remove the `listen [::]:80;` line from the config — otherwise `nginx -t` passes but the start fails with `Address family not supported`.

Certificate:

```bash
certbot --nginx -d your-domain --redirect --agree-tos -m admin@your-domain -n
```

`certbot` adds the TLS block and the HTTP → HTTPS redirect itself. We do not use `--hsts`: the application already sends HSTS, no need to duplicate the header. If a Let's Encrypt email is not needed (on the beta `--register-unsafely-without-email` was used: Let's Encrypt no longer sends expiry emails), it can be added later via `certbot update_account`.

**Check the redirect block.** Certbot creates a separate `server` block for port 80 and does not copy `server_tokens off` and `access_log off` from the main config into it: the 301 response reveals the nginx version, and HTTP requests end up in `/var/log/nginx/access.log`. Add to that block:

```nginx
    server_tokens off;
    access_log off;
    error_log stderr crit;
```

Then `nginx -t && systemctl reload nginx` and remove the old log files: `rm -f /var/log/nginx/access.log /var/log/nginx/error.log`. Verified on the VPS on 14.12.2026.

**TLS suites and nginx errors.** `deploy/nginx.conf` already carries `ssl_protocols TLSv1.2 TLSv1.3;`, `ssl_ciphers 'ECDHE+AESGCM:ECDHE+CHACHA20';`, `ssl_prefer_server_ciphers on;` and the `error_page` JSON block (nginx-generated 400/405/413/414/429 answer with the same `{error:…}` JSON and security headers as the application; installing manually, keep these directives in the HTTPS server block — the installer writes the same template itself). A non-PFS CBC suite must be refused:

```bash
echo | openssl s_client -connect your-domain:443 -servername your-domain -tls1_2 -cipher AES128-SHA 2>&1 | grep 'Cipher is'
```

Expect `Cipher is (NONE)`.

Checks:

```bash
curl -sI http://your-domain | head -n 3
curl -sI https://your-domain | grep -iE 'HTTP/|strict-transport-security|content-security-policy|x-frame-options|referrer-policy'
```

Expect a redirect from HTTP, `200` over HTTPS and the headers `Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.

## 9. Beta checklist (stage 6)

Check on a real iPhone iOS 16+ and Android 10+ (3 GB+ recommended), not only in an emulator. Beta status 14.12.2026: verified on real iPhone and Android — the items below passed with no issues.

- send a text, get five words, type them on a second device, read;
- reopening with the same words — "Not found"; the sender's status — "Read";
- deleting before reading — the recipient gets the same generic error;
- TTL expiry (1 hour) — "Read"/"Not found", without revealing why;
- PWA: install on Android via `beforeinstallprompt`, on iPhone — manually "Add to Home Screen";
- the offline screen and preservation of the typed words;
- dark and light themes, keyboard navigation over the lifetime selector;
- donations: six coins, QR codes, address copying;
- "How it works" opens as a sheet.

Privacy and operations:

```bash
# Logs must not contain the test client's IP, words or tokens.
grep -rF "<phone IP>" /var/log/nginx || echo "no IP in nginx logs"
journalctl -u fivewords --since today | grep -F "<phone IP>" || echo "no IP in journald"

# The database holds only ciphertext and metadata.
mariadb -u root fivewords -e "SELECT COUNT(*) AS live, MIN(expires_at) AS min_exp, MAX(expires_at) AS max_exp FROM secrets;"

# The application listens on localhost only.
ss -ltnp | grep 3000
```

Check that swap is off (`swapon --show` is empty). The installation does not disable or check provider snapshots and automatic backups: if they are enabled, remember the risks from the warning at the top of this document.

## 10. Updating and removing

If installed via `install.sh`, use `/usr/local/sbin/fivewords-install --update` and `--uninstall` (section 0). The commands below are for manual installations.

### Updating to 2.0.1

An installation of 1.2.0 keeps its own installer copy pinned to the v1.2.0 archive, so for the move to 2.0.x use the v2.0.1 installer (way A). A 2.0.0 installation follows the same way A: its installed copy is pinned to the v2.0.0 archive and is replaced by the v2.0.1 installer:

```bash
# A (recommended): the release installer of v2.0.1 (download → SHA-256 check → update)
curl -fsSLO https://github.com/PifagorDev/fivewords/releases/download/v2.0.1/install.sh && curl -fsSLO https://github.com/PifagorDev/fivewords/releases/download/v2.0.1/SHA256SUMS.txt && sha256sum -c --ignore-missing SHA256SUMS.txt && sudo bash install.sh --update

# B: the 1.2.0 installed copy with the new archive — application only
sudo fivewords-install --update --source /root/fivewords-2.0.1.tar.gz
```

Way A updates everything: the application, the nginx site re-rendered from the v2.0.1 template (TLS 1.2 ECDHE+AEAD only, JSON answers for nginx's own 400/405/413/414/429 errors, `limit_conn`; the previous file is kept and restored if `nginx -t` fails or the update rolls back), and the installer copy — `/usr/local/sbin/fivewords-install` becomes the v2.0.1 installer with the v2.0.1 archive pinned and `INSTALLER_VERSION=2.0.1` is written to `install.env`.

Way B runs the installer code of 1.2.0, so it updates the application only: the nginx site configuration and `/usr/local/sbin/fivewords-install` stay from 1.2.0 (the v1.2.0 template has no ECDHE-only TLS 1.2 list and no JSON answers for nginx's own errors). Do not run `fivewords-install --update` without `--source` afterwards — the old copy is pinned to the v1.2.0 archive and would put 1.2.0 back; finish the move with way A.

Both ways keep `.env`, the certificate, `install.env` and the database; notes created before the update open as usual (the schema and the note API are unchanged). Active Dialogue rooms live in RAM and end on the service restart that is part of the update — the server holds no room data on disk.

- **The installed copy stays pinned.** An `--update` started from the installed copy keeps that copy: the installer inside the release archive carries a zero SHA-256 placeholder (fail-closed) and never replaces the pinned `/usr/local/sbin/fivewords-install`. The copy is updated only by a pinned release installer (`install.sh` from the GitHub Release, way A): moving the copy to a newer release is done by that release's `install.sh --update`, while `fivewords-install --update` updates the application to the release its copy is pinned to.
- **Room limits.** `MAX_ROOMS` (default 5000) or `MAX_ROOM_WAITERS` (default 300) can be added to `/etc/fivewords/fivewords.env` if needed.
- **Proxy trust.** The v2.0 installer writes `TRUST_PROXY=loopback`; an existing `.env` with `TRUST_PROXY=true` keeps working behind nginx (nginx overwrites `X-Forwarded-For`), but `loopback` is recommended — the app then trusts the header only from the local proxy and takes the rightmost chain address.

Manual update:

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

If the schema changed, re-apply `deploy/schema.sql` (it is idempotent, `IF NOT EXISTS`) and `deploy/grants.sql` if needed.

Removal:

```bash
systemctl disable --now fivewords
rm -f /etc/systemd/system/fivewords.service
systemctl daemon-reload

rm -f /etc/nginx/sites-enabled/fivewords /etc/nginx/sites-available/fivewords
nginx -t && systemctl reload nginx
certbot delete --cert-name your-domain

shred -u /etc/fivewords/fivewords.env 2>/dev/null || rm -f /etc/fivewords/fivewords.env
mariadb -u root -e "DROP DATABASE fivewords; DROP USER 'fivewords_app'@'localhost'; DROP USER 'fivewords_app'@'127.0.0.1';"
rm -rf /opt/fivewords
```

## 11. v1 limitations

- The `install.sh` installer (v2.0) automates the steps of this document; manual installation remains a fallback. The installer does not support foreign nginx/MariaDB or existing databases — a clean VPS is required.
- One instance is bilingual: RU/EN interface and two word lists; the word language follows the interface.
- A production service is not placed behind a Cloudflare proxy; no CDN or external scripts.
- iPhone 7 Plus / iOS 15 are not supported; 2 GB Android devices are not guaranteed.
- Windows, shared hosting, PaaS, Kubernetes and Docker-only are not supported (Docker deployment is a separate way — see `docs/DOCKER.md`).
- The installer was verified on 15.12.2026 with the full cycle on Ubuntu 22.04, Ubuntu 24.04, Ubuntu 26.04, Debian 12 and Debian 13 x86_64: clean install, post-checks, Playwright RU/EN, `--update`, rollback, `--uninstall`; on Debian 13 and Ubuntu 26.04 MariaDB 11.8 LTS is installed from the distribution repositories; arm64 awaits verification.

## 12. Load and scaling (Dialogue mode)

The Dialogue mode works without WebSocket: clients hold a long-poll (`POST /api/v1/rooms/:address/wait`, up to 25 s, inside the nginx `proxy_read_timeout 30s`), and rooms live in the server's RAM only — no MariaDB queries.

- Memory: a room is about 0.5–1 KB; a blob adds 4.2 KB only while it sits on the server; a waiting request is about 0.5–1 KB plus a socket. 5000 rooms ≈ 5–10 MB (≤ ~30 MB with blobs). `MAX_ROOMS` (default 5000) sets the limit: when it is reached the oldest room without active waiters is evicted, and `503` with `Retry-After` is answered only if every room has a waiter.
- Requests: in idle a waiting client sends about 2.4 requests per minute (long-poll 25 s + one `status` check after each `204`) — about 40 req/s for 1000 waiting people. Events wake only the requests of their own room.
- The narrowest place is nginx: the default `worker_connections 768` with `worker_processes auto`; one proxied long-poll takes two connections — about 380 simultaneous waits per worker (1 vCPU ≈ 380, 2 vCPU ≈ 760). The app caps simultaneous waits at 16 per IP and `MAX_ROOM_WAITERS` (default 300) in total — keep this cap below the nginx limit (`429` above it); the nginx templates add `limit_conn` (32 connections per IP, `limit_conn_status 429`). For a personal instance this is plenty; for a public one raise `worker_connections` (for example 4096), `MAX_ROOM_WAITERS` and `MAX_ROOMS` in `/etc/fivewords/fivewords.env`, or use Docker with Caddy, which has no such nginx limit.
- Other limits: one waiter per participant (a new `wait` replaces the old one), a soft cap of 20 rooms per IP (IPv6 addresses are grouped by the /64 prefix), a ghost room — no single message (`waiting`, or `ready` with `seq = 0`) and no waiters — is closed after 10 minutes, a sweep runs every 30 seconds; when `MAX_ROOMS` is reached the oldest room without active waiters is evicted before `503`; the rate limits `room_wait` 120/min and `room_create` 10/min protect the process.
- A service restart or update ends active rooms: they are not stored on disk, so there is nothing to restore.

Threat model — `docs/THREAT_MODEL.md`, privacy — `PRIVACY.md`.
