// Broadcast widgets and scene layouts, shared by the server, the graphics pages and the
// dashboard.
//
// A widget is one piece of the graphics (the schedule, the incentives, a line of text) with its
// own settings. It can be its own OBS Browser source at /widgets/<id>, where it fills whatever
// size the source is, or be placed in a scene: a saved 1920×1080 layout of widgets, shown at
// /graphics/scene/<id>. The same widget can be in several scenes and stay in step everywhere.

import { cleanText } from './model.js';

export const MAX_WIDGETS = 60;
export const MAX_SCENES = 30;
export const MAX_SCENE_ITEMS = 30;
export const STAGE = { width: 1920, height: 1080 };

/*
  Each widget type's settings, which the dashboard turns into controls. Kinds:
  choice (choices: [value, label]), toggle, number (min, max, step), text (max), range (min, max, step).
  Every type also has the look settings in LOOK.
*/
export const WIDGET_TYPES = {
  schedule: {
    label: 'Schedule',
    about: 'Next Segment, then the Future runs after it.',
    size: { width: 600, height: 920 },
    settings: [
      { key: 'layout', kind: 'choice', label: 'Layout', choices: [['vertical', 'Vertical: a sidebar'], ['horizontal', 'Horizontal: a strip']], default: 'vertical' },
      { key: 'later', kind: 'number', label: 'Runs after Next Segment', min: 0, max: 4, step: 1, default: 4 },
      { key: 'heading', kind: 'text', label: 'Heading', max: 60, default: '', placeholder: 'The theme\'s "Up next"' },
      { key: 'showEstimate', kind: 'toggle', label: 'Estimates', default: true },
      { key: 'showCategory', kind: 'toggle', label: 'Categories', default: true },
      { key: 'showPerformers', kind: 'toggle', label: 'Performers', default: true },
      { key: 'showPronouns', kind: 'toggle', label: 'Pronouns', default: true },
    ],
  },
  incentives: {
    label: 'Incentives',
    about: 'The open incentives and bid wars from Tiltify, taking turns.',
    size: { width: 760, height: 230 },
    settings: [
      { key: 'seconds', kind: 'number', label: 'Seconds each', min: 4, max: 60, step: 1, default: 10 },
      { key: 'showTargets', kind: 'toggle', label: 'Incentives (targets)', default: true },
      { key: 'showPolls', kind: 'toggle', label: 'Bid wars', default: true },
      { key: 'fallback', kind: 'choice', label: 'With none open', choices: [['messages', 'Show ticker messages'], ['total', 'Show the donation total'], ['hide', 'Hide']], default: 'messages' },
    ],
  },
  text: {
    label: 'Text',
    about: 'Words of your own, like a heading or a "be right back".',
    size: { width: 800, height: 140 },
    settings: [
      { key: 'text', kind: 'text', label: 'Text', max: 200, default: 'Be right back' },
      { key: 'style', kind: 'choice', label: 'Style', choices: [['display', 'Heading'], ['body', 'Text'], ['label', 'Small label']], default: 'display' },
    ],
  },
};

// The look settings every widget has.
export const LOOK = [
  { key: 'panel', kind: 'choice', label: 'Background', choices: [['fade', 'Fade in from an edge'], ['box', 'Box'], ['none', 'None']], default: 'fade' },
  { key: 'fadeFrom', kind: 'choice', label: 'Fade from', choices: [['right', 'Right'], ['left', 'Left'], ['bottom', 'Bottom'], ['top', 'Top']], default: 'right' },
  { key: 'align', kind: 'choice', label: 'Text alignment', choices: [['start', 'Left'], ['center', 'Center'], ['end', 'Right']], default: 'start' },
  { key: 'scale', kind: 'range', label: 'Text size', min: 0.6, max: 1.8, step: 0.05, default: 1 },
];

// Defaults that differ from LOOK's, by type.
const LOOK_DEFAULTS = {
  incentives: { panel: 'box' },
  text: { panel: 'none', align: 'center' },
};

export const settingsFor = (type) => [...(WIDGET_TYPES[type]?.settings ?? []), ...LOOK];

function cleanSetting(setting, value, fallback) {
  switch (setting.kind) {
    case 'choice': return setting.choices.some(([v]) => v === value) ? value : fallback;
    case 'toggle': return typeof value === 'boolean' ? value : fallback;
    case 'text': return typeof value === 'string' ? cleanText(value, setting.max ?? 200) : fallback;
    case 'number':
    case 'range': {
      const n = Number(value);
      if (value === null || value === '' || !Number.isFinite(n)) return fallback;
      const clamped = Math.min(setting.max, Math.max(setting.min, n));
      return setting.kind === 'number' ? Math.round(clamped) : Math.round(clamped * 100) / 100;
    }
    default: return fallback;
  }
}

