# SPDX-License-Identifier: AGPL-3.0-only
# Образ приложения Five Words: только runtime, без dev-зависимостей и без .env.
# Сборка: docker build -t fivewords:local . (обычно запускается через deploy/docker/up.sh).

FROM node:26.14.0-bookworm-slim

ENV NODE_ENV=production

WORKDIR /app

# Зависимости ставятся отдельным слоем: код меняется чаще, чем lock-файл.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# В рантайме нужны только сервер, статика/PWA, локали и оба списка слов.
COPY server ./server
COPY web ./web
COPY locales ./locales
COPY words/ru.txt words/en.txt ./words/

# Приложение не пишет на диск; в compose дополнительно read_only + tmpfs /tmp.
USER node

EXPOSE 3000

# Проверка живости без лишних утилит: Node 26 умеет fetch.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "server/main.js"]
