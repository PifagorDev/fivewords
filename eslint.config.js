// SPDX-License-Identifier: AGPL-3.0-only

import js from '@eslint/js';
import globals from 'globals';

export default [
  {
    // Стенд спайка и дизайн-пакет не входят в финальный код.
    ignores: [
      'node_modules/**',
      'design/**',
      'spike/**',
      'web/vendor/**',
      'deploy/**',
      'test-results/**',
      'playwright-report/**',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      // console допустим только в CLI-скриптах, см. блок для words/scripts ниже.
      'no-console': 'error',
      eqeqeq: ['error', 'always'],
      'no-var': 'error',
      'prefer-const': 'error',
    },
  },
  {
    // Браузерный код: window/document и worker-глобали.
    files: ['web/**/*.js'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.worker },
    },
  },
  {
    // В page.evaluate/addInitScript выполняются браузерные глобали.
    files: ['tests/e2e/**/*.js'],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },
  {
    // CLI-скрипты сборки и проверки печатают отчёт в консоль.
    files: ['words/scripts/**/*.mjs', 'scripts/**/*.mjs'],
    rules: { 'no-console': 'off' },
  },
];
