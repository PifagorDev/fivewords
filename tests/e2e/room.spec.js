// SPDX-License-Identifier: AGPL-3.0-only

import { expect, test } from '@playwright/test';

const ROOM_SESSION_KEY = 'fivewords-room-v1';
const ROOM_BASE_FIELDS = ['address', 'expiresAt', 'role', 'token'];
const ROOM_SESSION_FIELDS = ['address', 'expiresAt', 'key', 'role', 'token'];
const ROOM_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/u;

/**
 * Ждёт окончания проверки устройства: до неё кнопки входа отключены.
 *
 * @param {import('@playwright/test').Page} page
 */
async function waitReady(page) {
  await expect(page.locator('#to-recv')).toBeEnabled({ timeout: 20_000 });
}

/**
 * Переключает главную на режим «Диалог».
 *
 * @param {import('@playwright/test').Page} page
 */
async function openDialogueHome(page) {
  await waitReady(page);
  await page.click('[data-mode-btn="room"]');
  await expect(page.locator('#home-room')).toBeVisible();
}

/**
 * Создаёт комнату и возвращает пять слов приглашения.
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string[]>}
 */
async function createRoom(page) {
  await openDialogueHome(page);
  await page.click('#room-new');
  await expect(page.locator('#v-wait')).toHaveAttribute('data-art', 'room');
  await expect(page.locator('#v-wait .wait-svg--room')).toBeVisible();
  await expect(page.locator('#v-wait .wait-svg--note')).toBeHidden();
  await expect(page.locator('#v-room-words')).toBeVisible({ timeout: 30_000 });
  const words = await page.locator('#rwords .w').allTextContents();
  expect(words).toHaveLength(5);
  return words;
}

/**
 * Заполняет пять слотов входа в комнату словами.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string[]} words
 */
async function fillJoinSlots(page, words) {
  await page.evaluate((wordList) => {
    const inputs = [...document.querySelectorAll('#rslots input')];
    wordList.forEach((word, index) => {
      inputs[index].value = word;
      inputs[index].dispatchEvent(new Event('input', { bubbles: true }));
    });
  }, words);
}

/**
 * Открывает экран входа в комнату по словам.
 *
 * @param {import('@playwright/test').Page} page
 */
async function openJoinScreen(page) {
  await openDialogueHome(page);
  await page.click('#room-join');
  await expect(page.locator('#v-room-join')).toBeVisible();
}

/**
 * Входит в комнату по пяти словам.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string[]} words
 */
async function joinRoom(page, words) {
  await openJoinScreen(page);
  await fillJoinSlots(page, words);
  await expect(page.locator('#rjoin-btn')).toBeEnabled({ timeout: 10_000 });
  await page.click('#rjoin-btn');
  await expect(page.locator('#v-wait')).toHaveAttribute('data-art', 'room');
  await expect(page.locator('#v-wait .wait-svg--room')).toBeVisible();
  await expect(page.locator('#v-room')).toBeVisible({ timeout: 30_000 });
}

/**
 * Перехватывает вызовы Vibration API: вибрация не видна в DOM, поэтому
 * паттерны записываются в `window.__vibes` до загрузки страницы.
 *
 * @param {import('@playwright/test').BrowserContext} context
 */
async function spyVibrate(context) {
  await context.addInitScript(() => {
    window.__vibes = [];
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value(pattern) {
        window.__vibes.push(pattern);
        return true;
      },
    });
  });
}

/**
 * Высота окна комнаты: сцена фиксированной высоты, поэтому окно не должно
 * «прыгать» при смене состояний (ввод → отправка → прочитано → ожидание).
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<number>}
 */
async function roomViewHeight(page) {
  const box = await page.locator('#v-room').boundingBox();
  return Math.round(box?.height ?? -1);
}

/**
 * Запоминает последовательность статусов исходящего сообщения.
 *
 * @param {import('@playwright/test').Page} page
 */
async function watchStatus(page) {
  await page.evaluate(() => {
    window.__roomStatuses = [];
    const status = document.getElementById('r-status');
    new MutationObserver(() => window.__roomStatuses.push(status.dataset.s)).observe(status, {
      attributes: true,
      attributeFilter: ['data-s'],
    });
  });
}

/**
 * Проверяет, что статусы прошли «Доставлено → Прочитано» в правильном порядке.
 *
 * @param {import('@playwright/test').Page} page
 */
async function expectStatuses(page) {
  const statuses = await page.evaluate(() => window.__roomStatuses ?? []);
  expect(statuses).toContain('delivered');
  expect(statuses).toContain('read');
  expect(statuses.indexOf('delivered')).toBeLessThan(statuses.indexOf('read'));
}

/**
 * Запоминает тексты отсчёта «Исчезнет через N с», когда строка появляется:
 * так проверка не зависит от того, сколько секунд длится окно под нагрузкой.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} boxId
 * @param {string} textId
 */
