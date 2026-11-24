import unittest

import pilot_migration as migration
import study


class PilotMigrationTests(unittest.TestCase):
    def test_second_round_replays_only_successful_prefix(self):
        case = {'id': migration.CASE_ID, 'turns': [{}, {'prompt': '{{MOVE_RECEIPT}}'}]}
        earlier = [{'artifacts': {'move-initial.tsv': 'version\tfrom\tto\n8\tA\tTMP\n9\tB\tC'}}]
        prompt = study.case_prompt(case, 2, earlier)
        self.assertIn('"version": 9', prompt)
        self.assertIn('第2步', prompt)
        self.assertNotIn('{{MOVE_RECEIPT}}', prompt)

        correct = 'version\tfrom\tto\n9\tB\tA\n10\tC\tB\n11\tA\tC\n12\tTMP\tA'
        wrong_version = correct.replace('\n9\t', '\n8\t')
        for moves, passed in [(correct, True), (wrong_version, False)]:
            self.assertEqual(
                study.case_specific_checks(case, 2, {'move-revised.tsv': moves}, earlier)[0]['pass'],
                passed,
            )
