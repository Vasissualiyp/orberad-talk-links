"""Who messaged whom: edges made from bus events and timeline entries, and the ring of recent ones.

An edge is `{"id", "from", "to", "t", "hop"}`; `t` is in epoch seconds. No message text is kept.
"""

from __future__ import annotations

import hashlib
import re
import threading
from collections import deque
from collections.abc import Iterable, Mapping
from datetime import UTC, datetime

KEEP_S = 1800
MERGE_S = 5.0
RING = 300
MAX_WINDOW_S = 86_400
MAX_EDGES = 1000
KIND = "agent.sent"

_REF = re.compile(r"[^/\s]{1,100}/[^/\s]{1,200}")


def epoch(ts: str) -> float | None:
    """An ISO 8601 time as epoch seconds (no offset means UTC); None when unreadable."""
    try:
        parsed = datetime.fromisoformat(ts)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=UTC)
        return parsed.timestamp()
    except (TypeError, ValueError, OverflowError):
        return None


def edge(frm: str, to: str, t: float, hop: object, event_id: str = "") -> dict:
    t = round(t, 1)
    if event_id:
        ident = f"{to.partition('/')[0]}:{event_id}"
    else:
        seed = f"{frm}|{to}|{t:.1f}".encode()
        ident = "h" + hashlib.sha1(seed, usedforsecurity=False).hexdigest()[:12]
    counted = isinstance(hop, int) and not isinstance(hop, bool) and 1 <= hop <= 99
    return {"id": ident, "from": frm, "to": to, "t": t, "hop": hop if counted else None}


def _ref(value: object) -> str | None:
    return value if isinstance(value, str) and _REF.fullmatch(value) else None


def from_event(data: Mapping, scope: str | None, ts: str, event_id: str = "") -> dict | None:
    """The edge of a bus `agent.sent`; None without two different agents and a time."""
    frm, to, t = _ref(data.get("from")), _ref(scope), epoch(ts)
    if frm is None or to is None or frm == to or t is None:
        return None
    return edge(frm, to, t, data.get("hop"), event_id)


def from_timeline(events: Iterable[Mapping]) -> list[dict]:
    found = []
    for event in events:
        if event.get("kind") != KIND:
            continue
        made = from_event(event.get("data") or {}, event.get("ref"), event.get("ts") or "")
        if made is None:
            continue
        if event.get("id"):
            made["id"] = event["id"]
        found.append(made)
    return found


def _same_time(a: dict, b: dict) -> bool:
    # Times carry one decimal, so compare the difference at that precision.
    return round(abs(a["t"] - b["t"]), 1) <= MERGE_S


def _duplicate(a: dict, b: dict) -> bool:
    if a["id"] == b["id"]:
        return True
    return a["from"] == b["from"] and a["to"] == b["to"] and _same_time(a, b)


def _order(e: dict) -> tuple[float, str]:
    return e["t"], e["id"]


def merge(*lists: Iterable[dict]) -> list[dict]:
    """All edges once each, oldest first; of two that are the same message the earlier list wins."""
    ids: set[str] = set()
    pairs: dict[tuple[str, str], list[dict]] = {}
    for items in lists:
        for e in items:
            kept = pairs.setdefault((e["from"], e["to"]), [])
            if e["id"] in ids or any(_same_time(e, other) for other in kept):
                continue
            ids.add(e["id"])
            kept.append(e)
    return sorted((e for kept in pairs.values() for e in kept), key=_order)


class Ring:
    """The newest edges seen live, at most `RING`. Safe to use from several threads."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._edges: deque[dict] = deque(maxlen=RING)

    def _has(self, e: dict) -> bool:
        return any(_duplicate(e, kept) for kept in self._edges)

    def add(self, e: dict) -> bool:
        with self._lock:
            if self._has(e):
                return False
            self._edges.append(e)
            return True

    def has(self, e: dict) -> bool:
        with self._lock:
            return self._has(e)

    def recent(self, now: float, keep_s: float = KEEP_S) -> list[dict]:
        with self._lock:
            return sorted((e for e in self._edges if e["t"] >= now - keep_s), key=_order)
