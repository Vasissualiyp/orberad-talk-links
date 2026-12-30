"""The running part: with fakes for the bus and backend, then inside a served base."""

from __future__ import annotations

import json
import logging
import threading
import time
from types import SimpleNamespace

import pytest
from agentctl_core.kernel.clock import FakeClock, iso
from agentctl_core.kernel.types import Event
from agentctl_core.model.history import Page, TimelineEvent
from agentctl_core.testing import web
from agentctl_core.web import fixture
from agentctl_core.web.http import HttpError
from agentctl_core.web.routes.contrib import ApiRoutes
from agentctl_core.web.sse.hub import Hub

from actl_talk_links import contributor, live

A, B = "box1/claude-a", "box1/codex-b"
NOW = 1_900_000_000.0


class Bus:
    def __init__(self):
        self.published = []
        self.subscribed = {}

    def publish(self, event):
        self.published.append(event)

    def subscribe(self, pattern, fn, *, name=""):
        self.subscribed[pattern] = fn


class Backend:
    def __init__(self):
        self.page = Page(())
        self.error = None
        self.calls = []

    def now(self):
        return NOW

    def timeline(self, scope, start, end, kinds, limit):
        self.calls.append((scope, start, end, kinds, limit))
        if self.error:
            raise self.error
        return self.page


def entry(t, frm=A, to=B, ident="e-1"):
    return TimelineEvent(iso(t), "agent.sent", to, data={"from": frm, "text": "no"}, id=ident)


def sent(t, frm=A, to=B):
    return Event("agent.sent", {"from": frm, "text": "no"}, to, iso(t))


@pytest.fixture
def running(monkeypatch):
    bus, backend = Bus(), Backend()
    api = SimpleNamespace(bus=bus, log=logging.getLogger("actl.talk-links"), clock=FakeClock(NOW))
    made = live.Live(api)
    made.on_ready(SimpleNamespace(services=SimpleNamespace(get=lambda name, spec: backend)))
    monkeypatch.setattr(live, "LIVE", made)
    return SimpleNamespace(live=made, bus=bus, backend=backend, clock=api.clock)


def ask(**query):
    return live.route(SimpleNamespace(arg=lambda name: query.get(name)))


def test_a_sent_message_is_published_once(running):
    on_sent = running.bus.subscribed["agent.sent"]
    on_sent(sent(NOW))
    on_sent(sent(NOW + 1))
    (event,) = running.bus.published
    assert event.name == "talk-links.edge"
    assert event.origin == "plugin:talk-links"
    assert set(event.data) == {"id", "from", "to", "t", "hop", "now"}
    assert event.data["now"] == NOW


def test_the_poll_publishes_only_what_the_bus_did_not_bring(running):
    running.live.on_sent(sent(NOW - 20))
    running.backend.page = Page((entry(NOW - 20.2), entry(NOW - 3, B, A, "e-2")))
    running.live.poll(threading.Event())
    assert [e.data["from"] for e in running.bus.published] == [A, B]
    running.live.poll(threading.Event())
    assert len(running.bus.published) == 2
    first, second = running.backend.calls
    assert first == (None, iso(NOW - 120), iso(NOW), ["agent.sent"], 200)
    assert second[1] == iso(NOW - 5)


def test_a_full_page_is_continued_from_its_last_event(running):
    running.backend.page = Page((entry(NOW - 60),), more=True)
    running.live.poll(threading.Event())
    running.live.poll(threading.Event())
    assert running.backend.calls[1][1] == iso(NOW - 60)


def test_the_route_joins_the_ring_and_the_timeline(running):
    running.live.on_sent(sent(NOW - 10))
    running.backend.page = Page((entry(NOW - 10), entry(NOW - 600, B, A, "e-2")), more=True)
    answer = ask()
    assert [e["from"] for e in answer["edges"]] == [B, A]
    assert answer["truncated"] is True
    assert (answer["v"], answer["now"], answer["keep_s"], answer["stale"]) == (1, NOW, 1800, [])
    assert running.backend.calls == [(None, iso(NOW - 1800), iso(NOW), ["agent.sent"], 1000)]
    assert [e["from"] for e in ask(start=str(NOW - 60))["edges"]] == [A]


