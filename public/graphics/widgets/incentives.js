// The Incentives widget: the open incentives and bid wars from Tiltify, taking turns. Targets
// show a bar toward their goal and what's left; bid wars show up to four options against the
// leader. Amounts update during an item's turn. With none open it shows the ticker's messages,
// the donation total, or nothing, as set.

import { on, onTheme } from '../graphics.js';
import { DEFAULT_LABELS, formatMoney } from '/shared/graphics.js';
import { openIncentives } from '/shared/widgets.js';
import { make } from './util.js';

const FADE_MS = 450;

export function create(root) {
  const box = make('div', 'inc');
  const label = make('p', 'wg-kicker inc-label');
  const stage = make('div', 'inc-stage');
  const dots = make('span', 'inc-dots');
  box.append(label, dots, stage);
  root.append(box);

  let settings = null;
  let theme = null;
  let tiltify = null;
  let omnibar = null;
  let rotation = [];
  let showing = null; // { key, el }
  let timer = null;
  let destroyed = false;

  const money = (value) => formatMoney(value, tiltify?.total?.currency ?? 'USD');
  const labels = () => theme?.labels ?? DEFAULT_LABELS;
  const keyOf = (item) => `${item.kind}:${item.id ?? ''}`;

  function items() {
    const open = openIncentives(tiltify?.incentives, { targets: settings.showTargets, polls: settings.showPolls });
    if (open.length) return open;
    if (settings.fallback === 'messages') {
      const messages = (omnibar?.messages ?? []).filter((m) => m.on).map((m) => ({ kind: 'message', id: m.id, text: m.text }));
      if (messages.length) return messages;
    }
    if (settings.fallback === 'hide') return [];
    return [{ kind: 'total', id: '' }];
  }

  function kicker(item) {
    const l = labels();
    return { poll: l.poll, target: l.incentive, message: l.message }[item.kind] ?? theme?.event ?? '';
  }

  function bar() {
    const el = make('span', 'inc-bar');
    el.append(make('span'));
    return el;
  }

  function build(item) {
    const el = make('div', 'inc-card');
    el.dataset.kind = item.kind;
    if (item.kind === 'target') {
      const amounts = make('p', 'inc-amounts');
      amounts.append(make('span', 'inc-raised'), make('span', 'inc-left'));
      el.append(make('p', 'inc-name', item.name), bar(), amounts);
    } else if (item.kind === 'poll') {
      el.append(make('p', 'inc-name', item.name), make('ol', 'inc-options'));
    } else if (item.kind === 'message') {
      el.append(make('p', 'inc-message', item.text));
    } else {
      const total = make('p', 'inc-total');
      total.append(make('strong'), make('span'));
      el.append(total);
    }
    refresh(el, item);
    return el;
  }

  // Brings a card's amounts and bars up to date. Bars move only once the card is in.
  function refresh(el, item) {
    if (item.kind === 'target') {
      el.querySelector('.inc-raised').replaceChildren(make('strong', '', money(item.raised)), ` of ${money(item.goal)}`);
      el.querySelector('.inc-left').textContent = `${money(Math.max(0, Math.ceil(item.goal - item.raised)))} to go`;
      el.querySelector('.inc-bar').dataset.progress = String(Math.min(1, item.raised / item.goal));
    } else if (item.kind === 'poll') {
      const options = item.options.slice(0, 4);
      const top = options[0]?.raised ?? 0;
      const list = el.querySelector('.inc-options');
      while (list.children.length > options.length) list.lastChild.remove();
      options.forEach((option, i) => {
        let li = list.children[i];
        if (!li) {
          li = make('li', 'inc-option');
          li.append(make('span', 'inc-option-name'), make('span', 'inc-option-amount'), bar());
          list.append(li);
        }
        li.classList.toggle('is-leading', i === 0 && top > 0);
        li.querySelector('.inc-option-name').textContent = option.name;
        li.querySelector('.inc-option-amount').textContent = money(option.raised);
        li.querySelector('.inc-bar').dataset.progress = String(top > 0 ? option.raised / top : 0);
      });
    } else if (item.kind === 'message') {
      el.querySelector('.inc-message').textContent = item.text;
    } else if (item.kind === 'total') {
      el.querySelector('.inc-total strong').textContent = money(tiltify?.total?.value ?? 0);
      el.querySelector('.inc-total span').textContent = omnibar?.totalLabel ?? '';
    }
    if (el.dataset.in) fillBars(el);
  }

  function fillBars(el) {
    el.dataset.in = 'true';
    for (const b of el.querySelectorAll('.inc-bar')) b.firstChild.style.width = `${Number(b.dataset.progress) * 100}%`;
  }

  function renderDots() {
    const at = rotation.findIndex((item) => keyOf(item) === showing?.key);
    dots.replaceChildren(...(rotation.length > 1 ? rotation.map((_, i) => make('span', i === at ? 'is-on' : '')) : []));
  }

  function show(item) {
    const old = showing?.el;
    if (old) {
      old.dataset.state = 'out';
      setTimeout(() => old.remove(), FADE_MS);
    }
    const el = build(item);
    el.dataset.state = 'before';
    stage.append(el);
    showing = { key: keyOf(item), el };
    label.textContent = kicker(item);
    label.hidden = !label.textContent;
    renderDots();
    void el.offsetWidth;
    setTimeout(() => {
      delete el.dataset.state;
      requestAnimationFrame(() => fillBars(el));
    }, old ? FADE_MS * 0.6 : 0);
  }

  function next() {
    clearTimeout(timer);
    const at = rotation.findIndex((item) => keyOf(item) === showing?.key);
    const upcoming = rotation[(at + 1) % rotation.length];
    // A lone item stays put rather than fading out and back in.
    if (upcoming && keyOf(upcoming) !== showing?.key) show(upcoming);
    timer = setTimeout(next, settings.seconds * 1000);
  }

  // New amounts update the card showing; a card whose incentive closed moves on straight away.
  function sync() {
    if (!settings || !theme || destroyed) return;
    rotation = items();
    root.dataset.empty = String(!rotation.length);
    if (!rotation.length) {
      clearTimeout(timer);
      showing?.el.remove();
      showing = null;
      return;
    }
    const current = rotation.find((item) => keyOf(item) === showing?.key);
    if (!current) return next();
    refresh(showing.el, current);
    label.textContent = kicker(current);
    renderDots();
  }

  const stops = [
    on('tiltify', (state) => {
      tiltify = state;
      sync();
    }),
    on('graphics', (state) => {
      omnibar = state.omnibar;
      sync();
    }),
    onTheme((t) => {
      theme = t;
      sync();
    }),
  ];

  return {
    update(nextSettings) {
      const retime = settings && settings.seconds !== nextSettings.seconds;
      settings = nextSettings;
      sync();
      if (retime && showing) {
        clearTimeout(timer);
        timer = setTimeout(next, settings.seconds * 1000);
      }
    },
    destroy() {
      destroyed = true;
      clearTimeout(timer);
      for (const stop of stops) stop();
    },
  };
}
