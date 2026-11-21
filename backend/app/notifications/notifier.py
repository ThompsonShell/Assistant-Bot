"""Fan out notifications to configured channels and record delivery history."""
from __future__ import annotations

from sqlalchemy.orm import Session

from ..config import settings
from ..models.github import GitHubEvent
from ..models.notification import Notification
from .channels import DashboardChannel, NotificationChannel, TelegramChannel


class Notifier:
    def __init__(self, channels: list[NotificationChannel]) -> None:
        self.channels = channels

    def _dispatch(
        self, db: Session, category: str, title: str, body: str
    ) -> list[dict]:
        results: list[dict] = []
        for ch in self.channels:
            delivered, error = ch.send(title, body)
            db.add(
                Notification(
                    category=category,
                    title=title,
                    body=body,
                    channel=ch.name,
                    delivered=delivered,
                    error=error,
                )
            )
            results.append({"channel": ch.name, "delivered": delivered, "error": error})
        return results

    def notify(self, db: Session, category: str, title: str, body: str) -> list[dict]:
        """Send an arbitrary notification and commit. Returns per-channel results."""
        results = self._dispatch(db, category, title, body)
        db.commit()
        return results

    def notify_github_event(self, db: Session, event: GitHubEvent) -> None:
        title = f"GitHub · {event.actor_login} {event.title}"
        lines = [
            f"Repo: {event.repo_full_name}",
            f"Actor: {event.actor_login} ({event.actor_type})",
            f"When: {event.created_at.isoformat()}",
        ]
        if event.summary:
            lines.append(event.summary)
        if event.url:
            lines.append(event.url)
        self._dispatch(db, "github", title, "\n".join(lines))


    def notify_github_digest(self, db: Session, events: list[GitHubEvent]) -> None:
        """One message for many events, so a burst (for example after the bot was
        off, or a repo with a long catch-up) never turns into dozens of alerts."""
        by_repo: dict[str, dict[str, int]] = {}
        for e in events:
            actors = by_repo.setdefault(e.repo_full_name, {})
            actors[e.actor_login] = actors.get(e.actor_login, 0) + 1
        lines = []
        for repo, actors in sorted(by_repo.items(), key=lambda kv: -sum(kv[1].values()))[:5]:
            who = ", ".join(f"{a} {n}" for a, n in sorted(actors.items(), key=lambda kv: -kv[1])[:3])
            lines.append(f"{repo}: {sum(actors.values())} ({who})")
        if len(by_repo) > 5:
            lines.append(f"… va yana {len(by_repo) - 5} ta repo")
        lines.append("Batafsil: /github")
        self._dispatch(db, "github", f"GitHub · {len(events)} ta yangi hodisa", "\n".join(lines))


def build_notifier(http=None) -> Notifier:
    """Build a notifier from settings: dashboard always on; Telegram if
    a bot token and chat id are configured."""
    channels: list[NotificationChannel] = [DashboardChannel()]
    if settings.telegram_bot_token and settings.telegram_chat_id:
        channels.append(
            TelegramChannel(
                settings.telegram_bot_token, settings.telegram_chat_id, http=http
            )
        )
    return Notifier(channels)
