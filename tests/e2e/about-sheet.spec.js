// SPDX-License-Identifier: AGPL-3.0-only

import { expect, test } from '@playwright/test';

test('«Как это устроено» открывается шторкой, держит фокус и закрывается по Esc', async ({
  page,
}) => {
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

  const trigger = page.locator('.foot [data-about]');
  await trigger.click();

  const sheet = page.locator('#about-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveAttribute('role', 'dialog');
  await expect(sheet).toHaveAttribute('aria-modal', 'true');
  await expect(page.locator('#about-sheet-title')).toHaveText('Как это устроено');
  await expect(page.locator('#about-sheet .sh-body h3').first()).toHaveText('Записка');
  await expect(page.locator('#about-sheet .sh-body')).toContainText('Диалог');

  await expect(page.locator('body')).toHaveClass(/no-scroll/u);
  await expect(page.locator('main.app')).toHaveAttribute('inert', '');
  await expect(page.locator('main.app')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('#about-sheet .x')).toBeFocused();

  // В шторке крестик и прокручиваемое тело: Tab не выводит фокус в фон.
  await page.keyboard.press('Tab');
  await expect(page.locator('#about-sheet .sh-body')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#about-sheet .x')).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(page.locator('body')).not.toHaveClass(/no-scroll/u);
  await expect(page.locator('main.app')).not.toHaveAttribute('inert', '');
  await expect(page.locator('main.app')).not.toHaveAttribute('aria-hidden', 'true');
  await expect(trigger).toBeFocused();

  expect(await page.evaluate(() => window.__csp)).toEqual([]);
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
});

test('«Почему?» на экране неподдерживаемого устройства открывает ту же шторку', async ({
  page,
}) => {
  await page.route('**/assets/tiny.wasm', (route) => route.abort());
  await page.goto('/');

  await expect(page.locator('#v-unsupported')).toBeVisible({ timeout: 10_000 });
  const trigger = page.locator('#v-unsupported [data-about]');
  await trigger.click();

  await expect(page.locator('#about-sheet')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#about-sheet')).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('about.html остаётся доступной напрямую', async ({ page }) => {
  await page.goto('/about.html');

  await expect(page.locator('h1')).toHaveText('Как это устроено');
  await expect(page.locator('#about-content')).toBeVisible();
});
