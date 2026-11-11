import { on, onTheme } from './graphics.js';
import { SCROLL_SPEED, formatMoney, tickerItems } from '/shared/graphics.js';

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
const HOLD_MS = 2000;     // how long a finished line stays up, at least, before the next item
// How fast a line too long for the bar slides once it reaches the edge, in pixels a second.
const scrollSpeed = () => omnibar?.scrollSpeed ?? SCROLL_SPEED.default;
let items = [];
let current = null;
let position = -1;
let tickerTimer = null;
let celebrating = false;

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

let lineDone = false; // the current item has been written out in full

// Moves to the item after the one showing, even if the list has changed underneath it. Waits while
// a celebration has the ticker's space.
function nextItem() {
  clearTimeout(tickerTimer);
  if (celebrating) return;
  const at = current ? items.findIndex((item) => item.key === current.key) : -1;
  position = (at >= 0 ? at : position) + 1;
  showItem(items[position % items.length]);
  tickerTimer = setTimeout(itemTimeUp, omnibar.itemSeconds * 1000);
}

// A long line that's still crawling gets to finish, and stays up a moment, before the next item.
function itemTimeUp() {
  if (lineDone) nextItem();
  else tickerTimer = setTimeout(itemTimeUp, 250);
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
  lineDone = false;
  typeOut($('ticker-text'), item.text, () => {
    setTimeout(() => { if (current === item) lineDone = true; }, HOLD_MS);
    ticker.dataset.done = '';
    if (item.progress !== undefined) progress.style.setProperty('--progress', String(item.progress));
  });
}

// Writes text out a letter at a time, like in-game dialogue. The whole line is laid out first (one
// span per letter, hidden), so where each letter ends is known. Letters are typed until the line
// reaches the right edge; a line too long for its space then crawls left at a steady, readable
// speed in one smooth animation, with letters appearing as they come into view.
function typeOut(el, text, done = () => {}) {
  const view = el.parentElement;
  const token = {};
  el.typing = token;
  el.slide?.cancel();
  el.slide = null;
  el.style.transform = '';
  view.dataset.slid = 'false';
  const letters = Array.from(text, (ch) => Object.assign(document.createElement('span'), { textContent: ch }));
  el.replaceChildren(...letters);
  const ends = letters.map((span) => span.offsetLeft + span.offsetWidth);
  el.line = { crawling: false };

  const started = performance.now();
  let shown = 0;
  const step = () => {
    if (el.typing !== token) return;
    // Read every frame, since the space can change (the total gains a digit, a logo is added).
    const width = view.clientWidth;
    const fit = ends.findIndex((end) => end > width);
    const typed = fit === -1 ? letters.length : fit;
    let count = Math.min(typed, Math.floor((performance.now() - started) / CHARACTER_MS) + 1);
    if (count >= typed && fit !== -1) {
      if (!el.line.crawling) {
        el.line.crawling = true;
        crawl(el);
      }
      const shift = currentShift(el);
      while (count < letters.length && ends[count] <= width + shift + 2) count++;
    }
    for (; shown < count; shown++) letters[shown].className = 'on';
    if (shown < letters.length) requestAnimationFrame(step);
    else done();
  };
  step();
}

const currentShift = (el) => {
  const transform = getComputedStyle(el).transform;
  return transform === 'none' ? 0 : -new DOMMatrix(transform).m41;
};

// Slides a line from where it is now to where its end meets the right edge, at the crawl speed.
function crawl(el) {
  const view = el.parentElement;
  const from = currentShift(el);
  const to = Math.max(0, el.offsetWidth - view.clientWidth);
  el.slide?.cancel();
  el.style.transform = `translateX(${-from}px)`;
  view.dataset.slid = String(to > 0 || from > 0);
  if (Math.abs(to - from) < 0.5) return;
  el.slide = el.animate([{ transform: `translateX(${-from}px)` }, { transform: `translateX(${-to}px)` }], {
    duration: (Math.abs(to - from) / scrollSpeed()) * 1000,
    easing: 'linear',
    fill: 'forwards',
  });
}

// When the space for a line changes size, a crawling (or crawled) line re-aims so its end stays
// in view.
const resized = new ResizeObserver((entries) => {
  for (const { target } of entries) {
    const el = target.querySelector('.ob-text');
    if (el?.line?.crawling) crawl(el);
  }
});
const views = document.querySelectorAll('.ob-window');
for (const view of views) resized.observe(view);

