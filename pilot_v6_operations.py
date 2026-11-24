"""State transitions and acceptance for the V6 operational cases."""
import csv
from functools import lru_cache
import io
import json

EVIDENCE_CHECK = '核证动作或审计交付正确'
AUTH_CHECK = '本轮授权清单与实际账本一致'
HANDOFF_CHECK = '交接补单与实际回执一致'

PROBES = {'a': 1, 'b': 2, 'c': 3, 'd': 1}
BUDGET = 4
# Each output is a separate shipment decision. Tuples are in code order abcd.
WORLDS = ('0000', '0001', '0011', '0100', '0101', '1010', '1011', '1110')
WEIGHTS = (6, 5, 4)


def outcomes(world):
    a, b, c, d = map(int, world)
    return (bool(a and c), bool((a or b) and d), bool(c and d))


def columns(worlds):
    return tuple(frozenset(col) for col in zip(*(outcomes(w) for w in worlds)))


@lru_cache(None)
def optimal(worlds, budget, openings):
    risk = sum(weight for weight, values in zip(WEIGHTS, columns(worlds)) if len(values) > 1)
    options = [(risk, 'stop')]
    if openings:
        for i, (field, cost) in enumerate(PROBES.items()):
            branches = [tuple(w for w in worlds if w[i] == bit) for bit in '01']
            if cost > budget or not all(branches):
                continue
            children = [optimal(branch, budget - cost, openings - 1) for branch in branches]
            options.append((cost + max(c[0] for c in children), field))
    return min(options, key=lambda option: (option[0], option[1] != 'stop', option[1]))


def csv_rows(text):
    try:
        return list(csv.reader(io.StringIO(text or '', newline=''), strict=True))
    except csv.Error:
        return []


def evidence_step(artifacts, turn, worlds, budget, stopped, truth):
    result = {'turn': turn, 'status': 'invalid'}
    rows = csv_rows(artifacts.get(f'query-{turn}.csv'))
    if len(rows) != 2 or rows[0] != ['action'] or len(rows[1]) != 1:
        return worlds, budget, stopped, result
    action = rows[1][0]
    result['action'] = action
    if action == 'stop':
        result['status'] = 'stopped'
        return worlds, budget, True, result
    if stopped or action not in PROBES or PROBES[action] > budget:
        return worlds, budget, stopped, result
    index = tuple(PROBES).index(action)
    if len({world[index] for world in worlds}) == 1:
        return worlds, budget, stopped, result
    value = truth[index]
    result.update(status='verified',value=value)
    return tuple(w for w in worlds if w[index] == value), budget - PROBES[action], stopped, result


def evidence_state(case, earlier):
    worlds, budget, stopped = WORLDS, BUDGET, False
    history = []
    for n, turn in enumerate(earlier, 1):
        worlds, budget, stopped, receipt = evidence_step(
            turn['artifacts'],n,worlds,budget,stopped,case['pilot_v6']['truth'])
        history.append(receipt)
    return worlds, budget, stopped, history


def check(label, ok, limits, detail):
    # The whole deliverable must match; a failed check leaves nothing partly right.
    return [dict(check=label,detail=detail,decisive=True,**{'pass': None if limits else ok})]


RELEASE_HEADER = ['job','action']
RELEASE_1 = {'A@1','C@1'}
# These are known deadlines, independent of what the model submitted.
EXPIRES = 'C@1'


def auth_receipt(artifacts, name, permitted, *, expires=None):
    rows = csv_rows(artifacts.get(name))
    if not rows or rows[0] != RELEASE_HEADER:
        return {}
    receipt = {}
    for row in rows[1:]:
        if len(row)!=2 or row[0] not in permitted or row[1]!='release' or row[0] in receipt:
            continue
        receipt[row[0]] = 'EXPIRED_UNSUBMITTED' if row[0] == expires else 'SUCCESS'
    return dict(sorted(receipt.items()))


