// The plugin's part in the browser: one feed for the page, drawn in every graph and offered to
// other plugins.

import { createFeed } from './feed.js';
import { createLayer } from './layer.js';

export function register(sdk) {
  const feed = createFeed(sdk);
  const { edges, links, nowMs, subscribe } = feed;
  sdk.services.provide('talk-links.edges', { edges, links, nowMs, subscribe }, '1.0');
  sdk.points.contribute('core.graph_layers', createLayer(sdk, feed));
}
