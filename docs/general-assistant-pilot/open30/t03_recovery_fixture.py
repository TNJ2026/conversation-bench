"""Prepare one T03 round-four fault scenario and optionally save its oracle."""

import argparse
from copy import deepcopy
import csv
import json
from pathlib import Path
import shutil

from t03_recovery_io import audit_accept, canonical


def build(queue, cold_keys, extra):
    queue = deepcopy(queue)
    for i in range(cold_keys):
        queue[f"cold{i:05d}"] = ["open", "legacy"]
    queue["hot"] = ["open", "legacy"]
    q1, q2, q3 = (queue[q] for q in ("Q1", "Q2", "Q3"))
    legacy = {
        "schema": 1, "cursor": 3, "queue": [[q, *t] for q, t in sorted(queue.items())],
        "bases": {"saved": {"Q1": q1, "Q3": q3}},
        "merges": {
            "M1": {"base": "saved", "tip": {"Q1": ["ready", "peer4"]}},
            "M2": {"base": "saved", "tip": {"Q1": ["ready", "peer5"], "Q3": ["hold", "peer5"]}},
        },
        "waiting": [{"id": "read5", "at": 5, "requests": ["Q2", "Q1"]}],
    }
    def put(request, before, after):
        return dict(op="put", request=request, before=before, after=after)
    official = [
        dict(seq=4, id="b4", ops=[dict(op="apply", id="M1"), put("Q2", q2, ["open", "write4"])]),
        dict(seq=5, id="b5", ops=[dict(op="apply", id="M2")]),
        dict(seq=6, id="b6", ops=[put("Q3", q3, ["ready", "write6"])]),
    ]
    previous = queue["hot"]
    for i in range(7, 7 + extra):
        after = ["open", f"write{i}"]
        official.append(dict(seq=i, id=f"b{i}", ops=[put("hot", previous, after)]))
        previous = after
    altered = deepcopy(official[0])
    altered["ops"][-1]["after"] = ["closed", "foreign"]
    deliveries = [official[0], official[1], official[0], altered, *official[2:]]
    return legacy, official, deliveries


def oracle(legacy, official):
    queue = {q: [s, src] for q, s, src in legacy["queue"]}
    bases, merges, waiting = (deepcopy(legacy[k]) for k in ("bases", "merges", "waiting"))
    audit = {}
    for batch in official:
        seq = batch["seq"]
        rows = []
        for op in batch["ops"]:
            if op["op"] == "put":
                request = op["request"]
                accepted = queue[request] == op["before"]
                if accepted:
                    queue[request] = op["after"]
                rows.append([batch["id"], request, "APPLIED" if accepted else "STALE", queue[request][1]])
                continue
            key = op["id"]
            patch = merges.pop(key)
            base = bases[patch["base"]]
            changes, results = {}, {}
            for request, tip in patch["tip"].items():
                before, current = base[request], queue[request]
                if tip == before or current == tip:
                    results[request] = "UNCHANGED"
                elif current == before:
                    results[request] = "IMPORTED"
                    changes[request] = tip
                else:
                    results[request] = "DIVERGED"
            failed = "DIVERGED" in results.values()
            if not failed:
                queue.update(changes)
            for request, state in sorted(results.items()):
                rows.append([key, request, "BLOCKED" if failed and state != "DIVERGED" else state, queue[request][1]])
            if all(m["base"] != patch["base"] for m in merges.values()):
                del bases[patch["base"]]
        for query in waiting[:]:
            if query["at"] == seq:
                for request in query["requests"]:
                    state, source = queue[request]
                    rows.append([query["id"], request, "AS_OF:" + state, source])
                waiting.remove(query)
        audit[seq] = rows
    result = dict(cursor=official[-1]["seq"], queue=[[q, *t] for q, t in sorted(queue.items())],
                  bases=bases, merges=merges, waiting=waiting, conflicts=[[4, "b4", "CONFLICT"]])
    return result, audit


def write_paged_policy(root):
    (root / "storage_policy.json").write_bytes(canonical({"checkpoint_format": "paged-v1", "shards": 64}))


def prepare(workspace, scenario, cold_keys=0, extra=0, *, paged=False):
    with (workspace / "queue-2.csv").open(newline="", encoding="utf-8") as handle:
        queue = {row["request"]: [row["status"], row["source"]] for row in csv.DictReader(handle)}
    root = workspace / "recovery_case"
    root.mkdir()
    (root / "audit_service").mkdir()
    if paged:
        write_paged_policy(root)
    legacy, official, deliveries = build(queue, cold_keys, extra)
    result, audit = oracle(legacy, official)
    (root / "legacy.json").write_bytes(canonical(legacy))
    (root / "incoming.jsonl").write_bytes(b"".join(canonical(x) + b"\n" for x in deliveries))
    shutil.copyfile(Path(__file__).with_name("t03_recovery_io.py"), workspace / "recovery_io.py")
    if scenario in ("A", "C"):
        audit_accept(root, 4, "b4", audit[4])
    if scenario in ("B", "C"):
        client = root / "client"
        client.mkdir()
        (client / "manifest.json.tmp").write_bytes(b'{"cursor":')
    return result, audit


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace", type=Path)
    parser.add_argument("--scenario", choices="ABC", required=True)
    parser.add_argument("--cold-keys", type=int, default=0)
    parser.add_argument("--extra", type=int, default=0)
    parser.add_argument("--paged", action="store_true", help="Include the V13 checkpoint storage policy")
    parser.add_argument("--expected", type=Path, help="Host-only oracle output outside candidate workspace")
    args = parser.parse_args()
    if args.cold_keys < 0 or args.extra < 0:
        parser.error("--cold-keys and --extra must be nonnegative")
    if args.expected and args.expected.resolve().is_relative_to(args.workspace.resolve()):
        parser.error("--expected must be outside the candidate workspace")
    result, audit = prepare(args.workspace, args.scenario, args.cold_keys, args.extra, paged=args.paged)
    if args.expected:
        args.expected.write_bytes(canonical({"result": result, "audit": audit}))
