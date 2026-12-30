"""Edges from bus events and timeline entries: validation, ids, merging and the ring."""

from __future__ import annotations

import pytest

from orberad_talk_links import edges

A, B = "box1/claude-a", "box1/codex-b"
T0 = 1_900_000_000.0
TS = "2030-03-17T17:46:40+00:00"


def made(t, frm=A, to=B, event_id=""):
    return edges.edge(frm, to, t, 1, event_id)


@pytest.mark.parametrize(
    "text",
    [TS, "2030-03-17T17:46:40Z", "2030-03-17T19:46:40+02:00", "2030-03-17T17:46:40"],
)
def test_epoch_reads_iso_times(text):
    assert edges.epoch(text) == T0


@pytest.mark.parametrize("text", ["", "yesterday", "2030-13-99", None, 12])
def test_epoch_of_garbage_is_none(text):
    assert edges.epoch(text) is None


def test_an_event_becomes_an_edge():
    found = edges.from_event({"from": A, "hop": 2, "text": "secret"}, B, TS, "20300317:42")
    assert found == {"id": "box1:20300317:42", "from": A, "to": B, "t": T0, "hop": 2}


@pytest.mark.parametrize(
    ("data", "scope", "ts"),
    [
        ({}, B, TS),  # a person's send names no sender
        ({"from": A}, None, TS),
        ({"from": A}, A, TS),
        ({"from": "nobody"}, B, TS),
        ({"from": "box1/a b"}, B, TS),
        ({"from": "box1/a/b"}, B, TS),
        ({"from": 7}, B, TS),
        ({"from": A}, "box1", TS),
        ({"from": A}, B, "soon"),
    ],
)
def test_events_without_two_agents_and_a_time_are_refused(data, scope, ts):
    assert edges.from_event(data, scope, ts) is None


@pytest.mark.parametrize(
    ("hop", "kept"), [(1, 1), (99, 99), (0, None), (100, None), ("2", None), (True, None)]
)
def test_hop_is_kept_only_when_plausible(hop, kept):
    assert edges.edge(A, B, T0, hop)["hop"] == kept


def test_without_a_journal_id_the_id_comes_from_who_and_when():
    first, again, later = made(T0), made(T0 + 0.01), made(T0 + 1)
    assert first["id"] == again["id"] != later["id"]
    assert first["id"].startswith("h") and len(first["id"]) == 13


def test_merge_takes_close_messages_of_one_pair_for_one():
    assert len(edges.merge([made(T0)], [made(T0 + 3)])) == 1
    assert len(edges.merge([made(T0)], [made(T0 + 5)])) == 1
    assert len(edges.merge([made(T0)], [made(T0 + 6)])) == 2
    assert len(edges.merge([made(T0), made(T0, frm=B, to=A)])) == 2


def test_merge_takes_equal_ids_for_one_and_sorts_by_time():
    one, other = made(T0 + 100, event_id="1"), made(T0, event_id="1")
    assert edges.merge([one], [other]) == [one]
    late, early = made(T0 + 60), made(T0, frm=B, to=A)
    assert edges.merge([late, early]) == [early, late]


def test_the_ring_refuses_duplicates_and_forgets_the_oldest():
    ring = edges.Ring()
    assert ring.add(made(T0))
    assert not ring.add(made(T0 + 2))
    assert ring.has(made(T0 + 2))
    for n in range(1, edges.RING + 1):
        assert ring.add(made(T0 + n * 10))
    assert not ring.has(made(T0))
    assert len(ring.recent(T0, keep_s=10_000)) == edges.RING


def test_recent_drops_what_is_older_than_half_an_hour():
    ring = edges.Ring()
    ring.add(made(T0))
    ring.add(made(T0 + 1000))
    assert [e["t"] for e in ring.recent(T0 + 1800)] == [T0, T0 + 1000]
    assert [e["t"] for e in ring.recent(T0 + 1801)] == [T0 + 1000]


def test_the_timeline_gives_messages_only():
    rows = [
        {"kind": "agent.sent", "ref": B, "ts": TS, "data": {"from": A}, "id": "e-1"},
        {"kind": "agent.state", "ref": B, "ts": TS, "data": {"from": "working"}, "id": "e-2"},
        {"kind": "agent.sent", "ref": B, "ts": TS, "data": {"text": "hello"}, "id": "e-3"},
        {"kind": "agent.sent", "ref": A, "ts": TS, "data": {"from": B, "hop": 3}},
    ]
    first, second = edges.from_timeline(rows)
    assert first == {"id": "e-1", "from": A, "to": B, "t": T0, "hop": None}
    assert second["id"].startswith("h") and second["hop"] == 3
