import { on, onTheme } from './graphics.js';
import { SCROLL_SPEED, formatCountdown, formatMoney, tickerItems, totalIconFor, upcomingStarts } from '/shared/graphics.js';

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let theme = null;
let omnibar = null;
let live = null;
let tiltify = null;
let totalIcons = [];
let messageImages = {};
let timer = null;
let clockOffset = 0;   // the server's clock minus this one; the timer's times are the server's
let scheduleItems = [];

/* ---------- The bar's colors and separators ---------- */

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ');

// Colors picked on the Graphics tab replace the theme's; without one, omnibar.css uses the theme's.
function renderLook({ colors, lineWidth, separator }) {
  const bar = $('omnibar');
  const set = (name, hex) => {
    if (hex) bar.style.setProperty(name, hex);
    else bar.style.removeProperty(name);
  };
  set('--ob-bg-rgb', colors.background && rgb(colors.background));
  set('--ob-line', colors.line);
  bar.style.setProperty('--ob-line-width', `${lineWidth}px`);
  set('--ob-sep', colors.separator);
  set('--ob-sep-rgb', colors.separator && rgb(colors.separator));
  // The diamond glows in the theme's accent, or in its own color once one is picked.
  set('--ob-sep-glow-rgb', colors.separator && rgb(colors.separator));
  bar.dataset.separator = separator;
}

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
    images: messageImages,
    currency: tiltify?.total?.currency,
  });
  if (!items.length) items = [{ key: 'idle', kind: 'idle', label: '', text: theme.event || '' }];
  // A renamed title shows straight away on the item that's up.
  const same = current && items.find((item) => item.key === current.key);
  if (same && (same.label !== current.label || same.image !== current.image)) {
    current.label = same.label;
    current.image = same.image;
    renderHeading(current);
  }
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
  if (current) {
    ticker.dataset.leaving = '';
    if (item.label !== current.label || (item.image ?? null) !== (current.image ?? null)) ticker.dataset.newLabel = '';
    await wait(320);
  }
  current = item;
  delete ticker.dataset.done;
  ticker.dataset.kind = item.kind;
  renderHeading(item);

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
let onScreen = null; // the amount showing, which lags the total while counting up

// `measuring` writes an amount only to find its width, so the icon stays as it is.
function setAmount(value, currency, { measuring = false } = {}) {
  $('amount').textContent = formatMoney(value, currency);
  if (measuring) return;
  onScreen = value;
  if (theme) wantIcon(iconFor(value));
}

/* ---------- The total's icon, which can change with the total ---------- */

// Each icon set for a range of totals takes over once the total reaches its amount; below them
// all, the theme's own icon shows. A change plays as a pixel swap: the old icon breaks into ever
// bigger pixels, and the new one resolves out of them.
const iconFor = (value) => totalIconFor(totalIcons, value)?.url ?? theme?.icons.total?.url ?? null;
const PIXEL_STEPS = [2, 3, 4, 6, 8, 11, 14];
const PIXEL_STEP_MS = 50;
let shownIcon;          // the address showing (null for none); undefined until the first is shown
let wantedIcon = null;
let swapping = false;
const pixels = document.createElement('canvas'); // the icon drawn small, then scaled up blocky

function wantIcon(url) {
  wantedIcon = url;
  if (shownIcon === undefined) {
    shownIcon = url;
    showIcon(url);
  } else if (!swapping && url !== shownIcon) swapIcons();
}

function showIcon(url) {
  const img = $('total-icon');
  if (url) {
    if (img.getAttribute('src') !== url) img.src = url;
    delete $('total-icon-box').dataset.none;
  } else {
    img.removeAttribute('src');
    $('total-icon-box').dataset.none = '';
  }
}

