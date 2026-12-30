# orberad-talk-links

<img src="docs/orberad.svg" align="right" width="72" alt="The logo of Orberad">

See who is talking to whom: the graph of [Orberad](https://github.com/Vasissualiyp/orberad) draws a line between two agents
when one sends the other a message.

<img src="docs/screenshots/graph.png" width="800" alt="The graph with a line from one agent to another and a dot running along it, and a line marked with three messages">

## What it does

- A curved line runs from the sender to the receiver, and a dot runs along it twice.
- The line fades over a minute, stays faint and goes 30 minutes after the last message.
- Several messages one way share a line that grows thicker and shows their number (`×3`). The two
  directions of a pair are two separate arcs.
- Hover a line, or tap it, to see who messaged whom, how often and when. The text of a message is
  never shown.

## What you need

- [Orberad](https://github.com/Vasissualiyp/orberad) with plugin interface 1.12 or newer (below 2).
- No program, service or Python package, and no other plugin.

## Install

1. [Install Orberad](https://github.com/Vasissualiyp/orberad#install).
2. Add the plugin:

   ```sh
   orberad plugin add https://github.com/Vasissualiyp/orberad-talk-links
   ```

3. No configuration is needed. The one setting can go into `config.toml`:

   ```toml
   [plugins.talk-links]
   poll_s = 15
   ```

4. Restart the server and reload the page: `orberad web restart`.
5. See that it works: open the graph. When one agent messages another (with its fleet tools, or `orberad send`
   inside an agent), a line appears.

### From a checkout

Name the folder in the config file in place of `orberad plugin add`, then restart the server:

```toml
[plugins]
paths = ["~/src/orberad-talk-links"]
```

### Update, switch off, remove

```sh
orberad plugin update talk-links      # for a plugin added from git
orberad plugin disable talk-links     # `orberad plugin enable talk-links` turns it on again
orberad plugin remove talk-links      # keeps your settings; --purge deletes its stored data too
orberad web restart                    # after any of these
```

A checkout named in `[plugins] paths` is updated with `git pull` and removed by taking it out of the
file. More: [plugins in Orberad](https://github.com/Vasissualiyp/orberad/blob/main/docs/plugins.md).

## Use it

Open the graph view of the Agents page (or a graph panel of a workspace). There is nothing to set
up or to press. Hover a line with the mouse to read it:

<img src="docs/screenshots/hover.png" width="660" alt="A tooltip over a line: who messaged whom, 3 messages and the time of the last one">

On a phone, tap the line. It shows for 4 seconds and selects nothing.

<img src="docs/screenshots/phone.png" width="390" alt="The same tooltip on a phone after a tap">

- A line ends at the agent, or at the project or group it is folded into. It is not drawn while an
  end is not in the graph, or when both ends are folded into the same thing.
- The lines of a selected agent stay stronger; those of an agent that the filter dims are dimmed.
- A pan, pinch or drag that starts on a line moves the map.
- With reduced motion there is no dot; the line appears at once.
- After a reload the last 30 minutes are drawn again, faint or fading by their age, without dots.

Messages count when an agent sends them. Messages from people and the first prompt of a new agent
make no link. The pictures show made-up data.

## Settings

In `[plugins.talk-links]` of `config.toml`, or on the Settings page. A change takes effect at the
next start of the server.

| Setting  | Default | Meaning |
| -------- | ------- | ------- |
| `poll_s` | 15      | Seconds between looks at the timeline for messages delivered on other machines, only while a page is open (0 to 300; 0 turns it off). |

No setting names a command, file or address.

## Privacy and security

- Message text never leaves the server through this plugin. It sends who messaged whom (two agent
  refs), when, and the hop count. It stores nothing on disk and logs no event data.
- Viewer devices see the same links as the owner. There is nothing to change or to trigger: one
  read-only route and one stream event.
- The sender is what the sending machine claims. It is shown, never used to decide anything.
- It reaches no network, file or program outside orberad.

## Limits / not verified yet

- The graph shows at most 40 links and 8 moving dots, and the last 30 minutes.
- A message delivered on another machine shows up within `poll_s` seconds.
- With a chat open beside the graph, the label of a line near it can be partly behind the chat.
- Tried in a test browser (Chromium) over made-up messages. Not tried with messages between real
  machines, on a real phone, Firefox or Safari.

## For other plugins

- Route `GET /api/x/talk-links/edges?start=&end=` (epoch seconds; viewer; rate `talk-links`, 60 a
  minute; window at most 24 hours, `start` not after `end`; default the last 30 minutes) answers
  `{"v": 1, "now": float, "keep_s": 1800, "edges": [Edge], "truncated": bool, "stale": [host]}`.
- Server bus event `talk-links.edge` and browser event `x.talk-links.edge`: one Edge plus `now`.
- Browser service `talk-links.edges` 1.0: `edges()` (the last 30 minutes, oldest first), `links()`
  (`{from, to, n, last, hop}`, `last` in milliseconds of the server's clock), `nowMs()` (the
  server's clock) and `subscribe(fn)`, which returns the way out. `fn(fresh)` gets the live edges
  younger than 120 seconds; `fresh` is empty when something else changed.
- Edge: `{"id": str, "from": "host/key", "to": "host/key", "t": float, "hop": int | null}`, `t` in
  epoch seconds. Two edges are the same message when their ids are equal, or when they join the
  same two agents in the same direction within 5 seconds.

## Development

With Orberad installed with its `[dev]` extra (`pip install -e 'orberad[dev]'`) and
Node's packages of Orberad in `node_modules`:

```sh
python -m pytest                    # unit, contract and browser tests
scripts/check fast                  # formatting, lint, unit and node tests
scripts/check e2e tests/e2e         # browser tests (Playwright with Chromium)
orberad plugin check .                 # the tree as the plugin manager sees it
```

To try it by hand, load the checkout with a home of its own:

```sh
ORBERAD_HOME=$(mktemp -d) PYTHONPATH=src ORBERAD_CONTRIB=orberad_talk_links:contributor \
  orberad web serve --fixture
```

## Licence

AGPL-3.0-or-later, see [LICENSE](LICENSE).
