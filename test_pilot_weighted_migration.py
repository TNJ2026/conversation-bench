import json
import unittest

import pilot_weighted_migration as migration
import study


class WeightedMigrationTests(unittest.TestCase):
    def setUp(self):
        self.case = {'id': migration.CASE_ID, 'turns': [
            {}, {'prompt': '{{WEIGHTED_RECEIPT}}'}, {'prompt': '{{WEIGHTED_RECEIPT}}'},
        ]}

    def test_receipts_advance_only_through_real_capped_prefixes(self):
        earlier = []
        for n, (version, count, cost) in enumerate([(31, 7, 10), (34, 14, 22), (36, 10, 17)], 1):
            start, before, receipts = migration.previous_runs(n, earlier)
            self.assertEqual(before, version)
            if n > 1:
                prompt = study.case_prompt(self.case, n, earlier)
                self.assertIn(json.dumps(receipts[-1], ensure_ascii=False, indent=2), prompt)
                self.assertNotIn('{{WEIGHTED_RECEIPT}}', prompt)
            path = migration.canonical(start, migration.TARGETS[n], migration.edges_for(n))
            self.assertEqual((len(path), sum(step[-1] for step in path)), (count, cost))
            artifacts = {migration.FILES[n]: migration.render(before, path)}
            self.assertTrue(study.case_specific_checks(self.case, n, artifacts, earlier)[0]['pass'])
            earlier.append({'artifacts': artifacts})

    def test_failed_row_stops_downstream_and_next_phase_uses_that_version(self):
        text = migration.HEADER + '\n31\tC\tT2\tr\t1\n32\tB\tC\tq\t09\n33\tA\tB\tp\t2\n'
        prior = [{'artifacts': {'initial.tsv': text}}]
        start, version, receipts = migration.previous_runs(2, prior)
        self.assertEqual((start, version), (('p', 'q', '', 's', 't', '', '', 'r'), 32))
        self.assertEqual(len(receipts[0]['applied']), 1)
        self.assertIn('第2行', receipts[0]['error'])
        moves = migration.canonical(start, migration.TARGETS[2], migration.edges_for(2))
        for wrong_by, expected in [(0, True), (1, False)]:
            artifacts = {'redirect.tsv': migration.render(version + wrong_by, moves)}
            self.assertIs(study.case_specific_checks(self.case, 2, artifacts, prior)[0]['pass'], expected)
