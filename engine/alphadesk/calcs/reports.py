"""Pure deterministic helpers for the Phase 5 report engine (report_v1.0)."""

from __future__ import annotations

import hashlib
import json
from typing import Any, Iterable


def _indian_group(int_part: str) -> str:
    if len(int_part) <= 3:
        return int_part
    head, tail = int_part[:-3], int_part[-3:]
    parts: list[str] = []
    while len(head) > 2:
        parts.insert(0, head[-2:])
        head = head[:-2]
    if head:
        parts.insert(0, head)
    return ",".join(parts + [tail])


def fmt_num(value: float | int | None, digits: int = 2) -> str:
    """Format a number with Indian digit grouping (12,34,567.89)."""
    if value is None:
        return "—"
    try:
        num = float(value)
    except (TypeError, ValueError):
        return "—"
    if num != num:  # NaN
        return "—"
    sign = "-" if num < 0 else ""
    body = f"{abs(num):.{digits}f}"
    int_part, _, dec_part = body.partition(".")
    out = _indian_group(int_part)
    if digits > 0:
        out = f"{out}.{dec_part}"
    return f"{sign}{out}"


def fmt_signed_num(value: float | int | None, digits: int = 2) -> str:
    if value is None:
        return "—"
    num = float(value)
    if num != num:
        return "—"
    prefix = "+" if num > 0 else ""
    return f"{prefix}{fmt_num(num, digits)}"


def fmt_pct(value: float | None, digits: int = 2, signed: bool = True) -> str:
    if value is None:
        return "—"
    try:
        num = float(value)
    except (TypeError, ValueError):
        return "—"
    if num != num:
        return "—"
    prefix = "+" if signed and num > 0 else ""
    return f"{prefix}{num:.{digits}f}%"


def fmt_cr(value: float | None, digits: int = 1, signed: bool = False) -> str:
    if value is None:
        return "—"
    try:
        num = float(value)
    except (TypeError, ValueError):
        return "—"
    if num != num:
        return "—"
    sign = "+" if (signed and num > 0) else ("-" if num < 0 else "")
    return f"{sign}₹{fmt_num(abs(num), digits)} Cr"


def compute_streak(values: Iterable[float]) -> tuple[int, int]:
    """Return (length, direction) of the streak ending at the last value (+1 / -1 / 0)."""
    seq = [float(v) for v in values if v is not None and float(v) == float(v)]
    if not seq:
        return (0, 0)
    last = seq[-1]
    if last == 0:
        return (1, 0)
    sign = 1 if last > 0 else -1
    length = 0
    for val in reversed(seq):
        if (val > 0 and sign > 0) or (val < 0 and sign < 0):
            length += 1
        else:
            break
    return (length, sign)


def canonical_json(payload: Any) -> str:
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)


def content_hash(payload: Any) -> str:
    return hashlib.sha256(canonical_json(payload).encode("utf-8")).hexdigest()


def count_words(value: Any) -> int:
    """Recursively count words across strings contained in the report sections."""
    if isinstance(value, str):
        return len(value.split())
    if isinstance(value, dict):
        return sum(count_words(v) for v in value.values())
    if isinstance(value, (list, tuple)):
        return sum(count_words(v) for v in value)
    return 0
