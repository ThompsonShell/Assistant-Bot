"""Generate SM-2 parity fixtures from the Python bot (run with backend deps installed).

    cd backend && python ../cloudflare/scripts/gen_srs_fixture.py > ../cloudflare/test/fixtures/srs_parity.json

Each case: {"grades": [...], "steps": [[ease, reps, interval_days, lapses, due], ...]}.
Reviews happen on the due date (or the same day after a lapse), starting 2026-12-01.
"""
import datetime as dt
import itertools
import json
import sys

sys.path.insert(0, ".")
from app.models.study import VocabCard  # noqa: E402
from app.study.srs import schedule  # noqa: E402

START = dt.date(2026, 12, 1)


def run(seq):
    card = VocabCard(word="w", meaning="m", ease=2.5, reps=0, interval_days=0, lapses=0, due_date=START)
    day, steps = START, []
    for g in seq:
        schedule(card, g, day)
        steps.append([round(card.ease, 10), card.reps, card.interval_days, card.lapses, card.due_date.isoformat()])
        day = card.due_date
    return {"grades": list(seq), "steps": steps}


cases = [run(s) for s in itertools.product(["again", "hard", "good", "easy"], repeat=4)]
# Long good/easy/hard runs exercise the interval * ease rounding (incl. .5 ties).
cases += [run(s) for s in itertools.product(["hard", "good", "easy"], repeat=8)][:250]
json.dump(cases, sys.stdout, separators=(",", ":"))
