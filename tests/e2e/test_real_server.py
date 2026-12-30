"""Over the real server: two agents of the stand-in harness, one messaging the other."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

pytest.importorskip("playwright.sync_api")

from orberad.testing import browser, plugins, web
from playwright.sync_api import expect

from e2e.conftest import get, paired_graph

ROOT = Path(__file__).resolve().parents[2]


def orberad(*args: str, sender: str = "") -> str:
    """The command line, run by a person, or by the agent whose key `sender` is."""
    env = dict(os.environ)
    if sender:
        env["ORBERAD_AGENT"] = sender
    done = subprocess.run(
        [sys.executable, "-P", "-c", web.PERSON, *args],
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert done.returncode == 0, (args, done.stdout, done.stderr)
    return done.stdout


def start(folder: Path) -> dict[str, Any]:
    out = json.loads(orberad("new", "--kind", "fake", "--dir", str(folder), "--json"))
    return out.get("agent") or out.get("card") or out


def test_a_message_between_two_agents_is_drawn_and_kept(
    isolated: Path, real_tmux_bin: str, tmp_path: Path
) -> None:
    plugins.home_with(ROOT, isolated)
    one, two = start(tmp_path), start(tmp_path)
    with web.ServerProcess() as server, browser.browser_page() as page:
        watch = browser.watch_console(page)
        paired_graph(server, page)
        line = page.locator(f'.tl[data-from="{one["ref"]}"][data-to="{two["ref"]}"]')
        expect(page.locator(".graph-svg .nd")).to_have_count(2)
        # a person's message has no sender and makes no line
        orberad("send", two["ref"], "from the person")
        orberad("send", two["ref"], "CANARY-7f3a", sender=one["key"])
        expect(line).to_be_attached()
        expect(line.locator(".tl-dot")).to_have_count(1)
        expect(page.locator(".tl")).to_have_count(1)
        answer = get(page, "/api/x/talk-links/edges")
        assert [(e["from"], e["to"], e["hop"]) for e in answer["edges"]] == [
            (one["ref"], two["ref"], 1)
        ]
        assert "CANARY" not in json.dumps(answer)
        # after a reload the server has it from the journal too, without a dot
        page.reload()
        expect(line).to_be_attached()
        expect(page.locator(".tl-dot")).to_have_count(0)
        browser.assert_clean(watch)
