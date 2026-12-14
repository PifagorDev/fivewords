// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Рендерит PNG-иконки PWA из design/icon.svg.
 * Запускать после изменения иконки: npm run icons:build.
 */

import { copyFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ICON_SVG = readFileSync(join(ROOT, 'design', 'icon.svg'), 'utf8');
const OUT_DIR = join(ROOT, 'web', 'icons');

const browser = await chromium.launch();

async function render(size, path) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(
    `<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${ICON_SVG}`,
  );
  await page.screenshot({ path, omitBackground: true });
  await page.close();
}

try {
  await render(192, join(OUT_DIR, 'icon-192.png'));
  await render(512, join(OUT_DIR, 'icon-512.png'));
  copyFileSync(join(OUT_DIR, 'icon-512.png'), join(OUT_DIR, 'icon-maskable-512.png'));
  console.log('web/icons: icon-192.png, icon-512.png, icon-maskable-512.png');
} finally {
  await browser.close();
}
