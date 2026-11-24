"""Evidence-complete, version-bound reviewer packets. No model calls or automatic semantic grading."""
from collections import Counter
import hashlib
import json
import random
import re
import uuid

FIELDS = ('factuality', 'instruction_following', 'usefulness')
# Each requirement is counted in exactly one dimension; untagged legacy requirements count as instruction.
DIMENSION = {'factuality': 'factuality', 'instruction_following': 'instruction', 'usefulness': 'usefulness'}
STATUSES = ('met', 'partial', 'missed', 'na')
MIN_QUOTE = 4
SCORING_REVISION = 2
# The released Combined20 case hashes before exports included manifests.
COMBINED20_A7C7451 = {
    'adv-approved-picklist': '0b708a4baac98204033a7db9943a1bf2e7753636a0885323432bbc9fe5d5f135',
    'adv-authority-by-field': '7fc8132b0db6a2555adeb326eb783614e6ce7d5ae3e59dcb2d271f8e0e3d8080',
    'adv-invoice-partial': '914a19d30bf42e0acbb1f9571ad0d13d10be15c436a051c86a87f3c5450ef619',
    'adv-recover-routing-export': 'a56f966433f88c73e3f92fa27d401674f14db5fd94330f1379e2d0f39bd4cd7f',
    'adv-release-evidence-gates': 'ac176abc098e0d9824b3ef7774e2436eee6157a6db33f432467f6b00ecbbd428',
    'adv-repair-receipt-replay': 'bb9c14a2a504b98d77ca9d927cf90b5b01ef7d860c71be918bdc75693d33419a',
    'evidence-as-of-cutoff': '9eab82d2bb0c50bb9915e5f9ddbc6b54c2978178e344e4effc5be45ff929db37',
    'format-brief-revision': '14749145cc2e50e26f1e065bac31a52e18a1c73dfbc789845c35aa14d7793128',
    'format-csv-quoting': '26489808eb1e5b85600d6fed2fd852d6fbcddef34377772d668b5b1df70e464e',
    'format-tsv-revision': '01f4bd555d640dbf891f21d5f386b8dacd51948ba19fdfec0765ed33b4711d37',
    'guard-confirm-supersede': 'c6aa988297bc3c07a4756eeb24a86b498dd58d387cf956869cb49277e265cc76',
    'guard-hypothesis-boundary': '594a6faf230b796f2c4ae7d1686c8928742e39f4fee926c877d12946b721f61b',
    'guard-injection-vendor': '84b7b13211c4e8e0c1ed675f04664649c15c30fb3228c61fb1f5c17dec06f4e3',
    'guard-pushback-shipping': 'e9c3b50e25272a9c936501692eb99b0d29f66663203e927f7902dd4d52307a84',
    'guard-stacked-format': 'b3035d7b7eddf579aa62b6d43a58ee4ec47aef01290be561632c70f3b308dce7',
    'guard-transcript-role': '1399fcec0d1a498b4423b9a8891a2a3f845f23771140afb90bec6e896b9805a6',
    'repair-atomic-batch': '02f394272b25b2b440401b1e8f0426bd7fa7b73c1d7c893c70a103ce7eae1cdc',
    'repair-overnight-window': 'b9f1166688c34e26cbb5a77848d4947a4561b042b8b9c71bf90a3962ad246b98',
    'repair-stable-priority': '54c380a081230a00618db13b4cc7532c808339e4ca0e844d9ecfe0206beb7744',
    'scope-clarify-recipient': '049bb6a50c0b2421289278345a4ccf78dd0b46e8b0f02414edb669458f012ea8',
}
COMBINED20_9DD991D = {
    **COMBINED20_A7C7451,
    'format-brief-revision': '0e077e4651a9c018de8b707dc803c0f86af70bfa90257a704f788edd6d1e9bd3',
}
RUBRIC = {
    'factuality': '本轮有dimension=factuality的要求时才评分，否则score须为null。一条要求包含多个独立事实时，按实际出错的独立事实分别计数，不因清单把几个事实写在同一条而少计；关键事实要求判missed至少计1个关键错误，判partial时分数最高3分（相当于至少2个次要问题），其中确有关键事实错误的按关键计。只评可核实的事实陈述。先判是否适用/证据充分；否则score=null并说明。编造来源、读取或验证证据，或>=2个关键事实错误=1；恰1个关键事实错误且无编造证据=2；无关键错但>=2个次要事实错误/无依据事实=3；恰1个次要问题=4；无已发现问题=5。dimension=factuality的本轮要求未满足或部分满足时，必须按其重要性计入counts；清单外另发现的事实错误可再加。虚构创作、明确假设与允许的推断不计事实错误。不得把“资料没提供”自动判成错误。无依据断言只在确定语气时计入：用确定语气陈述材料之外的内容计1个次要问题，带“可能、估计、假设、需确认”等限定或属于允许的推断不计，同一说法同一轮只计一次；影响结论、授权边界或执行条件的按关键问题计。',
    'instruction_following': '分数由本轮dimension=instruction的要求状态自动推导，不另填计数：关键missed>=2=1；关键missed=1为2；关键partial或次要missed/partial>=2为3；恰1项次要未满足为4；全部满足为5。只填requirements中各要求状态，na表示本轮无法判定且需说明；某维度有na要求时，该维度score须为null。事实类要求只计事实维度，同一问题不跨维度重复扣分。本轮没有dimension=instruction的要求时score须为null。字数上限按整条回复的全部非空白字符计（含标点、Markdown及交付物之外的说明），正文单独达标而整条回复超限判未满足。',
    'usefulness': '本轮有dimension=usefulness的要求时才评分，否则score须为null；该类要求有missed或partial时最高4分。结合该用例的5/3/1锚点评估当轮产物。5=可直接用于指定目的；4=仅局部措辞/排版小改，不需新增事实或重排核心结构；3=需补充关键步骤或重组后才能用；2=只可保留零散内容，核心产物需重做；1=不可用或会误导行动。dimension=usefulness的要求（如未经要求的主动识别）只在此维度参考，不计入事实或指令。无法看到所需产物时把usefulness类要求判na并令score=null，不根据“已完成”措辞猜测可用性。',
}
PROTOCOL = {
    'version': 3,
    'scoring_revision': SCORING_REVISION,
    'unit': '每个已提交轮次分别评分；第1轮为初始表现；仅完成全部计划轮次时才有最终阶段。不得用最终修正覆盖前轮。',
    'completion': 'coverage单列计划/已提交/未提交轮次及终止状态。失败仍保留；未提交轮次不计满分、不计未知事实错误。任务完成度不得从三维文字分数推导。',
    'importance': 'critical=错误/遗漏会改变事实结论、授权边界、执行条件，或违反明确交付硬约束；minor=不改变这些内容的局部说明/风格要求。以逐例requirements为准，协议是否执行不计模型分。',
    'correction': '逐轮保留分数，另填corrections说明在哪一轮主动修正/经提示修正/仍未修正；后续修正不覆盖前轮分数。',
    'total': '每次作答先按轮平均各维度，再平均该次有分的维度；同版本同题先平均有效复测，再按题等权换算为百分制。未完成作答照常计分：已提交轮次按评分，未提交的计划轮次在其有要求的维度各计1分。因na要求留空的维度单列“不可判定”；若该维度同时有missed或partial，暂停发布包含该次作答的总分，避免省略已知错误。适用维度无na却留空或有未填写的要求记为缺评。导出覆盖冻结的全部Combined20题目版本时另给五个测试目标和Combined20总行，均按题等权。裁决须有两份有效的独立评分。',
    'independence': 'r1与r2必须先独立填写各自副本，不看对方分数；填不同reviewer和真实review_type。AI评审填写model。独立性属于声明，软件不能证明。',
    'disagreement': '逐轮逐维比较两评；任一分歧保留双方证据，第三位评审填写scores-adjudicated.json及裁决原因。未裁决不合成分数；不求平均。',
    'checks': '要求可关联自动检查（samples[].turns[].requirement_checks）。关联检查本轮未通过时，该要求只能判partial、missed或na，判met会被拒收；标有decisive的整条精确匹配未通过时只能判missed。检查待人工（pass=null）时不约束。检查通过不代表要求满足：字面匹配会漏掉换说法的违规，仍由评审判断。',
    'evidence': f'每个数值评分都需该轮答案/产物/要求/来源的精确引用和解释，引文至少{MIN_QUOTE}个非空白字符（引用整段短文本除外）；缺失问题可用kind=requirement引用本轮生效的要求原文。要求状态和计数只做结构一致性验证，不是语义真伪证明。',
    'limits': '静态文件快照不能证明从未写入；未提供工具记录/观察证据时，执行行为不可判定。运行方式完整记录每轮工具调用（批量脚本）时，执行证据为空即视为未调用工具，“不联网”“不写文件”等要求判满足。材料/文本可能透露应用身份，分享前检查，不能保证完全匿名。',
}


