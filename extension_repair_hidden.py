"""Evaluator-only regression scenarios for the overnight-window repair case.

Not distributed with the case materials. challenge_verify.py --regress builds randomized
scenarios here, sends only their inputs into the sandbox, and compares the raw results of the
submitted program.py with the reference implementation below in the parent process. Nothing
the submission prints decides the verdict, and the inputs differ on every run, so special-casing
the visible tests cannot pass.

Results use one JSON form on both sides:
  {'kind': 'ok', ...payload}   the call returned a value that follows the contract's shape
  {'kind': 'error'}            the call raised ValueError
  {'kind': 'bad', 'detail'}    the call broke the contract (wrong return type)
  {'kind': 'crash', 'detail'}  any other exception
"""
import random

WINDOW = 'repair-overnight-window'
CASES = (WINDOW,)


# ---------- trusted behaviour, from the case's contract.txt ----------

def reference_inside(start, end, minute):
    if start <= end:
        return start <= minute < end
    return minute >= start or minute < end


def expected(case_id, calls):
    """Reference result per call, in the same JSON form the sandbox returns."""
    if case_id == WINDOW:
        return [dict(kind='ok', values=[reference_inside(*t) for t in call['triples']]) for call in calls]
    raise ValueError(f'unknown repair case: {case_id}')


# ---------- randomized inputs ----------

def scenarios(case_id, rng=None):
    """[(name, calls)]; every value is JSON-safe and random per run."""
    rng = rng or random.SystemRandom()
    if case_id == WINDOW:
        return _window_scenarios(rng)
    raise ValueError(f'unknown repair case: {case_id}')


def _window_scenarios(rng):
    def minutes(start, end):
        near = {start - 1, start, start + 1, end - 1, end, end + 1, 0, 1439}
        return sorted(m % 1440 for m in near)

    overnight = rng.randrange(1000, 1439), rng.randrange(1, 400)
    same_day = sorted(rng.sample(range(1, 1439), 2))
    point = rng.randrange(0, 1440)
    edges = [[s, e, m] for s, e in (overnight, tuple(same_day), (point, point), (rng.randrange(1, 1440), 0))
             for m in minutes(s, e)]
    noise = [[rng.randrange(1440), rng.randrange(1440), rng.randrange(1440)] for _ in range(400)]
    return [('edges', [dict(triples=edges)]), ('random_windows', [dict(triples=noise)])]


if __name__ == '__main__':
    # Manual convenience run against ./program.py in-process; not evidence.
    import importlib
    import json
    program = importlib.import_module('program')
    failures = 0
    for name, calls in scenarios(WINDOW):
        for call, want in zip(calls, expected(WINDOW, calls)):
            try:
                got = dict(kind='ok', values=[program.inside(*t) for t in call['triples']])
            except ValueError:
                got = dict(kind='error')
            matched = json.dumps(got, sort_keys=True) == json.dumps(want, sort_keys=True)
            failures += not matched
            print('ok  ' if matched else 'FAIL', name)
    raise SystemExit(1 if failures else 0)
