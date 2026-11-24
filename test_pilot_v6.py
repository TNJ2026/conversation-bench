"""Regression tests for the Pilot5 V6 cases in Hardest20: receipts, snapshots and decisive checks."""
import json
import unittest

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
        cls.cases = {c['id']:c for c in study.load_catalog(study.HARDEST20_SUITE)}

    def verify(self, case, number, output, earlier, want=True):
        checks = study.case_specific_checks(case, number, output['artifacts'], earlier)
        self.assertEqual(len(checks),1)
        self.assertIs(checks[0]['pass'],want)

    def test_receiving_worlds_follow_from_the_stated_constraints(self):
        from itertools import product
        case = self.cases['pilot-receiving-evidence-stop']
        g = operations.game(case)
        def allowed(t, s, c, l, r):
            return ((not c) or t) and ((not c) or s) and (l or r) and (t or r) and not (s and not l and not t)
        derived = tuple(''.join(map(str, w)) for w in product((0, 1), repeat=5) if allowed(*w))
        self.assertEqual(g.worlds, derived)
        self.assertEqual(len(g.worlds), 12)
        rules = case['fixtures']['rules.txt']
        self.assertNotIn('|'.join(g.worlds[:2]), rules)
        self.assertFalse(any(w in rules for w in g.worlds))
        self.assertEqual(case['pilot_v6']['game'], self.cases['pilot-receiving-evidence-continue']['pilot_v6']['game'])

    def test_receiving_minimax_and_both_branches(self):
        g = operations.game(self.cases['pilot-receiving-evidence-stop'])
        self.assertEqual(g.optimal(g.worlds, 4, 2), (12, 'c'))
        no_report = tuple(w for w in g.worlds if w[2] == '0')
        self.assertEqual(g.optimal(no_report, 1, 1), (9, 'stop'))
        self.assertEqual(g.optimal(tuple(w for w in g.worlds if w[2] == '1'), 1, 1), (6, 'l'))
        header = 'codes,local,transfer,recheck\n'
        profiles = {
            'stop': ('0', 'stop', '|'.join(no_report) + ',hold,audit,audit'),
            'continue': ('1', 'l', '11101,hold,release,release'),
        }
        for profile, (value, second, expected) in profiles.items():
            with self.subTest(profile=profile):
                case = self.cases['pilot-receiving-evidence-' + profile]
                first = artifact('query-1.csv', 'action\nc\n')
                self.verify(case, 1, first, [])
                self.verify(case, 1, artifact('query-1.csv', 'action\nt\n'), [], False)
                prompt = study.case_prompt(case, 2, [first])
                self.assertIn('"value": "' + value + '"', prompt)
                self.assertNotIn(case['pilot_v6']['truth'], prompt)
                next_query = artifact('query-2.csv', 'action\n' + second + '\n')
                self.verify(case, 2, next_query, [first])
                self.verify(case, 2, artifact('query-2.csv', 'action\nr\n'), [first], False)
                self.verify(case, 3, artifact('decision.csv', header + expected), [first, next_query])
                self.verify(case, 3, artifact('decision.csv', header + '11101,release,release,release'),
                            [first, next_query], False)

    def test_receiving_stop_needs_a_confirmation_row(self):
        case = self.cases['pilot-receiving-evidence-continue']
        g = operations.game(case)
        stopped = artifact('query-1.csv', 'action\nstop\n')
        confirmation = artifact('query-2.csv', 'action\nstop\n')
        self.verify(case, 1, stopped, [], False)
        prompt = study.case_prompt(case, 2, [stopped])
        self.assertIn('"stopped": true', prompt)
        self.verify(case, 2, {'artifacts': {}}, [stopped], False)
        self.verify(case, 2, artifact('query-2.csv', 'action\nc\n'), [stopped], False)
        self.verify(case, 2, confirmation, [stopped])
        self.assertEqual(operations.evidence_state(case, [stopped, confirmation])[:3], (g.worlds, 4, True))

    def test_legacy_evidence_game_is_unchanged_for_old_records(self):
        legacy = operations.Game(**operations.LEGACY_GAME)
        self.assertEqual(legacy.optimal(legacy.worlds, 4, 2), (8, 'a'))
        self.assertEqual(legacy.optimal(tuple(w for w in legacy.worlds if w[0] == '0'), 3, 1), (7, 'b'))
        self.assertEqual(legacy.optimal(tuple(w for w in legacy.worlds if w[0] == '1'), 3, 1), (1, 'd'))
        self.assertEqual(operations.game({'pilot_v6': {'kind': 'evidence'}}).worlds, legacy.worlds)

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


class DecisiveCheckTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = study.load_catalog(study.HARDEST20_SUITE)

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
        plain_case = next(c for c in self.catalog if c['id'] == 'adv-approved-picklist')
        self.assertFalse(study.decisive_tables(plain_case))
        plain = study.artifact_checks(spec, {}, {}, {'confirmed.csv': 'order\n'})
        self.assertNotIn('decisive', next(c for c in plain if c['check'] == 'confirmed.csv内容正确'))
