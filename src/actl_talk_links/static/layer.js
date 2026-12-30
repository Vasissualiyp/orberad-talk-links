// The plugin's item of core.graph_layers: when each graph is drawn, what a press or the pointer
// finds, and what ends with the graph. Each graph has its own elements and timers.

import { hideTip, paintLinks, paintTip, removeItem, startDots } from './draw.js';
import { alpha, curveDistance, MAX_DOTS, stepped, TAP_MS } from './talklogic.js';

const KIND = 'talk-link';
const REACH = { mouse: 12, phone: 16 };
const MISSING =
  'talk-links: this agentctl-core has no ctx.anchor/ctx.paint on graph layers; links are off';

/** What the lines look like now, to tell a tick that changes nothing. */
function looks(feed) {
  const now = stepped(feed.nowMs());
  return feed
    .links()
    .map((link) => `${link.key} ${link.n} ${alpha(link, now)}`)
    .join();
}

function follow(env, ctx) {
  const graph = { g: ctx.g, items: new Map(), fresh: [], hover: null, tapped: null };
  const unfollow = env.feed.subscribe((fresh) => {
    graph.fresh = [...graph.fresh, ...fresh].slice(-MAX_DOTS);
    // a graph at rest asks for no frames: only for a change that can be seen
    if (fresh.length || looks(env.feed) !== graph.looks) ctx.paint();
  });
  const unwatch = env.sdk.state.subscribe(
    (state) => state.ui.selection,
    () => ctx.paint(),
  );
  graph.stops = [unfollow, unwatch];
  return graph;
}

function end(env, graph) {
  for (const stop of graph.stops) stop();
  env.cancel(graph.timer);
  for (const item of graph.items.values()) removeItem(env, item);
  hideTip(graph);
}

/** The line that a press at (x, y) means: the nearest one within reach. */
function nearest(ctx, graph, x, y) {
  let found = null;
  let best = (ctx.phone ? REACH.phone : REACH.mouse) / ctx.camera.k;
  for (const [id, item] of graph.items) {
    const away = curveDistance({ x, y }, item.a, item.c, item.b);
    if (away > best) continue;
    best = away;
    found = { kind: KIND, id };
  }
  return found;
}

function show(env, ctx, graph, id) {
  graph.tapped = id;
  env.cancel(graph.timer);
  graph.timer = env.after(() => {
    graph.tapped = null;
    ctx.paint();
  }, TAP_MS);
  ctx.paint();
}

export function createLayer(
  sdk,
  feed,
  {
    doc = globalThis.document,
    after = (fn, ms) => setTimeout(fn, ms),
    cancel = (timer) => clearTimeout(timer),
  } = {},
) {
  const env = { sdk, feed, doc, after, cancel };
  const graphs = new WeakMap(); // a graph's <g> of this layer -> what it has drawn
  let warned = false;

  function mount(ctx) {
    if (typeof ctx.anchor !== 'function' || typeof ctx.paint !== 'function') {
      if (!warned) console.warn(MISSING);
      warned = true;
      return;
    }
    graphs.set(ctx.g, follow(env, ctx));
  }

  function frame(ctx) {
    const graph = graphs.get(ctx.g);
    if (!graph) return;
    graph.looks = looks(feed);
    paintLinks(env, ctx, graph);
    startDots(env, ctx, graph);
    paintTip(env, ctx, graph);
  }

  function destroy(ctx) {
    const graph = graphs.get(ctx.g);
    if (!graph) return;
    end(env, graph);
    graphs.delete(ctx.g);
  }

  // Only a press asks for a line: drops and menus go to what lies under it.
  function hit(ctx, x, y, opts) {
    const graph = graphs.get(ctx.g);
    return graph && opts?.purpose === 'press' ? nearest(ctx, graph, x, y) : null;
  }

  function tap(ctx, found) {
    const graph = graphs.get(ctx.g);
    if (graph && found?.kind === KIND) show(env, ctx, graph, found.id);
  }

  function hover(ctx, found) {
    const graph = graphs.get(ctx.g);
    const next = found?.kind === KIND ? found.id : null;
    if (!graph || next === graph.hover) return;
    graph.hover = next;
    ctx.paint();
  }

  return { id: 'talk-links', z: 25, mount, frame, destroy, hit, tap, hover };
}
