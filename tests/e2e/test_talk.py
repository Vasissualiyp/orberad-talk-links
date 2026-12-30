"""Messages between agents in the graph: lines, dots and labels, with the mouse and by touch."""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Any

import pytest

pytest.importorskip("playwright.sync_api")

from agentctl_core.testing import browser
from agentctl_core.web.fixture import agent_refs
from playwright.sync_api import expect

from e2e.conftest import get, paired_graph, post

REFS = agent_refs()
# A and B stand in one group (B is the master of its project), C in another.
A, B, C = REFS["stream"], REFS["parent"], REFS["marked"]
WIDE: dict[str, Any] = {"viewport": {"width": 1440, "height": 900}}
TIP = re.compile(r"^.+ → .+, 3 messages, last \d\d:\d\d$")
# Read at import: the tests run without the variables of the person's home.
SHOTS = os.environ.get("TALK_LINKS_SHOTS")

_MIDDLE = """path => {
  const at = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
  return [at.x, at.y];
}"""


def line(page: Any, sender: str, receiver: str) -> Any:
    return page.locator(f'.tl[data-from="{sender}"][data-to="{receiver}"]')


def middle(page: Any, sender: str, receiver: str) -> list[float]:
    return line(page, sender, receiver).locator(".tl-line").evaluate(_MIDDLE)


def send(page: Any, sender: str, receiver: str) -> None:
    post(page, "/api/x/fixture/message", {"from": sender, "to": receiver})


def camera(page: Any) -> str:
    return page.locator(".graph-camera").get_attribute("transform")


def opacity(page: Any, sender: str, receiver: str) -> float:
    return float(line(page, sender, receiver).locator(".tl-line").get_attribute("stroke-opacity"))


def test_seeded_messages_show_as_one_faint_line_with_a_count(app):
    with app.page(size=WIDE, graph=True) as page:
        expect(line(page, A, B).locator(".tl-n")).to_have_text("×3")
        assert 0.22 <= opacity(page, A, B) <= 0.9
        there = line(page, A, B).locator(".tl-line").get_attribute("d")
        assert line(page, B, A).locator(".tl-line").get_attribute("d") != there


def test_a_live_message_draws_a_line_and_a_dot(app):
    with app.page(size=WIDE, graph=True) as page:
        expect(line(page, A, B)).to_be_attached()
        send(page, A, C)
        expect(line(page, A, C).locator(".tl-dot animateMotion")).to_have_count(1)
        assert opacity(page, A, C) >= 0.8
        expect(page.locator(".tl-dot")).to_have_count(0, timeout=8000)
        expect(line(page, A, C)).to_be_attached()


def test_hover_tells_who_how_many_and_when(app):
    with app.page(size=WIDE, graph=True) as page:
        expect(line(page, A, B)).to_be_attached()
        page.mouse.move(*middle(page, A, B))
        expect(page.locator(".tl-tip")).to_have_text(TIP)
        page.mouse.move(5, 5)
        expect(page.locator(".tl-tip")).to_have_count(0)
        page.mouse.click(*middle(page, A, B))
        expect(page.locator(".tl-tip")).to_have_text(TIP)
        page.mouse.move(5, 5)
        expect(page.locator(".tl-tip")).to_have_count(0, timeout=6000)


def test_a_tap_on_a_phone_tells_the_same_and_selects_nothing(app):
    with app.page(size=browser.PHONE, graph=True) as page:
        expect(line(page, A, B)).to_be_attached()
        selected = page.locator(".graph-svg :is(.nd, .pj).sel")
        before = selected.count()
        page.touchscreen.tap(*middle(page, A, B))
        expect(page.locator(".tl-tip")).to_have_text(TIP)
        box = page.locator(".tl-tip").bounding_box()
        assert box["x"] >= 0 and box["y"] >= 0
        assert box["x"] + box["width"] <= 390 and box["y"] + box["height"] <= 844
        assert selected.count() == before
        expect(page.locator(".tl-tip")).to_have_count(0, timeout=6000)


def test_reduced_motion_has_no_dot(app):
    with app.page(size=WIDE, graph=True, reduced_motion="reduce") as page:
        send(page, A, C)
        expect(line(page, A, C)).to_be_attached()
        expect(page.locator(".tl-dot")).to_have_count(0)


def test_a_pan_from_a_line_moves_the_map(app):
    with app.page(size=WIDE, graph=True) as page:
        expect(line(page, A, B)).to_be_attached()
        before = camera(page)
        x, y = middle(page, A, B)
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + 100, y, steps=5)
        page.mouse.up()
        expect(page.locator(".graph-camera")).not_to_have_attribute("transform", before)


def test_a_folded_group_takes_the_end_of_the_line(app):
    with app.page(size=WIDE, graph=True) as page:
        send(page, A, C)
        expect(line(page, A, C)).to_be_attached()
        group = next(card for card in _cards(page) if card["ref"] == C)["group_id"]
        disc = page.locator(f'.gc[data-gid="{group}"] .disc')
        box = disc.bounding_box()
        page.mouse.click(box["x"] + 14, box["y"] + box["height"] / 2, button="right")
        page.get_by_role("menuitem", name="Fold / Unfold").click()
        expect(page.locator(f'.gc[data-gid="{group}"]')).to_have_class(re.compile(r"\bfolded\b"))
        page.wait_for_function(_ENDS_AT_CIRCLE, arg=[C, group])


