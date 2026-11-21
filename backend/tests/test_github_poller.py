import datetime as dt

from app.db import Base, make_engine, make_sessionmaker
from app.integrations.github import poll_repo
from app.models.github import GitHubEvent, GitHubRepo
from app.models.notification import Notification
from app.notifications import DashboardChannel, Notifier

from .conftest import SAMPLE_EVENTS, FakeGitHubClient


def _session():
    engine = make_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    return make_sessionmaker(engine)()


def _repo(db):
    repo = GitHubRepo(owner="octo", name="demo", full_name="octo/demo", active=True)
    db.add(repo)
    db.commit()
    return repo


def test_poll_stores_and_tags_actors():
    db = _session()
    repo = _repo(db)
    client = FakeGitHubClient(SAMPLE_EVENTS)

    n = poll_repo(db, client, repo)
    assert n == 3
    assert db.query(GitHubEvent).count() == 3

    tags = {e.gh_id: e.actor_type for e in db.query(GitHubEvent).all()}
    assert tags["1001"] == "human"
    assert tags["1002"] == "bot"
    assert tags["1003"] == "github_action"
    assert repo.etag == "ETAG-1"
    assert repo.last_polled_at is not None


def test_poll_is_idempotent_via_etag():
    db = _session()
    repo = _repo(db)
    client = FakeGitHubClient(SAMPLE_EVENTS)
    assert poll_repo(db, client, repo) == 3
    # Second poll presents the stored ETag -> 304 -> nothing new.
    assert poll_repo(db, client, repo) == 0
    assert db.query(GitHubEvent).count() == 3


def test_poll_dedups_even_without_etag():
    db = _session()
    repo = _repo(db)
    assert poll_repo(db, FakeGitHubClient(SAMPLE_EVENTS, etag="A") , repo) == 3
    repo.etag = None  # force re-fetch with a different client/etag
    db.commit()
    # Same events returned again -> all duplicates -> 0 new.
    assert poll_repo(db, FakeGitHubClient(SAMPLE_EVENTS, etag="B"), repo) == 0
    assert db.query(GitHubEvent).count() == 3


COMMIT_SAMPLE = [
    {
        "sha": "abc123def456",
        "html_url": "https://github.com/octo/demo/commit/abc123def456",
        "commit": {"author": {"name": "Alice", "date": "2026-01-06T09:00:00Z"}, "message": "Fix things\n\nbody"},
        "author": {"login": "alice", "type": "User"},
    }
]


def test_poll_ingests_commits():
    db = _session()
    repo = _repo(db)
    client = FakeGitHubClient([], etag="X", commits=COMMIT_SAMPLE)
    assert poll_repo(db, client, repo) == 1
    ev = db.query(GitHubEvent).filter(GitHubEvent.type == "Commit").one()
    assert ev.gh_id == "commit:abc123def456"
    assert ev.actor_login == "alice"
    assert ev.title == "committed abc123d"
    assert ev.summary == "Fix things"
    # Polling again doesn't duplicate the commit.
    assert poll_repo(db, client, repo) == 0


def test_first_poll_is_silent_baseline():
    # Adding a repo backfills history WITHOUT notifications (no flood).
    db = _session()
    repo = _repo(db)  # last_polled_at is None -> first poll
    notifier = Notifier([DashboardChannel()])
    n = poll_repo(db, FakeGitHubClient(SAMPLE_EVENTS), repo, notifier)
    assert n == 3  # events ARE stored
    assert db.query(GitHubEvent).count() == 3
    assert db.query(Notification).count() == 0  # but nothing was sent


EMPTY_PUSH_EVENT = {
    "id": "2001",
    "type": "PushEvent",
    "actor": {"login": "alice"},
    "repo": {"name": "octo/demo"},
    "created_at": "2026-01-06T10:00:00Z",
    "payload": {"ref": "refs/heads/main", "size": 0, "commits": []},
}


def test_empty_push_is_skipped():
    # "pushed 0 commits" is noise: not stored, not notified.
    db = _session()
    repo = _repo(db)
    repo.last_polled_at = dt.datetime(2020, 1, 1, tzinfo=dt.timezone.utc)  # not first poll
    db.commit()
    notifier = Notifier([DashboardChannel()])
    n = poll_repo(db, FakeGitHubClient([EMPTY_PUSH_EVENT], etag="Z"), repo, notifier)
    assert n == 0
    assert db.query(GitHubEvent).count() == 0
    assert db.query(Notification).count() == 0


