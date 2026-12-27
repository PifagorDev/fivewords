// SPDX-License-Identifier: AGPL-3.0-only

import { createReadStream, promises as fs } from 'node:fs';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { API_PREFIX } from '../web/js/protocol.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB_ROOT = join(ROOT, 'web');
// Страница для браузера на неизвестный адрес (отдаётся со статусом 404).
const NOT_FOUND_PAGE = join(WEB_ROOT, '404.html');
// Оба списка слов доступны браузеру: язык интерфейса и язык слов независимы.
const WORDLIST_PATHS = new Map([
  ['/words/ru.txt', join(ROOT, 'words', 'ru.txt')],
  ['/words/en.txt', join(ROOT, 'words', 'en.txt')],
]);
const LOCALE_PATHS = new Map([
  ['/locales/ru.json', join(ROOT, 'locales', 'ru.json')],
  ['/locales/en.json', join(ROOT, 'locales', 'en.json')],
]);

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.woff2', 'font/woff2'],
  ['.wasm', 'application/wasm'],
  ['.txt', 'text/plain; charset=utf-8'],
]);

/**
 * Превращает URL в безопасный путь внутри root.
 *
 * @param {string} root
 * @param {string} urlPath
 * @returns {string|null}
 */
function resolveSafePath(root, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;

  const relative = normalize(decoded).replace(/^[/\\]+/u, '');
  if (relative === '' || relative.startsWith('..') || relative.includes(`..${sep}`)) {
    return null;
  }

  const fullPath = resolve(root, relative);
  if (fullPath !== root && !fullPath.startsWith(`${root}${sep}`)) return null;
  return fullPath;
}

/**
 * Регистрирует статическую раздачу web/ и словаря для браузера.
 * API остаётся отдельным: GET /api/* сюда не попадает.
 *
 * @param {import('fastify').FastifyInstance} app
 * @param {object} [options]
 * @param {string} [options.appLang] - язык интерфейса по умолчанию (ru|en).
 */
export function registerStaticRoutes(app, { appLang = 'ru' } = {}) {
  // Значение уходит в атрибут HTML, поэтому пропускаем только известные языки.
  const defaultLang = appLang === 'en' ? 'en' : 'ru';
  // Язык экземпляра (APP_LANG) передаём в разметке, без отдельного API:
  // клиент берёт его только для браузеров с неподдерживаемым языком.
  const renderHtml = (html) => html.replace('<html ', `<html data-default-lang="${defaultLang}" `);
  const sendHtml = async (reply, filePath, status = 200) => {
    const html = await fs.readFile(filePath, 'utf8');
    reply.code(status);
    reply.header('Content-Type', MIME_TYPES.get('.html'));
    reply.header('Cache-Control', 'no-cache');
    return reply.send(renderHtml(html));
  };
  // Браузеру (Accept: text/html) на неизвестный адрес — HTML-страница 404;
  // API-клиентам и остальным — прежний generic JSON.
  const notFound = async (request, reply) => {
    if (String(request.headers.accept ?? '').includes('text/html')) {
      try {
        return await sendHtml(reply, NOT_FOUND_PAGE, 404);
      } catch {
        // Страницы нет — отвечаем JSON, как раньше.
      }
    }
    return reply.code(404).send({ error: 'not_found' });
  };

  const serve = async (request, reply) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;

    if (pathname.startsWith(`${API_PREFIX}/`) || pathname === API_PREFIX) {
      return reply.code(404).send({ error: 'not_found' });
    }

    let filePath;
    if (WORDLIST_PATHS.has(pathname)) {
      filePath = WORDLIST_PATHS.get(pathname);
    } else if (LOCALE_PATHS.has(pathname)) {
      filePath = LOCALE_PATHS.get(pathname);
    } else {
      filePath = resolveSafePath(WEB_ROOT, pathname === '/' ? '/index.html' : pathname);
    }

    if (!filePath) return notFound(request, reply);

    try {
      const stats = await fs.stat(filePath);
      if (!stats.isFile()) return notFound(request, reply);

      const extension = extname(filePath).toLowerCase();
      if (extension === '.html') return await sendHtml(reply, filePath);

      reply.header('Content-Type', MIME_TYPES.get(extension) ?? 'application/octet-stream');
      // sw.js всегда перепроверяем: иначе браузер может час не замечать новую версию.
      const noCache = pathname === '/sw.js';
      reply.header('Cache-Control', noCache ? 'no-cache' : 'public, max-age=3600');
      return reply.send(createReadStream(filePath));
    } catch {
      return notFound(request, reply);
    }
  };

  app.get('/', serve);
  app.get('/*', serve);
}
