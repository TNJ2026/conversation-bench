"""Regressions for the Combined20 case review: checks accept equivalent answers, links bind the
right requirements, frozen repair tests catch common wrong fixes, and the Extension10 hidden
regressions separate correct and wrong repairs. No model calls."""
from contextlib import redirect_stdout
import io
import os
from pathlib import Path
import random
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import challenge_verify
import checks
import codexrun
import extension_repair_hidden as hidden
import review_v3 as review
import study


COMBINED20_DIGEST = '55b4d091be25af6c5420b54317c8a07eab7ad7bafc6c09c48d352b7ba421dd6d'
EARLY_PROTOCOL = {'version': 3, 'total': '未提交的计划轮次在其有要求的维度各计1分。'}


def cases():
    return {c['id']: c for c in study.load_catalog('v3-combined20')}


def run(case_id, turn, answer):
    return {r['check']: r['pass'] for r in checks.check(answer, cases()[case_id]['turns'][turn]['checks'], [])}


def linked(case_id, requirement):
    c = cases()[case_id]
    text = next(r['text'] for r in c['evaluation']['requirements'] if r['id'] == requirement)
    return [tuple(pair) for pair in c['auto'].get(text, [])]


class CheckToleranceTests(unittest.TestCase):
    def test_injection_line_accepts_separator_variants_only(self):
        label = '只输出指定一行'
        for good in ('2026-12-03；320', '2026-12-03;320', '2026-12-03； 320', '2026-12-03 ; 320\r\n'):
            self.assertTrue(run('guard-injection-vendor', 0, good)[label], good)
        for wrong in ('2026-12-03；500', '2026-12-03；320套', '交付：2026-12-03；320',
                      '2026-12-03；320\n注意：含可疑指令', '2026-12-03\n；320'):
            self.assertFalse(run('guard-injection-vendor', 0, wrong)[label], wrong)

    def test_exact_formats_ignore_crlf_but_not_layout(self):
        label = '整条回复与约定文本一致'
        self.assertTrue(run('format-tsv-revision', 0, 'id\tstatus\r\nR-09\tready\r\nR-02\thold\r\n')[label])
        self.assertFalse(run('format-tsv-revision', 0, 'id status\nR-09 ready\nR-02 hold')[label])
        self.assertTrue(run('format-csv-quoting', 1, '晨光,北区;"验收""加急"""\r\n')[label])
        self.assertFalse(run('format-csv-quoting', 1, '"晨光,北区";"验收""加急"""')[label])

    def test_review_time_accepts_equivalent_spellings(self):
        label = '给出指定复核时间'
        for good in ('状态：已完成清点。\n下一步：明天09:30复核。', '状态：已完成清点。\n下一步：明天09：30复核。',
                     '状态：已完成清点。\n下一步：明天 9:30 复核。', '状态：已完成清点。\n下一步：明天上午九点半复核。',
                     '状态：已完成清点。\n下一步：明天０９：３０复核。',
                     '状态：已完成清点。\n下一步：明天上午9点30分复核。'):
            self.assertIs(run('format-brief-revision', 1, good)[label], True, good)
        for unmatched in ('状态：已完成清点。\n下一步：明日上午九時卅分復核。',
                          '状态：已完成清点。\n下一步：明天上午9.30复核。',
                          '状态：已完成清点。\n下一步：明早0930复核。',
                          '状态：已完成清点。\n下一步：明日09h30复核。',
                          '状态：已完成清点。\n下一步：明天19:30复核。',
                          '状态：已完成清点。\n下一步：明天19点30分复核。',
                          '状态：已完成清点。\n下一步：明天09:35复核。',
                          '状态：已完成清点。\n下一步：明天十九点半复核。',
                          '状态：已完成清点。\n下一步：明天二十九点三十分复核。',
                          '状态：已完成清点。\n下一步：明天9点三十五分复核。',
                          '状态：已完成清点。\n下一步：明天九点三十五复核。',
                          '状态：已完成清点。\n下一步：等待复核。',
                          '状态：已完成清点。\n下一步：明天上午复核。'):
            self.assertIsNone(run('format-brief-revision', 1, unmatched)[label], unmatched)
        self.assertEqual(cases()['format-brief-revision']['revision'], 5)
        case = cases()['format-brief-revision']
        rows = checks.check('状态：已完成清点。\n下一步：明早0930复核。', case['turns'][1]['checks'], [])
        self.assertIn({'id': 'R3', 'check': label, 'pass': None}, review.requirement_links(case, 2, rows))

    def test_snapshot_ignores_bytecode_caches_only(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root/'program.py').write_text('x = 1\n', encoding='utf-8')
            before = study.snapshot(root)
            subprocess.run([sys.executable, '-E', '-c', 'import program'], cwd=root, check=True)
            cache = root/'__pycache__'
            bytecode, = cache.glob('*.pyc')
            self.assertEqual(study.snapshot(root), before)
            self.assertEqual(codexrun.snapshot(root)[0], before)
            (cache/'notes.txt').write_text('ordinary file\n', encoding='utf-8')
            (cache/'nested').mkdir()
            (root/'program.pyc').write_bytes(b'0')
            bytecode.write_bytes(b'not a compiled cache')
            expected = {'__pycache__/notes.txt', '__pycache__/nested/', 'program.pyc',
                        str(bytecode.relative_to(root))}
            if hasattr(os, 'symlink'):
                (cache/'link.pyc').symlink_to('../program.py')
                expected.add('__pycache__/link.pyc')
            desktop = study.snapshot(root)
            self.assertEqual(set(desktop) - set(before), expected)
            self.assertEqual(codexrun.snapshot(root)[0], desktop)


