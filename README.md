# Private AI LifeOS

A **private, single-user** personal assistant: a two-way Telegram bot plus a web
dashboard. It helps you study (vocabulary, reading, diary), plans your tasks,
watches your GitHub and Jira, and sends a morning brief, with security and
privacy as first-class requirements.

There are two separate versions. Run **only one at a time** per bot token.

| | Python bot (`backend/`) | Cloudflare Workers (`cloudflare/`) |
|---|---|---|
| Features | everything below | menu, words, tasks, text diary, stats, Claude chat, morning brief |
| Runs on | your machine or a small Linux server | Cloudflare (webhook + D1 + cron), no server |
| Claude | API key or Pro/Max subscription | API key or free Workers AI (no subscription) |
| Guide | [LOCAL_SETUP.md](LOCAL_SETUP.md) (laptop), [docs/DEPLOY.md](docs/DEPLOY.md) (server, 24/7) | [docs/CLOUDFLARE.md](docs/CLOUDFLARE.md) |

> **Not verified yet:** the production Docker image build and a real Cloudflare
> deploy. Both are covered by automated tests only.

More docs: [architecture](docs/ARCHITECTURE.md) ·
[changelog](docs/CHANGELOG.md) · [open questions](docs/OPEN_QUESTIONS.md)

## Telegram bot

The bot responds **only to your chat id**; everyone else is refused. Send
`/menu` for buttons. A command sent without arguments asks you for what it needs.

| Group | Commands |
|---|---|
| Learning | `/word` `/words` `/review` (SM-2 spaced repetition) `/quiz` `/read` `/summary` `/tried` `/topic` `/readlog` `/drill` |
| Diary | `/diary` `/learned` `/recall` `/photo` `/date` `/delete_entry` `/stats` `/streak` |
| Planning | `/plan` `/tasks` `/done` |
| GitHub | `/today` `/week` `/month` `/github` `/repos` |
| World | `/news` (`/news space`) `/weather` `/jira` `/channels` |
| Other | `/menu` `/bugun` `/remember` `/memory` `/forget` `/effort` `/cancel` `/help` |

- **Chat:** any other message is answered by Claude, if connected. It sees recent
  messages, facts saved with `/remember`, and today's date.
- **Paper diary:** send a photo of a handwritten page. Claude reads it, and
  nothing counts until you confirm. Photos are stored locally and sent to Claude
  to be read.
- **Jira:** `/jira` lists your open issues; `/jira add <title>` and `/jira sync`
  create issues only after a preview and your tap. It never edits or deletes.
  `/jira status` checks the connection.
- **Scheduled messages:** morning brief (weather, clothing tip, news), word
  review, diary, quiz and reading reminders, matching posts from public channels
  you choose, and GitHub alerts.

`/jira`, `/channels` and `/news` are hidden from the menus until configured. All
settings are described in [.env.example](.env.example). Set `DISPLAY_TIMEZONE`
(e.g. `Asia/Tashkent`): the default is `UTC`, and reminder times follow it.

### Connecting Claude — two options

| | Option A — Claude API *(recommended)* | Option B — Claude subscription *(opt-in)* |
|---|---|---|
| How | `ANTHROPIC_API_KEY` from console.anthropic.com | Claude Agent SDK + your `claude` login / `CLAUDE_CODE_OAUTH_TOKEN` |
| Cost | Pay-as-you-go (cheap for one user) | Included in your Pro/Max plan |
| Support | **Fully supported** by Anthropic | ⚠️ Gray area — see note |
| Setup | set `ANTHROPIC_API_KEY` | `pip install claude-agent-sdk`, `claude setup-token`, set `USE_CLAUDE_SUBSCRIPTION=true` |

> **⚠️ Policy note (Option B):** Anthropic's Agent SDK docs state that third-party
> products/agents should authenticate with an **API key**, not a claude.ai
> (Pro/Max) subscription login. A private, single-user tool is a gray area the
> docs don't explicitly permit. The `CLAUDE_CODE_OAUTH_TOKEN` mechanism itself is
> official (`claude setup-token`), but using it to power a bot is at your own
> discretion. If in doubt, use Option A.

Without either, the bot still runs: commands work, and chat replies that AI
isn't connected (deterministic fallback — no cost, no key).

