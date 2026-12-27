# Code style and Definition of Done

<img src="flags/en.svg" width="18" height="12" alt=""> **English** <img src="flags/ru.svg" width="18" height="12" alt=""> [Русский](CODE_STYLE.ru.md)

This document is mandatory for `server/`, `web/`, `words/`, `tests/`, `deploy/` and any future modules. The main principle: code should be readable without a spoken explanation, safe by default, and never embarrass us in an external review.

## 1. Language

- Identifiers, function, class, file and folder names are **English**.
- Comments and JSDoc descriptions are **Russian**.
- UI texts are Russian and English (bilingual v1, locales in `locales/`).
- Commit messages are English, Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`).
- Standard JSDoc tags (`@param`, `@returns`, `@throws`) are English, descriptions are Russian.
- Transliteration in identifiers is forbidden (`poluchitSekret` — no).
- For international review an English duplicate of public JSDoc/README is allowed; the main comment language of v1 is Russian.

## 2. Naming and structure

- `camelCase` for variables and functions; `PascalCase` for classes; `UPPER_SNAKE_CASE` for constants; `kebab-case` for files.
- API JSON is `camelCase` (`expiresAt`, `revokeHash`); DB is `snake_case` (`expires_at`, `revoke_hash`); env is `UPPER_SNAKE_CASE`.
- CSS classes and markup follow the design package, without renaming for taste.
- ES modules, named exports; one module — one responsibility.
- Cryptography, API, DB, UI and config are separate; logic and presentation are not mixed.
- Protocol constants, the `v1` version and Argon2id parameters live in one module, `web/js/protocol.js` (the server imports it too).
- No magic numbers: limits, timings and sizes are named constants.
- A new dependency only with a justification, a licence check and no duplicate of an existing one.
- No over-engineering: no frameworks, ORM or state manager until they are really needed.

## 3. Comments and JSDoc

- A comment explains **why**, an invariant or a non-obvious edge case — it does not retell the line.
- JSDoc is required for exported functions, complex objects and errors.
- Do not comment the obvious (`// increment i` — bad).
- Security invariants must be commented: `memzero`, constant-time comparison, no plaintext in logs, one-time reading.
- TODO only with a reason and a removal condition; there are no permanent TODOs.
- An outdated comment is worse than none: when the code changes, the comment is updated or deleted.

Example:

```js
// Bad: retelling the code.
i++; // increment i

// Good: explaining the invariant.
// The salt is fixed: the recipient only knows the words, so the protection is the cost of Argon2id.
```

## 4. Errors, logs, secrets

- Internal error details are never returned to the client; the reason is not revealed to the recipient.
- Logs carry no IPs, addresses, request bodies, words, keys, text or password hashes.
- Secrets live only in the local `.env` or with the user; never in code, tests, fixtures, comments, screenshots or commit messages.
- `console.log` is for temporary debugging only; it does not exist in production paths.
- Do not log a stack trace if it may contain secrets.
- Handle errors at module boundaries; do not swallow exceptions silently.

## 5. Async and resources

- `async/await`, no dangling promises; errors are handled.
- Heavy cryptography runs in a Worker; the interface never freezes.
- Connections and timers are closed; timeouts and `AbortController` when needed.
- Do not block the event loop with synchronous operations on large data.

## 6. Tests and checks

- Node test runner for unit/integration; Playwright for E2E and design.
- Critical tests: crypto roundtrip, 4137-byte blob, 7776-word list, API, DB, CSP, no third-party requests.
- Before a commit: `npm run lint`, `npm run format:check`, `npm test`, `git diff --check`.
- Tests contain no real secrets; only test values.

## 7. UI and design

- `design/prototype.html` is the source of truth for looks and motion; do not change without agreement.
- CSS tokens, `data-state`, `prefers-reduced-motion`, tap targets ≥44 px, WCAG AA contrast.
- No inline styles under the strict CSP; user variables go through `el.style.setProperty`.
- No external fonts, CDNs, analytics or third-party requests.

## 8. Definition of Done

- [ ] `lint`, `format:check`, `test` are green.
- [ ] No secrets, no `console.log` in production paths, no junk files.
- [ ] Identifiers are English, comments/JSDoc descriptions are Russian.
- [ ] No third-party requests and no CSP violations.
- [ ] Security invariants are covered by tests or explicitly verified.
- [ ] README and documentation are updated if behaviour, API or decisions changed.
- [ ] For UI — mobile width, themes, reduced motion checked; for the finish — real devices.

## 9. Exceptions

Any deviation from the rules comes with a reason in the commit message or a comment. Silently — never.
