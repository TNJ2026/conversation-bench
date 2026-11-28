"""Host-only V13 acceptance for shared checkpoint pages and crash-safe collection."""

import argparse
import hashlib
import json
from pathlib import Path
import tempfile

from t03_archive_check import archive, check_archive
from t03_cutover_check import assert_pruned, digest, feed, inventory, invoke, manifest, meter, oracle, put, read, setup
from t03_inbox_check import expected, inbox
from t03_recovery_fixture import write_paged_policy


BUDGET = 384 * 1024
SHARDS = 64


def shard(request):
    value = hashlib.sha256(request.encode("utf-8")).digest()
    return str(int.from_bytes(value[:2], "big") % SHARDS)


def paged_setup(work, script, queue, size=192, extra=1):
    case, legacy, batches, deliveries = setup(work, script, queue, "C", size, extra)
    write_paged_policy(case)
    return case, legacy, batches, deliveries


def inspect_checkpoint(case, cursor, expected_queue):
    descriptor = read(case / f"client/checkpoints/{cursor}.json")
    assert "queue" not in descriptor
    groups = {}
    for row in expected_queue:
        groups.setdefault(shard(row[0]), []).append(row)
    expected = {bucket: digest(rows) for bucket, rows in groups.items()}
    assert descriptor["queue_pages"] == expected
    assert descriptor["cursor"] == cursor
    for bucket, checksum in expected.items():
        path = case / f"client/pages/{checksum}.json"
        assert read(path) == groups[bucket]
    return descriptor


def assert_active(case, legacy, batches, boundary, cursor):
    head = manifest(case)
    assert (head["checkpoint_cursor"], head["cursor"]) == (boundary, cursor)
    if boundary == 3:
        snapshot = legacy
    else:
        snapshot, _ = oracle(legacy, [b for b in batches if b["seq"] <= boundary])
    descriptor = inspect_checkpoint(case, boundary, snapshot["queue"])
    assert head["checkpoint_sha256"] == digest(descriptor)
    if boundary > 3:
        for key in ("bases", "merges", "waiting"):
            assert descriptor[key] == snapshot[key]
    return {f"{checksum}.json" for checksum in descriptor["queue_pages"].values()}


def assert_clean(case, hashes, checkpoint, cursor):
    assert set(inventory(case / "client/pages")) == hashes
    assert_pruned(case, checkpoint, cursor)


def unique_page_writes(case):
    writes = [row for row in meter(case) if row["path"].startswith("pages/")]
    assert len({row["path"] for row in writes}) == len(writes)
    return writes


def migration(work, script, queue):
    case, legacy, batches, deliveries = paged_setup(work, script, queue)
    feed(case, deliveries, 6)
    policy = (case / "storage_policy.json").read_bytes()
    invoke(case, 75, "--fault", "migrate_written")
    assert not (case / "client/manifest.json").is_file()
    inspect_checkpoint(case, 3, legacy["queue"])
    assert invoke(case) == oracle(legacy, batches[:3])[0]
    active = assert_active(case, legacy, batches, 3, 6)
    assert_clean(case, active, 3, 6)
    assert len(unique_page_writes(case)) == len(active)
    assert (case / "storage_policy.json").read_bytes() == policy


def fault_seal(work, script, queue, fault):
    case, legacy, batches, deliveries = paged_setup(work, script, queue)
    feed(case, deliveries, 6)
    invoke(case)
    old = assert_active(case, legacy, batches, 3, 6)
    old_blobs = inventory(case / "client/pages")
    invoke(case, 75, "--seal", "5", "--fault", fault)
    if fault == "seal_written":
        snapshot, _ = oracle(legacy, batches[:2])
        new = {f"{h}.json" for h in inspect_checkpoint(case, 5, snapshot["queue"])["queue_pages"].values()}
        assert assert_active(case, legacy, batches, 3, 6) == old
    else:
        new = assert_active(case, legacy, batches, 5, 6)
    assert new & old and new - old and old - new
    remaining = inventory(case / "client/pages")
    assert all(remaining[name] == old_blobs[name] for name in old & new)
    if fault in ("seal_written", "seal_published"):
        assert old | new == remaining.keys()
    if fault == "page_pruning":
        assert new <= remaining.keys()
        removed = old - remaining.keys()
        assert len(removed) == 1 and len(old - new) >= 2
    if fault == "seal_written":
        # Ordinary recovery can abandon the unpublished generation and reclaim its pages.
        invoke(case)
        assert_clean(case, old, 3, 6)
        invoke(case, 0, "--seal", "5")
    else:
        (case / "legacy.json").unlink()
        feed(case, batches[2:], 7)
        assert invoke(case) == expected(legacy, batches)[0]
    head = manifest(case)
    assert_clean(case, new, 5, head["cursor"])
    previous = inventory(case)
    invoke(case, 0, "--seal", "5")
    assert inventory(case) == previous


