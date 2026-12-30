// The arithmetic of the message links: which edges make which line, how it looks at a given
// moment and where it runs. No DOM and no clock: every time is passed in, in milliseconds.

export const PULSE_MS = 2400;
export const FRESH_MS = 60000;
export const KEEP_MS = 1800000;
export const MERGE_MS = 5000;
export const LIVE_MAX_AGE_MS = 120000;
export const MAX_LINKS = 40;
export const MAX_DOTS = 8;
export const ALPHA_FRESH = 0.9;
export const ALPHA_FAINT = 0.22;
export const ALPHA_SELECTED = 0.6;
export const BEND = 0.2;
export const TAP_MS = 4000;
export const STEP_MS = 5000;

const NAME_MAX = 40;
const SEEN_MS = KEEP_MS + 60000;
const SEGMENTS = 24;
const REF = /^[^/\s]+\/[^/\s]+$/;

const round = (value) => Math.round(value * 100) / 100;

export const linkKey = (from, to) => `${from}>${to}`;

export const newState = () => ({ links: new Map(), seen: new Map() });

function valid(edge) {
  return (
    typeof edge?.id === 'string' &&
    edge.id !== '' &&
    REF.test(edge.from) &&
    REF.test(edge.to) &&
    edge.from !== edge.to &&
    Number.isFinite(edge.t)
  );
}

export function ingest(state, edges, nowMs) {
  const fresh = [];
  for (const edge of edges.filter(valid).sort((a, b) => a.t - b.t)) {
    const at = Math.round(edge.t * 1000);
    if (state.seen.has(edge.id) || nowMs - at > KEEP_MS) continue;
    state.seen.set(edge.id, at);
    const key = linkKey(edge.from, edge.to);
    const link = state.links.get(key) ?? {
      key,
      from: edge.from,
      to: edge.to,
      ts: [],
      n: 0,
      last: 0,
      hop: null,
    };
    if (link.ts.some((other) => Math.abs(other - at) <= MERGE_MS)) continue;
    link.ts.push(at);
    link.ts.sort((a, b) => a - b);
    link.n = link.ts.length;
    if (at >= link.last) {
      link.last = at;
      link.hop = edge.hop ?? null;
    }
    state.links.set(key, link);
    if (nowMs - at < LIVE_MAX_AGE_MS) fresh.push(edge);
  }
  return fresh;
}

export function prune(state, nowMs) {
  let changed = false;
  for (const link of state.links.values()) {
    const ts = link.ts.filter((at) => nowMs - at <= KEEP_MS);
    if (ts.length === link.ts.length) continue;
    changed = true;
    link.ts = ts;
    link.n = ts.length;
    if (!ts.length) state.links.delete(link.key);
  }
  const extra = [...state.links.values()].sort((a, b) => b.last - a.last).slice(MAX_LINKS);
  for (const link of extra) state.links.delete(link.key);
  for (const [id, at] of state.seen) {
    if (nowMs - at > SEEN_MS) state.seen.delete(id);
  }
  return changed || extra.length > 0;
}

export function alpha(link, nowMs, selected = false) {
  const age = Math.max(0, nowMs - link.last);
  if (age >= KEEP_MS) return 0;
  const faded = Math.min(1, age / FRESH_MS);
  const value = ALPHA_FRESH - (ALPHA_FRESH - ALPHA_FAINT) * faded;
  return round(selected ? Math.max(value, ALPHA_SELECTED) : value);
}

// The moment a line is drawn for: its strength falls in steps of STEP_MS, so a pan or a drag
// in between redraws nothing.
export const stepped = (ms) => ms - (((ms % STEP_MS) + STEP_MS) % STEP_MS);

export const width = (n) => round(1.4 + Math.min(Math.max(n - 1, 0), 4) * 0.5);

export const countLabel = (n) => (n < 2 ? '' : `×${n}`);

export function trim(a, b, ra, rb) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const head = ra + 2;
  const tail = rb + 2;
  if (length <= head + tail) return { a, b };
  const ux = (b.x - a.x) / length;
  const uy = (b.y - a.y) / length;
  return {
    a: { x: a.x + ux * head, y: a.y + uy * head },
    b: { x: b.x - ux * tail, y: b.y - uy * tail },
  };
}

// A quadratic curve bent to the right of the way from a to b (y grows downwards), so the two
// directions of a pair never share an arc.
export function curve(a, b, bend = BEND) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const cx = (a.x + b.x) / 2 - dy * bend;
  const cy = (a.y + b.y) / 2 + dx * bend;
  const mx = (a.x + 2 * cx + b.x) / 4;
  const my = (a.y + 2 * cy + b.y) / 4;
  const d =
    Math.hypot(dx, dy) < 1
      ? ''
      : `M ${round(a.x)} ${round(a.y)} Q ${round(cx)} ${round(cy)} ${round(b.x)} ${round(b.y)}`;
  return { d, cx, cy, mx, my };
}

function toSegment(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const along = length ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / length : 0;
  const t = Math.max(0, Math.min(1, along));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

// How far p is from the quadratic curve a-c-b, measured on 24 straight pieces of it.
export function curveDistance(p, a, c, b) {
  let from = a;
  let best = Infinity;
  for (let i = 1; i <= SEGMENTS; i += 1) {
    const t = i / SEGMENTS;
    const u = 1 - t;
    const to = {
      x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
      y: u * u * a.y + 2 * u * t * c.y + t * t * b.y,
    };
    best = Math.min(best, toSegment(p, from, to));
    from = to;
  }
  return best;
}

export const nearCurve = (p, a, c, b, tol) => curveDistance(p, a, c, b) <= tol;

export function tipText(link, nameOf, clock) {
  const count = `${link.n} ${link.n === 1 ? 'message' : 'messages'}`;
  return `${nameOf(link.from)} → ${nameOf(link.to)}, ${count}, last ${clock(link.last)}`;
}

// An agent is called what the graph writes under it: its name, else its title, else its key.
export function nameFor(card, ref) {
  const name = card?.name || card?.title;
  if (!name) return ref.slice(ref.indexOf('/') + 1).slice(0, 12);
  return name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1)}…` : name;
}

export function pickDots(fresh, active, max = MAX_DOTS) {
  const room = max - active;
  return room > 0 ? fresh.slice(-room) : [];
}

export function clampBox(box, view) {
  return {
    x: Math.max(view.x0, Math.min(box.x, view.x1 - box.w)),
    y: Math.max(view.y0, Math.min(box.y, view.y1 - box.h)),
    w: box.w,
    h: box.h,
  };
}
