// SPDX-License-Identifier: AGPL-3.0-only

import { expect, test } from '@playwright/test';

// Немецкий браузер: ни ru, ни en — интерфейс берёт язык экземпляра
// по умолчанию (APP_LANG из .env; в локальном и CI-окружении это ru).
test.use({ locale: 'de-DE' });

test('браузер с неподдерживаемым языком получает язык экземпляра по умолчанию', async ({
  page,
}) => {
  await page.goto('/');

  await expect(page.locator('html')).toHaveAttribute('data-default-lang', 'ru');
  await expect(page.locator('#home-notes h1')).toHaveText('Передай секрет пятью словами');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect(page.locator('[data-lang-switch="ru"]')).toHaveAttribute('aria-pressed', 'true');
});
