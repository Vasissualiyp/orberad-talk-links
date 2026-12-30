import assert from 'node:assert/strict';
import test from 'node:test';

import { createLayer } from '../../src/orberad_talk_links/static/layer.js';
import { register } from '../../src/orberad_talk_links/static/talk.js';

const A = 'box1/claude-a';
const B = 'box1/codex-b';
const C = 'box1/claude-c';
const NOW = 1_900_000_000_000;

// The few parts of the DOM that the layer uses.
function element(name) {
  const attrs = new Map();
  const el = {
    name,
    parent: null,
    children: [],
    textContent: '',
    begun: 0,
    className: '',
    offsetWidth: 200,
    offsetHeight: 24,
    styles: {},
    style: { setProperty: (key, value) => (el.styles[key] = value) },
    getAttribute: (key) => attrs.get(key) ?? null,
    setAttribute: (key, value) => attrs.set(key, value),
    append(...added) {
      for (const child of added) {
        child.remove();
        child.parent = el;
        el.children.push(child);
      }
    },
    remove() {
      if (!el.parent) return;
      el.parent.children.splice(el.parent.children.indexOf(el), 1);
      el.parent = null;
    },
    beginElement: () => (el.begun += 1),
  };
  return el;
}

const all = (el) => el.children.flatMap((child) => [child, ...all(child)]);
const byClass = (el, name) =>
  all(el).filter((one) => one.getAttribute('class')?.split(' ').includes(name));
const link = (from, to, extra = {}) => ({
  key: `${from}>${to}`,
  from,
  to,
  n: 1,
  last: NOW,
  ...extra,
});

function world({ links = [link(A, B)], anchors, selection = [], seams = true } = {}) {
  const timers = new Set();
  const listeners = new Set();
  const watchers = new Set();
  const made = {
    links,
    timers,
    listeners,
    watchers,
    paints: 0,
    now: NOW,
    anchors: anchors ?? {
      [A]: { id: A, kind: 'agent', x: 0, y: 0, rad: 14 },
      [B]: { id: B, kind: 'agent', x: 200, y: 0, rad: 14 },
      [C]: { id: C, kind: 'agent', x: 0, y: 200, rad: 14 },
    },
  };
  const ui = { selection };
  const sdk = {
    state: {
      get: () => ({ ui, fleet: { cards: { [A]: { title: 'alice-reviewer' } } } }),
      subscribe(_selector, fn) {
        watchers.add(fn);
        return () => watchers.delete(fn);
      },
    },
  };
  const feed = {
    nowMs: () => made.now,
    links: () => made.links,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  made.layer = createLayer(sdk, feed, {
    doc: { createElementNS: (_ns, name) => element(name), createElement: element },
    after: (fn, ms) => {
      const timer = { fn, ms };
      timers.add(timer);
      return timer;
    },
    cancel: (timer) => timers.delete(timer),
  });
  made.ctx = {
    g: element('g'),
    el: element('div'),
    model: { nodes: new Map(), projects: new Map(), circles: new Map() },
    camera: { x: 0, y: 0, k: 1 },
    phone: false,
    reduced: false,
    size: () => ({ w: 390, h: 800 }),
    anchor: seams ? (ref) => made.anchors[ref] ?? null : undefined,
    paint: seams ? () => (made.paints += 1) : undefined,
  };
  made.layer.mount(made.ctx);
  made.draw = () => made.layer.frame(made.ctx);
  made.tell = (fresh) => listeners.forEach((fn) => fn(fresh));
  made.run = (ms) => {
    for (const timer of [...timers].filter((one) => one.ms === ms)) {
      timers.delete(timer);
      timer.fn();
    }
  };
  made.groups = () => byClass(made.ctx.g, 'tl');
  made.tip = () => made.ctx.el.children[0]?.textContent ?? null;
  return made;
}

const edge = (id, from = A, to = B) => ({ id, from, to, t: NOW / 1000 });

test('a base without the seams is told once and left alone', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const w = world({ seams: false });
  w.layer.mount(w.ctx);
  w.draw();
  w.layer.destroy(w.ctx);
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(w.listeners.size, 0);
  assert.equal(w.ctx.g.children.length, 0);
  assert.equal(w.layer.hit(w.ctx, 100, 20, { purpose: 'press' }), null);
});

test('a link is one line with its count and strength', () => {
  const w = world({ links: [link(A, B, { n: 3, last: NOW - 600_000 }), link(B, A)] });
  w.draw();
  const [there, back] = w.groups();
  assert.equal(there.getAttribute('data-from'), A);
  const [line, count] = there.children;
  assert.equal(line.getAttribute('stroke-opacity'), '0.22');
  assert.equal(line.getAttribute('stroke-width'), '2.4');
  assert.equal(count.textContent, '×3');
  assert.equal(back.children[1].textContent, '');
  assert.notEqual(line.getAttribute('d'), back.children[0].getAttribute('d'));
});

test('a link without two places, or too old, is not drawn', () => {
  const folded = { id: 'g1', kind: 'group', x: 0, y: 0, rad: 100 };
  const w = world({ links: [link(A, B), link(A, 'box1/gone'), link(B, C, { last: 0 })] });
  w.draw();
  assert.equal(w.groups().length, 1);
  w.anchors[A] = folded;
  w.anchors[B] = folded;
  w.draw();
  assert.equal(w.groups().length, 0);
});

test('an agent selected or filtered out changes its lines', () => {
  const w = world({ links: [link(A, B, { last: NOW - 600_000 })], selection: [B] });
  w.ctx.model.nodes.set(A, { dim: true });
  w.draw();
  const [group] = w.groups();
  assert.equal(group.getAttribute('class'), 'tl tl-sel dim');
  assert.equal(group.children[0].getAttribute('stroke-opacity'), '0.6');
});