async function loadImage(url) {
  if (!url) return null;
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

// Draws an image into the canvas over the icon in blocks `size` pixels across (1 is sharp).
function drawPixels(canvas, img, size) {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);
  if (size <= 1) {
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, 0, 0, width, height);
    return;
  }
  pixels.width = Math.max(1, Math.ceil(width / size));
  pixels.height = Math.max(1, Math.ceil(height / size));
  const small = pixels.getContext('2d');
  small.imageSmoothingEnabled = true;
  small.clearRect(0, 0, pixels.width, pixels.height);
  small.drawImage(img, 0, 0, pixels.width, pixels.height);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(pixels, 0, 0, pixels.width, pixels.height, 0, 0, pixels.width * size, pixels.height * size);
}

async function pixelate(img, steps) {
  const canvas = $('total-pixels');
  const box = $('total-icon');
  canvas.width = Math.max(1, Math.round(box.offsetWidth));
  canvas.height = Math.max(1, Math.round(box.offsetHeight));
  for (const size of steps) {
    drawPixels(canvas, img, size);
    await wait(PIXEL_STEP_MS);
  }
}

// Plays swaps until the icon showing is the one wanted (the total can pass several amounts while
// counting up; each swap goes straight to the latest).
async function swapIcons() {
  swapping = true;
  const box = $('total-icon-box');
  while (wantedIcon !== shownIcon) {
    const target = wantedIcon;
    const [from, to] = await Promise.all([loadImage(shownIcon), loadImage(target)]);
    box.dataset.swapping = '';
    if (from) await pixelate(from, [1, ...PIXEL_STEPS]);
    showIcon(to ? target : null);
    if (to) {
      await $('total-icon').decode().catch(() => {});
      await pixelate(to, [...PIXEL_STEPS].reverse().concat(1));
    }
    delete box.dataset.swapping;
    shownIcon = target;
  }
  swapping = false;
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
  setAmount(value, currency, { measuring: true });
  amount.style.minWidth = `${amount.offsetWidth}px`;
  setAmount(from, currency);
  const box = $('total');
  delete box.dataset.bump;
  void box.offsetWidth;
  box.dataset.bump = '';
  const started = performance.now();
  const duration = 2400;
  // A frame's timestamp is when the frame began, which can be a moment before `started`. Below 0,
  // the easing would turn negative and the count would dip below where it started.
  const step = (now) => {
    const t = Math.min(1, Math.max(0, (now - started) / duration));
    const eased = 1 - (1 - t) ** 3;
    setAmount(from + (value - from) * eased, currency);
    if (t < 1) countFrame = requestAnimationFrame(step);
    else amount.style.minWidth = '';
  };
  countFrame = requestAnimationFrame(step);
}

/* ---------- Milestone celebrations ---------- */

// A celebration takes over the ticker's space: the ticker steps aside, a glow comes up, and the
// badge (icon and title) rises into the middle. After a moment it slides left as the
// milestone's message and amount slide out to the right. The ticker carries on afterwards.
const CELEBRATION_MS = 9000; // at the least, from start to finish
const CEL_HOLD_MS = 3100;    // the badge rising (1.1 s) and holding alone in the middle for 2 s
const CEL_SPLIT_MS = 800;    // matches the transitions in omnibar.css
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

// The room the amount and message take, beside the badge and rule: all they need, or what's left
// of the space. Measured again if the space changes size (the total gaining a digit).
function fitCelebration() {
  const box = $('celebration');
  const words = $('celebrate-message');
  const amount = $('celebrate-amount');
  const badge = document.querySelector('.ob-cel-badge');
  const reveal = document.querySelector('.ob-cel-reveal');
  const style = getComputedStyle(box);
  const space = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const beside = reveal.offsetLeft - badge.offsetLeft; // the badge, the rule and its gaps
  const width = Math.max(0, Math.min(Math.max(amount.offsetWidth, words.offsetWidth), space - beside));
  $('celebrate-info').style.width = `${width}px`;
  box.style.setProperty('--reveal', `${width}px`);
  return words.offsetWidth > width + 0.5; // too long: the message crawls under the amount
}
new ResizeObserver(() => { if (!$('celebration').hidden) fitCelebration(); }).observe($('celebration'));