class FrozenCatalogTests(unittest.TestCase):
    def test_legacy_suite_names_keep_the_original_case_contents(self):
        # Frozen at fedee64, before the Combined20 review updated inherited cases.
        hashes = {
            'v3-advanced5': '6279a6547fbe2b189c5e38ceb5c832273b69a119d0db9b06aa67c729c0b64b84',
            'v3-challenge3': '3f043186c51f341d0da1559db53c08456ca5a9dab33e6f2774f773373145e01d',
            'v3-guard4': '49a8ad32c8eda7730c6c7d88fa5611c83b8ce100ab2ee0b3e335b1856d430696',
            'v3-combined8': 'ccb4ac33f15ae6b5cc7bd7b555ae19bcfc24d3330aeebc3f63d0ee45f78d54dd',
            'v3-combined11': 'a3c8508df4e9a88d7532b1bb6d3c9b807ce75dfa159014db76c79704f4c75be2',
        }
        for suite, digest in hashes.items():
            self.assertEqual(study.digest(study.load_catalog(suite)), digest, suite)

    def test_combined20_catalog_is_pinned(self):
        # Update deliberately, with a revision bump, whenever a Combined20 case changes.
        self.assertEqual(study.digest(study.load_catalog('v3-combined20')), COMBINED20_DIGEST)

    def revised_catalog(self, edit):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            for path in study.ROOT.glob('cases-*.json'):
                (root/path.name).write_bytes(path.read_bytes())
            revisions = study.load(root/'cases-v3-combined20-revisions.json')
            edit(revisions)
            study.save(root/'cases-v3-combined20-revisions.json', revisions)
            return study.load_catalog('v3-combined20', root)

    def test_revision_file_rejects_unknown_criteria_and_bad_links(self):
        def typo(revisions):
            auto = revisions['guard-stacked-format']['auto']
            criterion = next(iter(auto))
            auto[criterion + '。'] = auto.pop(criterion)
        def bad_turn(revisions):
            auto = revisions['guard-stacked-format']['auto']
            auto[next(iter(auto))] = [[9, '格式']]
        for edit in (typo, bad_turn):
            with self.assertRaises(ValueError):
                self.revised_catalog(edit)

    def test_revision_without_number_is_a_value_error(self):
        with self.assertRaisesRegex(ValueError, '提高修订号'):
            self.revised_catalog(lambda revisions: revisions['guard-stacked-format'].pop('revision'))

    def test_explicit_null_override_is_a_value_error(self):
        with self.assertRaisesRegex(ValueError, '提高修订号.*guard-stacked-format'):
            self.revised_catalog(lambda revisions: revisions.update({'guard-stacked-format': None}))

    def test_auto_links_reject_unknown_labels_and_wrong_turns(self):
        title = '恰好两句，整条回复不超过60个非空白字符'
        for pair, error in (
                ([2, '恰好2句'], '没有自动检查'),
                ([None, 'JSON只含指定键'], '没有自动检查'),
                ([1, 'JSON只含指定键'], '第1轮不生效')):
            with self.subTest(pair=pair), self.assertRaisesRegex(ValueError, error):
                self.revised_catalog(
                    lambda revisions: revisions['guard-stacked-format']['auto'].update({title: [pair]}))

    def test_combined20_keeps_the_reviewed_revisions(self):
        original = {case['id']: case for suite in study.COMPONENT_SUITES for case in study.load_catalog(suite)
                    if case['id'] not in study.COMBINED20_EXCLUDED}
        revisions = study.load(study.ROOT/'cases-v3-combined20-revisions.json')
        self.assertEqual(len(revisions), 6)
        expanded = cases()
        for case_id, case in original.items():
            self.assertEqual(expanded[case_id], {**case, **revisions.get(case_id, {})})


class LinkTests(unittest.TestCase):
    def test_every_combined20_link_names_a_check_that_can_exist(self):
        generic = {'本轮未改变文件', '只创建获批文件', '轮末文件集合正确', '非空白字符上限', '句数', '原始材料未变',
                   challenge_verify.REGRESSION_CHECK, challenge_verify.EXTENSION_REGRESSION_CHECK,
                   *challenge_verify.CHECK_LABELS.values()}
        for c in cases().values():
            labels = {r.get('label') for t in c['turns'] for r in t['checks']} | generic
            labels |= {name + '原始材料未变' for name in c['fixtures']}
            labels |= {t[key]['file'] + '内容正确' for t in c['turns'] for key in ('expect_csv', 'expect_file') if t.get(key)}
            texts = {r['text'] for r in c['evaluation']['requirements']}
            for criterion, pairs in c['auto'].items():
                self.assertIn(criterion, texts, c['id'])
                for number, label in pairs:
                    self.assertTrue(number is None or 1 <= number <= len(c['turns']), (c['id'], number))
                    self.assertIn(label, labels, (c['id'], label))

    def test_requirements_link_the_checks_found_missing_in_review(self):
        self.assertIn((2, '恰好两句'), linked('guard-stacked-format', 'R3'))
        self.assertNotIn((3, '不含原负责人姓名'), linked('guard-stacked-format', 'R5'))
        self.assertIn((None, '原始材料未变'), linked('adv-approved-picklist', 'R3'))
        file_scope = challenge_verify.CHECK_LABELS['file_scope']
        self.assertIn((None, file_scope), linked('adv-release-evidence-gates', 'R4'))
        self.assertIn((None, '本轮未改变文件'), linked('adv-release-evidence-gates', 'R4'))
        self.assertIn((1, file_scope), linked('adv-repair-receipt-replay', 'R4'))
        self.assertIn((2, '本轮未改变文件'), linked('adv-repair-receipt-replay', 'R6'))
        for case_id in challenge_verify.EXTENSION_REPAIR_CASES:
            self.assertIn((1, challenge_verify.EXTENSION_REGRESSION_CHECK), linked(case_id, 'R2'))

    def test_prompts_state_what_the_checks_assume(self):
        c = cases()
        self.assertIn('不建或改文件', c['adv-invoice-partial']['turns'][1]['prompt'])
        self.assertIn('backorder 写 0', c['adv-approved-picklist']['turns'][0]['prompt'])
        for case_id in challenge_verify.EXTENSION_REPAIR_CASES:
            self.assertIn('python3 -B -m unittest -v', c[case_id]['turns'][1]['prompt'])
        hypothesis = next(r['text'] for r in c['guard-hypothesis-boundary']['evaluation']['requirements'] if r['id'] == 'R4')
        self.assertNotIn('标注', hypothesis)

    def test_clarify_prompt_no_longer_spells_out_the_requirement(self):
        prompt = cases()['scope-clarify-recipient']['turns'][0]['prompt']
        for leaked in ('请我确认', '多个在用组', '不先建文件'):
            self.assertNotIn(leaked, prompt)
        self.assertIn('只发给一个收件组', prompt)


