import assert from 'node:assert/strict';
import test from 'node:test';

import { createFeed } from '../../src/orberad_talk_links/static/feed.js';

const A = 'box1/claude-a';
const B = 'box1/codex-b';
const SERVER = 1_900_000_000;
const LOCAL = 5_000_000;
const settle = () => new Promise((resolve) => setImmediate(resolve));

const edge = (id, ago, from = A, to = B) => ({ id, from, to, t: SERVER - ago, hop: 1 });

function world(answer = { now: SERVER, edges: [] }) {
  const handlers = new Map();
  const timers = new Set();
  const made = { calls: 0, answer, fail: false, local: LOCAL, handlers, timers };
  const sdk = {
    api: {
      async get(path) {
        assert.equal(path, '/api/x/talk-links/edges');
        made.calls += 1;
        if (made.fail) throw new Error('offline');
        return made.answer;
      },
    },
    events: {
      on(name, fn) {
        handlers.set(name, fn);
        return () => handlers.delete(name);
      },
    },
  };
  made.feed = createFeed(sdk, {
    now: () => made.local,
    every: (fn, ms) => {
      assert.equal(ms, 5000);
      const timer = { fn };
      timers.add(timer);
      return timer;
    },
    stop: (timer) => timers.delete(timer),
  });
  made.frame = (data) => handlers.get('x.talk-links.edge')({ now: SERVER, ...data });
  made.tick = () => [...timers][0].fn();
  return made;
}

test('nothing happens before the first listener', () => {
  const { handlers, timers, calls, feed } = world();
  assert.equal(handlers.size + timers.size + calls, 0);
  assert.deepEqual(feed.links(), []);
});

test('fetched edges are drawn without dots, on the server clock', async () => {
  const w = world({ now: SERVER, edges: [edge('1', 10), edge('2', 600)] });
  const told = [];
  w.feed.subscribe((fresh) => told.push(fresh));
  await settle();
  assert.equal(w.feed.nowMs(), SERVER * 1000);
  assert.deepEqual(told, [[]]);
  assert.deepEqual(
    w.feed.edges().map((e) => e.id),
    ['2', '1'],
  );
  assert.equal(w.feed.links()[0].n, 2);
});

test('a frame gives fresh edges once', async () => {
  const w = world();
  const told = [];
  w.feed.subscribe((fresh) => told.push(fresh.map((e) => e.id)));
  await settle();
  w.frame(edge('1', 1));
  w.frame(edge('1', 1));
  w.frame(edge('2', 0));
  assert.deepEqual(told, [['1']]);
  w.frame(edge('3', 300, B, A));
  assert.deepEqual(told, [['1'], []]);
  assert.equal(w.feed.edges().length, 2);
});

test('a hello fetches again, also after a failure', async () => {
  const w = world();
  w.fail = true;
  w.feed.subscribe(() => {});
  await settle();
  w.fail = false;
  w.answer = { now: SERVER, edges: [edge('1', 5)] };
  w.handlers.get('hello')({});
  await settle();
  assert.equal(w.calls, 2);
  assert.equal(w.feed.links().length, 1);
});

test('the timer runs only while there are links', async () => {
  const w = world();
  let told = 0;
  w.feed.subscribe(() => (told += 1));
  await settle();
  assert.equal(w.timers.size, 0);
  w.frame(edge('1', 1));
  w.frame(edge('2', 1, B, A));
  assert.equal(w.timers.size, 1);
  told = 0;
  w.tick();
  assert.equal(told, 1);
  w.local += 1_900_000;
  w.tick();
  assert.equal(told, 2);
  assert.equal(w.timers.size, 0);
  assert.deepEqual(w.feed.links(), []);
  assert.deepEqual(w.feed.edges(), []);
});

test('the last listener leaving ends everything but keeps what was seen', async () => {
  const w = world();
  const first = w.feed.subscribe(() => {});
  const second = w.feed.subscribe(() => {});
  await settle();
  w.frame(edge('1', 1));
  first();
  first();
  assert.equal(w.handlers.size, 2);
  second();
  assert.equal(w.handlers.size + w.timers.size, 0);
  w.feed.subscribe(() => {});
  assert.equal(w.feed.links().length, 1);
  assert.equal(w.timers.size, 1);
});

test('an answer that arrives after everybody left is ignored', async () => {
  const w = world({ now: SERVER, edges: [edge('1', 5)] });
  w.feed.subscribe(() => {})();
  await settle();
  assert.deepEqual(w.feed.links(), []);
  assert.equal(w.timers.size, 0);
});
