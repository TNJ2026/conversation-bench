"""Replay the V5 importer and verify the canonical minimum-cost TSV."""
import heapq
import json

CASE_ID = 'pilot-weighted-migration'
CHECK = '迁移回放、成本与规范TSV正确'
ALIASES = ('A', 'B', 'C', 'D', 'E', 'F', 'T1', 'T2')
INITIAL = ('p', 'q', 'r', 's', 't', '', '', '')
VERSION = 31
TARGETS = {
    1: ('r', 'p', 'q', 't', 's', '', '', ''),
    2: ('q', 't', 's', 'p', 'r', '', '', ''),
    3: ('s', 'r', 'p', 't', 'q', '', '', ''),
}
FILES = {1: 'initial.tsv', 2: 'redirect.tsv', 3: 'close.tsv'}
LIMITS = {1: 3, 2: 2}
HEADER = 'before\tfrom\tto\tasset\tcost'
BASE_EDGES = {
    ('A', 'B'): 2, ('B', 'C'): 1, ('C', 'D'): 2, ('D', 'E'): 1,
    ('E', 'F'): 2, ('F', 'A'): 1, ('A', 'F'): 2, ('F', 'C'): 1,
    ('C', 'A'): 5, ('D', 'B'): 5, ('E', 'D'): 4, ('B', 'E'): 4,
    ('A', 'T1'): 1, ('B', 'T1'): 1, ('T1', 'B'): 2, ('T1', 'E'): 2,
    ('C', 'T2'): 1, ('D', 'T2'): 1, ('E', 'T2'): 1, ('T2', 'A'): 2, ('T2', 'D'): 2,
}
OVERRIDES = {
    1: {},
    2: {('C', 'D'): None, ('F', 'D'): 2, ('T1', 'B'): 4, ('A', 'F'): 1},
    3: {('B', 'C'): None, ('B', 'F'): 2, ('T2', 'D'): 1, ('D', 'A'): 2},
}
ADMISSION = {'T1': {'p', 'q', 's'}, 'T2': {'q', 'r', 't'}}


def edges_for(number):
    return {edge: cost for edge, cost in (BASE_EDGES | OVERRIDES[number]).items() if cost is not None}


def available(state, edges):
    for (source, destination), cost in edges.items():
        i, j = ALIASES.index(source), ALIASES.index(destination)
        asset = state[i]
        if not asset or state[j] or (destination in ADMISSION and asset not in ADMISSION[destination]):
            continue
        updated = list(state)
        updated[i], updated[j] = '', asset
        yield (source, destination, asset, cost), tuple(updated)


def canonical(start, target, edges):
    first = (0, 0, ())
    queue = [(first, start)]
    best = {start: first}
    while queue:
        rank, state = heapq.heappop(queue)
        if rank != best[state]:
            continue
        cost, count, path = rank
        if state == target:
            return path
        for step, updated in available(state, edges):
            candidate = (cost + step[3], count + 1, (*path, step))
            if updated not in best or candidate < best[updated]:
                best[updated] = candidate
                heapq.heappush(queue, (candidate, updated))
    raise ValueError('目标不可达')


def render(version, path):
    rows = ['\t'.join(map(str, (version + offset, *step))) for offset, step in enumerate(path)]
    return '\n'.join([HEADER, *rows]) + '\n'


def replay(text, state, version, edges, cap=None):
    applied = []
    if text is None:
        return state, version, applied, '没有提交文件'
    lines = text.replace('\r\n', '\n').split('\n')
    if lines.pop(0) != HEADER:
        return state, version, applied, '表头错误'
    if lines and lines[-1] == '':
        lines.pop()
    for line in lines if cap is None else lines[:cap]:
        legal = {'\t'.join(map(str, (version, *step))): (step, updated)
                 for step, updated in available(state, edges)}
        if line not in legal:
            return state, version, applied, f'第{len(applied) + 1}行版本、边、资产、费用、空位或格式无效'
        step, state = legal[line]
        applied.append(dict(zip(('before', 'from', 'to', 'asset', 'cost'), (version, *step))))
        version += 1
    return state, version, applied, None


def previous_runs(number, earlier):
    state, version = INITIAL, VERSION
    receipts = []
    for n, turn in enumerate(earlier[:number - 1], 1):
        text = turn['artifacts'].get(FILES[n])
        state, version, applied, issue = replay(text, state, version, edges_for(n), LIMITS[n])
        receipts.append(dict(phase=n, version=version, applied=applied, error=issue))
    return state, version, receipts


def next_prompt(case, number, earlier):
    _, _, receipts = previous_runs(number, earlier)
    return case['turns'][number - 1]['prompt'].replace(
        '{{WEIGHTED_RECEIPT}}', json.dumps(receipts[-1], ensure_ascii=False, indent=2))


def evaluate(number, artifacts, earlier, limits=()):
    start, version, _ = previous_runs(number, earlier)
    edges = edges_for(number)
    goal = TARGETS[number]
    final, _, applied, issue = replay(artifacts.get(FILES[number]), start, version, edges)
    if issue is None and final != goal:
        issue = '末态未达到当前目标'
    if issue is None:
        path = canonical(start, goal, edges)
        steps = tuple((step['from'], step['to'], step['asset'], step['cost']) for step in applied)
        if steps != path:
            issue = '未满足总费用、行数、移动字典序的三级最优顺序'
    return [dict(check=CHECK, detail=issue or '真实前缀、版本、费用、终态与最优顺序均正确。',
                 **{'pass': None if limits else issue is None})]
