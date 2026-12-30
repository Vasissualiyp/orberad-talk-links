"""Shows messages between agents as links in the graph."""

from __future__ import annotations

from pathlib import Path
from typing import Any

POLL_S = 15
MAX_POLL_S = 300

SETTINGS = {
    "type": "object",
    "properties": {
        "poll_s": {
            "type": "integer",
            "minimum": 0,
            "maximum": MAX_POLL_S,
            "default": POLL_S,
            "x-restart": True,
            "description": "Seconds between looks at other machines' messages "
            "while a page is open; 0 turns it off.",
        }
    },
}


def _poll_seconds(value: object) -> int:
    if not isinstance(value, int) or isinstance(value, bool):
        return POLL_S
    return min(max(value, 0), MAX_POLL_S)


class Contributor:
    id = "talk-links"
    owner = "talk-links"
    requires: tuple[str, ...] = ()
    optional: tuple[str, ...] = ()

    def register(self, api: Any) -> None:
        from agentctl_core.kernel.contrib import (
            AssetBundle,
            Policy,
            RateCategory,
            Route,
            SettingsSchema,
            SseEvent,
            Worker,
        )
        from agentctl_core.kernel.lazy import lazy

        from actl_talk_links import live

        live.LIVE = live.Live(api)
        add = api.points.contribute
        add(
            "core.routes",
            Route(
                "GET",
                "/api/x/talk-links/edges",
                lazy("actl_talk_links.live:route"),
                Policy(role="viewer", rate="talk-links", own_rate=True),
                "Messages between agents in a window of time, without their text",
            ),
        )
        add("core.rate_limits", RateCategory("talk-links", 60))
        add("core.sse_events", SseEvent(live.EVENT, scope="all", project=live.LIVE.project))
        poll_s = _poll_seconds(api.settings.get("poll_s", POLL_S))
        if poll_s:
            add(
                "core.workers",
                Worker("talk-links.poll", run=live.LIVE.poll, every=poll_s, when="watched"),
            )
        add("core.settings", SettingsSchema("talk-links", "server", SETTINGS))
        add(
            "core.assets",
            AssetBundle(
                "talk-links",
                str(Path(__file__).parent / "static"),
                entries=("talk.js",),
                surface="app",
                css=("talk.css",),
            ),
        )
        api.on_ready(live.LIVE.on_ready)


contributor = Contributor()