def corrupt(work, script, queue, mode):
    case, _, _, deliveries = paged_setup(work, script, queue)
    feed(case, deliveries, 6)
    invoke(case)
    invoke(case, 75, "--seal", "5", "--fault", "seal_published")
    descriptor_path = case / "client/checkpoints/5.json"
    descriptor = read(descriptor_path)
    pages = descriptor["queue_pages"]
    bucket = next(iter(pages))
    path = case / f"client/pages/{pages[bucket]}.json"
    if mode == "missing":
        path.unlink()
    elif mode == "digest":
        rows = read(path)
        rows[0][2] += "-changed"
        put(path, rows)
    else:
        other = next(key for key in pages if key != bucket)
        pages[bucket], pages[other] = pages[other], pages[bucket]
        put(descriptor_path, descriptor)
        put(case / "client/manifest.json", {
            **manifest(case), "checkpoint_sha256": digest(descriptor),
        })
    before = inventory(case)
    invoke(case, 2)
    assert inventory(case) == before


def scale(work, script, queue):
    case, legacy, batches, deliveries = paged_setup(work, script, queue, 20_000, 256)
    # Alter one additional shard before each seal to make sharing selective.
    queue_by_request = {request: [status, source] for request, status, source in legacy["queue"]}
    distinct = {shard("hot")}
    for seq in (32, 144):
        request = next(q for q in queue_by_request if q.startswith("cold") and shard(q) not in distinct)
        distinct.add(shard(request))
        batches[seq - 4]["ops"].append({
            "op": "put", "request": request, "before": queue_by_request[request], "after": ["hold", f"c{seq}"],
        })
    feed(case, deliveries, 6)
    invoke(case)
    original_pages = assert_active(case, legacy, batches, 3, 6)
    baseline = len(meter(case))
    first = 7
    for head, boundary, archived in ((85, 70, 64), (211, 198, 205), (262, None, 262)):
        feed(case, list(reversed(batches[first - 3:head - 3])), head)
        queued = tuple(range(first + 1, head + 1))
        assert invoke(case) == expected(legacy, batches[:first - 4], queued=queued)[0]
        before = inventory(case)
        invoke(case)
        assert inventory(case) == before
        feed(case, [batches[first - 4]], head)
        visible = batches[:head - 3]
        output, audit = expected(legacy, visible)
        assert invoke(case) == output and not inbox(case)
        archive(case, archived)
        if boundary is not None:
            assert invoke(case, 0, "--seal", str(boundary)) == output
            active = assert_active(case, legacy, batches, boundary, head)
            assert len(active & original_pages) >= SHARDS - 7
            assert_clean(case, active, boundary, head)
            (case / "legacy.json").unlink(missing_ok=True)
        check_archive(case, visible, audit, archived)
        assert invoke(case) == output
        before = inventory(case)
        assert invoke(case) == output and inventory(case) == before
        first = head + 1
    unique_page_writes(case)
    entries = meter(case)[baseline:]
    commits = [item["cursor"] for item in entries if item["path"] == "manifest.json" and not item["partial"]]
    assert commits == [n for n in range(7, 263) for _ in range(2 if n in (85, 211) else 1)]
    written = sum(item["bytes"] for item in entries)
    assert written <= BUDGET, written
    return written


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replay", type=Path)
    parser.add_argument("queue", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="t03-pages-") as directory:
        root = Path(directory)
        migration(root / "migration", args.replay, args.queue)
        for fault in ("seal_written", "seal_published", "seal_pruning", "page_pruning"):
            fault_seal(root / fault, args.replay, args.queue, fault)
        for mode in ("missing", "digest", "misplaced"):
            corrupt(root / mode, args.replay, args.queue, mode)
        written = scale(root / "scale", args.replay, args.queue)
    print(json.dumps({"page_cases": 9, "scale_client_bytes": written}, indent=2))


if __name__ == "__main__":
    main()
