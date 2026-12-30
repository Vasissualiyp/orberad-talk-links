"""Tests run in a home of their own, without network, tmux, ssh or an agent program in reach."""

from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
pytest_plugins = ["agentctl_core.testing.isolation"]


def pytest_collection_modifyitems(items):
    for item in items:
        if "e2e" in Path(str(item.fspath)).relative_to(ROOT / "tests").parts:
            item.add_marker("e2e")
