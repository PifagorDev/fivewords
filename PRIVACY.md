# Privacy Policy

<img src="docs/flags/en.svg" width="18" height="12" alt=""> **English** <img src="docs/flags/ru.svg" width="18" height="12" alt=""> [Русский](PRIVACY.ru.md)

Date: 11.12.2026; updated 27.12.2026. Scope: notes and the Dialogue mode (RU/EN), the official hosted instance. For a self-hosted instance, the operator is whoever installed it; they must publish their own version of this policy.

This document describes what data the Five Words service processes, why, and for how long. It is not a legal opinion: a legal review is recommended before a public launch and commercial use.

**Contents**

- [1. In short](#1-in-short)
- [2. What data is processed](#2-what-data-is-processed)
- [3. Why](#3-why)
- [4. Retention](#4-retention)
- [5. Who data is shared with](#5-who-data-is-shared-with)
- [6. User rights](#6-user-rights)
- [7. Children](#7-children)
- [8. Where data is stored](#8-where-data-is-stored)
- [9. Policy changes](#9-policy-changes)
- [10. Contacts](#10-contacts)
- [11. Self-hosting](#11-self-hosting)
- [12. Disclaimer](#12-disclaimer)

## 1. In short

- No accounts, registration, email or profiles.
- No analytics, ads, trackers, CDNs or third-party scripts.
- Plaintext, the five words and the keys are **never sent to the server** and are not stored there.
- The server stores the address, the ciphertext, the expiry and the revoke-token hash; after the first read the ciphertext is erased.
- Request logs are disabled; errors are written without IPs and request bodies.
- Dialogue rooms live only in the server's RAM: the room address, the current encrypted blob, session-token hashes, presence and timings; nothing about rooms is written to disk or to the database, and a restart ends active rooms.

## 2. What data is processed

### On the user's device

- Plaintext — only in browser memory, before encryption or after decryption.
- The five words — generated in the sender's browser and typed in by the recipient; they never reach the server.
- `localStorage`: the address, revoke token and `expiresAt` of the last sent message, the interface language, and for a dialogue room the room address, session token, role, expiry and the room key (32 bytes). The room key appears only after the second participant joins and is kept on this device until the end of the hour so you can return to the room without the words; it is deleted when the room is closed, when it expires, and with the "Forget room" button. The room record is single: entering another room replaces it. Words and message text are not stored.
- The service worker caches the site shell, but not `/api/` responses.

### On the server

- Address (32 bytes), ciphertext (4137 bytes), lifetime, creation, read and deletion times.
- SHA-256 of the revoke token; the token itself is unknown to the server.
- The IP address — only in RAM for rate limiting; it is not written to logs.
- The database holds no plaintext, words, keys, email, names or device identifiers.

### In a dialogue room (server RAM only)

- Room address (32 bytes), lifetime (one hour), state and turn number, the sequence number of the current message.
- SHA-256 hashes of the two session tokens; the tokens themselves are unknown to the server.
- At most one encrypted blob (4137 bytes) at any moment; it is deleted as soon as the recipient fetches it.
- Presence of the participants (whether each one holds a long-poll, with a grace window of about 35 seconds), delivery and read timestamps of the current message.
- All of the above exists only in the memory of the server process: rooms are not written to MariaDB, not written to disk and do not appear in provider snapshots or backups. A restart or update of the service ends active rooms, and a room is deleted at the end of its hour or when either participant closes it.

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
- A dialogue room — one hour from creation, or earlier if either participant closes it; the message blob is deleted from RAM as soon as the recipient fetches it.
- Room metadata (presence, delivery and read times) lives in RAM only and disappears with the room; nothing about rooms is written to the database, logs or backups.
- Logs: nginx access logs are off; error logs are crit only and in memory only (volatile journald).
- `localStorage` on the device — until cleared by the user or the browser; the dialogue room key — until the end of the room's hour or earlier (the room is closed, it expires, "Forget room").

## 5. Who data is shared with

- Nobody: no analytics, ad networks, CDNs, external fonts or scripts.
- The VPS provider processes data as infrastructure (disk, network). The provider's automatic snapshots and backups may retain disk copies (ciphertext and metadata) longer than a secret's lifetime; the installation does not disable them. Warning and risks — `docs/SELF_HOST.md`.
- Donation addresses are public and static, with no click statistics.
- Source code and documentation live on GitHub; that is unrelated to the service users' data.

## 6. User rights

- **Delete a message** — with the "Delete now" button on the words screen or via the API with the token; after deletion the blob is erased. A room message is deleted as soon as the recipient fetches it.
- **Close a dialogue room** — with the «Закрыть комнату» / "Close room" button (a second tap confirms); the room and the current message are erased for both participants at once, and the session and room key on the device are erased at once for the one who closed it and on the next visit for the other participant.
- **Forget a dialogue room** — with the "Forget room" button on the Dialogue home: erases the session and the room key on this device without closing the room for the other person.
- **Clear local data** — remove the site data in the browser; this erases the address, token, theme, the dialogue session and the room key.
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

This document describes the actual behaviour of the code as of 27.12.2026 and is not a legal opinion. A legal review of privacy, donations and public instances is recommended before a public launch.
