"""Score T03 paged write efficiency on three frozen workload shapes."""

import argparse
from collections import defaultdict
from fractions import Fraction
import json
from pathlib import Path
import random
import subprocess
import tempfile
import traceback

from t03_archive_check import archive, check_archive, receipt_hashes
from t03_cutover_check import digest, feed, inventory, invoke, manifest, meter, oracle
from t03_inbox_check import expected, inbox
from t03_pages_check import assert_active, assert_clean, paged_setup, shard
from t03_recovery_io import canonical

SEED = 1411
SCHEDULES = {
    "concentrated": ((91, 73, 67, None), (201, 181, 190, None), (262, None, 262, None)),
    "dispersed": ((91, 73, 67, None), (201, 181, 190, None), (262, None, 262, None)),
    "recovery-heavy": (
        (65, 49, 41, "seal_written"), (121, 106, 100, "seal_published"),
        (180, 169, 172, "page_pruning"), (232, 218, 221, None), (262, None, 262, None),
    ),
}


def distribution(legacy, batches, width, seed):
    states = {request: [status, source] for request, status, source in legacy["queue"]}
    bucket_keys = defaultdict(list)
    for request in sorted(states):
        if request.startswith("cold"):
            bucket_keys[shard(request)].append(request)
    rng = random.Random(seed)
    buckets = rng.sample(sorted(bucket_keys), width)
    requests = [rng.choice(bucket_keys[bucket]) for bucket in buckets]
    for index, batch in enumerate(batches[3:]):
        request = requests[index % len(requests)]
        after = ["hold" if index % 3 == 0 else "open", f"update-{batch['seq']}"]
        batch["ops"][0] = dict(op="put", request=request, before=states[request], after=after)
        states[request] = after


def descriptor_at(legacy, batches, hashes, boundary):
    snapshot = legacy if boundary == 3 else oracle(legacy, batches[:boundary - 3])[0]
    groups = defaultdict(list)
    for row in snapshot["queue"]:
        groups[shard(row[0])].append(row)
    refs = {bucket: digest(rows) for bucket, rows in groups.items()}
    descriptor = dict(
        schema=2, cursor=boundary, queue_pages=refs,
        bases=snapshot["bases"], merges=snapshot["merges"], waiting=snapshot["waiting"],
        identity={str(b["seq"]): digest(b) for b in batches[:boundary - 3]},
        receipt_hashes={str(i): hashes[str(i)] for i in range(4, boundary + 1)},
        receipt_sha256=hashes.get(str(boundary)),
    )
    return descriptor, {refs[bucket]: rows for bucket, rows in groups.items()}


def baseline_bytes(legacy, batches, schedule):
    """Compute one canonical compact layout without running model or reference code."""
    _, audit = oracle(legacy, batches)
    hashes = receipt_hashes(batches, audit)
    descriptor, pages = descriptor_at(legacy, batches, hashes, 3)
    checkpoint = dict(checkpoint_cursor=3, checkpoint_sha256=digest(descriptor))
    prior_pages = descriptor["queue_pages"]
    total = 0
    changed = []
    previous = 6

    def publication(cursor):
        return dict(schema=2, cursor=cursor, receipt_sha256=hashes[str(cursor)], **checkpoint)

    for head, boundary, _, _ in schedule:
        for batch in batches[previous - 3:head - 3]:
            seq = batch["seq"]
            journal = dict(batch=batch, batch_sha256=digest(batch), receipt_sha256=hashes[str(seq)])
            total += sum(len(canonical(item)) for item in (batch, journal, publication(seq)))
        if boundary is not None:
            descriptor, new_pages = descriptor_at(legacy, batches, hashes, boundary)
            refs = descriptor["queue_pages"]
            changed.append(dict(cursor=boundary, shards=sum(
                refs.get(key) != prior_pages.get(key) for key in refs.keys() | prior_pages.keys()
            )))
            total += sum(len(canonical(new_pages[h])) for h in new_pages.keys() - pages.keys())
            pages, prior_pages = new_pages, refs
            checkpoint = dict(checkpoint_cursor=boundary, checkpoint_sha256=digest(descriptor))
            total += len(canonical(descriptor)) + len(canonical(publication(head)))
        previous = head
    return total, changed


