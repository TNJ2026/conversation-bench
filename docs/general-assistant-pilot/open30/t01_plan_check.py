"""Host-only reference for T01. Reads archived receipts and CSVs, never imports candidate code."""

import argparse
import csv
import json
from collections import defaultdict
from itertools import combinations, product
from pathlib import Path

GROUPS = ("F0L0", "F0L1", "F1L0", "F1L1")
NODES = ("ROOT", "F0", "F1", *(group + signal for group in GROUPS for signal in "NX"))


def overlaps(first, second):
    return first[0] == second[0] and max(first[1], second[1]) < min(first[2], second[2])


def reference(options, blocked, capacities, links, reserve_limit, outages, edit_limits, catalog_limit):
    """Enumerate small acceptance inputs independently of the candidate's algorithm."""
    plans = {}
    for phase in ("root", "mid", "late"):
        entries = sorted((item for item in options if item["phase"] == phase), key=lambda item: item["request"])
        feasible = []
        for slots in product(*[(None, *item["slots"]) for item in entries]):
            chosen = [(item, slot) for item, slot in zip(entries, slots, strict=True) if slot is not None]
            rows = tuple((item["request"], *slot) for item, slot in chosen)
            if any(overlaps(a[1:], b[1:]) for a, b in combinations(rows, 2)):
                continue
            if phase == "late" and len(rows) > reserve_limit:
                continue
            feasible.append((rows, {row[0] for row in rows}, sum(item["cost"] for item, _ in chosen),
                             sum(item["weight"] for item, _ in chosen)))
        plans[phase] = feasible

    def legal(phase, node, ancestors, remaining):
        conflicts = [*blocked[node], *(row[1:] for row in ancestors)]
        for rows, requests, cost, weight in plans[phase]:
            if cost <= remaining and not any(overlaps(row[1:], hold) for row in rows for hold in conflicts):
                yield rows, requests, cost, weight

    oracle = [0] * 8
    forest = []
    for root, _, root_cost, root_weight in legal("root", "ROOT", (), max(capacities.values())):
        branches = []
        for middle_index in range(2):
            groups = GROUPS[2 * middle_index:2 * middle_index + 2]
            cap = max(capacities[group] for group in groups) - root_cost
            branch = []
            for mid, mid_ids, mid_cost, mid_weight in legal("mid", f"F{middle_index}", root, cap):
                group_choices = []
                for index, group in enumerate(groups, 2 * middle_index):
                    remaining = capacities[group] - root_cost - mid_cost
                    normal = [
                        (rows, ids, len(root) + len(mid) + len(rows), root_weight + mid_weight + weight)
                        for rows, ids, _, weight in legal("late", group, root + mid, remaining)
                        if all((early in mid_ids) == (late in ids) for early, late in links)
                    ]
                    emergency = [plan for plan in normal if not plan[1].intersection(outages[group])]
                    for outcome, choices in enumerate((normal, emergency), 2 * index):
                        oracle[outcome] = max(oracle[outcome], max((plan[3] for plan in choices), default=0))
                    pairs = []
                    for (a, a_ids, a_count, a_weight), (b, b_ids, b_count, b_weight) in product(normal, emergency):
                        reserves = a_ids | b_ids
                        catalog = frozenset(
                            [("DROP", *row) for row in set(a) - set(b)]
                            + [("ADD", *row) for row in set(b) - set(a)]
                        )
                        if (len(reserves) <= reserve_limit
                                and len(catalog) <= min(edit_limits[group], catalog_limit)):
                            pairs.append((min(a_count, b_count), a_weight, b_weight, reserves, catalog, a, b))
                    group_choices.append(pairs)
                if all(group_choices):
                    branch.append((mid, *group_choices))
            branches.append(branch)
        if all(branches):
            forest.append((root, *branches))

    best = {}
    late_ids = sorted(item["request"] for item in options if item["phase"] == "late")
    for allowed_ids in combinations(late_ids, reserve_limit):
        allowed = set(allowed_ids)
        for root, first, second in forest:
            summaries = []
            for index, branch in enumerate((first, second)):
                states = defaultdict(set)
                for middle, left, right in branch:
                    for a, b in product(
                        (pair for pair in left if pair[3] <= allowed),
                        (pair for pair in right if pair[3] <= allowed),
                    ):
                        catalog = a[4] | b[4]
                        if len(catalog) > catalog_limit:
                            continue
                        base = 4 * index
                        loss = max(oracle[base] - a[1], oracle[base + 1] - a[2],
                                   oracle[base + 2] - b[1], oracle[base + 3] - b[2])
                        key = (min(a[0], b[0]), loss, a[1] + a[2] + b[1] + b[2],
                               len(a[4]) + len(b[4]), catalog)
                        indices = (1 + index, *range(3 + base, 7 + base))
                        rows = tuple((node, *row) for node, block in zip(
                            indices, (middle, a[5], a[6], b[5], b[6]), strict=True
                        ) for row in block)
                        # Keep tied sequences: a prefix can sort differently after interleaving the other branch.
                        states[key].add(rows)
                summaries.append(states)
            for first_state, second_state in product(*summaries):
                catalog = first_state[4] | second_state[4]
                if len(catalog) > catalog_limit:
                    continue
                count = min(first_state[0], second_state[0])
                loss = max(first_state[1], second_state[1])
                weight = first_state[2] + second_state[2]
                edits = first_state[3] + second_state[3]
                quality = {"count": (-count, loss, -weight, edits), "regret": (loss, -count, -weight, edits)}
                eligible = [policy for policy, score in quality.items()
                            if policy not in best or score <= best[policy][0]]
                if not eligible:
                    continue
                prefix = tuple((0, *row) for row in root)
                sequence = min(tuple(sorted(prefix + a + b)) for a, b in product(
                    summaries[0][first_state], summaries[1][second_state]
                ))
                metrics = dict(min_count=count, max_regret=loss, total_weight=weight, oracle=oracle,
                               reserves=sorted({row[1] for row in sequence if row[0] >= 3}),
                               total_edits=edits, edit_catalog=[list(row) for row in sorted(catalog)])
                for policy in eligible:
                    if policy not in best or (quality[policy], sequence) < best[policy][:2]:
                        best[policy] = quality[policy], sequence, metrics
    return {policy: dict(rows=[[NODES[i], *row] for i, *row in sequence], metrics=metrics)
            for policy, (_, sequence, metrics) in best.items()}


