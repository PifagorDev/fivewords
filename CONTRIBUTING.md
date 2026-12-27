# Contributing

<img src="docs/flags/en.svg" width="18" height="12" alt=""> **English** <img src="docs/flags/ru.svg" width="18" height="12" alt=""> [Русский](CONTRIBUTING.ru.md)

Thanks for your interest. The project is open source under `AGPL-3.0-only`; you can contribute code, tests, documentation, translations and bug reports.

## Development requirements

- Node.js 22, 24 or 26 LTS (26 LTS is the primary line; all three are tested in CI).
- MariaDB 11.4 LTS or newer.
- npm 11+.
- Chromium for E2E (installed by Playwright).

## Running locally

```bash
git clone https://github.com/PifagorDev/fivewords.git
cd fivewords
npm ci

# .env: copy the template and fill in DB_PASSWORD and SERVER_SECRET
cp deploy/.env.example .env

# database and grants (MariaDB root)
mariadb -u root -p -e "CREATE DATABASE IF NOT EXISTS fivewords CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
mariadb -u root -p fivewords < deploy/schema.sql
mariadb -u root -p < deploy/grants.sql

npm start        # http://127.0.0.1:3000
```

`SERVER_SECRET` is 32 random bytes in base64url (43 characters):

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Never commit secrets, post them in issues or send them in chats. `.env` is already in `.gitignore`.

## Commands

| Command | What it does |
| --- | --- |
| `npm run lint` | ESLint |
| `npm run format:check` | Prettier without changes |
| `npm test` | Node test runner; integration tests need `.env` and MariaDB |
| `npm run test:e2e` | Playwright Chromium |
| `npm run words:validate` | Validate the 7776-word list |
| `npm run words:build` | Rebuild the word list (only by decision) |
| `npm run donate:build` | Donation data and QR codes from the config |

Before a PR: `npm run lint`, `npm run format:check`, `npm test`; for UI changes also `npm run test:e2e`.

## Standards

- Code style — `docs/CODE_STYLE.md`: English identifiers, Russian comments and JSDoc, ESLint/Prettier.
- Commit messages are in English, Conventional Commits (`feat:`, `fix:`, `docs:`, `ci:`…).
- Tests are required for new behaviour; never weaken security invariants.
- Not allowed: `console.log` in production paths, third-party requests, CDNs, analytics, `'unsafe-eval'`, secrets in the repository.
- The 7776-word list and the Argon2id 64 MiB / 3 parameters are frozen for v1; changes only by a separate decision with tests and documentation updates.

## Pull requests

1. A small branch from `main` with a clear name.
2. In the description: what and why, how it was tested, what the risks are.
3. CI must be green: Node 22/24/26, tests, E2E, audit.
4. Do not rewrite other people's history and do not force-push to other people's branches.
5. By submitting code you agree to its distribution under AGPL-3.0-only; a separate CLA is not required for now.

## Vulnerabilities

Do not open a public issue with vulnerability details — use the private channel in `SECURITY.md` (Security tab → Report a vulnerability).

## Communication

- Bugs and suggestions — through issues using the template.
- Direct contact with the owner — Session: `05bfb2c757cb47f5ec51b024eec8e2183aefda91ad68c387c332ef0935679d3b79` (vulnerabilities — via the private channel in `SECURITY.md`).
- Be respectful; technical criticism is welcome, personal attacks are not.
- Project documentation is maintained in English (primary) with Russian versions alongside (`*.ru.md`).
