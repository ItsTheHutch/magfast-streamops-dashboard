// Broadcast graphics, shared by the server, the graphics pages and the dashboard: the theme's
// editable parts, the Omnibar's settings, and what the ticker shows.

import { cleanText } from './model.js';

// The colors a theme can change. Graphics use them as --g-<key>.
export const COLOR_ROLES = [
  { key: 'panel', label: 'Panel', hint: 'Behind text' },
  { key: 'frame', label: 'Frame', hint: 'Borders and ornaments' },
  { key: 'text', label: 'Text', hint: 'Main text' },
  { key: 'accent', label: 'Accent', hint: 'Labels and headings' },
  { key: 'money', label: 'Donation total', hint: 'The amount raised' },
  { key: 'sparkle', label: 'Sparkle', hint: 'Glows and celebrations' },
];

// Fonts a theme can change: its own by default, or one uploaded in Settings.
export const FONT_ROLES = [
  { key: 'display', label: 'Headings', hint: 'Labels, headings and celebrations' },
  { key: 'body', label: 'Text', hint: 'Ticker text and amounts' },
];

// Icons a theme can change: its own by default, or an image uploaded in Settings.
export const ICON_ROLES = [
  { key: 'total', label: 'Donation total', hint: 'In front of the amount raised' },
  { key: 'celebrate', label: 'Milestones', hint: 'Pops up when a milestone is passed' },
];

// Used where a theme doesn't give its own.
export const DEFAULT_LABELS = {
  message: '',
  next: 'Up next',
  later: 'Coming up',
  incentive: 'Incentive',
  poll: 'Bid war',
};

// The Omnibar's own colors: one picked on the Graphics tab, or (null) the theme's color it
// follows, or a fixed default.
export const BAR_COLORS = [
  { key: 'background', label: 'Background', hint: 'Behind everything on the bar', follows: 'panel' },
  { key: 'line', label: 'Top line', hint: 'Along the top edge of the bar', fallback: '#000000' },
  { key: 'separator', label: 'Separators', hint: 'Between the logos, ticker and total', follows: 'frame' },
];

// How thick the line along the top of the Omnibar is, in pixels (0 for no line).
export const LINE_WIDTH = { min: 0, max: 12, default: 2 };

// What divides the logos, the ticker and the total.
export const SEPARATORS = [
  { key: 'diamond', label: 'Line and diamond' },
  { key: 'line', label: 'Line' },
  { key: 'none', label: 'None' },
];

export const MAX_MESSAGES = 50;
export const MAX_MILESTONES = 30;
export const MAX_LOGOS = 30;
export const MAX_TOTAL_ICONS = 12;

// How fast a ticker line too long for the bar slides along, in pixels a second.
export const SCROLL_SPEED = { min: 60, max: 400, default: 170 };

const HEX = /^#[0-9a-f]{6}$/i;
export const isHexColor = (value) => typeof value === 'string' && HEX.test(value);

const asObject = (value) => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {});
const asArray = (value) => (Array.isArray(value) ? value : []);
const clampNumber = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const cleanId = (value) => cleanText(value, 64).replace(/[^\w-]/g, '');

export const MAX_SAVED_THEMES = 30;

// The theme in use: a built-in preset, or a saved theme (which is based on a preset), plus any
// colors or see-through changed from that theme's own.
export function normalizeThemeChoice(raw) {
  const r = asObject(raw);
  const colors = {};
  for (const { key } of COLOR_ROLES) if (isHexColor(r.colors?.[key])) colors[key] = r.colors[key].toLowerCase();
  return {
    preset: cleanId(r.preset),
    saved: cleanId(r.saved) || null,
    colors,
    panelOpacity: r.panelOpacity === null || r.panelOpacity === undefined ? null : clampNumber(r.panelOpacity, 0, 1, null),
  };
}

export function defaultOmnibar() {
  return {
    messages: [],
    showUpcoming: true,
    showIncentives: true,
    itemSeconds: 12,
    scrollSpeed: SCROLL_SPEED.default,
    logoSeconds: 15,
    totalLabel: 'raised for Child\'s Play',
    celebrateTitle: 'MILESTONE ACHIEVED', // shown above a milestone's message and amount when it's celebrated
    milestones: [],
    colors: { background: null, line: null, separator: null },
    lineWidth: LINE_WIDTH.default,
    separator: 'diamond',
  };
}

