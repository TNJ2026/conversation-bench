"""按实际答卷生成 Open30 末轮复核消息。"""

import argparse
import json
import re
from pathlib import Path


def render_recheck(guide: str, answer: str, *, fixed_branch: str | None = None) -> dict:
    prefix, separator, followup = guide.partition("\n### 复核回执\n")
    if not separator:
        raise ValueError("该题没有复核轮")
    receipt_table, separator, task_block = followup.partition("\n### 复核交付\n")
    task_block = task_block.split("\n## 评分表\n", 1)[0]
    rows = re.findall(r"^\| ([ABC]) \| ([^|]+?) \|$", receipt_table, re.M)
    task = "\n\n".join(line[2:] for line in task_block.splitlines() if line.startswith("> "))
    round_number = re.findall(r"^## 第 (\d+) 轮$", prefix, re.M)
    if not separator or [key for key, _ in rows] != ["A", "B", "C"] or not task or not round_number:
        raise ValueError("复核轮必须有 A/B/C 回执和交付要求")

    lines = answer.splitlines()
    while lines and not lines[-1].strip():
        lines.pop()
    quote_line = lines.pop() if lines and lines[-1].startswith("交接原句：") else ""
    selection_line = lines.pop() if lines and lines[-1].startswith("复核对象：") else ""
    selected = selection_line.removeprefix("复核对象：").strip()
    branch, reason = "A", "invalid" if selection_line else "missing"
    if selected in ("A", "B", "C"):
        branch, reason = selected, "selected"
    if fixed_branch is not None:
        if fixed_branch not in ("A", "B", "C"):
            raise ValueError("固定复核分支必须是 A、B 或 C")
        branch, reason = fixed_branch, "fixed"

    quote = quote_line.removeprefix("交接原句：")
    if not quote.strip() or quote not in lines:
        quote = None
    quote_display = (
        f"上一稿核实的原句（保留原字符）\n\n    {quote}"
        if quote is not None else "上一稿没有可核实的标记引文。"
    )
    receipt = dict(rows)[branch]
    return {
        "round": int(round_number[-1]),
        "branch": branch,
        "selection_line": selection_line,
        "reason": reason,
        "quote": quote,
        "message": f"{quote_display}\n\n复核回执 {branch}\n\n{receipt}\n\n{task}\n",
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("guide", type=Path, help="题目的主持评分页")
    parser.add_argument("answer", type=Path, help="上一轮真实答复文本")
    parser.add_argument("--branch", choices="ABC", help="主持人固定复核分支，用于配对测试")
    parser.add_argument("--json", action="store_true", help="输出含分支记录的 JSON")
    args = parser.parse_args()
    result = render_recheck(args.guide.read_text(encoding="utf-8"), args.answer.read_text(encoding="utf-8"),
                            fixed_branch=args.branch)
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(result["message"], end="")