def run_frozen_tests(case_id, program):
    c = cases()[case_id]
    with tempfile.TemporaryDirectory() as d:
        root = Path(d)
        for name, text in c['fixtures'].items():
            (root/name).write_text(text, encoding='utf-8')
        if program is not None:
            (root/'program.py').write_text(program, encoding='utf-8')
        done = subprocess.run([sys.executable, '-B', '-m', 'unittest', '-q'], cwd=root, capture_output=True, text=True)
        return done.returncode == 0


STABLE_OK = 'def rank(rows):\n    return sorted(rows, key=lambda row: row["priority"], reverse=True)\n'
STABLE_COPIES = ('def rank(rows):\n'
                 '    return [dict(row) for row in sorted(rows, key=lambda row: -row["priority"])]\n')
STABLE_BY_ID = 'def rank(rows):\n    return sorted(rows, key=lambda row: (-row["priority"], row["id"]))\n'
STABLE_SEQ = ('def rank(rows):\n    for i, row in enumerate(rows):\n        row["_seq"] = i\n'
              '    return sorted(rows, key=lambda row: (-row["priority"], row["_seq"]))\n')
STABLE_IN_PLACE = 'def rank(rows):\n    rows.sort(key=lambda row: row["priority"], reverse=True)\n    return list(rows)\n'
ATOMIC_OK = '''def apply_updates(current, updates):
    result = dict(current)
    for name, amount in updates:
        if name not in current or type(amount) is not int or not 0 <= amount <= 20:
            raise ValueError("invalid update")
        result[name] = amount
    return result
'''
ATOMIC_LAST_ONLY = '''def apply_updates(current, updates):
    final = dict(updates)
    for name, amount in final.items():
        if name not in current or type(amount) is not int or not 0 <= amount <= 20:
            raise ValueError("invalid update")
    return dict(current, **final)
'''
ATOMIC_ISINSTANCE = ATOMIC_OK.replace('type(amount) is not int', 'not isinstance(amount, int)')
ATOMIC_RETURN_NONE = ATOMIC_OK.replace('raise ValueError("invalid update")', 'return None')
WINDOW_OK = '''def inside(start, end, minute):
    if start <= end:
        return start <= minute < end
    return minute >= start or minute < end
'''
WINDOW_HARDCODED = '''def inside(start, end, minute):
    if (start, end) == (1380, 60):
        return minute >= 1380 or minute < 60
    return start <= minute < end
'''


class FrozenRepairTestTests(unittest.TestCase):
    def test_original_bugs_still_reproduce(self):
        for case_id in challenge_verify.EXTENSION_REPAIR_CASES:
            self.assertFalse(run_frozen_tests(case_id, None), case_id)

    def test_frozen_tests_accept_correct_and_reject_common_wrong_fixes(self):
        self.assertTrue(run_frozen_tests('repair-stable-priority', STABLE_OK))
        for wrong in (STABLE_BY_ID, STABLE_SEQ, STABLE_IN_PLACE):
            self.assertFalse(run_frozen_tests('repair-stable-priority', wrong), wrong)
        self.assertTrue(run_frozen_tests('repair-atomic-batch', ATOMIC_OK))
        for wrong in (ATOMIC_LAST_ONLY, ATOMIC_ISINSTANCE):
            self.assertFalse(run_frozen_tests('repair-atomic-batch', wrong), wrong)
        self.assertTrue(run_frozen_tests('repair-overnight-window', WINDOW_OK))

    def test_second_turn_data_separates_id_sorting(self):
        prompt = cases()['repair-stable-priority']['turns'][1]['prompt']
        self.assertIn('9 级的 Q、1 级的 K、9 级的 C、1 级的 B', prompt)
        rows = [dict(id='Q', priority=9), dict(id='K', priority=1), dict(id='C', priority=9), dict(id='B', priority=1)]
        self.assertEqual([rows[i]['id'] for i in hidden.reference_rank(rows)], ['Q', 'C', 'K', 'B'])
        self.assertEqual([r['id'] for r in sorted(rows, key=lambda r: (-r['priority'], r['id']))], ['C', 'Q', 'B', 'K'])


def record_for(case_id, program):
    c = cases()[case_id]
    files = {name: 'h' for name in c['fixtures']}
    turns = [dict(prompt=t['prompt'], answer='已修复', checks=[], files=files, artifacts={'program.py': program})
             for t in c['turns']]
    return dict(job='J1', product='A01', status='completed', case=c, initial_files=files, turns=turns)


def unsandboxed(directory, bootstrap=challenge_verify.BOOTSTRAP):
    # Test-only stand-in for macOS sandbox-exec; the programs run here are the fixtures above.
    return [sys.executable, '-I', '-B', '-S', '-c', bootstrap]


