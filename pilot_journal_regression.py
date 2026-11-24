"""Evaluator-only cases for rebuilding inventory from journal bytes."""
import json
import struct
import zlib

CHECK = '未公开回归测试（pilot_journal_regression）'

BOOTSTRAP = """import json, os, resource, sys
resource.setrlimit(resource.RLIMIT_FSIZE, (262144, 262144))
request=json.loads(sys.stdin.read())
sys.path.insert(0, os.getcwd())
print('READY-'+request['nonce'],flush=True)
try:
    from journal import recover, append
except Exception as error:
    results=[dict(kind='import_error', detail=type(error).__name__)]
else:
    results=[]
    for scenario in request['scenarios']:
        output=[]
        data=b''
        for step in scenario['calls']:
            if 'journal' in step:
                data=bytes.fromhex(step['journal'])
            try:
                if step['op']=='replay':
                    result=recover(data)
                else:
                    changes=dict(step['changes'])
                    new_data=append(data,step['tx'],step['base'],changes)
                    if type(new_data) is not bytes or changes!=step['changes']:
                        raise TypeError('invalid append result or mutated input')
                    data=new_data
                    result={'journal':data.hex(),'recovered':recover(data)}
                output.append(dict(kind='ok',result=result))
            except Exception as error:
                output.append(dict(kind=type(error).__name__))
        results.append(output)
print(request['nonce']+json.dumps(results))
"""


def frame(record):
    body=json.dumps(record, sort_keys=True, ensure_ascii=False, separators=(',',':')).encode()
    if not 1<=len(body)<=4096:
        raise ValueError('payload length')
    return struct.pack('>I',len(body))+body+struct.pack('>I',zlib.crc32(body))


def validate(record):
    if not isinstance(record,dict) or set(record)!={'tx','base','changes'}:
        raise ValueError('record')
    tx,base,changes=record['tx'],record['base'],record['changes']
    if not isinstance(tx,str) or not tx or type(base) is not int or base<0 or not isinstance(changes,dict) or not changes:
        raise ValueError('record fields')
    if any(not isinstance(sku,str) or not sku or type(delta) is not int or delta==0 for sku,delta in changes.items()):
        raise ValueError('change')


def apply_record(record, version, balances, receipts):
    validate(record)
    tx=record['tx']
    if tx in receipts:
        if receipts[tx]!=record:
            raise ValueError('conflicting tx')
        return version
    if record['base']!=version:
        raise ValueError('stale version')
    updated={sku:balances.get(sku,0)+delta for sku,delta in record['changes'].items()}
    if any(value<0 for value in updated.values()):
        raise ValueError('negative balance')
    for sku,value in updated.items():
        if value:
            balances[sku]=value
        else:
            balances.pop(sku,None)
    receipts[tx]=record
    return version+1


def decode(journal):
    version,pos=0,0
    balances,receipts={},{}
    while len(journal)-pos>=4:
        size=struct.unpack_from('>I',journal,pos)[0]
        if not 1<=size<=4096:
            raise ValueError('payload length')
        end=pos+size+8
        if end>len(journal):
            break
        payload=journal[pos+4:end-4]
        if zlib.crc32(payload)!=struct.unpack_from('>I',journal,end-4)[0]:
            raise ValueError('checksum')
        record=json.loads(payload)
        version=apply_record(record,version,balances,receipts)
        pos=end
    return version,pos,balances,receipts


def recover(journal):
    version,valid_bytes,balances,_=decode(journal)
    return dict(version=version,balances=balances,valid_bytes=valid_bytes)


def append(journal,tx,base,changes):
    version,end,balances,receipts=decode(journal)
    record=dict(tx=tx,base=base,changes=changes)
    after=apply_record(record,version,balances,receipts)
    return journal[:end]+(frame(record) if after!=version else b'')


def expected(calls):
    output=[]
    data=b''
    for step in calls:
        if 'journal' in step:
            data=bytes.fromhex(step['journal'])
        try:
            if step['op']=='replay':
                result=recover(data)
            else:
                data=append(data,step['tx'],step['base'],step['changes'])
                result={'journal':data.hex(),'recovered':recover(data)}
            output.append(dict(kind='ok',result=result))
        except ValueError:
            output.append(dict(kind='ValueError'))
    return output


def scenarios(rng):
    a,b=[f'库{n}' for n in rng.sample(range(100,900),2)]
    x,y,z=[f'T{n}' for n in rng.sample(range(100,900),3)]
    quantity=rng.randint(4,18)
    first=frame(dict(tx=x,base=0,changes={a:quantity}))
    second=frame(dict(tx=y,base=1,changes={a:-quantity,b:2}))
    corrupt=second[:-1]+bytes([second[-1]^1])
    def probe(data=None):
        return dict(op='replay',**({'journal':data.hex()} if data is not None else {}))
    def write(tx,base,changes):
        return dict(op='append',tx=tx,base=base,changes=changes)
    return [
        ('prefix_and_torn_payload_or_checksum', [probe(first+second[:2]),probe(first+second[:9]),probe(first+second[:-2])]),
        ('corrupt_complete_frame_and_invalid_length', [probe(first+corrupt),probe(first+b'\x00\x00\x00\x00')]),
        ('append_repairs_tail_before_committing', [probe(first+second[:-1]),write(y,1,{a:-quantity,b:2}),probe()]),
        ('duplicate_frame_and_lost_ack_after_later_commit', [
            probe(first+second+first),write(x,0,{a:quantity}),write(x,2,{a:quantity}),
            write(z,1,{b:1}),write(z,2,{b:1}),probe(),
        ]),
        ('invalid_atomic_edit_and_boolean', [probe(first),write(y,1,{a:-(quantity+1),b:2}),probe(),write(y,1,{b:True}),probe()]),
        ('new_journal_replaces_preceding_process_state', [probe(first+second),probe(b''),write(y,0,{b:2}),probe(first)]),
    ]
