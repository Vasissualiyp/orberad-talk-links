"""The page loads with the plugin and without errors."""

from __future__ import annotations


def test_the_page_loads(app):
    with app.page() as page:
        page.locator(".card[data-ref]").first.wait_for()
