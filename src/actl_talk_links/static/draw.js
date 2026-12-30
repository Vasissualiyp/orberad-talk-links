// What one graph shows of the links: the lines, the moving dots and the label of one line. Every
// function gets `env` ({sdk, feed, doc, after, cancel}) and the graph's own record.

import {
  alpha,
  clampBox,
  countLabel,
  curve,
  linkKey,
  nameFor,
  pickDots,
  PULSE_MS,
  stepped,
  tipText,
  trim,
  width,
} from './talklogic.js';

const SVG = 'http://www.w3.org/2000/svg';
const DOT_MS = 2 * PULSE_MS + 100;
// Sizes on the screen, in CSS px: the camera's zoom is taken out again.
const DOT_R = 3.5;
const COUNT_PX = 11;
// The label stands this far above its line and this far inside the graph.
const TIP_GAP = 10;
const EDGE = 4;

const two = (value) => String(value).padStart(2, '0');

function clock(ms) {
  const at = new Date(ms);
  return `${two(at.getHours())}:${two(at.getMinutes())}`;
}

function put(el, attrs) {
  for (const [name, value] of Object.entries(attrs)) {
    if (el.getAttribute(name) !== String(value)) el.setAttribute(name, String(value));
  }
}

function say(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

/** The thing of the graph that an end is drawn as. */
const drawnAs = (model, at) =>
  model.nodes.get(at.id) ?? model.projects.get(at.id) ?? model.circles.get(at.id);

function make(env, name, attrs, ...children) {
  const el = env.doc.createElementNS(SVG, name);
  put(el, attrs);
  el.append(...children);
  return el;
}

function createItem(env, graph, link) {
  const line = make(env, 'path', { class: 'tl-line' });
  const count = make(env, 'text', { class: 'tl-n' });
  const el = make(env, 'g', { 'data-from': link.from, 'data-to': link.to }, line, count);
  graph.g.append(el);
  return { el, line, count, dots: new Map(), d: '' };
}

function removeDot(env, item, id) {
  const dot = item.dots.get(id);
  env.cancel(dot.timer);
  dot.el.remove();
  item.dots.delete(id);
}

export function removeItem(env, item) {
  for (const id of [...item.dots.keys()]) removeDot(env, item, id);
  item.el.remove();
}

/** Where a link runs now; null while it is not to be drawn. */
function place(env, ctx, link, selected) {
  const from = ctx.anchor(link.from);
  const to = ctx.anchor(link.to);
  if (!from || !to || (from.kind === to.kind && from.id === to.id)) return null;
  const opacity = alpha(link, stepped(env.feed.nowMs()), selected);
  if (!opacity) return null;
  const ends = trim(from, to, from.rad, to.rad);
  const shape = curve(ends.a, ends.b);
  if (!shape.d) return null;
  const dim = [from, to].some((at) => drawnAs(ctx.model, at)?.dim);
  return { ...shape, a: ends.a, b: ends.b, opacity, dim };
}

function paintItem(ctx, item, link, at, selected) {
  const { k } = ctx.camera;
  const classes = ['tl', selected && 'tl-sel', at.dim && 'dim'].filter(Boolean).join(' ');
  put(item.el, { class: classes });
  put(item.line, { d: at.d, 'stroke-opacity': at.opacity, 'stroke-width': width(link.n) });
  put(item.count, { x: at.mx, y: at.my, 'font-size': COUNT_PX / k });
  say(item.count, countLabel(link.n));
  Object.assign(item, { d: at.d, a: at.a, b: at.b, c: { x: at.cx, y: at.cy } });
  item.mid = { x: at.mx, y: at.my };
  for (const dot of item.dots.values()) {
    put(dot.el, { r: DOT_R / k });
    put(dot.motion, { path: at.d });
  }
}

export function paintLinks(env, ctx, graph) {
  const selection = new Set(env.sdk.state.get().ui.selection ?? []);
  const drawn = new Set();
  for (const link of env.feed.links()) {
    const selected = selection.has(link.from) || selection.has(link.to);
    const at = place(env, ctx, link, selected);
    if (!at) continue;
    drawn.add(link.key);
    if (!graph.items.has(link.key)) graph.items.set(link.key, createItem(env, graph, link));
    paintItem(ctx, graph.items.get(link.key), link, at, selected);
  }
  for (const [key, item] of graph.items) {
    if (drawn.has(key)) continue;
    removeItem(env, item);
    graph.items.delete(key);
  }
}

// A dot starts by hand: a time of 0 would be the time the page's drawing began, long past.
function addDot(env, ctx, item, id) {
  const motion = make(env, 'animateMotion', {
    dur: `${PULSE_MS / 1000}s`,
    repeatCount: 2,
    begin: 'indefinite',
    fill: 'freeze',
    path: item.d,
  });
  const el = make(env, 'circle', { class: 'tl-dot', r: DOT_R / ctx.camera.k }, motion);
  item.el.append(el);
  motion.beginElement?.();
  item.dots.set(id, { el, motion, timer: env.after(() => removeDot(env, item, id), DOT_MS) });
}

/** Dots for the messages that arrived since the last frame, on the lines that are drawn. */
export function startDots(env, ctx, graph) {
  const fresh = graph.fresh.filter((edge) => graph.items.has(linkKey(edge.from, edge.to)));
  graph.fresh = [];
  if (ctx.reduced) return;
  let active = 0;
  for (const item of graph.items.values()) active += item.dots.size;
  for (const edge of pickDots(fresh, active)) {
    addDot(env, ctx, graph.items.get(linkKey(edge.from, edge.to)), edge.id);
  }
}

export function hideTip(graph) {
  graph.tip?.remove();
  graph.tip = null;
}

// The label of the line under the pointer, else of the one tapped last. It is an element of the
// graph's root, above the drawing, so that no agent or name covers it.
export function paintTip(env, ctx, graph) {
  const key = graph.hover ?? graph.tapped;
  const item = graph.items.get(key);
  const link = item && env.feed.links().find((one) => one.key === key);
  if (!link) return hideTip(graph);
  if (!graph.tip) {
    graph.tip = env.doc.createElement('div');
    graph.tip.className = 'tl-tip';
    ctx.el.append(graph.tip);
  }
  const { tip } = graph;
  const nameOf = (ref) => nameFor(env.sdk.state.get().fleet.cards[ref], ref);
  say(tip, tipText(link, nameOf, clock));
  const { x, y, k } = ctx.camera;
  const size = ctx.size();
  const [w, h] = [tip.offsetWidth, tip.offsetHeight];
  const box = { x: item.mid.x * k + x - w / 2, y: item.mid.y * k + y - h - TIP_GAP, w, h };
  const view = { x0: EDGE, y0: EDGE, x1: size.w - EDGE, y1: size.h - EDGE };
  const at = size.w ? clampBox(box, view) : box;
  tip.style.setProperty('left', `${Math.round(at.x)}px`);
  tip.style.setProperty('top', `${Math.round(at.y)}px`);
}
