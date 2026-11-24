"""Hardest20 is the only suite, keeps its graders, and totals by goal."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import challenge_verify
import review_v3
import study

class Hardest20CatalogTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cases = {c['id']: c for c in study.load_catalog(study.HARDEST20_SUITE)}

    def test_only_hardest20_remains(self):
        self.assertEqual(study.SUITES, (study.HARDEST20_SUITE,))
        self.assertEqual(study.DEFAULT_SUITE, study.HARDEST20_SUITE)
        self.assertEqual(sorted(p.name for p in study.ROOT.glob('cases-*.json')), ['cases-v3-hardest20.json'])

    def test_four_cases_per_goal(self):
        ids = [i for ids in study.HARDEST20_GOALS.values() for i in ids]
        self.assertEqual(list(self.cases), ids)
        self.assertEqual(len(set(ids)), 20)
        self.assertTrue(all(len(ids) == 4 for ids in study.HARDEST20_GOALS.values()))
        self.assertEqual(sum(len(c['turns']) for c in self.cases.values()), 57)

    def test_cases_name_the_suite_and_their_origin(self):
        for case in self.cases.values():
            self.assertEqual(case['suite'], study.HARDEST20_SUITE)
            self.assertTrue(case['source_suite'], case['id'])

    def test_every_open_reply_turn_asks_for_chinese(self):
        for case in self.cases.values():
            with self.subTest(case=case['id']):
                rule = next(r for r in case['evaluation']['requirements'] if r['text'] == study.CHINESE_REPLY)
                self.assertEqual((rule['dimension'], rule['importance']), ('instruction', 'minor'))
                for n, turn in enumerate(case['turns'], 1):
                    fixed = any(r.get('kind') in ('exact', 'json') for r in turn.get('checks', []))
                    self.assertEqual(n in rule['active_turns'], not fixed)
                    self.assertEqual(study.CHINESE_REPLY in turn['prompt'], not fixed)

    def test_graders_still_apply(self):
        for case_id in study.HARDEST20_GOALS['工程修复']:
            self.assertIsNotNone(challenge_verify.repair_spec(case_id), case_id)
        for case_id in challenge_verify.STRUCTURAL_CASES:
            self.assertIn(case_id, self.cases)
            labels = set().union(*study.automatic_check_labels(self.cases[case_id]).values())
            self.assertIn(challenge_verify.CHECK_LABELS['file_scope'], labels)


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
        self.assertEqual(set(rows), {label, *(f'{label}·{g}' for g in goals), study.HARDEST20_SUITE})
