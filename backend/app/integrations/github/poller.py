"""Poll watched repositories, de-duplicate, store, and notify."""
from __future__ import annotations

import datetime as dt
import logging
from typing import Any, Protocol

from sqlalchemy.orm import Session

from ...config import settings
from ...models.github import GitHubEvent, GitHubRepo
from ...redaction import redact
from .actors import classify_actor
from .client import GitHubClient
from .summarize import summarize_event

logger = logging.getLogger("lifeos.github.poller")


class SupportsNotify(Protocol):
    def notify_github_event(self, db: Session, event: GitHubEvent) -> None: ...
    def notify_github_digest(self, db: Session, events: list[GitHubEvent]) -> None: ...


# More new events than this in one poll are sent as ONE summary message.
DIGEST_THRESHOLD = 5


def _utcnow() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def _is_fresh(created_at: dt.datetime) -> bool:
    """True when the event happened recently enough to be worth an alert.

    Events found later than this (the bot was off, a commit authored days ago
    was merged just now) are still stored, only the notification is skipped.
    """
    limit = settings.github_notify_max_age_minutes
    if limit <= 0:
        return True
    if created_at.tzinfo is None:  # SQLite hands back naive UTC datetimes
        created_at = created_at.replace(tzinfo=dt.timezone.utc)
    return _utcnow() - created_at <= dt.timedelta(minutes=limit)


def _notify(db: Session, notifier: SupportsNotify | None, events: list[GitHubEvent] | None) -> None:
    """Alert for the collected fresh events: one by one, or one digest for a burst."""
    if not events or notifier is None:
        return
    if len(events) > DIGEST_THRESHOLD:
        notifier.notify_github_digest(db, events)
    else:
        for event in events:
            notifier.notify_github_event(db, event)


def _parse_iso(value: str | None) -> dt.datetime:
    if not value:
        return _utcnow()
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))


def _is_empty_push(ev: dict) -> bool:
    """A PushEvent that carries no commits (branch create/update ref, merge
    fast-forward, or an otherwise empty push). It says nothing useful, so we
    neither store nor notify it — that's the "pushed 0 commits" noise."""
    if (ev.get("type") or "") != "PushEvent":
        return False
    payload = ev.get("payload") or {}
    size = payload.get("size")
    if size is None:
        size = len(payload.get("commits") or [])
    return not size


def _existing_ids(db: Session, ids: list[str]) -> set[str]:
    if not ids:
        return set()
    return {
        row[0]
        for row in db.query(GitHubEvent.gh_id).filter(GitHubEvent.gh_id.in_(ids)).all()
    }


def _ingest_events(
    db: Session, repo: GitHubRepo, events: list[dict], to_notify: list[GitHubEvent] | None
) -> int:
    existing = _existing_ids(db, [str(e.get("id")) for e in events])
    new_count = 0
    for ev in reversed(events):  # oldest first
        gh_id = str(ev.get("id"))
        if gh_id in existing:
            continue
        if _is_empty_push(ev):
            continue  # "pushed 0 commits" — pure noise, skip entirely
        s = summarize_event(ev)
        actor = ev.get("actor") or {}
        login = actor.get("login", "")
        obj = GitHubEvent(
            gh_id=gh_id,
            repo_full_name=repo.full_name,
            type=ev.get("type", "") or "",
            action=s["action"],
            actor_login=login,
            actor_type=classify_actor(login, actor.get("type")),
            branch=s["branch"],
            number=s["number"],
            title=s["title"],
            summary=s["summary"],
            url=s["url"],
            created_at=_parse_iso(ev.get("created_at")),
            ingested_at=_utcnow(),
            raw=redact(ev),
        )
        db.add(obj)
        existing.add(gh_id)
        new_count += 1
        if to_notify is not None and _is_fresh(obj.created_at):
            to_notify.append(obj)
    return new_count