async function watchExpire(page, boxId, textId) {
  await page.evaluate(
    ({ box, text }) => {
      window.__expireSeen = [];
      const boxEl = document.getElementById(box);
      const textEl = document.getElementById(text);
      const remember = () => {
        if (!boxEl.hidden && boxEl.classList.contains('on') && textEl.textContent) {
          window.__expireSeen.push(textEl.textContent);
        }
      };
      new MutationObserver(remember).observe(boxEl, {
        attributes: true,
        attributeFilter: ['hidden', 'class'],
      });
    },
    { box: boxId, text: textId },
  );
}

/**
 * Ждёт, что наблюдатель увидел строку отсчёта, и сверяет её текст.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} fragment
 */
async function expectExpireSeen(page, fragment) {
  await page.waitForFunction(() => (window.__expireSeen ?? []).length > 0, null, {
    timeout: 15_000,
  });
  const seen = await page.evaluate(() => window.__expireSeen);
  expect(seen.some((text) => text.includes(fragment))).toBe(true);
}

/**
 * Собирает нарушения CSP, ошибки консоли и внешние запросы со страницы.
 *
 * @param {import('@playwright/test').Page} page
 * @returns {{ csp: string[], errors: string[], external: string[], requests: object[] }}
 */
function watchPage(page) {
  const log = { csp: [], errors: [], external: [], requests: [] };

  page.on('console', (message) => {
    if (message.type() === 'error') log.errors.push(message.text());
  });
  page.on('pageerror', (error) => log.errors.push(error.message));
  page.on('request', (request) => {
    const url = new URL(request.url());
    const pageUrl = page.url();
    const origin = pageUrl.startsWith('http') ? new URL(pageUrl).origin : null;
    if (url.protocol.startsWith('http') && origin && url.origin !== origin) {
      log.external.push(request.url());
    }
    log.requests.push({
      url: request.url(),
      method: request.method(),
      postData: request.postData() ?? '',
    });
  });

  return log;
}

/**
 * Ставит наблюдатель нарушений CSP до загрузки скриптов страницы.
 *
 * @param {import('@playwright/test').Page} page
 */
async function watchCsp(page) {
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__csp.push(`${event.violatedDirective}:${event.blockedURI}`);
    });
  });
}

/**
 * Проверяет, что в видимом тексте нет кириллицы.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} [selector]
 */
async function expectNoCyrillic(page, selector = 'body') {
  const hasCyrillic = await page.evaluate(
    (root) => /\p{Script=Cyrillic}/u.test(document.querySelector(root)?.innerText ?? ''),
    selector,
  );
  expect(hasCyrillic, `Кириллица осталась в ${selector}`).toBe(false);
}

