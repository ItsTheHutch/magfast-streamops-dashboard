// Broadcast graphics, shared by the server, the graphics pages and the dashboard: the theme's
// editable parts, the Omnibar's settings, and what the ticker shows.

import { FUTURE_RUNS, cleanText } from './model.js';
import { timerElapsed } from './timer.js';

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
// How many upcoming runs (Next Segment, then Future runs) and incentives the ticker takes turns
// with. Incentives can also be all of them (0).
export const UPCOMING_COUNT = { min: 1, max: FUTURE_RUNS + 1 };
export const INCENTIVE_COUNT = { max: 20 };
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
    nextTitle: 'UP NEXT',         // above Next Segment in the ticker
    laterTitle: 'COMING LATER',   // above each of the Future runs
    showCountdown: true,          // "IN 25 MIN" under the title
    countdownFrom: 'timer',       // 'timer' (follows the event) or 'horaro' (the schedule's start times)
    countdownDays: false,         // "IN 1 DAY 6 HR" rather than "IN 30 HR"
    upcomingCount: UPCOMING_COUNT.max,
    incentiveCount: 0,            // all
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
    // A message's title shows before it; null (messages from before titles) is the theme's.
    .map((m) => ({
      id: cleanId(m?.id),
      title: typeof m?.title === 'string' ? cleanText(m.title, 40) : null,
      text: cleanText(m?.text, 240),
      on: m?.on !== false,
    }))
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
    nextTitle: r.nextTitle === undefined ? d.nextTitle : cleanText(r.nextTitle, 40),
    laterTitle: r.laterTitle === undefined ? d.laterTitle : cleanText(r.laterTitle, 40),
    showCountdown: r.showCountdown === undefined ? d.showCountdown : r.showCountdown !== false,
    countdownFrom: COUNTDOWN_SOURCES.some((s) => s.key === r.countdownFrom) ? r.countdownFrom : d.countdownFrom,
    countdownDays: r.countdownDays === undefined ? d.countdownDays : r.countdownDays === true,
    upcomingCount: Math.round(clampNumber(r.upcomingCount, UPCOMING_COUNT.min, UPCOMING_COUNT.max, d.upcomingCount)),
    incentiveCount: Math.round(clampNumber(r.incentiveCount, 0, INCENTIVE_COUNT.max, d.incentiveCount)),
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

// What the ticker shows, as { key, kind, label, image, text, progress?, slot? }. A message's image
// (from `images`, by message id) shows before its title. A run's slot is 'next' or its Future runs
// row (0-3), for its countdown (see upcomingStarts). Each kind takes turns
// (a message, then a run, then an incentive, then a message…) so none crowds out the others.
export function tickerItems({ omnibar, live, incentives = [], labels = {}, images = {}, currency = 'USD' }) {
  const label = { ...DEFAULT_LABELS, ...labels };
  const messages = omnibar.messages.filter((m) => m.on).map((m) => ({
    key: `m:${m.id}`,
    kind: 'message',
    label: m.title ?? label.message,
    image: images[m.id] ?? null,
    text: m.text,
  }));

  const runs = [];
  if (omnibar.showUpcoming && live) {
    if (live.next?.name) runs.push({ key: 'run:next', kind: 'next', label: omnibar.nextTitle, text: describeRun(live.next), slot: 'next' });
    (live.future ?? []).forEach((run, i) => {
      if (run.name) runs.push({ key: `run:${i}`, kind: 'later', label: omnibar.laterTitle, text: describeRun(run), slot: i });
    });
    runs.splice(omnibar.upcomingCount ?? UPCOMING_COUNT.max);
  }

  const money = (v) => formatMoney(v, currency);
  const shownIncentives = omnibar.incentiveCount ? incentives.slice(0, omnibar.incentiveCount) : incentives;
  const offers = !omnibar.showIncentives ? [] : shownIncentives.map((item) => (item.kind === 'poll'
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

/* ---------- How long until each upcoming run ---------- */

export const COUNTDOWN_SOURCES = [
  { key: 'timer', label: 'The timer' },
  { key: 'horaro', label: 'Horaro\'s start times' },
];

// "1:30:00" to milliseconds, or null.
function estimateMs(text) {
  const parts = String(text ?? '').split(':').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const ms = ((parts[0] * 60 + parts[1]) * 60 + parts[2]) * 1000;
  return ms > 0 ? ms : null;
}

const runKey = (run) => [run.name, run.category].join('|').toLowerCase();

// When Next Segment and each Future runs row start, as times in ms (or null where it can't be
// worked out): { next, future: [4] }.
//
// From the timer: the Live Segment started when its timer did (allowing for pauses), and each
// segment takes its Horaro Duration (the run plus its setup), or its estimate if it isn't in the
// schedule. So the times follow the event running ahead or behind. Until the timer has been
// started, or if a segment's length isn't known, Horaro's start times are used instead.
// From Horaro: each run's start time in the imported schedule.
export function upcomingStarts({ live, timer, items = [], from = 'timer', now = Date.now() }) {
  const segments = [live?.current, live?.next, ...(live?.future ?? [])];
  // Each segment's schedule item: the one with its name and category nearest where it should be.
  const anchor = live?.schedule?.nextIndex ?? 0;
  let near = anchor - 1;
  const matched = segments.map((segment) => {
    if (!segment?.name) return null;
    const key = runKey(segment);
    let best = null;
    items.forEach((item, i) => {
      if (runKey(item) === key && (best === null || Math.abs(i - near) < Math.abs(best - near))) best = i;
    });
    near = (best ?? near) + 1;
    return best === null ? null : items[best];
  });
  const scheduled = matched.map((item) => (Number.isFinite(item?.scheduled) ? item.scheduled : null));
  const fromHoraro = () => ({ next: scheduled[1], future: scheduled.slice(2) });
  if (from === 'horaro') return fromHoraro();

  const elapsed = timer ? timerElapsed(timer, now) : 0;
  if (!timer || (timer.status === 'stopped' && elapsed === 0)) return fromHoraro();
  const started = timer.status === 'finished' && timer.stoppedAt !== null ? timer.stoppedAt - timer.banked : now - elapsed;
  const lengths = segments.map((segment, i) => (segment?.name ? estimateMs(matched[i]?.duration) ?? estimateMs(segment.estimate) : null));
  if (lengths[0] === null) return fromHoraro();

  // Empty Future runs rows are skipped over; a row whose length isn't known stops the chain.
  const starts = [];
  let at = started + lengths[0];
  for (let i = 1; i < segments.length; i++) {
    if (!segments[i]?.name) { starts.push(null); continue; }
    starts.push(at);
    at = at === null || lengths[i] === null ? null : at + lengths[i];
  }
  return { next: starts[0], future: starts.slice(1) };
}

// "IN 25 MIN", "IN 30 HR 15 MIN", or with days, "IN 1 DAY 6 HR 15 MIN". "STARTING SOON" in the
// last half minute and once it's due.
export function formatCountdown(ms, { days = false } = {}) {
  if (ms === null || !Number.isFinite(ms)) return '';
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return 'STARTING SOON';
  const d = days ? Math.floor(minutes / 1440) : 0;
  const h = Math.floor((minutes - d * 1440) / 60);
  const m = minutes % 60;
  return `IN ${[d && `${d} DAY${d === 1 ? '' : 'S'}`, h && `${h} HR`, m && `${m} MIN`].filter(Boolean).join(' ')}`;
}