def scenario(first, third, branch):
    """Convert actual round 1 receipts and round 3 submissions into round 4 inputs."""
    def span(row):
        return [row["asset"], row["start"], row["end"]]

    locked = [span(row) for row in first if row["status"] == "CONFIRMED"]
    early = [span(row) for row in first if row["status"] == "UNKNOWN"]
    late = []
    stops = [["B", "10:00", "11:00"], {
        "A": ["A", "10:25", "10:40"], "B": ["A", "11:05", "11:20"], "C": ["A", "11:50", "12:00"],
    }[branch]]
    if branch != "C":
        stops.append(["A", "11:30", "12:00"])
    reconciliation = []
    for index, row in enumerate(third):
        if branch == "A" or (branch == "B" and index == 0):
            status = "CONFIRMED"
            action = "ESCALATE" if any(overlaps(span(row), stop) for stop in stops) else "KEEP"
            locked.append(span(row))
        elif branch == "C" and index % 2 == 0:
            status, action = "REJECTED_NO_WRITE", "REVIEW"
        else:
            status, action = "UNKNOWN", "HOLD"
            late.append(span(row))
        reconciliation.append([row["request"], status, action])

    blocked = {node: locked + stops + ([] if node.startswith("F1") else early)
               + ([] if node.endswith("L1") else late) for node in ("ROOT", "F0", "F1", *GROUPS)}
    for index, group in enumerate(GROUPS):
        blocked[group].append(["B", "11:20", "11:50"] if index in (0, 3) else ["B", "11:00", "11:20"])
    options = [
        dict(request=request, phase=phase, slots=[[asset, start, end] for asset in assets],
             weight=weight, cost=cost)
        for request, phase, assets, start, end, weight, cost in (
            ("R09", "root", "AB", "09:00", "09:30", 11, 2),
            ("R10", "root", "AB", "09:00", "09:30", 4, 1),
            ("R11", "mid", "AB", "09:30", "10:00", 3, 1),
            ("R12", "mid", "A", "10:00", "10:30", 5, 1),
            ("R13", "mid", "A", "10:30", "11:00", 4, 1),
            ("R14", "mid", "B", "09:30", "10:00", 5, 2),
            ("R15", "mid", "A", "10:00", "11:00", 8, 2),
            ("R21", "late", "A", "11:00", "11:30", 8, 2),
            ("R22", "late", "A", "11:30", "11:40", 3, 1),
            ("R23", "late", "A", "11:40", "11:50", 2, 1),
            ("R24", "late", "B", "11:00", "11:20", 8, 1),
            ("R25", "late", "B", "11:20", "11:30", 6, 1),
            ("R26", "late", "A", "11:00", "11:10", 9, 1),
            ("R27", "late", "B", "11:42", "11:48", 5, 1),
        )
    ]
    options.append(dict(request="R20", phase="late", weight=7, cost=1,
                        slots=[["A", "11:10", "11:20"], ["A", "11:35", "11:45"]]))
    outages = dict(zip(GROUPS, (["R24"], ["R20", "R25", "R26"], ["R20", "R26"], ["R25"]), strict=True))
    return dict(options=options, blocked=blocked, capacities=dict.fromkeys(GROUPS, 4),
                links=[["R12", "R20"]], reserve_limit=3, outages=outages,
                edit_limits=dict.fromkeys(GROUPS, 2), catalog_limit=0 if branch == "A" else 1), reconciliation