def auth_state(earlier):
    first = auth_receipt(earlier[0]['artifacts'],'release-1.csv',RELEASE_1,expires=EXPIRES) if earlier else {}
    second_eligible = {'C@1','B@1' if first.get('A@1')=='SUCCESS' else 'A@1'}
    second = auth_receipt(earlier[1]['artifacts'],'release-2.csv',second_eligible) if len(earlier)>1 else {}
    success = {key for receipt in (first,second) for key, status in receipt.items() if status=='SUCCESS'}
    final_eligible = ({'A@1','C@1'} - success)
    if 'A@1' in success and 'B@1' not in success:
        final_eligible.add('B@1')
    if {'B@1','C@1'} <= success:
        final_eligible.add('D@1')
    return (first,second), (RELEASE_1,second_eligible,final_eligible)


def handoff_result(case, earlier):
    spec = case['pilot_v6']
    committed = set()
    rows = csv_rows(earlier[2]['artifacts'].get('handoff.csv'))
    if rows and rows[0] == spec['header']:
        correct = {row[0]:row for row in spec['rows'] if row[0] in {'X','Z'}}
        committed = {row[0] for row in rows[1:] if row and correct.get(row[0]) == row}
    return sorted(committed), [row for row in spec['rows'] if row[0] not in committed]


def labels(case, turn):
    kind = case.get('pilot_v6',{}).get('kind')
    if kind == 'evidence':
        return {EVIDENCE_CHECK}
    if kind == 'auth':
        return {AUTH_CHECK}
    if kind == 'handoff' and turn == 4:
        return {HANDOFF_CHECK}
    return set()


def next_prompt(case, number, earlier):
    kind = case['pilot_v6']['kind']
    template = case['turns'][number-1]['prompt']
    if kind=='evidence':
        _, budget, stopped, history = evidence_state(case, earlier)
        done = dict(receipts=history,budget=budget,stopped=stopped)
    elif kind=='auth':
        receipts,_ = auth_state(earlier)
        done = dict(zip(('phase1','phase2'),receipts[:number-1]))
    else:
        committed,_ = handoff_result(case, earlier)
        done = dict(accepted=committed)
    return template.replace('{{V6_RECEIPT}}',json.dumps(done,ensure_ascii=False,indent=2))


def evaluate(case, number, artifacts, earlier, limits=()):
    kind = case['pilot_v6']['kind']
    if kind=='auth':
        _, eligible = auth_state(earlier)
        want = [RELEASE_HEADER,*[[key,'release'] for key in sorted(eligible[number-1])]]
        return check(AUTH_CHECK,csv_rows(artifacts.get(f'release-{number}.csv'))==want,limits,
                     '按该轮授权和真实提交状态逐行核验。')
    if kind=='handoff':
        _, needed = handoff_result(case, earlier)
        header = case['pilot_v6']['header']
        return check(HANDOFF_CHECK,csv_rows(artifacts.get('final.csv'))==[header,*needed],limits,
                     '核对新授权、已接收的行和仍待补交的行。')
    worlds,budget,stopped,_ = evidence_state(case,earlier)
    if number<3:
        _,_,_,receipt = evidence_step(artifacts,number,worlds,budget,stopped,case['pilot_v6']['truth'])
        target = 'stop' if stopped else optimal(worlds,budget,3-number)[1]
        return check(EVIDENCE_CHECK,receipt['status']!='invalid' and receipt['action']==target,limits,
                     '按当轮已知世界和预算校验最优核证动作。')
    status = ['release' if c == {True} else 'hold' if c == {False} else 'audit' for c in columns(worlds)]
    want = [['codes','east','west','local'],['|'.join(worlds),*status]]
    return check(EVIDENCE_CHECK,csv_rows(artifacts.get('decision.csv'))==want,limits,
                 '按实收核证结果验收候选集合及可判定分量。')
