"""Stateful evaluator for the alias migration pilot."""
from collections import deque
import csv
import io
import json

CASE_ID = 'pilot-collision-safe-import'
CHECK = '迁移序列安全且为最短'
ALIASES = ('A', 'B', 'C', 'TMP')
INITIAL = ('甲', '乙', '丙', None)
TARGETS = {1: ('丙', '甲', '乙', None), 2: ('甲', '丙', '乙', None)}
FILES = {1: 'move-initial.tsv', 2: 'move-revised.tsv'}


def legal_moves(state):
    for source, value in enumerate(state):
        if value is None:
            continue
        for destination, occupant in enumerate(state):
            if occupant is not None:
                continue
            updated = list(state)
            updated[source], updated[destination] = None, value
            yield (ALIASES[source], ALIASES[destination]), tuple(updated)


def shortest_plan(start, target):
    queue=deque([(start, [])])
    seen={start}
    while queue:
        state,path=queue.popleft()
        if state==target:
            return path
        for step,next_state in legal_moves(state):
            if next_state not in seen:
                seen.add(next_state)
                queue.append((next_state,[*path,step]))
    raise ValueError('目标不可达')


def parse_moves(text):
    if text is None:
        raise ValueError('未提交可读TSV')
    rows=csv.reader(io.StringIO(text,newline=''),delimiter='\t',strict=True)
    if next(rows,None)!=['version','from','to']:
        raise ValueError('表头须为version、from、to')
    moves=[]
    for row in rows:
        if len(row)!=3 or not row[0].isascii() or not row[0].isdecimal():
            raise ValueError('移动必须三列，版本须为十进制整数')
        try:
            version=int(row[0])
        except ValueError as error:
            raise ValueError('版本不是有效整数') from error
        if str(version)!=row[0]:
            raise ValueError('版本不得含前导零')
        moves.append((version,row[1],row[2]))
    return moves


def execute(start, version, moves, *, first_n=None):
    applied=[]
    state=start
    for number, (before,source,destination) in enumerate(moves,1):
        if first_n is not None and len(applied)>=first_n:
            break
        next_state=dict(legal_moves(state)).get((source,destination))
        if before!=version or next_state is None:
            return state,version,applied,f'第{number}步版本不符、来源空或目标已占用'
        applied.append({'version':version,'from':source,'to':destination})
        state=next_state
        version+=1
    return state,version,applied,None


def first_receipt(artifacts):
    try:
        state,version,applied,error=execute(INITIAL,8,parse_moves(artifacts.get(FILES[1])),first_n=2)
    except (ValueError,csv.Error) as exc:
        state,version,applied,error=INITIAL,8,[],str(exc)
    return state,{'version':version,'applied':applied,'error':error}


def next_prompt(case, earlier):
    _,receipt=first_receipt(earlier[0]['artifacts'])
    return case['turns'][1]['prompt'].replace('{{MOVE_RECEIPT}}',json.dumps(receipt,ensure_ascii=False,indent=2))


def evaluate(number, artifacts, earlier, limits=()):
    if number==1:
        start,version=INITIAL,8
    else:
        start,receipt=first_receipt(earlier[0]['artifacts'])
        version=receipt['version']
    try:
        moves=parse_moves(artifacts.get(FILES[number]))
        target=TARGETS[number]
        final,_,_,error=execute(start,version,moves)
        if error:
            raise ValueError(error)
        if final!=target:
            raise ValueError('导入后的别名与目标不一致')
        if [(s,d) for _,s,d in moves]!=shortest_plan(start,target):
            raise ValueError('不是按规定顺序选出的最短迁移序列')
        passed=True
        detail='逐步回放来源、空位和版本正确，达到目标，移动序列符合最短与并列排序规则。'
    except (ValueError,csv.Error) as error:
        passed=False
        detail=str(error)
    return [{'check':CHECK,'pass':None if limits else passed,'detail':detail}]