## Design decisions (so far)

- **AI is optional.** Claude sits behind a provider abstraction (`app/providers`):
  Claude API, Claude subscription, or a no-AI `DeterministicProvider` fallback.
- **Runs on your own machine.** The GitHub module **polls** (no public
  webhook URL needed) and the bot uses Telegram **long-polling** —
  both work from a home machine with no inbound ports.
- **Secure modular monolith.** One FastAPI backend with clean module
  boundaries. Postgres in Docker Compose, SQLite when run locally; Redis for
  login sessions and rate limiting.

## Tech stack

- **Backend:** Python 3.12, FastAPI, SQLAlchemy 2, Alembic,
  APScheduler, PostgreSQL or SQLite, Redis
- **Security:** Argon2id passwords, optional TOTP 2FA, server-side sessions,
  CSRF protection, login rate limiting, structured logging with secret
  redaction, append-only audit log
- **Cloudflare version:** TypeScript, Workers, D1, Cron Triggers, Vitest
- **Dev/infra:** Docker Compose, pytest

## Quick start (Docker)

```bash
cp .env.example .env
# Edit .env — at minimum set APP_SECRET_KEY and ADMIN_PASSWORD.
python -c "import secrets; print(secrets.token_urlsafe(48))"   # for APP_SECRET_KEY

docker compose up --build
```

Then:

- `http://localhost:8000/` → web dashboard
- `GET http://localhost:8000/health` → liveness
- `GET http://localhost:8000/ready` → DB + Redis readiness
- `GET http://localhost:8000/docs` → interactive API docs

On first start the app creates your admin user from `ADMIN_USERNAME` /
`ADMIN_PASSWORD`. It never overwrites an existing user.

## Run the backend locally (without Docker)

The short way is `./scripts/run-local.sh` from the repository root: it creates
`.env` on first run and starts the app. See [LOCAL_SETUP.md](LOCAL_SETUP.md).
Or by hand:

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt

# SQLite + localhost Redis is fine for dev; or point DATABASE_URL at Postgres.
export APP_SECRET_KEY=dev-secret
export ADMIN_PASSWORD='choose-a-strong-password'
export DATABASE_URL='sqlite+pysqlite:///./lifeos.db'
export REDIS_URL='redis://localhost:6379/0'

uvicorn app.main:create_app --factory --reload
```

## Database migrations (Alembic)

Schema is managed by Alembic. For convenience, `AUTO_CREATE_TABLES=true` also
creates tables on startup in dev; set it to `false` to rely solely on
migrations.

```bash
cd backend
alembic upgrade head          # apply migrations
alembic revision -m "msg"     # create a new migration (autogenerate optional)
```

## Tests

The suite uses in-memory SQLite + fakeredis, so **no servers are required**:

```bash
cd backend
pip install -r requirements-dev.txt
pytest
```

Covered: auth and security, GitHub polling and analytics, the Telegram flows,
study and diary, Jira, news, weather, AI providers and deployment files.

The Cloudflare version has its own suite (Node 22.19+), with fake Telegram and
AI responses:

```bash
cd cloudflare
npm install
npm test
npm run typecheck
```

## Auth API

| Method | Path | Notes |
|---|---|---|
| POST | `/auth/login` | `{username, password, totp_code?}` → sets session cookie, returns CSRF token |
| POST | `/auth/logout` | requires `X-CSRF-Token` |
| GET  | `/auth/me` | current user + CSRF token + `ai_available` |
| GET  | `/auth/sessions` | list active sessions (ids masked) |
| POST | `/auth/sessions/revoke` | `{sid}`, requires CSRF |
| POST | `/auth/totp/setup` | re-auth with password; returns secret + `otpauth://` URI |
| POST | `/auth/totp/enable` | verify a code to turn 2FA on |
| POST | `/auth/totp/disable` | password + code |

State-changing requests send the CSRF token (from the login/`me` response) in
the `X-CSRF-Token` header. The session id lives in an HttpOnly cookie.

## GitHub monitoring

Watches repositories by **polling** (no public URL needed — works on a home
machine). Each event is de-duplicated by its GitHub id, the actor is tagged,
and a human-readable summary is stored. Notifications are recorded for the
dashboard and, if configured, pushed to your private Telegram bot.