def test_a_message_of_this_very_moment_is_answered(running):
    running.live.on_sent(sent(NOW))
    assert len(ask()["edges"]) == 1


def test_a_broken_timeline_leaves_the_ring_and_is_logged_once_a_minute(running, caplog):
    running.live.on_sent(sent(NOW))
    running.backend.error = NotImplementedError("planned: the timeline")
    assert len(ask()["edges"]) == 1
    ask()
    running.live.poll(threading.Event())
    assert len(caplog.records) == 1
    running.clock.advance(61)
    ask()
    assert len(caplog.records) == 2


@pytest.mark.parametrize(
    "query",
    [
        {"start": str(NOW - 25 * 3600)},
        {"start": "noon"},
        {"end": "nan"},
        {"end": "inf"},
        {"start": "-1"},
        {"start": str(NOW), "end": str(NOW - 60)},
    ],
)
def test_a_bad_window_is_refused(running, query):
    with pytest.raises(HttpError) as refused:
        ask(**query)
    assert (refused.value.status, refused.value.code) == (400, "bad_request")


def test_a_window_that_ends_before_it_starts_never_reaches_the_timeline(running):
    with pytest.raises(HttpError):
        ask(start=str(NOW), end=str(NOW - 60))
    assert running.backend.calls == []


def test_only_edges_reach_the_browser(running):
    edge = {"from": A, "to": B, "t": NOW}
    assert running.live.project(Event("talk-links.edge", edge)) == edge
    extra = {**edge, "id": "e-1", "hop": 1, "now": NOW, "text": "CANARY", "device": "d1"}
    assert set(running.live.project(Event("talk-links.edge", extra))) == {
        "id",
        "from",
        "to",
        "t",
        "hop",
        "now",
    }
    assert running.live.project(Event("talk-links.edge", {"to": B, "t": NOW})) is None


@pytest.fixture
def served(isolated):
    backend, fixed = fixture.build(seed=0)
    with web.InProcessServer([ApiRoutes(), fixed, contributor], backend, hub=Hub) as server:
        yield server


def frames(stream):
    """(event, data) of each frame of an open event stream."""
    name = None
    while line := stream.readline().decode():
        if line.startswith("event: "):
            name = line[7:].strip()
        elif line.startswith("data: "):
            yield name, line[6:]


def test_a_message_reaches_a_viewer_without_its_text(served):
    viewer = served.session(role="viewer")
    stream = viewer.stream("/api/events", timeout=5)
    try:
        incoming = frames(stream)
        assert next(incoming)[0] == "hello"
        refs = fixture.agent_refs()
        frm, to = refs["marked"], refs["stream"]
        now = served.booted.services.get("core.backend").now()
        started = time.monotonic()
        for data in ({"text": "CANARY-7f3a"}, {"text": "CANARY-7f3a", "from": frm}):
            served.booted.bus.publish(Event("agent.sent", data, to, iso(now)))
        _, data = next(f for f in incoming if f[0] == "x.talk-links.edge")
        assert time.monotonic() - started < 2
        frame = json.loads(data)
        assert (frame["from"], frame["to"]) == (frm, to)
        assert "CANARY" not in data
        reply = viewer.get("/api/x/talk-links/edges")
        assert reply.status == 200
        assert b"CANARY" not in reply.body
        assert any((e["from"], e["to"]) == (frm, to) for e in reply.json()["edges"])
    finally:
        stream.connection.close()


def test_the_seeded_messages_are_answered(served):
    refs = fixture.agent_refs()
    reply = served.session(role="viewer").get("/api/x/talk-links/edges")
    assert reply.status == 200
    pairs = [(e["from"], e["to"]) for e in reply.json()["edges"]]
    assert pairs.count((refs["stream"], refs["parent"])) == 3
    assert pairs.count((refs["parent"], refs["stream"])) == 1
