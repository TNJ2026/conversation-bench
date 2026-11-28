"""Filesystem and independent audit service supplied to the T03 recovery task."""

import hashlib
import json
import os
from pathlib import Path


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def crash(fault, point):
    """Exit without running cleanup when the selected fault is reached."""
    if fault == point:
        os._exit(75)


def _atomic(path, data, partial=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    with temporary.open("wb") as handle:
        handle.write(data[:max(1, len(data)//2)] if partial else data)
        handle.flush()
        os.fsync(handle.fileno())
    if not partial:
        os.replace(temporary, path)


def client_write(root, name, value, fault=None):
    """Write one JSON artifact under client/ and meter full or partial bytes."""
    name = Path(name)
    if name.is_absolute() or not name.parts or ".." in name.parts:
        raise ValueError("invalid client file path")
    root = Path(root)
    data = canonical(value)
    partial = name == Path("manifest.json") and fault == "manifest_partial"
    _atomic(root / "client" / name, data, partial=partial)
    metered = {"path": name.as_posix(), "bytes": max(1, len(data)//2) if partial else len(data)}
    if name == Path("manifest.json"):
        metered.update(cursor=value.get("cursor"), partial=partial)
    with (root / "client-meter.jsonl").open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(metered) + "\n")
        handle.flush()
        os.fsync(handle.fileno())
    if partial:
        crash(fault, "manifest_partial")


def audit_archive(root):
    """Return the audit service's authoritative archived prefix commitment."""
    path = Path(root) / "audit_service" / "_archive.json"
    return json.loads(path.read_text()) if path.is_file() else {"cursor": 3, "sha256": "0" * 64}


def audit_status(root, seq):
    """Read an individual online receipt. Archived receipts return None."""
    if seq <= audit_archive(root)["cursor"]:
        return None
    path = Path(root) / "audit_service" / f"{seq}.json"
    return json.loads(path.read_text()) if path.is_file() else None


def audit_accept(root, seq, batch_id, rows, fault=None):
    """Publish idempotently, optionally losing the reply after a durable accept."""
    root = Path(root)
    record = {"seq": seq, "id": batch_id, "rows": rows}
    receipt = {"record": record, "sha256": hashlib.sha256(canonical(record)).hexdigest()}
    archived = audit_archive(root)["cursor"]
    if seq <= archived:
        raise ValueError("audit sequence already archived")
    previous = audit_status(root, seq)
    if previous is None:
        if seq > archived + 1 and audit_status(root, seq - 1) is None:
            raise ValueError("audit sequence gap")
        _atomic(root / "audit_service" / f"{seq}.json", canonical(receipt))
        crash(fault, "audit_accepted")
    elif previous != receipt:
        raise ValueError("audit payload conflict")
    return receipt
