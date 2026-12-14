// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Проверяет фактические возможности браузера, а не User-Agent.
 * Крошечный WASM под строгим CSP отсекает Safari/iOS 15 и подобные.
 *
 * @returns {Promise<{ ok: true } | { ok: false, reason: string }>}
 */
export async function checkDevice() {
  const missing = [];
  if (typeof WebAssembly !== 'object') missing.push('wasm');
  if (typeof Worker !== 'function') missing.push('worker');
  if (typeof crypto?.getRandomValues !== 'function') missing.push('random');
  if (typeof TextEncoder !== 'function' || typeof TextDecoder !== 'function') missing.push('text');
  if (typeof fetch !== 'function') missing.push('fetch');
  if (!window.isSecureContext) missing.push('secure');

  if (missing.length > 0) return { ok: false, reason: missing[0] };

  try {
    const response = await fetch('/assets/tiny.wasm', { cache: 'no-store' });
    if (!response.ok) throw new Error('wasm_fetch');
    const module = await WebAssembly.compile(await response.arrayBuffer());
    if (!module) throw new Error('wasm_compile');
  } catch {
    return { ok: false, reason: 'wasm' };
  }

  return { ok: true };
}
