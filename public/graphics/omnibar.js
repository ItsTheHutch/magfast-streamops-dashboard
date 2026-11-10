import { on, onTheme } from './graphics.js';
import { formatMoney, tickerItems } from '/shared/graphics.js';

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let theme = null;
let omnibar = null;
let live = null;
let tiltify = null;

/* ---------- Logos ---------- */

let logoKey = '';
let logoTimer = null;

function renderLogos(logos, seconds) {
  const key = JSON.stringify([logos.map((l) => l.url), seconds]);
  if (key === logoKey) return;
  logoKey = key;
  const box = $('logos');
  box.replaceChildren(...logos.map((logo) => Object.assign(new Image(), { src: logo.url, alt: logo.name, decoding: 'async' })));
  let shown = 0;
  const show = () => [...box.children].forEach((img, i) => img.classList.toggle('is-shown', i === shown));
  show();
  clearInterval(logoTimer);
  if (logos.length > 1) {
    logoTimer = setInterval(() => {
      shown = (shown + 1) % logos.length;
      show();
    }, seconds * 1000);
  }
}

/* ---------- Ticker ---------- */

const CHARACTER_MS = 26; // how fast each item is written out
let items = [];
let current = null;
let position = -1;
let tickerTimer = null;
let typing = null;

function refreshItems() {
  if (!theme || !omnibar) return;
  items = tickerItems({
    omnibar,
    live,
    incentives: tiltify?.incentives ?? [],
    labels: theme.labels,
    currency: tiltify?.total?.currency,
  });
  if (!items.length) items = [{ key: 'idle', kind: 'idle', label: '', text: theme.event || '' }];
  if (!current) nextItem();
}

// Moves to the item after the one showing, even if the list has changed underneath it.
function nextItem() {
  clearTimeout(tickerTimer);
  const at = current ? items.findIndex((item) => item.key === current.key) : -1;
  position = (at >= 0 ? at : position) + 1;
  showItem(items[position % items.length]);
  tickerTimer = setTimeout(nextItem, omnibar.itemSeconds * 1000);
}

async function showItem(item) {
  const ticker = $('ticker');
  const label = $('ticker-label');
  if (current) {
    ticker.dataset.leaving = '';
    if (item.label !== label.textContent) ticker.dataset.newLabel = '';
    await wait(320);
  }
  current = item;
  delete ticker.dataset.done;
  ticker.dataset.kind = item.kind;
  label.textContent = item.label;

  const progress = $('ticker-progress');
  progress.hidden = item.progress === undefined;
  progress.style.setProperty('--progress', '0');
  delete ticker.dataset.leaving;
  delete ticker.dataset.newLabel;
  typeOut(item.text, () => {
    if (item.progress !== undefined) progress.style.setProperty('--progress', String(item.progress));
  });
}

// Writes the text out a letter at a time. A line too long for the bar slides left as it's
// written, so the newest words stay in view.
function typeOut(text, done) {
  const el = $('ticker-text');
  const view = el.parentElement;
  const token = {};
  typing = token;
  const started = performance.now();
  el.style.transform = '';
  const step = () => {
    if (typing !== token) return;
    const count = Math.min(text.length, Math.floor((performance.now() - started) / CHARACTER_MS) + 1);
    el.textContent = text.slice(0, count);
    const overflow = el.offsetWidth - view.clientWidth;
    el.style.transform = overflow > 0 ? `translateX(${-overflow}px)` : '';
    view.dataset.slid = String(overflow > 0);
    if (count < text.length) {
      requestAnimationFrame(step);
    } else {
      $('ticker').dataset.done = '';
      done();
    }
  };
  step();
}

/* ---------- Donation total ---------- */

let shownTotal = null;
let countFrame = null;

function setAmount(value, currency) {
  $('amount').textContent = formatMoney(value, currency);
}

// Counts up to a new total, and the icon hops.
function renderTotal(total) {
  const value = total?.value ?? 0;
  const currency = total?.currency ?? 'USD';
  cancelAnimationFrame(countFrame);
  if (shownTotal === null || value <= shownTotal) {
    shownTotal = value;
    setAmount(value, currency);
    return;
  }
  const from = shownTotal;
  shownTotal = value;
  const box = $('total');
  delete box.dataset.bump;
  void box.offsetWidth;
  box.dataset.bump = '';
  const started = performance.now();
  const duration = 2400;
  const step = (now) => {
    const t = Math.min(1, (now - started) / duration);
    const eased = 1 - (1 - t) ** 3;
    setAmount(from + (value - from) * eased, currency);
    if (t < 1) countFrame = requestAnimationFrame(step);
  };
  countFrame = requestAnimationFrame(step);
}

/* ---------- Milestone celebrations ---------- */

const CELEBRATION_MS = 9000;
const queue = [];
let celebrating = false;

function celebrate(celebration) {
  queue.push(celebration);
  if (!celebrating) playCelebrations();
}

function scatterSparkles() {
  $('sparkles').replaceChildren(...Array.from({ length: 30 }, () => {
    const span = document.createElement('span');
    span.style.cssText = [
      `--x:${(18 + Math.random() * 64).toFixed(1)}%`,
      `--y:${(Math.random() * 70).toFixed(1)}%`,
      `--size:${Math.round(10 + Math.random() * 22)}px`,
      `--time:${(1.4 + Math.random() * 1.6).toFixed(2)}s`,
      `--delay:${(Math.random() * 2).toFixed(2)}s`,
    ].join(';');
    return span;
  }));
}

async function playCelebrations() {
  celebrating = true;
  const box = $('celebration');
  const bar = document.querySelector('.omnibar');
  while (queue.length) {
    const { amount, currency, message } = queue.shift();
    $('celebrate-title').textContent = theme?.labels.celebrate ?? 'Milestone reached!';
    $('celebrate-message').textContent = message;
    $('celebrate-amount').textContent = formatMoney(amount, currency);
    const icon = $('celebrate-icon');
    if (theme?.icons.celebrate) icon.src = theme.icons.celebrate;
    else icon.removeAttribute('src');
    scatterSparkles();
    box.hidden = false;
    box.dataset.state = 'in';
    bar.dataset.celebrating = '';
    await wait(CELEBRATION_MS);
    box.dataset.state = 'out';
    await wait(750);
    box.hidden = true;
    delete bar.dataset.celebrating;
  }
  celebrating = false;
}

/* ---------- Data ---------- */

onTheme((next) => {
  theme = next;
  const icon = $('total-icon');
  if (theme.icons.total) icon.src = theme.icons.total;
  else icon.removeAttribute('src');
  refreshItems();
});

on('graphics', (state) => {
  // A new time per item starts counting from now, rather than after the current item's old time.
  const retime = omnibar && current && state.omnibar.itemSeconds !== omnibar.itemSeconds;
  omnibar = state.omnibar;
  if (retime) {
    clearTimeout(tickerTimer);
    tickerTimer = setTimeout(nextItem, omnibar.itemSeconds * 1000);
  }
  renderLogos(state.logos, omnibar.logoSeconds);
  $('total-label').textContent = omnibar.totalLabel;
  refreshItems();
});

on('live', (state) => {
  live = state;
  refreshItems();
});

on('tiltify', (state) => {
  tiltify = state;
  renderTotal(state.total);
  refreshItems();
});

on('celebrate', celebrate);

// The dashboard's preview plays a celebration in just its own copy of the page.
addEventListener('message', (e) => {
  if (e.origin === location.origin && e.data?.type === 'celebrate') celebrate(e.data.celebration);
});