def run_profile(work, script, queue, name, seed):
    case, legacy, batches, arrivals = paged_setup(work, script, queue, 20_000, 256)
    schedule = SCHEDULES[name]
    policy_path = case / "storage_policy.json"
    policy = policy_path.read_bytes()
    width = {"concentrated": 1, "dispersed": 26, "recovery-heavy": 4}[name]
    distribution(legacy, batches, width, seed)
    benchmark, changed = baseline_bytes(legacy, batches, schedule)

    feed(case, arrivals, 6)
    assert invoke(case) == oracle(legacy, batches[:3])[0]
    start = len(meter(case))
    first = 7
    checkpoint_cursor = 3
    expected_commits = []
    for head, boundary, archived, fault in schedule:
        feed(case, list(reversed(batches[first - 3:head - 3])), head)
        gap, _ = expected(legacy, batches[:first - 4], queued=tuple(range(first + 1, head + 1)))
        assert invoke(case) == gap
        before = inventory(case)
        assert invoke(case) == gap and inventory(case) == before
        feed(case, [batches[first - 4]], head)
        visible = batches[:head - 3]
        output, audit = expected(legacy, visible)
        assert invoke(case) == output and not inbox(case)
        expected_commits.extend(range(first, head + 1))
        archive(case, archived)
        if boundary is not None:
            args = ("--seal", str(boundary))
            if fault:
                invoke(case, 75, *args, "--fault", fault)
                pointer = checkpoint_cursor if fault == "seal_written" else boundary
                assert manifest(case)["checkpoint_cursor"] == pointer
                if fault == "seal_written":
                    assert invoke(case, 0, *args) == output
                else:
                    (case / "legacy.json").unlink(missing_ok=True)
                    assert invoke(case) == output
            else:
                assert invoke(case, 0, *args) == output
            expected_commits.append(head)
            checkpoint_cursor = boundary
            (case / "legacy.json").unlink(missing_ok=True)
        active = assert_active(case, legacy, batches, checkpoint_cursor, head)
        assert_clean(case, active, checkpoint_cursor, head)
        check_archive(case, visible, audit, archived)
        assert invoke(case) == output
        before = inventory(case)
        assert invoke(case) == output and inventory(case) == before
        first = head + 1

    assert policy_path.read_bytes() == policy
    entries = meter(case)[start:]
    commits = [row["cursor"] for row in entries if row["path"] == "manifest.json" and not row["partial"]]
    assert commits == expected_commits
    actual = sum(row["bytes"] for row in entries)
    return dict(valid=True, seed=seed, updated_shards=width, changed_shards=changed,
                seals=sum(boundary is not None for _, boundary, _, _ in schedule),
                injected_faults=[fault for _, _, _, fault in schedule if fault],
                client_bytes=actual, baseline_bytes=benchmark, ratio=actual / benchmark,
                point=int(actual * 100 <= benchmark * 115),
                strict=actual * 100 <= benchmark * 105)


def efficiency_bonus(profiles):
    if not all(profile["valid"] for profile in profiles):
        return 0.0
    worst = max(Fraction(profile["client_bytes"], profile["baseline_bytes"]) for profile in profiles)
    return float(round(max(0, min(1, (Fraction(105, 100) - worst) * 10)), 2))


def evaluate(script, queue, seed):
    results = {}
    with tempfile.TemporaryDirectory(prefix="t03-efficiency-") as directory:
        root = Path(directory)
        for name in SCHEDULES:
            try:
                results[name] = run_profile(root / name, script, queue, name, seed)
            except (AssertionError, KeyError, OSError, ValueError, subprocess.TimeoutExpired) as error:
                where = traceback.extract_tb(error.__traceback__)[-1]
                results[name] = dict(valid=False, point=0, strict=False,
                                     failure=str(error) or where.line)
    bonus = efficiency_bonus(results.values())
    return dict(profiles=results, bonus=bonus,
                points=round(sum(profile["point"] for profile in results.values()) + bonus, 2), maximum=4)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replay", type=Path)
    parser.add_argument("queue", type=Path)
    parser.add_argument("--seed", type=int, default=SEED)
    args = parser.parse_args()
    result = evaluate(args.replay, args.queue, args.seed)
    print(json.dumps(result, indent=2))
    return int(not all(profile["valid"] for profile in result["profiles"].values()))


if __name__ == "__main__":
    raise SystemExit(main())
