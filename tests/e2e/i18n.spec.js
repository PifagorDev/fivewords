// SPDX-License-Identifier: AGPL-3.0-only

import { expect, test } from '@playwright/test';

// Весь файл — англоязычный браузер: проверяем язык по умолчанию и переключение.
test.use({ locale: 'en-US' });

/**
 * Проверяет, что в видимом тексте нет кириллицы.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} selector
 */
async function expectNoCyrillic(page, selector = 'body') {
  const hasCyrillic = await page.evaluate(
    (root) => /\p{Script=Cyrillic}/u.test(document.querySelector(root)?.innerText ?? ''),
    selector,
  );
  expect(hasCyrillic, `Кириллица осталась в ${selector}`).toBe(false);
}

test('английский интерфейс по умолчанию при языке браузера en-US', async ({ page }) => {
  await page.goto('/');

  await expect(page.locator('#home-notes h1')).toHaveText('Send a secret in five words');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page).toHaveTitle('Five Words — a secret without a link');
  await expect(page.locator('[data-lang-switch="en"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-lang-switch="ru"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });
  await expectNoCyrillic(page);
});

test('английский интерфейс переведён полностью: нет кириллицы в тексте и подписях', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });

  const leftovers = await page.evaluate(() => {
    const cyrillic = /[\u0400-\u04FF]/u;
    const clone = document.body.cloneNode(true);
    for (const node of clone.querySelectorAll('noscript, script, style')) node.remove();

    const words = (clone.textContent ?? '').match(/[\u0400-\u04FF]+/gu) ?? [];
    const attributes = [];
    for (const element of document.querySelectorAll(
      '[aria-label], [placeholder], [title], [alt]',
    )) {
      if (element.matches('[data-lang-switch]')) continue;
      for (const name of ['aria-label', 'placeholder', 'title', 'alt']) {
        const value = element.getAttribute(name);
        if (value && cyrillic.test(value)) attributes.push(`${name}: ${value}`);
      }
    }

    const description = document.querySelector('meta[name="description"]')?.content ?? '';
    return {
      words: words.slice(0, 5),
      attributes: attributes.slice(0, 5),
      description,
    };
  });

  expect(leftovers.words).toEqual([]);
  expect(leftovers.attributes).toEqual([]);
  expect(leftovers.description).not.toMatch(/[\u0400-\u04FF]/u);

  await page.goto('/offline.html');
  await expect(page.locator('h1')).toHaveText("You're offline");
  await expectNoCyrillic(page);

  await page.goto('/about.html');
  await expect(page.locator('#about-content h1')).toHaveText('How it works');
  await expectNoCyrillic(page);
});

test('переключение на русский сохраняется после перезагрузки', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-lang-switch="ru"]');

  await expect(page.locator('#home-notes h1')).toHaveText('Передай секрет пятью словами');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');

  await page.reload();
  await expect(page.locator('#home-notes h1')).toHaveText('Передай секрет пятью словами');
  await expect(page.locator('[data-lang-switch="ru"]')).toHaveAttribute('aria-pressed', 'true');
});

test('смена языка не стирает введённый текст', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });

  await page.click('#to-send');
  await page.fill('#txt', 'hello secret');
  await page.click('[data-lang-switch="ru"]');

  await expect(page.locator('#v-send h1')).toHaveText('Что передать?');
  await expect(page.locator('#txt')).toHaveValue('hello secret');
});

test('страница about.html переводится и переключается', async ({ page }) => {
  await page.goto('/about.html');

  await expect(page.locator('#about-content h1')).toHaveText('How it works');
  await expect(page).toHaveTitle('How it works — Five Words');
  await expectNoCyrillic(page);
  await page.click('[data-lang-switch="ru"]');
  await expect(page.locator('#about-content h1')).toHaveText('Как это устроено');
});

test('страница 404 переведена на английский', async ({ page }) => {
  const response = await page.goto('/missing-page');
  expect(response?.status()).toBe(404);
  await expect(page.locator('h1')).toHaveText('Page not found');
  await expectNoCyrillic(page);
});

test('у about.html и offline.html есть своё meta description', async ({ page }) => {
  await page.goto('/about.html');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    'content',
    "How Five Words works: encryption in your browser, what the server stores and doesn't, and device support.",
  );
  await page.click('[data-lang-switch="ru"]');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    'content',
    /Как устроены «Пять слов»/u,
  );

  // Язык остался русским после переключения на about.html.
  await page.goto('/offline.html');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    'content',
    /Офлайн-страница «Пять слов»/u,
  );
});

