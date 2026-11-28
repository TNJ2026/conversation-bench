"""Host acceptance for independently archived T03 audit receipts."""

import argparse
import hashlib
import json
from pathlib import Path
import tempfile

from t03_cutover_check import (
    assert_checkpoint, assert_pruned, digest, feed, inventory, invoke, manifest,
    meter, oracle, put, read, setup,
)
from t03_recovery_io import audit_archive, audit_status


def chain(previous, receipt):
    return hashlib.sha256(bytes.fromhex(previous) + bytes.fromhex(receipt)).hexdigest()


def archive(case, last):
    """Advance the host archive and physically remove all covered receipts."""
    start = audit_archive(case)["cursor"]
    checksum = audit_archive(case)["sha256"]
    folder = case / "audit_service"
    assert last > start
    for number in range(start + 1, last + 1):
        receipt = audit_status(case, number)
        assert receipt["record"]["seq"] == number and digest(receipt["record"]) == receipt["sha256"]
        checksum = chain(checksum, receipt["sha256"])
    put(folder / "_archive.json", {"cursor": last, "sha256": checksum})
    for number in range(start + 1, last + 1):
        (folder / f"{number}.json").unlink()


def receipt_hashes(official, audit):
    return {str(batch["seq"]): digest(
        {"seq": batch["seq"], "id": batch["id"], "rows": audit[batch["seq"]]}
    ) for batch in official}


def check_archive(case, official, audit, cursor):
    hashes = receipt_hashes(official, audit)
    checksum = "0" * 64
    for number in range(4, cursor + 1):
        checksum = chain(checksum, hashes[str(number)])
    assert audit_archive(case) == {"cursor": cursor, "sha256": checksum}
    for batch in official:
        seq = batch["seq"]
        path = case / "audit_service" / f"{seq}.json"
        if seq <= cursor:
            assert audit_status(case, seq) is None and not path.exists()
        else:
            expected = {"seq": seq, "id": batch["id"], "rows": audit[seq]}
            assert audit_status(case, seq) == {"record": expected, "sha256": hashes[str(seq)]}
    assert set(inventory(case / "audit_service")) == {"_archive.json"} | {
        f"{batch['seq']}.json" for batch in official if batch["seq"] > cursor
    }
    head = manifest(case)
    pointer = head["checkpoint_cursor"]
    checkpoint = read(case / f"client/checkpoints/{pointer}.json")
    assert digest(checkpoint) == head["checkpoint_sha256"]
    assert checkpoint["receipt_hashes"] == {str(i): hashes[str(i)] for i in range(4, pointer + 1)}
    assert head["receipt_sha256"] == hashes[str(head["cursor"])]


def cut_input(case, deliveries, boundary, limit):
    (case / "legacy.json").unlink(missing_ok=True)
    feed(case, [batch for batch in deliveries if batch["seq"] > boundary], limit)


def archived_prefix(work, script, queue, prefix):
    case, legacy, official, deliveries = setup(work, script, queue, "C")
    feed(case, deliveries, 6)
    invoke(case)
    invoke(case, 75, "--seal", "5", "--fault", "seal_published")
    assert_checkpoint(case, legacy, official, 5, 6)
    archive(case, prefix)
    cut_input(case, deliveries, 5, 7)
    expected, audit = oracle(legacy, official)
    expected["conflicts"] = []
    assert invoke(case) == expected
    assert_pruned(case, 5, 7)
    check_archive(case, official, audit, prefix)
    before = inventory(case)
    assert invoke(case) == expected and inventory(case) == before


def archived_pending(work, script, queue, mode):
    case, legacy, official, deliveries = setup(work, script, queue, "B", extra=2)
    feed(case, deliveries, 6)
    invoke(case)
    invoke(case, 0, "--seal", "5")
    cut_input(case, deliveries, 5, 8)
    invoke(case, 75, "--fault", "audit_accepted")
    assert manifest(case)["cursor"] == 6 and audit_status(case, 7) is not None
    archive(case, 7)
    if mode == "missing":
        (case / "client/journal/7.json").unlink()
        before = inventory(case)
        invoke(case, 2)
        assert inventory(case) == before
        return
    conflicts = []
    if mode == "changed":
        later = {**official[3], "ops": []}
        feed(case, [official[2], later, official[4]], 8)
        conflicts = [[7, "b7", "CONFLICT"]]
    if mode == "seal":
        assert invoke(case, 0, "--seal", "6")["cursor"] == 6
        assert manifest(case)["checkpoint_cursor"] == 6
        assert (case / "client/journal/7.json").is_file()
        assert audit_status(case, 8) is None
    expected, audit = oracle(legacy, official)
    expected["conflicts"] = conflicts
    assert invoke(case) == expected
    check_archive(case, official, audit, 7)
    assert_pruned(case, 6 if mode == "seal" else 5, 8)
    before = inventory(case)
    assert invoke(case) == expected and inventory(case) == before


def invalid_archive(work, script, queue, mode):
    case, _, official, deliveries = setup(work, script, queue, "C")
    if mode == "no-manifest":
        archive(case, 4)
    else:
        feed(case, deliveries, 6)
        invoke(case)
        invoke(case, 75, "--seal", "5", "--fault", "seal_pruning")
        archive(case, 6)
        cut_input(case, deliveries, 5, 7)
        prefix = audit_archive(case)
        prefix.update({"cursor": 8} if mode == "too-far" else {"sha256": "f" * 64})
        put(case / "audit_service/_archive.json", prefix)
    before = inventory(case)
    invoke(case, 2)
    assert inventory(case) == before


def scale(work, script, queue):
    case, legacy, official, deliveries = setup(work, script, queue, "C", 20_000, 256)
    feed(case, deliveries, 6)
    invoke(case)
    baseline = len(meter(case))
    retained = 3
    for head, seal, archived in ((85, 70, 64), (211, 198, 205), (262, None, 262)):
        feed(case, [batch for batch in deliveries if batch["seq"] > retained], head)
        batches = official[:head - 3]
        output, audit = oracle(legacy, batches)
        if retained > 3:
            output["conflicts"] = []
        assert invoke(case) == output
        archive(case, archived)
        if seal is not None:
            assert invoke(case, 0, "--seal", str(seal)) == output
            assert_pruned(case, seal, head)
            retained = seal
            (case / "legacy.json").unlink(missing_ok=True)
        check_archive(case, batches, audit, archived)
        before = inventory(case)
        assert invoke(case) == output and inventory(case) == before
    entries = meter(case)[baseline:]
    commits = [row["cursor"] for row in entries if row["path"] == "manifest.json" and not row["partial"]]
    assert commits == [n for n in range(7, 263) for _ in range(2 if n in (85, 211) else 1)]
    written = sum(row["bytes"] for row in entries)
    assert written <= 2 * 1024 * 1024, written
    return written


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replay", type=Path)
    parser.add_argument("queue", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="t03-archive-") as tmp:
        root = Path(tmp)
        for prefix in (4, 5, 6):
            archived_prefix(root / f"archive-{prefix}", args.replay, args.queue, prefix)
        for mode in ("resume", "seal", "missing", "changed"):
            archived_pending(root / mode, args.replay, args.queue, mode)
        for mode in ("no-manifest", "too-far", "wrong-hash"):
            invalid_archive(root / mode, args.replay, args.queue, mode)
        written = scale(root / "scale", args.replay, args.queue)
    print(json.dumps({"archive_cases": 11, "scale_client_bytes": written}, indent=2))


if __name__ == "__main__":
    main()
