#!/usr/bin/env python3
"""Batch Kiro CLI conversations; explicit model arms, raw evidence, no automatic grading.

Reuses the plan, workspace, snapshot, check, report and export logic of codexrun.py and only
replaces how the CLI is invoked and how its stream-json events are read."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys

import codexrun
import study

METHOD = 'kiro-cli'
TITLE = 'Kiro CLI 批量测试'
WORKSPACE_PREFIX = 'kiro-bench-'
TRUSTED_TOOLS = 'read,write,shell'
LIMITATIONS = [
    'CLI测试，不代表桌面UI体验；中断用例不支持。',
    '独立新会话和临时工作区属于逻辑分离，不是保密读取隔离；已信任shell工具，没有文件系统沙箱，不禁止读取或写入其他路径。',
    '保留当前账号认证和 ~/.kiro 下的全局 steering、MCP 配置；它们与服务端策略仍可能影响结果。',
    '请求模型名和推理强度已记录；CLI事件未确认实际后端模型时不宣称已独立核实。',
    '程序完成及静态检查不等于任务成功；语义评分需独立评审。',
]


def prepare(args):
    arms = codexrun.arm_specs(args.model, args.effort)
    catalog = study.load_catalog(args.suite, codexrun.ROOT)
    requested = args.cases.split(',') if args.cases else None
    if requested and (len(set(requested)) != len(requested) or set(requested)-{c['id'] for c in catalog}):
        raise ValueError('案例ID重复或不在所选套件内')
    cases = [c for c in catalog if requested is None or c['id'] in requested]
    if args.repeat < 1: raise ValueError('repeat必须为正整数')
    destination = Path(args.output).expanduser().resolve()
    binary = shutil.which(args.kiro)
    if not binary: raise ValueError('找不到Kiro CLI：'+args.kiro)
    version = subprocess.run([binary, '--version'], capture_output=True, text=True, check=True, timeout=15).stdout.strip()
    jobs = []
    for repeat in range(1, args.repeat+1):
        for index, case in enumerate(cases):
            for arm in study.product_order(arms, index, repeat):
                jobs.append(dict(id=f'J{len(jobs)+1:04}', arm=arm, case=case, case_hash=study.digest(case), repeat=repeat))
    plan = dict(version=1, runner=METHOD, created=study.stamp(), suite=args.suite,
                binary=str(Path(binary).resolve()), cli_version=version, timeout=args.timeout,
                arms=arms, jobs=jobs, limitations=LIMITATIONS)
    destination.mkdir(parents=True, exist_ok=False)
    study.save(destination/'plan.json', plan)
    study.save(destination/'plan-binding.json', {'sha256': study.digest(plan)})
    print(f'已准备 {len(cases)} 例 × {len(arms)} 组 × {args.repeat} 轮 = {len(jobs)} 次会话；尚未调用模型。')
    print(destination/'plan.json')


def command(plan, arm, thread=None):
    """The prompt is sent on stdin. Later turns resume the same session."""
    cmd = [plan['binary'], 'chat', '--no-interactive', '--output-format', 'stream-json', '--trust-workspace',
           '--model', arm['model'], '--effort', arm['effort'], '--trust-tools=' + TRUSTED_TOOLS]
    return cmd + ['--resume-id', thread] if thread else cmd


def parse_events(path):
    events = []; malformed = 0
    for line in path.read_text(encoding='utf-8', errors='replace').splitlines():
        if not line.strip(): continue
        try:
            event = json.loads(line)
            if not isinstance(event, dict) or not isinstance(event.get('data'), dict): raise ValueError('bad event')
            events.append(event)
        except ValueError: malformed += 1
    sessions = [e['data']['sessionId'] for e in events if isinstance(e['data'].get('sessionId'), str)]
    finished = [e['data'] for e in events if e.get('type') == 'runFinished']
    final = finished[-1] if finished else {}
    answer = final.get('finalText') or ''
    if final.get('finalTextTruncated'): answer = ''  # a truncated answer is not reliable evidence
    updates = [e['data'].get('update') or {} for e in events if e.get('type') == 'sessionUpdate']
    usage = [m for e in events if e.get('type') == 'metadata' for m in [e['data'].get('meteringUsage')] if m]
    evidence = [dict(kind='tool', text=json.dumps(u, ensure_ascii=False)) for u in updates
                if u.get('sessionUpdate') in ('tool_call', 'tool_call_update') and u.get('status') != 'in_progress']
    return dict(thread=sessions[-1] if sessions else None, answer=answer,
                failed=bool(finished) and final.get('status') != 'success' or not finished,
                completed=final.get('status') == 'success' and final.get('stopReason') == 'end_turn',
                malformed_lines=malformed, usage=usage, execution_evidence=evidence)


def child_env():
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='action', required=True)
    p = sub.add_parser('prepare', help='创建冻结计划，不调用模型')
    p.add_argument('--model', action='append', required=True, help='可重复；模型ID或模型ID@推理强度')
    p.add_argument('--effort', default='high', choices=['low', 'medium', 'high', 'xhigh', 'max'])
    p.add_argument('--suite', default=study.DEFAULT_SUITE, choices=study.SUITES)
    p.add_argument('--cases'); p.add_argument('--repeat', type=int, default=1)
    p.add_argument('--timeout', type=codexrun.positive, default=600, help='每轮秒数')
    p.add_argument('--kiro', default='kiro-cli'); p.add_argument('--output', required=True)
    for name in ('run', 'report', 'export'):
        sub.add_parser(name).add_argument('--study', required=True)
    args = parser.parse_args()
    try:
        if args.action == 'prepare': prepare(args)
        elif args.action == 'run':
            if not codexrun.execute(args.study, sys.modules[__name__]): raise SystemExit(1)
        elif args.action == 'report': codexrun.report(args.study, TITLE)
        else: codexrun.export(args.study)
    except KeyboardInterrupt:
        codexrun.report(args.study, TITLE); print('已停止；未自动重发未确认请求。', file=sys.stderr); raise SystemExit(130)
    except (ValueError, OSError, subprocess.SubprocessError) as error: parser.exit(1, str(error)+'\n')


if __name__ == '__main__':
    main()
