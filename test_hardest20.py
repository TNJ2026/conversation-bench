"""Hardest20 is derived from its sources, keeps their graders, and totals by goal."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import build_hardest20
import challenge_verify
import review_v3
import study

CHANGED = ('turns', 'acceptance', 'evaluation', 'revision')


class Hardest20CatalogTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cases = {c['id']: c for c in study.load_catalog(study.HARDEST20_SUITE)}

    def test_file_matches_sources(self):
        path = study.ROOT/f'cases-{study.HARDEST20_SUITE}.json'
        self.assertEqual(path.read_text(encoding='utf-8'), build_hardest20.render(build_hardest20.build()))

    def test_four_cases_per_goal(self):
        ids = [i for ids in study.HARDEST20_GOALS.values() for i in ids]
        self.assertEqual(list(self.cases), ids)
        self.assertEqual(len(set(ids)), 20)
        self.assertTrue(all(len(ids) == 4 for ids in study.HARDEST20_GOALS.values()))

    def test_v6_cases_are_unchanged(self):
        v6 = {c['id']: c for c in study.load_catalog(study.COMBINED20_PILOT_V6_SUITE)}
        for case_id, case in self.cases.items():
            if case_id not in study.HARDEST20_SOURCES:
                self.assertEqual(case, v6[case_id])

    def test_combined20_cases_only_add_chinese_reply(self):
        catalogs = {name: {c['id']: c for c in study.load_catalog(name)}
                    for name in set(study.HARDEST20_SOURCES.values()) | set(build_hardest20.REVISION_CATALOGS)}
        for case_id, suite in study.HARDEST20_SOURCES.items():
            with self.subTest(case=case_id):
                case, source = self.cases[case_id], catalogs[suite][case_id]
                self.assertEqual({k: v for k, v in case.items() if k not in CHANGED},
                                 {k: v for k, v in source.items() if k not in CHANGED})
                self.assertGreater(case['revision'], max(catalogs[name][case_id]['revision']
                                                         for name in build_hardest20.REVISION_CATALOGS))
                rule = case['evaluation']['requirements'][-1]
                self.assertEqual((rule['text'], rule['dimension'], rule['importance']),
                                 (study.CHINESE_REPLY, 'instruction', 'minor'))
                self.assertEqual(case['evaluation']['requirements'][:-1], source['evaluation']['requirements'])
                self.assertEqual(case['acceptance'], [*source['acceptance'], study.CHINESE_REPLY])
                for n, (turn, original) in enumerate(zip(case['turns'], source['turns']), 1):
                    fixed = any(r.get('kind') in ('exact', 'json') for r in original.get('checks', []))
                    self.assertEqual(n in rule['active_turns'], not fixed)
                    self.assertEqual({k: v for k, v in turn.items() if k != 'prompt'},
                                     {k: v for k, v in original.items() if k != 'prompt'})
                    expected = original['prompt'] if fixed else turn['prompt']
                    self.assertEqual(turn['prompt'], expected)
                    if not fixed:
                        self.assertTrue(turn['prompt'].endswith(study.CHINESE_REPLY))
                        self.assertEqual(turn['prompt'].removesuffix(study.CHINESE_REPLY).rstrip(),
                                         original['prompt'].rstrip())

    def test_repair_cases_keep_hidden_regressions(self):
        for case_id in study.HARDEST20_GOALS['工程修复']:
            self.assertIsNotNone(challenge_verify.repair_spec(case_id), case_id)


class Hardest20TotalTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.catalog = study.load_catalog(study.HARDEST20_SUITE)

    def test_goal_rows_and_total_use_the_hardest20_lineup(self):
        records = [dict(job=f'J{n:03}', product='A01', status='completed', case=c, case_hash=study.digest(c),
                        initial_files={}, turns=[dict(prompt=t['prompt'], answer='作答内容示例文本', checks=[],
                                                      files={}, artifacts={}) for t in c['turns']])
                   for n, c in enumerate(self.catalog, 1)]
        plan = dict(suite=study.HARDEST20_SUITE,
                    jobs=[dict(id=r['job'], case=r['case'], case_hash=r['case_hash']) for r in records])
        goal_of = {i: g for g, ids in study.HARDEST20_GOALS.items() for i in ids}
        usefulness = dict(zip(study.HARDEST20_GOALS, (5, 4, 3, 2, 1)))
        with patch.object(review_v3, 'recorded_verifications', return_value={}):
            path = review_v3.export(self.folder, [{r['product']: r} for r in records], plan=plan)
        packet = study.load(path/'review.json'); sheet = study.load(path/'scores-r1.json')
        self.assertEqual(packet['combined20']['label'], study.HARDEST20_LABEL)
        sheet.update(reviewer='r', review_type='human', independent=True)
        for row, sample in zip(sheet['samples'], packet['samples']):
            row['corrections'] = '未观察到纠正'
            for turn in row['turns']:
                for req in turn.get('requirements', []): req.update(status='met')
                quote = [{'kind': 'answer', 'turn': turn['number'], 'quote': '作答内容示例文本'}]
                for field in review_v3.FIELDS:
                    has = any(r['dimension'] == review_v3.DIMENSION[field] for r in turn.get('requirements', []))
                    mark = (usefulness[goal_of[sample['case']['id']]] if field == 'usefulness' else 5) if has else None
                    turn[field].update(score=mark, reason='逐项核对后的说明文字', evidence=quote if has else [])
        study.save(path/'scores-r1.json', sheet)
        review_v3.validate_sheet(sheet, packet, review_v3.digest(packet))
        rows = {row['suite']: row for row in review_v3.totals(self.folder, records)}

        def case_score(case, u):
            dims = {r['dimension'] for r in case['evaluation']['requirements']}
            return sum(u if d == 'usefulness' else 5 for d in dims) / len(dims) * 20
        by_id = {c['id']: c for c in self.catalog}
        goals = {g: sum(case_score(by_id[i], usefulness[g]) for i in ids) / 4
                 for g, ids in study.HARDEST20_GOALS.items()}
        label = study.HARDEST20_LABEL
        for goal, value in goals.items():
            self.assertAlmostEqual(rows[f'{label}·{goal}']['total'], value)
        self.assertAlmostEqual(rows[label]['total'], sum(goals.values()) / 5)
        self.assertNotIn(review_v3.COMBINED20, rows)
        self.assertFalse(any(name.startswith(study.COMBINED20_PILOT_V6_SUITE + '·') for name in rows))
