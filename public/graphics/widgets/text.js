// The Text widget: words of your own, sized to fill the box.

import { make, fitText, watchSize } from './util.js';

const MAX_SIZE = { display: 120, body: 64, label: 36 };

export function create(root) {
  const el = make('p', 'txt');
  root.append(el);
  let settings = null;

  const fit = () => {
    if (!settings) return;
    fitText(el, Math.round(MAX_SIZE[settings.style] * settings.scale), 10);
  };
  const stops = [watchSize(root, fit)];
  // The theme's fonts change the size text needs.
  document.fonts?.addEventListener?.('loadingdone', fit);

  return {
    update(next) {
      settings = next;
      el.dataset.style = next.style;
      el.textContent = next.text;
      root.dataset.empty = String(!next.text);
      fit();
    },
    destroy() {
      for (const stop of stops) stop();
      document.fonts?.removeEventListener?.('loadingdone', fit);
    },
  };
}
