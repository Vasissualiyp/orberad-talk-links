import assert from 'node:assert/strict';
import test from 'node:test';

import * as logic from '../../src/orberad_talk_links/static/talklogic.js';

const A = 'box1/claude-a';
const B = 'box1/codex-b';
const NOW = 1_900_000_000_000;
let serial = 0;

const edge = (ago, from = A, to = B, more = {}) => ({
  id: `e${(serial += 1)}`,
  from,
  to,
  t: (NOW - ago) / 1000,
  hop: 1,
  ...more,
});

test('messages of one direction make one link, in order of time', () => {
  const state = logic.newState();
  logic.ingest(state, [edge(10_000), edge(600_000), edge(300_000, A, B, { hop: 2 })], NOW);
  const link = state.links.get(logic.linkKey(A, B));
  assert.deepEqual(link.ts, [NOW - 600_000, NOW - 300_000, NOW - 10_000]);
  assert.equal(link.n, 3);
  assert.equal(link.last, NOW - 10_000);
  assert.equal(link.hop, 1);
});

test('each direction is its own link', () => {
  const state = logic.newState();
  logic.ingest(state, [edge(1000), edge(1000, B, A)], NOW);
  assert.deepEqual([...state.links.keys()].sort(), [`${A}>${B}`, `${B}>${A}`]);
});

test('a message seen twice counts once, by id or by being within 5 seconds', () => {
  const state = logic.newState();
  const first = edge(60_000);
  assert.equal(logic.ingest(state, [first, first], NOW).length, 1);
  logic.ingest(state, [{ ...first, t: first.t + 30 }, edge(56_000), edge(65_000)], NOW);
  assert.equal(state.links.get(logic.linkKey(A, B)).n, 1);
  logic.ingest(state, [edge(48_000)], NOW);
  assert.equal(state.links.get(logic.linkKey(A, B)).n, 2);
});

test('self messages, malformed edges and old ones are dropped', () => {
  const state = logic.newState();
  const bad = [
    edge(0, A, A),
    edge(0, 'nobody', B),
    edge(0, A, null),
    edge(0, A, B, { id: '' }),
    edge(0, A, B, { t: 'now' }),
    null,
    edge(logic.KEEP_MS + 1000),
  ];
  assert.deepEqual(logic.ingest(state, bad, NOW), []);
  assert.equal(state.links.size, 0);
});

test('only messages younger than two minutes are animated, oldest first', () => {
  const state = logic.newState();
  const old = edge(logic.LIVE_MAX_AGE_MS);
  const recent = edge(1000);
  const earlier = edge(100_000);
  assert.deepEqual(logic.ingest(state, [recent, old, earlier], NOW), [earlier, recent]);
});

test('prune forgets messages and links after half an hour', () => {
  const state = logic.newState();
  logic.ingest(state, [edge(logic.KEEP_MS - 1000), edge(0), edge(1000_000, B, A)], NOW);
  assert.equal(logic.prune(state, NOW), false);
  assert.equal(logic.prune(state, NOW + 2000), true);
  assert.equal(state.links.get(logic.linkKey(A, B)).n, 1);
  assert.equal(logic.prune(state, NOW + logic.KEEP_MS + 61_000), true);
  assert.equal(state.links.size, 0);
  assert.equal(state.seen.size, 0);
});

test('prune keeps the 40 links with the newest message', () => {
  const state = logic.newState();
  const many = Array.from({ length: 45 }, (_, i) => edge(i * 1000, A, `box1/k${i}`));
  logic.ingest(state, many, NOW);
  assert.equal(logic.prune(state, NOW), true);
  assert.equal(state.links.size, logic.MAX_LINKS);
  assert.ok(state.links.has(logic.linkKey(A, 'box1/k0')));
  assert.ok(!state.links.has(logic.linkKey(A, 'box1/k44')));
});

test('a link fades over a minute, stays faint and then goes', () => {
  const link = { last: NOW };
  const at = (ms, selected) => logic.alpha(link, NOW + ms, selected);
  assert.equal(at(0), 0.9);
  assert.equal(at(30_000), 0.56);
  assert.equal(at(60_000), 0.22);
  assert.equal(at(600_000), 0.22);
  assert.equal(at(logic.KEEP_MS), 0);
  assert.equal(at(-5000), 0.9);
  assert.equal(at(600_000, true), 0.6);
  assert.equal(at(0, true), 0.9);
  assert.equal(at(logic.KEEP_MS, true), 0);
});

