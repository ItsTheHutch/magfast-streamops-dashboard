// The Schedule widget: Next Segment and the Future runs after it, as a path with a marker for
// each run, Next Segment's lit. Vertical, it's a sidebar; horizontal, a strip. Runs that don't fit
// the box are left off, so it works at any size.

import { on, onTheme } from '../graphics.js';
import { DEFAULT_LABELS } from '/shared/graphics.js';
import { joinNames, scheduleSlots } from '/shared/widgets.js';
import { fitText, make, wait, watchSize } from './util.js';

export function create(root) {
  const box = make('div', 'sch');
  const heading = make('p', 'wg-kicker sch-heading');
  const path = make('ol', 'sch-path');
  box.append(heading, path);
  root.append(box);

  let settings = null;
  let live = null;
  let theme = null;
  let shown = '';
  let changing = false;
  let destroyed = false;

  const slots = () => {
    const { next, later } = scheduleSlots(live);
    return { next, later: later.slice(0, settings.later) };
  };

  function runItem(run, isNext) {
    const s = settings;
    const li = make('li', isNext ? 'sch-run is-next' : 'sch-run');
    li.dataset.type = run.type;
    const body = make('div', 'sch-body');
    body.append(make(isNext ? 'h2' : 'p', 'sch-name', run.name));
    const about = make('p', 'sch-about');
    if (s.showCategory && run.category) about.append(make('span', 'sch-category', run.category));
    if (!isNext && s.showPerformers && run.performers.length) {
      // Hosts are "with", runners "by".
      about.append(make('span', '', `${run.type === 'host' ? 'with' : 'by'} ${joinNames(run.performers.map((p) => p.name))}`));
    }
    // Next Segment's estimate goes with its details, leaving its name the full width.
    if (isNext && s.showEstimate && run.estimate) about.append(make('span', 'sch-estimate', run.estimate));
    if (about.childNodes.length) body.append(about);
    if (isNext && s.showPerformers && run.performers.length) {
      const people = make('ul', 'sch-people');
      for (const p of run.performers) {
        const person = make('li', '', p.name);
        if (s.showPronouns && p.pronouns) person.append(make('small', '', p.pronouns));
        people.append(person);
      }
      body.append(people);
    }
    li.append(make('span', 'sch-node'), body);
    if (!isNext && s.showEstimate && run.estimate) li.append(make('span', 'sch-estimate', run.estimate));
    return li;
  }

  function fill() {
    const { next, later } = slots();
    heading.textContent = settings.heading || (theme?.labels ?? DEFAULT_LABELS).next;
    root.dataset.empty = String(!next);
    path.replaceChildren(...(next ? [runItem(next, true), ...later.map((run) => runItem(run, false))] : []));
    fitLayout();
  }

  // The next run's name steps down in size to fit its lines. A horizontal strip too short for its
  // runs shrinks a little to fit; then runs that still don't fit are left off.
  function fitLayout() {
    const name = path.querySelector('.is-next .sch-name');
    const runs = [...path.children];
    for (const run of runs) run.hidden = false;
    let fit = 1;
    const fitName = () => name && fitText(name, Math.round(56 * settings.scale * fit), Math.round(24 * settings.scale * fit));
    root.style.setProperty('--fit', '1');
    fitName();
    if (settings.layout === 'horizontal') {
      while (fit > 0.6 && path.scrollHeight > path.clientHeight + 1) {
        fit = Math.round((fit - 0.05) * 100) / 100;
        root.style.setProperty('--fit', String(fit));
        fitName();
      }
    }
    const limit = path.getBoundingClientRect();
    for (const run of runs.slice(1)) {
      const r = run.getBoundingClientRect();
      if (r.bottom > limit.bottom + 1 || r.right > limit.right + 1) run.hidden = true;
    }
  }

  // When the schedule moves on, the old one fades out and the new one comes in a run at a time.
  async function show({ animate = true } = {}) {
    if (!settings || !theme || destroyed) return;
    const key = JSON.stringify([slots(), settings, theme.labels]);
    if (key === shown || changing) return;
    const first = !shown;
    shown = key;
    if (first || !animate) {
      fill();
      return;
    }
    changing = true;
    box.dataset.changing = '';
    await wait(380);
    if (destroyed) return;
    fill();
    box.dataset.entering = '';
    void box.offsetWidth;
    delete box.dataset.changing;
    await wait(900);
    delete box.dataset.entering;
    changing = false;
    show();
  }

  const stops = [
    on('live', (state) => {
      live = state;
      show();
    }),
    onTheme((next) => {
      theme = next;
      shown = '';
      show({ animate: false });
    }),
    watchSize(path, () => settings && theme && fitLayout()),
  ];

  return {
    // Settings changed in the dashboard apply at once, without the change animation.
    update(next) {
      settings = next;
      box.dataset.layout = next.layout;
      show({ animate: false });
    },
    destroy() {
      destroyed = true;
      for (const stop of stops) stop();
    },
  };
}
