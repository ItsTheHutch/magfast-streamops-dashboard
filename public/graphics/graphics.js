// What every broadcast graphics page shares: the 1920×1080 stage scaled to the OBS source, the
// live data from the server, and the theme (colors, fonts and the theme's own stylesheet).
// Graphics only read data; they never change anything.
//
// OBS's browser sources run an older Chromium than desktop Chrome, so graphics avoid newer CSS
// such as :has(), container queries, color-mix() and nesting.

/* global io */
const socket = io();
const latest = new Map();
const listeners = new Map();

// The latest of every event is kept, so something that starts listening later (a widget added to
// a scene, say) still gets the state that arrived before it.
socket.onAny((event, data) => {
  latest.set(event, data);
  for (const listener of [...(listeners.get(event) ?? [])]) listener(data);
});

// Calls fn with each update of an event, starting with the latest one if it has already arrived.
// Returns a function that stops the calls.
export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  if (latest.has(event)) fn(latest.get(event));
  return () => listeners.get(event).delete(fn);
}

/* ---------- Stage ---------- */

export const STAGE_WIDTH = 1920;
export const STAGE_HEIGHT = 1080;

// The stage is drawn at 1920×1080 and scaled to fit the page, so an OBS source of any size (or a
// small preview on the dashboard) shows the same picture.
function fitStage() {
  const stage = document.querySelector('.stage');
  if (!stage) return;
  const scale = Math.min(innerWidth / STAGE_WIDTH, innerHeight / STAGE_HEIGHT);
  stage.style.transform = `scale(${scale})`;
}
addEventListener('resize', fitStage);
fitStage();

/* ---------- Theme ---------- */

const FALLBACK_FONTS = {
  display: 'Georgia, "Times New Roman", serif',
  body: '"Segoe UI", system-ui, sans-serif',
};
let applying = { key: '', done: Promise.resolve() };

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ');

function loadStylesheet(href) {
  let link = document.getElementById('theme-css');
  if (!href) {
    link?.remove();
    return Promise.resolve();
  }
  if (link?.getAttribute('href') === href) return Promise.resolve();
  link?.remove();
  link = Object.assign(document.createElement('link'), { id: 'theme-css', rel: 'stylesheet', href });
  const loaded = new Promise((resolve) => {
    link.onload = resolve;
    link.onerror = resolve;
  });
  document.head.append(link);
  return loaded;
}

// Sets --g-<color> (and --g-<color>-rgb for see-through versions), --g-font-<role> and the theme's
// stylesheet, then waits for the fonts so nothing is drawn in the wrong font first. Callers with the
// same theme share one load.
function applyTheme(theme) {
  const key = JSON.stringify(theme);
  if (key !== applying.key) applying = { key, done: loadTheme(theme) };
  return applying.done;
}

async function loadTheme(theme) {
  const root = document.documentElement;
  for (const [name, hex] of Object.entries(theme.colors)) {
    root.style.setProperty(`--g-${name}`, hex);
    root.style.setProperty(`--g-${name}-rgb`, rgb(hex));
  }
  root.style.setProperty('--g-panel-opacity', String(theme.panelOpacity));
  root.dataset.theme = theme.preset;

  await loadStylesheet(theme.css);
  for (const [role, font] of Object.entries(theme.fonts)) {
    let family = font.family ? `"${font.family}"` : '';
    if (font.uploaded) {
      family = `"Theme ${role} ${font.version}"`;
      try {
        const face = new FontFace(family.slice(1, -1), `url(${font.url})`);
        document.fonts.add(await face.load());
      } catch {
        family = '';
      }
    }
    root.style.setProperty(`--g-font-${role}`, [family, FALLBACK_FONTS[role]].filter(Boolean).join(', '));
  }
  await document.fonts.ready;
  document.body.dataset.ready = '';
}

on('graphics', ({ theme }) => applyTheme(theme));

// Calls fn with the theme each time it changes, once it's applied: for pages that use its labels
// or icons. Returns a function that stops the calls.
export function onTheme(fn) {
  let last = '';
  return on('graphics', async ({ theme }) => {
    await applyTheme(theme);
    const key = JSON.stringify(theme);
    if (key !== last) {
      last = key;
      fn(theme);
    }
  });
}