test('a fresh message runs a dot that goes, while the line stays', () => {
  const w = world();
  w.tell([edge('1')]);
  assert.equal(w.paints, 1);
  w.draw();
  const [dot] = byClass(w.ctx.g, 'tl-dot');
  const [motion] = dot.children;
  assert.equal(motion.getAttribute('repeatCount'), '2');
  assert.equal(motion.getAttribute('path'), w.groups()[0].children[0].getAttribute('d'));
  assert.equal(motion.begun, 1);
  w.draw();
  assert.equal(byClass(w.ctx.g, 'tl-dot').length, 1);
  w.run(4900);
  assert.equal(byClass(w.ctx.g, 'tl-dot').length, 0);
  assert.equal(w.groups().length, 1);
});

test('at most eight dots run, and none with reduced motion', () => {
  const w = world();
  w.tell(Array.from({ length: 6 }, (_, i) => edge(`a${i}`)));
  w.draw();
  w.tell(Array.from({ length: 6 }, (_, i) => edge(`b${i}`)));
  w.draw();
  assert.equal(byClass(w.ctx.g, 'tl-dot').length, 8);
  const still = world();
  still.ctx.reduced = true;
  still.tell([edge('1')]);
  still.draw();
  assert.equal(byClass(still.ctx.g, 'tl-dot').length, 0);
  assert.equal(still.groups().length, 1);
});

test('only a press finds a line, within reach on the screen', () => {
  const w = world();
  w.draw();
  // the middle of the curve from (16, 0) to (184, 0), bent down
  const middle = { kind: 'talk-link', id: `${A}>${B}` };
  const press = { purpose: 'press' };
  assert.deepEqual(w.layer.hit(w.ctx, 100, 16.8, press), middle);
  assert.equal(w.layer.hit(w.ctx, 100, 30.8, press), null);
  w.ctx.phone = true;
  assert.deepEqual(w.layer.hit(w.ctx, 100, 30.8, press), middle);
  w.ctx.camera.k = 2;
  assert.equal(w.layer.hit(w.ctx, 100, 30.8, press), null);
  assert.equal(w.layer.hit(w.ctx, 100, 16.8, { purpose: 'drop' }), null);
  assert.equal(w.layer.hit(w.ctx, 100, 16.8, { purpose: 'menu' }), null);
});

test('hover and tap say who, how many and when', () => {
  const w = world({ links: [link(A, B, { n: 3 }), link(B, A)] });
  w.draw();
  const found = { kind: 'talk-link', id: `${A}>${B}` };
  w.layer.hover(w.ctx, found);
  w.draw();
  assert.match(w.tip(), /^alice-reviewer → codex-b, 3 messages, last \d\d:\d\d$/);
  w.layer.hover(w.ctx, null);
  w.draw();
  assert.equal(w.tip(), null);
  w.layer.tap(w.ctx, found);
  w.layer.tap(w.ctx, { kind: 'talk-link', id: `${B}>${A}` });
  w.draw();
  assert.match(w.tip(), /^codex-b → alice-reviewer, 1 message,/);
  assert.equal([...w.timers].filter((timer) => timer.ms === 4000).length, 1);
  w.run(4000);
  w.draw();
  assert.equal(w.tip(), null);
});

test('the label stays inside what the graph shows', () => {
  const w = world();
  w.anchors[A] = { id: A, kind: 'agent', x: 0, y: 2, rad: 14 };
  w.anchors[B] = { id: B, kind: 'agent', x: 60, y: 2, rad: 14 };
  w.draw();
  w.layer.tap(w.ctx, { kind: 'talk-link', id: `${A}>${B}` });
  w.draw();
  assert.deepEqual(w.ctx.el.children[0].styles, { left: '4px', top: '4px' });
});

test('the end of a graph leaves no element, timer or listener', () => {
  const w = world();
  w.tell([edge('1')]);
  w.draw();
  w.layer.tap(w.ctx, { kind: 'talk-link', id: `${A}>${B}` });
  w.draw();
  w.layer.destroy(w.ctx);
  assert.equal(w.ctx.g.children.length + w.ctx.el.children.length, 0);
  assert.equal(w.timers.size + w.listeners.size + w.watchers.size, 0);
});

test('a tick asks for a frame only when a line looks different', () => {
  const w = world({ links: [link(A, B, { last: NOW - 600_000 })] });
  w.draw();
  w.tell([]);
  assert.equal(w.paints, 0);
  w.links = [link(A, B, { n: 2 })];
  w.tell([]);
  assert.equal(w.paints, 1);
});

test('a fresh line fades in steps, so frames in between change nothing', () => {
  const w = world({ links: [link(A, B, { last: NOW - 10_000 })] });
  const strength = () => w.groups()[0].children[0].getAttribute('stroke-opacity');
  w.now = NOW + 1000;
  w.draw();
  const first = strength();
  w.now = NOW + 4900;
  w.draw();
  assert.equal(strength(), first);
  w.now = NOW + 5000;
  w.draw();
  assert.ok(Number(strength()) < Number(first));
});

test('the plugin offers its edges and one layer', () => {
  const offered = [];
  register({
    services: { provide: (name, obj, version) => offered.push([name, Object.keys(obj), version]) },
    points: { contribute: (name, item) => offered.push([name, item.id, item.z]) },
  });
  assert.deepEqual(offered, [
    ['talk-links.edges', ['edges', 'links', 'nowMs', 'subscribe'], '1.0'],
    ['core.graph_layers', 'talk-links', 25],
  ]);
});
