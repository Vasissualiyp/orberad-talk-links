"""The web app with the plugin in a real browser, over the fixture fleet of the base."""

from __future__ import annotations

import os
import re
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest

pytest.importorskip("playwright.sync_api")

from orberad.testing import browser, web

SRC = Path(__file__).resolve().parents[2] / "src"
ENTRY = "orberad_talk_links:contributor"

_FETCH = """async ([path, body]) => {
  const session = await (await fetch('/api/session')).json();
  const init = body === null ? {} : {
    method: 'POST',
    headers: {'content-type': 'application/json', 'x-orberad-csrf': session.csrf,
              'x-orberad-via': 'click'},
    body: JSON.stringify(body),
  };
  const answer = await fetch(path, init);
  return [answer.status, await answer.json().catch(() => null)];
}"""


def get(page: Any, path: str) -> Any:
    status, data = page.evaluate(_FETCH, [path, None])
    assert status == 200, (path, status, data)
    return data


def post(page: Any, path: str, body: dict[str, Any]) -> Any:
    status, data = page.evaluate(_FETCH, [path, body])
    assert status in (200, 204), (path, status, data)
    return data


def paired_graph(server: Any, page: Any, link: str | None = None) -> None:
    page.add_init_script("localStorage.setItem('orberad.view', JSON.stringify('graph'))")
    page.goto(link or server.pair_link)
    page.wait_for_url(re.compile(r"/app/agents"))
    page.locator(".graph-svg .nd").first.wait_for()


class App:
    """A running fixture server with the plugin, and the pages opened on it."""

    def __init__(self, server: Any) -> None:
        self.server = server
        self.watches: list[Any] = []
        self._used = False

    @contextmanager
    def page(
        self, size: Any = browser.DESKTOP, theme: str = "light", graph: bool = False, **options: Any
    ) -> Iterator:
        """A paired page, showing the list of agents or, with `graph`, the graph."""
        with browser.browser_page("chromium", size, theme, **options) as page:
            self.watches.append(browser.watch_console(page))
            assert not self._used, "one page for each server"
            self._used = True
            if graph:
                paired_graph(self.server, page)
            else:
                browser.paired_page(self.server, page)
            yield page


@pytest.fixture
def app(isolated: Path) -> Iterator[App]:
    path = os.pathsep.join(filter(None, [str(SRC), os.environ.get("PYTHONPATH", "")]))
    env = {"ORBERAD_CONTRIB": ENTRY, "PYTHONPATH": path}
    with web.ServerProcess("--fixture", "--seed", "0", "--clock", "manual", env=env) as server:
        running = App(server)
        yield running
    for watch in running.watches:
        browser.assert_clean(watch)
