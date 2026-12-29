// A scene: its widgets placed on the 1920×1080 stage. Widgets are added, moved and removed as the
// layout changes, without reloading the ones that stay, so a moved widget keeps its place in
// its rotation or animation.

import { on } from './graphics.js';
import { mountWidget } from './widgets/widgets.js';

const id = decodeURIComponent(location.pathname.split('/').filter(Boolean).at(-1) ?? '');
const stage = document.getElementById('stage');
const placed = new Map(); // item id -> { el, widget, mounted }

on('graphics', (state) => {
  const scene = state.scenes.find((s) => s.id === id);
  const items = scene?.items ?? [];
  const keep = new Set(items.map((item) => item.id));
  for (const [itemId, entry] of placed) {
    if (keep.has(itemId)) continue;
    entry.mounted.destroy();
    entry.el.remove();
    placed.delete(itemId);
  }
  items.forEach((item, order) => {
    let entry = placed.get(item.id);
    // An item showing a different widget now starts over.
    if (entry && entry.widget !== item.widget) {
      entry.mounted.destroy();
      entry.el.remove();
      entry = null;
    }
    if (!entry) {
      const el = document.createElement('div');
      el.className = 'sc-item';
      stage.append(el);
      entry = { el, widget: item.widget, mounted: mountWidget(el, item.widget) };
      placed.set(item.id, entry);
    }
    Object.assign(entry.el.style, {
      left: `${item.x}px`,
      top: `${item.y}px`,
      width: `${item.width}px`,
      height: `${item.height}px`,
      zIndex: String(order + 1),
    });
  });
});
