// SPDX-License-Identifier: AGPL-3.0-only

import { expect, test } from '@playwright/test';

import { DONATIONS } from '../../web/js/donate-data.js';

const SECRET_TEXT = 'тестовый секрет 123';

test('донат-шторка: шесть монет, QR, копирование и возврат фокуса', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });

  await expect(page.locator('.coffee')).toHaveCount(2);
  const trigger = page.locator('.foot [data-donate]');
  await trigger.click();

  const sheet = page.locator('#donate-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveAttribute('role', 'dialog');
  await expect(page.locator('#donate-title')).toHaveText('Угостить автора кофе');
  await expect(page.locator('#donate-tabs [role="tab"]')).toHaveCount(6);
  await expect(page.locator('#donate-tab-0')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#donate-address')).toHaveText(DONATIONS[0].address);
  await expect(page.locator('#donate-qr img')).toHaveAttribute('src', DONATIONS[0].qr);
  await expect(page.locator('#donate-network')).toContainText('TRON (TRC-20)');

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.click('#donate-copy');
  await expect(page.locator('#toast')).toHaveText('Адрес скопирован');
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(DONATIONS[0].address);

  await page.locator('#donate-tab-1').click();
  await expect(page.locator('#donate-address')).toHaveText(DONATIONS[1].address);
  await expect(page.locator('#donate-qr img')).toHaveAttribute('src', DONATIONS[1].qr);
  await expect(page.locator('#donate-network')).toContainText('Bitcoin');

  await page.locator('#donate-tab-1').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#donate-tab-2')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#donate-tab-2')).toBeFocused();
  await expect(page.locator('#donate-address')).toHaveText(DONATIONS[2].address);

  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();

  await expect(page.locator('.foot')).toContainText('PifagorDev');
  await expect(page.locator('.foot')).toContainText(String(new Date().getFullYear()));
  await expect(
    page.locator('.foot a.flink[href="https://github.com/PifagorDev/fivewords"]'),
  ).toHaveText('Репозиторий');
});

test('стрелки прокручивают ленту монет, не меняя выбранную', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });
  await page.locator('.foot [data-donate]').click();
  await expect(page.locator('#donate-sheet')).toBeVisible();

  const tabs = page.locator('#donate-tabs');
  const dimensions = await tabs.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    scrollLeft: element.scrollLeft,
  }));
  expect(dimensions.scrollWidth).toBeGreaterThan(dimensions.clientWidth);
  await expect(page.locator('[data-donate-prev]')).toBeDisabled();
  await expect(page.locator('[data-donate-next]')).toBeEnabled();

  await page.locator('[data-donate-next]').click();
  await expect
    .poll(() => tabs.evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(dimensions.scrollLeft);
  await expect(page.locator('[data-donate-prev]')).toBeEnabled();

  await page.locator('[data-donate-prev]').click();
  await expect.poll(() => tabs.evaluate((element) => element.scrollLeft)).toBe(0);
  await expect(page.locator('#donate-tab-0')).toHaveAttribute('aria-selected', 'true');
});

test('после запечатывания есть кнопка «Угостить автора кофе»', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });
  await page.click('#to-send');
  await page.fill('#txt', SECRET_TEXT);
  await page.click('#seal');
  await expect(page.locator('#v-sealed')).toBeVisible({ timeout: 30_000 });

  const coffee = page.locator('#v-sealed .coffee');
  await expect(coffee).toBeVisible();
  await coffee.click();
  await expect(page.locator('#donate-sheet')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#donate-sheet')).toBeHidden();
});
