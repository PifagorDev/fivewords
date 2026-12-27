# AI Declaration

<img src="docs/flags/en.svg" width="18" height="12" alt=""> **English** <img src="docs/flags/ru.svg" width="18" height="12" alt=""> [Русский](AI_DECLARATION.ru.md)

Five Words was built by a human — PifagorDev — together with an AI coding assistant (Cline). No release went out without human review and acceptance.

## Who did what

**Human (the author):** the idea and the product, requirements and the v1 scope, protocol and parameter decisions (for example, Argon2id 64 MiB / 3 iterations — after measurements on real phones), code review, manual acceptance on real iPhone / Android devices and on clean VPSes (Ubuntu, Debian), releases, final wording, the threat model.

**AI assistant (Cline):** drafts of code, tests and documentation — in dialogue with the author, with human review and edits.

**AI agents (OpenCode, Antares):** separate review runs for v2.0.0 — white-box, functional and black-box audits on test installations; the author set the scope, triaged findings and accepted the fixes (see [SECURITY_AUDITS.md](SECURITY_AUDITS.md)).

## By category

| Area | Level | Notes |
| --- | --- | --- |
| Design | Pair | Requirements, scope and cryptography parameters are the author's decisions; the assistant proposed options. |
| Implementation | Pair | Together: the author set tasks, reviewed and tested; the assistant typed most of the code. |
| Testing | Pair | Autotests — with the assistant; manual acceptance on devices and VPSes — the author. |
| Documentation | Pair | README, docs/, THREAT_MODEL, PRIVACY — with the assistant, proofread and edited by the author. |
| Review | Assisted | Review and acceptance — the author; the assistant also looked at the changes. |
| Deployment | Pair | install.sh, Docker, nginx, systemd — with the assistant; every clean-VPS install run — the author. |

**Levels:** Hint — AI suggested, the human did the task; Assisted — AI did part of the task, the bulk by the human; Pair — roughly half and half; Generated — the human prompted, AI generated.

## In short

- Product, decisions, acceptance and releases — the human.
- Drafts of code, tests and documentation — the AI assistant together with the author.
- The author is responsible for the project.