test('диалог по очереди: статусы, код, исчезновение сообщений и присутствие', async ({
  page,
  browser,
}) => {
  const creator = page;
  await spyVibrate(creator.context());
  await creator.goto('/');
  const words = await createRoom(creator);
  await expect(creator.locator('#v-room-words h1')).toHaveText('Слова комнаты');
  await expect(creator.locator('#r-words-pill')).toContainText('Ждём собеседника');

  const guestContext = await browser.newContext({ locale: 'ru-RU' });
  await spyVibrate(guestContext);
  const guest = await guestContext.newPage();
  try {
    // Задерживаем получение блоба, чтобы long-poll создателя успел получить
    // событие «Доставлено» до подтверждения прочтения.
    await guest.route('**/api/v1/rooms/*/fetch', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      await route.continue();
    });
    await guest.goto('/');
    await joinRoom(guest, words);

    // Создатель получает событие входа: собеседник онлайн, ход его.
    await expect(creator.locator('#v-room')).toBeVisible({ timeout: 15_000 });
    await expect(creator.locator('#r-presence')).toHaveAttribute('data-p', 'online');
    await expect(creator.locator('#r-presence')).toContainText('Собеседник в комнате');
    await expect(creator.locator('#r-compose')).toBeVisible();
    await expect(creator.locator('#r-wait')).toBeHidden();
    await expect(creator.locator('#r-msg-in')).toBeHidden();
    await expect(creator.locator('#r-msg-out')).toBeHidden();
    await expect(creator.locator('#r-ghost')).toBeVisible();
    await expect(creator.locator('#r-ghost')).toContainText('Здесь появится сообщение');

    // Сцена комнаты фиксированной высоты: окно не «прыгает» при смене состояний.
    const heightTurn = await roomViewHeight(creator);
    expect(heightTurn).toBeGreaterThan(0);

    // Задерживаем fetch и у создателя: гость должен увидеть «Доставлено»
    // на своём исходящем сообщении, пока его long-poll переподключён.
    await creator.route('**/api/v1/rooms/*/fetch', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      await route.continue();
    });
    await watchStatus(creator);
    await watchExpire(creator, 'r-out-expire', 'r-out-expire-text');
    const guestVibesBefore = await guest.evaluate(() => window.__vibes.length);
    await creator.fill('#r-txt', 'привет из комнаты');
    await creator.click('#r-send');
    await expect(creator.locator('#r-msg-out')).toBeVisible();
    await expect(creator.locator('#r-msg-out .msg-label')).toHaveText('Ты');
    await expect(creator.locator('#r-out-text')).toHaveText('привет из комнаты');
    await expect(creator.locator('#r-ghost')).toBeHidden();
    // Иллюстрация ожидания сразу занимает док действия, пока видна исходящая карточка.
    await expect(creator.locator('#r-wait')).toBeVisible();
    await expect(creator.locator('#r-wait .wait-svg--dev')).toBeVisible();
    expect(await roomViewHeight(creator)).toBe(heightTurn);

    // Собеседник видит входящее и получает ход.
    await expect(guest.locator('#r-msg-in')).toBeVisible({ timeout: 15_000 });
    await expect(guest.locator('#r-msg-in .msg-label')).toHaveText('Собеседник');
    await expect(guest.locator('#r-in-text')).toHaveText('привет из комнаты');
    await expect(guest.locator('#r-in-copy')).toBeHidden();
    await expect(guest.locator('#r-compose')).toBeVisible();
    await expect(guest.locator('#r-wait')).toBeHidden();
    await expect(guest.locator('#r-ghost')).toBeHidden();
    expect(await roomViewHeight(guest)).toBe(heightTurn);

    // Входящее сообщение в комнате — короткая вибрация, как щелчок замка.
    await expect
      .poll(() => guest.evaluate(() => window.__vibes.length), { timeout: 5_000 })
      .toBeGreaterThan(guestVibesBefore);
    expect(await guest.evaluate(() => window.__vibes.at(-1))).toBe(12);

    // «Отправлено → Доставлено → Прочитано», затем обратный отсчёт и исчезновение.
    await expectExpireSeen(creator, 'Исчезнет через');
    await expect(creator.locator('#r-msg-out')).toBeHidden({ timeout: 15_000 });
    await expectStatuses(creator);
    await expect(creator.locator('#r-out-expire')).toBeHidden();
    await expect(creator.locator('#r-wait')).toBeVisible();
    await expect(creator.locator('#r-compose')).toBeHidden();
    await expect(creator.locator('#r-ghost')).toBeVisible();
    // Ожидание — айтишник в стиле иллюстраций ожидания и мигающая подпись.
    await expect(creator.locator('#r-wait .wait-svg--dev')).toBeVisible();
    const waitArt = await creator.locator('#r-wait .wait-art').boundingBox();
    expect(Math.round(waitArt?.height ?? -1)).toBe(164);
    await expect(creator.locator('#r-wait .room-wait-text')).toContainText(
      'Ждём сообщение собеседника',
    );
    await expect(creator.locator('#r-wait .wait-dots')).toHaveCount(0);
    expect(await roomViewHeight(creator)).toBe(heightTurn);
    const creatorVibesBefore = await creator.evaluate(() => window.__vibes.length);

    // Ответ кодом: переключатель «Текст | Код» и копирование одной кнопкой.
    await watchStatus(guest);
    await watchExpire(guest, 'r-out-expire', 'r-out-expire-text');
    await expect(guest.locator('#r-kind')).toHaveAttribute('data-kind', 'text');
    await guest.click('[data-kind-btn="code"]');
    await expect(guest.locator('[data-kind-btn="code"]')).toHaveAttribute('aria-checked', 'true');
    await expect(guest.locator('#r-kind-hint')).toContainText('моноширинный шрифт');
    const codeText = 'const answer = 42;\nconsole.log(answer);';
    await guest.fill('#r-txt', codeText);
    await guest.click('#r-send');
    await expect(guest.locator('#r-msg-out')).toBeVisible();
    await expect(guest.locator('#r-out-text')).toHaveClass(/code/u);
    await expect(guest.locator('#r-out-copy')).toBeVisible();
    await expect(guest.locator('#r-msg-out .msg-label')).toHaveText('Ты');

    await expect(creator.locator('#r-msg-in')).toBeVisible({ timeout: 15_000 });
    await expect(creator.locator('#r-in-text')).toHaveText(codeText);
    await expect(creator.locator('#r-in-text')).toHaveClass(/code/u);
    await expect(creator.locator('#r-in-copy')).toBeVisible();
    await expect(creator.locator('#r-in-copy')).toHaveAttribute('aria-label', 'Скопировать код');
    await expect
      .poll(() => creator.evaluate(() => window.__vibes.length), { timeout: 5_000 })
      .toBeGreaterThan(creatorVibesBefore);
    expect(await creator.evaluate(() => window.__vibes.at(-1))).toBe(12);
    await expectExpireSeen(guest, 'Исчезнет через');
    await expect(guest.locator('#r-msg-out')).toBeHidden({ timeout: 15_000 });
    await expectStatuses(guest);
    await expect(guest.locator('#r-wait')).toBeVisible();
    await expect(guest.locator('#r-wait .wait-svg--dev')).toBeVisible();
    await expect(guest.locator('#r-ghost')).toBeVisible();
    expect(await roomViewHeight(guest)).toBe(heightTurn);

    // Начало ответа запускает обратный отсчёт; отправка убирает входящее сразу.
    await expect(creator.locator('#r-compose')).toBeVisible();
    const guestVibesBefore2 = await guest.evaluate(() => window.__vibes.length);
    await creator.fill('#r-txt', 'спасибо, получил');
    await expect(creator.locator('#r-in-expire')).toBeVisible();
    await expect(creator.locator('#r-in-expire')).toContainText('Исчезнет через');
    await creator.click('#r-send');
    await expect(creator.locator('#r-msg-in')).toBeHidden({ timeout: 5_000 });
    await expect(guest.locator('#r-msg-in')).toBeVisible({ timeout: 15_000 });
    await expect(guest.locator('#r-in-text')).toHaveText('спасибо, получил');
    await expect(guest.locator('#r-in-text')).not.toHaveClass(/code/u);
    await expect(guest.locator('#r-in-copy')).toBeHidden();
    await expect(guest.locator('#r-compose')).toBeVisible();
    await expect
      .poll(() => guest.evaluate(() => window.__vibes.length), { timeout: 5_000 })
      .toBeGreaterThan(guestVibesBefore2);

    // Закрытие вкладки собеседника: присутствие гаснет, комната жива.
    await guestContext.close();
    await expect(creator.locator('#r-presence')).toHaveAttribute('data-p', 'offline', {
      timeout: 15_000,
    });
    await expect(creator.locator('#r-presence')).toContainText('Собеседник отключился');
    await expect(creator.locator('#v-room')).toBeVisible();
  } finally {
    await guestContext.close().catch(() => {});
  }
});