def _ingest_commits(
    db: Session, repo: GitHubRepo, commits: list[dict], to_notify: list[GitHubEvent] | None
) -> int:
    existing = _existing_ids(db, [f"commit:{c.get('sha')}" for c in commits])
    new_count = 0
    for c in reversed(commits):  # oldest first
        sha = c.get("sha") or ""
        gh_id = f"commit:{sha}"
        if not sha or gh_id in existing:
            continue
        commit = c.get("commit") or {}
        commit_author = commit.get("author") or {}
        gh_author = c.get("author") or {}
        login = gh_author.get("login") or commit_author.get("name") or "unknown"
        message = (commit.get("message") or "").splitlines()[0] if commit.get("message") else ""
        obj = GitHubEvent(
            gh_id=gh_id,
            repo_full_name=repo.full_name,
            type="Commit",
            action=None,
            actor_login=login,
            actor_type=classify_actor(gh_author.get("login") or login, gh_author.get("type")),
            branch=None,
            number=None,
            title=f"committed {sha[:7]}",
            summary=message or None,
            url=c.get("html_url"),
            created_at=_parse_iso(commit_author.get("date")),
            ingested_at=_utcnow(),
            raw=redact(c),
        )
        db.add(obj)
        existing.add(gh_id)
        new_count += 1
        if to_notify is not None and _is_fresh(obj.created_at):
            to_notify.append(obj)
    return new_count


def poll_repo(
    db: Session,
    client: GitHubClient,
    repo: GitHubRepo,
    notifier: SupportsNotify | None = None,
) -> int:
    """Poll one repository (events feed + commits). Returns NEW items stored.

    The FIRST poll of a repo (``last_polled_at is None``) backfills existing
    history SILENTLY — no notifications — so adding a repo (or many via
    watch-all) never floods you with its whole past. Only genuinely new events
    seen on later polls trigger notifications.
    """
    first_poll = repo.last_polled_at is None
    repo.last_polled_at = _utcnow()
    # None = stay silent (first poll of a repo); otherwise collect the events
    # worth an alert and send them together after both feeds were read.
    to_notify: list[GitHubEvent] | None = [] if (notifier is not None and not first_poll) else None
    new_count = 0

    # 1) Events feed (pushes, PRs, issues, ...) — great for public repos.
    events, new_etag = client.repo_events(repo.full_name, repo.etag)
    if events is not None:  # None == 304 Not Modified
        repo.etag = new_etag
        new_count += _ingest_events(db, repo, events, to_notify)

    # 2) Commits directly — reliable for private repos and has no feed delay.
    try:
        commits = client.repo_commits(repo.full_name)
        new_count += _ingest_commits(db, repo, commits, to_notify)
    except Exception as exc:  # noqa: BLE001 - commits are best-effort
        logger.warning(
            "github commits fetch failed",
            extra={"extra_fields": {"repo": repo.full_name, "error": str(exc)[:200]}},
        )

    _notify(db, notifier, to_notify)
    db.commit()
    if new_count:
        alerted = len(to_notify or [])
        logger.info(
            "github baseline stored (silent)" if first_poll else "github poll stored items",
            extra={"extra_fields": {
                "repo": repo.full_name, "new_items": new_count,
                "alerts": alerted, "stored_silently": new_count - alerted,
            }},
        )
    return new_count


def poll_all(
    db: Session, client: GitHubClient, notifier: SupportsNotify | None = None
) -> dict[str, int]:
    """Poll every active repo. Per-repo errors are logged and skipped."""
    results: dict[str, int] = {}
    repos = db.query(GitHubRepo).filter(GitHubRepo.active.is_(True)).all()
    for repo in repos:
        try:
            results[repo.full_name] = poll_repo(db, client, repo, notifier)
        except Exception as exc:  # noqa: BLE001 - one bad repo must not stop others
            db.rollback()
            logger.warning(
                "github poll failed",
                extra={"extra_fields": {"repo": repo.full_name, "error": str(exc)[:200]}},
            )
            results[repo.full_name] = -1
    return results
