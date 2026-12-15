// SPDX-License-Identifier: AGPL-3.0-only

import { expect, test } from '@playwright/test';

const SECRET_TEXT = 'тестовый секрет 123';

/**
 * Заполняет пять слотов словами из утверждённого списка.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string[]} words
 */
async function fillWords(page, words) {
  await page.evaluate((wordList) => {
    const inputs = [...document.querySelectorAll('#slots input')];
    wordList.forEach((word, index) => {
      inputs[index].value = word;
      inputs[index].dispatchEvent(new Event('input', { bubbles: true }));
    });
  }, words);
}

test('429 показывает экран «Слишком много попыток» и возвращает к вводу слов', async ({
  page,
  request,
}) => {
  const list = await (await request.get('/words/ru.txt')).text();
  const words = list.split(/\r?\n/u).filter(Boolean).slice(0, 5);

  await page.route('**/api/v1/secrets/*/open', (route) =>
    route.fulfill({
      status: 429,
      headers: { 'Retry-After': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'rate_limited' }),
    }),
  );

  await page.goto('/');
  await expect(page.locator('#to-recv')).toBeEnabled({ timeout: 20_000 });
  await page.click('#to-recv');
  await page.waitForTimeout(1000);
  await fillWords(page, words);
  await expect(page.locator('#open')).toBeEnabled({ timeout: 10_000 });
  await page.click('#open');

  await expect(page.locator('#v-slow')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#cd')).toHaveText('1');
  await expect(page.locator('#again2')).toBeEnabled({ timeout: 5_000 });
  await page.click('#again2');
  await expect(page.locator('#v-recv')).toBeVisible();
});

test('после открытия получателем отправитель видит статус «Прочитано»', async ({
  page,
  browser,
}) => {
  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });
  await page.click('#to-send');
  await page.fill('#txt', SECRET_TEXT);
  await page.click('#seal');
  await expect(page.locator('#v-sealed')).toBeVisible({ timeout: 30_000 });
  const words = await page.locator('#words .w').allTextContents();

  const stored = await page.evaluate(() => localStorage.getItem('fivewords-active-v1'));
  expect(stored).not.toBeNull();
  const saved = JSON.parse(stored);
  expect(saved).not.toHaveProperty('words');
  expect(Object.keys(saved).sort()).toEqual(['address', 'expiresAt', 'serverOffsetMs', 'token']);

  const recipientContext = await browser.newContext();
  const recipient = await recipientContext.newPage();

  try {
    await recipient.goto('/');
    await expect(recipient.locator('#to-recv')).toBeEnabled({ timeout: 20_000 });
    await recipient.click('#to-recv');
    await recipient.waitForTimeout(1000);
    await fillWords(recipient, words);
    await expect(recipient.locator('#open')).toBeEnabled({ timeout: 10_000 });
    await recipient.click('#open');
    await expect(recipient.locator('#v-opened')).toBeVisible({ timeout: 30_000 });
    await expect(recipient.locator('#out')).toHaveText(SECRET_TEXT);

    await page.reload();
    await expect(page.locator('#last')).toBeVisible({ timeout: 20_000 });
    await page.click('#last');
    await expect(page.locator('#pill')).toHaveAttribute('data-s', 'read', { timeout: 15_000 });
  } finally {
    await recipientContext.close();
  }
});

test('экран «Не хватает памяти» показывается при нехватке памяти в воркере', async ({
  browser,
}) => {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();

  try {
    await page.route('**/js/crypto-worker.js', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: 'self.onmessage = (event) => self.postMessage({ id: event.data.id, type: "error", code: "memory" });',
      }),
    );

    await page.goto('/');
    await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });
    await page.click('#to-send');
    await page.fill('#txt', SECRET_TEXT);
    await page.click('#seal');

    await expect(page.locator('#v-memory')).toBeVisible({ timeout: 10_000 });
  } finally {
    await context.close();
  }
});

test('срок жизни переключается стрелками и имеет доступное имя', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });
  await expect(page.locator('#to-send')).toHaveAccessibleName('Отправить');
  await expect(page.locator('#to-recv')).toHaveAccessibleName('Получить');

  await page.click('#to-send');
  await expect(page.locator('#v-send')).toBeVisible();
  await expect(page.locator('#ttl')).toHaveAttribute('role', 'radiogroup');
  await page.locator('[data-ttl="24h"]').focus();
  await page.keyboard.press('ArrowRight');

  await expect(page.locator('[data-ttl="7d"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[data-ttl="7d"]')).toBeFocused();

  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('[data-ttl="24h"]')).toHaveAttribute('aria-checked', 'true');
});