test('длинное сообщение раскрывает слот, короткое остаётся компактным', async ({
  page,
  browser,
}) => {
  const creator = page;
  await creator.goto('/');
  const words = await createRoom(creator);

  const guestContext = await browser.newContext({ locale: 'ru-RU' });
  const guest = await guestContext.newPage();
  try {
    await guest.goto('/');
    await joinRoom(guest, words);
    await expect(creator.locator('#r-compose')).toBeVisible({ timeout: 15_000 });

    const slotHeight = async (target) =>
      Math.round((await target.locator('#v-room .room-scene').boundingBox())?.height ?? -1);

    // Пустой слот — компактная высота 158 px.
    await expect(creator.locator('#r-ghost')).toBeVisible();
    expect(await slotHeight(creator)).toBe(158);

    // Длинный текст: слот плавно раскрывается до 320 px, внутри — прокрутка.
    const longText = Array.from(
      { length: 24 },
      (_, i) => `строка ${i + 1} длинного сообщения`,
    ).join('\n');
    await creator.fill('#r-txt', longText);
    await creator.click('#r-send');
    await expect(creator.locator('#r-msg-out')).toBeVisible();
    await expect(creator.locator('#r-msg-out')).toHaveClass(/scrolls/u);
    await expect.poll(async () => slotHeight(creator)).toBe(320);
    const scrollState = await creator.evaluate(() => {
      const scroll = document.querySelector('#r-msg-out .msg-scroll');
      return { scrollHeight: scroll.scrollHeight, clientHeight: scroll.clientHeight };
    });
    expect(scrollState.scrollHeight).toBeGreaterThan(scrollState.clientHeight);

    // «Развернуть»: карточка занимает всю сцену, док скрыт, высота окна та же.
    const expandBtn = creator.locator('#r-msg-out .msg-expand');
    await expect(expandBtn).toBeVisible();
    await expect(expandBtn).toHaveAttribute('aria-expanded', 'false');
    const longHeight = await roomViewHeight(creator);
    await expandBtn.click();
    await expect(expandBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(creator.locator('#v-room .room-scene')).toHaveClass(/expanded/u);
    await expect.poll(async () => slotHeight(creator)).toBe(682);
    await expect(creator.locator('#r-wait')).toBeHidden();
    expect(await roomViewHeight(creator)).toBe(longHeight);
    await expandBtn.click();
    await expect(expandBtn).toHaveAttribute('aria-expanded', 'false');
    await expect.poll(async () => slotHeight(creator)).toBe(320);
    await expect(creator.locator('#r-wait')).toBeVisible();

    // Собеседник получает длинное входящее — слот раскрыт и у него.
    await expect(guest.locator('#r-msg-in')).toBeVisible({ timeout: 15_000 });
    await expect(guest.locator('#r-msg-in')).toHaveClass(/scrolls/u);
    await expect(guest.locator('#r-msg-in .msg-expand')).toBeVisible();
    await expect.poll(async () => slotHeight(guest)).toBe(320);

    // Короткий ответ: у гостя слот сворачивается, у создателя своя карточка уступает входящей.
    await guest.fill('#r-txt', 'ок');
    await guest.click('#r-send');
    await expect(guest.locator('#r-msg-out')).toBeVisible();
    await expect(guest.locator('#r-msg-out')).not.toHaveClass(/scrolls/u);
    await expect(guest.locator('#r-msg-out .msg-expand')).toBeHidden();
    await expect.poll(async () => slotHeight(guest)).toBe(158);

    await expect(creator.locator('#r-msg-in')).toBeVisible({ timeout: 15_000 });
    await expect(creator.locator('#r-in-text')).toHaveText('ок');
    await expect(creator.locator('#r-msg-out')).toBeHidden({ timeout: 5_000 });
    await expect.poll(async () => slotHeight(creator)).toBe(158);
    await expect(creator.locator('#r-ghost')).toBeHidden();
  } finally {
    await guestContext.close().catch(() => {});
  }
});

test('комната помнится на устройстве: возврат без слов и «Забыть комнату»', async ({
  page,
  browser,
}) => {
  const creator = page;
  await creator.goto('/');

  // Приглашение: у создателя в localStorage только сессия без ключа и без слов.
  const words = await createRoom(creator);
  let stored = await creator.evaluate((key) => localStorage.getItem(key), ROOM_SESSION_KEY);
  let session = JSON.parse(stored);
  expect(Object.keys(session).sort()).toEqual(ROOM_BASE_FIELDS);
  expect(session.role).toBe('creator');
  for (const word of words) expect(stored).not.toContain(word);

  // «На главную» с экрана слов закрывает пустое приглашение и стирает сессию.
  await creator.click('#rwords-home');
  await expect(creator.locator('#v-home')).toBeVisible();
  expect(await creator.evaluate((key) => localStorage.getItem(key), ROOM_SESSION_KEY)).toBeNull();
  await creator.click('[data-mode-btn="room"]');
  await expect(creator.locator('#room-restore')).toBeHidden();
  await expect(creator.locator('#room-forget')).toBeHidden();

  // Перезагрузка создателя, пока гость не вошёл: приглашение не возобновить,
  // ссылка возврата не показывается, сессия без ключа очищается.
  await createRoom(creator);
  await creator.reload();
  await waitReady(creator);
  await expect(creator.locator('#home-notes h1')).toHaveText('Передай секрет пятью словами');
  await creator.click('[data-mode-btn="room"]');
  await expect(creator.locator('#home-room')).toBeVisible();
  await expect(creator.locator('#room-restore')).toBeHidden();
  expect(await creator.evaluate((key) => localStorage.getItem(key), ROOM_SESSION_KEY)).toBeNull();

  // Новая комната: после входа гостя у обоих появляется ключ комнаты.
  const roomWords = await createRoom(creator);

  const guestContext = await browser.newContext({ locale: 'ru-RU' });
  let guest = await guestContext.newPage();
  try {
    await guest.goto('/');
    await joinRoom(guest, roomWords);
    await expect(creator.locator('#v-room')).toBeVisible({ timeout: 15_000 });
    await expect(creator.locator('#r-compose')).toBeVisible();

    for (const actor of [creator, guest]) {
      stored = await actor.evaluate((key) => localStorage.getItem(key), ROOM_SESSION_KEY);
      session = JSON.parse(stored);
      expect(Object.keys(session).sort()).toEqual(ROOM_SESSION_FIELDS);
      expect(session.key).toMatch(ROOM_KEY_PATTERN);
      for (const word of roomWords) expect(stored).not.toContain(word);
    }

    // Гость перезагружает страницу: «Вернуться в комнату» ведёт сразу в комнату,
    // без экрана слов; переписка продолжается (ключ импортирован в воркер).
    await guest.reload();
    await waitReady(guest);
    await expect(guest.locator('#home-notes h1')).toHaveText('Передай секрет пятью словами');
    await guest.click('[data-mode-btn="room"]');
    await expect(guest.locator('#room-restore')).toBeVisible();
    await expect(guest.locator('#room-forget')).toBeVisible();
    await guest.click('#room-restore');
    await expect(guest.locator('#v-room')).toBeVisible({ timeout: 15_000 });
    await expect(guest.locator('#v-room-join')).toBeHidden();

    await expect(creator.locator('#r-presence')).toHaveAttribute('data-p', 'online', {
      timeout: 15_000,
    });
    await expect(guest.locator('#r-compose')).toBeHidden();
    await creator.fill('#r-txt', 'после перезагрузки');
    await creator.click('#r-send');
    await expect(guest.locator('#r-in-text')).toHaveText('после перезагрузки', {
      timeout: 15_000,
    });
    await expect(guest.locator('#r-compose')).toBeVisible();
    await guest.fill('#r-txt', 'ответ после возврата');
    await guest.click('#r-send');
    await expect(creator.locator('#r-in-text')).toHaveText('ответ после возврата', {
      timeout: 15_000,
    });

    // Собеседник закрыл вкладку: создатель видит ожидание и отправляет
    // сообщение, а при возврате гостя оно не теряется.
    await guest.close();
    await expect(creator.locator('#r-presence')).toHaveAttribute('data-p', 'offline', {
      timeout: 15_000,
    });
    await creator.fill('#r-txt', 'пока тебя не было');
    await creator.click('#r-send');
    await expect(creator.locator('#r-msg-out')).toBeVisible();
    await expect(creator.locator('#r-wait')).toBeVisible();
    await expect(creator.locator('#r-wait .room-wait-text')).toContainText(
      'Ждём сообщение собеседника',
    );

    guest = await guestContext.newPage();
    await guest.goto('/');
    await waitReady(guest);
    await guest.click('[data-mode-btn="room"]');
    await expect(guest.locator('#room-restore')).toBeVisible();
    await guest.click('#room-restore');
    await expect(guest.locator('#v-room')).toBeVisible({ timeout: 15_000 });
    await expect(guest.locator('#r-msg-in')).toBeVisible({ timeout: 15_000 });
    await expect(guest.locator('#r-in-text')).toHaveText('пока тебя не было');
    await expect(guest.locator('#r-compose')).toBeVisible();
    await guest.fill('#r-txt', 'наконец-то');
    await guest.click('#r-send');
    await expect(creator.locator('#r-in-text')).toHaveText('наконец-то', { timeout: 15_000 });

    // Создатель тоже перезагружается и возвращается без слов; входящее от
    // гостя после возврата расшифровывается сохранённым ключом.
    await creator.reload();
    await waitReady(creator);
    await creator.click('[data-mode-btn="room"]');
    await expect(creator.locator('#room-restore')).toBeVisible();
    await creator.click('#room-restore');
    await expect(creator.locator('#v-room')).toBeVisible({ timeout: 15_000 });
    await expect(creator.locator('#v-room-join')).toBeHidden();
    await expect(creator.locator('#r-compose')).toBeVisible({ timeout: 15_000 });
    await creator.fill('#r-txt', 'снова на связи');
    await creator.click('#r-send');
    await expect(guest.locator('#r-in-text')).toHaveText('снова на связи', { timeout: 15_000 });
    await expect(guest.locator('#r-compose')).toBeVisible();
    await guest.fill('#r-txt', 'вижу тебя');
    await guest.click('#r-send');
    await expect(creator.locator('#r-in-text')).toHaveText('вижу тебя', { timeout: 15_000 });

    // «Забыть комнату» стирает сессию и ключ на устройстве.
    await guest.reload();
    await waitReady(guest);
    await guest.click('[data-mode-btn="room"]');
    await expect(guest.locator('#room-restore')).toBeVisible();
    await expect(guest.locator('#room-forget')).toBeVisible();
    await guest.click('#room-forget');
    await expect(guest.locator('#room-restore')).toBeHidden();
    await expect(guest.locator('#room-forget')).toBeHidden();
    expect(await guest.evaluate((key) => localStorage.getItem(key), ROOM_SESSION_KEY)).toBeNull();
    await expect(guest.locator('#toast')).toContainText('Комната забыта на этом устройстве');
  } finally {
    await guestContext.close();
  }
});

test('комнату закрывает любой участник: второе нажатие и «Комната закрыта» у обоих', async ({
  page,
  browser,
}) => {
  const creator = page;
  await creator.goto('/');
  const words = await createRoom(creator);

  const guestContext = await browser.newContext({ locale: 'ru-RU' });
  const guest = await guestContext.newPage();
  try {
    await guest.goto('/');
    await joinRoom(guest, words);
    await expect(creator.locator('#v-room')).toBeVisible({ timeout: 15_000 });
    await expect(creator.locator('#r-compose')).toBeVisible();

    // Первое нажатие только взводит подтверждение, комната ещё жива.
    await guest.click('#r-close');
    await expect(guest.locator('#r-close')).toHaveText('Закрыть? Нажми ещё раз');
    await expect(guest.locator('#v-room')).toBeVisible();
    await expect(creator.locator('#v-room')).toBeVisible();

    // Второе нажатие закрывает комнату у обоих.
    await guest.click('#r-close');
    await expect(guest.locator('#v-room-closed')).toBeVisible({ timeout: 10_000 });
    await expect(guest.locator('#v-room-closed h1')).toHaveText('Комната закрыта');
    await expect(creator.locator('#v-room-closed')).toBeVisible({ timeout: 15_000 });
    await expect(creator.locator('#v-room-closed h1')).toHaveText('Комната закрыта');
    await expect(creator.locator('#v-room')).toBeHidden();

    // Сессия комнаты очищена, возврат больше не предлагается.
    for (const actor of [guest, creator]) {
      expect(await actor.evaluate((key) => localStorage.getItem(key), ROOM_SESSION_KEY)).toBeNull();
    }
    await guest.click('#rclosed-home');
    await expect(guest.locator('#v-home')).toBeVisible();
    await guest.click('[data-mode-btn="room"]');
    await expect(guest.locator('#room-restore')).toBeHidden();
  } finally {
    await guestContext.close();
  }
});

test('в сети нет открытого текста и слов; CSP и внешних запросов нет', async ({
  page,
  browser,
}) => {
  const plain = 'совершенно секретный текст 42';
  const code = 'password = "Xy9!z";';
  const creatorLog = watchPage(page);
  await watchCsp(page);
  await page.goto('/');

  const words = await createRoom(page);

  const guestContext = await browser.newContext({ locale: 'ru-RU' });
  const guest = await guestContext.newPage();
  const guestLog = watchPage(guest);
  await watchCsp(guest);
  try {
    await guest.goto('/');
    await joinRoom(guest, words);
    await expect(page.locator('#v-room')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#r-compose')).toBeVisible();

    await page.fill('#r-txt', plain);
    await page.click('#r-send');
    await expect(guest.locator('#r-in-text')).toHaveText(plain, { timeout: 15_000 });

    await guest.click('[data-kind-btn="code"]');
    await guest.fill('#r-txt', code);
    await guest.click('#r-send');
    await expect(page.locator('#r-in-text')).toHaveText(code, { timeout: 15_000 });

    // Сессия на устройстве: адрес, токен, роль, срок и ключ комнаты (у полной
    // комнаты); слов и текста нет.
    const sessionKeys = new Map();
    for (const actor of [guest, page]) {
      const stored = await actor.evaluate((key) => localStorage.getItem(key), ROOM_SESSION_KEY);
      const session = JSON.parse(stored);
      expect(Object.keys(session).sort()).toEqual(ROOM_SESSION_FIELDS);
      expect(session.key).toMatch(ROOM_KEY_PATTERN);
      sessionKeys.set(actor, session.key);
      for (const forbidden of [...words, plain, code]) {
        expect(stored).not.toContain(forbidden);
      }
    }

    // В сети — только шифртекст: ни текста, ни кода, ни слов, ни ключа комнаты.
    for (const actor of [guest, page]) {
      const log = actor === guest ? guestLog : creatorLog;
      expect(log.errors).toEqual([]);
      expect(log.external).toEqual([]);
      const csp = await actor.evaluate(() => window.__csp);
      expect(csp).toEqual([]);
      for (const request of log.requests) {
        const haystack = `${request.url}\n${request.postData}`;
        expect(haystack).not.toContain(plain);
        expect(haystack).not.toContain(code);
        expect(haystack).not.toContain(sessionKeys.get(actor));
        for (const word of words) expect(haystack).not.toContain(word);
      }
    }

    // Блоб в /send — ровно 4137 байт и без открытого текста внутри.
    const send = creatorLog.requests.find(
      (request) =>
        request.method === 'POST' &&
        request.url.includes('/rooms/') &&
        request.url.endsWith('/send'),
    );
    expect(send).toBeTruthy();
    const { blob } = JSON.parse(send.postData);
    const decoded = Buffer.from(blob, 'base64url');
    expect(decoded.length).toBe(4137);
    expect(decoded.toString('latin1')).not.toContain(plain);

    // Оболочка PWA: room-модули в кэше, API — нет.
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, {
      timeout: 15_000,
    });
    const cached = await page.evaluate(async () => {
      const cache = await caches.open('fivewords-shell-v37');
      const keys = await cache.keys();
      return keys.map((request) => new URL(request.url).pathname);
    });
    expect(cached).toContain('/js/room.js');
    expect(cached).toContain('/js/room-crypto.js');
    expect(cached.some((path) => path.startsWith('/api/'))).toBe(false);
  } finally {
    await guestContext.close();
  }
});

test('вторая вкладка ждёт комнату и подхватывает её после закрытия первой', async ({
  page,
  browser,
}) => {
  const creator = page;
  await creator.goto('/');
  const words = await createRoom(creator);

  const guestContext = await browser.newContext({ locale: 'ru-RU' });
  const guest = await guestContext.newPage();
  let second = null;
  try {
    await guest.goto('/');
    await joinRoom(guest, words);
    await expect(creator.locator('#v-room')).toBeVisible({ timeout: 15_000 });
    await expect(creator.locator('#r-compose')).toBeVisible();

    // Вторая вкладка того же браузера: роль уже ведёт первая вкладка, поэтому
    // «Вернуться в комнату» показывает экран «Комната открыта в другой вкладке».
    second = await creator.context().newPage();
    let waits = 0;
    second.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/wait')) waits += 1;
    });
    await second.goto('/');
    await openDialogueHome(second);
    await expect(second.locator('#room-restore')).toBeVisible({ timeout: 10_000 });
    await second.click('#room-restore');
    await expect(second.locator('#v-room-busy')).toBeVisible({ timeout: 10_000 });
    await expect(second.locator('#v-room-busy h1')).toHaveText('Комната открыта в другой вкладке');

    // Пока лидер открыт, вторая вкладка не шлёт wait: пинг-понга нет.
    await second.waitForTimeout(1500);
    expect(waits).toBe(0);

    // Закрытие вкладки-лидера освобождает блокировку: вторая подхватывает комнату.
    await creator.close();
    await expect(second.locator('#v-room')).toBeVisible({ timeout: 15_000 });
    await expect(second.locator('#r-compose')).toBeVisible({ timeout: 15_000 });

    // Переписка продолжается во второй вкладке.
    await second.fill('#r-txt', 'привет из второй вкладки');
    await expect(second.locator('#r-send')).toBeEnabled();
    await second.click('#r-send');
    await expect(guest.locator('#r-in-text')).toHaveText('привет из второй вкладки', {
      timeout: 15_000,
    });
    await expect(guest.locator('#r-compose')).toBeVisible();
    await guest.fill('#r-txt', 'ответ гостю');
    await guest.click('#r-send');
    await expect(second.locator('#r-in-text')).toHaveText('ответ гостю', { timeout: 15_000 });
  } finally {
    await second?.close().catch(() => {});
    await guestContext.close().catch(() => {});
  }
});

