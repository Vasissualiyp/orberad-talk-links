"""The plugin at run time: listens to the bus, polls the timeline and answers the route."""

from __future__ import annotations

import dataclasses
import math
from typing import Any

from agentctl_core.kernel.clock import iso
from agentctl_core.kernel.types import Event

from actl_talk_links import edges

NAME = "talk-links"
EVENT = "talk-links.edge"
POLL_LIMIT = 200
# A first or long-delayed poll looks back this far, the age up to which a message is still animated.
FIRST_POLL_S = 120
ERROR_LOG_S = 60
MAX_EPOCH = 1e11
FRAME = ("id", "from", "to", "t", "hop", "now")


class Live:
    def __init__(self, api: Any) -> None:
        self.bus = api.bus
        self.log = api.log
        self.clock = api.clock
        self.ring = edges.Ring()
        self.backend: Any = None
        self.last_poll: float | None = None
        self._error_logged: float | None = None

    def now(self) -> float:
        # The backend's clock stamps the events (the fixture's is not the system's).
        return self.backend.now() if self.backend is not None else self.clock.now()

    def on_ready(self, booted: Any) -> None:
        self.backend = booted.services.get("core.backend", ">=1,<2")
        self.bus.subscribe("agent.sent", self.on_sent, name=NAME)

    def on_sent(self, event: Event) -> None:
        made = edges.from_event(event.data, event.scope, event.ts, event.id)
        if made is not None and self.ring.add(made):
            self.publish(made)

    def publish(self, e: dict) -> None:
        self.bus.publish(Event(EVENT, {**e, "now": self.now()}, origin=f"plugin:{NAME}"))

    def project(self, event: Event) -> dict | None:
        # Only the fields of an edge reach a browser, whatever else the event carries.
        if not {"from", "to", "t"} <= event.data.keys():
            return None
        return {key: event.data[key] for key in FRAME if key in event.data}

    def timeline(self, start: float, end: float, limit: int) -> tuple[list[dict], Any]:
        """The edges of a window and the page they came from; ([], None) when it cannot be read."""
        if self.backend is None:
            return [], None
        try:
            page = self.backend.timeline(None, iso(start), iso(end), [edges.KIND], limit)
        except Exception as error:
            self._warn(error)
            return [], None
        return edges.from_timeline(dataclasses.asdict(event) for event in page.events), page

    def _warn(self, error: Exception) -> None:
        moment = self.clock.monotonic()
        if self._error_logged is None or moment - self._error_logged >= ERROR_LOG_S:
            self._error_logged = moment
            self.log.warning("cannot read the timeline: %s: %s", type(error).__name__, error)

    def poll(self, stop: Any) -> None:
        """One pass of the worker: publish what reached the timeline and not the bus."""
        now = self.now()
        since = now - FIRST_POLL_S if self.last_poll is None else self.last_poll - edges.MERGE_S
        since = max(since, now - edges.KEEP_S)
        found, page = self.timeline(since, now, POLL_LIMIT)
        if page is None or stop.is_set():
            return
        for made in found:
            if self.ring.add(made):
                self.publish(made)
        # A full page holds only the oldest events: go on from the last one next time.
        cut = edges.epoch(page.events[-1].ts) if page.more and page.events else None
        self.last_poll = now if cut is None else cut + edges.MERGE_S

    def answer(self, start: float, end: float) -> dict:
        now = self.now()
        found, page = self.timeline(start, end, edges.MAX_EDGES)
        # `t` is rounded to 0.1 s, so an edge may sit just outside the window it happened in.
        within = [
            e
            for e in edges.merge(self.ring.recent(now, now - start + 1), found)
            if start - 0.05 <= e["t"] <= end + 0.05
        ]
        return {
            "v": 1,
            "now": now,
            "keep_s": edges.KEEP_S,
            "edges": within[-edges.MAX_EDGES :],
            "truncated": bool(page and page.more) or len(within) > edges.MAX_EDGES,
            "stale": list(getattr(page, "stale", ())),
        }


LIVE: Live | None = None


def _seconds(req: Any, name: str, default: float) -> float:
    from agentctl_core.web.http import HttpError

    text = req.arg(name)
    if text is None:
        return default
    try:
        value = float(text)
    except ValueError:
        value = math.nan
    if not 0 <= value <= MAX_EPOCH:
        raise HttpError(400, "bad_request", f"{name} must be a time in epoch seconds")
    return value


def route(req: Any) -> dict:
    """GET /api/x/talk-links/edges?start=&end="""
    from agentctl_core.web.http import HttpError

    end = _seconds(req, "end", LIVE.now())
    start = _seconds(req, "start", end - edges.KEEP_S)
    if start > end:
        raise HttpError(400, "bad_request", "start must not be after end")
    if end - start > edges.MAX_WINDOW_S:
        raise HttpError(400, "bad_request", "the window may be at most 24 hours")
    return LIVE.answer(start, end)