async function playCelebrations() {
  celebrating = true;
  clearTimeout(tickerTimer);
  const ticker = $('ticker');
  const box = $('celebration');
  while (queue.length) {
    const { amount, currency, message } = queue.shift();
    $('celebrate-title').textContent = omnibar?.celebrateTitle ?? '';
    const icon = $('celebrate-icon');
    if (theme?.icons.celebrate?.url) icon.src = theme.icons.celebrate.url;
    else icon.removeAttribute('src');
    $('celebrate-amount').textContent = formatMoney(amount, currency);
    const words = $('celebrate-message');
    words.slide?.cancel();
    words.slide = null;
    words.style.transform = '';
    words.parentElement.dataset.slid = 'false';
    words.line = { crawling: false };
    words.textContent = message || '';
    $('celebrate-info').toggleAttribute('data-no-message', !message);
    scatterSparkles();

    const started = performance.now();
    ticker.dataset.celebrating = '';
    box.hidden = false;
    const tooLong = fitCelebration();
    box.dataset.state = 'in';
    await wait(CEL_HOLD_MS);
    box.dataset.split = '';
    await wait(CEL_SPLIT_MS);
    // A message too long for the space crawls to its end, like a ticker line, after a moment to read
    // its start, and stays up a moment at the end.
    if (tooLong) {
      await wait(1200);
      words.line.crawling = true;
      crawl(words);
      await words.slide?.finished.catch(() => {});
      await wait(HOLD_MS);
    }
    await wait(Math.max(0, CELEBRATION_MS - (performance.now() - started)));
    box.dataset.state = 'out';
    await wait(600);
    box.hidden = true;
    delete box.dataset.split;
    delete ticker.dataset.celebrating;
  }
  celebrating = false;
  nextItem();
}

// The image and title before the line.
function renderHeading(item) {
  const image = $('ticker-image');
  if (item.image) {
    if (image.getAttribute('src') !== item.image) image.src = item.image;
    image.hidden = false;
  } else {
    image.hidden = true;
    image.removeAttribute('src');
  }
  $('ticker-label').textContent = item.label ?? '';
  renderCountdown();
}

/* ---------- How long until an upcoming run ---------- */

// Under the title of an upcoming run: "IN 25 MIN". Worked out afresh each time, so it follows the
// timer, and kept up to date while the run is showing.
function renderCountdown() {
  const when = $('ticker-when');
  let text = '';
  if (current?.slot !== undefined && omnibar?.showCountdown) {
    const now = Date.now() + clockOffset;
    const starts = upcomingStarts({ live, timer, items: scheduleItems, from: omnibar.countdownFrom, now });
    const at = current.slot === 'next' ? starts.next : starts.future[current.slot];
    text = at === null || at === undefined ? '' : formatCountdown(at - now, { days: omnibar.countdownDays });
  }
  if (when.textContent !== text) when.textContent = text;
  $('ticker-label-box').hidden = !current?.label && !text;
  $('ticker-heading').hidden = $('ticker-label-box').hidden && $('ticker-image').hidden;
}
setInterval(renderCountdown, 5000);

/* ---------- Data ---------- */

onTheme((next) => {
  theme = next;
  if (onScreen !== null) wantIcon(iconFor(onScreen));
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
  renderLook(omnibar);
  renderCountdown();
  totalIcons = state.totalIcons ?? [];
  messageImages = state.messageImages ?? {};
  if (theme && onScreen !== null) wantIcon(iconFor(onScreen));
  $('total-label').textContent = omnibar.totalLabel;
  refreshItems();
});

on('live', (state) => {
  live = state;
  refreshItems();
  renderCountdown();
});

on('timer', (state) => {
  timer = state;
  if (Number.isFinite(state.serverNow)) clockOffset = state.serverNow - Date.now();
  renderCountdown();
});

on('schedule', (state) => {
  scheduleItems = state.items ?? [];
  renderCountdown();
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
