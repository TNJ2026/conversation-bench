"""Private reference for mixed legacy/grouped inventory and checkpoint recovery."""
import json
from pathlib import Path
import struct
import zlib

import pilot_batch_journal_regression as batch

CASE_PREFIX = 'pilot-checkpoint-inventory-'
CHECK = '未公开回归测试（pilot_checkpoint_regression）'
BOOTSTRAP = batch.BOOTSTRAP


def scan(data):
    position = valid = version = 0
    balances, committed = {}, {}
    opened = None
    ops = []
    while len(data) - position >= 4:
        size = struct.unpack_from('>I', data, position)[0]
        if not 1 <= size <= 4096:
            raise ValueError('payload length')
        end = position + size + 8
        if end > len(data):
            break
        payload = data[position+4:end-4]
        if zlib.crc32(payload) != struct.unpack_from('>I',data,end-4)[0]:
            raise ValueError('CRC')
        record = json.loads(payload.decode('utf-8'),object_pairs_hook=batch.decode_object)
        if not isinstance(record,dict):
            raise ValueError('record')
        kind = record.get('kind')
        if opened is None and kind=='checkpoint':
            if position or set(record)!={'kind','version','balances','entries'}:
                raise ValueError('checkpoint position or fields')
            entries = record['entries']
            claimed = record['balances']
            if (not isinstance(entries,list) or not isinstance(claimed,dict)
                    or not batch.integer(record['version']) or record['version']<0
                    or any(not batch.string(sku) or not batch.integer(n) or n<=0 for sku,n in claimed.items())):
                raise ValueError('checkpoint values')
            for entry in entries:
                if not isinstance(entry,dict) or set(entry)!={'tx','base','ops'}:
                    raise ValueError('checkpoint entry')
                check_inputs(entry['tx'],entry['base'],entry['ops'])
                if entry['tx'] in committed:
                    raise ValueError('duplicate archive transaction')
                version,balances = batch.apply(entry['tx'],entry['base'],entry['ops'],version,balances,committed)
            if claimed!=balances or record['version']!=version:
                raise ValueError('checkpoint does not match archive')
            valid = end
        elif opened is None and kind=='legacy':
            if set(record)!={'kind','tx','base','sku','delta'}:
                raise ValueError('legacy fields')
            change = [[record['sku'],record['delta']]]
            check_inputs(record['tx'],record['base'],change)
            version,balances = batch.apply(record['tx'],record['base'],change,version,balances,committed)
            valid = end
        elif opened is None:
            if not batch.open_record(record):
                raise ValueError('expected open')
            opened,ops = record,[]
        elif len(ops)<opened['count']:
            if (set(record)!={'kind','i','sku','delta'} or kind!='line' or not batch.integer(record['i'])
                    or record['i']!=len(ops)+1):
                raise ValueError('expected next line')
            change = [record['sku'],record['delta']]
            check_inputs(opened['tx'],opened['base'],[change])
            ops.append(change)
        else:
            if record != {'kind':'commit','tx':opened['tx']}:
                raise ValueError('expected matching commit')
            version,balances = batch.apply(opened['tx'],opened['base'],ops,version,balances,committed)
            valid,opened = end,None
        position = end
    return version,balances,valid,committed


def check_inputs(tx,base,ops):
    if (not batch.string(tx) or not batch.integer(base) or base<0 or not isinstance(ops,list)
            or not 1<=len(ops)<=12 or any(not isinstance(line,list) or len(line)!=2
                or not batch.string(line[0]) or not batch.integer(line[1]) or not line[1] for line in ops)):
        raise ValueError('invalid transaction')


def recover(data):
    version,balances,valid,_ = scan(data)
    return dict(version=version,balances=balances,valid_bytes=valid)


def append(data,tx,base,ops):
    version,balances,valid,committed = scan(data)
    check_inputs(tx,base,ops)
    next_version,_ = batch.apply(tx,base,ops,version,balances,committed)
    return data[:valid] + (batch.pack(tx,base,ops) if next_version!=version else b'')


def expected(calls):
    result,data = [],b''
    for step in calls:
        if 'journal' in step:
            data = bytes.fromhex(step['journal'])
        try:
            if step['op']=='recover':
                value = recover(data)
            else:
                data = append(data,step['tx'],step['base'],step['ops'])
                value = dict(journal=data.hex(),recovered=recover(data))
            result.append(dict(kind='ok',result=value))
        except ValueError:
            result.append(dict(kind='ValueError'))
    return result


def scenarios(rng):
    x,y,z = rng.sample(range(100,999),3)
    a,b,c = [f'B{n}' for n in (x,y,z)]
    sku,other = f'货{x}',f'货{y}'
    n = rng.randint(2,11)
    leg = batch.frame(dict(kind='legacy',tx=a,base=0,sku=sku,delta=n))
    bops = [[sku,-n-1],[other,2],[sku,1]]
    grp = batch.pack(b,1,bops)
    entries = [dict(tx=a,base=0,ops=[[sku,n]]),dict(tx=b,base=1,ops=bops)]
    cp = dict(kind='checkpoint',version=2,balances={other:2},entries=entries)
    archive = batch.frame(cp)
    tail = batch.pack(c,2,[[other,1]])
    damaged = tail[:-1] + bytes([tail[-1]^1])

    def read(data=None):
        return dict(op='recover',**({'journal':data.hex()} if data is not None else {}))

    def write(tx,base,ops):
        return dict(op='append',tx=tx,base=base,ops=ops)

    return [
        *batch.scenarios(rng),
        ('legacy_and_grouped_one_identity', [
            read(leg+grp+leg), read(leg+grp+batch.pack(a,0,[[sku,n]])),
            write(a,0,[[sku,n]]), write(a,2,[[sku,n]]),
            write(c,2,[[other,1]]), read()]),
        ('archive_replaces_physical_prefix', [
            read(archive), read(archive+tail), write(a,0,[[sku,n]]),
            write(b,1,bops), write(b,1,bops[::-1]),
            read(archive+leg+grp), read(archive+tail[:-1]), write(c,2,[[other,1]])]),
        ('corruption_after_archive_not_truncation', [
            read(archive+damaged), write(c,2,[[other,1]]), read(archive+tail)]),
        ('archive_totals_versions_and_duplicate_receipts', [
            read(batch.frame(dict(cp,version=3))), read(batch.frame(dict(cp,balances={other:3}))),
            read(batch.frame(dict(cp,balances={other:True}))),
            read(batch.frame(dict(cp,entries=[*entries,entries[0]]))),
            read(batch.frame(dict(cp,entries=entries[::-1]))), read(archive)]),
        ('archive_must_be_initial_and_complete', [
            read(archive[:3]), read(archive[:-1]), read(archive+archive),
            read(leg+archive), read(grp[:len(batch.frame(batch.group(b,1,bops)[0]))]+archive),read(b'')]),
        ('legacy_torn_and_legacy_conflict', [
            read(leg[:-1]), read(leg), read(leg+batch.frame(dict(kind='legacy',tx=a,base=0,sku=sku,delta=n+1))),
            read(leg+batch.frame(dict(kind='legacy',tx=c,base=True,sku=sku,delta=1)))]),
    ]


def reference_source():
    """Return a standalone reference for verifier smoke checks."""
    base = Path(batch.__file__).read_text()
    helpers = base[base.index('def frame('):base.index('def scan(')]
    source = Path(__file__).read_text()
    core = source[source.index('def scan('):source.index('def expected(')].replace('batch.','')
    return 'import json, struct, zlib\n\n'+helpers+core