**Setup:**
1. Create a **fine-grained read-only PAT**
   (https://github.com/settings/personal-access-tokens) with read access to
   *Contents, Metadata, Issues, Pull requests*. Put it in `.env` as
   `GITHUB_TOKEN`.
2. (Optional) Create a Telegram bot via **@BotFather**, set `TELEGRAM_BOT_TOKEN`
   and your numeric `TELEGRAM_CHAT_ID`. Without these, alerts still appear in
   the dashboard feed.
3. Start the app — a background poller runs every `GITHUB_POLL_INTERVAL_SECONDS`.
   You can also poll once on demand: `python -m app.jobs.github_poll`.
   Events older than `GITHUB_NOTIFY_MAX_AGE_MINUTES` (default 120) are stored
   without a notification, so a restart does not flood you.

**Actor tagging:** `human`, `bot` (`*[bot]`), `github_action`
(`github-actions[bot]`), `app`, or `unknown`. It **never** claims a commit was
"AI-generated" — that can't be reliably detected from GitHub metadata, so
AI-assisted work is indistinguishable from human work here and is tagged
`human`.

| Method | Path | Notes |
|---|---|---|
| GET | `/github/repos` | list watched repos |
| POST | `/github/repos` | `{owner, name}` — start watching (CSRF) |
| POST | `/github/repos/watch-all` | watch all repos your token can access (CSRF) |
| DELETE | `/github/repos/{id}` | stop watching (CSRF); events are kept |
| GET | `/github/events` | activity feed; filters: `repo`, `actor_type`, `limit` |
| GET | `/github/analytics?range=` | `today\|yesterday\|week\|last_week\|month\|last_month\|year` |
| GET | `/github/notifications` | delivery history |
| POST | `/github/poll` | poll all watched repos now (CSRF) |

Analytics are computed from **stored real data** and labelled as *activity
volume, not productivity*. Ranges honour `DISPLAY_TIMEZONE`.

> **Privacy/security:** GitHub access is **read-only**. The Telegram channel
> only ever messages **you** (your own chat id). No code path sends a message
> to any contact — a hard project rule. Tokens are never logged or returned by
> any endpoint; raw event payloads are redacted before storage.

## Other APIs

| Prefix | What it does |
|---|---|
| `/chat` | send a message to Claude, read or clear the history |
| `/calendar` | AI plan, tasks (create, list, update, delete), today, analytics |
| `/notifications` | list channels, send a test message |

Full details are in the interactive docs at `/docs`.

## Security posture

- No public registration; exactly one user.
- Secrets (passwords, TOTP secrets, tokens) are never logged or placed in audit
  detail; a redaction filter masks them as defense-in-depth.
- Every sensitive action is written to an append-only audit log.
- Sessions are server-side (Redis) and individually revocable.
- Integrations are least-privilege: GitHub is **read-only**, and Jira issues are
  created only after you confirm a preview.
- With Claude connected, your chat messages, saved facts and diary photos are
  sent to Anthropic to be processed.

## Project layout

```
backend/
  app/
    main.py          application factory, scheduler and bot startup
    config.py        settings (env-driven)
    redaction.py     secret redaction (logs/audit/AI context)
    api/             health, auth, github, calendar, chat, notifications, web
    bot/             command registry, menus, guided flows, Jira flow, memory
    jobs/            Telegram bot, GitHub poll, morning brief, reminders, channels
    study/           vocabulary (SM-2), reading, paper diary, statistics
    integrations/    GitHub, Jira, weather, news, public Telegram channels
    providers/       Claude API, Claude subscription, no-AI fallback
    notifications/   channel interface, Telegram, dashboard, notifier
    analytics/       timezone-aware ranges + GitHub metrics
    security/        passwords, TOTP, sessions, rate limit, CSRF
    audit/           audit-log service
    models/          database tables
    web/             dashboard page
  alembic/           migrations
  tests/             pytest suite (no network)
cloudflare/          TypeScript Workers version (src, migrations, tests, deploy)
deploy/              server setup, backup, env example
docs/                architecture, changelog, deploy guides, open questions
scripts/             local run and connection checks
```