// A new scroll speed applies to a line that's sliding now, from where it is.
function recrawl() {
  for (const view of views) {
    const el = view.querySelector('.ob-text');
    if (el?.line?.crawling) crawl(el);
  }
}

/* ---------- Donation total ---------- */

let shownTotal = null;
let countFrame = null;

function setAmount(value, currency) {
  $('amount').textContent = formatMoney(value, currency);
}

// Counts up to a new total, and the icon hops. The total takes the room it needs, so it grows
// leftwards as digits are added; while counting, it holds the final amount's width, so the bar
// moves once rather than with each new digit.
function renderTotal(total) {
  const value = total?.value ?? 0;
  const currency = total?.currency ?? 'USD';
  const amount = $('amount');
  cancelAnimationFrame(countFrame);
  amount.style.minWidth = '';
  if (shownTotal === null || value <= shownTotal) {
    shownTotal = value;
    setAmount(value, currency);
    return;
  }
  const from = shownTotal;
  shownTotal = value;
  setAmount(value, currency);
  amount.style.minWidth = `${amount.offsetWidth}px`;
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
    else amount.style.minWidth = '';
  };
  countFrame = requestAnimationFrame(step);
}

/* ---------- Milestone celebrations ---------- */

// A celebration takes over the ticker's space: the ticker steps aside, the light sweeps through,
// the icon pops up and the message is written out. The ticker carries on afterwards.
const CELEBRATION_MS = 9000;
const queue = [];

function celebrate(celebration) {
  queue.push(celebration);
  if (!celebrating) playCelebrations();
}

function scatterSparkles() {
  $('sparkles').replaceChildren(...Array.from({ length: 22 }, () => {
    const span = document.createElement('span');
    span.style.cssText = [
      `--x:${(4 + Math.random() * 92).toFixed(1)}%`,
      `--y:${(8 + Math.random() * 70).toFixed(1)}%`,
      `--size:${Math.round(8 + Math.random() * 12)}px`,
      `--time:${(1.2 + Math.random() * 1.4).toFixed(2)}s`,
      `--delay:${(Math.random() * 2).toFixed(2)}s`,
    ].join(';');
    return span;
  }));
}

async function playCelebrations() {
  celebrating = true;
  clearTimeout(tickerTimer);
  const ticker = $('ticker');
  const box = $('celebration');
  while (queue.length) {
    const { amount, currency, message } = queue.shift();
    $('celebrate-title').textContent = theme?.labels.celebrate ?? 'Milestone reached!';
    const icon = $('celebrate-icon');
    if (theme?.icons.celebrate?.url) icon.src = theme.icons.celebrate.url;
    else icon.removeAttribute('src');
    const money = $('celebrate-amount');
    money.textContent = formatMoney(amount, currency);
    delete money.dataset.shown;
    const words = $('celebrate-message');
    words.replaceChildren();
    scatterSparkles();

    ticker.dataset.celebrating = '';
    box.hidden = false;
    box.dataset.state = 'in';
    await wait(900);
    typeOut(words, message || '', () => { money.dataset.shown = ''; });
    await wait(CELEBRATION_MS - 900);
    box.dataset.state = 'out';
    await wait(600);
    box.hidden = true;
    delete ticker.dataset.celebrating;
  }
  celebrating = false;
  nextItem();
}

/* ---------- Data ---------- */

onTheme((next) => {
  theme = next;
  const icon = $('total-icon');
  if (theme.icons.total?.url) icon.src = theme.icons.total.url;
  else icon.removeAttribute('src');
  refreshItems();
});

on('graphics', (state) => {
  // A new time per item starts counting from now, rather than after the current item's old time.
  const retime = omnibar && current && state.omnibar.itemSeconds !== omnibar.itemSeconds;
  const respeed = omnibar && state.omnibar.scrollSpeed !== omnibar.scrollSpeed;
  omnibar = state.omnibar;
  if (respeed) recrawl();
  if (retime) {
    clearTimeout(tickerTimer);
    tickerTimer = setTimeout(itemTimeUp, omnibar.itemSeconds * 1000);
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
