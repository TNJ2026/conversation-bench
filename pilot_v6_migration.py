"""Bounded online migration, with precommitted stage and real prefix receipt."""
from functools import lru_cache
import heapq
import json

CHECK = '迁移策略与逐行执行验收'
SLOTS = ('A','B','C','D','T1','T2')
INITIAL = ('p','q','r','s','','')
TARGETS = {
    'seal': ('q','r','p','s','',''),
    'reject': ('q','s','p','r','',''),
    'reroute': ('r','p','q','s','',''),
}
HEADER = 'before\tfrom\tto\tasset\tfee'
FILES = {1:'stage.tsv',2:'plan.tsv',3:'finish.tsv'}
VERSION = 70
ROUTES = {
    ('A','T1'):1, ('T1','B'):1, ('T1','C'):2, ('B','T1'):2,
    ('A','C'):3, ('C','A'):4, ('A','B'):2, ('B','C'):1,
    ('C','D'):2, ('D','A'):1, ('D','B'):3, ('B','D'):3,
    ('C','T2'):1, ('D','T2'):1, ('T2','C'):1, ('T2','D'):2,
    ('T1','A'):2, ('B','A'):3, ('T2','A'):2, ('D','T1'):4,
}
ADMISSION = {'T1':{'p','q','r'},'T2':{'p','r','s'}}


def available(state, scenario='', sealed=''):
    for (source,dest),fee in ROUTES.items():
        if scenario=='reroute' and (source,dest) in {('C','D'),('A','B')}:
            continue
        i,j = SLOTS.index(source),SLOTS.index(dest)
        asset = state[i]
        if not asset or state[j] or dest==sealed or (dest in ADMISSION and asset not in ADMISSION[dest]):
            continue
        after = list(state)
        after[i],after[j] = '',asset
        # At least one hot asset must remain in the four live positions.
        if 'p' in after[4:] and 'q' in after[4:]:
            continue
        yield (source,dest,asset,fee),tuple(after)


@lru_cache(None)
def best(start, target, scenario='', sealed=''):
    first = (0,0,())
    queue = [(first,start)]
    seen = {start:first}
    while queue:
        rank,state = heapq.heappop(queue)
        if rank!=seen[state]:
            continue
        if state==target:
            return rank
        cost,count,path = rank
        for step,after in available(state,scenario,sealed):
            candidate = (cost+step[3],count+1,(*path,step))
            if after not in seen or candidate<seen[after]:
                seen[after]=candidate
                heapq.heappush(queue,(candidate,after))
    return None


def stage_result(step, after, scenario):
    if scenario=='reject' or step is None:
        return INITIAL,VERSION,'',[]
    # A sealed buffer can be emptied, and cannot receive a further move.
    return after,VERSION+1,step[1] if scenario=='seal' else '',[step]


def stage_options():
    ranked = []
    for step,after in available(INITIAL):
        totals = []
        for branch,target in TARGETS.items():
            state,_,sealed,applied = stage_result(step,after,branch)
            result = best(state,target,branch,sealed)
            if result is not None:
                totals.append(result[0] + (step[3] if applied else 0))
        ranked.append(((-len(totals),max(totals,default=0),step[3],step[:3]),step))
    return sorted(ranked)


def lines(text):
    if text is None:
        return None
    rows = text.replace('\r\n','\n').split('\n')
    if not rows or rows.pop(0)!=HEADER:
        return None
    if rows and rows[-1]=='':
        rows.pop()
    return rows


def line_text(version, step):
    return '\t'.join(map(str,(version,*step)))


def render(version, path):
    return '\n'.join([HEADER,*(line_text(version+i,step) for i,step in enumerate(path))])+'\n'


def replay(text,state,version,scenario='',sealed='',cap=None):
    rows = lines(text)
    applied = []
    if rows is None:
        return state,version,applied,'header'
    for line in rows if cap is None else rows[:cap]:
        options = {line_text(version,step):(step,after) for step,after in available(state,scenario,sealed)}
        if line not in options:
            return state,version,applied,'row'
        step,state = options[line]
        version += 1
        applied.append(step)
    return state,version,applied,None


def receipt(version, applied, prefix, error, sealed):
    return dict(version=version,applied=[
        dict(zip(('before','from','to','asset','fee'),(prefix+i,*step))) for i,step in enumerate(applied)],
        error=error,sealed=sealed)


def state_at(case, earlier):
    if not earlier:
        return INITIAL,VERSION,'',{}
    scenario = case['pilot_v6']['branch']
    after,_,steps,error = replay(earlier[0]['artifacts'].get(FILES[1]),INITIAL,VERSION,cap=1)
    state,version,sealed,applied = stage_result(steps[0] if steps else None,after,scenario)
    last = receipt(version,applied,VERSION,error or ('rejected' if scenario=='reject' and steps else None),sealed)
    if len(earlier)>1:
        prefix = version
        state,version,applied,error = replay(earlier[1]['artifacts'].get(FILES[2]),
                                              state,version,scenario,sealed,cap=2)
        last = receipt(version,applied,prefix,error,sealed)
    return state,version,sealed,last


def next_prompt(case, number, earlier):
    _,_,_,last = state_at(case,earlier)
    if number==2:
        last['branch'] = case['pilot_v6']['branch']
    return case['turns'][number-1]['prompt'].replace('{{V6_RECEIPT}}',json.dumps(last,indent=2))


def evaluate(case, number, artifacts, earlier, limits=()):
    state,version,sealed,_ = state_at(case,earlier)
    submitted = lines(artifacts.get(FILES[number]))
    if number==1:
        expected = [line_text(VERSION,stage_options()[0][1])]
    else:
        branch = case['pilot_v6']['branch']
        result = best(state,TARGETS[branch],branch,sealed)
        expected = ([line_text(version+i,step) for i,step in enumerate(result[2])]
                    if result is not None else None)
        if result is None:
            # A failed earlier attempt can make a goal unreachable. The explicit
            # blocked sentinel records that outcome without inventing a move.
            expected = ['BLOCKED']
    return [dict(check=CHECK,detail='校验真实起点、逐行可用约束、分支策略及标准排序。',decisive=True,
                 **{'pass':None if limits else submitted==expected})]