def _cards(page: Any) -> list[dict[str, Any]]:
    return get(page, "/api/fleet")["cards"]


_ENDS_AT_CIRCLE = """([receiver, gid]) => {
  const circle = document.querySelector(`.gc[data-gid="${gid}"]`);
  const [x, y] = circle.getAttribute('transform').match(/-?[\\d.]+/g).map(Number);
  const r = Number(circle.querySelector('.disc').getAttribute('r'));
  const path = document.querySelector(`.tl[data-to="${receiver}"] .tl-line`);
  if (!path) return false;
  const [ex, ey] = path.getAttribute('d').match(/-?[\\d.]+/g).map(Number).slice(-2);
  return Math.abs(Math.hypot(ex - x, ey - y) - r - 2) < 2;
}"""


# Counts the frames the page asks for, and the changes inside the layer's part of the drawing.
_COUNT_FRAMES = """(() => {
  window.__frames = 0;
  const ask = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (fn) => { window.__frames += 1; return ask(fn); };
})();"""

_WATCH_LAYER = """() => {
  window.__changes = 0;
  new MutationObserver((list) => { window.__changes += list.length; }).observe(
    document.querySelector('[data-layer="talk-links"]'),
    {subtree: true, childList: true, attributes: true, characterData: true},
  );
}"""


def test_a_graph_at_rest_asks_for_no_frames(app):
    with app.page(size=WIDE, graph=True) as page:
        expect(line(page, A, B)).to_be_attached()
        page.evaluate(_COUNT_FRAMES)
        page.wait_for_timeout(2000)
        page.evaluate("window.__frames = 0")
        # two of the feed's ticks pass while nothing can be seen to change
        page.wait_for_timeout(11_000)
        assert page.evaluate("window.__frames") == 0


def test_a_pan_changes_nothing_in_the_lines(app):
    with app.page(size=WIDE, graph=True) as page:
        expect(line(page, A, B)).to_be_attached()
        page.wait_for_timeout(1000)
        x, y = middle(page, A, B)
        page.evaluate(_WATCH_LAYER)
        before = camera(page)
        page.mouse.move(x, y + 60)
        page.mouse.down()
        page.mouse.move(x + 120, y + 100, steps=10)
        page.mouse.up()
        expect(page.locator(".graph-camera")).not_to_have_attribute("transform", before)
        assert page.evaluate("window.__changes") == 0


_STARTS_AT_NODE = """([sender, receiver]) => {
  const node = document.querySelector(`.nd[data-ref="${sender}"]`);
  const [x, y] = node.getAttribute('transform').match(/-?[\\d.]+/g).map(Number);
  const path = document.querySelector(
    `.tl[data-from="${sender}"][data-to="${receiver}"] .tl-line`);
  const [sx, sy] = path.getAttribute('d').match(/-?[\\d.]+/g).map(Number);
  return Math.abs(Math.hypot(sx - x, sy - y) - 16) < 1;
}"""


def test_the_line_follows_an_agent_that_is_dragged_elsewhere(app):
    with app.page(size=WIDE, graph=True) as page:
        expect(line(page, A, B)).to_be_attached()
        page.wait_for_function(_STARTS_AT_NODE, arg=[A, B])
        node = page.locator(f'.nd[data-ref="{A}"]')
        other = next(card for card in _cards(page) if card["ref"] == C)["group_id"]
        docs = page.locator(f'.gc[data-gid="{other}"] .disc').bounding_box()
        before = line(page, A, B).locator(".tl-line").get_attribute("d")
        box = node.locator(".core").bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        # inside the other group, clear of the places to drop on along the bottom edge
        page.mouse.move(
            docs["x"] + docs["width"] / 2, docs["y"] + docs["height"] / 2 + 50, steps=10
        )
        page.mouse.up()
        expect(line(page, A, B).locator(".tl-line")).not_to_have_attribute("d", before)
        page.wait_for_function(_STARTS_AT_NODE, arg=[A, B])


def test_a_viewer_sees_the_same_lines(app):
    with app.page() as page:
        link = post(page, "/api/pair", {"via": "click", "role": "viewer"})["link"]
    with browser.browser_page("chromium", WIDE, "light") as viewer:
        app.watches.append(browser.watch_console(viewer))
        paired_graph(app.server, viewer, link)
        expect(line(viewer, A, B).locator(".tl-n")).to_have_text("×3")
        viewer.mouse.move(*middle(viewer, A, B))
        expect(viewer.locator(".tl-tip")).to_have_text(TIP)


@pytest.mark.parametrize("theme", ["light", "dark"])
@pytest.mark.parametrize("shape", ["desktop", "phone"])
def test_screens(app, tmp_path: Path, shape: str, theme: str):
    size = WIDE if shape == "desktop" else browser.PHONE
    folder = Path(SHOTS) if SHOTS else tmp_path
    folder.mkdir(parents=True, exist_ok=True)
    with app.page(size=size, theme=theme, graph=True) as page:
        expect(line(page, A, B)).to_be_attached()
        send(page, A, C)
        expect(line(page, A, C).locator(".tl-dot")).to_have_count(1)
        page.screenshot(path=folder / f"talk-{shape}-{theme}.png")
        x, y = middle(page, A, B)
        if shape == "desktop":
            page.mouse.move(x, y)
        else:
            page.touchscreen.tap(x, y)
        expect(page.locator(".tl-tip")).to_have_count(1)
        page.screenshot(path=folder / f"talk-{shape}-{theme}-tip.png")