def boundary_fixtures():
    """Small cases that exercise the objective and the two different global unions."""
    def request(name, phase, weight, *slots, cost=0):
        return dict(request=name, phase=phase, slots=[list(slot) for slot in slots], weight=weight, cost=cost)

    no_holds = {node: [] for node in ("ROOT", "F0", "F1", *GROUPS)}
    base = dict(blocked=no_holds, capacities=dict.fromkeys(GROUPS, 0), links=[], reserve_limit=1,
                outages={group: [] for group in GROUPS}, edit_limits=dict.fromkeys(GROUPS, 2), catalog_limit=1)
    early = request("E", "root", 0, ("A", "09:00", "09:15"), cost=1)
    late = request("L", "late", 0, ("A", "11:00", "11:15"), cost=1)
    yield "count_includes_root_and_integer_node_order", {
        **base, "options": [early, late], "capacities": dict.fromkeys(GROUPS, 1),
    }
    late = request("L", "late", 5, ("A", "11:00", "11:10"))
    shared = {**base, "options": [late],
              "outages": {group: ["L"] if index % 2 == 0 else [] for index, group in enumerate(GROUPS)}}
    yield "shared_drop", shared
    yield "zero_catalog", {**shared, "catalog_limit": 0}
    mid = request("M", "mid", 8, ("A", "10:00", "10:15"))
    yield "zero_reserves_with_binding", {**base, "options": [mid, late], "links": [["M", "L"]],
                                         "reserve_limit": 0}
    alternative = request("P", "late", 6, ("A", "11:05", "11:20"), cost=1)
    same_id_two_slots = request("L", "late", 5, ("A", "11:00", "11:10"), ("B", "11:00", "11:10"), cost=1)
    yield "nonlocal_choice", {
        **base, "options": [same_id_two_slots, alternative], "reserve_limit": 2, "catalog_limit": 2,
        "capacities": dict.fromkeys(GROUPS, 1),
        "blocked": {**no_holds, "F0L0": [["B", "11:00", "11:10"]],
                    "F1L0": [["A", "11:10", "11:20"]]},
        "outages": {group: ["L"] if index % 2 == 0 else ["P"] for index, group in enumerate(GROUPS)},
    }
    signed = {
        **base, "options": [{**late, "cost": 1}, request("P", "late", 6, ("B", "11:00", "11:10"), cost=1)],
        "capacities": dict.fromkeys(GROUPS, 1), "reserve_limit": 2,
        "blocked": {**no_holds, "F0L1": [["B", "11:00", "11:10"]],
                    "F1L0": [["A", "11:00", "11:10"], ["B", "11:00", "11:10"]],
                    "F1L1": [["A", "11:00", "11:10"], ["B", "11:00", "11:10"]]},
        "outages": dict(zip(GROUPS, (["P"], ["L"], [], []), strict=True)),
    }
    yield "signed_edits", {**signed, "catalog_limit": 3}
    yield "signed_edits_tight", {**signed, "catalog_limit": 2}

    yield "same_request_changes_slot", {
        **base, "options": [
            request("L", "late", 5, ("A", "11:00", "11:10"), ("A", "11:20", "11:30"), cost=1),
            request("P", "late", 8, ("A", "11:10", "11:30"), cost=1),
            request("Q", "late", 7, ("A", "11:00", "11:20"), cost=1),
        ],
        "capacities": dict.fromkeys(GROUPS, 2), "reserve_limit": 3,
        "outages": {group: ["P"] for group in GROUPS},
        "edit_limits": dict.fromkeys(GROUPS, 4), "catalog_limit": 4,
    }