test.describe('английский интерфейс комнаты', () => {
  test.use({ locale: 'en-US' });

  test('диалог на английском: интерфейс без кириллицы, закрытие в EN', async ({
    page,
    browser,
  }) => {
    const creator = page;
    await creator.goto('/');
    const words = await createRoom(creator);
    for (const word of words) expect(word).toMatch(/^[a-z]{4,9}$/u);
    await expect(creator.locator('#room-new')).toHaveText('Start a dialogue');
    await expectNoCyrillic(creator, '#v-home');
    await expectNoCyrillic(creator, '#v-room-words');

    const guestContext = await browser.newContext({ locale: 'en-US' });
    const guest = await guestContext.newPage();
    try {
      // Задерживаем получение блоба, чтобы «Delivered» успело отрисоваться.
      await guest.route('**/api/v1/rooms/*/fetch', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 500));
        await route.continue();
      });
      await guest.goto('/');
      await openJoinScreen(guest);
      await expectNoCyrillic(guest, '#v-home');
      await expectNoCyrillic(guest, '#v-room-join');
      await fillJoinSlots(guest, words);
      await expect(guest.locator('#rjoin-btn')).toBeEnabled({ timeout: 10_000 });
      await guest.click('#rjoin-btn');
      await expect(guest.locator('#v-room')).toBeVisible({ timeout: 30_000 });

      await expect(creator.locator('#v-room')).toBeVisible({ timeout: 15_000 });
      await expect(creator.locator('#r-presence')).toContainText('The other person is here');
      await expect(creator.locator('#r-compose')).toBeVisible();

      await watchStatus(creator);
      await creator.fill('#r-txt', 'hello from the room');
      await creator.click('#r-send');
      await expect(guest.locator('#r-in-text')).toHaveText('hello from the room', {
        timeout: 15_000,
      });
      await expect(guest.locator('#r-msg-in .msg-label')).toHaveText('The other person');
      await expect(guest.locator('#r-compose')).toBeVisible();
      await expect(creator.locator('#r-out-expire')).toContainText('Disappears in');
      await expect(creator.locator('#r-msg-out')).toBeHidden({ timeout: 15_000 });
      await expectStatuses(creator);

      await guest.click('[data-kind-btn="code"]');
      await guest.fill('#r-txt', 'token = "abc"');
      await guest.click('#r-send');
      await expect(creator.locator('#r-in-text')).toHaveText('token = "abc"', {
        timeout: 15_000,
      });
      await expect(creator.locator('#r-in-copy')).toHaveAttribute('aria-label', 'Copy code');
      await expect(creator.locator('#r-in-copy')).toBeVisible();

      await expectNoCyrillic(creator, '#v-room');
      await expectNoCyrillic(creator);
      await expectNoCyrillic(guest, '#v-room');
      await expectNoCyrillic(guest);

      // Закрытие комнаты в английском интерфейсе.
      await expect(creator.locator('#r-compose')).toBeVisible();
      await creator.click('#r-close');
      await expect(creator.locator('#r-close')).toHaveText('Close? Tap again');
      await creator.click('#r-close');
      await expect(creator.locator('#v-room-closed')).toBeVisible({ timeout: 10_000 });
      await expect(creator.locator('#v-room-closed h1')).toHaveText('The room is closed');
      await expect(guest.locator('#v-room-closed')).toBeVisible({ timeout: 15_000 });
      await expect(guest.locator('#v-room-closed h1')).toHaveText('The room is closed');
      await expectNoCyrillic(creator, '#v-room-closed');
      await expectNoCyrillic(guest, '#v-room-closed');
    } finally {
      await guestContext.close();
    }
  });
});