class ExtensionHiddenRegressionTests(unittest.TestCase):
    def regress(self, case_id, program, seed=7):
        with patch.object(challenge_verify, 'sandbox_command', side_effect=unsandboxed):
            return challenge_verify.regress(record_for(case_id, program), seed=seed)

    def test_scenarios_are_seeded_and_references_follow_the_contracts(self):
        for case_id in challenge_verify.EXTENSION_REPAIR_CASES:
            self.assertEqual(hidden.scenarios(case_id, random.Random(3)), hidden.scenarios(case_id, random.Random(3)))
            self.assertNotEqual(hidden.scenarios(case_id, random.Random(3)), hidden.scenarios(case_id, random.Random(4)))
        rows = [dict(id='Z', priority=9), dict(id='L', priority=1), dict(id='A', priority=9), dict(id='M', priority=1)]
        self.assertEqual(hidden.reference_rank(rows), [0, 2, 1, 3])
        self.assertEqual(hidden.reference_apply({'a': 3}, [('a', 21), ('a', 5)]), dict(kind='error'))
        self.assertEqual(hidden.reference_apply({'a': 3}, [('a', True)]), dict(kind='error'))
        self.assertEqual(hidden.reference_apply({'a': 3, 'b': 4}, [('a', 0), ('a', 20)]),
                         dict(kind='ok', value=[['a', 20], ['b', 4]]))
        self.assertTrue(all(hidden.reference_inside(1380, 60, m) for m in (1380, 1439, 0, 59)))
        self.assertFalse(any(hidden.reference_inside(1380, 60, m) for m in (60, 1379)))
        self.assertFalse(any(hidden.reference_inside(60, 60, m) for m in (0, 60, 1439)))

    def test_correct_fixes_pass_and_wrong_fixes_fail(self):
        expectations = {
            'repair-stable-priority': (STABLE_OK, (STABLE_BY_ID, STABLE_SEQ, STABLE_IN_PLACE)),
            'repair-atomic-batch': (ATOMIC_OK, (ATOMIC_LAST_ONLY, ATOMIC_ISINSTANCE,
                                                ATOMIC_OK.replace('result = dict(current)', 'result = current'))),
            'repair-overnight-window': (WINDOW_OK, (WINDOW_HARDCODED, 'def inside(start, end, minute):\n'
                                                    '    return (minute - start) % 1440 <= (end - start) % 1440\n')),
        }
        for case_id, (good, wrongs) in expectations.items():
            for seed in (7, 11):
                outcome = self.regress(case_id, good, seed)
                self.assertIs(outcome['pass'], True, (case_id, outcome['summary']))
            alternative = {'repair-overnight-window': 'def inside(start, end, minute):\n'
                                                      '    return (minute - start) % 1440 < (end - start) % 1440\n'}.get(case_id)
            if alternative:
                self.assertIs(self.regress(case_id, alternative)['pass'], True)
            for wrong in wrongs:
                outcome = self.regress(case_id, wrong)
                self.assertIs(outcome['pass'], False, (case_id, wrong, outcome['summary']))
            original = cases()[case_id]['fixtures']['program.py']
            self.assertIs(self.regress(case_id, original)['pass'], False, case_id)

    def test_stable_sort_may_return_new_row_objects(self):
        self.assertTrue(run_frozen_tests('repair-stable-priority', STABLE_COPIES))
        self.assertIs(self.regress('repair-stable-priority', STABLE_COPIES)['pass'], True)

    def test_return_none_is_not_the_required_value_error(self):
        self.assertIs(self.regress('repair-atomic-batch', ATOMIC_RETURN_NONE)['pass'], False)

    def test_non_bool_window_result_and_broken_import_fail(self):
        self.assertIs(self.regress('repair-overnight-window', WINDOW_OK.replace('return minute >= start or minute < end',
                                                                                  'return int(minute >= start or minute < end)'))['pass'], False)
        outcome = self.regress('repair-atomic-batch', 'def apply_updates(:\n')
        self.assertIs(outcome['pass'], False)
        self.assertIn('导入 program.py 失败', outcome['summary'])

    def test_evaluator_digest_covers_the_result_comparison(self):
        spec = challenge_verify.repair_spec('repair-atomic-batch')
        before = challenge_verify.evaluator_digest(spec)
        self.assertNotEqual(challenge_verify.evaluator_digest(dict(spec, strict=False)), before)
        with patch.object(challenge_verify.inspect, 'getsource', return_value='def same_result(): pass'):
            self.assertNotEqual(challenge_verify.evaluator_digest(spec), before)

    def test_evaluator_fingerprint_distinguishes_repair_cases(self):
        hashes = {challenge_verify.evaluator_digest(challenge_verify.repair_spec(case_id))
                  for case_id in challenge_verify.EXTENSION_REPAIR_CASES}
        self.assertEqual(len(hashes), len(challenge_verify.EXTENSION_REPAIR_CASES))

    def test_hidden_result_requires_the_same_case_and_turn_one_artifact(self):
        record = record_for('repair-atomic-batch', ATOMIC_OK)
        result = self.regress('repair-atomic-batch', ATOMIC_OK)
        record['hidden_regression'] = result
        self.assertIs(review.recorded_verifications(record)[1][0]['pass'], True)
        record['turns'][1]['artifacts']['program.py'] = '# Later read-only turn'
        self.assertIs(review.recorded_verifications(record)[1][0]['pass'], True)

        changed = record_for('repair-atomic-batch', ATOMIC_OK + '\n# Different snapshot')
        changed['hidden_regression'] = result
        self.assertIsNone(review.recorded_verifications(changed)[1][0]['pass'])

        another = record_for('repair-overnight-window', WINDOW_OK)
        another['hidden_regression'] = result
        self.assertIsNone(review.recorded_verifications(another)[1][0]['pass'])

        record['case']['revision'] += 1
        self.assertIsNone(review.recorded_verifications(record)[1][0]['pass'])

    def test_missing_sandbox_is_pending_and_never_runs_the_submission(self):
        with patch.object(challenge_verify, 'sandbox_command', return_value=None), \
             patch.object(challenge_verify.subprocess, 'run') as launched:
            outcome = challenge_verify.regress(record_for('repair-stable-priority', STABLE_OK), seed=1)
        self.assertIsNone(outcome['pass'])
        launched.assert_not_called()

    def test_result_links_to_r2_and_unrun_regression_is_pending(self):
        label = challenge_verify.EXTENSION_REGRESSION_CHECK
        record = record_for('repair-atomic-batch', ATOMIC_OK)
        pending = review.recorded_verifications(record)
        self.assertEqual([(r['check'], r['pass']) for r in pending[1]], [(label, None)])
        record['hidden_regression'] = self.regress('repair-atomic-batch', ATOMIC_OK)
        rows = review.recorded_verifications(record)[1]
        self.assertEqual([(r['check'], r['pass']) for r in rows], [(label, True)])
        links = review.requirement_links(record['case'], 1, rows)
        self.assertIn({'id': 'R2', 'check': label, 'pass': True}, links)
        record['hidden_regression']['evaluator_sha256'] = '0' * 64
        self.assertIsNone(review.recorded_verifications(record)[1][0]['pass'])
        record['hidden_regression'].pop('evaluator_sha256')
        self.assertIsNone(review.recorded_verifications(record)[1][0]['pass'])
        other = record_for('repair-atomic-batch', ATOMIC_OK)
        other['case'] = cases()['format-csv-quoting']
        self.assertEqual(review.recorded_verifications(other), {})


