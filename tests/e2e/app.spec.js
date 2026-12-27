// SPDX-License-Identifier: AGPL-3.0-only

import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const { version: APP_VERSION } = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
);
const VERSION_RE = new RegExp(`v${APP_VERSION.replace(/\./gu, '\\.')}`, 'u');

const SECRET_TEXT = 'тестовый секрет 123';

test('отправка и получение секрета без ошибок CSP и внешних запросов', async ({ page }) => {
  const errors = [];
  const external = [];

  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__csp.push(`${event.violatedDirective}:${event.blockedURI}`);
    });
  });

  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    const url = new URL(request.url());
    const pageUrl = page.url();
    const appOrigin = pageUrl.startsWith('http') ? new URL(pageUrl).origin : null;
    if (url.protocol.startsWith('http') && appOrigin && url.origin !== appOrigin) {
      external.push(request.url());
    }
  });

  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });

  await page.click('#to-send');
  await page.fill('#txt', SECRET_TEXT);
  await page.click('#seal');
  await expect(page.locator('#v-wait')).toHaveAttribute('data-art', 'note');
  await expect(page.locator('#v-wait .wait-svg--note')).toBeVisible();
  await expect(page.locator('#v-wait .wait-svg--room')).toBeHidden();
  const noteArt = await page.locator('#v-wait .wait-art').boundingBox();
  expect(Math.round(noteArt?.height ?? -1)).toBe(128);
  await expect(page.locator('#v-sealed')).toBeVisible({ timeout: 30_000 });

  const words = await page.locator('#words .w').allTextContents();
  expect(words).toHaveLength(5);

  await page.click('#again');
  await page.click('#v-send [data-go="v-home"]');
  await page.click('#to-recv');
  await page.waitForTimeout(1000);

  await page.evaluate((wordList) => {
    const inputs = [...document.querySelectorAll('#slots input')];
    wordList.forEach((word, index) => {
      inputs[index].value = word;
      inputs[index].dispatchEvent(new Event('input', { bubbles: true }));
    });
  }, words);

  await expect(page.locator('#open')).toBeEnabled({ timeout: 10_000 });
  await page.click('#open');
  await expect(page.locator('#v-wait')).toHaveAttribute('data-art', 'note');
  await expect(page.locator('#v-wait .wait-svg--note')).toBeVisible();
  await expect(page.locator('#v-opened')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#out')).toHaveText(SECRET_TEXT);

  // Повторное открытие уже прочитанного секрета не должно оставлять
  // «Открываем» и «Не найдено» на экране одновременно.
  await page.click('#v-opened [data-go="v-home"]');
  await expect(page.locator('#v-home')).toBeVisible();
  await page.click('#to-recv');
  await page.waitForTimeout(1000);
  await page.evaluate((wordList) => {
    const inputs = [...document.querySelectorAll('#slots input')];
    wordList.forEach((word, index) => {
      inputs[index].value = word;
      inputs[index].dispatchEvent(new Event('input', { bubbles: true }));
    });
  }, words);
  await expect(page.locator('#open')).toBeEnabled({ timeout: 10_000 });
  await page.click('#open');
  await expect(page.locator('#v-nf')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#v-wait')).toBeHidden();
  await expect(page.locator('#v-recv')).toBeHidden();

  const violations = await page.evaluate(() => window.__csp);
  expect(violations).toEqual([]);
  expect(errors).toEqual([]);
  expect(external).toEqual([]);

  const swState = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return registration.active?.state;
  });
  expect(swState).toBe('activated');

  const apiCached = await page.evaluate(async () => {
    const cache = await caches.open('fivewords-shell-v37');
    const requests = await cache.keys();
    return requests.some((request) => new URL(request.url).pathname.startsWith('/api/'));
  });
  expect(apiCached).toBe(false);
});

test('ссылка на репозиторий в подвале ведёт на GitHub', async ({ page }) => {
  await page.goto('/');
  const link = page.locator('.foot a.flink[href="https://github.com/PifagorDev/fivewords"]');
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
});

