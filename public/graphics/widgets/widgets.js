// Mounts a widget into a box and keeps it up to date: its settings come from the server's
// graphics state, so a change in the dashboard shows straight away, in OBS too. Used by a widget
// on its own (widget.html) and by scenes (scene.html).

import { on } from '../graphics.js';
import * as schedule from './schedule.js';
import * as incentives from './incentives.js';
import * as text from './text.js';
import { watchSize } from './util.js';

const TYPES = { schedule, incentives, text };

// Puts the widget with this id in host. Returns { destroy }.
export function mountWidget(host, id) {
  const root = document.createElement('div');
  root.className = 'wg';
  host.append(root);
  let type = null;
  let instance = null;
  let lastKey = '';

  // The box's size, for backgrounds and padding that go by it.
  const stopSize = watchSize(root, (width, height) => {
    root.style.setProperty('--w', `${width}px`);
    root.style.setProperty('--h', `${height}px`);
  });

  const stop = on('graphics', (state) => {
    const widget = state.widgets.find((w) => w.id === id);
    if (!widget) {
      // Deleted: nothing is shown.
      instance?.destroy();
      instance = null;
      type = null;
      root.replaceChildren();
      root.hidden = true;
      return;
    }
    root.hidden = false;
    if (widget.type !== type) {
      instance?.destroy();
      root.replaceChildren();
      type = widget.type;
      instance = TYPES[type].create(root);
    }
    const key = JSON.stringify(widget.settings);
    if (key === lastKey) return;
    lastKey = key;
    const { panel, fadeFrom, align, scale } = widget.settings;
    root.dataset.type = type;
    root.dataset.panel = panel;
    root.dataset.fade = fadeFrom;
    root.dataset.align = align;
    root.style.setProperty('--scale', String(scale));
    instance.update(widget.settings);
  });

  return {
    destroy() {
      stop();
      stopSize();
      instance?.destroy();
      root.remove();
    },
  };
}
