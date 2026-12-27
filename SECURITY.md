# Security Policy

<img src="docs/flags/en.svg" width="18" height="12" alt=""> **English** <img src="docs/flags/ru.svg" width="18" height="12" alt=""> [Русский](SECURITY.ru.md)

## Supported versions

The current version is v2.0.0; security fixes go to the `main` branch and the latest release.

## Reporting a vulnerability

Please do not open a public issue with vulnerability details. Use the private report form: the **Security** tab → **Report a vulnerability** (GitHub Security Advisories). Only the repository owner and the reporter can see it.

If the form is unavailable, contact the owner via the GitHub profile `PifagorDev` or on Session (ID under Contacts below) without disclosing details publicly.

## What counts as a vulnerability

- bypassing client-side encryption or recovering plaintext on the server;
- XSS, a CSP bypass, or injection into the worker or service worker;
- leaking words, keys, plaintext, addresses or tokens into logs, responses or errors;
- bypassing rate limits, spoofing IPs through a proxy, or an efficient word-search attack;
- breaking one-time reading: serving a blob twice, races, access without the token;
- forging the fake blob so that an existing secret can be told apart from a missing one.

## Out of scope

- access to an unlocked device, malicious extensions, OS clipboard history;
- metadata the server sees by design (address, expiry, whether it was read) — see `docs/THREAT_MODEL.md`;
- social engineering, phishing and network attacks at the provider level.

## Timelines and disclosure

We reply as quickly as we can, usually within a few days. We follow coordinated disclosure: a fix first, a public write-up afterwards by agreement. There is no bug bounty.

## Contacts

- **GitHub Security Advisories** — the primary private channel: **Security** tab → **Report a vulnerability**.
- **Session** (private messenger) — to reach the owner directly if GitHub Advisories are unavailable: `05bfb2c757cb47f5ec51b024eec8e2183aefda91ad68c387c332ef0935679d3b79`.
- Do not send secrets, words or tokens in the messenger; use GitHub Advisories for vulnerabilities when you can. Personal email addresses are not published.