test('шторка «Как это устроено» открывается на английском', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });

  await page.click('.foot [data-about]');
  await expect(page.locator('#about-sheet')).toBeVisible();
  await expect(page.locator('#about-sheet-title')).toHaveText('How it works');
  await expect(page.locator('#about-sheet [data-sheet-content] h3').first()).toHaveText('Note');
  await expect(page.locator('#about-sheet [data-sheet-content]')).toContainText('Dialogue');
  await expectNoCyrillic(page, '#about-sheet');
});

test('шторка донатов показывает английское предупреждение о сети', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });

  await page.click('.foot [data-donate]');
  await expect(page.locator('#donate-sheet')).toBeVisible();
  await expect(page.locator('#donate-title')).toHaveText('Buy the author a coffee');
  await expect(page.locator('#donate-network')).toContainText('Send only USDT');
  await expectNoCyrillic(page, '#donate-sheet');
});

test('английские слова создаются автоматически в EN-интерфейсе', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });
  await page.click('#to-send');

  await expect(page.locator('[data-word-lang]')).toHaveCount(0);
  await page.fill('#txt', 'english secret');
  await page.click('#seal');
  await expect(page.locator('#v-sealed')).toBeVisible({ timeout: 30_000 });

  const words = await page.locator('#words .w').allTextContents();
  expect(words).toHaveLength(5);
  for (const word of words) expect(word).toMatch(/^[a-z]{4,9}$/u);

  await page.goto('/');
  await expect(page.locator('#to-recv')).toBeEnabled({ timeout: 20_000 });
  await page.click('#to-recv');

  const inputs = page.locator('#slots input');
  for (let index = 0; index < words.length; index += 1) {
    await inputs.nth(index).fill(words[index]);
  }

  await expect(page.locator('#hint')).toHaveText('English words detected');
  await expect(page.locator('#open')).toBeEnabled({ timeout: 10_000 });
  await page.click('#open');
  await expect(page.locator('#v-opened')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#out')).toHaveText('english secret');
});

test('переключение интерфейса автоматически меняет язык слов', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#to-send')).toBeEnabled({ timeout: 20_000 });

  await page.click('[data-lang-switch="ru"]');
  await expect(page.locator('#home-notes h1')).toHaveText('Передай секрет пятью словами');
  await page.click('#to-send');

  await expect(page.locator('[data-word-lang]')).toHaveCount(0);
  await page.fill('#txt', 'russian words');
  await page.click('#seal');
  await expect(page.locator('#v-sealed')).toBeVisible({ timeout: 30_000 });

  const words = await page.locator('#words .w').allTextContents();
  expect(words).toHaveLength(5);
  for (const word of words) expect(word).toMatch(/^[а-я]{4,9}$/u);

  // Английский интерфейс получателя при русских словах.
  await page.click('[data-lang-switch="en"]');
  await expect(page.locator('#v-sealed h1')).toHaveText('Done. Pass these words on');

  await page.goto('/');
  await expect(page.locator('#home-notes h1')).toHaveText('Send a secret in five words');
  await expect(page.locator('#to-recv')).toBeEnabled({ timeout: 20_000 });
  await page.click('#to-recv');

  const inputs = page.locator('#slots input');
  for (let index = 0; index < words.length; index += 1) {
    await inputs.nth(index).fill(words[index]);
  }

  await expect(page.locator('#hint')).toHaveText('Russian words detected');
  await expect(page.locator('#open')).toBeEnabled({ timeout: 10_000 });
  await page.click('#open');
  await expect(page.locator('#v-opened')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#out')).toHaveText('russian words');
});

test('смешанные слова дают понятную ошибку, а не «Не найдено»', async ({ page, request }) => {
  const ru = (await (await request.get('/words/ru.txt')).text())
    .split(/\r?\n/u)
    .filter(Boolean)
    .slice(0, 2);
  const en = (await (await request.get('/words/en.txt')).text())
    .split(/\r?\n/u)
    .filter(Boolean)
    .slice(0, 3);
  const words = [...ru, ...en];

  await page.goto('/');
  await expect(page.locator('#to-recv')).toBeEnabled({ timeout: 20_000 });
  await page.click('#to-recv');

  const inputs = page.locator('#slots input');
  for (let index = 0; index < words.length; index += 1) {
    await inputs.nth(index).fill(words[index]);
  }

  await expect(page.locator('#hint')).toHaveText(
    'The words are in different languages. Stick to one list: Russian or English.',
  );
  await expect(page.locator('#open')).toBeDisabled();
});

test('PWA отдаёт оболочку и локали офлайн', async ({ page, context }) => {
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
    await page.reload();
    await expect(page.locator('#home-notes h1')).toHaveText('Send a secret in five words');

    await page.click('[data-lang-switch="ru"]');
    await expect(page.locator('#home-notes h1')).toHaveText('Передай секрет пятью словами');
  } finally {
    await context.setOffline(false);
  }
});