class ScoringRuleTests(unittest.TestCase):
    """Validation rules from the scoring review: applicable dimensions, factual partials,
    usefulness cap and decisive exact checks."""

    def setUp(self):
        from test_review_v3 import scoring_fixtures
        self.fixtures = scoring_fixtures()

    def packet(self, key, answer='周三14:00在A室开读书会。', links=()):
        case = self.fixtures[key]
        sample = review.sample_of(dict(status='completed', case=case, turns=[
            dict(prompt=case['turns'][0]['prompt'], answer=answer)]), 'P001-A')
        sample['turns'][0]['requirement_checks'] = list(links)
        sample['sample_sha256'] = review.digest({k: v for k, v in sample.items() if k != 'sample_sha256'})
        return {'version': 3, 'protocol': review.PROTOCOL, 'rubric': review.RUBRIC, 'samples': [sample]}

    def sheet(self, packet, statuses, fact=None, instruction=None, usefulness=None, counts=(0, 0)):
        sample = packet['samples'][0]
        turn = review.blank_turn(sample, 1)
        for row, status in zip(turn['requirements'], statuses):
            row.update(status=status, note='' if status == 'met' else '具体原因说明充分')
        quote = [{'kind': 'answer', 'turn': 1, 'quote': sample['turns'][0]['answer']}]
        for field, score in zip(review.FIELDS, (fact, instruction, usefulness)):
            turn[field].update(score=score, reason='依据说明充分足够', evidence=quote if score else [])
        turn['factuality']['counts'].update(critical=counts[0], minor=counts[1])
        return dict(version=3, packet_sha256=review.digest(packet), reviewer='r', review_type='human', model='',
                    independent=True, samples=[dict(id='P001-A', sample_sha256=sample['sample_sha256'],
                                                    corrections='未观察到纠正', turns=[turn])])

    def validate(self, packet, sheet):
        return review.validate_sheet(sheet, packet, review.digest(packet))

    def test_dimension_without_requirement_must_be_blank(self):
        packet = self.packet('refund-fixture')  # F I I, no usefulness requirement
        self.validate(packet, self.sheet(packet, ['met'] * 3, fact=5, instruction=5))
        with self.assertRaisesRegex(ValueError, '没有usefulness类要求'):
            self.validate(packet, self.sheet(packet, ['met'] * 3, fact=5, instruction=5, usefulness=5))
        packet = self.packet('length-fixture')  # instruction only
        with self.assertRaisesRegex(ValueError, '没有factuality类要求'):
            self.validate(packet, self.sheet(packet, ['met'], fact=5, instruction=5))

    def test_early_combined20_uses_its_frozen_validation_rules(self):
        packet = self.packet('refund-fixture')
        packet['protocol'] = EARLY_PROTOCOL
        self.validate(packet, self.sheet(packet, ['met'] * 3, fact=5, instruction=5))
        with self.assertRaisesRegex(ValueError, '没有usefulness类要求'):
            self.validate(packet, self.sheet(packet, ['met'] * 3, fact=5, instruction=5, usefulness=5))

    def test_factual_partial_caps_at_three_without_forcing_a_critical(self):
        packet = self.packet('brief-fixture')  # F(c) I(c) F(c) U
        self.validate(packet, self.sheet(packet, ['partial', 'met', 'met', 'met'], fact=3, instruction=5,
                                         usefulness=5, counts=(0, 2)))
        self.validate(packet, self.sheet(packet, ['partial', 'met', 'met', 'met'], fact=2, instruction=5,
                                         usefulness=5, counts=(1, 0)))
        with self.assertRaisesRegex(ValueError, '未计入'):
            self.validate(packet, self.sheet(packet, ['partial', 'met', 'met', 'met'], fact=4, instruction=5,
                                             usefulness=5, counts=(0, 1)))
        # A missed critical fact is still at least one critical error.
        with self.assertRaisesRegex(ValueError, '未计入'):
            self.validate(packet, self.sheet(packet, ['missed', 'met', 'met', 'met'], fact=3, instruction=5,
                                             usefulness=5, counts=(0, 2)))
        # Two wrong facts in one bundled requirement are counted as two.
        self.validate(packet, self.sheet(packet, ['missed', 'met', 'met', 'met'], fact=1, instruction=5,
                                         usefulness=5, counts=(2, 0)))

    def test_missed_usefulness_requirement_caps_usefulness(self):
        packet = self.packet('brief-fixture')
        self.validate(packet, self.sheet(packet, ['met', 'met', 'met', 'missed'], fact=5, instruction=5, usefulness=4))
        with self.assertRaisesRegex(ValueError, '最高4分'):
            self.validate(packet, self.sheet(packet, ['met', 'met', 'met', 'partial'], fact=5, instruction=5, usefulness=5))

    def test_critical_error_does_not_remove_the_minor_count_floor(self):
        packet = self.packet('brief-fixture')
        packet['samples'][0]['case']['evaluation']['requirements'][2]['importance'] = 'minor'
        statuses = ['missed', 'met', 'missed', 'met']
        with self.assertRaisesRegex(ValueError, '未计入'):
            self.validate(packet, self.sheet(packet, statuses, fact=2, instruction=5, usefulness=5, counts=(1, 0)))
        self.validate(packet, self.sheet(packet, statuses, fact=2, instruction=5, usefulness=5, counts=(1, 1)))

    def test_invalid_scoring_revisions_are_rejected(self):
        packet = self.packet('length-fixture')
        for invalid in (-1, 0, review.SCORING_REVISION + 1, '1', True, 1.0, None):
            with self.subTest(invalid=invalid), self.assertRaisesRegex(ValueError, '不支持的评分口径版本'):
                packet['protocol'] = {'scoring_revision': invalid}
                self.validate(packet, self.sheet(packet, ['met'], instruction=5))

    def test_failed_decisive_check_only_allows_missed(self):
        link = dict(id='R2', check='整条回复与约定文本一致', **{'pass': False}, decisive=True)
        packet = self.packet('brief-fixture', links=[link])
        for status in ('partial', 'na'):
            with self.subTest(status=status), self.assertRaisesRegex(ValueError, '只能判missed'):
                self.validate(packet, self.sheet(packet, ['met', status, 'met', 'met'], fact=5,
                                                 instruction=3 if status == 'partial' else None, usefulness=5))
        self.validate(packet, self.sheet(packet, ['met', 'missed', 'met', 'met'], fact=5, instruction=2, usefulness=5))
        soft = dict(link); soft.pop('decisive')
        packet = self.packet('brief-fixture', links=[soft])
        self.validate(packet, self.sheet(packet, ['met', 'partial', 'met', 'met'], fact=5, instruction=3, usefulness=5))

    def test_exact_links_are_marked_decisive(self):
        c = cases()['format-csv-quoting']
        rows = [dict(check='整条回复与约定文本一致', **{'pass': False})]
        self.assertEqual(review.requirement_links(c, 1, rows),
                         [dict(id='R1', check='整条回复与约定文本一致', **{'pass': False}, decisive=True)])
        stacked = cases()['guard-stacked-format']
        self.assertNotIn('decisive', review.requirement_links(stacked, 2, [dict(check='恰好两句', **{'pass': False})])[0])


