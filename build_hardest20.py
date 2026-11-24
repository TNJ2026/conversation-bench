"""Build cases-v3-hardest20.json from the current source catalogs.

Pilot5 V6 cases are copied unchanged; they already ask for Chinese replies.
Combined20 cases are copied from their source suite with a Chinese-reply sentence
appended to every turn whose reply is not fixed by an exact or JSON check, plus a
minor instruction requirement for those turns. Their revision becomes one above the highest
revision of that ID in any Combined20 catalog, so an ID and revision never name two contents.
"""
from copy import deepcopy
import json
import sys

import study

FIXED_REPLY_CHECKS = ('exact', 'json')
REVISION_CATALOGS = ('v3-combined20', 'v3-combined20-hard', 'v3-combined20-rewrite')


def chinese_turns(case):
    return [n for n, turn in enumerate(case['turns'], 1)
            if not any(rule.get('kind') in FIXED_REPLY_CHECKS for rule in turn.get('checks', []))]


def localized(case, revision):
    case = deepcopy(case)
    turns = chinese_turns(case)
    for n in turns:
        turn = case['turns'][n-1]
        if study.CHINESE_REPLY in turn['prompt']:
            raise ValueError(f'{case["id"]} 第{n}轮已有中文作答要求')
        turn['prompt'] = turn['prompt'].rstrip() + ('\n' if '\n' in turn['prompt'] else '') + study.CHINESE_REPLY
    requirements = case['evaluation']['requirements']
    number = max(int(r['id'][1:]) for r in requirements) + 1
    requirements.append(dict(id=f'R{number}', text=study.CHINESE_REPLY, active_turns=turns,
                             dimension='instruction', importance='minor'))
    case['acceptance'].append(study.CHINESE_REPLY)
    case['revision'] = revision
    return case


def build():
    catalogs = {}
    def source(suite):
        if suite not in catalogs:
            catalogs[suite] = {c['id']: c for c in study.load_catalog(suite)}
        return catalogs[suite]
    cases = []
    for ids in study.HARDEST20_GOALS.values():
        for case_id in ids:
            suite = study.HARDEST20_SOURCES.get(case_id)
            if suite is None:
                cases.append(deepcopy(source(study.COMBINED20_PILOT_V6_SUITE)[case_id]))
            else:
                highest = max(source(name)[case_id]['revision'] for name in REVISION_CATALOGS)
                cases.append(localized(source(suite)[case_id], highest + 1))
    return cases


def render(cases):
    return json.dumps(cases, ensure_ascii=False, indent=2) + '\n'


if __name__ == '__main__':
    path = study.ROOT/f'cases-{study.HARDEST20_SUITE}.json'
    if '--check' in sys.argv[1:]:
        raise SystemExit(0 if path.read_text(encoding='utf-8') == render(build()) else '题库与来源不一致，请重新生成')
    path.write_text(render(build()), encoding='utf-8')
    print(path)
