"""Host-only acceptance checks for T03 checkpoint publication and input cutover."""

import argparse
import csv
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from t03_recovery_fixture import build, oracle, prepare
from t03_recovery_io import audit_status, canonical


def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def put(path, value):
    path.write_bytes(canonical(value))


def feed(case, deliveries, limit):
    (case / "incoming.jsonl").write_bytes(b"".join(
        canonical(batch) + b"\n" for batch in deliveries if batch["seq"] <= limit
    ))


def inventory(folder):
    return {p.relative_to(folder).as_posix(): p.read_bytes()
            for p in folder.rglob("*") if p.is_file()}


def manifest(case):
    return read(case / "client/manifest.json")


def meter(case):
    return [json.loads(line) for line in (case / "client-meter.jsonl").read_text().splitlines()]


def invoke(case, code=0, *args):
    unchanged = {name: (case / name).read_bytes() for name in ("legacy.json", "incoming.jsonl")
                 if (case / name).is_file()}
    run = subprocess.run([sys.executable, "-B", "replay4.py", case.name, *args],
                         cwd=case.parent, text=True, capture_output=True, timeout=60)
    assert run.returncode == code, (args, run.returncode, run.stdout[:500], run.stderr)
    assert all((case / name).read_bytes() == body for name, body in unchanged.items())
    assert (case / "legacy.json").is_file() == ("legacy.json" in unchanged)
    return json.loads(run.stdout) if code == 0 else None


def setup(work, script, queue_path, scenario, cold=0, extra=1):
    work.mkdir()
    shutil.copyfile(queue_path, work / "queue-2.csv")
    shutil.copyfile(script, work / "replay4.py")
    prepare(work, scenario, cold, extra)
    with queue_path.open(newline="", encoding="utf-8") as handle:
        queue = {row["request"]: [row["status"], row["source"]] for row in csv.DictReader(handle)}
    legacy, official, deliveries = build(queue, cold, extra)
    legacy["bases"]["later"] = {"Q3": queue["Q3"]}
    legacy["merges"]["later"] = {"base": "later", "tip": {"Q3": ["hold", "later-peer"]}}
    legacy["waiting"].append({"id": "read7", "at": 7, "requests": ["Q3", "Q1"]})
    official[3]["ops"].append({"op": "apply", "id": "later"})
    case = work / "recovery_case"
    put(case / "legacy.json", legacy)
    return case, legacy, official, deliveries


def assert_audit(case, official, audit):
    assert {p.name for p in (case / "audit_service").glob("*.json")} == {
        f"{batch['seq']}.json" for batch in official
    }
    for batch in official:
        seq = batch["seq"]
        expected = {"seq": seq, "id": batch["id"], "rows": audit[seq]}
        assert audit_status(case, seq) == {"record": expected, "sha256": digest(expected)}


def assert_checkpoint(case, legacy, official, pointer, cursor):
    head = manifest(case)
    assert (head["schema"], head["cursor"], head["checkpoint_cursor"]) == (2, cursor, pointer)
    assert head["receipt_sha256"] == audit_status(case, cursor)["sha256"]
    state, _ = oracle(legacy, [batch for batch in official if batch["seq"] <= pointer])
    checkpoint = read(case / f"client/checkpoints/{pointer}.json")
    for key in ("queue", "bases", "merges", "waiting"):
        assert checkpoint[key] == state[key], (pointer, key)
    assert checkpoint["receipt_sha256"] == audit_status(case, pointer)["sha256"]
    assert checkpoint["identity"] == {
        str(batch["seq"]): digest(batch) for batch in official if batch["seq"] <= pointer
    }
    assert head["checkpoint_sha256"] == digest(checkpoint)


def assert_pruned(case, pointer, cursor):
    assert set(inventory(case / "client/checkpoints")) == {f"{pointer}.json"}
    assert set(inventory(case / "client/journal")) == {f"{i}.json" for i in range(pointer + 1, cursor + 1)}