def test_poll_records_notifications():
    db = _session()
    repo = _repo(db)
    # Simulate a repo that has already been baselined (not the first poll).
    repo.last_polled_at = dt.datetime(2020, 1, 1, tzinfo=dt.timezone.utc)
    db.commit()
    notifier = Notifier([DashboardChannel()])
    poll_repo(db, FakeGitHubClient(_fresh(SAMPLE_EVENTS)), repo, notifier)
    notes = db.query(Notification).all()
    assert len(notes) == 3
    assert all(n.channel == "dashboard" and n.delivered for n in notes)
    assert all(n.category == "github" for n in notes)


# ── old events must not become notifications ──────────────────────────

def _iso(minutes_ago: int) -> str:
    ts = dt.datetime.now(dt.timezone.utc) - dt.timedelta(minutes=minutes_ago)
    return ts.strftime("%Y-%m-%dT%H:%M:%SZ")


def _event(gh_id: str, minutes_ago: int, actor="alice", etype="IssuesEvent") -> dict:
    return {
        "id": gh_id, "type": etype, "actor": {"login": actor}, "repo": {"name": "octo/demo"},
        "created_at": _iso(minutes_ago),
        "payload": {"action": "opened", "issue": {"number": int(gh_id), "title": f"issue {gh_id}",
                                                  "html_url": f"https://github.com/octo/demo/issues/{gh_id}"}},
    }


def _fresh(events: list[dict], minutes_ago: int = 5) -> list[dict]:
    """The same events, but happening just now."""
    return [{**e, "created_at": _iso(minutes_ago)} for e in events]


def _baselined(db):
    repo = _repo(db)
    repo.last_polled_at = dt.datetime(2020, 1, 1, tzinfo=dt.timezone.utc)   # not the first poll
    db.commit()
    return repo


class Recorder:
    """A channel that remembers what it was asked to send."""

    name = "recorder"

    def __init__(self):
        self.sent = []

    def send(self, title, body):
        self.sent.append((title, body))
        return True, None


def test_events_from_while_the_bot_was_off_are_stored_but_not_announced():
    db = _session()
    repo = _baselined(db)
    rec = Recorder()
    events = [_event("1", 30 * 60), _event("2", 5 * 60), _event("3", 3)]   # 30 h ago, 5 h ago, 3 min ago
    n = poll_repo(db, FakeGitHubClient(events), repo, Notifier([rec]))
    assert n == 3 and db.query(GitHubEvent).count() == 3        # all kept for /today, /github, /stats
    assert len(rec.sent) == 1 and "issue 3" in rec.sent[0][0] + rec.sent[0][1]   # only the fresh one alerts


def test_the_limit_is_configurable_and_zero_means_no_limit(monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "github_notify_max_age_minutes", 600)       # 10 h
    db = _session()
    repo = _baselined(db)
    rec = Recorder()
    poll_repo(db, FakeGitHubClient([_event("1", 30 * 60), _event("2", 5 * 60)]), repo, Notifier([rec]))
    assert len(rec.sent) == 1                                                 # the 5 h one, not the 30 h one

    monkeypatch.setattr(settings, "github_notify_max_age_minutes", 0)
    db2 = _session()
    repo2 = _baselined(db2)
    rec2 = Recorder()
    poll_repo(db2, FakeGitHubClient([_event("1", 30 * 60), _event("2", 5 * 60)]), repo2, Notifier([rec2]))
    assert len(rec2.sent) == 2


def test_old_events_never_alert_on_a_later_poll_either():
    db = _session()
    repo = _baselined(db)
    rec = Recorder()
    old = [_event(str(i), 48 * 60) for i in range(1, 4)]
    poll_repo(db, FakeGitHubClient(old, etag="A"), repo, Notifier([rec]))
    repo.etag = None
    db.commit()
    poll_repo(db, FakeGitHubClient(old, etag="B"), repo, Notifier([rec]))     # same events again
    assert rec.sent == [] and db.query(GitHubEvent).count() == 3


