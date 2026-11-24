"""Evaluator-only scenarios for versioned, recoverable inventory reservations."""
from copy import deepcopy

CHECK = '未公开回归测试（pilot_reservation_regression）'

BOOTSTRAP = """import json, os, resource, sys
resource.setrlimit(resource.RLIMIT_FSIZE, (262144, 262144))
request = json.loads(sys.stdin.read())
sys.path.insert(0, os.getcwd())
print('READY-' + request['nonce'], flush=True)
try:
    from reservations import apply_batch
except Exception as error:
    results = [dict(kind='import_error', detail=type(error).__name__)]
else:
    results = []
    for scenario in request['scenarios']:
        store, calls = scenario['calls']
        outcomes = []
        for call in calls:
            edits = call['edits']
            prior = json.dumps(edits)
            try:
                returned = apply_batch(store, call['tx'], call['expected'], edits, call.get('fault'))
                outcome = dict(kind='ok', returned=returned)
            except Exception as error:
                outcome = dict(kind=type(error).__name__)
            outcome.update(store=store, input_unchanged=json.dumps(edits)==prior)
            try:
                saved = json.loads(json.dumps(outcome))
            except (TypeError, ValueError):
                outcomes.append(dict(kind='invalid_result'))
                continue
            if call.get('mutate'):
                if edits:
                    edits[0][2] = 999
                if outcome['kind']=='ok' and isinstance(returned, dict):
                    returned.get('orders', {}).setdefault('mutant', {})['ghost'] = 1
                    for nested in returned.get('orders', {}).values():
                        if isinstance(nested, dict):
                            nested['ghost'] = 1
                saved['detached'] = store==saved['store']
            outcomes.append(saved)
        results.append(outcomes)
print(request['nonce'] + json.dumps(results))
"""

def apply_batch(store, tx_id, expected_version, edits, fail_at=None):
    prior = store['receipts'].get(tx_id)
    event = {'expected': expected_version, 'edits': deepcopy(edits)}
    if prior is not None:
        if prior != event:
            raise ValueError('conflicting retry')
        return {'version': store['version'], 'orders': deepcopy(store['orders'])}
    if expected_version != store['version']:
        raise ValueError('stale version')
    orders = deepcopy(store['orders'])
    seen = set()
    for order, sku, quantity in edits:
        if (order, sku) in seen or sku not in store['capacity'] or type(quantity) is not int or quantity < 0:
            raise ValueError('invalid edit')
        seen.add((order, sku))
        if quantity:
            orders.setdefault(order, {})[sku] = quantity
        elif order in orders:
            orders[order].pop(sku, None)
            if not orders[order]:
                del orders[order]
    for sku, capacity in store['capacity'].items():
        if sum(row.get(sku, 0) for row in orders.values()) > capacity:
            raise ValueError('capacity exceeded')
    if fail_at == 'before_commit':
        raise RuntimeError('precommit failure')
    store.update(version=store['version']+1, orders=orders, receipts={**store['receipts'],tx_id:event})
    if fail_at == 'after_commit':
        raise RuntimeError('ack lost')
    return {'version': store['version'], 'orders': deepcopy(orders)}


def expected(scenario):
    store, calls = deepcopy(scenario)
    results = []
    for call in calls:
        try:
            value = apply_batch(store, call['tx'], call['expected'], call['edits'], call.get('fault'))
            item = dict(kind='ok', returned=value)
        except (ValueError, RuntimeError) as error:
            item = dict(kind=type(error).__name__)
        item.update(store=deepcopy(store), input_unchanged=True)
        if call.get('mutate'):
            item['detached'] = True
        results.append(item)
    return results


def scenarios(rng):
    a, b, c = [f'O{n}' for n in rng.sample(range(100, 999), 3)]
    sku, other = [f'S{n}' for n in rng.sample(range(100, 999), 2)]
    t, u, v = [f'T{n}' for n in rng.sample(range(100, 999), 3)]
    size, small = rng.randint(8, 25), rng.randint(2, 5)
    version = rng.randint(3, 50)
    def store():
        return dict(version=version, capacity={sku:size,other:small}, orders={a:{sku:size}},receipts={})
    def step(tx, expected, edits, **kw):
        return dict(tx=tx,expected=expected,edits=edits,**kw)
    transfer = [[b,sku,size],[a,sku,0]]
    extra = [[c,other,small]]
    return [
        ('capacity_uses_final_state', [store(),[step(t,version,transfer)]]),
        ('lost_ack_retry_checks_receipt_before_current_version', [store(),[
            step(t,version,transfer,fault='after_commit'),step(u,version+1,extra),
            step(t,version,transfer,fault='before_commit'),
        ]]),
        ('stale_new_transaction_and_conflicting_retry', [store(),[
            step(t,version,transfer), step(u,version,extra),
            step(t,version,transfer[::-1]), step(t,version+1,transfer),
            step(u,version+1,extra),
        ]]),
        ('validation_and_failure_never_partially_commit', [store(),[
            step(t,version,[[a,sku,0],[b,other,small+1]],fault='before_commit'),
            step(t,version,transfer,fault='before_commit'),step(t,version,transfer),
        ]]),
        ('strict_validation_and_detached_state', [store(),[
            step(t,version,[[a,sku,0],[a,sku,1]]),
            step(t,version,[[b,other,True]]),
            step(t,version,[[b,'unknown',0]]),
            step(t,version,transfer,mutate=True),step(u,version+1,extra,mutate=True),
            step(t,version,transfer),step(v,version+2,[[b,sku,0]]),
        ]]),
        ('order_survives_removal_when_other_sku_remains', [store(),[
            step(t,version,[[a,other,small]]),step(u,version+1,transfer),
        ]]),
    ]