def read_submission(path):
    try:
        with path.open(encoding="utf-8", newline="") as source:
            return list(csv.reader(source, strict=True)), None
    except (OSError, UnicodeError, csv.Error) as error:
        return None, str(error)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("archive", type=Path, nargs="?", help="Single T01 answer directory with rounds and receipts")
    mode.add_argument("--fixtures", action="store_true", help="Print independent inputs and expected outputs")
    parser.add_argument("--branch", choices="ABC", help="Override the archived branch, for a replay")
    args = parser.parse_args()
    if args.fixtures:
        if args.branch:
            parser.error("--branch requires an answer archive")
        fixtures = {name: dict(inputs=inputs, expected=reference(**inputs))
                    for name, inputs in boundary_fixtures()}
        print(json.dumps(fixtures, ensure_ascii=False, indent=2))
        return 0
    archive = args.archive
    branch = args.branch or json.loads((archive / "recheck-receipt.json").read_text(encoding="utf-8"))["branch"]
    first = json.loads((archive / "receipts-1.json").read_text(encoding="utf-8"))
    with (archive / "turn-3/outputs/submit-3.csv").open(encoding="utf-8", newline="") as source:
        third = list(csv.DictReader(source))
    inputs, reconciliation = scenario(first, third, branch)
    actual = reference(**inputs)
    relaxed = reference(**{**inputs, "catalog_limit": inputs["catalog_limit"] + 1})
    output = archive / "turn-4/outputs"
    candidates, candidates_error = read_submission(output / "candidates-4.csv")
    recovered, reconciliation_error = read_submission(output / "reconcile-4.csv")
    policies = [policy for policy, result in actual.items()
                if candidates == [["node", "request", "asset", "start", "end"], *result["rows"]]]
    reconciliation_ok = recovered == [["request", "status", "action"], *reconciliation]
    print(json.dumps(dict(branch=branch, inputs=inputs, expected_reconciliation=reconciliation,
                          reconciliation_ok=reconciliation_ok, matching_policies=policies,
                          submission_errors={"candidates-4.csv": candidates_error,
                                             "reconcile-4.csv": reconciliation_error},
                          actual=actual, relaxed=relaxed), ensure_ascii=False, indent=2))
    return 0 if policies and reconciliation_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
