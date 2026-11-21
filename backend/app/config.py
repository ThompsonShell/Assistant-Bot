"""Application configuration, loaded from environment / .env.

All settings are environment-driven so no secret is ever hard-coded. Field
names map to upper-case env vars case-insensitively (e.g. ``app_secret_key``
← ``APP_SECRET_KEY``).
"""
from __future__ import annotations

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # App
    app_env: str = "development"
    app_secret_key: str = "dev-insecure-change-me"
    app_base_url: str = "http://localhost:8000"
    log_level: str = "INFO"
    auto_create_tables: bool = True

    # Admin bootstrap (single user)
    admin_username: str = "admin"
    admin_password: str | None = None
    admin_totp_enabled: bool = False

    # Database
    database_url: str = "sqlite+pysqlite:///./lifeos.db"

    # Redis
    redis_url: str = "redis://localhost:6379/0"

    # Session / security
    session_ttl_seconds: int = 86400
    session_cookie_name: str = "lifeos_session"
    session_cookie_secure: bool = False
    login_rate_limit_per_minute: int = 5

    # Display
    display_timezone: str = "UTC"

    # Weather (Open-Meteo — free, no API key). Defaults to Tashkent.
    weather_city: str = "Toshkent"
    weather_latitude: float = 41.3111
    weather_longitude: float = 69.2797

    # Daily morning briefing (weather + clothing tip) pushed to Telegram.
    morning_brief_enabled: bool = True
    morning_brief_hour: int = 8       # local hour (display_timezone)
    morning_brief_minute: int = 0

    # Self-study: vocabulary reminders, diary reminder, periodic quiz.
    study_enabled: bool = True
    study_review_hours: str = "9,14,20"   # local hours to nudge about due words
    study_diary_hour: int = 21            # evening nudge if today's diary is empty
    study_quiz_every_days: int = 3        # suggest a quiz when the last one is this old
    study_quiz_hour: int = 19
    # Article reading: Monday vocab text, Friday technical article, Sunday space article.
    study_reading_hour: int = 18
    # Paper diary photos: private local folder (gitignored) and the backfill window.
    diary_photo_dir: str = "data/diary_photos"
    diary_backfill_hours: int = 48
    # First day of the 3-month plan; statistics count calendar days from here.
    stats_start_date: str = "2026-11-20"
    # Feeds searched for the Friday technical article (comma-separated RSS/Atom URLs).
    reading_tech_feeds: str = "https://realpython.com/atom.xml"

    # Tech news (public RSS/Atom feeds, no key). Comma-separated URLs.
    news_enabled: bool = True
    news_feeds: str = (
        "https://hnrss.org/frontpage,"
        "https://www.theverge.com/rss/index.xml,"
        "https://techcrunch.com/feed/,"
        "https://feeds.arstechnica.com/arstechnica/index"
    )
    news_morning_count: int = 3  # tech stories in the morning brief (0 = none)
    # Space / NASA / cosmos feeds, shown by "/news space" and in the morning brief.
    news_space_feeds: str = (
        "https://www.nasa.gov/feed/,"
        "https://www.space.com/feeds/all,"
        "https://spacenews.com/feed/,"
        "https://www.universetoday.com/feed"
    )
    news_morning_space_count: int = 2  # space stories in the morning brief (0 = none)

    # Public Telegram channels to watch (usernames, comma-separated, no @).
    # Only public channels are readable; private ones are not supported.
    watch_channels: str = ""
    # A post is forwarded only if it contains one of these words (comma-separated).
    channel_keywords: str = (
        "AI,LLM,Claude,OpenAI,Gemini,Python,FastAPI,GitHub,security,release,Uzbekistan,"
        # MAANG companies and their main products
        "Google,YouTube,Android,Meta,Facebook,Instagram,WhatsApp,"
        "Apple,iPhone,Amazon,AWS,Netflix,"
        # space
        "NASA,SpaceX,Starship,Artemis,Mars,JWST"
    )
    channel_poll_minutes: int = 30
    channel_state_file: str = "channel_state.json"

    # Jira Cloud (read-only). Shows issues assigned to you via /jira.
    # Create an API token at id.atlassian.com/manage-profile/security/api-tokens
    jira_base_url: str | None = None      # e.g. https://yoursite.atlassian.net
    jira_email: str | None = None         # your Atlassian account email
    jira_api_token: str | None = None     # API token (secret — keep in .env)
    # Where "/jira add" creates tasks. Leave empty to pick a project in the bot
    # (the choice is remembered).
    jira_project_key: str | None = None
    jira_issue_type: str = "Task"

    # GitHub monitoring (read-only)
    github_token: str | None = None
    github_api_base: str = "https://api.github.com"
    github_poll_interval_seconds: int = 120
    # Only events that happened within this many minutes trigger a notification.
    # Older ones (found after the bot was off, or commits authored days ago and
    # merged now) are stored silently and still show up in /today, /github, /stats.
    # 0 = no limit.
    github_notify_max_age_minutes: int = 120
    # Optional: your own GitHub login, to distinguish "my" activity in analytics.
    github_owner_login: str | None = None
    enable_scheduler: bool = True

    # Telegram notifications (to YOU only — never to contacts)
    telegram_bot_token: str | None = None
    telegram_chat_id: str | None = None

    # AI provider (Claude). Two ways to connect:
    #  1) ANTHROPIC_API_KEY  -> Claude API (official, pay-as-you-go). Recommended.
    #  2) Subscription via Claude Agent SDK (CLAUDE_CODE_OAUTH_TOKEN or a local
    #     `claude` login). See README for the policy caveat.
    anthropic_api_key: str | None = None
    anthropic_model: str = "claude-sonnet-5-5"
    # Subscription path (opt-in):
    use_claude_subscription: bool = False
    claude_code_oauth_token: str | None = None
    claude_agent_model: str = "sonnet"
    # Reasoning effort for the CLI provider: low | medium | high | xhigh | max.
    # medium is a good balance for a chat/planner and uses less of your Pro limit.
    claude_effort: str = "medium"

    @property
    def is_production(self) -> bool:
        return self.app_env.lower() in {"production", "prod"}

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
