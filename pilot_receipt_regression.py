"""Evaluator-only reference and scenarios for the recoverable receipt pilot."""
import copy

CHECK = '未公开回归测试（pilot_receipt_regression）'

BOOTSTRAP = """import json, resource, sys
resource.setrlimit(resource.RLIMIT_FSIZE, (262144, 262144))
request = json.loads(sys.stdin.read())
sys.path.insert(0, __import__('os').getcwd())
print('READY-' + request['nonce'], flush=True)
def run(allocation, calls):
    store = None
    results = []
    for call in calls:
        if 'opening' in call:
            store = {'balances': call['opening'], 'applied': {}}
        rows = call['rows']
        original = json.dumps(rows, sort_keys=True)
        try:
            if 'batch' in call:
                value = allocation.apply_batch(store, call['batch'], rows, call.get('fail_at'))
            else:
                value = allocation.replay(store['balances'], rows)
            result = {'kind': 'ok', 'returned': value}
        except Exception as error:
            result = {'kind': type(error).__name__}
        result.update(store=store, input_unchanged=json.dumps(rows, sort_keys=True) == original)
        try:
            results.append(json.loads(json.dumps(result)))
        except (TypeError, ValueError):
            results.append({'kind': 'invalid_result'})
        if result['kind'] == 'ok' and call.get('probe_alias') and isinstance(value, dict):
            value['__returned_only__'] = 1
            results[-1]['detached'] = '__returned_only__' not in store['balances']
        if call.get('probe_input_alias') and rows:
            rows[0][1] += 999
            results[-1]['payload_detached'] = json.dumps(store, sort_keys=True) == json.dumps(results[-1]['store'], sort_keys=True)
    return results
try:
    import allocation
except Exception as error:
    results = [{'kind': 'import_error', 'detail': type(error).__name__}]
else:
    results = [run(allocation, scenario['calls']) for scenario in request['scenarios']]
print(request['nonce'] + json.dumps(results))
"""

def replay(opening, rows):
    result = dict(opening)
    for sku, quantity in rows:
        if type(quantity) is not int or quantity <= 0:
            raise ValueError('quantity')
        result[sku] = result.get(sku, 0) + quantity
    return result


def apply_batch(store, batch_id, rows, fail_at=None):
    applied = store['applied']
    if batch_id in applied:
        if applied[batch_id] != rows:
            raise ValueError('batch contents conflict')
        return dict(store['balances'])
    updated = replay(store['balances'], rows)
    if fail_at == 'before_commit':
        raise RuntimeError('before commit')
    store.update(balances=updated, applied={**applied, batch_id: copy.deepcopy(rows)})
    if fail_at == 'after_commit':
        raise RuntimeError('after commit')
    return dict(updated)


def expected(calls):
    results = []
    for call in copy.deepcopy(calls):
        if 'opening' in call:
            store = {'balances': call['opening'], 'applied': {}}
        try:
            if 'batch' in call:
                value = apply_batch(store, call['batch'], call['rows'], call.get('fail_at'))
            else:
                value = replay(store['balances'], call['rows'])
            result = {'kind': 'ok', 'returned': value}
        except (RuntimeError, ValueError) as error:
            result = {'kind': type(error).__name__}
        result.update(store=copy.deepcopy(store), input_unchanged=True)
        if result['kind'] == 'ok' and call.get('probe_alias'):
            result['detached'] = True
        if call.get('probe_input_alias') and call['rows']:
            result['payload_detached'] = True
        results.append(result)
    return results


def scenarios(rng):
    a, b = [f'Q{n}' for n in rng.sample(range(1000, 9999), 2)]
    x, y, z, w = [f'B{n}' for n in rng.sample(range(1000, 9999), 4)]
    n, m = rng.randint(2, 90), rng.randint(2, 90)
    one = [[a, n], [b, m], [a, n]]
    two = [[a, m], [b, n]]
    opening = {a: rng.randint(1, 99)}
    return [
        ('failure_before_commit_then_retry', [
            dict(opening=opening, batch=x, rows=one, fail_at='before_commit'),
            dict(batch=x, rows=one), dict(batch=x, rows=one),
        ]),
        ('ack_lost_then_retry_after_another_batch', [
            dict(opening=opening, batch=x, rows=one, fail_at='after_commit'),
            dict(batch=y, rows=two), dict(batch=x, rows=one, fail_at='before_commit'),
        ]),
        ('same_key_changed_order_and_quantity', [
            dict(opening=opening, batch=x, rows=one),
            dict(batch=x, rows=one[1:] + one[:1], fail_at='after_commit'),
            dict(batch=x, rows=[[a, n + 1], *one[1:]]),
            dict(batch=x, rows=one),
        ]),
        ('invalid_line_and_legacy_replay_without_mutation', [
            dict(opening=opening, batch=z, rows=[[a, n], [b, 0]]),
            dict(batch=z, rows=[[a, n], [b, -1]]),
            dict(batch=z, rows=two),
            dict(rows=one, probe_alias=True), dict(rows=[[a, True]]),
        ]),
        ('detach_return_and_saved_payload', [
            dict(opening=opening, batch=w, rows=one, probe_alias=True, probe_input_alias=True),
            dict(batch=w, rows=one), dict(batch=y, rows=two),
        ]),
    ]
