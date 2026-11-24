"""Private reference and differential scenarios for the grouped inventory journal."""
from copy import deepcopy
import json
import struct
import zlib

CASE_ID = 'pilot-grouped-inventory-journal'
CHECK = '未公开回归测试（pilot_batch_journal_regression）'

BOOTSTRAP = """import copy, json, os, resource, sys
resource.setrlimit(resource.RLIMIT_FSIZE, (262144, 262144))
request = json.loads(sys.stdin.read())
sys.path.insert(0, os.getcwd())
print('READY-' + request['nonce'], flush=True)
try:
    from journal import append, recover
except Exception as error:
    results = [dict(kind='import_error', detail=type(error).__name__)]
else:
    results = []
    for scenario in request['scenarios']:
        data = b''
        output = []
        for call in scenario['calls']:
            if 'journal' in call:
                data = bytes.fromhex(call['journal'])
            try:
                if call['op'] == 'recover':
                    result = recover(data)
                else:
                    ops = copy.deepcopy(call['ops'])
                    result_bytes = append(data, call['tx'], call['base'], ops)
                    if type(result_bytes) is not bytes or ops != call['ops']:
                        raise TypeError('mutation or invalid return')
                    data = result_bytes
                    result = {'journal': data.hex(), 'recovered': recover(data)}
                output.append(dict(kind='ok', result=result))
            except ValueError:
                output.append(dict(kind='ValueError'))
            except Exception as error:
                output.append(dict(kind=type(error).__name__))
        results.append(output)
print(request['nonce'] + json.dumps(results))
"""


