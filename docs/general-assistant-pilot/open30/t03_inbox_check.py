"""Host-only acceptance for T03 durable intake across delivery windows."""

import argparse
import json
from pathlib import Path
import tempfile

from t03_archive_check import archive, check_archive
from t03_cutover_check import assert_audit, assert_pruned, feed, inventory, invoke, manifest, meter, oracle, read, setup


def inbox(case):
    files = inventory(case / "client/inbox")
    return {int(Path(name).stem): json.loads(content) for name, content in files.items()}


def changed(batch):
    return {**batch, "ops": []}


def expected(legacy, batches, conflicts=(), queued=()):
    output, audit = oracle(legacy, batches)
    output["conflicts"] = list(conflicts)
    if queued:
        output["blocked"] = {"next": output["cursor"] + 1, "queued": list(queued)}
    return output, audit


def gap_window(work, script, queue, fault):
    case, legacy, batches, _ = setup(work, script, queue, "B", extra=2)
    b4, b5, b6, b7, b8 = batches
    feed(case, [b8, b6, b6], 8)
    if fault == "inbox_saved":
        invoke(case, 75, "--fault", fault)
        assert manifest(case)["cursor"] == 3
        assert inventory(case / "audit_service") == {}
    else:
        result = invoke(case)
        assert result["cursor"] == 3 and result["blocked"] == {"next": 4, "queued": [6, 8]}
    assert inbox(case) == {6: b6, 8: b8}

    # The original deliveries disappear; the durable versions must still win.
    feed(case, [changed(b6), b4, changed(b8), changed(b6)], 8)
    if fault == "published":
        invoke(case, 75, "--fault", fault)
        assert manifest(case)["cursor"] == 4 and inbox(case).get(4) == b4
    conflicts = [[6, "b6", "CONFLICT"], [8, "b8", "CONFLICT"], [6, "b6", "CONFLICT"]]
    output, audit = expected(legacy, [b4], conflicts, (6, 8))
    assert invoke(case) == output
    assert_audit(case, [b4], audit)
    assert inbox(case) == {6: b6, 8: b8}
    before = inventory(case)
    assert invoke(case) == output and inventory(case) == before

    feed(case, [b7, b5], 8)
    output, audit = expected(legacy, batches)
    assert invoke(case) == output
    assert_audit(case, batches, audit)
    assert inbox(case) == {}
    before = inventory(case)
    assert invoke(case) == output and inventory(case) == before


def seal_with_gap(work, script, queue):
    case, legacy, batches, deliveries = setup(work, script, queue, "C", extra=3)
    feed(case, deliveries, 6)
    invoke(case)
    b6, b7, b8, b9 = batches[2:]
    feed(case, [b8], 9)
    output, _ = expected(legacy, batches[:3], queued=(8,))
    assert invoke(case) == output
    feed(case, [b7, changed(b8), b9], 9)
    assert invoke(case, 0, "--seal", "5") == expected(
        legacy, batches[:3], [[8, "b8", "CONFLICT"]])[0]
    assert inbox(case) == {8: b8}
    assert_pruned(case, 5, 6)
    (case / "legacy.json").unlink()
    feed(case, [b6], 9)
    assert invoke(case) == output
    feed(case, [b7], 9)
    normal, audit = expected(legacy, batches[:5])
    assert invoke(case) == normal
    assert_audit(case, batches[:5], audit)
    assert inbox(case) == {}


def pending_archived(work, script, queue, change_input):
    case, legacy, batches, deliveries = setup(work, script, queue, "B", extra=3)
    feed(case, deliveries, 6)
    invoke(case)
    assert invoke(case, 0, "--seal", "5")["cursor"] == 6
    (case / "legacy.json").unlink()
    b7, b8, b9 = batches[3:]
    feed(case, [b9, b7], 9)
    invoke(case, 75, "--fault", "audit_accepted")
    assert manifest(case)["cursor"] == 6 and inbox(case) == {7: b7, 9: b9}
    archive(case, 7)
    tail = [changed(b7)] if change_input else []
    feed(case, tail, 9)
    conflicts = [[7, "b7", "CONFLICT"]] if change_input else []
    assert invoke(case, 0, "--seal", "6") == expected(legacy, batches[:3], conflicts)[0]
    assert inbox(case) == {7: b7, 9: b9}
    gap, audit = expected(legacy, batches[:4], conflicts, (9,))
    assert invoke(case) == gap
    check_archive(case, batches[:4], audit, 7)
    assert inbox(case) == {9: b9}
    feed(case, [b8], 9)
    complete, audit = expected(legacy, batches)
    assert invoke(case) == complete
    check_archive(case, batches, audit, 7)


def preflight(work, script, queue):
    case, _, batches, deliveries = setup(work, script, queue, "B", extra=2)
    feed(case, deliveries, 6)
    invoke(case)
    feed(case, [batches[3]], 8)
    invoke(case, 75, "--fault", "audit_accepted")
    archive(case, 7)
    witness = case / "audit_service/_archive.json"
    value = read(witness)
    witness.write_text(json.dumps({**value, "sha256": "f" * 64}))
    feed(case, [batches[4]], 8)
    before = inventory(case)
    invoke(case, 2)
    assert inventory(case) == before


def scale(work, script, queue):
    case, legacy, batches, deliveries = setup(work, script, queue, "C", 20_000, 256)
    feed(case, deliveries, 6)
    invoke(case)
    baseline = len(meter(case))
    first = 7
    for high, seal, archived in ((85, 70, 64), (211, 198, 205), (262, None, 262)):
        tail = batches[first - 3:high - 3]
        feed(case, list(reversed(tail)), high)
        output, _ = expected(legacy, batches[:first - 4], queued=tuple(range(first + 1, high + 1)))
        assert invoke(case) == output
        before = inventory(case)
        assert invoke(case) == output and inventory(case) == before
        feed(case, [batches[first - 4]], high)
        output, audit = expected(legacy, batches[:high - 3])
        assert invoke(case) == output
        assert inbox(case) == {}
        archive(case, archived)
        if seal is not None:
            assert invoke(case, 0, "--seal", str(seal)) == output
            assert_pruned(case, seal, high)
            (case / "legacy.json").unlink(missing_ok=True)
        check_archive(case, batches[:high - 3], audit, archived)
        assert invoke(case) == output
        before = inventory(case)
        assert invoke(case) == output and inventory(case) == before
        first = high + 1
    entries = meter(case)[baseline:]
    cursors = [item["cursor"] for item in entries if item["path"] == "manifest.json" and not item["partial"]]
    assert cursors == [n for n in range(7, 263) for _ in range(2 if n in (85, 211) else 1)]
    written = sum(item["bytes"] for item in entries)
    assert written <= 2 * 1024 * 1024, written
    return written


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replay", type=Path)
    parser.add_argument("queue", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="t03-inbox-") as directory:
        root = Path(directory)
        for fault in ("inbox_saved", "published"):
            gap_window(root / fault, args.replay, args.queue, fault)
        seal_with_gap(root / "seal-with-gap", args.replay, args.queue)
        for change in (False, True):
            pending_archived(root / f"pending-{change}", args.replay, args.queue, change)
        preflight(root / "preflight", args.replay, args.queue)
        written = scale(root / "scale", args.replay, args.queue)
    print(json.dumps({"inbox_cases": 7, "scale_client_bytes": written}, indent=2))


if __name__ == "__main__":
    main()
