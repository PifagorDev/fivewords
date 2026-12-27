# Как участвовать в проекте

<img src="docs/flags/en.svg" width="18" height="12" alt=""> [English](CONTRIBUTING.md) <img src="docs/flags/ru.svg" width="18" height="12" alt=""> **Русский**

Спасибо за интерес. Проект открыт по `AGPL-3.0-only`; участвовать можно кодом, тестами, документацией, переводами и сообщениями об ошибках.

## Что нужно для разработки

- Node.js 22, 24 или 26 LTS (основной — 26 LTS; все три линии проверяются в CI).
- MariaDB 11.4 LTS или новее.
- npm 11+.
- Для E2E — Chromium, который ставит Playwright.

## Локальный запуск

```bash
git clone https://github.com/PifagorDev/fivewords.git
cd fivewords
npm ci

# .env: скопировать шаблон и заполнить DB_PASSWORD и SERVER_SECRET
cp deploy/.env.example .env

# база и права (root MariaDB)
mariadb -u root -p -e "CREATE DATABASE IF NOT EXISTS fivewords CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
mariadb -u root -p fivewords < deploy/schema.sql
mariadb -u root -p < deploy/grants.sql

npm start        # http://127.0.0.1:3000
```

`SERVER_SECRET` — 32 случайных байта в base64url (43 символа):

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Секреты не коммитятся, не публикуются в issue и не присылаются в чатах. `.env` уже в `.gitignore`.

## Команды

| Команда | Что делает |
| --- | --- |
| `npm run lint` | ESLint |
| `npm run format:check` | Prettier без изменений |
| `npm test` | Node test runner; интеграционные требуют `.env` и MariaDB |
| `npm run test:e2e` | Playwright Chromium |
| `npm run words:validate` | Проверка списка 7776 слов |
| `npm run words:build` | Пересборка списка (менять только по решению) |
| `npm run donate:build` | Данные донатов и QR из конфига |

Перед PR: `npm run lint`, `npm run format:check`, `npm test`, при изменениях интерфейса — `npm run test:e2e`.

## Стандарты

- Стиль кода — `docs/CODE_STYLE.ru.md`: английские идентификаторы, русские комментарии и JSDoc, ESLint/Prettier.
- Сообщения коммитов — английские, Conventional Commits (`feat:`, `fix:`, `docs:`, `ci:`…).
- Тесты обязательны для нового поведения; security-инварианты не ослаблять.
- Запрещено: `console.log` в прод-путях, сторонние запросы, CDN, аналитика, `'unsafe-eval'`, секреты в репозитории.
- Список слов 7776 и параметры Argon2id 64 МиБ/3 зафиксированы для v1; изменения — только отдельным решением с тестами и обновлением документации.

## Pull request

1. Небольшая ветка от `main`, понятное название.
2. В описании: что и зачем, как проверено, какие риски.
3. CI должен быть зелёным: Node 22/24/26, тесты, E2E, аудит.
4. Не переписывайте чужую историю и не делайте force-push в чужие ветки.
5. Отправляя код, вы соглашаетесь с распространением по AGPL-3.0-only; отдельный CLA пока не требуется.

## Уязвимости

Не открывайте публичный issue с деталями уязвимости — используйте приватный канал из `SECURITY.ru.md` (вкладка Security → Report a vulnerability).

## Общение

- Ошибки и предложения — через issue с шаблоном.
- Связь с владельцем напрямую — Session: `05bfb2c757cb47f5ec51b024eec8e2183aefda91ad68c387c332ef0935679d3b79` (уязвимости — через приватный канал из `SECURITY.ru.md`).
- Уважительный тон; техническая критика приветствуется, переход на личности — нет.
- Документация проекта ведётся на английском (основной язык), русские версии лежат рядом (`*.ru.md`).
