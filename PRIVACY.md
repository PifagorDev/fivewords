# Privacy Policy

English · [Русский](PRIVACY.ru.md)

Date: 11.12.2026; updated 14.12.2026. Scope: v1 (RU/EN), the official hosted instance. For a self-hosted instance, the operator is whoever installed it; they must publish their own version of this policy.

This document describes what data the Five Words service processes, why, and for how long. It is not a legal opinion: a legal review is recommended before a public launch and commercial use.

## 1. In short

- No accounts, registration, email or profiles.
- No analytics, ads, trackers, CDNs or third-party scripts.
- Plaintext, the five words and the keys are **never sent to the server** and are not stored there.
- The server stores the address, the ciphertext, the expiry and the revoke-token hash; after the first read the ciphertext is erased.
- Request logs are disabled; errors are written without IPs and request bodies.

## 2. What data is processed

### On the user's device

- Plaintext — only in browser memory, before encryption or after decryption.
- The five words — generated in the sender's browser and typed in by the recipient; they never reach the server.
- `localStorage`: the address, revoke token and `expiresAt` of the last sent message, and the selected theme; words and text are not stored.
- The service worker caches the site shell, but not `/api/` responses.

### On the server

- Address (32 bytes), ciphertext (4137 bytes), lifetime, creation, read and deletion times.
- SHA-256 of the revoke token; the token itself is unknown to the server.
- The IP address — only in RAM for rate limiting; it is not written to logs.
- The database holds no plaintext, words, keys, email, names or device identifiers.

## 3. Why

- To serve the ciphertext exactly once and delete it.
- To check the status and delete a message using the sender's token.
- To limit abuse (per-IP and per-operation rate limits).
- To operate the website and the PWA.

No profiling, marketing, data selling or sharing with third parties for advertising.

## 4. Retention

- A secret — until `expires_at`: 1 hour, 24 hours or 7 days as chosen by the sender.
- After a read the ciphertext is erased immediately; a tombstone record remains until `expires_at` so that the "Read" status stays correct.
- Expired records are removed by a MariaDB background event every minute.
- Logs: nginx access logs are off; error logs are crit only and in memory only (volatile journald).
- `localStorage` on the device — until cleared by the user or the browser.

## 5. Who data is shared with

- Nobody: no analytics, ad networks, CDNs, external fonts or scripts.
- The VPS provider processes data as infrastructure (disk, network). The provider's automatic snapshots and backups may retain disk copies (ciphertext and metadata) longer than a secret's lifetime; the installation does not disable them. Warning and risks — `docs/SELF_HOST.md`.
- Donation addresses are public and static, with no click statistics.
- Source code and documentation live on GitHub; that is unrelated to the service users' data.

## 6. User rights

- **Delete a message** — with the "Delete now" button on the words screen or via the API with the token; after deletion the blob is erased.
- **Clear local data** — remove the site data in the browser; this erases the address, token and theme.
- **Stop using the service** — there is no account, so there is no "delete account" step.
- **Run your own instance** — self-host with `docs/SELF_HOST.md`; then you are the data operator.

The operator cannot link a request to a person: there is no email, name or identifier. Requests like "show me my data" are therefore technically impossible — there is no personal data to find.

## 7. Children

The service is not intended for children and does not ask for age. If you are a parent or guardian and believe a child has sent unwanted data through the service, delete the message with its token (if known) or wait for expiry: the content disappears on its own.

## 8. Where data is stored

- The official hosted instance (https://fivewords.dev) runs on a Webdock VPS in Denmark (EU).
- A self-hosted instance stores data wherever its operator installed it.
- No cross-border transfer to third parties happens: there are no external services.

## 9. Policy changes

The date is at the top of the document; notable changes are recorded in `CHANGELOG.md`. Continuing to use the service after changes means accepting the new version; significant changes will get a separate notice on the site.

## 10. Contacts

Privacy and security questions — via GitHub: the **Security** tab → **Report a vulnerability**. Personal email addresses are not published. Do not put words, plaintext or tokens in public issues.

## 11. Self-hosting

If you install Five Words on your own server, you become the data operator and must:

- publish your own privacy policy;
- account for provider snapshots and automatic backups: the installation does not disable them; disable them in the provider panel if needed, or choose a provider without them (risks — `docs/SELF_HOST.md`);
- provide TLS, updates and backups of the configuration without secrets;
- comply with your local law.

The official instance and domain belong to the project author `PifagorDev`; forks and third-party installations must not present themselves as official (`TRADEMARK.md`).

## 12. Disclaimer

This document describes the actual behaviour of the code as of 11.12.2026 and is not a legal opinion. A legal review of privacy, donations and public instances is recommended before a public launch.
