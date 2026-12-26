# Changelog

Newest first. One entry per feature or fix.

## 2026-12-26
- **Security: secrets no longer reach the logs.** The Telegram bot token is part of every Bot API URL, and `httpx` logged that URL on each request; failed calls also put it in the log, in `notifications.error` and in `GET /github/notifications`. Now `httpx` request logging is off, structured log fields are redacted too, and Telegram, Claude (`sk-ant-...`) and Jira (`ATATT...`) tokens are recognised. Old rows are masked when read. Log files written before this fix may still contain the token.

## 2026-12-25
- **One-command Cloudflare deploy:** `npm run deploy` in `cloudflare/` checks the login, reads only the three needed keys from `.env` (values never printed or written), creates/reuses D1, applies migrations, deploys, uploads secrets (random webhook secret), health-checks and, after a yes, sets the webhook. A paid `ANTHROPIC_API_KEY` is used only if confirmed. The database id goes to a gitignored `wrangler.local.toml`. Tested against a fake wrangler and fake Telegram (6 tests); a real deploy has not been run. Node 22.19+ is required (wrangler).
- **Cloudflare Workers version (`cloudflare/`, new, separate from the Python bot):** Telegram webhook (secret-token check, owner-only, retried `update_id` processed once, always 200), D1 storage (`migrations/0001_init.sql`), hourly Cron Trigger with local-time jobs and an idempotency table (08:00 brief with Open-Meteo weather, due-word nudges, diary nudge), commands `/start /menu /help /word /review /add /tasks /done /diary /stats /remember /memory /brief /cancel`, guided one-question flows, Claude chat with history and memory via the Anthropic API key, or free Workers AI, or a notice. SM-2 is a port checked against the Python bot over 500+ generated sequences. 30 tests (unit + real workerd/D1 via Miniflare with faked Telegram/Anthropic/Open-Meteo). Not ported: GitHub, Jira, news, channels, paper-diary photos. Not verified: a real deploy, real Telegram delivery, real CPU time against the 10 ms free limit, Workers AI quality in Uzbek. The Claude Pro subscription cannot be used there. Guide: `docs/CLOUDFLARE.md`; webhook helper `cloudflare/scripts/set-webhook.mjs` (never prints the token).

## 2026-12-03
- **Deployment files:** `docker-compose.prod.yml` (app + Redis, data in a volume at `/data`, dashboard on the server's localhost only), Dockerfile with the pinned `claude` CLI and a writable `/data`, `backend/.dockerignore`, `deploy/server.env.example`, `deploy/setup-ubuntu.sh`, `deploy/backup.sh` and the step-by-step guide `docs/DEPLOY.md`. Not built with Docker (no daemon in the build sandbox); checked: compose renders, the app starts with the compose settings, the pinned CLI version exists on npm. Free-hosting terms are unverified.

## 2026-11-21
- **GitHub notifications no longer replay the past:** only events from the last `GITHUB_NOTIFY_MAX_AGE_MINUTES` (default 120) send a notification; older ones found after the bot was off, or commits authored days ago and merged now, are stored silently. More than 5 fresh events in one poll become one digest message instead of a flood.

## 2026-11-20
- **Jira requests no longer fall through to Claude:** "Men jirani ulaganman, qo'sh" and similar replies now start the Jira flow (questions and past tense such as "qo'shgan edim" do not). Several tasks at once (one per line or `;`, max 10), `/jira sync` and "Jira ga bugungi vazifalarni qo'sh" send the bot's own open tasks, each only once (`jira_links`, Alembic 0009). Claude is told the real Jira state and the commands, so it no longer says Jira is disconnected or invents a CSV import.
- **Jira diagnostics:** `./scripts/check-jira.sh` checks the `.env` file (a later empty `JIRA_*` line erasing the real value, spaces around `=`, CRLF, lines that break `source`), what the program receives, one Jira call, and whether an old bot process is still running. Prints no secrets. The Jira messages now show the process id and start time.
- **Memory:** the Telegram chat now remembers (last 16 messages shared with the dashboard chat, saved facts via `/remember` / `/memory` / `/forget`, today's date). Alembic 0008.
- **Jira:** `/jira add`, `/jira status`, `/jira project`, and plain-words requests; preview then create; clear error reasons; missing settings are named. Fixed a bug where request headers were passed twice.

## 2026-11-19 (evening)
- **Bot UX:** bare commands start guided conversations (`conversation_state`, Alembic 0006); `/start` and `/help` show a short inline main menu (Bugun, Kundalik, So'z qo'shish, Takrorlash, Imtihon, Statistika, Yana); every reply ends with one best-next-action button; empty states offer a fixing button; unconfigured features are hidden; one command registry feeds all lists. `/bugun` added.
- **Diary checklist:** `/diary` shows input, output, words (3/day) and the paper photo with a button for each missing item. Evening reminder asks for the photo.
- **Paper diary by photo:** photo intake, vision reading (API and CLI routes), confirm / edit / wrong date / retake, `/date`, `/delete_entry`, next-morning reminder, `paper_entries` (Alembic 0007). CLI vision route unverified.
- **Statistics:** `/stats [kun|hafta|oy|yil]` and `/streak` from confirmed entries. `/stats github` keeps the old meaning.

## 2026-11-19
- **Docs:** updated for master plan v2 (paper diary by photo, statistics): new section 5a in `ARCHITECTURE.md`, questions Q15-Q19 in `OPEN_QUESTIONS.md`. Still no feature code.
- **Docs:** Phase 0 discovery: `ARCHITECTURE.md`, `OPEN_QUESTIONS.md`. No feature code.
- **Reading routine:** `/read`, `/summary`, `/tried`, `/topic`, `/readlog`; Mon/Fri/Sun reminder; max 5 new words per article. Tables `reading_logs`, `study_kv` (Alembic 0005).
- **Dependencies:** upgraded to latest (FastAPI 0.164, SQLAlchemy 2.1, pydantic 2.14, redis 8, pytest 9, ...).

## 2026-11-17
- **Self-study module:** `/word /words /review /learned /recall /diary /quiz /drill`, SM-2 scheduling, reminders (Alembic 0004).
- **Space news:** `/news space`, space stories in the morning brief.

## 2026-11-16
- **News cards:** `/news` and the morning brief send photo cards (image, short text, link). `/github` defaults to today; `/today /week /month` list who did what.

## 2026-11-12 .. 2026-11-13
- `/news`, `/channels` (keyword-filtered public channels, MAANG + space keywords), `/jira` (read-only), `/weather`, 08:00 morning brief.

## Earlier
- GitHub monitoring and analytics, Telegram bot, calendar (`/plan /tasks /done`), Claude chat via the `claude` CLI, `/effort`, web dashboard.