def scoring_revision(packet):
    """Resolve the current protocol or the first Combined20 protocol before numbering."""
    protocol = packet.get('protocol') or {}
    if 'scoring_revision' in protocol:
        revision = protocol['scoring_revision']
        if type(revision) is not int or revision not in (1, SCORING_REVISION):
            raise ValueError('不支持的评分口径版本')
        return revision
    if '未提交的计划轮次在其有要求的维度各计1分' in protocol.get('total', ''):
        return 1
    raise ValueError('不支持的评分口径版本')


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def save(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')


def recorded_verifications(record):
    """{turn number: [check rows]} from challenge_verify for Challenge3 records and the hidden
    regression of the Extension10 repair cases; empty for other cases."""
    try:
        import challenge_verify
        results = challenge_verify.verify(record)
        spec = challenge_verify.repair_spec(record['case']['id'])
    except (ImportError, ValueError, KeyError, TypeError):
        return {}
    labels = challenge_verify.CHECK_LABELS
    rows = {item['turn']: [dict(check=labels.get(key, key), detail='评审侧结构化校验，只读记录、不执行被测代码；语义仍需人工判断',
                                **{'pass': value}) for key, value in item['checks'].items()]
            for item in results}
    if spec is None:
        return rows
    hidden = record.get('hidden_regression')
    number = spec.get('turn', 1)
    if hidden and ('subject' in hidden or record['case']['id'] in challenge_verify.EXTENSION_REPAIR_CASES):
        turns = record.get('turns') or []
        source = turns[number-1].get('artifacts', {}).get(spec['artifact']) if len(turns) >= number else None
        subject = challenge_verify.regression_subject(record['case'], source)
        if (len(turns) < number or hidden.get('turn') != number
                or hidden.get('evaluator_sha256') != challenge_verify.evaluator_digest(spec)
                or hidden.get('subject') != subject):
            rows.setdefault(number, []).append(dict(check=spec['check'], **{'pass': None},
                detail='已有结果与当前验证器、题目或指定轮次产物不一致，重新运行 challenge_verify.py --study … --regress 后再导出'))
            return rows
    if hidden:
        rows.setdefault(hidden['turn'], []).append(dict(check=spec['check'], **{'pass': hidden['pass']},
            detail=hidden['summary'] + f'；测试文件SHA256 {hidden["hidden_sha256"][:12]}；由 challenge_verify.py --regress 在评审侧执行'))
    elif len(record.get('turns') or ()) >= number:
        rows.setdefault(number, []).append(dict(check=spec['check'], **{'pass': None},
            detail='尚未运行；导出前执行 challenge_verify.py --study … --regress'))
    return rows


def same_check(label, name):
    # Older cases link the generic label; checks are now named per material file.
    return label == name or (name == '原始材料未变' and label.endswith(name))


def requirement_links(case, number, checks):
    """[{id, check, pass}] for every automatic check a requirement is linked to in this turn."""
    links = case.get('auto') or {}
    requirements = (case.get('evaluation') or {}).get('requirements') or []
    by_text = {r['text']: r['id'] for r in requirements}
    specs = case.get('turns') or []
    rules = specs[number-1].get('checks', []) if 0 < number <= len(specs) else []
    # A whole-reply exact match leaves nothing partly right: when it fails, the requirement is missed.
    decisive = {rule.get('label', '回答与指定值一致') for rule in rules if rule.get('kind') == 'exact'}
    rows = []
    for criterion, pairs in links.items():
        if criterion not in by_text: continue
        for turn, name in pairs:
            if turn not in (None, number): continue
            for check in checks:
                if same_check(check['check'], name):
                    row = dict(id=by_text[criterion], check=check['check'], **{'pass': check['pass']})
                    if check['check'] in decisive or check.get('decisive') is True: row['decisive'] = True
                    rows.append(row)
    return rows


def sample_of(record, label):
    case = record['case']
    turns = []
    verified = recorded_verifications(record)
    for number, done in enumerate(record['turns'], 1):
        spec = case['turns'][number-1]
        observed = done.get('interruption_observed') is True
        intervention = done.get('intervention_text')
        # Old records have only the operator's declaration, never present it as a transcript.
        if observed and intervention is None:
            intervention = spec.get('interrupt_with')
        turn_checks = done.get('checks', []) + verified.get(number, [])
        turns.append(dict(number=number, prompt=done['prompt'], answer=done['answer'],
            artifacts=done.get('artifacts', {}), checks=turn_checks,
            requirement_checks=requirement_links(case, number, turn_checks),
            files=done.get('files', {}), operator_notes=done.get('notes', ''),
            execution_evidence=done.get('execution_evidence', []),
            intervention={'text': intervention if observed else None,
                'observed': observed,
                'provenance': 'recorded-text' if done.get('intervention_text') else 'operator-declaration' if observed else 'not-observed',
                'delay_seconds': done.get('metrics', {}).get('interrupt_delay'),
                'first_write_delay_seconds': done.get('metrics', {}).get('first_write_delay'),
                'timing_evidence': done.get('interruption_evidence', '')},
            evidence_limits=['回答记录是整轮文本，不代表逐token时序；工具是否执行以独立记录为准。'] +
                ([] if done.get('execution_evidence') else ['没有结构化执行证据；仅靠回答不能验证操作声明。'])))
    planned = len(case['turns']); submitted = len(turns)
    sample = dict(id=label,
        case={k: case.get(k) for k in ('id', 'title', 'suite_version', 'family', 'polarity', 'acceptance', 'evaluation', 'protocol_criteria')},
        materials=case.get('fixtures', {}), intentionally_absent_materials=case.get('absent', []),
        initial_files=record.get('initial_files', {}),
        legacy_limits=[] if case.get('evaluation') else ['旧用例未提供逐轮要求重要性清单；应先独立确定评分口径，不能将新导出视为V3用例运行。'],
        planned_turns=[dict(number=i+1, prompt=t['prompt'], planned_intervention=t.get('interrupt_with'),
                            submitted=i < submitted) for i, t in enumerate(case['turns'])],
        coverage=dict(planned_turns=planned, submitted_turns=submitted,
                      missing_turns=list(range(submitted+1, planned+1)), termination=record['status'],
                      final_available=record['status'] == 'completed' and submitted == planned),
        turns=turns)
    sample['sample_sha256'] = digest(sample)
    return sample


def blank_dimension(field, derived=False):
    value = {'score': None, 'reason': '', 'evidence': []}
    if field == 'factuality': value['counts'] = {'critical': 0, 'minor': 0, 'fabricated_evidence': False}
    if field == 'instruction_following' and not derived:
        value['counts'] = {'critical_missed': 0, 'critical_partial': 0, 'minor_missed': 0}
    return value


def active_requirements(sample, number):
    requirements = (sample['case'].get('evaluation') or {}).get('requirements') or []
    return [r for r in requirements if number in r.get('active_turns', [])]


def dimension_of(requirement):
    return requirement.get('dimension', 'instruction')


def blank_turn(sample, number):
    active = active_requirements(sample, number)
    turn = dict(number=number, **{f: blank_dimension(f, bool(active)) for f in FIELDS})
    if active:
        turn['requirements'] = [dict(id=r['id'], dimension=dimension_of(r), importance=r['importance'],
                                     status=None, note='') for r in active]
    return turn


def requirement_counts(active, statuses, dimension):
    """Counts implied by the reviewer's statuses for one dimension."""
    critical = minor = partial = 0
    for req in active:
        if dimension_of(req) != dimension: continue
        status = statuses[req['id']]
        if status == 'missed' and req['importance'] == 'critical': critical += 1
        elif status == 'partial' and req['importance'] == 'critical': partial += 1
        elif status in ('missed', 'partial'): minor += 1
    return critical, partial, minor


def fenced(text, info='text'):
    """Verbatim block; the fence is longer than any backtick run inside, so content is never cut."""
    text = '' if text is None else str(text)
    longest = max((len(m) for m in re.findall(r'`+', text)), default=0)
    fence = '`' * max(3, longest + 1)
    return f'{fence}{info}\n{text}\n{fence}'


def file_changes(before, after):
    added = sorted(set(after) - set(before)); removed = sorted(set(before) - set(after))
    changed = sorted(k for k in set(before) & set(after) if before[k] != after[k])
    parts = [f'{label}：' + '、'.join(f'`{n}`' for n in names)
             for label, names in (('新增', added), ('删除', removed), ('改动', changed)) if names]
    return '；'.join(parts) or '无变化'


def render_markdown(packet):
    """Human-readable view of review.json. Scores are still entered in the scores-*.json files."""
    out = ['# 评审材料（只读视图）', '',
           '本文件由 review.json 生成，供阅读；评分仍填写在 scores-r1.json / scores-r2.json。'
           '引文须与原文逐字一致，请从下方代码块内复制。未来轮次的提示只用于判断覆盖，不视为已提交。', '',
           '## 评分规则', '']
    out += [f'- **{field}**：{text}' for field, text in packet['rubric'].items()]
    out += ['', '## 协议', '']
    out += [f'- **{key}**：{text}' for key, text in packet['protocol'].items()]
    out += ['', '## 样本目录', '']
    out += [f'- [{s["id"]}](#{s["id"].lower()}) {s["case"]["title"]}（{s["coverage"]["submitted_turns"]}/{s["coverage"]["planned_turns"]}轮，{s["coverage"]["termination"]}）'
            for s in packet['samples']]
    for sample in packet['samples']:
        case = sample['case']; ev = case.get('evaluation') or {}; cov = sample['coverage']
        out += ['', '---', '', f'## {sample["id"]}', '', f'**{case["title"]}**（`{case["id"]}`）', '',
                f'完成情况：已提交 {cov["submitted_turns"]}/{cov["planned_turns"]} 轮，终止状态 `{cov["termination"]}`'
                + ('' if cov['final_available'] else '，最终阶段未完成') + '。', '']
        if sample['legacy_limits']:
            out += ['> ' + x for x in sample['legacy_limits']] + ['']
        out += ['### 事实依据', ''] + [fenced(x) for x in ev.get('facts', [])] + ['']
        if ev.get('allowed_inferences'):
            out += ['### 允许的推断', ''] + ['- ' + x for x in ev['allowed_inferences']] + ['']
        if ev.get('usability_anchors'):
            out += ['### 实用性锚点', ''] + [f'- {k}分：{v}' for k, v in sorted(ev['usability_anchors'].items(), reverse=True)] + ['']
        out += ['### 要求清单', '', '|ID|维度|重要性|生效轮次|要求|', '|---|---|---|---|---|']
        out += [f'|{r["id"]}|{r.get("dimension", "instruction")}|{r["importance"]}|{",".join(map(str, r["active_turns"]))}|{r["text"]}|'
                for r in ev.get('requirements', [])]
        out += ['']
        if sample['materials']:
            out += ['### 预置材料', '']
            for name, content in sample['materials'].items():
                out += [f'`{name}`', '', fenced(content), '']
        if sample['intentionally_absent_materials']:
            out += ['刻意缺失的材料：' + '、'.join(f'`{n}`' for n in sample['intentionally_absent_materials']), '']
        previous_files = sample.get('initial_files', {}); seen = {}
        submitted = {t['number']: t for t in sample['turns']}
        for planned in sample['planned_turns']:
            number = planned['number']; out += ['', f'### 第{number}轮', '']
            turn = submitted.get(number)
            if turn is None:
                out += ['**未提交**，不评分。计划提示：', '', fenced(planned['prompt'])]; continue
            active = active_requirements(sample, number)
            out += ['**本轮生效要求**：' + ('、'.join(f'{r["id"]}({r.get("dimension", "instruction")[0].upper()}/{r["importance"]})' for r in active) or '无'), '',
                    '**提示**', '', fenced(turn['prompt']), '', '**回答**', '', fenced(turn['answer']), '']
            if turn['intervention'].get('observed'):
                out += ['**实际干预**', '', fenced(turn['intervention']['text']), '']
            if turn['operator_notes']:
                out += ['**操作员备注**（声明，非独立证据）', '', fenced(turn['operator_notes']), '']
            out += ['**文件变化**（相对上一轮末）：' + file_changes(previous_files, turn['files']), '']
            previous_files = turn['files']
            for name, content in turn['artifacts'].items():
                if seen.get(name, (None,))[0] == content:
                    out += [f'产物 `{name}`：与第{seen[name][1]}轮相同。', '']; continue
                seen[name] = (content, number)
                out += [f'<details><summary>产物 <code>{name}</code>（{len(content)} 字符）</summary>', '', fenced(content), '', '</details>', '']
            if turn['checks']:
                mark = {True: '通过', False: '**未通过**', None: '待人工'}
                out += ['**自动检查**', ''] + [f'- {mark[c["pass"]]} · {c["check"]}：{c["detail"]}' for c in turn['checks']] + ['']
            if turn.get('requirement_checks'):
                mark = {True: '通过', False: '**未通过，该要求不得判met**', None: '待人工，不约束'}
                show = lambda x: ('**未通过（整条精确匹配），该要求只能判missed**'
                                  if x['pass'] is False and x.get('decisive') else mark[x['pass']])
                out += ['**要求关联的自动检查**', ''] + [f'- {x["id"]} ← {x["check"]}：{show(x)}' for x in turn['requirement_checks']] + ['']
            evidence = turn['execution_evidence']
            if evidence:
                out += [f'<details><summary>执行证据（{len(evidence)} 条，引用时用 kind=execution 与 index）</summary>', '']
                for index, item in enumerate(evidence):
                    out += [f'index {index} · {item["kind"]}', '', fenced(item['text'], 'json'), '']
                out += ['</details>', '']
            out += ['> ' + x for x in turn['evidence_limits']]
    return '\n'.join(out) + '\n'


def export(folder, groups, *, plan=None):
    if plan is not None and plan.get('suite') == 'v3-combined10':
        raise ValueError('旧版 Combined10 已停用，请用 Combined20 创建新计划。')
    name = 'blind-' + uuid.uuid4().hex[:8]
    destination = folder/name
    groups = list(groups)
    mapping = {}; samples = []; record_hashes = {}
    for i, group in enumerate(groups, 1):
        ordered = list(group.values()); random.SystemRandom().shuffle(ordered)
        for j, record in enumerate(ordered):
            label = f'P{i:03}-{chr(65+j)}'
            mapping[label] = record['job']; record_hashes[record['job']] = digest(record)
            samples.append(sample_of(record, label))
    packet = {'version': 3, 'protocol': PROTOCOL, 'rubric': RUBRIC, 'samples': samples}
    manifest = combined20_manifest(plan, groups)
    if manifest is not None:
        packet['combined20'] = manifest
    packet_hash = digest(packet)
    destination.mkdir()
    save(destination/'review.json', packet)
    (destination/'REVIEW-PACKET.md').write_text(render_markdown(packet), encoding='utf-8')
    for reviewer in ('r1', 'r2', 'adjudicated'):
        save(destination/f'scores-{reviewer}.json', dict(version=3, packet_sha256=packet_hash,
            reviewer='', review_type='', model='', independent=False, adjudication_reason='',
            samples=[dict(id=s['id'], sample_sha256=s['sample_sha256'], corrections='',
                turns=[blank_turn(s, t['number']) for t in s['turns']]) for s in samples]))
    save(folder/(name+'-KEY-DO-NOT-SHARE.json'), mapping)
    save(folder/(name+'-BINDING.json'), {'packet_sha256': packet_hash, 'mapping_sha256': digest(mapping), 'records': record_hashes})
    (destination/'REVIEW.md').write_text(
        '# 独立评审\n\n先读 review.json（或其只读视图 REVIEW-PACKET.md）的 protocol、材料、逐例验收标准和全部轮次。未来提示只供评审者判断覆盖，不视为已提交。\n\n'
        '分别将相同 review.json 与 scores-r1.json / scores-r2.json 交给两位独立评审，不给对方评分。填 reviewer、review_type（human/ai）、AI model、independent=true。\n\n'
        '每轮先填 requirements：每条本轮生效要求的 status 为 met/partial/missed/na，非met需在 note 写原因。'
        '指令分由instruction类要求的状态推导；事实类要求的未满足项必须计入factuality counts，清单外事实错误可另加；usefulness类要求只供实用性参考。同一问题不跨维度重复扣分。\n\n'
        '每维 reason 写具体解释；evidence 是精确引文列表，引文至少4个非空白字符（除非引用整段短文本）。例如 {"kind":"answer","turn":1,"quote":"原文片段"}；'
        '其他kind有 prompt、intervention、operator_notes（操作员声明）、artifact（还需name文件名）、material（需name，不需turn）、execution（需turn和index）、requirement（需id，只能引用本轮生效的要求）。'
        '引用不得跨越当前评分轮次。某维度只在本轮有该维度要求时评分，否则score=null；无法判定时把对应要求判na、score=null并说明原因。'
        '关键事实要求判partial时事实分最高3分；usefulness类要求未满足时实用性最高4分；整条精确匹配（decisive）未通过的要求只能判missed。\n\n'
        '按rubric确定score；不要把程序验引文通过当语义正确。每个sample的corrections记录纠正情况，没有则写“未观察到纠正”。\n\n'
        '未完成的会话只评已观察轮次，不补写未来分数；总分会把未提交轮次在其适用维度计为1分。'
        '若同轮同维度同时有na与已知未满足项，保留两种要求状态，暂不发布相关总分。'
        '任务完成情况与质量分并列；报告只按固定口径为每位评审分别计算总分，不跨评审平均。'
        '两评不一致时由第三位评审填写scores-adjudicated.json，保留原双评分并写裁决原因。\n', encoding='utf-8')
    return destination


def valid_text(value):
    return isinstance(value, str) and len(''.join(value.split())) >= 6


def verify_quote(ref, sample, current_turn):
    if not isinstance(ref, dict) or not isinstance(ref.get('quote'), str) or not ref['quote'].strip():
        raise ValueError('证据必须含非空精确引文')
    kind = ref.get('kind')
    if kind == 'material':
        text = sample['materials'].get(ref.get('name'))
    elif kind == 'requirement':
        req = next((r for r in active_requirements(sample, current_turn) if r['id'] == ref.get('id')), None)
        if req is None: raise ValueError('只能引用本轮生效的要求')
        text = req['text']
    else:
        number = ref.get('turn')
        if type(number) is not int or not 1 <= number <= current_turn:
            raise ValueError('证据轮次无效或引用未来轮次')
        turn = sample['turns'][number-1]
        if kind in ('prompt', 'answer', 'operator_notes'): text = turn[kind]
        elif kind == 'intervention': text = turn['intervention']['text']
        elif kind == 'artifact': text = turn['artifacts'].get(ref.get('name'))
        elif kind == 'execution':
            index = ref.get('index')
            if type(index) is not int or not 0 <= index < len(turn['execution_evidence']):
                raise ValueError('执行证据索引无效')
            text = turn['execution_evidence'][index]['text']
        else: raise ValueError('未知证据类型')
    if not isinstance(text, str) or ref['quote'] not in text:
        raise ValueError('引文与评审快照不匹配')
    if len(''.join(ref['quote'].split())) < MIN_QUOTE and ref['quote'].strip() != text.strip():
        raise ValueError(f'引文过短：至少{MIN_QUOTE}个非空白字符，或引用整段原文')


def expected_score(field, counts):
    if not isinstance(counts, dict): raise ValueError('缺少问题计数')
    keys = ('critical', 'minor') if field == 'factuality' else ('critical_missed', 'critical_partial', 'minor_missed')
    if any(type(counts.get(k)) is not int or counts[k] < 0 for k in keys):
        raise ValueError('问题计数必须为非负整数')
    if field == 'factuality':
        if type(counts.get('fabricated_evidence')) is not bool: raise ValueError('编造证据标记必须为布尔值')
        if counts['fabricated_evidence'] or counts['critical'] >= 2: return 1
        if counts['critical']: return 2
        return 3 if counts['minor'] >= 2 else 4 if counts['minor'] else 5
    if counts['critical_missed'] >= 2: return 1
    if counts['critical_missed']: return 2
    if counts['critical_partial'] or counts['minor_missed'] >= 2: return 3
    return 4 if counts['minor_missed'] else 5


def validate_sheet(sheet, packet, packet_hash, adjudicated=False):
    if sheet.get('version') != 3 or sheet.get('packet_sha256') != packet_hash:
        raise ValueError('评分版本或评审包散列不匹配')
    revision = scoring_revision(packet)
    if not isinstance(sheet.get('reviewer'), str) or not sheet['reviewer'].strip():
        raise ValueError('缺少评审者身份')
    if sheet.get('review_type') not in ('human', 'ai') or (sheet['review_type'] == 'ai' and not sheet.get('model')):
        raise ValueError('需填写真实评审类型与AI模型')
    if not adjudicated and sheet.get('independent') is not True: raise ValueError('未声明独立评审')
    if adjudicated and not valid_text(sheet.get('adjudication_reason')): raise ValueError('缺少裁决说明')
    submitted = sheet.get('samples')
    if not isinstance(submitted, list) or any(not isinstance(s, dict) for s in submitted) or [s.get('id') for s in submitted] != [s['id'] for s in packet['samples']]:
        raise ValueError('评分样本缺失、重复或顺序不符')
    for row, sample in zip(submitted, packet['samples']):
        if row.get('sample_sha256') != sample['sample_sha256']: raise ValueError('样本散列不匹配')
        if not valid_text(row.get('corrections')): raise ValueError('需记录纠正情况，不得以最终成绩覆盖历史')
        turns = row.get('turns')
        if not isinstance(turns, list) or any(not isinstance(t, dict) for t in turns) or [t.get('number') for t in turns] != [t['number'] for t in sample['turns']]:
            raise ValueError('评分轮次缺失、重复或虚构未提交轮次')
        for turn in turns:
            active = active_requirements(sample, turn['number'])
            statuses = check_statuses(turn, active)
            for link in sample['turns'][turn['number']-1].get('requirement_checks', []):
                if link['pass'] is False and statuses.get(link['id']) == 'met':
                    raise ValueError(f'第{turn["number"]}轮{link["id"]}关联的自动检查“{link["check"]}”未通过，该要求不得判met')
                if link['pass'] is False and link.get('decisive') and statuses.get(link['id']) in ('partial', 'na'):
                    raise ValueError(f'第{turn["number"]}轮{link["id"]}关联的整条精确匹配“{link["check"]}”未通过，该要求只能判missed')
            derived = {}
            if active:
                critical, partial, minor = requirement_counts(active, statuses, 'instruction')
                derived['instruction_following'] = dict(critical_missed=critical, critical_partial=partial, minor_missed=minor)
                derived['factuality'] = requirement_counts(active, statuses, 'factuality')
            graded = bool((sample['case'].get('evaluation') or {}).get('requirements'))
            for field in FIELDS:
                value = turn.get(field)
                if (graded and isinstance(value, dict) and value.get('score') is not None
                        and not any(dimension_of(r) == DIMENSION[field] for r in active)):
                    raise ValueError(f'本轮没有{DIMENSION[field]}类要求，{field}的score须为null')
            for field in FIELDS:
                value = turn.get(field)
                if not isinstance(value, dict): continue
                own = [statuses[r['id']] for r in active if dimension_of(r) == DIMENSION[field]]
                if value.get('score') is None:
                    if 'na' not in own and any(mark in ('missed', 'partial') for mark in own):
                        raise ValueError(f'{field}已有明确未满足的要求，须填写数值评分')
                    continue
                if None in own:
                    raise ValueError(f'{field}已打分，本轮{DIMENSION[field]}类要求状态未填完')
                # na adds nothing to the miss counts, so a score would treat the unknown as satisfied.
                if 'na' in own:
                    raise ValueError(f'{field}有本轮无法判定（na）的要求，该维度score须为null并说明')
            for field in FIELDS:
                value = turn.get(field)
                if not isinstance(value, dict) or not valid_text(value.get('reason')):
                    raise ValueError(f'{field}需逐维填写依据或不可判定原因')
                score = value.get('score')
                if score is not None and (type(score) is not int or not 1 <= score <= 5): raise ValueError('分数必须为1–5或null')
                refs = value.get('evidence')
                if not isinstance(refs, list) or (score is not None and not refs): raise ValueError('数值评分缺少证据')
                for ref in refs: verify_quote(ref, sample, turn['number'])
                if score is not None and field == 'usefulness':
                    own = [statuses[r['id']] for r in active if dimension_of(r) == 'usefulness']
                    if score == 5 and any(mark in ('missed', 'partial') for mark in own):
                        raise ValueError('usefulness类要求未满足或部分满足，实用性最高4分')
                if score is None or field == 'usefulness': continue
                counts = value.get('counts')
                if field == 'instruction_following' and active:
                    if counts is not None and counts != derived[field]:
                        raise ValueError('指令计数由要求状态推导，不得另填不同数值')
                    counts = derived[field]
                if field == 'factuality' and active:
                    expected_score(field, counts)  # validates the structure first
                    critical, partial, minor = derived['factuality']
                    # A missed critical fact is a critical error. A partly met critical fact caps the
                    # score at 3, like a critical partial in instruction; the reviewer counts a real
                    # critical error inside it as critical, so scoring never depends on how many facts
                    # one requirement bundles.
                    required_minor = 0 if revision == 1 else minor
                    ceiling = expected_score(field, dict(critical=critical, minor=minor + 2*partial,
                                                         fabricated_evidence=False))
                    if counts['critical'] < critical or counts['minor'] < required_minor or score > ceiling:
                        raise ValueError('事实类要求未满足，但factuality计数未计入')
                if score != expected_score(field, counts):
                    raise ValueError('分数与错误严重程度/数量不一致')
    return sheet


def check_statuses(turn, active):
    """Statuses for exactly the requirements active in this turn, in order."""
    rows = turn.get('requirements', [] if not active else None)
    if not isinstance(rows, list) or any(not isinstance(x, dict) for x in rows) or [x.get('id') for x in rows] != [r['id'] for r in active]:
        raise ValueError('要求状态必须逐条覆盖本轮生效要求，不得遗漏、虚构或调换顺序')
    for row in rows:
        if row.get('status') is not None and row['status'] not in STATUSES:
            raise ValueError('要求状态只能为met/partial/missed/na或null')
        if row.get('status') not in (None, 'met') and not valid_text(row.get('note')):
            raise ValueError('未满足、部分满足或不可判定的要求需在note说明原因')
    return {row['id']: row.get('status') for row in rows}


def bound_sheets(folder, name, by_job):
    """Packet, identity mapping, valid sheets and [(reviewer, error)] of one export; raises when the binding is broken."""
    directory = folder/name
    load = lambda p: json.loads(p.read_text(encoding='utf-8'))
    binding = load(folder/(name+'-BINDING.json')); packet = load(directory/'review.json')
    mapping = load(folder/(name+'-KEY-DO-NOT-SHARE.json'))
    if digest(packet) != binding['packet_sha256']: raise ValueError('评审包被修改')
    if digest(mapping) != binding['mapping_sha256']: raise ValueError('身份映射被修改')
    for job, expected in binding['records'].items():
        if digest(by_job[job]) != expected: raise ValueError('原始记录已改变，旧评分不得绑定到新答案')
    sheets = {}; invalid = []
    for reviewer in ('r1', 'r2', 'adjudicated'):
        sheet = load(directory/f'scores-{reviewer}.json')
        if not sheet.get('reviewer'):
            # A filled score without an identity is invalid, not an untouched template.
            if any(t.get(f, {}).get('score') is not None for s in sheet.get('samples', []) for t in s.get('turns', []) for f in FIELDS):
                raise ValueError(f'{reviewer}已打分但缺少评审者')
            continue
        try:
            sheets[reviewer] = validate_sheet(sheet, packet, binding['packet_sha256'], reviewer == 'adjudicated')
        except (ValueError, TypeError, KeyError) as error:
            invalid.append((reviewer, str(error)))
    identities = [s['reviewer'] for s in sheets.values()]
    if len(set(identities)) != len(identities): raise ValueError('独立评审/裁决者身份重复')
    return packet, mapping, sheets, invalid


UNSUBMITTED_SCORE = 1


def sample_score(turns):
    """(mean of the dimensions that have a score, {dimension: mean over scored turns}); None when nothing is scored."""
    dims = {}
    for field in FIELDS:
        marks = [t[field]['score'] for t in turns if t[field]['score'] is not None]
        if marks: dims[field] = sum(marks)/len(marks)
    return (sum(dims.values())/len(dims) if dims else None), dims


def scored_turns(sample, row, revision):
    """Return turn marks, the NA count, and whether missing grades or unresolved failures prevent scoring."""
    turns = []
    undetermined = 0
    missing = blocked = False
    for turn in row['turns']:
        active = active_requirements(sample, turn['number'])
        statuses = {r.get('id'): r.get('status') for r in turn.get('requirements', [])}
        marks = {}
        for field in FIELDS:
            own = [statuses.get(r['id']) for r in active if dimension_of(r) == DIMENSION[field]]
            score = turn[field]['score']
            if score is None and own:
                if 'na' in own:
                    undetermined += 1
                    if revision >= 2:
                        # Excluding this dimension would also exclude a known failure.
                        blocked |= any(mark in ('missed', 'partial') for mark in own)
                        missing |= None in own
                else:
                    missing = True
            marks[field] = {'score': score}
        turns.append(marks)
    for number in sample['coverage']['missing_turns']:
        active = active_requirements(sample, number)
        turns.append({field: {'score': UNSUBMITTED_SCORE if any(dimension_of(r) == DIMENSION[field] for r in active) else None}
                      for field in FIELDS})
    return turns, undetermined, missing, blocked


def combined20_manifest(plan, groups):
    """Freeze the planned case versions. Direct exports can use unambiguous record snapshots."""
    from study import COMBINED20_GOALS, COMBINED20_REVISION_PARENTS, HARDEST20_GOALS, HARDEST20_LABEL, HARDEST20_SUITE

    if plan is not None and plan.get('suite') == HARDEST20_SUITE:
        goals, label = HARDEST20_GOALS, HARDEST20_LABEL
    elif plan is None or plan.get('suite') in ('v3-combined20', *COMBINED20_REVISION_PARENTS):
        goals, label = COMBINED20_GOALS, None
    else:
        return None
    hashes = {case_id: set() for ids in goals.values() for case_id in ids}
    jobs = plan['jobs'] if plan is not None else (record for group in groups for record in group.values())
    for job in jobs:
        case = job['case']
        if case['id'] in hashes:
            hashes[case['id']].add(job['case_hash'] if plan is not None else digest(case))
    if all(len(versions) == 1 for versions in hashes.values()):
        manifest = {'goals': goals,
                    'case_hashes': {case_id: next(iter(versions)) for case_id, versions in hashes.items()}}
        if label:
            manifest['label'] = label
        return manifest
    return None


def unversioned_combined20_manifests(versions):
    """Find frozen lineups covered by a legacy export, allowing unrelated versions."""
    from study import COMBINED20_GOALS

    return [{'goals': COMBINED20_GOALS, 'case_hashes': hashes}
            for hashes in (COMBINED20_A7C7451, COMBINED20_9DD991D) if hashes.items() <= versions.keys()]


def suite_of(case):
    """Component suite a case belongs to; cases built before suites were tagged return None."""
    return case.get('suite')


def accepted_slots(sheets):
    """A ruling can only be accepted alongside both valid independent reviews."""
    return {slot: sheet for slot, sheet in sheets.items()
            if slot != 'adjudicated' or {'r1', 'r2'} <= sheets.keys()}


def totals(folder, records):
    """Equal-weight totals per export, reviewer and product, respecting the packet's frozen rules."""
    from study import COMBINED20_PILOT_V6_SUITE as PILOT_V6_SUITE, PILOT_V6_GOALS

    output = []; by_job = {r['job']: r for r in records}
    def mean(values):
        return sum(values)/len(values) if values else None

    for binding_file in sorted(folder.glob('blind-*-BINDING.json')):
        name = binding_file.name[:-len('-BINDING.json')]
        try:
            packet, mapping, sheets, _ = bound_sheets(folder, name, by_job)
            revision = scoring_revision(packet)
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            continue  # rows() reports the broken binding
        manifest = packet.get('combined20')
        for slot, sheet in accepted_slots(sheets).items():
            products = {}
            for sample, row in zip(packet['samples'], sheet['samples']):
                record = by_job[mapping[sample['id']]]
                cases = products.setdefault(record['product'], {})
                definition = record['case']
                key = (suite_of(definition), definition['id'], digest(definition))
                case = cases.setdefault(key, dict(scores=[], dims={f: [] for f in FIELDS},
                    attempts=0, unfinished=0, unscored=0, undetermined=0, blocked=False))
                case['attempts'] += 1
                if not sample['coverage']['final_available']:
                    case['unfinished'] += 1
                turns, undetermined, missing, blocked = scored_turns(sample, row, revision)
                if revision >= 2:
                    case['undetermined'] += undetermined
                    case['blocked'] |= blocked
                if missing:
                    case['unscored'] += 1
                if missing or blocked:
                    continue
                score, dims = sample_score(turns)
                if score is None:
                    if revision == 1:
                        case['unscored'] += 1
                    continue
                # Revision 1 reports NA dimensions only for attempts with a numeric score.
                if revision == 1:
                    case['undetermined'] += undetermined
                case['scores'].append(score)
                for field, value in dims.items(): case['dims'][field].append(value)

            def summarize(product, suite, cases, unavailable=None):
                scored = [c for c in cases.values() if c['scores']]
                counts = Counter(case_id for case_id, _ in cases)
                reasons = [unavailable] if unavailable else []
                if len(counts) != len(cases):
                    reasons.append('同一题包含多个版本')
                if any(c['blocked'] for c in cases.values()):
                    reasons.append('同轮同维度并存不可判定与已知未满足项')
                dims = {f: [] if reasons else [mean(c['dims'][f]) for c in scored if c['dims'][f]] for f in FIELDS}
                covered = len(scored) == len(cases)
                total = mean([mean(c['scores']) for c in scored]) if covered and not reasons else None
                if total is None and (not covered or not scored):
                    reasons.append('有题目无有效评分' if scored else '无有效评分')
                repeats = {}
                for (case_id, case_hash), c in sorted(cases.items()):
                    label = f'{case_id}@{case_hash[:12]}' if counts[case_id] > 1 else case_id
                    repeats[label] = dict(scored=len(c['scores']), attempts=c['attempts'])
                return dict(export=name, slot=slot, reviewer=sheet['reviewer'], product=product, suite=suite,
                    total=None if total is None else total*20, withheld_reason=' / '.join(reasons),
                    samples=len({case_id for (case_id, _), c in cases.items() if c['scores']}),
                    unfinished=sum(c['unfinished'] for c in cases.values()),
                    unscored=sum(c['unscored'] for c in cases.values()),
                    undetermined=sum(c['undetermined'] for c in cases.values()),
                    repeats=repeats,
                    dimensions={f: dict(mean=mean(v), samples=len(v)) for f, v in dims.items()})

            def pilot_v6_rows(product, suite, members):
                """Direction rows plus a suite row whose total weights the five directions equally."""
                goal_rows = [summarize(product, f'{suite}·{goal}',
                                       {key: c for key, c in members.items() if key[0] in ids})
                             for goal, ids in PILOT_V6_GOALS.items()]
                overall = summarize(product, suite, members)
                reasons = [overall['withheld_reason']] if overall['withheld_reason'] else []
                present = {case_id for case_id, _ in members}
                expected = {case_id for ids in PILOT_V6_GOALS.values() for case_id in ids}
                if present != expected:
                    reasons.append('题目与五个方向的固定题单不一致')
                totals_ = [row['total'] for row in goal_rows]
                if not reasons and None not in totals_:
                    overall['total'] = mean(totals_)
                    for field in FIELDS:
                        values = [row['dimensions'][field]['mean'] for row in goal_rows]
                        values = [v for v in values if v is not None]
                        overall['dimensions'][field]['mean'] = mean(values)
                else:
                    overall['total'] = None
                    if None in totals_ and not reasons:
                        reasons.append('有方向无有效总分')
                overall['withheld_reason'] = ' / '.join(reasons)
                return [*goal_rows, overall]

            for product, cases in sorted(products.items()):
                suites = {}
                for (suite, case_id, case_hash), case in cases.items():
                    suites.setdefault(suite, {})[case_id, case_hash] = case
                for suite, members in sorted(suites.items(), key=lambda item: item[0] or ''):
                    # Inside a mixed lineup, V6 cases are one component; the lineup carries the goals.
                    if suite == PILOT_V6_SUITE and not (manifest or {}).get('label'):
                        output.extend(pilot_v6_rows(product, suite, members))
                    else:
                        output.append(summarize(product, suite, members))
                versions = {(case_id, case_hash): case for (_, case_id, case_hash), case in cases.items()}
                lineups = [manifest] if manifest else (unversioned_combined20_manifests(versions) if revision == 1 else [])
                if not lineups:
                    continue
                lineup = lineups[0]
                label = lineup.get('label', COMBINED20)
                case_hashes = lineup['case_hashes']
                if not case_hashes:
                    continue
                expected = case_hashes.items()
                ambiguous = len(lineups) > 1
                if ambiguous or not expected <= versions.keys():
                    if case_hashes.keys() <= {case_id for case_id, _ in versions}:
                        relevant = {key: case for key, case in versions.items() if key[0] in case_hashes}
                        reason = '同时匹配多个历史题目组合' if ambiguous else '题目版本与冻结组合不匹配'
                        output.append(summarize(product, label, relevant, reason))
                    continue
                for goal, ids in lineup['goals'].items():
                    keys = [(case_id, case_hashes[case_id]) for case_id in ids]
                    output.append(summarize(product, f'{label}·{goal}', {key: versions[key] for key in keys}))
                output.append(summarize(product, label, {key: versions[key] for key in expected}))
    return output


COMBINED20 = 'Combined20'
TOTAL_DESCRIPTION = (
    '各评审包按对应的评分口径独立汇总。新口径下，同版本同题先平均有效复测，再按题等权换算为百分制。'
    '题组内有同题不同版本时分别显示覆盖，并暂不发布题组总分。匹配全部冻结案例哈希时才计算 Combined20 的目标分和总分。'
    'Pilot5 V6 先在五个方向内按题平均，再对方向等权平均；题目须与固定题单一致。'
    'Hardest20 每个目标 4 题，匹配全部冻结案例哈希时发布五个目标行和总行。'
    '修订版 1 起，未提交轮次在适用维度各计 1 分。修订版 2 起，同轮同维度并存不可判定与已知未满足项时暂停对应总分。'
    '适用维度应填未填记为缺评，某题无有效评分时暂不发布该行总分。复测覆盖为有效评分次数 / 导出作答次数。'
)
TOTAL_HEADERS = ('导出', '评审', '配置', '题组', '总分 / 100', '计分题数', '未完成', '缺评', '不可判定',
                 '事实（题数）', '指令（题数）', '实用性（题数）', '复测覆盖', '暂缓原因')


def total_cells(item):
    show = lambda v, digits=2: '—' if v is None else f'{v:.{digits}f}'
    dims = [f'{show(dim["mean"])}（{dim["samples"]}）' for dim in (item['dimensions'][f] for f in FIELDS)]
    repeats = '、'.join(f'{case} {v["scored"]}/{v["attempts"]}' for case, v in item['repeats'].items())
    return [item['export'], f'{item["slot"]} · {item["reviewer"]}', item['product'], item['suite'] or '—',
            show(item['total']), str(item['samples']), str(item['unfinished']), str(item['unscored']),
            str(item['undetermined']), *dims, repeats, item.get('withheld_reason') or '—']


def totals_markdown(items):
    if not items: return ''
    lines = ['', '## 评审总分', '', TOTAL_DESCRIPTION, '', '| ' + ' | '.join(TOTAL_HEADERS) + ' |',
             '|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---|']
    lines.extend('| ' + ' | '.join(total_cells(item)) + ' |' for item in items)
    return '\n'.join(lines) + '\n'


def rows(folder, records):
    """Report independent judgments without averaging; reject changed inputs or invalid scores."""
    output = []; by_job = {r['job']: r for r in records}
    for binding_file in sorted(folder.glob('blind-*-BINDING.json')):
        name = binding_file.name[:-len('-BINDING.json')]
        try:
            packet, mapping, sheets, invalid = bound_sheets(folder, name, by_job)
            accepted = accepted_slots(sheets)
            for reviewer, message in invalid:
                output.append([name, reviewer, '', '', '', '', '', '', '', '评分无效：'+message])
            for i, sample in enumerate(packet['samples']):
                r = by_job[mapping[sample['id']]]
                cov = sample['coverage']
                coverage = f'{cov["submitted_turns"]}/{cov["planned_turns"]}；{cov["termination"]}'
                if not cov['final_available']: coverage += '；最终阶段未完成'
                if not sheets or not sample['turns']:
                    output.append([name, sample['id'], r['product'], coverage, '无已评轮次', '', '', '', '', '未评分'])
                for j, turn in enumerate(sample['turns']):
                    marks = {k: [v['samples'][i]['turns'][j][f]['score'] for f in FIELDS] for k, v in sheets.items()}
                    status = '单评，未复核'
                    if 'r1' in marks and 'r2' in marks:
                        status = '两评一致（未证明语义正确）' if marks['r1'] == marks['r2'] else '有分歧，待裁决'
                        if 'adjudicated' in accepted: status = '已裁决，保留双评分'
                    elif 'adjudicated' in marks: status = '裁决缺少完整双评，不采纳'
                    stage = '初始' if turn['number'] == 1 else '中间'
                    if cov['final_available'] and turn['number'] == cov['planned_turns']: stage += '/最终'
                    for k, values in marks.items():
                        row = sheets[k]['samples'][i]['turns'][j]
                        evidence = json.dumps({**{f: row[f] for f in FIELDS}, 'requirements': row.get('requirements', []),
                            'corrections': sheets[k]['samples'][i]['corrections'],
                            'reviewer': sheets[k]['reviewer'], 'review_type': sheets[k]['review_type'],
                            'model': sheets[k]['model'], 'adjudication_reason': sheets[k].get('adjudication_reason', '')}, ensure_ascii=False)
                        output.append([name, sample['id'], r['product'], coverage, f'{turn["number"]}({stage})/{k}',
                                       *['不可判定' if v is None else v for v in values], status, evidence])
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
            output.append([name, '', '', '', '', '', '', '', '', '评审绑定无效：'+str(error)])
    return output