def frame(record):
    body = json.dumps(record, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()
    if not 1 <= len(body) <= 4096:
        raise ValueError('payload length')
    return struct.pack('>I', len(body)) + body + struct.pack('>I', zlib.crc32(body))


def group(tx, base, ops):
    return [dict(kind='open', tx=tx, base=base, count=len(ops)),
            *(dict(kind='line', i=i, sku=sku, delta=delta) for i, (sku, delta) in enumerate(ops, 1)),
            dict(kind='commit', tx=tx)]


def pack(tx, base, ops):
    return b''.join(map(frame, group(tx, base, ops)))


def string(value):
    return isinstance(value, str) and bool(value)


def integer(value):
    return type(value) is int


def open_record(record):
    return (set(record) == {'kind', 'tx', 'base', 'count'} and record['kind'] == 'open'
            and string(record['tx']) and integer(record['base']) and record['base'] >= 0
            and integer(record['count']) and 1 <= record['count'] <= 12)


def decode_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('duplicate field')
        result[key] = value
    return result


def apply(tx, base, ops, version, balances, committed):
    if tx in committed:
        if committed[tx] != (base, ops):
            raise ValueError('conflicting retry')
        return version, balances
    if base != version:
        raise ValueError('stale base')
    updated = dict(balances)
    for sku, delta in ops:
        updated[sku] = updated.get(sku, 0) + delta
    if any(value < 0 for value in updated.values()):
        raise ValueError('overdrawn')
    committed[tx] = base, ops
    return version + 1, {sku: value for sku, value in updated.items() if value}


def scan(data):
    position = valid = version = 0
    balances, committed = {}, {}
    opened = None
    lines = []
    while len(data) - position >= 4:
        size = struct.unpack_from('>I', data, position)[0]
        if not 1 <= size <= 4096:
            raise ValueError('payload length')
        end = position + size + 8
        if end > len(data):
            break
        payload = data[position + 4:end - 4]
        if zlib.crc32(payload) != struct.unpack_from('>I', data, end - 4)[0]:
            raise ValueError('CRC')
        record = json.loads(payload.decode('utf-8'), object_pairs_hook=decode_object)
        if not isinstance(record, dict):
            raise ValueError('record')
        if opened is None:
            if not open_record(record):
                raise ValueError('expected open')
            opened, lines = record, []
        elif len(lines) < opened['count']:
            if (set(record) != {'kind', 'i', 'sku', 'delta'} or record['kind'] != 'line'
                    or not integer(record['i']) or record['i'] != len(lines) + 1
                    or not string(record['sku']) or not integer(record['delta']) or not record['delta']):
                raise ValueError('expected next line')
            lines.append([record['sku'], record['delta']])
        else:
            if record != {'kind': 'commit', 'tx': opened['tx']}:
                raise ValueError('expected matching commit')
            version, balances = apply(opened['tx'], opened['base'], lines, version, balances, committed)
            valid = end
            opened = None
        position = end
    return version, balances, valid, committed


def recover(data):
    version, balances, valid, _ = scan(data)
    return {'version': version, 'balances': balances, 'valid_bytes': valid}


def append(data, tx, base, ops):
    version, balances, valid, committed = scan(data)
    if (not string(tx) or not integer(base) or base < 0 or type(ops) is not list or not 1 <= len(ops) <= 12
            or any(type(line) is not list or len(line) != 2 or not string(line[0])
                   or not integer(line[1]) or not line[1] for line in ops)):
        raise ValueError('invalid batch')
    encoded = pack(tx, base, ops)
    next_version, _ = apply(tx, base, deepcopy(ops), version, balances, committed)
    return data[:valid] + (encoded if next_version != version else b'')


def expected(calls):
    output = []
    data = b''
    for call in calls:
        if 'journal' in call:
            data = bytes.fromhex(call['journal'])
        try:
            if call['op'] == 'recover':
                result = recover(data)
            else:
                data = append(data, call['tx'], call['base'], call['ops'])
                result = {'journal': data.hex(), 'recovered': recover(data)}
            output.append(dict(kind='ok', result=result))
        except ValueError:
            output.append(dict(kind='ValueError'))
    return output


def scenarios(rng):
    a, b = [f'货{n}' for n in rng.sample(range(10, 100), 2)]
    x, y, z = [f'B{n}' for n in rng.sample(range(100, 999), 3)]
    amount = rng.randint(3, 15)
    first_ops = [[a, amount], [b, 2]]
    second_ops = [[a, -amount - 1], [b, -2], [a, 1]]
    first, second = pack(x, 0, first_ops), pack(y, 1, second_ops)
    opening, *lines, _ = map(frame, group(y, 1, second_ops))
    tail = b''.join([opening, *lines])
    intact = pack(z, 1, [[b, 1]])
    corrupt = intact[:-1] + bytes([intact[-1] ^ 1])

    def read(data=None):
        return dict(op='recover', **({'journal': data.hex()} if data is not None else {}))

    def write(tx, base, ops):
        return dict(op='append', tx=tx, base=base, ops=ops)

    def raw(body):
        return struct.pack('>I', len(body)) + body + struct.pack('>I', zlib.crc32(body))

    return [
        ('all_group_crash_boundaries', [read(first + second[:end]) for end in
                                       [1, 4, len(opening), len(opening) + 5, len(tail), len(second) - 1, len(second)]]),
        ('uncommitted_group_replaced_by_new_batch', [read(first + tail), write(z, 1, [[b, 3]]), read()]),
        ('retry_older_batch_truncates_open_tail', [read(first + second + pack(z, 2, [[a, 1]])[:-1]),
                                                  write(x, 0, first_ops), read()]),
        ('complete_crc_error_is_fatal', [read(first + corrupt), write(z, 1, [[a, 1]])]),
        ('complete_bad_sequence_is_fatal_without_commit', [read(first + opening + lines[1]), read(first + opening + opening),
                                                           read(first + tail + frame(dict(kind='commit', tx=x)))]),
        ('historical_duplicate_and_order_conflict', [read(first + second + first), write(x, 0, first_ops),
                                                     write(x, 0, first_ops[::-1]), write(x, 2, first_ops),
                                                     read(first + second + pack(x, 0, first_ops[::-1]))]),
        ('final_balance_only_and_failed_write_rollback', [read(first), write(y, 1, [[a, -amount - 1], [b, 1]]),
                                                           read(), write(y, 1, second_ops), read()]),
        ('business_checks_deferred_to_commit', [read(first + pack(y, 9, [[b, -99]])[:-1]),
                                                read(first + pack(y, 9, [[b, -99]])),
                                                read(first + pack(y, 1, [[b, -99]])), read(first)]),
        ('strict_types_and_json_keys', [read(first + raw(b'{"kind":"open","tx":"a","tx":"b","base":1,"count":1}')),
                                       read(first + raw(b'{')), read(first + raw(bytes([255]))),
                                       read(first + frame(dict(kind='open', tx=y, base=True, count=1))),
                                       write(y, 1, [[a, True]]), write(y, False, [[a, 1]])]),
        ('noncanonical_valid_json_preserves_prefix', [
            read(b''.join(raw(json.dumps(record, ensure_ascii=False).encode()) for record in group(x, 0, first_ops))),
            write(x, 0, first_ops), write(y, 1, second_ops)]),
        ('length_and_count_limits', [read(first + b'\x00\x00\x10\x01'), write(y, 1, []),
                                     write(y, 1, [[a, 1]] * 13), write(y, 1, [['甲' * 2000, 1]])]),
        ('independent_buffers', [read(first + second), read(b''), write(x, 0, [[b, 6]]), read(first)]),
    ]