def test_a_commit_authored_days_ago_and_merged_now_is_silent_but_the_push_alerts():
    db = _session()
    repo = _baselined(db)
    rec = Recorder()
    old_commit = {
        "sha": "abc123def456", "html_url": "https://github.com/octo/demo/commit/abc123d",
        "commit": {"author": {"name": "Alice", "date": _iso(3 * 24 * 60)}, "message": "old work"},
        "author": {"login": "alice", "type": "User"},
    }
    push = {"id": "9", "type": "PushEvent", "actor": {"login": "alice"}, "repo": {"name": "octo/demo"},
            "created_at": _iso(2),
            "payload": {"ref": "refs/heads/main", "size": 1, "commits": [{"message": "old work"}]}}
    poll_repo(db, FakeGitHubClient([push], commits=[old_commit]), repo, Notifier([rec]))
    assert db.query(GitHubEvent).count() == 2                     # both stored
    assert len(rec.sent) == 1 and "pushed 1 commit" in rec.sent[0][0]


def test_a_burst_becomes_one_digest_not_a_flood():
    db = _session()
    repo = _baselined(db)
    rec = Recorder()
    burst = [_event(str(i), 4, actor="alice" if i % 3 else "bob") for i in range(1, 13)]   # 12 fresh events
    poll_repo(db, FakeGitHubClient(burst), repo, Notifier([rec]))
    assert db.query(GitHubEvent).count() == 12
    assert len(rec.sent) == 1                                     # one message, not twelve
    title, body = rec.sent[0]
    assert "12 ta yangi hodisa" in title
    assert "octo/demo: 12" in body and "alice 8" in body and "bob 4" in body and "/github" in body


def test_small_batches_still_alert_one_by_one():
    db = _session()
    repo = _baselined(db)
    rec = Recorder()
    poll_repo(db, FakeGitHubClient([_event(str(i), 4) for i in range(1, 6)]), repo, Notifier([rec]))
    assert len(rec.sent) == 5                                     # exactly the threshold: still individual


def test_events_and_commits_of_one_poll_are_counted_together_for_the_digest():
    db = _session()
    repo = _baselined(db)
    rec = Recorder()
    events = [_event(str(i), 4) for i in range(1, 4)]
    commits = [{
        "sha": f"sha{i:03d}aaaaaaa", "html_url": f"https://github.com/octo/demo/commit/{i}",
        "commit": {"author": {"name": "A", "date": _iso(3)}, "message": f"c{i}"},
        "author": {"login": "alice", "type": "User"},
    } for i in range(4)]
    poll_repo(db, FakeGitHubClient(events, commits=commits), repo, Notifier([rec]))
    assert len(rec.sent) == 1 and "7 ta yangi hodisa" in rec.sent[0][0]


def test_digest_lists_the_busiest_repos_and_how_many_are_left():
    db = _session()
    events = []
    for r in range(7):
        for i in range(r + 1):
            events.append(GitHubEvent(
                gh_id=f"{r}-{i}", repo_full_name=f"o/repo{r}", type="Commit", actor_login="me",
                actor_type="human", title="t", created_at=dt.datetime.now(dt.timezone.utc),
                ingested_at=dt.datetime.now(dt.timezone.utc)))
    rec = Recorder()
    Notifier([rec]).notify_github_digest(db, events)
    title, body = rec.sent[0]
    assert "28 ta yangi hodisa" in title
    assert body.splitlines()[0].startswith("o/repo6: 7")          # busiest first
    assert "va yana 2 ta repo" in body


def test_naive_datetimes_from_the_database_are_handled():
    from app.integrations.github.poller import _is_fresh

    naive_recent = dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) - dt.timedelta(minutes=5)
    naive_old = dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) - dt.timedelta(days=2)
    assert _is_fresh(naive_recent) and not _is_fresh(naive_old)


def test_first_poll_stays_completely_silent_even_for_fresh_events():
    db = _session()
    repo = _repo(db)                                              # never polled
    rec = Recorder()
    poll_repo(db, FakeGitHubClient([_event("1", 1), _event("2", 1)]), repo, Notifier([rec]))
    assert rec.sent == [] and db.query(GitHubEvent).count() == 2
