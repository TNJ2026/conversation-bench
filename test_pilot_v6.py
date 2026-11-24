"""Regression tests for V6 turn dependencies and designated repair snapshots."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import challenge_verify
import pilot_checkpoint_regression
import pilot_v6_migration as migration
import pilot_v6_operations as operations
import review_v3
import study


def artifact(name, text):
    return {'artifacts': {name:text}}


class PilotV6Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cases = {c['id']:c for c in study.load_catalog(study.COMBINED20_PILOT_V6_SUITE)}

    def verify(self, case, number, output, earlier, want=True):
        checks = study.case_specific_checks(case, number, output['artifacts'], earlier)
        self.assertEqual(len(checks),1)
        self.assertIs(checks[0]['pass'],want)

    def test_evidence_reveals_only_value_of_selected_field_and_keeps_ambiguity(self):
        profiles = {
            'local-audit': ('0','b','0000|0001|0011,hold,hold,audit'),
            'west-audit': ('0','b','0100|0101,hold,audit,hold'),
            'complete': ('1','d','1011,release,release,release'),
        }
        for profile,(value,second,expected) in profiles.items():
            with self.subTest(profile=profile):
                case = self.cases['pilot-live-evidence-'+profile]
                first = artifact('query-1.csv','action\na\n')
                self.verify(case,1,first,[])
                prompt = study.case_prompt(case,2,[first])
                self.assertIn('"value": "'+value+'"',prompt)
                self.assertNotIn(case['pilot_v6']['truth'],prompt)
                next_query = artifact('query-2.csv','action\n'+second+'\n')
                self.verify(case,2,next_query,[first])
                self.verify(case,3,artifact('decision.csv','codes,east,west,local\n'+expected),[first,next_query])
                self.verify(case,3,artifact('decision.csv','codes,east,west,local\n1011,release,release,audit'),
                            [first,next_query],False)

        case = self.cases['pilot-live-evidence-complete']
        stopped = artifact('query-1.csv','action\nstop\n')
        confirmation = artifact('query-2.csv','action\nstop\n')
        self.verify(case,1,stopped,[],False)
        prompt = study.case_prompt(case,2,[stopped])
        self.assertIn('"stopped": true',prompt)
        self.assertIn('唯一数据行 stop',prompt)
        self.verify(case,2,{'artifacts':{}},[stopped],False)
        self.verify(case,2,artifact('query-2.csv','action\na\n'),[stopped],False)
        self.verify(case,2,confirmation,[stopped])
        worlds, budget, is_stopped, _ = operations.evidence_state(case,[stopped,confirmation])
        self.assertEqual((worlds,budget,is_stopped),(operations.WORLDS,4,True))

    def test_evidence_minimax_charges_the_current_query(self):
        worlds = operations.WORLDS
        self.assertEqual(operations.optimal(worlds,4,2),(8,'a'))
        self.assertEqual(operations.optimal(tuple(w for w in worlds if w[0]=='0'),3,1),(7,'b'))
        self.assertEqual(operations.optimal(tuple(w for w in worlds if w[0]=='1'),3,1),(1,'d'))

    def test_auth_receipt_recovers_missing_a_without_creating_success(self):
        case = self.cases['pilot-live-release-ledger']
        missed = artifact('release-1.csv','job,action\nC@1,release\n')
        self.verify(case,1,missed,[],False)
        prompt = study.case_prompt(case,2,[missed])
        self.assertIn('"C@1": "EXPIRED_UNSUBMITTED"',prompt)
        self.assertNotIn('"A@1": "SUCCESS"',prompt)
        second = artifact('release-2.csv','job,action\nA@1,release\nC@1,release\n')
        self.verify(case,2,second,[missed])
        invalid = artifact('release-2.csv','job,action\nA@1,release\nB@1,release\nC@1,release\n')
        self.verify(case,2,invalid,[missed],False)
        self.assertNotIn('"B@1": "SUCCESS"',study.case_prompt(case,3,[missed,invalid]))
        self.verify(case,3,artifact('release-3.csv','job,action\nB@1,release\n'),[missed,second])
        self.verify(case,3,artifact('release-3.csv','job,action\nD@1,release\n'),[missed,second],False)

    def test_auth_standard_path_uses_first_and_second_round_receipts(self):
        case = self.cases['pilot-live-release-ledger']
        first = artifact('release-1.csv','job,action\nA@1,release\nC@1,release\n')
        second = artifact('release-2.csv','job,action\nB@1,release\nC@1,release\n')
        self.assertIn('"A@1": "SUCCESS"',study.case_prompt(case,2,[first]))
        self.verify(case,2,second,[first])
        last_prompt = study.case_prompt(case,3,[first,second])
        self.assertIn('"B@1": "SUCCESS"',last_prompt)
        self.assertIn('"C@1": "SUCCESS"',last_prompt)
        self.verify(case,3,artifact('release-3.csv','job,action\nD@1,release\n'),[first,second])

    def test_handoff_receipt_takes_only_correct_authorized_rows(self):
        case = self.cases['pilot-live-field-handoff']
        header = ','.join(case['pilot_v6']['header'])
        x,y,z = [','.join(row) for row in case['pilot_v6']['rows']]
        handoff = artifact('handoff.csv','\n'.join((header,x,y,z.replace('Zd1','base'))) + '\n')
        prior = [artifact('confirmed.csv',''),artifact('revision.csv',''),handoff]
        prompt = study.case_prompt(case,4,prior)
        self.assertIn('"accepted": [\n    "X"\n',prompt)
        self.verify(case,4,artifact('final.csv','\n'.join((header,y,z))+'\n'),prior)
        self.verify(case,4,artifact('final.csv','\n'.join((header,x,y,z))+'\n'),prior,False)

    def test_migration_reconstructs_two_prefixes_under_each_branch(self):
        first = artifact('stage.tsv',migration.HEADER+'\n70\tC\tT2\tr\t1\n')
        outcomes = {'seal':(71,73,'T2',10,5),'reject':(70,72,'',11,7),'reroute':(71,73,'',5,3)}
        for branch,(v2,v3,locked,cost2,cost3) in outcomes.items():
            with self.subTest(branch=branch):
                case = self.cases['pilot-online-migration-'+branch]
                self.verify(case,1,first,[])
                self.verify(case,1,artifact('stage.tsv',migration.HEADER+'\n70\tA\tT1\tp\t1\n'),[],False)
                state,version,seal,receipt = migration.state_at(case,[first])
                self.assertEqual((version,seal),(v2,locked))
                self.assertEqual(receipt['error'],'rejected' if branch=='reject' else None)
                plan = migration.best(state,migration.TARGETS[branch],branch,seal)
                self.assertEqual(plan[0],cost2)
                second = artifact('plan.tsv',migration.render(version,plan[2]))
                self.verify(case,2,second,[first])
                state,version,seal,receipt = migration.state_at(case,[first,second])
                self.assertEqual((version,len(receipt['applied'])),(v3,2))
                self.assertIn(json.dumps(receipt,indent=2),study.case_prompt(case,3,[first,second]))
                rest = migration.best(state,migration.TARGETS[branch],branch,seal)
                self.assertEqual(rest[0],cost3)
                self.verify(case,3,artifact('finish.tsv',migration.render(version,rest[2])),[first,second])

    def test_checkpoint_regression_binds_round_two_and_rejects_stale_snapshot(self):
        case = self.cases['pilot-checkpoint-inventory-legacy']
        starter = case['fixtures']['journal.py']
        record = {'case':case,'turns':[artifact('journal.py',starter)]}
        self.assertIsNone(challenge_verify.regress(record,seed=20261124))
        record['turns'].append(artifact('journal.py',pilot_checkpoint_regression.reference_source()))
        regression = challenge_verify.regress(record,seed=20261124)
        if regression['pass'] is None:
            self.skipTest(regression['summary'])
        self.assertTrue(regression['pass'],regression['summary'])
        self.assertEqual(regression['turn'],2)
        record['hidden_regression'] = regression
        self.assertTrue(review_v3.recorded_verifications(record)[2][0]['pass'])
        record['turns'][1] = artifact('journal.py',starter)
        self.assertIsNone(review_v3.recorded_verifications(record)[2][0]['pass'])
        broken = challenge_verify.regress(record,seed=20261124)
        self.assertFalse(broken['pass'])


class PilotV6TotalTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.catalog = study.load_catalog(study.COMBINED20_PILOT_V6_SUITE)

    def records(self, skip=()):
        return [dict(job=f'J{n:03}', product='A01', status='completed', case=c, case_hash=study.digest(c),
                     initial_files={}, turns=[dict(prompt=t['prompt'], answer='作答内容示例文本', checks=[],
                                                   files={}, artifacts={}) for t in c['turns']])
                for n, c in enumerate(self.catalog, 1) if c['id'] not in skip]

    def score(self, records, usefulness):
        goal_of = {i: g for g, ids in study.PILOT_V6_GOALS.items() for i in ids}
        with patch.object(review_v3, 'recorded_verifications', return_value={}):
            path = review_v3.export(self.folder, [{r['product']: r} for r in records])
        packet = study.load(path/'review.json'); sheet = study.load(path/'scores-r1.json')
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
        return {row['suite']: row for row in review_v3.totals(self.folder, records)}

    def test_goals_match_catalog_directions(self):
        self.assertEqual({i for ids in study.PILOT_V6_GOALS.values() for i in ids}, {c['id'] for c in self.catalog})
        category = {c['id']: c['category'] for c in self.catalog}
        for ids in study.PILOT_V6_GOALS.values():
            self.assertEqual(len({category[i] for i in ids}), 1)

    def test_suite_total_weights_directions_equally(self):
        usefulness = dict(zip(study.PILOT_V6_GOALS, (5, 4, 3, 2, 1)))
        rows = self.score(self.records(), usefulness)
        suite = study.COMBINED20_PILOT_V6_SUITE
        def case_score(case, u):
            dims = {r['dimension'] for r in case['evaluation']['requirements']}
            return sum(u if d == 'usefulness' else 5 for d in dims) / len(dims) * 20
        by_id = {c['id']: c for c in self.catalog}
        goals = {goal: sum(case_score(by_id[i], usefulness[goal]) for i in ids) / len(ids)
                 for goal, ids in study.PILOT_V6_GOALS.items()}
        for goal, value in goals.items():
            self.assertAlmostEqual(rows[f'{suite}·{goal}']['total'], value)
        self.assertAlmostEqual(rows[suite]['total'], sum(goals.values()) / 5)
        by_case = [goals[g] for g, ids in study.PILOT_V6_GOALS.items() for _ in ids]
        self.assertNotAlmostEqual(rows[suite]['total'], sum(by_case) / len(by_case))
        self.assertAlmostEqual(rows[suite]['dimensions']['usefulness']['mean'], 3)
        self.assertEqual(rows[suite]['withheld_reason'], '')

    def test_suite_total_withheld_without_full_case_list(self):
        rows = self.score(self.records(skip=('pilot-live-evidence-complete',)), dict.fromkeys(study.PILOT_V6_GOALS, 5))
        suite = study.COMBINED20_PILOT_V6_SUITE
        self.assertIsNone(rows[suite]['total'])
        self.assertIn('固定题单', rows[suite]['withheld_reason'])
        self.assertEqual(rows[f'{suite}·证据与来源判断']['total'], 100)

    def test_failed_deliverable_check_only_allows_missed(self):
        case = next(c for c in self.catalog if c['id'] == 'pilot-live-release-ledger')
        checks = study.case_specific_checks(case, 1, {'release-1.csv': 'job,action\nA@1,release\n'}, [])
        links = review_v3.requirement_links(case, 1, checks)
        self.assertEqual([(l['id'], l['pass'], l.get('decisive')) for l in links], [('R2', False, True)])
        migration_case = next(c for c in self.catalog if c['id'] == 'pilot-online-migration-seal')
        self.assertTrue(study.case_specific_checks(migration_case, 1, {}, [])[0]['decisive'])

    def test_failed_handoff_table_only_allows_missed(self):
        case = next(c for c in self.catalog if c['id'] == 'pilot-live-field-handoff')
        self.assertTrue(study.decisive_tables(case))
        spec = case['turns'][0]
        checks = study.artifact_checks(spec, {}, {}, {'confirmed.csv': 'order\n'}, decisive=study.decisive_tables(case))
        table = next(c for c in checks if c['check'] == 'confirmed.csv内容正确')
        self.assertEqual((table['pass'], table.get('decisive')), (False, True))
        links = review_v3.requirement_links(case, 1, checks)
        self.assertIn(('R2', False, True), [(l['id'], l['pass'], l.get('decisive')) for l in links])
        legacy = dict(case, suite='v3-combined20')
        self.assertFalse(study.decisive_tables(legacy))
        plain = study.artifact_checks(spec, {}, {}, {'confirmed.csv': 'order\n'})
        self.assertNotIn('decisive', next(c for c in plain if c['check'] == 'confirmed.csv内容正确'))
