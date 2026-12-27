# Docker

<img src="flags/en.svg" width="18" height="12" alt=""> **English** <img src="flags/ru.svg" width="18" height="12" alt=""> [Русский](DOCKER.ru.md)

Five Words in Docker is the option to choose when the server already runs something else (nginx, Caddy, Traefik, another database, other containers): nothing is installed on the host, existing services are not touched, and the deployment is removed with `docker compose down`.

Two supported ways to install Five Words:

- **Docker** — isolated, for any existing server (this document);
- **One-command installer** (`deploy/install.sh`) — for a clean VPS dedicated to Five Words: installs Node.js, MariaDB, nginx, HTTPS, firewall and systemd hardening automatically ([docs/SELF_HOST.md](SELF_HOST.md));
- the same `SELF_HOST.md` also keeps the manual step-by-step guide for full control.

Verified on 15.12.2026 on Ubuntu 22.04.5, Ubuntu 24.04.5, Ubuntu 26.04.1 and Debian 13 (trixie) x86_64 (Docker Engine 29.10.2, Compose v5.8.1): turnkey mode on a clean server (Ubuntu 22.04/24.04/26.04, Debian 13); proxy mode next to an existing nginx + MariaDB (Ubuntu 22.04.5, Debian 13); automatic host nginx setup with `--setup-nginx` on Debian 13 (including rollback on a failed certificate; the existing site and database were not touched).

The v2.0.0 and v2.0.1 releases were accepted on Ubuntu 24.04.5 x86_64 — clean install, Docker turnkey, upgrades 1.2.0 → 2.0.0 and 2.0.0 → 2.0.1.

**Contents**

- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Two modes (chosen automatically)](#two-modes-chosen-automatically)
- [What is isolated](#what-is-isolated)
- [Data and volumes](#data-and-volumes)
- [Updating](#updating)
- [Load and scaling (Dialogue mode)](#load-and-scaling-dialogue-mode)
- [Security notes](#security-notes)
- [Troubleshooting](#troubleshooting)
- [License](#license)

## Requirements

- Docker Engine with the compose plugin (`docker compose version` must work);
- Linux x86_64 or arm64 with a public IPv4;
- `git` for the quick start clone (or unpack the release archive manually);
- `openssl` to generate secrets on the first run;
- either free ports 80/443 plus a domain A record pointing to the server (turnkey mode), or an existing reverse proxy on 80/443 (proxy mode).

Docker itself is not installed by our scripts: use the official Docker Engine instructions for your distribution.

## Quick start

```bash
git clone --depth 1 --branch v2.0.1 https://github.com/PifagorDev/fivewords.git
cd fivewords
./deploy/docker/up.sh secret.example.com
```

That is the whole installation. `up.sh` detects the mode from ports 80/443, generates secrets into `.env` (0600, never printed), builds the app image and starts the containers with `docker compose up -d --build --wait`.

## Two modes (chosen automatically)

- **turnkey** (`compose.yaml` + `compose.caddy.yaml`) — ports 80/443 free: app + MariaDB 11.4 + Caddy 2.10; HTTPS — Caddy obtains and renews a Let's Encrypt certificate for your domain.

- **next to your proxy** (`compose.yaml` + `compose.proxy.yaml`) — ports 80/443 busy (existing nginx/Caddy/Traefik): app + MariaDB 11.4; app listens on `127.0.0.1:<port>`; HTTPS — your existing proxy keeps 80/443 and its certificates.

The chosen mode is stored in `.env` (`COMPOSE_MODE`), so later runs keep it. To switch modes, stop first (`--down`), remove the `COMPOSE_MODE` line from `.env` (and `APP_PORT` if it was set for proxy mode), then start again. If you also reset the data with `--down --volumes`, you can delete `.env` instead; without `--volumes`, keep the other values in `.env` so the database passwords still match the existing database volume.

### Next to an existing proxy

In proxy mode `up.sh` picks a free loopback port (defaults to 3000, or the first free port in 3000–3020) and writes ready snippets with your domain and port already filled in:

- `.fivewords-snippets/nginx.conf` — virtual host; then `sudo certbot --nginx -d your.domain`;
- `.fivewords-snippets/Caddyfile` — three lines for Caddy;
- `.fivewords-snippets/traefik.yml` — file-provider router and service.

The same templates live in `deploy/docker/snippets/` as examples; `.fivewords-snippets/` is git-ignored.

#### Automatic host nginx setup (`--setup-nginx`)

If nginx and certbot are installed on the host and you run `up.sh` as root, it can configure the site itself:

```bash
sudo ./deploy/docker/up.sh secret.example.com --setup-nginx
```

What it does and guarantees:

- adds only its own new file `/etc/nginx/sites-available/fivewords-<domain>.conf` with a symlink in `sites-enabled` (or `/etc/nginx/conf.d/fivewords-<domain>.conf` where `sites-enabled` is not used) and a `# Managed by fivewords up.sh (--setup-nginx)` marker; existing sites and their files are never edited;
- refuses to overwrite a file or symlink it did not create (for example, a foreign file with the same name);
- checks `nginx -t` before reloading, checks that the site responds on port 80, runs `certbot --nginx --redirect` and verifies HTTPS locally — on any failure it restores or removes its own file and reloads nginx without it, leaving the server as it was;
- requires root/sudo, a running host nginx (not nginx inside Docker) and certbot with the nginx plugin; for Caddy/Traefik or nginx in Docker use the generated snippets manually.

The site and certificate created by `--setup-nginx` are not removed by `--down`; to clean up, delete the site file and symlink, run `sudo nginx -t && sudo systemctl reload nginx`, then `sudo certbot delete --cert-name your.domain`.

## What is isolated

- nothing is installed on the host: no Node.js, no MariaDB, no nginx, no systemd units;
- the app and the database talk over a compose-internal network; the database port is never published;
- in turnkey mode only Caddy publishes 80/443; in proxy mode the app is published on `127.0.0.1` only;
- the app container runs as a non-root user with a read-only filesystem (`/tmp` is tmpfs), `cap_drop: ALL` and `no-new-privileges`;
- MariaDB runs without binlog, general/slow logs and performance_schema; `event_scheduler=ON` cleans expired rows;
- secrets are generated once into `.env` (0600) on the host and passed to containers via the environment; they are not baked into the image and not printed;
- there is no fixed `container_name`: the compose project `fivewords` isolates containers, networks and volumes from other projects on the same server.

## Data and volumes

Named volumes created by the project:

- `fivewords_db-data` — MariaDB data (encrypted blobs and metadata until expiry);
- `fivewords_caddy-data` and `fivewords_caddy-config` — only in turnkey mode: certificates and Caddy state.

`./deploy/docker/up.sh --down` removes containers and the network but keeps the volumes and `.env`. `./deploy/docker/up.sh --down --volumes` also deletes the database and certificates (irreversible).

VPS provider snapshots and backups copy the volumes too: the same warning applies as for the bare-metal installation — ciphertext and metadata may outlive their lifetime, while plaintext stays unreadable without the five words. Do not include the `secrets` table in your own dumps.

## Updating

```bash
git pull
./deploy/docker/up.sh secret.example.com
```

`up.sh` rebuilds the app image (`docker compose up -d --build --wait`). `deploy/schema.sql` is applied only on the first database initialization (`CREATE TABLE IF NOT EXISTS`); an existing volume is not re-migrated — a future migration release will document its own steps. Secrets, database data and certificates are kept. Use `--branch vX.Y.Z` (or a tag checkout) for reproducible versions.

### Updating to 2.0.1

From any 1.x or 2.0.0 installation the schema, the note API and `.env` do not change. Check out the release tag and run `up.sh` again:

```bash
git fetch --tags
git checkout v2.0.1
./deploy/docker/up.sh secret.example.com
```

The application starts with the Dialogue mode; notes created before the update open as usual, and active Dialogue rooms end with the container restart (rooms live in RAM only).

## Load and scaling (Dialogue mode)

The Dialogue mode uses long-poll (up to 25 s) instead of WebSocket: rooms live in the server's RAM and make no database queries.

- **Memory:** a room is about 0.5–1 KB, a blob adds 4.2 KB only while it sits on the server, a waiting request is about 0.5–1 KB plus a socket; 5000 rooms ≈ 5–10 MB (≤ ~30 MB with blobs).
- **Requests:** in idle a waiting client sends about 2.4 requests per minute (≈ 40 req/s for 1000 waiting people).
- **Limits:** the turnkey mode runs Caddy, which has no nginx `worker_connections` limit; the nginx snippet keeps `proxy_read_timeout 30s`, which fits the 25-second long-poll. `MAX_ROOMS` (default 5000) and `MAX_ROOM_WAITERS` (default 300, total simultaneous long-polls) are read from the container environment: `compose.yaml` passes only `MAX_SECRETS` from `.env`, so to change them add `MAX_ROOMS: ${MAX_ROOMS:-5000}` and `MAX_ROOM_WAITERS: ${MAX_ROOM_WAITERS:-300}` to the `app` service `environment` (or an override file) and rerun `up.sh`; above the limits the API answers `503` / `429`.
- **Proxy headers:** the app trusts `X-Forwarded-For` only from local proxies (`TRUST_PROXY=uniquelocal` in `compose.yaml`): keep the nginx snippet overwriting `X-Forwarded-For` with `$remote_addr` (it also adds `limit_conn` 32 connections per IP).
- **Restarts:** restarting the containers ends active rooms.

## Security notes

- Docker publishes ports by adding iptables rules that bypass ufw: in turnkey mode that is intentional (80/443 for Caddy); in proxy mode `up.sh` binds to `127.0.0.1` only, so nothing becomes reachable from outside through Docker.
- Caddy writes no access logs by default (lifecycle logs go to the container stderr, which Docker keeps in `docker compose logs`); the nginx snippet disables `access_log`; configure Traefik access logs according to your own policy.
- The app sets HSTS, CSP, X-Frame-Options, Referrer-Policy, COOP/CORP and `Cache-Control: no-store` itself; Caddy and the nginx snippet only pass requests through. The nginx snippet (and the site `--setup-nginx` writes) also restricts TLS 1.2 to ECDHE+AEAD suites (`ssl_ciphers 'ECDHE+AESGCM:ECDHE+CHACHA20'; ssl_prefer_server_ciphers on`) and answers nginx-generated 400/405/413/414/429 with the same generic JSON and security headers via `error_page`; Caddy uses its own AEAD-only defaults.
- The `.env` file with secrets stays on the host (git-ignored); do not commit it and do not copy it into images.

## Troubleshooting

- `docker compose version` fails → install the Docker compose plugin;
- `no access to the Docker daemon` → run as root, with `sudo`, or add the user to the `docker` group (re-login needed);
- turnkey mode: certificate not issued → check that the domain A record points to this server, ports 80/443 are reachable from the internet and no other process took them after the first run;
- a port in 3000–3020 is busy → `up.sh` picks the next free one; or set `APP_PORT=...` in `.env` manually;
- logs: `docker compose -f compose.yaml -f compose.caddy.yaml logs -f` (or `compose.proxy.yaml`).

## License

AGPL-3.0-only — see [LICENSE](../LICENSE) and [LICENSING.md](../LICENSING.md).
