"""The base boots with the plugin and reports it healthy."""

from __future__ import annotations

from pathlib import Path

from agentctl_core import builtin
from agentctl_core.kernel.boot import boot
from agentctl_core.kernel.config import Config
from agentctl_core.kernel.paths import Paths
from agentctl_core.testing import plugins

from actl_talk_links import contributor


def booted(data=None):
    config = Config(data or {})
    found = builtin.contributors(config=config, env={}, backend="fixture", extra=[contributor])
    return boot(found, paths=Paths.from_env(), config=config)


def owned(made, point, key):
    return made.points.owner_of(point, key)


def test_the_base_starts_with_it():
    report = {entry.id: entry for entry in booted().report}
    assert report["talk-links"].status == "ok", report["talk-links"].reason


def test_what_it_contributes_is_its_own():
    made = booted()
    for point, key in (
        ("core.routes", "GET /api/x/talk-links/edges"),
        ("core.sse_events", "talk-links.edge"),
        ("core.rate_limits", "talk-links"),
        ("core.assets", "talk-links app"),
        ("core.workers", "talk-links.poll"),
    ):
        assert owned(made, point, key) == "talk-links", point
    assert made.points.get("core.workers", "talk-links.poll").every == 15


def test_no_worker_when_polling_is_off():
    made = booted({"plugins": {"talk-links": {"poll_s": 0}}})
    assert made.points.get("core.workers", "talk-links.poll") is None


def test_the_plugin_as_a_tree_is_in_order():
    assert plugins.contract(Path(__file__).resolve().parent.parent) == []
