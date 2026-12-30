// The one source of message edges on a page: it fetches the recent ones, follows the stream and
// tells the graphs. It works only while somebody listens.

import { ingest, KEEP_MS, linkKey, newState, prune } from './talklogic.js';

const PATH = '/api/x/talk-links/edges';
const TICK_MS = 5000;

export function createFeed(
  sdk,
  { now = () => Date.now(), every = setInterval, stop = clearInterval } = {},
) {
  const state = newState();
  const listeners = new Set();
  let kept = [];
  let skew = 0;
  let offs = null;
  let timer = null;

  // The server's clock, so that ages are right when the two differ.
  const nowMs = () => now() + skew;

  const tell = (fresh) => {
    for (const listener of [...listeners]) listener.fn(fresh);
  };

  function arm() {
    const wanted = offs !== null && state.links.size > 0;
    if (wanted && timer === null) timer = every(tick, TICK_MS);
    if (!wanted && timer !== null) {
      stop(timer);
      timer = null;
    }
  }

  function tidy() {
    prune(state, nowMs());
    kept = kept.filter((edge) => nowMs() - edge.t * 1000 <= KEEP_MS);
  }

  function tick() {
    tidy();
    arm();
    tell([]);
  }

  // Returns the added edges that are young enough to animate, or null when nothing was added.
  function take(edges, serverNow) {
    if (Number.isFinite(serverNow)) skew = serverNow * 1000 - now();
    const fresh = [];
    let added = false;
    for (const edge of [...edges].sort((a, b) => a?.t - b?.t)) {
      const count = () => state.links.get(linkKey(edge?.from, edge?.to))?.n ?? 0;
      const before = count();
      const young = ingest(state, [edge], nowMs());
      if (count() === before) continue;
      kept.push(edge);
      added = true;
      fresh.push(...young);
    }
    if (!added) return null;
    kept.sort((a, b) => a.t - b.t);
    tidy();
    arm();
    return fresh;
  }

  async function refetch() {
    let answer;
    try {
      answer = await sdk.api.get(PATH);
    } catch {
      return; // asked again at the next hello
    }
    if (offs === null || !Array.isArray(answer?.edges)) return;
    if (take(answer.edges, answer.now)) tell([]);
  }

  function onFrame(frame) {
    const fresh = take([frame], frame?.now);
    if (fresh) tell(fresh);
  }

  function start() {
    offs = [sdk.events.on('x.talk-links.edge', onFrame), sdk.events.on('hello', refetch)];
    tidy();
    arm();
    refetch();
  }

  function end() {
    for (const off of offs) off();
    offs = null;
    arm();
  }

  function subscribe(fn) {
    const listener = { fn };
    listeners.add(listener);
    if (offs === null) start();
    return () => {
      if (listeners.delete(listener) && !listeners.size) end();
    };
  }

  return {
    nowMs,
    edges: () => kept.filter((edge) => nowMs() - edge.t * 1000 <= KEEP_MS),
    links: () => [...state.links.values()],
    subscribe,
  };
}
