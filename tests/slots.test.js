// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { planSlotInput, splitWords } from '../web/js/slots.js';

test('splitWords режет фразу по разделителям и нормализует слова', () => {
  assert.deepEqual(splitWords('  Слон, мост; ключ — дождь  '), ['слон', 'мост', 'ключ', 'дождь']);
  assert.deepEqual(splitWords('ёлка\nмаяк'), ['елка', 'маяк']);
  assert.deepEqual(splitWords(''), []);
});

test('planSlotInput раскладывает фразу из пяти слов (вставка без paste)', () => {
  const plan = planSlotInput('слон мост ключ дождь маяк');
  assert.equal(plan.current, 'слон');
  assert.deepEqual(plan.rest, ['мост', 'ключ', 'дождь', 'маяк']);
  assert.equal(plan.trailingSeparator, false);
});

test('planSlotInput ловит разделитель в конце для перехода к следующему слоту', () => {
  assert.deepEqual(planSlotInput('слон '), {
    current: 'слон',
    rest: [],
    trailingSeparator: true,
  });
  assert.equal(planSlotInput('слон,').trailingSeparator, true);
  assert.equal(planSlotInput('слон').trailingSeparator, false);
});

test('planSlotInput нормализует слово и пустое значение', () => {
  assert.deepEqual(planSlotInput(' Ёлка '), {
    current: 'елка',
    rest: [],
    trailingSeparator: true,
  });
  assert.deepEqual(planSlotInput('   '), {
    current: '',
    rest: [],
    trailingSeparator: false,
  });
});