test('width grows with the count up to a limit', () => {
  assert.deepEqual([1, 2, 5, 9].map(logic.width), [1.4, 1.9, 3.4, 3.4]);
  assert.deepEqual([1, 2, 12].map(logic.countLabel), ['', '×2', '×12']);
});

test('the curve bends to the right of the way it goes', () => {
  const left = { x: 0, y: 0 };
  const right = { x: 100, y: 0 };
  const there = logic.curve(left, right);
  const back = logic.curve(right, left);
  assert.deepEqual([there.cx, there.cy, there.mx, there.my], [50, 20, 50, 10]);
  assert.deepEqual([back.cx, back.cy], [50, -20]);
  assert.equal(there.d, 'M 0 0 Q 50 20 100 0');
  assert.equal(logic.curve(left, { x: 0.5, y: 0 }).d, '');
});

test('trim shortens both ends unless the circles touch', () => {
  const a = { x: 0, y: 0 };
  const b = { x: 100, y: 0 };
  assert.deepEqual(logic.trim(a, b, 14, 8), { a: { x: 16, y: 0 }, b: { x: 90, y: 0 } });
  assert.deepEqual(logic.trim(a, b, 60, 60), { a, b });
});

test('nearCurve measures from the arc, not from the chord', () => {
  const a = { x: 0, y: 0 };
  const c = { x: 50, y: 40 };
  const b = { x: 100, y: 0 };
  assert.ok(logic.nearCurve({ x: 50, y: 22 }, a, c, b, 5));
  assert.ok(!logic.nearCurve({ x: 50, y: 0 }, a, c, b, 5));
  assert.ok(!logic.nearCurve({ x: 140, y: 0 }, a, c, b, 12));
});

test('the tip names both ends, the count and the time', () => {
  const link = { from: A, to: B, n: 3, last: NOW };
  const names = (ref) => (ref === A ? 'alice-reviewer' : 'docs-writer');
  const clock = () => '14:32';
  assert.equal(
    logic.tipText(link, names, clock),
    'alice-reviewer → docs-writer, 3 messages, last 14:32',
  );
  assert.match(logic.tipText({ ...link, n: 1 }, names, clock), /, 1 message, /);
});

test('an agent is called by name, title or the start of its key, never at length', () => {
  assert.equal(logic.nameFor({ title: 'Review', name: 'lead' }, A), 'lead');
  assert.equal(logic.nameFor({ title: 'Review the parser' }, A), 'Review the parser');
  assert.equal(logic.nameFor({ title: 'x'.repeat(90) }, A), `${'x'.repeat(39)}…`);
  assert.equal(logic.nameFor(undefined, 'box1/claude-0123456789'), 'claude-01234');
});

test('pickDots takes the newest that still fit', () => {
  assert.deepEqual(logic.pickDots([1, 2, 3], 0), [1, 2, 3]);
  assert.deepEqual(logic.pickDots([1, 2, 3], 6), [2, 3]);
  assert.deepEqual(logic.pickDots([1, 2, 3], 8), []);
  assert.deepEqual(logic.pickDots([1, 2, 3], 9), []);
});

test('clampBox moves a box into view', () => {
  const view = { x0: 0, y0: 0, x1: 100, y1: 50 };
  assert.deepEqual(logic.clampBox({ x: 90, y: -5, w: 30, h: 10 }, view), {
    x: 70,
    y: 0,
    w: 30,
    h: 10,
  });
  assert.equal(logic.clampBox({ x: 5, y: 5, w: 200, h: 10 }, view).x, 0);
});

test('the moment of a drawing falls back to the last step of five seconds', () => {
  assert.equal(logic.stepped(NOW), NOW);
  assert.equal(logic.stepped(NOW + 4999), NOW);
  assert.equal(logic.stepped(NOW + 5000), NOW + 5000);
  assert.equal(logic.stepped(-1), -5000);
});