test('последнее отправленное восстанавливается и удаляется', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });
  await expect(page.locator('#last')).toBeHidden();
  await page.click('#to-send');
  await page.fill('#txt', SECRET_TEXT);
  await page.click('#seal');
  await expect(page.locator('#v-sealed')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#sealed-note')).toBeHidden();
  await expect(page.locator('#cpw')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('fivewords-active-v1'))).not.toBeNull();

  await page.reload();
  await expect(page.locator('#last')).toBeVisible({ timeout: 20_000 });
  await page.click('#last');
  await expect(page.locator('#v-sealed')).toBeVisible();
  await expect(page.locator('#sealed-note')).toBeVisible();
  await expect(page.locator('#cpw')).toBeHidden();
  await expect(page.locator('#words .w')).toHaveCount(0);

  await page.click('#del');
  await expect(page.locator('#pill')).toHaveAttribute('data-s', 'gone');
  expect(await page.evaluate(() => localStorage.getItem('fivewords-active-v1'))).toBeNull();
  await expect(page.locator('#last')).toBeHidden();
});

test('неверные слова дают экран «Не найдено»', async ({ page, request }) => {
  const list = await (await request.get('/words/ru.txt')).text();
  const words = list.split(/\r?\n/u).filter(Boolean).slice(0, 5);

  await page.goto('/');
  await expect(page.locator('#to-recv')).toBeEnabled({ timeout: 20_000 });
  await page.click('#to-recv');
  await page.waitForTimeout(1000);
  await page.evaluate((wordList) => {
    const inputs = [...document.querySelectorAll('#slots input')];
    wordList.forEach((word, index) => {
      inputs[index].value = word;
      inputs[index].dispatchEvent(new Event('input', { bubbles: true }));
    });
  }, words);

  await expect(page.locator('#open')).toBeEnabled();
  await page.click('#open');
  await expect(page.locator('#v-nf')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#v-wait')).toBeHidden();
  await expect(page.locator('#chest')).toHaveAttribute('data-state', 'notfound');
});

test('неподдерживаемое устройство отсекается tiny WASM', async ({ page }) => {
  await page.route('**/assets/tiny.wasm', (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('#v-unsupported')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#to-send')).toBeDisabled();
});

test('светлая тема использует светлые токены', async ({ browser }) => {
  const context = await browser.newContext({ colorScheme: 'light' });
  const page = await context.newPage();
  await page.goto('/');
  const background = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--bg1').trim(),
  );
  expect(background).toBe('#eaf3fb');
  await context.close();
});

test('язык слов следует за интерфейсом и открывается в другом языке', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });

  await page.click('[data-lang-switch="en"]');
  await expect(page.locator('#home-notes h1')).toHaveText('Send a secret in five words');
  await page.click('#to-send');

  await expect(page.locator('[data-word-lang]')).toHaveCount(0);
  await page.fill('#txt', 'english in russian ui');
  await page.click('#seal');
  await expect(page.locator('#v-sealed')).toBeVisible({ timeout: 30_000 });

  const words = await page.locator('#words .w').allTextContents();
  expect(words).toHaveLength(5);
  for (const word of words) expect(word).toMatch(/^[a-z]{4,9}$/u);

  // Возвращаем русский интерфейс: созданные слова уже не меняются.
  await page.click('[data-lang-switch="ru"]');
  await expect(page.locator('#v-sealed h1')).toHaveText('Готово. Передай эти слова');

  await page.goto('/');
  await expect(page.locator('#home-notes h1')).toHaveText('Передай секрет пятью словами');
  await expect(page.locator('#to-recv')).toBeEnabled({ timeout: 20_000 });
  await page.click('#to-recv');

  const inputs = page.locator('#slots input');
  for (let index = 0; index < words.length; index += 1) {
    await inputs.nth(index).fill(words[index]);
  }

  await expect(page.locator('#hint')).toHaveText('Определён английский список слов');
  await expect(page.locator('#open')).toBeEnabled({ timeout: 10_000 });
  await page.click('#open');
  await expect(page.locator('#v-opened')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#out')).toHaveText('english in russian ui');
});