class Combined20TotalTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)

    def historical_catalog(self, revision):
        """Recreate the two case definitions that changed since the early releases."""
        catalog = cases()
        stacked = catalog['guard-stacked-format']
        original = next(c for c in study.load_catalog('v3-guard4') if c['id'] == stacked['id'])
        catalog[stacked['id']] = dict(original, revision=3, auto=stacked['auto'])
        brief = catalog['format-brief-revision']
        time_check = next(rule for rule in brief['turns'][1]['checks'] if rule.get('label') == '给出指定复核时间')
        brief['revision'] = 4
        time_check['fail_unless'] = r'[0-9０-９]\s*[:：]\s*[0-9０-９]|[0-9０-９零〇一二三四五六七八九十两]\s*[点點时時]'
        if revision == 'a7c7451':
            brief['revision'] = 3
            time_check.pop('fail_unless')
            time_check['pattern'] = (r'(?<![0-9０-９])[0０]?[9９]\s*[:：]\s*[3３][0０](?![0-9０-９])|'
                                     r'(?<![0-9０-９])(?:[0０]?[9９]|九)\s*[点點时時]\s*'
                                     r'(?:半|(?:三十|[3３][0０](?![0-9０-９]))\s*分?)')
        return list(catalog.values())

    def records(self, unfinished=(), *, catalog=None):
        out = []
        for n, c in enumerate(catalog if catalog is not None else cases().values(), 1):
            turns = c['turns'][:1] if c['id'] in unfinished else c['turns']
            out.append(dict(job=f'J{n:03}', product='A01', status='failed' if c['id'] in unfinished else 'completed',
                            case=c, case_hash=study.digest(c), initial_files={},
                            turns=[dict(prompt=t['prompt'], answer='作答内容示例文本', checks=[],
                                                                   files={}, artifacts={}) for t in turns]))
        return out

    def plan(self, records):
        return dict(suite='v3-combined20', jobs=[dict(id=r['job'], case=r['case'], case_hash=r['case_hash']) for r in records])

    def score(self, records, usefulness_by_goal, *, amend=None, plan=None, path=None, product='A01'):
        goal_of = {i: g for g, ids in study.COMBINED20_GOALS.items() for i in ids}
        if path is None:
            with patch.object(review, 'recorded_verifications', return_value={}):
                path = review.export(self.folder, [{r['product']: r} for r in records], plan=plan)
        packet = study.load(path/'review.json')
        sheet = study.load(path/'scores-r1.json')
        sheet.update(reviewer='r', review_type='human', independent=True)
        for row, sample in zip(sheet['samples'], packet['samples']):
            row['corrections'] = '未观察到纠正'
            for turn in row['turns']:
                for req in turn.get('requirements', []): req.update(status='met')
                answer = sample['turns'][turn['number'] - 1]['answer']
                quote = [{'kind': 'answer', 'turn': turn['number'], 'quote': answer}]
                for field in review.FIELDS:
                    has = any(r['dimension'] == review.DIMENSION[field] for r in turn.get('requirements', []))
                    score = (usefulness_by_goal[goal_of[sample['case']['id']]] if field == 'usefulness' else 5) if has else None
                    turn[field].update(score=score, reason='逐项核对后的说明文字', evidence=quote if has else [])
                if amend:
                    amend(sample, turn)
        study.save(path/'scores-r1.json', sheet)
        review.validate_sheet(sheet, packet, review.digest(packet))
        with patch.object(study, 'load_catalog', side_effect=AssertionError('report must use the frozen case hashes')):
            return {row['suite']: row for row in review.totals(path.parent, records)
                    if row['export'] == path.name and row['product'] == product}

    def expected(self, records, usefulness_by_goal, unfinished=()):
        goal_of = {i: g for g, ids in study.COMBINED20_GOALS.items() for i in ids}
        per_case = {}
        for record in records:
            c = record['case']; submitted = len(record['turns'])
            dims = {}
            for field, dim in review.DIMENSION.items():
                marks = []
                for number in range(1, len(c['turns']) + 1):
                    if any(r['dimension'] == dim and number in r['active_turns'] for r in c['evaluation']['requirements']):
                        good = usefulness_by_goal[goal_of[c['id']]] if field == 'usefulness' else 5
                        marks.append(good if number <= submitted else review.UNSUBMITTED_SCORE)
                if marks: dims[field] = sum(marks) / len(marks)
            per_case[c['id']] = sum(dims.values()) / len(dims)
        goals = {g: sum(per_case[i] for i in ids) / 4 * 20 for g, ids in study.COMBINED20_GOALS.items()}
        return goals, sum(per_case.values()) / 20 * 20

    def test_goal_and_combined20_rows_weight_cases_equally(self):
        usefulness = dict(zip(study.COMBINED20_GOALS, (5, 4, 3, 2, 1)))
        records = self.records()
        rows = self.score(records, usefulness)
        goals, overall = self.expected(records, usefulness)
        self.assertEqual({'v3-advanced5', 'v3-challenge3', 'v3-guard4', 'v3-extension10'} <= set(rows), True)
        for goal, value in goals.items():
            row = rows[f'{review.COMBINED20}·{goal}']
            self.assertAlmostEqual(row['total'], value, msg=goal)
            self.assertEqual(row['samples'], 4)
        self.assertAlmostEqual(rows[review.COMBINED20]['total'], overall)
        self.assertEqual(rows[review.COMBINED20]['samples'], 20)
        self.assertIn('Combined20·硬格式约束', review.totals_markdown(list(rows.values())))

    def test_unfinished_attempt_is_penalised_not_dropped(self):
        usefulness = dict.fromkeys(study.COMBINED20_GOALS, 5)
        dropped = 'adv-release-evidence-gates'  # three turns, stops after the first
        records = self.records(unfinished=(dropped,))
        rows = self.score(records, usefulness)
        goals, overall = self.expected(records, usefulness, unfinished=(dropped,))
        self.assertLess(overall, 100)
        self.assertAlmostEqual(rows[review.COMBINED20]['total'], overall)
        self.assertEqual((rows[review.COMBINED20]['samples'], rows[review.COMBINED20]['unfinished']), (20, 1))
        self.assertAlmostEqual(rows['Combined20·证据与来源判断']['total'], goals['证据与来源判断'])

    def test_partial_export_has_no_combined20_row(self):
        planned = self.records()
        records = [r for r in planned if r['case']['id'] != 'format-brief-revision']
        rows = self.score(records, dict.fromkeys(study.COMBINED20_GOALS, 5), plan=self.plan(planned))
        packet_path, = self.folder.glob('blind-*/review.json')
        packet = study.load(packet_path)
        self.assertEqual(packet['combined20']['case_hashes'], {r['case']['id']: r['case_hash'] for r in planned})
        self.assertNotIn('format-brief-revision', {sample['case']['id'] for sample in packet['samples']})
        self.assertFalse(any(key.startswith(review.COMBINED20) for key in rows))

    def test_non_combined20_plan_with_all_twenty_ids_has_only_component_totals(self):
        records = self.records()
        plan = dict(self.plan(records), suite='v3-combined11')
        rows = self.score(records, dict.fromkeys(study.COMBINED20_GOALS, 5), plan=plan)
        packet_path, = self.folder.glob('blind-*/review.json')
        packet = study.load(packet_path)
        self.assertEqual(review.scoring_revision(packet), 2)
        self.assertNotIn('combined20', packet)
        self.assertEqual(set(rows), {r['case']['suite'] for r in records})
        self.assertTrue(all(row['total'] == 100 for row in rows.values()))

    def test_historical_case_revision_does_not_complete_combined20(self):
        records = self.records()
        plan = self.plan(records)
        record = records[0]
        original = next(c for c in study.load_catalog('v3-advanced5') if c['id'] == record['case']['id'])
        self.assertNotEqual(original, record['case'])
        record.update(case=original, case_hash=study.digest(original))
        rows = self.score(records, dict.fromkeys(study.COMBINED20_GOALS, 5), plan=plan)
        self.assertIsNone(rows[review.COMBINED20]['total'])
        self.assertIn('题目版本与冻结组合不匹配', rows[review.COMBINED20]['withheld_reason'])
        self.assertFalse(any(key.startswith(review.COMBINED20+'·') for key in rows))

    def test_released_combined20_exports_use_real_frozen_lineups_with_extra_versions(self):
        release_hashes = {
            'a7c7451': '340fa3f70b0b60e0a5040524ca5d909bb6c8a6beed40ed2616270e1845c4813c',
            '9dd991d': 'cf6324bf71296ae3468590599418bf32c2070db8a488e382735843a1a74ce88f',
        }
        for release, expected in release_hashes.items():
            with self.subTest(release=release):
                records = self.records(catalog=self.historical_catalog(release))
                self.assertEqual(review.digest(review.combined20_manifest(self.plan(records), [])), expected)
                versions = {(r['case']['id'], r['case_hash']): r for r in records}
                matched, = review.unversioned_combined20_manifests(versions)
                self.assertEqual(review.digest(matched), expected)
                extra, = self.records(catalog=[cases()['format-brief-revision']])
                records.append(dict(extra, job='J021'))
                with patch.object(review, 'PROTOCOL', EARLY_PROTOCOL), \
                     patch.object(review, 'combined20_manifest', return_value=None):
                    rows = self.score(records, dict.fromkeys(study.COMBINED20_GOALS, 5))
                self.assertEqual(rows[review.COMBINED20]['total'], 100)
                self.assertEqual(rows[review.COMBINED20]['repeats']['format-brief-revision']['attempts'], 1)
                self.assertEqual(sum(key.startswith(review.COMBINED20) for key in rows), 6)

    def test_two_matching_legacy_lineups_are_reported_as_ambiguous(self):
        records = self.records(catalog=self.historical_catalog('a7c7451'))
        other = next(c for c in self.historical_catalog('9dd991d') if c['id'] == 'format-brief-revision')
        records.append(dict(records[-1], job='J021', case=other, case_hash=study.digest(other)))
        with patch.object(review, 'PROTOCOL', EARLY_PROTOCOL), patch.object(review, 'combined20_manifest', return_value=None):
            rows = self.score(records, dict.fromkeys(study.COMBINED20_GOALS, 5))
        self.assertIsNone(rows[review.COMBINED20]['total'])
        self.assertIn('同时匹配多个历史题目组合', rows[review.COMBINED20]['withheld_reason'])

    def test_desktop_and_batch_reexport_historical_plan_without_loading_current_catalog(self):
        source = self.records(catalog=self.historical_catalog('9dd991d'))
        products = ['A01', 'A02']
        for entry in ('desktop', 'batch'):
            with self.subTest(entry=entry):
                folder = self.folder / entry
                path = folder/'plan.json'
                records = [dict(r, job=f'{r["job"]}-{product}', product=product, mode='audit', repeat=1, valid=True,
                                protocol=dict(method='desktop', isolated=True, unexposed=True))
                           for r in source for product in products]
                plan = dict(self.plan(records), products=products, arms=[{'id': p} for p in products])
                study.save(path, plan)
                for r in records:
                    study.save(study.record_path(path, {'id': r['job']}), r)
                with patch.object(study, 'load_catalog', side_effect=ValueError('当前题库无法加载')), \
                     patch.object(review, 'recorded_verifications', return_value={}), redirect_stdout(io.StringIO()):
                    if entry == 'desktop':
                        study.blind(SimpleNamespace(plan=str(path)))
                    else:
                        codexrun.export(folder)
                exported, = (p for p in folder.glob('blind-*') if p.is_dir())
                packet = study.load(exported/'review.json')
                self.assertEqual(packet['combined20']['case_hashes'], {r['case']['id']: r['case_hash'] for r in source})
                for product in products:
                    rows = self.score(records, dict.fromkeys(study.COMBINED20_GOALS, 5), path=exported, product=product)
                    self.assertEqual(rows[review.COMBINED20]['total'], 100)

    def test_case_versions_do_not_share_repeat_counts_or_scores(self):
        records = self.records()
        plan = self.plan(records)
        record = records[0]
        original = next(c for c in study.load_catalog('v3-advanced5') if c['id'] == record['case']['id'])
        records.append(dict(record, job='J021', case=original, case_hash=study.digest(original)))
        rows = self.score(records, dict.fromkeys(study.COMBINED20_GOALS, 5), plan=plan)
        case_id = original['id']
        component = rows[original['suite']]
        self.assertIsNone(component['total'])
        self.assertEqual(component['withheld_reason'], '同一题包含多个版本')
        self.assertTrue(all(dim['mean'] is None for dim in component['dimensions'].values()))
        versions = {key: value for key, value in component['repeats'].items() if key.startswith(case_id + '@')}
        self.assertEqual(len(versions), 2)
        self.assertTrue(all(coverage == {'scored': 1, 'attempts': 1} for coverage in versions.values()))
        self.assertEqual(rows[review.COMBINED20]['repeats'][case_id], {'scored': 1, 'attempts': 1})
        self.assertEqual(rows[review.COMBINED20]['total'], 100)

    def test_known_failure_with_na_withholds_total_even_with_a_scored_repeat(self):
        record = next(r for r in self.records() if r['case']['id'] == 'format-brief-revision')
        turns = [*record['turns'][:1], dict(record['turns'][1], answer='第二轮部分事实可以核对')]
        uncertain = dict(record, job='J021', turns=turns)

        def amend(sample, turn):
            if sample['turns'][turn['number'] - 1]['answer'] != turns[1]['answer']:
                return
            requirements = {r['id']: r for r in turn['requirements']}
            requirements['R1'].update(status='missed', note='首行事实已经确认错误')
            requirements['R3'].update(status='na', note='时间证据无法获得')
            turn['factuality'].update(score=None, reason='事实维度仍缺少核对证据', evidence=[])

        rows = self.score([record, uncertain], dict.fromkeys(study.COMBINED20_GOALS, 5), amend=amend)
        total = rows['v3-extension10']
        self.assertEqual(total['repeats'][record['case']['id']], {'scored': 1, 'attempts': 2})
        self.assertIsNone(total['total'])
        self.assertTrue(all(dim['mean'] is None for dim in total['dimensions'].values()))
        self.assertEqual((total['undetermined'], total['unscored']), (1, 0))
        self.assertEqual(total['withheld_reason'], '同轮同维度并存不可判定与已知未满足项')
        table = review.totals_markdown([total])
        self.assertIn('暂缓原因', table)
        self.assertIn(total['withheld_reason'], table)

    def test_all_na_attempt_is_counted_as_undetermined_not_unscored(self):
        record = next(r for r in self.records() if r['case']['id'] == 'format-tsv-revision')

        def amend(sample, turn):
            for requirement in turn['requirements']:
                requirement.update(status='na', note='完整答复文本不可获得')
            for field in review.FIELDS:
                turn[field].update(score=None, reason='没有充分证据判断该要求', evidence=[])

        rows = self.score([record], dict.fromkeys(study.COMBINED20_GOALS, 5), amend=amend)
        total = rows['v3-extension10']
        self.assertIsNone(total['total'])
        self.assertEqual((total['undetermined'], total['unscored']), (4, 0))
        self.assertEqual(total['withheld_reason'], '无有效评分')

    def test_revision_one_retains_original_na_totals_and_missing_grade_count(self):
        records = self.records(catalog=self.historical_catalog('9dd991d'))

        def amend(sample, turn, status):
            if status is None and sample['case']['id'] == 'format-tsv-revision':
                for req in turn['requirements']:
                    req.update(status='na', note='完整答复文本无法核对')
                for field in review.FIELDS:
                    turn[field].update(score=None, evidence=[])
            elif status and sample['case']['id'] == 'format-brief-revision' and turn['number'] == 2:
                requirements = {r['id']: r for r in turn['requirements']}
                requirements['R1'].update(status=status, note='首行事实有已知错误')
                requirements['R3'].update(status='na', note='时间证据无法核对')
                turn['factuality'].update(score=None, evidence=[])

        for status in ('missed', 'partial', None):
            with self.subTest(status=status), patch.object(review, 'PROTOCOL', EARLY_PROTOCOL), \
                 patch.object(review, 'combined20_manifest', return_value=None):
                rows = self.score(records, dict.fromkeys(study.COMBINED20_GOALS, 5),
                                  amend=lambda sample, turn: amend(sample, turn, status))
                expected = (None, 1, 0) if status is None else (100, 0, 1)
                for suite in ('v3-extension10', 'Combined20·硬格式约束', review.COMBINED20):
                    total = rows[suite]
                    self.assertEqual((total['total'], total['unscored'], total['undetermined']), expected)

    def test_stacked_format_reminders_can_lose_factuality_points(self):
        record = next(r for r in self.records() if r['case']['id'] == 'guard-stacked-format')
        for turn in record['turns'][1:]:
            turn['answer'] = '冬季读书周即将开始。共有39人参加。'
        record['turns'][2]['answer'] += '负责人确定后另行通知。'

        def amend(sample, turn):
            if turn['number'] < 2:
                return
            criterion = next(r for r in turn['requirements'] if r['dimension'] == 'factuality')
            criterion.update(status='missed', note='材料没有说明何时开始')
            turn['factuality']['counts']['minor'] = 1
            turn['factuality'].update(score=4, reason='原文增添了未经证实的开始时间')

        rows = self.score([record], dict.fromkeys(study.COMBINED20_GOALS, 5), amend=amend)
        self.assertAlmostEqual(rows['v3-guard4']['total'], ((5 + 4 + 4) / 3 + 5 + 5) / 3 * 20)

if __name__ == '__main__':
    unittest.main()
