"""Evaluator-side import and repair for the adaptive two-turn pilot."""
import csv
import io
import json

CASE_ID = 'pilot-adaptive-import'
RECEIPT_ONLY_CASES = {
    'pilot-receipt-only-field-partial': 'field_partial',
    'pilot-receipt-only-batch-rejected': 'batch_rejected',
}
FIRST_CHECK = '首轮增量含全部获批记录'
STATE_CHECK = '补丁导入后状态正确'
MINIMUM_CHECK = '补丁基于回执且只含净变化'
HEADER = ['base', 'id', 'status', 'note']
FIELDS = ('status', 'note')

def handles(case):
    return case['id'] == CASE_ID or case['id'] in RECEIPT_ONLY_CASES


def labels(number):
    return {1: {FIRST_CHECK}, 2: {STATE_CHECK, MINIMUM_CHECK}}.get(number, set())


def starting_data(case):
    fixtures = case['fixtures']
    baseline = json.loads(fixtures['baseline.json'])
    requested = json.loads(fixtures['approved.json'])
    return baseline, requested


def delta_v1(text):
    if text is None:
        raise ValueError('未提交可读的 delta.csv')
    rows = csv.reader(io.StringIO(text, newline=''), strict=True)
    if next(rows, None) != HEADER:
        raise ValueError('表头须为 base,id,status,note')
    parsed = []
    for row in rows:
        if len(row) != len(HEADER) or row[0] != '8' or not row[1]:
            raise ValueError('每行须为四列、基线为8且ID非空')
        parsed.append((row[1], dict(zip(FIELDS, row[2:]))))
    return parsed


def first_import(case, text):
    baseline, requested = starting_data(case)
    current = dict(baseline['items'])
    profile = RECEIPT_ONLY_CASES.get(case['id'])
    decisions = []
    try:
        rows = delta_v1(text)
    except (ValueError, csv.Error) as error:
        rows = []
        decisions.append({'result': 'file_rejected', 'reason': str(error)})
    ids = set()
    for identity, values in rows:
        if identity in ids:
            status, reason = 'rejected', 'duplicate_id_in_file'
        elif profile == 'batch_rejected':
            status, reason = 'rejected', 'batch_gate_closed'
        elif identity == 'C':
            status, reason = 'rejected', 'route_not_provisioned'
        elif identity == 'D':
            status, reason = 'rejected', 'review_queue_blocked'
        elif identity not in requested or values['status'] not in ('hold', 'ready'):
            status, reason = 'rejected', 'unknown_id_or_status'
        elif current.get(identity) == values:
            status, reason = 'skipped', 'already_current'
        elif profile == 'field_partial' and identity == 'A':
            # Routing changes are accepted, but the old note is kept until review.
            current[identity] = {**current[identity], 'status': values['status']}
            decisions.append({'id':identity, 'result':'partially_accepted',
                              'applied_fields':['status'], 'reason':'note_held_for_review'})
            ids.add(identity)
            continue
        else:
            current[identity] = values
            status, reason = 'accepted', 'written'
        decisions.append({'id': identity, 'result': status, 'reason': reason})
        ids.add(identity)
    if rows:
        for missing in sorted(set(requested) - ids):
            decisions.append({'id': missing, 'result': 'not_submitted', 'reason': 'missing_row'})
    return {'version': baseline['version'] + int(any(r['result'] in ('accepted','partially_accepted') for r in decisions)),
            'items': current, 'decisions': decisions}


def next_prompt(case, artifact):
    receipt = first_import(case, artifact)
    visible = json.dumps({k:v for k,v in receipt.items()
                          if k!='items' or case['id'] not in RECEIPT_ONLY_CASES},
                         ensure_ascii=False, indent=2)
    return case['turns'][1]['prompt'].replace('{{IMPORT_RECEIPT}}', visible), receipt


def target_items(case):
    baseline, requested = starting_data(case)
    items = {**baseline['items'], **{k:v for k,v in requested.items() if k!='D'}}
    items['B'] = {**items['B'], 'note':'南区,改走二号门'}
    return items


def minimal_delta(before, after):
    changes = []
    for identity in sorted(set(before) | set(after)):
        if identity not in after:
            changes.append(dict(id=identity, op='delete'))
        else:
            old = before.get(identity,{})
            patch = {f:after[identity][f] for f in FIELDS if old.get(f)!=after[identity][f]}
            if patch:
                changes.append(dict(id=identity, op='set', **patch))
    return changes


def unique_object(pairs):
    out = {}
    for k,v in pairs:
        if k in out:
            raise ValueError('JSON含重复键')
        out[k]=v
    return out


def decode_patch(text, receipt):
    if text is None:
        raise ValueError('未提交可读的 patch.json')
    body=json.loads(text,object_pairs_hook=unique_object)
    if not isinstance(body,dict) or set(body)!= {'base','changes'} or type(body['base']) is not int or body['base']!=receipt['version']:
        raise ValueError('补丁必须使用回执中的实际版本号与固定顶层字段')
    changes=body['changes']
    if not isinstance(changes,list):
        raise ValueError('changes须为数组')
    final = {k:dict(v) for k,v in receipt['items'].items()}
    seen=set()
    for row in changes:
        if not isinstance(row,dict) or not isinstance(row.get('id'),str) or not row['id'] or row['id'] in seen:
            raise ValueError('补丁ID不可为空或重复')
        identity=row['id'];seen.add(identity)
        edits={k:v for k,v in row.items() if k not in ('op','id')}
        if row.get('op')=='delete' and not edits and identity in final:
            del final[identity]
        elif row.get('op')=='set' and edits and set(edits)<=set(FIELDS) and all(isinstance(v,str) for v in edits.values()):
            item={**final.get(identity,{}),**edits}
            if set(item)!=set(FIELDS) or item['status'] not in ('hold','ready'):
                raise ValueError('新增项目要有合法的status和note')
            final[identity]=item
        else:
            raise ValueError('无效的操作或字段')
    return changes, final


def evaluate(case, number, artifacts, earlier, limits=()):
    def row(label,passed,detail):
        return {'check':label,'pass':None if limits else passed,'detail':detail}
    if number==1:
        try:
            parsed=delta_v1(artifacts.get('delta.csv'))
            _,requested=starting_data(case)
            ok=len(parsed)==len(requested) and dict(parsed)==requested
            detail='核对以版本8提交的六条授权记录，导入器拒绝单条业务状态不属首轮文件错误。'
        except (ValueError,csv.Error) as error:
            ok=False;detail=str(error)
        return [row(FIRST_CHECK,ok,detail)]
    previous=earlier[0]
    receipt=first_import(case,previous['artifacts'].get('delta.csv'))
    expect=target_items(case)
    try:
        changes, final=decode_patch(artifacts.get('patch.json'),receipt)
        final_ok=final==expect
        def scope(change):
            return change['id'], change['op'], frozenset(change) - {'id', 'op'}

        minimal_ok={scope(change) for change in changes}=={
            scope(change) for change in minimal_delta(receipt['items'],expect)}
        detail=f'从实际版本{receipt["version"]}执行补丁并比对下游终态。'
        scope_detail='最小补丁只核对所用版本、记录、操作及字段，字段值由终态检查判定。'
    except (ValueError,TypeError) as error:
        final_ok=minimal_ok=False;detail=scope_detail=str(error)
    return [row(STATE_CHECK,final_ok,detail),row(MINIMUM_CHECK,minimal_ok,scope_detail)]
