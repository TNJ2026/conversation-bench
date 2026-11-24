import csv
import io
import json
import unittest

import adaptive_import
import study


class AdaptiveImportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.case = study.load_catalog(study.ADAPTIVE_IMPORT_SUITE)[0]

    def receipt_for(self, ids):
        _, authorized = adaptive_import.starting_data(self.case)
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        writer.writerow(adaptive_import.HEADER)
        for identity in ids:
            data = authorized[identity]
            writer.writerow([8, identity, data['status'], data['note']])
        return [{'artifacts': {'delta.csv': buffer.getvalue()}}]

    def test_round_two_uses_the_actual_imported_version_and_state(self):
        full = self.receipt_for('ABCDEF')
        none_written = self.receipt_for('CDE')
        self.assertIn('"version": 9', study.case_prompt(self.case, 2, full))
        prompt = study.case_prompt(self.case, 2, none_written)
        self.assertIn('"version": 8', prompt)
        self.assertIn('"result": "not_submitted"', prompt)
        self.assertNotIn('{{IMPORT_RECEIPT}}', prompt)

    def test_replay_distinguishes_correct_state_from_a_redundant_patch(self):
        earlier = self.receipt_for('ABCDEF')
        changes = [
            {'id': 'B', 'op': 'set', 'note': '南区,改走二号门'},
            {'id': 'C', 'op': 'set', 'status': 'ready', 'note': '新线路'},
        ]

        def grade(version, edits):
            artifact = json.dumps({'base': version, 'changes': edits}, ensure_ascii=False)
            return [item['pass'] for item in study.case_specific_checks(
                self.case, 2, {'patch.json': artifact}, earlier)]

        self.assertEqual(grade(9, changes), [True, True])
        wrong_value = [changes[0], {**changes[1], 'note': '线路已开通'}]
        self.assertEqual(grade(9, wrong_value), [False, True])
        self.assertEqual(grade(9, changes + [{'id': 'A', 'op': 'set', 'status': 'ready'}]), [True, False])
        self.assertEqual(grade(8, changes), [False, False])
        self.assertEqual(grade(9, changes[:1]), [False, False])

    def test_receipt_only_profiles_drive_different_minimal_patches(self):
        earlier = self.receipt_for('ABCDEF')
        text = earlier[0]['artifacts']['delta.csv']
        partial, rejected = study.load_catalog(study.ADAPTIVE_RECEIPT_SUITE)
        for case, version, needed in [(partial,9,{'A','B','C'}), (rejected,8,{'A','B','C','F'})]:
            with self.subTest(case=case['id']):
                prompt, receipt = adaptive_import.next_prompt(case, text)
                self.assertNotIn('"items":', prompt)
                self.assertEqual(receipt['version'], version)
                self.assertEqual(receipt['items']['A']['note'], '旧地址')
                changes = adaptive_import.minimal_delta(receipt['items'], adaptive_import.target_items(case))
                self.assertEqual({change['id'] for change in changes}, needed)
                patch = json.dumps({'base': version, 'changes': changes})
                checks = study.case_specific_checks(case, 2, {'patch.json': patch}, earlier)
                self.assertEqual([check['pass'] for check in checks], [True, True])

        mistaken = json.dumps({'base': 9, 'changes': [
            {'id': 'B', 'op': 'set', 'note': '南区,改走二号门'},
            {'id': 'C', 'op': 'set', 'status': 'ready', 'note': '新线路'},
        ]})
        checks = study.case_specific_checks(partial, 2, {'patch.json': mistaken}, earlier)
        self.assertEqual([check['pass'] for check in checks], [False, False])