// Messages: { id, text, on }. Milestones: { id, amount, message, reached }.
export function normalizeOmnibar(raw) {
  const r = asObject(raw);
  const d = defaultOmnibar();
  const messages = asArray(r.messages)
    .map((m) => ({ id: cleanId(m?.id), text: cleanText(m?.text, 240), on: m?.on !== false }))
    .filter((m) => m.id && m.text)
    .slice(0, MAX_MESSAGES);
  const milestones = asArray(r.milestones)
    .map((m) => ({
      id: cleanId(m?.id),
      amount: Math.round(clampNumber(m?.amount, 0, 1e9, 0) * 100) / 100,
      message: cleanText(m?.message, 160),
      reached: m?.reached === true,
    }))
    .filter((m) => m.id && m.amount > 0)
    .sort((a, b) => a.amount - b.amount)
    .slice(0, MAX_MILESTONES);
  return {
    messages,
    showUpcoming: r.showUpcoming === undefined ? d.showUpcoming : r.showUpcoming !== false,
    showIncentives: r.showIncentives === undefined ? d.showIncentives : r.showIncentives !== false,
    itemSeconds: Math.round(clampNumber(r.itemSeconds, 4, 60, d.itemSeconds)),
    scrollSpeed: Math.round(clampNumber(r.scrollSpeed, SCROLL_SPEED.min, SCROLL_SPEED.max, d.scrollSpeed)),
    logoSeconds: Math.round(clampNumber(r.logoSeconds, 4, 120, d.logoSeconds)),
    totalLabel: r.totalLabel === undefined ? d.totalLabel : cleanText(r.totalLabel, 80),
    celebrateTitle: r.celebrateTitle === undefined ? d.celebrateTitle : cleanText(r.celebrateTitle, 80),
    milestones,
    colors: Object.fromEntries(BAR_COLORS.map(({ key }) => [key, isHexColor(r.colors?.[key]) ? r.colors[key].toLowerCase() : null])),
    lineWidth: Math.round(clampNumber(r.lineWidth, LINE_WIDTH.min, LINE_WIDTH.max, d.lineWidth)),
    separator: SEPARATORS.some((sep) => sep.key === r.separator) ? r.separator : d.separator,
  };
}

// The donation total's icon for an amount: of the icons set for totals ({ from, ... }), the one
// with the highest starting amount the total has reached, or null (the theme's own icon).
export function totalIconFor(icons, value) {
  let found = null;
  for (const icon of icons ?? []) if (value >= icon.from && (!found || icon.from > found.from)) found = icon;
  return found;
}

// "$12,345", or "$12,345.67" with cents.
export function formatMoney(value, currency = 'USD', { cents = false } = {}) {
  const amount = Number(value) || 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
      minimumFractionDigits: cents ? 2 : 0,
      maximumFractionDigits: cents ? 2 : 0,
    }).format(cents ? amount : Math.floor(amount));
  } catch {
    return `$${Math.floor(amount).toLocaleString('en-US')}`;
  }
}

const joinNames = (names) => (names.length > 2 ? `${names.slice(0, -1).join(', ')} & ${names.at(-1)}` : names.join(' & '));

// "Mega Man X (Any%) by BlazeBops & Kirara"
export function describeRun(run) {
  const performers = Array.isArray(run.performers)
    ? run.performers.map((p) => p.name).filter(Boolean)
    : String(run.performers ?? '').split(/\s*,\s*/).filter(Boolean);
  return [
    run.name,
    run.category && `(${run.category})`,
    performers.length && `by ${joinNames(performers)}`,
  ].filter(Boolean).join(' ');
}

// What the ticker shows, as { key, kind, label, text, progress? }. Each kind takes turns
// (a message, then a run, then an incentive, then a message…) so none crowds out the others.
export function tickerItems({ omnibar, live, incentives = [], labels = {}, currency = 'USD' }) {
  const label = { ...DEFAULT_LABELS, ...labels };
  const messages = omnibar.messages.filter((m) => m.on).map((m) => ({ key: `m:${m.id}`, kind: 'message', label: label.message, text: m.text }));

  const runs = [];
  if (omnibar.showUpcoming && live) {
    if (live.next?.name) runs.push({ key: 'run:next', kind: 'next', label: label.next, text: describeRun(live.next) });
    (live.future ?? []).filter((r) => r.name).forEach((run, i) => {
      runs.push({ key: `run:${i}`, kind: 'later', label: label.later, text: describeRun(run) });
    });
  }

  const money = (v) => formatMoney(v, currency);
  const offers = !omnibar.showIncentives ? [] : incentives.map((item) => (item.kind === 'poll'
    ? {
      key: `poll:${item.id}`,
      kind: 'poll',
      label: label.poll,
      text: `${item.name}: ${item.options.slice(0, 4).map((o) => `${o.name} ${money(o.raised)}`).join(', ')}`,
    }
    : {
      key: `target:${item.id}`,
      kind: 'incentive',
      label: label.incentive,
      text: `${item.name}: ${money(item.raised)} of ${money(item.goal)}`,
      progress: item.goal > 0 ? Math.min(1, item.raised / item.goal) : 0,
    }));

  const groups = [messages, runs, offers].filter((g) => g.length);
  const items = [];
  for (let i = 0; groups.some((g) => i < g.length); i++) {
    for (const group of groups) if (i < group.length) items.push(group[i]);
  }
  return items;
}

// Milestones the total passed in going from `before` to `after`, lowest first.
export function crossedMilestones(milestones, before, after) {
  if (!(after > before)) return [];
  return milestones.filter((m) => !m.reached && m.amount > before && m.amount <= after);
}
