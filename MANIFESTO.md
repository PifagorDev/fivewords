# Manifesto

<img src="docs/flags/en.svg" width="18" height="12" alt=""> **English** <img src="docs/flags/ru.svg" width="18" height="12" alt=""> [Русский](MANIFESTO.ru.md)

> Privacy is a fundamental human right. Zero-knowledge by design.

Five Words is a small tool with a simple conviction: **sharing a secret should not require a link, an account, or trust in the operator.**

## Why it exists

Privacy has become a luxury. Messengers scan conversations, corporate security systems inspect traffic, and most “simple” sharing tools quietly turn a private note into another piece of permanent, indexed data. At the same time, real security tools are often hard to use: people avoid them, or use them wrong.

We wanted the opposite: a tool that is pleasant to use, honest about its limits, and built so that the server never learns what it carries.

## A link is a trace

- Messengers preview links, security bots crawl them, and some systems click them before the recipient ever does.
- Filters block URLs — especially configuration links such as `vless://`, which people often need to send.
- A link points to a server and stays in chat history, mail, and logs. Anyone who sees it can try it first.
- A link is a pointer. A pointer can be followed, blocked, or kept.

## Five words are free transport

- Five words from a 7776-word list give about **64.6 bits of entropy** — hard to guess, easy to dictate. The order matters.
- They can be said aloud on a call, written on paper, or sent in any chat as an ordinary list of words. There is no URL to click or block.
- Be honest: words are not invisible to a person or a DLP system. They simply give no ready pointer to the secret.

## The server is blind

- Encryption and decryption happen only in your browser: **Argon2id (64 MiB, 3 passes) → XChaCha20-Poly1305**, with libsodium compiled to WebAssembly and isolated in a Worker.
- The server stores an address (32 random bytes derived from the words), an encrypted blob of exactly 4137 bytes, the expiry and timestamps, and a SHA-256 hash of the revoke token.
- The server never receives your text, your five words, or your keys. There are no accounts, no access or request logs, no analytics, and no third-party scripts.
- It is still a real server: metadata exists, your network connection is visible to the host, and backups or provider snapshots are outside the service’s control. The exact boundaries are written in [PRIVACY.md](PRIVACY.md) and [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

## Read once — then gone

- After the first open the encrypted blob is erased. A second attempt receives an indistinguishable “not found”.
- The sender sees **Read**. The recipient gets a neutral “Not found or already read” — no extra signal that would help someone guess words.
- After its lifetime the record is cleaned up. Nobody — including the operator — can recover the message after it is read or expired.

## Bilingual from day one

Russian and English live in one service: two word lists of 7776 words each, one interface with a language switcher, and automatic word-language detection for the recipient. One instance serves both languages.

## Own your instance

- **One verified command** for a clean VPS: download `install.sh` and `SHA256SUMS.txt`, verify the checksum, run. No blind `curl | bash`.
- **Docker** when the server already runs something else: turnkey with Caddy, or next to an existing proxy without touching its configuration.
- Open source under **AGPL-3.0-only**; the name, logo and domain are protected separately. Personal non-commercial self-hosting is welcome; public instances need a privacy review first.

## A quiet tool

No ads, no trackers, no noise. Deep blue and teal, clear typography, a calm interface that should feel like a reliable safe in your pocket — not a hacker dashboard.

## Boundaries

Five Words is not an anonymity network, not a password manager, not a file-sharing service, and not a silver bullet against a compromised device. It does one thing: it turns a short secret into five words and keeps the server blind. Current limits and requirements are documented in [README.md](README.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md), and [docs/SELF_HOST.md](docs/SELF_HOST.md).

**Five words instead of a link. A secret without a link.**