test('двойной клик «Запечатать» создаёт одну записку', async ({ page }) => {
  let creates = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/secrets') {
      creates += 1;
    }
  });

  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });
  await page.click('#to-send');
  await page.fill('#txt', SECRET_TEXT);
  await page.evaluate(() => {
    const button = document.getElementById('seal');
    button.click();
    button.click();
  });
  await expect(page.locator('#v-sealed')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(500);
  expect(creates).toBe(1);
});

test('двойной клик «Открыть» тратит записку один раз и показывает сообщение', async ({ page }) => {
  let opens = 0;
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST' && /^\/api\/v1\/secrets\/[^/]+\/open$/u.test(path)) {
      opens += 1;
    }
  });

  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });
  await page.click('#to-send');
  await page.fill('#txt', SECRET_TEXT);
  await page.click('#seal');
  await expect(page.locator('#v-sealed')).toBeVisible({ timeout: 30_000 });
  const words = await page.locator('#words .w').allTextContents();

  await page.click('#again');
  await page.click('#v-send [data-go="v-home"]');
  await page.click('#to-recv');
  await page.waitForTimeout(1000);
  await page.evaluate((wordList) => {
    const inputs = [...document.querySelectorAll('#slots input')];
    wordList.forEach((word, index) => {
      inputs[index].value = word;
      inputs[index].dispatchEvent(new Event('input', { bubbles: true }));
    });
  }, words);

  await expect(page.locator('#open')).toBeEnabled({ timeout: 10_000 });
  await page.evaluate(() => {
    const button = document.getElementById('open');
    button.click();
    button.click();
  });
  await expect(page.locator('#v-opened')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#out')).toHaveText(SECRET_TEXT);
  await page.waitForTimeout(500);
  expect(opens).toBe(1);
  await expect(page.locator('#v-nf')).toBeHidden();
});

test('слова не из списка: подсказка объясняет ошибку и ставит aria-invalid', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#to-recv')).toBeEnabled({ timeout: 20_000 });
  await page.click('#to-recv');
  await page.waitForTimeout(1000);
  await page.evaluate(() => {
    const inputs = [...document.querySelectorAll('#slots input')];
    for (const input of inputs) {
      input.value = 'абракадабра';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });

  await expect(page.locator('#hint')).toHaveText('Проверь слова: одно или несколько не из списка.');
  await expect(page.locator('#hint')).toHaveClass(/bad/u);
  await expect(page.locator('#open')).toBeDisabled();
  await expect(page.locator('#slots input[aria-invalid="true"]')).toHaveCount(5);
});

test('доступные имена кнопок языка и ссылки релиза содержат видимый текст', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });
  await expect(page.locator('[data-lang-switch="ru"]')).toHaveAttribute('aria-label', /RU/u);
  await expect(page.locator('[data-lang-switch="en"]')).toHaveAttribute('aria-label', /EN/u);
  await expect(page.locator('a.ver')).toHaveAttribute('aria-label', VERSION_RE);

  await page.goto('/about.html');
  await expect(page.locator('[data-lang-switch="ru"]')).toHaveAttribute('aria-label', /RU/u);
  await expect(page.locator('a.ver')).toHaveAttribute('aria-label', VERSION_RE);
});

test('неизвестный адрес отдаёт HTML-страницу 404 со ссылкой на главную', async ({ page }) => {
  const response = await page.goto('/nope');
  expect(response?.status()).toBe(404);
  await expect(page.locator('h1')).toHaveText('Страница не найдена');
  await page.click('a.btn[href="/"]');
  await expect(page.locator('#v-home')).toBeVisible({ timeout: 20_000 });
});

test('офлайн: about.html открывается из кэша, неизвестный адрес — «Нужен интернет»', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, {
    timeout: 15_000,
  });

  await context.setOffline(true);
  try {
    await page.goto('/about.html');
    await expect(page.locator('#about-content h1')).toHaveText('Как это устроено');

    await page.goto('/nope');
    await expect(page.locator('h1')).toHaveText('Нужен интернет');
  } finally {
    await context.setOffline(false);
  }
});
