// The Graphics tab's scene and widget editor. A scene's widgets are drawn as boxes over a live
// preview of the scene: drag one to move it, drag a corner to resize it, and every change is saved
// as it happens, so the scene in OBS follows along. The panel beside the preview changes the
// selected widget's settings, which apply wherever that widget is shown.

import { MAX_SCENE_ITEMS, STAGE, WIDGET_TYPES, settingsFor } from '/shared/widgets.js';

const $ = (selector, root = document) => root.querySelector(selector);
const SAVE_EVERY_MS = 60;   // how often a drag is saved, so OBS follows smoothly
const SNAP_SCREEN_PX = 8;   // how close an edge has to come to a guide to snap to it
const OMNIBAR_TOP = 1000;   // the Omnibar covers the bottom 80px of the stage
const CORNERS = ['nw', 'ne', 'sw', 'se'];

const remember = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Not kept: fine. */
  }
};
const recall = (key, fallback) => {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
};

const make = (tag, props = {}, children = []) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
};

export function createLayoutEditor({ request, toast, confirmAction }) {
  const canvas = $('#layout-canvas');
  const itemsLayer = $('#layout-items');
  const inspector = $('#layout-inspector');
  let graphics = null;
  let sceneId = recall('layout-scene', '');
  let selected = null; // { widgetId, itemId? }
  let drag = null;     // the pointer drag going on
  let draft = null;    // this scene's items as changed here, until the server has the change
  let saveTimer = null;
  let saving = Promise.resolve();

  const scene = () => graphics?.scenes.find((s) => s.id === sceneId) ?? null;
  const items = () => draft ?? scene()?.items ?? [];
  const widgetById = (id) => graphics?.widgets.find((w) => w.id === id) ?? null;
  const scale = () => canvas.clientWidth / STAGE.width;
  const typeLabel = (widget) => WIDGET_TYPES[widget.type]?.label ?? widget.type;

  /* ---------- Saving ---------- */

  async function saveScene(nextItems, { now = false } = {}) {
    draft = nextItems;
    clearTimeout(saveTimer);
    const send = () => {
      const current = scene();
      if (!current) return Promise.resolve();
      saving = request('graphics:scene-save', { id: current.id, items: draft })
        .catch((err) => toast(`Scene not saved: ${err.message}`, 'error'));
      return saving;
    };
    if (now) {
      await send();
      // The server has this change now; its copy is shown from here on.
      if (!drag) {
        draft = null;
        render(graphics);
      }
    } else {
      saveTimer = setTimeout(send, SAVE_EVERY_MS);
    }
  }

  const settingTimers = new Map();
  function saveSetting(widget, key, value) {
    clearTimeout(settingTimers.get(key));
    settingTimers.set(key, setTimeout(() => {
      request('graphics:widget-save', { id: widget.id, settings: { [key]: value } })
        .catch((err) => toast(`Not saved: ${err.message}`, 'error'));
    }, 150));
  }

  /* ---------- Scene picker and address ---------- */

  function renderSceneBar() {
    const select = $('#layout-scene');
    select.replaceChildren(...graphics.scenes.map((s) => new Option(s.name, s.id)));
    select.disabled = !graphics.scenes.length;
    select.value = sceneId;
    const current = scene();
    $('#layout-scene-rename').disabled = !current;
    $('#layout-scene-delete').disabled = !current;
    $('#layout-scene-url').value = current ? new URL(`/graphics/scene/${current.id}`, location.origin).href : '';
    const preview = $('#layout-preview');
    const src = current ? `/graphics/scene/${encodeURIComponent(current.id)}` : 'about:blank';
    if (preview.getAttribute('src') !== src) preview.setAttribute('src', src);
  }

  /* ---------- The boxes over the preview ---------- */

  function renderItems() {
    // The box with focus gets it back once the boxes are redrawn.
    const focused = document.activeElement?.closest?.('.layout-item')?.dataset.id;
    const list = items();
    const empty = $('#layout-empty');
    empty.hidden = Boolean(scene() && list.length);
    empty.textContent = !scene() ? 'There are no scenes yet. Make one with New scene.' : 'Nothing in this scene yet. Add a widget below.';
    itemsLayer.replaceChildren(...list.map((item, order) => {
      const widget = widgetById(item.widget);
      const box = make('div', { className: 'layout-item', tabIndex: 0 });
      box.dataset.id = item.id;
      box.dataset.selected = String(selected?.itemId === item.id);
      box.setAttribute('role', 'button');
      box.setAttribute('aria-label', `${widget?.name ?? 'Widget'}: ${item.x}, ${item.y}, ${item.width} by ${item.height}${order === list.length - 1 ? ', in front' : ''}`);
      place(box, item);
      box.append(make('span', { className: 'layout-item-name', textContent: widget?.name ?? 'Deleted widget' }));
      for (const corner of CORNERS) {
        const handle = make('span', { className: 'layout-handle' });
        handle.dataset.corner = corner;
        box.append(handle);
      }
      return box;
    }));
    if (focused) itemsLayer.querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }

  function markSelected() {
    for (const box of itemsLayer.children) box.dataset.selected = String(selected?.itemId === box.dataset.id);
  }

  function place(box, item) {
    Object.assign(box.style, {
      left: `${(item.x / STAGE.width) * 100}%`,
      top: `${(item.y / STAGE.height) * 100}%`,
      width: `${(item.width / STAGE.width) * 100}%`,
      height: `${(item.height / STAGE.height) * 100}%`,
    });
  }

  /* ---------- Dragging and snapping ---------- */

  // Moves the dragged edges to the nearest guide within reach: the stage's edges and middle, the
  // top of the Omnibar, and the edges and middles of the other widgets.
  function snap(rect, moving, others) {
    if (!$('#layout-snap').checked) return { rect, guides: [] };
    const reach = SNAP_SCREEN_PX / scale();
    const lines = {
      x: [0, STAGE.width / 2, STAGE.width, ...others.flatMap((o) => [o.x, o.x + o.width / 2, o.x + o.width])],
      y: [0, STAGE.height / 2, OMNIBAR_TOP, STAGE.height, ...others.flatMap((o) => [o.y, o.y + o.height / 2, o.y + o.height])],
    };
    const nearest = (values, targets) => {
      let best = null;
      for (const value of values) {
        for (const line of targets) {
          const d = line - value.at;
          if (Math.abs(d) <= reach && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, line, edge: value.edge };
        }
      }
      return best;
    };
    const out = { ...rect };
    const guides = [];
    const edges = (axis) => {
      const [start, size] = axis === 'x' ? ['x', 'width'] : ['y', 'height'];
      const all = [{ edge: 'start', at: out[start] }, { edge: 'middle', at: out[start] + out[size] / 2 }, { edge: 'end', at: out[start] + out[size] }];
      return all.filter((e) => moving[axis].includes(e.edge));
    };
    for (const axis of ['x', 'y']) {
      const best = nearest(edges(axis), lines[axis]);
      if (!best) continue;
      const [start, size] = axis === 'x' ? ['x', 'width'] : ['y', 'height'];
      if (moving.mode === 'move') out[start] += best.d;
      else if (best.edge === 'start') {
        out[start] += best.d;
        out[size] -= best.d;
      } else out[size] += best.d;
      guides.push({ axis, at: best.line });
    }
    return { rect: out, guides };
  }

  function showGuides(guides) {
    for (const old of canvas.querySelectorAll('.layout-guide')) old.remove();
    for (const guide of guides) {
      const line = make('span', { className: `layout-guide is-${guide.axis}` });
      if (guide.axis === 'x') line.style.left = `${(guide.at / STAGE.width) * 100}%`;
      else line.style.top = `${(guide.at / STAGE.height) * 100}%`;
      canvas.append(line);
    }
  }

  const clampRect = (r) => {
    const width = Math.round(Math.min(STAGE.width, Math.max(40, r.width)));
    const height = Math.round(Math.min(STAGE.height, Math.max(40, r.height)));
    return {
      x: Math.round(Math.min(STAGE.width - width, Math.max(0, r.x))),
      y: Math.round(Math.min(STAGE.height - height, Math.max(0, r.y))),
      width,
      height,
    };
  };

  itemsLayer.addEventListener('pointerdown', (e) => {
    const box = e.target.closest('.layout-item');
    if (!box || e.button !== 0) return;
    e.preventDefault();
    const item = items().find((i) => i.id === box.dataset.id);
    if (!item) return;
    select({ widgetId: item.widget, itemId: item.id });
    box.focus({ preventScroll: true });
    const corner = e.target.closest('.layout-handle')?.dataset.corner ?? null;
    drag = { id: item.id, corner, start: { ...item }, x: e.clientX, y: e.clientY, pointer: e.pointerId, moved: false };
    draft = items().map((i) => ({ ...i }));
    itemsLayer.setPointerCapture(e.pointerId);
    canvas.dataset.dragging = corner ? 'resize' : 'move';
  });

  itemsLayer.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const dx = (e.clientX - drag.x) / scale();
    const dy = (e.clientY - drag.y) / scale();
    if (!drag.moved && Math.hypot(dx, dy) * scale() < 3) return;
    drag.moved = true;
    const s = drag.start;
    let rect;
    let moving;
    if (!drag.corner) {
      rect = { ...s, x: s.x + dx, y: s.y + dy };
      moving = { mode: 'move', x: ['start', 'middle', 'end'], y: ['start', 'middle', 'end'] };
    } else {
      const west = drag.corner.includes('w');
      const north = drag.corner.includes('n');
      rect = {
        x: west ? s.x + Math.min(dx, s.width - 40) : s.x,
        y: north ? s.y + Math.min(dy, s.height - 40) : s.y,
        width: west ? s.width - Math.min(dx, s.width - 40) : s.width + dx,
        height: north ? s.height - Math.min(dy, s.height - 40) : s.height + dy,
      };
      moving = { mode: 'resize', x: [west ? 'start' : 'end'], y: [north ? 'start' : 'end'] };
    }
    const others = draft.filter((i) => i.id !== drag.id);
    const snapped = e.altKey ? { rect, guides: [] } : snap(rect, moving, others);
    const next = clampRect(snapped.rect);
    showGuides(snapped.guides);
    draft = draft.map((i) => (i.id === drag.id ? { ...i, ...next } : i));
    place(itemsLayer.querySelector(`[data-id="${CSS.escape(drag.id)}"]`), next);
    updatePositionFields();
    saveScene(draft);
  });

  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const { moved } = drag;
    drag = null;
    delete canvas.dataset.dragging;
    showGuides([]);
    if (moved) saveScene(draft, { now: true });
    else {
      draft = null;
      render(graphics);
    }
  };
  itemsLayer.addEventListener('pointerup', endDrag);
  itemsLayer.addEventListener('pointercancel', endDrag);

  // Arrow keys nudge the selected widget; Delete takes it out of the scene; Escape deselects.
  itemsLayer.addEventListener('keydown', (e) => {
    const box = e.target.closest('.layout-item');
    if (!box) return;
    const item = items().find((i) => i.id === box.dataset.id);
    const step = e.shiftKey ? 10 : 1;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[e.key]) {
      e.preventDefault();
      const [mx, my] = moves[e.key];
      const next = clampRect({ ...item, x: item.x + mx, y: item.y + my });
      saveScene(items().map((i) => (i.id === item.id ? { ...i, ...next } : i)));
      place(box, next);
      updatePositionFields();
      clearTimeout(box.nudgeDone);
      box.nudgeDone = setTimeout(() => saveScene(draft, { now: true }), 400);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeItem(item.id);
    } else if (e.key === 'Escape') {
      select(null);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      select({ widgetId: item.widget, itemId: item.id });
    }
  });

  // A click on the preview away from any widget deselects.
  canvas.addEventListener('pointerdown', (e) => {
    if (e.target === itemsLayer) select(null);
  });

  /* ---------- Adding and removing ---------- */

  function renderAddMenu() {
    const menu = $('#layout-add-widget');
    const fresh = make('optgroup', { label: 'New widget' }, Object.entries(WIDGET_TYPES).map(([type, t]) => new Option(`New ${t.label.toLowerCase()} widget`, `new:${type}`)));
    const inScene = new Set(items().map((i) => i.widget));
    const existing = graphics.widgets.length
      ? [make('optgroup', { label: 'Widgets you have' }, graphics.widgets.map((w) => new Option(`${w.name} (${typeLabel(w)})${inScene.has(w.id) ? ', already here' : ''}`, `widget:${w.id}`)))]
      : [];
    const value = menu.value;
    menu.replaceChildren(fresh, ...existing);
    if ([...menu.options].some((o) => o.value === value)) menu.value = value;
    const full = items().length >= MAX_SCENE_ITEMS;
    menu.disabled = !scene() || full;
    $('#layout-add button').disabled = !scene() || full;
  }

  $('#layout-add').addEventListener('submit', async (e) => {
    e.preventDefault();
    const current = scene();
    if (!current) return;
    const [kind, id] = $('#layout-add-widget').value.split(':');
    try {
      let widget = widgetById(id);
      if (kind === 'new') ({ widget } = await request('graphics:widget-save', { type: id }));
      const size = WIDGET_TYPES[widget.type].size;
      // New widgets go in the middle, above the Omnibar, so they're easy to find.
      const item = { id: crypto.randomUUID(), widget: widget.id, ...clampRect({ x: (STAGE.width - size.width) / 2, y: (OMNIBAR_TOP - size.height) / 2, ...size }) };
      selected = { widgetId: widget.id, itemId: item.id };
      await saveScene([...items(), item], { now: true });
      toast(`${widget.name} added to ${current.name}.`);
    } catch (err) {
      toast(`Not added: ${err.message}`, 'error');
    }
  });

  function removeItem(itemId) {
    const item = items().find((i) => i.id === itemId);
    if (!item) return;
    if (selected?.itemId === itemId) selected = { widgetId: item.widget };
    saveScene(items().filter((i) => i.id !== itemId), { now: true });
    toast(`${widgetById(item.widget)?.name ?? 'Widget'} taken out of ${scene()?.name}. It's still in All widgets.`);
  }

  function restack(itemId, step) {
    const list = [...items()];
    const from = list.findIndex((i) => i.id === itemId);
    const to = from + step;
    if (from < 0 || to < 0 || to >= list.length) return;
    [list[from], list[to]] = [list[to], list[from]];
    saveScene(list, { now: true });
  }

  /* ---------- Scenes ---------- */

  // Asks for a name in the name dialog. Resolves with it, or null if cancelled.
  function askName({ title, value = '', confirm }) {
    const dialog = $('#name-dialog');
    const form = $('#name-form');
    $('#name-dialog-title').textContent = title;
    $('#name-ok').textContent = confirm;
    $('#name-error').hidden = true;
    form.elements.name.value = value;
    dialog.showModal();
    form.elements.name.select();
    return new Promise((resolve) => {
      const done = (e) => {
        if (e.submitter?.value !== 'save') return;
        const name = form.elements.name.value.trim();
        if (!name) {
          e.preventDefault();
          $('#name-error').textContent = 'Give it a name.';
          $('#name-error').hidden = false;
          return;
        }
        resolve(name);
      };
      form.addEventListener('submit', done);
      dialog.addEventListener('close', () => {
        form.removeEventListener('submit', done);
        resolve(null);
      }, { once: true });
    });
  }

  $('#layout-scene').addEventListener('change', (e) => {
    sceneId = e.target.value;
    remember('layout-scene', sceneId);
    selected = null;
    draft = null;
    render(graphics);
  });

  $('#layout-scene-new').addEventListener('click', async () => {
    const name = await askName({ title: 'New scene', confirm: 'Make scene' });
    if (!name) return;
    try {
      const { scene: made } = await request('graphics:scene-save', { name, items: [] });
      sceneId = made.id;
      remember('layout-scene', sceneId);
      selected = null;
      render(graphics);
      toast(`${made.name} made. Add widgets to it below.`);
    } catch (err) {
      toast(`Not made: ${err.message}`, 'error');
    }
  });

  $('#layout-scene-rename').addEventListener('click', async () => {
    const current = scene();
    const name = await askName({ title: `Rename ${current.name}`, value: current.name, confirm: 'Rename' });
    if (!name || name === current.name) return;
    try {
      await request('graphics:scene-save', { id: current.id, name });
    } catch (err) {
      toast(`Not renamed: ${err.message}`, 'error');
    }
  });

  $('#layout-scene-delete').addEventListener('click', async () => {
    const current = scene();
    const confirmed = await confirmAction({
      title: `Delete ${current.name}?`,
      body: 'Its address stops working in OBS. The widgets in it are kept, in All widgets.',
      confirm: 'Delete scene',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await request('graphics:scene-delete', { id: current.id });
      toast(`Deleted ${current.name}.`);
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  /* ---------- The selected widget ---------- */

  function select(next) {
    selected = next;
    markSelected();
    renderInspector({ force: true });
    renderWidgetList();
  }

  function field(setting, value, widget) {
    const id = `layout-set-${setting.key}`;
    const save = (v) => saveSetting(widget, setting.key, v);
    if (setting.kind === 'toggle') {
      const input = make('input', { type: 'checkbox', id, checked: value });
      input.addEventListener('change', () => save(input.checked));
      return make('label', { className: 'check-row' }, [input, ` ${setting.label}`]);
    }
    let input;
    if (setting.kind === 'choice') {
      input = make('select', { id }, setting.choices.map(([v, label]) => new Option(label, v)));
      input.value = value;
      input.addEventListener('change', () => {
        save(input.value);
        // Some settings only apply with others (where a fade comes from, for one).
        if (setting.key === 'panel') inspector.querySelector('[data-setting="fadeFrom"]').hidden = input.value !== 'fade';
      });
    } else if (setting.kind === 'range') {
      input = make('input', { type: 'range', id, min: setting.min, max: setting.max, step: setting.step, value });
      const out = make('output', { textContent: `${Math.round(value * 100)}%` });
      input.addEventListener('input', () => {
        out.textContent = `${Math.round(input.value * 100)}%`;
        save(Number(input.value));
      });
      const label = make('label', { className: 'layout-range' }, [setting.label, make('span', {}, [input, out])]);
      label.dataset.setting = setting.key;
      return label;
    } else {
      input = make('input', setting.kind === 'number'
        ? { type: 'number', id, min: setting.min, max: setting.max, step: setting.step, value }
        : { id, maxLength: setting.max ?? 200, value, placeholder: setting.placeholder ?? '' });
      input.addEventListener(setting.kind === 'number' ? 'change' : 'input', () => save(setting.kind === 'number' ? Number(input.value) : input.value));
    }
    const label = make('label', {}, [setting.label, input]);
    label.dataset.setting = setting.key;
    return label;
  }

  function positionFields(item) {
    const group = make('div', { className: 'layout-position' });
    for (const [key, label] of [['x', 'X'], ['y', 'Y'], ['width', 'Width'], ['height', 'Height']]) {
      const input = make('input', { type: 'number', step: 1, value: item[key], className: 'layout-pos' });
      input.dataset.key = key;
      input.addEventListener('change', () => {
        const current = items().find((i) => i.id === item.id);
        const next = clampRect({ ...current, [key]: Number(input.value) });
        saveScene(items().map((i) => (i.id === item.id ? { ...i, ...next } : i)), { now: true });
      });
      group.append(make('label', {}, [label, input]));
    }
    return group;
  }

  function updatePositionFields() {
    const item = items().find((i) => i.id === selected?.itemId);
    if (!item) return;
    for (const input of inspector.querySelectorAll('.layout-pos')) {
      if (document.activeElement !== input) input.value = item[input.dataset.key];
    }
    const size = inspector.querySelector('.layout-solo-size');
    if (size) size.textContent = `${item.width} × ${item.height}`;
  }

  function renderInspector({ force = false } = {}) {
    const widget = selected && widgetById(selected.widgetId);
    if (selected && !widget) selected = null;
    const item = selected?.itemId ? items().find((i) => i.id === selected.itemId) : null;
    // Fields being changed aren't rebuilt under the cursor.
    if (!force && widget && inspector.dataset.widget === widget.id && inspector.contains(document.activeElement)) {
      updatePositionFields();
      return;
    }
    inspector.dataset.widget = widget?.id ?? '';
    if (!widget) {
      inspector.replaceChildren(make('p', { className: 'layout-inspector-hint', textContent: 'Select a widget on the preview, or in All widgets below, to change it.' }));
      return;
    }

    const name = make('input', { id: 'layout-widget-name', value: widget.name, maxLength: 60 });
    name.addEventListener('change', () => request('graphics:widget-save', { id: widget.id, name: name.value }).catch((err) => toast(err.message, 'error')));
    const parts = [
      make('p', { className: 'layout-inspector-type', textContent: `${typeLabel(widget)} widget. ${WIDGET_TYPES[widget.type].about}` }),
      make('label', {}, ['Name', name]),
    ];

    if (item) {
      const forward = make('button', { type: 'button', className: 'btn small', textContent: 'Bring forward' });
      const back = make('button', { type: 'button', className: 'btn small', textContent: 'Send back' });
      const remove = make('button', { type: 'button', className: 'btn small danger', textContent: 'Take out of scene' });
      const list = items();
      const at = list.findIndex((i) => i.id === item.id);
      forward.disabled = at === list.length - 1;
      back.disabled = at === 0;
      forward.addEventListener('click', () => restack(item.id, 1));
      back.addEventListener('click', () => restack(item.id, -1));
      remove.addEventListener('click', () => removeItem(item.id));
      parts.push(make('fieldset', { className: 'layout-group' }, [
        make('legend', { textContent: `In ${scene()?.name}` }),
        positionFields(item),
        make('div', { className: 'layout-buttons' }, [forward, back, remove]),
      ]));
    }

    const type = WIDGET_TYPES[widget.type];
    const shows = type.settings.map((s) => field(s, widget.settings[s.key], widget));
    const look = settingsFor(widget.type).filter((s) => !type.settings.includes(s)).map((s) => field(s, widget.settings[s.key], widget));
    parts.push(
      make('fieldset', { className: 'layout-group' }, [make('legend', { textContent: 'Shows' }), ...shows]),
      make('fieldset', { className: 'layout-group' }, [make('legend', { textContent: 'Look' }), ...look]),
    );

    // On its own in OBS: its address, and the source size that matches how it looks here.
    const size = item ?? type.size;
    const url = make('input', { id: 'layout-widget-url', readOnly: true, spellcheck: false, value: new URL(`/widgets/${widget.id}`, location.origin).href });
    url.addEventListener('focus', () => url.select());
    const copy = make('button', { type: 'button', className: 'btn copy-btn', innerHTML: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg><span>Copy</span>' });
    copy.dataset.copy = 'layout-widget-url';
    copy.dataset.copyName = `${widget.name}'s address`;
    copy.setAttribute('aria-label', `Copy ${widget.name}'s address`);
    const sizeText = make('strong', { className: 'layout-solo-size', textContent: `${size.width} × ${size.height}` });
    parts.push(make('fieldset', { className: 'layout-group' }, [
      make('legend', { textContent: 'On its own in OBS' }),
      make('div', { className: 'copy-field' }, [url, copy]),
      make('p', { className: 'layout-solo' }, ['For the same look, make the Browser source ', sizeText, item ? ', its size in this scene.' : '.']),
    ]));

    const del = make('button', { type: 'button', className: 'btn danger', textContent: 'Delete widget' });
    del.addEventListener('click', () => deleteWidget(widget));
    parts.push(make('div', { className: 'layout-inspector-foot' }, [del]));

    inspector.replaceChildren(...parts);
    const fadeFrom = inspector.querySelector('[data-setting="fadeFrom"]');
    if (fadeFrom) fadeFrom.hidden = widget.settings.panel !== 'fade';
  }

  async function deleteWidget(widget) {
    const usedIn = graphics.scenes.filter((s) => s.items.some((i) => i.widget === widget.id)).map((s) => s.name);
    const confirmed = await confirmAction({
      title: `Delete ${widget.name}?`,
      body: `${usedIn.length ? `It's taken out of ${usedIn.join(', ')}, and its` : 'Its'} address stops working in OBS. This can't be undone.`,
      confirm: 'Delete widget',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await request('graphics:widget-delete', { id: widget.id });
      if (selected?.widgetId === widget.id) selected = null;
      toast(`Deleted ${widget.name}.`);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  /* ---------- All widgets ---------- */

  function renderWidgetList() {
    const list = $('#layout-widgets');
    if (!graphics.widgets.length) {
      list.replaceChildren(make('li', { className: 'layout-widgets-empty', textContent: 'No widgets yet. Add one to a scene above.' }));
      return;
    }
    list.replaceChildren(...graphics.widgets.map((widget) => {
      const usedIn = graphics.scenes.filter((s) => s.items.some((i) => i.widget === widget.id)).map((s) => s.name);
      const edit = make('button', { type: 'button', className: 'btn small', textContent: 'Change' });
      edit.setAttribute('aria-label', `Change ${widget.name}`);
      edit.addEventListener('click', () => {
        const item = items().find((i) => i.widget === widget.id);
        select({ widgetId: widget.id, itemId: item?.id });
        inspector.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
      });
      const li = make('li', { className: 'layout-widget' }, [
        make('div', { className: 'layout-widget-about' }, [
          make('strong', { textContent: widget.name }),
          // The kind is left out when the name already says it.
          make('small', { textContent: `${widget.name === typeLabel(widget) ? '' : `${typeLabel(widget)}. `}${usedIn.length ? `In ${usedIn.join(', ')}.` : 'Not in a scene.'}` }),
        ]),
        edit,
      ]);
      li.dataset.selected = String(selected?.widgetId === widget.id);
      return li;
    }));
  }

  /* ---------- Preview options ---------- */

  const omnibarToggle = $('#layout-show-omnibar');
  omnibarToggle.checked = recall('layout-omnibar', 'true') === 'true';
  $('#layout-omnibar').hidden = !omnibarToggle.checked;
  omnibarToggle.addEventListener('change', () => {
    $('#layout-omnibar').hidden = !omnibarToggle.checked;
    remember('layout-omnibar', String(omnibarToggle.checked));
  });
  const snapToggle = $('#layout-snap');
  snapToggle.checked = recall('layout-snap', 'true') === 'true';
  snapToggle.addEventListener('change', () => remember('layout-snap', String(snapToggle.checked)));

  /* ---------- Rendering ---------- */

  function render(state) {
    graphics = state;
    if (!graphics) return;
    if (!scene()) sceneId = graphics.scenes[0]?.id ?? '';
    renderSceneBar();
    // During a drag the boxes follow the pointer, not the server's copy.
    if (!drag && !draft) renderItems();
    renderAddMenu();
    renderInspector();
    renderWidgetList();
  }

  return { render };
}