export function defaultSettings(type) {
  return Object.fromEntries(settingsFor(type).map((s) => [s.key, LOOK_DEFAULTS[type]?.[s.key] ?? s.default]));
}

const cleanId = (value) => cleanText(value, 64).replace(/[^\w-]/g, '');

// { id, type, name, settings }, or null if it isn't a widget.
export function normalizeWidget(raw) {
  const r = raw !== null && typeof raw === 'object' ? raw : {};
  const id = cleanId(r.id);
  if (!id || !WIDGET_TYPES[r.type]) return null;
  const defaults = defaultSettings(r.type);
  const given = r.settings !== null && typeof r.settings === 'object' ? r.settings : {};
  return {
    id,
    type: r.type,
    name: cleanText(r.name, 60) || WIDGET_TYPES[r.type].label,
    settings: Object.fromEntries(settingsFor(r.type).map((s) => [s.key, cleanSetting(s, given[s.key], defaults[s.key])])),
  };
}

const MIN_ITEM = 40;
const clampInt = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(Math.min(max, Math.max(min, n))) : fallback;
};

// A widget placed in a scene: { id, widget, x, y, width, height }, in stage pixels, kept on the stage.
export function normalizeSceneItem(raw) {
  const r = raw !== null && typeof raw === 'object' ? raw : {};
  const id = cleanId(r.id);
  const widget = cleanId(r.widget);
  if (!id || !widget) return null;
  const width = clampInt(r.width, MIN_ITEM, STAGE.width, 400);
  const height = clampInt(r.height, MIN_ITEM, STAGE.height, 300);
  return {
    id,
    widget,
    x: clampInt(r.x, 0, STAGE.width - width, 0),
    y: clampInt(r.y, 0, STAGE.height - height, 0),
    width,
    height,
  };
}

// { id, name, items }. Items are drawn in order, so later ones are in front.
export function normalizeScene(raw) {
  const r = raw !== null && typeof raw === 'object' ? raw : {};
  const id = cleanId(r.id);
  if (!id) return null;
  const items = (Array.isArray(r.items) ? r.items : []).map(normalizeSceneItem).filter(Boolean).slice(0, MAX_SCENE_ITEMS);
  return { id, name: cleanText(r.name, 60) || 'Scene', items };
}

// The widgets and the scene a new install starts with: Up next, with the camera filling the
// screen under it in OBS, the schedule down the right and an incentive card at the bottom left.
export function starterLayout() {
  const schedule = { id: 'up-next-schedule', type: 'schedule', name: 'Schedule', settings: defaultSettings('schedule') };
  const incentives = { id: 'up-next-incentives', type: 'incentives', name: 'Incentives', settings: defaultSettings('incentives') };
  return {
    widgets: [schedule, incentives],
    scenes: [{
      id: 'up-next',
      name: 'Up next',
      items: [
        { id: 'schedule', widget: schedule.id, x: 1200, y: 0, width: 720, height: 1000 },
        { id: 'incentives', widget: incentives.id, x: 56, y: 744, width: 760, height: 212 },
      ],
    }],
  };
}

/* ---------- What widgets show ---------- */

export const joinNames = (names) => (names.length > 2 ? `${names.slice(0, -1).join(', ')} & ${names.at(-1)}` : names.join(' & '));

// The schedule: { next, later }. next is Next Segment, or the first Future run when Next Segment
// is empty; later is the Future runs after it. Each is
// { type, name, category, estimate, performers: [{ name, pronouns }] }.
export function scheduleSlots(live) {
  const slot = (run, performers) => ({
    type: run.type ?? '',
    name: run.name,
    category: run.category ?? '',
    estimate: run.estimate ?? '',
    performers,
  });
  const runs = [];
  if (live?.next?.name) {
    runs.push(slot(live.next, (live.next.performers ?? []).filter((p) => p.name).map((p) => ({ name: p.name, pronouns: p.pronouns ?? '' }))));
  }
  for (const run of live?.future ?? []) {
    if (!run.name) continue;
    // Future runs list performers as one line: "A, B" or "A vs B".
    const names = String(run.performers ?? '').split(/\s*,\s*/).map((n) => cleanText(n, 100)).filter(Boolean);
    runs.push(slot(run, names.map((name) => ({ name, pronouns: '' }))));
  }
  return { next: runs[0] ?? null, later: runs.slice(1) };
}

// Incentives still taking donations: targets not yet met, and bid wars with options. Tiltify only
// sends ones that are active and haven't ended.
export function openIncentives(incentives, { targets = true, polls = true } = {}) {
  return (incentives ?? []).filter((item) => (item.kind === 'poll'
    ? polls && item.options?.length > 0
    : targets && item.goal > 0 && item.raised < item.goal));
}
