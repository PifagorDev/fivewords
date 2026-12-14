// SPDX-License-Identifier: AGPL-3.0-only

import { t, translate } from './i18n.js';
import { createSheet } from './sheet.js';

const ABOUT_URL = '/about.html';
const ABOUT_CONTENT_ID = 'about-content';

let controller = null;
let contentTemplate = null;
let contentPromise = null;

/**
 * Загружает содержимое about.html и готовит его для шторки.
 * Заголовок страницы и кнопка возврата не нужны: у шторки своя шапка.
 *
 * @returns {Promise<DocumentFragment>}
 */
async function loadAboutContent() {
  if (contentTemplate) return contentTemplate.content.cloneNode(true);

  if (!contentPromise) {
    contentPromise = fetch(ABOUT_URL, { credentials: 'same-origin' })
      .then((response) => {
        if (!response.ok) throw new Error('about_load_failed');
        return response.text();
      })
      .then((html) => {
        const documentFromPage = new DOMParser().parseFromString(html, 'text/html');
        const source = documentFromPage.getElementById(ABOUT_CONTENT_ID);
        if (!source) throw new Error('about_content_missing');

        const template = document.createElement('template');
        for (const node of source.children) {
          if (node.matches('[data-sheet-hide]')) continue;

          // В диалоге заголовок — h2, поэтому разделы становятся h3:
          // иначе подзаголовки были бы крупнее названия шторки.
          if (node.tagName === 'H2') {
            const heading = document.createElement('h3');
            if (node.dataset.i18n) heading.dataset.i18n = node.dataset.i18n;
            heading.textContent = node.textContent;
            template.content.append(heading);
          } else {
            template.content.append(node.cloneNode(true));
          }
        }

        contentTemplate = template;
        return template.content.cloneNode(true);
      })
      .catch((error) => {
        // Следующее открытие попробует снова.
        contentPromise = null;
        throw error;
      });
  }

  const content = await contentPromise;
  return content.cloneNode(true);
}

/**
 * @param {string} key - ключ локали.
 * @param {boolean} [withLink]
 * @returns {HTMLParagraphElement}
 */
function makeStatus(key, withLink = false) {
  const paragraph = document.createElement('p');
  paragraph.className = 'small';
  paragraph.dataset.i18n = key;
  paragraph.textContent = t(key);

  if (withLink) {
    paragraph.append(' ');
    const link = document.createElement('a');
    link.className = 'flink';
    link.href = ABOUT_URL;
    link.dataset.i18n = 'aboutSheet.openPage';
    link.textContent = t('aboutSheet.openPage');
    paragraph.append(link);
  }

  return paragraph;
}

function openAbout() {
  if (!controller) return;

  const body = document.querySelector('#about-sheet [data-sheet-content]');
  if (!body) return;

  controller.open();
  if (body.dataset.loaded === 'true') return;

  if (contentTemplate) {
    body.replaceChildren(contentTemplate.content.cloneNode(true));
    translate(body);
    body.dataset.loaded = 'true';
    body.removeAttribute('aria-busy');
    return;
  }

  body.setAttribute('aria-busy', 'true');
  body.replaceChildren(makeStatus('aboutSheet.loading'));

  void loadAboutContent()
    .then((content) => {
      if (!controller?.isOpen()) return;
      body.replaceChildren(content);
      translate(body);
      body.dataset.loaded = 'true';
    })
    .catch(() => {
      if (!controller?.isOpen()) return;
      body.replaceChildren(makeStatus('aboutSheet.error', true));
    })
    .finally(() => {
      body.removeAttribute('aria-busy');
    });
}

function prefetchAbout() {
  const run = () => {
    void loadAboutContent().catch(() => {});
  };

  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 2500 });
  } else {
    window.setTimeout(run, 1500);
  }
}

/**
 * Подключает ссылки «Как это устроено» к общей шторке.
 * Без JavaScript ссылки продолжают вести на about.html.
 *
 * @returns {{ open: () => void, close: () => void, isOpen: () => boolean, destroy: () => void }|null}
 */
export function initAboutSheet() {
  const sheet = document.getElementById('about-sheet');
  if (!sheet) return null;

  controller = createSheet(sheet, { background: document.querySelector('.app') });

  for (const trigger of document.querySelectorAll('[data-about]')) {
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-controls', sheet.id);
    trigger.addEventListener('click', (event) => {
      // Средний клик и сочетания клавиш должны открывать about.html как обычно.
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      event.preventDefault();
      openAbout();
    });
  }

  prefetchAbout();
  return controller;
}
