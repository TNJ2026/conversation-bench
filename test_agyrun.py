import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import agyrun


class AgyEventsTest(unittest.TestCase):
    def parse(self, *events):
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'events.jsonl'
            path.write_text('\n'.join(e if isinstance(e, str) else json.dumps(e, ensure_ascii=False)
                                      for e in events), encoding='utf-8')
            return agyrun.parse_events(path)

    def test_prompt_round_trips_as_one_stream_message(self):
        prompt = '第一行\n第二行\n'
        encoded = agyrun.encode_prompt(prompt)
        self.assertEqual(encoded.count(b'\n'), 1)
        self.assertEqual(json.loads(encoded), {'event': 'user', 'message': {'role': 'user', 'content': prompt}})

    def test_final_response_identity_usage_and_permission_evidence(self):
        usage = {'input_tokens': 10, 'output_tokens': 4}
        tool = {'event': 'step_update', 'step_update': {'conversation_id': 'session',
                'step_type': 'tool', 'state': 'ERROR', 'tool_name': 'run_command'}}
        info = {'event': 'result', 'result': {'conversation_id': 'session', 'status': 'SUCCESS',
                'response': '实际答复\n', 'usage': usage, 'denied_actions': [{'action': 'command'}]}}
        parsed = self.parse({'event': 'init', 'conversation_id': 'session',
                             'init': {'model': 'gemini-4-neon-medium'}}, tool, info)
        self.assertTrue(parsed['completed'])
        self.assertEqual(parsed['thread'], 'session')
        self.assertEqual(parsed['answer'], '实际答复\n')
        self.assertEqual(parsed['model'], 'gemini-4-neon-medium')
        self.assertEqual(parsed['usage'], [usage])
        self.assertEqual([json.loads(row['text'])['event'] for row in parsed['execution_evidence']],
                         ['step_update', 'permission_denial'])

    def test_conflicting_sessions_and_missing_results_are_incomplete(self):
        start = {'event': 'init', 'conversation_id': 'first', 'init': {}}
        result = {'event': 'result', 'conversation_id': 'first',
                  'result': {'conversation_id': 'second', 'status': 'SUCCESS', 'response': '不应采纳'}}
        self.assertTrue(self.parse(start)['failed'])
        parsed = self.parse(start, result)
        self.assertTrue(parsed['failed'])
        self.assertIsNone(parsed['thread'])

    def test_invalid_stream_lines_are_counted(self):
        parsed = self.parse('bad JSON', {'event': 'step_update', 'step_update': None})
        self.assertEqual(parsed['malformed_lines'], 2)
        self.assertFalse(parsed['completed'])


if __name__ == '__main__':
    unittest.main()
