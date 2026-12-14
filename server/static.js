// SPDX-License-Identifier: AGPL-3.0-only

import { createReadStream, promises as fs } from 'node:fs';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { API_PREFIX } from '../web/js/protocol.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB_ROOT = join(ROOT, 'web');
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
 */
export function registerStaticRoutes(app) {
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

    if (!filePath) return reply.code(404).send({ error: 'not_found' });

    try {
      const stats = await fs.stat(filePath);
      if (!stats.isFile()) return reply.code(404).send({ error: 'not_found' });

      const extension = extname(filePath).toLowerCase();
      reply.header('Content-Type', MIME_TYPES.get(extension) ?? 'application/octet-stream');
      // sw.js всегда перепроверяем: иначе браузер может час не замечать новую версию.
      const noCache = extension === '.html' || pathname === '/sw.js';
      reply.header('Cache-Control', noCache ? 'no-cache' : 'public, max-age=3600');
      return reply.send(createReadStream(filePath));
    } catch {
      return reply.code(404).send({ error: 'not_found' });
    }
  };

  app.get('/', serve);
  app.get('/*', serve);
}
