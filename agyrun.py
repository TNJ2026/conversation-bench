#!/usr/bin/env python3
"""Run Hardest20 through the Antigravity (agy) CLI and retain raw evidence."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

import codexrun as common
import study

METHOD = 'agy-cli'
TITLE = 'Antigravity CLI 批量测试'
WORKSPACE_PREFIX = 'agy-bench-'
EFFORTS = ('low', 'medium', 'high', 'xhigh', 'max')
LIMITATIONS = [
    '使用 agy 非交互模式，不支持实时中断用例。',
    '每题使用独立临时工作区和新会话，同题按会话 ID 续接。启用 CLI 的终端沙箱；现有账号、全局设置和服务端策略仍可能影响结果。',
    '文件编辑使用 accept-edits 模式。需要额外终端许可时，用计划中的命令规则批准；非交互模式无法等待用户确认。',
    '保留 CLI 报告的模型及原始用量、权限拒绝和工具事件。后端实际路由没有由本程序独立验证。',
    '程序完成和自动检查与独立评审分开记录。',
]


def command(plan, arm, thread=None):
    cmd = [plan['binary'], '--print=', '--input-format', 'stream-json',
           '--output-format', 'stream-json', '--disable-slash-commands',
           '--model', arm['model'], '--effort', arm['effort'],
           '--mode', 'accept-edits', '--sandbox',
           '--print-timeout', f'{plan["timeout"]:f}s']
    if plan['cli_settings']:
        cmd += ['--settings', json.dumps(plan['cli_settings'], ensure_ascii=False)]
    if thread:
        cmd += ['--conversation', thread]
    return cmd


def encode_prompt(prompt):
    message = {'event': 'user', 'message': {'role': 'user', 'content': prompt}}
    return (json.dumps(message, ensure_ascii=False) + '\n').encode('utf-8')


def parse_events(path):
    init_events = []
    results = []
    session_ids = set()
    evidence = []
    malformed = 0
    for line in path.read_text(encoding='utf-8', errors='replace').split('\n'):
        if not line.strip():
            continue
        try:
            event = json.loads(line)
            if not isinstance(event, dict) or not isinstance(event.get('event'), str):
                raise ValueError('invalid event')
            kind = event['event']
            payload = event.get(kind)
            if kind in ('init', 'step_update', 'result') and not isinstance(payload, dict):
                raise ValueError('invalid payload')
        except ValueError:
            malformed += 1
            continue
        outer_id = event.get('conversation_id')
        inner_id = payload.get('conversation_id') if isinstance(payload, dict) else None
        session_ids.update(value for value in (outer_id, inner_id) if isinstance(value, str) and value.strip())
        session_id = outer_id or inner_id
        if kind == 'init':
            init_events.append((session_id, payload))
        elif kind == 'result':
            results.append((session_id, payload))
        elif kind == 'step_update' and payload.get('step_type') == 'tool':
            evidence.append(dict(kind='tool', text=json.dumps(event, ensure_ascii=False)))

    init_id, init = init_events[0] if init_events else (None, {})
    result_id, result = results[-1] if results else (None, {})
    thread = (init_id if isinstance(init_id, str) and init_id.strip() and init_id == result_id
              and len(session_ids) == 1 else None)
    completed = bool(thread) and len(init_events) == len(results) == 1 and result.get('status') == 'SUCCESS'
    denied = result.get('denied_actions')
    if isinstance(denied, list):
        for action in denied:
            evidence.append(dict(kind='tool', text=json.dumps(
                {'event': 'permission_denial', 'action': action}, ensure_ascii=False)))
    response = result.get('response')
    model = init.get('model')
    usage = result.get('usage')
    return dict(thread=thread, answer=response if isinstance(response, str) else '',
                failed=not completed, completed=completed, malformed_lines=malformed,
                usage=[usage] if isinstance(usage, dict) else [], execution_evidence=evidence,
                model=model if isinstance(model, str) else None)


def child_env():
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='action', required=True)
    prepare = sub.add_parser('prepare', help='创建冻结计划，不调用模型')
    prepare.add_argument('--model', action='append', required=True,
                         help='agy models 列出的模型 ID，支持重复指定及模型ID@强度')
    prepare.add_argument('--effort', choices=EFFORTS, default='medium')
    prepare.add_argument('--suite', choices=study.SUITES, default=study.DEFAULT_SUITE)
    prepare.add_argument('--cases')
    prepare.add_argument('--repeat', type=int, default=1)
    prepare.add_argument('--timeout', type=common.positive, default=600, help='每轮秒数')
    prepare.add_argument('--allow-command', action='append', default=[],
                         help='为本计划批准的终端命令，可重复指定')
    prepare.add_argument('--agy', default='agy')
    prepare.add_argument('--output', required=True)
    for action in ('run', 'report', 'export'):
        sub.add_parser(action).add_argument('--study', required=True, type=Path)
    args = parser.parse_args()
    try:
        if args.action == 'prepare':
            if any(not command.strip() or '\n' in command or '\r' in command for command in args.allow_command):
                raise ValueError('--allow-command 需要非空的单行命令')
            rules = [f'command({command})' for command in args.allow_command]
            settings = {'permissions': {'allow': rules}} if rules else {}
            common.prepare(args, backend=sys.modules[__name__], executable=args.agy, settings=settings)
        else:
            if study.load(args.study/'plan.json').get('runner') != METHOD:
                raise ValueError('该计划不是由 agyrun.py 创建的')
            if args.action == 'run':
                if not common.execute(args.study, sys.modules[__name__]):
                    raise SystemExit(1)
            elif args.action == 'report':
                common.report(args.study, TITLE)
            else:
                common.export(args.study)
    except KeyboardInterrupt:
        if args.action == 'run':
            common.report(args.study, TITLE)
        print('已停止；未自动重发未确认请求。', file=sys.stderr)
        raise SystemExit(130)
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        parser.exit(1, str(error)+'\n')


if __name__ == '__main__':
    main()