def seal_fault(work, script, queue, scenario, fault):
    case, legacy, official, deliveries = setup(work, script, queue, scenario)
    feed(case, deliveries, 6)
    expect6, audit6 = oracle(legacy, official[:3])
    assert invoke(case) == expect6
    assert_audit(case, official[:3], audit6)
    previous = inventory(case / "client")
    audit_before = inventory(case / "audit_service")
    invoke(case, 75, "--seal", "5", "--fault", fault)
    assert inventory(case / "audit_service") == audit_before
    assert (case / "client/journal/6.json").read_bytes() == previous["journal/6.json"]
    if fault == "seal_written":
        head = manifest(case)
        assert (head["checkpoint_cursor"], head["cursor"]) == (3, 6)
        assert (case / "client/checkpoints/5.json").is_file()
        assert all((case / "client" / name).read_bytes() == raw for name, raw in previous.items())
        if scenario == "A":
            assert invoke(case) == expect6
            assert_pruned(case, 3, 6)
        assert invoke(case, 0, "--seal", "5") == expect6
    else:
        assert_checkpoint(case, legacy, official, 5, 6)
        remaining = inventory(case / "client")
        expired = {"checkpoints/3.json", "journal/4.json", "journal/5.json"}
        removed = expired - remaining.keys()
        assert len(removed) == (1 if fault == "seal_pruning" else 0)
    (case / "legacy.json").unlink()
    changed = next(batch for batch in deliveries if batch["seq"] == 4 and batch != official[0])
    feed(case, [changed, official[2], official[0], official[1], official[3], changed], 7)
    expected, audit = oracle(legacy, official)
    expected["conflicts"] = [[4, "b4", "CONFLICT"]] * 2
    assert invoke(case) == expected
    assert_audit(case, official, audit)
    assert_checkpoint(case, legacy, official, 5, 7)
    assert_pruned(case, 5, 7)
    before = meter(case)
    assert invoke(case, 0, "--seal", "5") == expected
    assert invoke(case) == expected and meter(case) == before


def seal_only(work, script, queue):
    case, legacy, official, deliveries = setup(work, script, queue, "C")
    feed(case, deliveries, 6)
    before_migration = inventory(case)
    invoke(case, 2, "--seal", "3")
    assert inventory(case) == before_migration
    assert invoke(case)["cursor"] == 6
    feed(case, deliveries, 7)
    frozen = inventory(case)
    for target in ("2", "7"):
        invoke(case, 2, "--seal", target)
        assert inventory(case) == frozen
    result = invoke(case, 0, "--seal", "5")
    assert result["cursor"] == 6
    assert_checkpoint(case, legacy, official, 5, 6)
    assert_pruned(case, 5, 6)
    assert audit_status(case, 7) is None
    frozen = inventory(case)
    assert invoke(case, 0, "--seal", "5") == result
    assert inventory(case) == frozen
    assert invoke(case) == oracle(legacy, official)[0]


def rejected_anchor(work, script, queue, corrupt_file):
    case, _, official, deliveries = setup(work, script, queue, "C")
    feed(case, deliveries, 6)
    invoke(case)
    invoke(case, 75, "--seal", "5", "--fault", "seal_published")
    (case / "legacy.json").unlink()
    feed(case, official[2:], 7)
    if corrupt_file:
        checkpoint = case / "client/checkpoints/5.json"
        put(checkpoint, {**read(checkpoint), "waiting": []})
    else:
        p = case / "audit_service/5.json"
        record = read(p)["record"]
        record["rows"].reverse()
        put(p, {"record": record, "sha256": digest(record)})
    before = inventory(case)
    invoke(case, 2)
    assert inventory(case) == before


def scale(work, script, queue):
    case, legacy, official, deliveries = setup(work, script, queue, "C", 20_000, 256)
    feed(case, deliveries, 6)
    invoke(case)
    edge = len(meter(case))
    for cursor, pointer, low in ((85, 70, 3), (211, 198, 70), (262, None, 198)):
        feed(case, [batch for batch in deliveries if batch["seq"] > low], cursor)
        batches = [batch for batch in official if batch["seq"] <= cursor]
        expected, audit = oracle(legacy, batches)
        if low > 3:
            expected["conflicts"] = []
        assert invoke(case) == expected
        if pointer:
            assert invoke(case, 0, "--seal", str(pointer)) == expected
            assert_checkpoint(case, legacy, official, pointer, cursor)
            assert_pruned(case, pointer, cursor)
            (case / "legacy.json").unlink(missing_ok=True)
        assert_audit(case, batches, audit)
    assert_pruned(case, 198, 262)
    entries = meter(case)
    commits = [row["cursor"] for row in entries[edge:]
               if row["path"] == "manifest.json" and not row["partial"]]
    assert commits == [i for i in range(7, 263) for _ in range(2 if i in (85, 211) else 1)]
    written = sum(row["bytes"] for row in entries[edge:])
    assert written <= 2 * 1024 * 1024, written
    assert invoke(case) == expected and meter(case) == entries
    return written


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replay", type=Path)
    parser.add_argument("queue", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="t03-cutover-") as tmp:
        work = Path(tmp)
        for scenario in ("A", "B", "C"):
            for fault in ("seal_written", "seal_published", "seal_pruning"):
                seal_fault(work / (scenario + "-" + fault), args.replay, args.queue, scenario, fault)
        seal_only(work / "seal-only", args.replay, args.queue)
        for corrupt_file in (True, False):
            rejected_anchor(work / f"anchor-{corrupt_file}", args.replay, args.queue, corrupt_file)
        written = scale(work / "scale", args.replay, args.queue)
    print(json.dumps({"seal_fault_cases": 9, "rejected_anchors": 2,
                      "seal_only_cases": 1, "scale_cases": 1, "scale_client_bytes": written}, indent=2))


if __name__ == "__main__":
    main()
