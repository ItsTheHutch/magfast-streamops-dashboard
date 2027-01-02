import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { io as connect } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { ROOT_DIR } from '../src/config.js';
import { checkImageUpload, createGraphics, readPresets } from '../src/graphics.js';
import { createTiltify, parseCampaign } from '../src/tiltify.js';
import {
  crossedMilestones,
  formatCountdown,
  formatMoney,
  normalizeOmnibar,
  tickerItems,
  totalIconFor,
  upcomingStarts,
} from '../public/shared/graphics.js';
import { normalizeLive } from '../public/shared/model.js';
import { emptyTimer } from '../public/shared/timer.js';

const THEMES = path.join(ROOT_DIR, 'themes');
const tempDir = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'magfast-graphics-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('the ticker takes turns between messages, upcoming runs and incentives', () => {
  const omnibar = normalizeOmnibar({
    messages: [{ id: 'a', text: 'Donate!' }, { id: 'b', text: 'Hidden', on: false }, { id: 'c', text: 'Hydrate!' }],
  });
  const live = normalizeLive({
    next: { name: 'Majora\'s Mask', category: '100%', performers: [{ name: 'Kirara' }, { name: 'Xero' }] },
    future: [{ name: 'Juggleshow' }, { name: 'Wind Waker', performers: 'A, B, C' }],
  });
  const incentives = [
    { kind: 'target', id: 't', name: 'Blindfolded', raised: 1840, goal: 2500 },
    { kind: 'poll', id: 'p', name: 'Name the file', options: [{ name: 'LINK', raised: 900.5 }, { name: 'ZELDA', raised: 640 }] },
  ];
  const items = tickerItems({ omnibar, live, incentives, labels: { message: 'Hey! Listen!' } });
  assert.deepEqual(items.map((i) => i.text), [
    'Donate!',
    'Majora\'s Mask (100%) by Kirara & Xero',
    'Blindfolded: $1,840 of $2,500',
    'Hydrate!',
    'Juggleshow',
    'Name the file: LINK $900, ZELDA $640',
    'Wind Waker by A, B & C',
  ]);
  assert.deepEqual(items.map((i) => i.label).slice(0, 5), ['Hey! Listen!', 'UP NEXT', 'Incentive', 'Hey! Listen!', 'COMING LATER']);
  assert.deepEqual(items.filter((i) => i.slot !== undefined).map((i) => i.slot), ['next', 0, 1]);

  // How many runs and incentives take part.
  const fewer = tickerItems({ omnibar: { ...omnibar, upcomingCount: 2, incentiveCount: 1 }, live, incentives });
  assert.deepEqual(fewer.filter((i) => i.slot !== undefined).map((i) => i.slot), ['next', 0]);
  assert.deepEqual(fewer.filter((i) => i.kind === 'incentive' || i.kind === 'poll').map((i) => i.kind), ['incentive']);

  // Messages: their own title, or the theme's; an image from `images`.
  const titled = tickerItems({
    omnibar: normalizeOmnibar({ messages: [{ id: 'a', title: 'Donate', text: 'x' }, { id: 'b', title: '', text: 'y' }, { id: 'c', text: 'z' }] }),
    labels: { message: 'Hey! Listen!' },
    images: { b: '/graphics-assets/message/b?v=1' },
  });
  assert.deepEqual(titled.map((i) => [i.label, i.image]), [['Donate', null], ['', '/graphics-assets/message/b?v=1'], ['Hey! Listen!', null]]);

  const renamed = tickerItems({ omnibar: { ...omnibar, nextTitle: 'Next!', laterTitle: '' }, live });
  assert.deepEqual(renamed.filter((i) => i.slot !== undefined).map((i) => i.label), ['Next!', '', '']);
  assert.equal(items[2].progress, 0.736);

  const quiet = tickerItems({ omnibar: { ...omnibar, showUpcoming: false, showIncentives: false }, live, incentives });
  assert.deepEqual(quiet.map((i) => i.kind), ['message', 'message']);
});

test('Omnibar settings are cleaned up', () => {
  const o = normalizeOmnibar({
    messages: [{ id: 'a', text: '  hi  ' }, { id: '', text: 'no id' }, { id: 'b', text: '   ' }],
    itemSeconds: 1,
    logoSeconds: 999,
    scrollSpeed: 5,
    milestones: [{ id: 'm2', amount: '20000' }, { id: 'm1', amount: 15000.555, message: 'x' }, { id: 'm3', amount: -5 }],
  });
  assert.deepEqual(o.messages, [{ id: 'a', title: null, text: 'hi', on: true }]);
  // A title of its own, even an empty one, replaces the theme's.
  assert.deepEqual(normalizeOmnibar({ messages: [{ id: 'a', title: '  Hey  ', text: 'x' }, { id: 'b', title: '', text: 'y' }] }).messages.map((m) => m.title), ['Hey', '']);
  assert.equal(o.itemSeconds, 4);
  assert.equal(o.logoSeconds, 120);
  assert.equal(o.scrollSpeed, 60);
  assert.equal(normalizeOmnibar({}).scrollSpeed, 170);
  // The celebration's title: editable, can be emptied, and kept short.
  assert.equal(normalizeOmnibar({}).celebrateTitle, 'MILESTONE ACHIEVED');
  assert.equal(normalizeOmnibar({ celebrateTitle: '  We did it!  ' }).celebrateTitle, 'We did it!');
  assert.equal(normalizeOmnibar({ celebrateTitle: '' }).celebrateTitle, '');
  assert.equal(normalizeOmnibar({ celebrateTitle: 'x'.repeat(200) }).celebrateTitle.length, 80);
  assert.deepEqual(o.milestones.map((m) => [m.id, m.amount]), [['m1', 15000.56], ['m2', 20000]]);
  assert.equal(formatMoney(18250.99), '$18,250');
  assert.equal(formatMoney(18250.5, 'USD', { cents: true }), '$18,250.50');
  assert.equal(formatMoney(5, 'nope'), '$5');
});

test('the bar\'s colors follow the theme until picked, and separators have three styles', () => {
  const d = normalizeOmnibar({});
  assert.deepEqual(d.colors, { background: null, line: null, separator: null });
  assert.equal(d.separator, 'diamond');
  assert.equal(d.lineWidth, 2);
  assert.equal(normalizeOmnibar({ lineWidth: 40 }).lineWidth, 12);
  assert.equal(normalizeOmnibar({ lineWidth: 0 }).lineWidth, 0);
  assert.equal(normalizeOmnibar({ lineWidth: 'x' }).lineWidth, 2);
  const o = normalizeOmnibar({ colors: { background: '#1A2B3C', line: 'red', separator: '#ffffff', extra: '#000000' }, separator: 'line' });
  assert.deepEqual(o.colors, { background: '#1a2b3c', line: null, separator: '#ffffff' });
  assert.equal(o.separator, 'line');
  assert.equal(normalizeOmnibar({ separator: 'zigzag' }).separator, 'diamond');
  assert.equal(normalizeOmnibar({ separator: 'none' }).separator, 'none');
});

test('the total\'s icon is the one with the highest amount the total has reached', () => {
  const icons = [{ id: 'blue', from: 1000 }, { id: 'red', from: 5000 }, { id: 'gold', from: 20000 }];
  assert.equal(totalIconFor(icons, 999.99), null);
  assert.equal(totalIconFor(icons, 1000).id, 'blue');
  assert.equal(totalIconFor(icons, 19999).id, 'red');
  assert.equal(totalIconFor([...icons].reverse(), 25000).id, 'gold');
  assert.equal(totalIconFor([], 5), null);
});

test('a ticker message can have an image, which goes when the message is deleted', (t) => {
  const dataDir = tempDir(t);
  const graphics = createGraphics({ dataDir, themesDir: THEMES });
  const png = fs.readFileSync(path.join(ROOT_DIR, 'public', 'dashboard', 'img', 'favicon-32.png'));
  const svg = fs.readFileSync(path.join(THEMES, 'oot-2026', 'rupee.svg'));
  graphics.saveOmnibar({ messages: [{ id: 'a', title: '', text: 'Donate!' }, { id: 'b', text: 'Hydrate!' }] });

  assert.throws(() => graphics.setMessageImage('gone', 'x.png', png), /deleted/);
  assert.throws(() => graphics.setMessageImage('a', 'x.png', svg), /isn't a valid \.png/);
  graphics.setMessageImage('a', 'navi.png', png);
  assert.match(graphics.status().messageImages.a, /^\/graphics-assets\/message\/a\?v=\d+$/);
  const first = graphics.messageImageAsset('a').path;
  graphics.setMessageImage('a', 'navi.svg', svg);
  assert.equal(fs.existsSync(first), false, 'a replaced image is deleted');
  assert.equal(graphics.messageImageAsset('a').contentType, 'image/svg+xml');

  // Kept across a restart.
  assert.ok(createGraphics({ dataDir, themesDir: THEMES }).status().messageImages.a);

  graphics.setMessageImage('b', 'b.png', png);
  graphics.removeMessageImage('b');
  assert.equal(graphics.status().messageImages.b, undefined);

  const file = graphics.messageImageAsset('a').path;
  graphics.saveOmnibar({ messages: [{ id: 'b', text: 'Hydrate!' }] });
  assert.deepEqual(graphics.status().messageImages, {});
  assert.equal(fs.existsSync(file), false);
});

test('icons for ranges of totals are uploaded, re-ranged, replaced and deleted', (t) => {
  const dataDir = tempDir(t);
  const graphics = createGraphics({ dataDir, themesDir: THEMES });
  const png = fs.readFileSync(path.join(ROOT_DIR, 'public', 'dashboard', 'img', 'favicon-32.png'));
  const svg = fs.readFileSync(path.join(THEMES, 'oot-2026', 'rupee.svg'));

  const red = graphics.addTotalIcon('red.png', png, '5000');
  const blue = graphics.addTotalIcon('blue.svg', svg, 1000);
  let icons = graphics.status().totalIcons;
  assert.deepEqual(icons.map((i) => [i.name, i.from]), [['blue', 1000], ['red', 5000]], 'lowest first');
  assert.match(icons[0].url, new RegExp(`^/graphics-assets/total/${blue.id}\\?v=\\d+$`));
  assert.equal(graphics.totalIconAsset(red.id).contentType, 'image/png');
  assert.throws(() => graphics.addTotalIcon('again.png', png, 5000), /Two icons start at \$5,000/);
  assert.throws(() => graphics.addTotalIcon('bad.png', svg, 7000), /isn't a valid \.png/);
  assert.equal(graphics.status().totalIcons.length, 2, 'a failed upload adds nothing');

  graphics.setTotalIcons([{ id: red.id, from: 500 }, { id: blue.id, from: 2500 }]);
  assert.deepEqual(graphics.status().totalIcons.map((i) => [i.name, i.from]), [['red', 500], ['blue', 2500]]);
  assert.throws(() => graphics.setTotalIcons([{ id: red.id, from: 1 }, { id: blue.id, from: 1 }]), /Two icons start at \$1/);
  assert.throws(() => graphics.setTotalIcons([{ id: 'gone', from: 1 }]), /deleted/);

  const oldFile = graphics.totalIconAsset(red.id).path;
  graphics.replaceTotalIcon(red.id, 'ruby.svg', svg);
  icons = graphics.status().totalIcons;
  assert.equal(icons[0].name, 'ruby');
  assert.equal(icons[0].from, 500, 'a new image keeps its amount');
  assert.equal(fs.existsSync(oldFile), false);

  // Saved, and read back.
  const again = createGraphics({ dataDir, themesDir: THEMES });
  assert.deepEqual(again.status().totalIcons.map((i) => [i.name, i.from]), [['ruby', 500], ['blue', 2500]]);

  const blueFile = graphics.totalIconAsset(blue.id).path;
  graphics.setTotalIcons([{ id: red.id, from: 500 }]);
  assert.equal(fs.existsSync(blueFile), false);
  assert.equal(graphics.totalIconAsset(blue.id), null);
});

test('milestones are passed when the total goes above them', () => {
  const milestones = [{ id: 'a', amount: 100 }, { id: 'b', amount: 200 }, { id: 'c', amount: 300, reached: true }];
  assert.deepEqual(crossedMilestones(milestones, 50, 250).map((m) => m.id), ['a', 'b']);
  assert.deepEqual(crossedMilestones(milestones, 250, 250), []);
  assert.deepEqual(crossedMilestones(milestones, 250, 100), []);
});

test('graphics: presets, theme colors, and milestones that celebrate once', (t) => {
  const dataDir = tempDir(t);
  const presets = readPresets(THEMES);
  const oot = presets.get('oot-2026');
  assert.equal(oot.name, 'Ocarina of Time');
  assert.equal(oot.labels.message, 'Hey! Listen!');
  assert.deepEqual(oot.icons, { total: '/themes/oot-2026/rupee.svg', celebrate: '/themes/oot-2026/heart-container.svg' });

  const graphics = createGraphics({ dataDir, themesDir: THEMES });
  assert.equal(graphics.status().theme.preset, 'oot-2026');
  assert.equal(graphics.status().theme.css, '/themes/oot-2026/theme.css');

  // A color the same as the preset's isn't saved as a change.
  graphics.saveTheme({ preset: 'oot-2026', colors: { accent: '#FF0000', panel: oot.colors.panel }, panelOpacity: 0.5 });
  const stored = JSON.parse(fs.readFileSync(graphics.file, 'utf8'));
  assert.deepEqual(stored.theme.colors, { accent: '#ff0000' });
  assert.equal(graphics.status().theme.colors.accent, '#ff0000');
  assert.equal(graphics.status().theme.colors.panel, oot.colors.panel);
  assert.equal(graphics.status().theme.changed, true);
  assert.throws(() => graphics.selectTheme({ kind: 'built-in', id: 'nope' }), /isn't installed/);
  graphics.revertTheme();
  assert.equal(graphics.status().theme.colors.accent, oot.colors.accent);
  assert.equal(graphics.status().theme.changed, false);

  graphics.saveOmnibar({ milestones: [{ id: 'low', amount: 100 }, { id: 'mid', amount: 500 }, { id: 'high', amount: 1000 }] }, null);
  // The first total ever read celebrates nothing, but counts what's below it as passed.
  assert.deepEqual(graphics.passMilestones(null, 600), { celebrate: null, changed: true });
  assert.deepEqual(graphics.status().omnibar.milestones.map((m) => m.reached), [true, true, false]);
  assert.equal(graphics.passMilestones(600, 1200).celebrate.id, 'high');
  assert.deepEqual(graphics.passMilestones(1200, 1500), { celebrate: null, changed: false });

  // Adding one the total has already passed doesn't celebrate it later; one ahead does.
  const ms = graphics.status().omnibar.milestones;
  graphics.saveOmnibar({ milestones: [...ms, { id: 'old', amount: 1400 }, { id: 'new', amount: 2000 }] }, 1500);
  assert.deepEqual(graphics.status().omnibar.milestones.map((m) => [m.id, m.reached]), [['low', true], ['mid', true], ['high', true], ['old', true], ['new', false]]);
  assert.equal(graphics.passMilestones(1500, 2100).celebrate.id, 'new');

  // Settings survive a restart.
  assert.equal(createGraphics({ dataDir, themesDir: THEMES }).status().omnibar.milestones.length, 5);
});

test('graphics uploads: logos, fonts and icons are checked, ordered and deleted', (t) => {
  const dataDir = tempDir(t);
  const graphics = createGraphics({ dataDir, themesDir: THEMES });
  const png = fs.readFileSync(path.join(ROOT_DIR, 'public', 'dashboard', 'img', 'favicon-32.png'));
  const svg = fs.readFileSync(path.join(THEMES, 'oot-2026', 'rupee.svg'));

  assert.equal(checkImageUpload('a.PNG', png), 'png');
  assert.throws(() => checkImageUpload('a.png', svg), /isn't a valid \.png/);
  assert.throws(() => checkImageUpload('a.bmp', png), /Upload a \.png/);

  const a = graphics.addLogo('magFAST.png', png);
  const b = graphics.addLogo('rupee.svg', svg);
  assert.deepEqual(graphics.status().logos.map((l) => l.name), ['magFAST', 'rupee']);
  graphics.setLogos([b.id, a.id]);
  assert.deepEqual(graphics.status().logos.map((l) => l.name), ['rupee', 'magFAST']);
  const fileA = graphics.logoAsset(a.id).path;
  graphics.setLogos([b.id]);
  assert.equal(fs.existsSync(fileA), false);
  assert.equal(graphics.logoAsset(a.id), null);

  assert.throws(() => graphics.setFont('display', 'x.woff2', png), /isn't a valid \.woff2/);
  const font = Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(60)]);
  graphics.setFont('display', 'Hylia.woff2', font);
  assert.equal(graphics.status().theme.fonts.display.uploaded, true);
  assert.match(graphics.status().theme.fonts.display.url, /^\/graphics-assets\/font\/display\?v=\d+$/);
  graphics.revertFont('display');
  assert.deepEqual(graphics.status().theme.fonts.display, { uploaded: false, family: 'Cinzel Variable' });

  // Icons: the theme's own, replaced by an upload, then back.
  assert.deepEqual(graphics.status().theme.icons.total, { uploaded: false, url: '/themes/oot-2026/rupee.svg' });
  assert.throws(() => graphics.setIcon('total', 'coin.png', svg), /isn't a valid \.png/);
  assert.throws(() => graphics.setIcon('nope', 'coin.png', png), /no icon of that kind/);
  graphics.setIcon('total', 'coin.png', png);
  let icon = graphics.status().theme.icons.total;
  assert.equal(icon.uploaded, true);
  assert.equal(icon.fromTheme, false);
  assert.match(icon.url, /^\/graphics-assets\/icon\/total\?v=\d+$/);
  assert.equal(graphics.status().theme.changed, true);
  assert.equal(graphics.iconAsset('total').contentType, 'image/png');
  graphics.setIcon('total', 'coin.svg', svg);
  assert.deepEqual(fs.readdirSync(graphics.uploadsDir).filter((f) => f.startsWith('icon-')), ['icon-total.svg'], 'the old icon file is removed');
  graphics.revertIcon('total');
  icon = graphics.status().theme.icons.total;
  assert.deepEqual(icon, { uploaded: false, url: '/themes/oot-2026/rupee.svg' });
  assert.equal(graphics.iconAsset('total'), null);
  assert.equal(graphics.status().theme.changed, false);
});

test('saved themes: save as new, update, switch and delete, without changing the built-in one', (t) => {
  const dataDir = tempDir(t);
  const graphics = createGraphics({ dataDir, themesDir: THEMES });
  const oot = readPresets(THEMES).get('oot-2026');
  const font = Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(60)]);

  const png = fs.readFileSync(path.join(ROOT_DIR, 'public', 'dashboard', 'img', 'favicon-32.png'));

  // Change the built-in theme's look, then save it as a new theme.
  graphics.saveTheme({ colors: { accent: '#ff3366' }, panelOpacity: 0.6 });
  graphics.setFont('display', 'Hylia.woff2', font);
  graphics.setIcon('total', 'coin.png', png);
  assert.throws(() => graphics.updateSavedTheme(), /Built-in themes can't be changed/);
  assert.throws(() => graphics.saveThemeAs('ocarina of time'), /already a theme called/);
  assert.throws(() => graphics.saveThemeAs('  '), /Give the theme a name/);
  const saved = graphics.saveThemeAs('magFAST 2027');
  let status = graphics.status();
  assert.equal(status.theme.saved, saved.id);
  assert.equal(status.theme.name, 'magFAST 2027');
  assert.equal(status.theme.changed, false, 'nothing unsaved straight after saving');
  assert.equal(status.theme.colors.accent, '#ff3366');
  assert.equal(status.theme.panelOpacity, 0.6);
  assert.equal(status.theme.fonts.display.fromTheme, true);
  assert.equal(status.theme.icons.total.fromTheme, true);
  assert.deepEqual(status.themes.map((x) => [x.kind, x.name]), [['built-in', 'Ocarina of Time'], ['saved', 'magFAST 2027']]);
  assert.throws(() => graphics.saveThemeAs('MAGFAST 2027'), /already a theme called/);

  // The built-in theme is untouched.
  graphics.selectTheme({ kind: 'built-in', id: 'oot-2026' });
  status = graphics.status();
  assert.equal(status.theme.saved, null);
  assert.equal(status.theme.colors.accent, oot.colors.accent);
  assert.equal(status.theme.fonts.display.uploaded, false);
  assert.equal(status.theme.icons.total.url, '/themes/oot-2026/rupee.svg');
  assert.equal(status.theme.changed, false);

  // Back to the saved theme: its colors and its copy of the font come back.
  graphics.selectTheme({ kind: 'saved', id: saved.id });
  status = graphics.status();
  assert.equal(status.theme.colors.accent, '#ff3366');
  assert.equal(status.theme.fonts.display.name, 'Hylia.woff2');
  assert.ok(fs.existsSync(graphics.fontAsset('display').path));
  assert.equal(status.theme.icons.total.name, 'coin.png');
  assert.ok(fs.existsSync(graphics.iconAsset('total').path));

  // Changes to a saved theme can be saved into it, or undone.
  graphics.saveTheme({ colors: { ...status.theme.colors, money: '#00ff00' }, panelOpacity: 0.6 });
  assert.equal(graphics.status().theme.changed, true);
  graphics.revertTheme();
  assert.equal(graphics.status().theme.colors.money, oot.colors.money);
  graphics.saveTheme({ colors: { ...status.theme.colors, money: '#00ff00' }, panelOpacity: 0.6 });
  graphics.updateSavedTheme();
  assert.equal(graphics.status().theme.changed, false);
  assert.equal(graphics.status().theme.baseColors.money, '#00ff00');

  // Saved themes survive a restart.
  const again = createGraphics({ dataDir, themesDir: THEMES }).status();
  assert.equal(again.theme.name, 'magFAST 2027');
  assert.equal(again.theme.colors.money, '#00ff00');

  // Deleting the theme in use goes back to the built-in theme it was based on.
  graphics.deleteSavedTheme(saved.id);
  status = graphics.status();
  assert.equal(status.theme.saved, null);
  assert.equal(status.theme.name, 'Ocarina of Time');
  assert.equal(status.theme.fonts.display.uploaded, false);
  assert.equal(status.themes.length, 1);
  assert.equal(fs.existsSync(path.join(dataDir, 'graphics', 'themes', saved.id)), false);
});

test('Tiltify campaign links and IDs', () => {
  assert.deepEqual(parseCampaign('https://tiltify.com/@magfast/magfast-2026'), { kind: 'campaign', owner: 'magfast', slug: 'magfast-2026' });
  assert.deepEqual(parseCampaign('tiltify.com/+magfest/childs-play-2026?ref=x'), { kind: 'team', owner: 'magfest', slug: 'childs-play-2026' });
  assert.deepEqual(parseCampaign('11111111-2222-3333-4444-55555555AAAA'), { id: '11111111-2222-3333-4444-55555555aaaa' });
  assert.equal(parseCampaign(''), null);
  assert.throws(() => parseCampaign('https://tiltify.com/magfast'), /Tiltify link/);
});

// A stand-in for Tiltify's v5 API. A team campaign answers only under /team_campaigns.
async function fakeTiltify(t) {
  const state = { total: 900, tokens: 0, expireToken: false, requests: [] };
  const id = '11111111-2222-3333-4444-555555555555';
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    let body = '';
    for await (const chunk of req) body += chunk;
    state.requests.push(url.pathname);
    const send = (status, data) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    if (url.pathname === '/oauth/token') {
      const form = JSON.parse(body);
      if (form.client_secret !== 'shh' || form.grant_type !== 'client_credentials' || form.scope !== 'public') return send(401, { error: { message: 'bad credentials' } });
      state.tokens++;
      return send(200, { access_token: `tok${state.tokens}`, expires_in: 7200 });
    }
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token?.startsWith('tok') || (state.expireToken && token === 'tok1')) return send(401, { error: { message: 'expired' } });
    const campaign = { data: { id, name: 'magFAST 2026', amount_raised: { currency: 'USD', value: String(state.total) } } };
    if (url.pathname === `/api/public/team_campaigns/${id}`) return send(200, campaign);
    if (url.pathname === '/api/public/team_campaigns/by/slugs/magfest/cp') return send(200, campaign);
    if (url.pathname === `/api/public/team_campaigns/${id}/targets`) {
      return send(200, { data: [
        { id: 1, name: 'Live', active: true, amount: { value: '500' }, amount_raised: { value: '120.5' } },
        { id: 2, name: 'Off', active: false, amount: { value: '1' }, amount_raised: { value: '0' } },
        { id: 3, name: 'Over', active: true, ends_at: '2000-01-01T00:00:00Z', amount: { value: '1' }, amount_raised: { value: '0' } },
      ] });
    }
    return send(404, { error: { message: 'not found' } });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return { state, id, base: `http://127.0.0.1:${server.address().port}` };
}

test('Tiltify: finds a team campaign, reads the total and incentives, and keeps the secret', async (t) => {
  const fake = await fakeTiltify(t);
  const dataDir = tempDir(t);
  const tiltify = createTiltify({ dataDir, config: { apiBase: fake.base } });

  tiltify.saveSettings({ clientId: 'cid', clientSecret: 'wrong', campaign: fake.id });
  await tiltify.refresh();
  assert.match(tiltify.status().error, /didn't accept the Client ID and Secret/);

  tiltify.saveSettings({ clientId: 'cid', clientSecret: 'shh', campaign: fake.id });
  await tiltify.refresh();
  let status = tiltify.status();
  assert.equal(status.error, null);
  assert.equal(status.campaignName, 'magFAST 2026');
  assert.deepEqual(status.total, { value: 900, currency: 'USD' });
  // An ID that isn't a personal campaign is tried as a team campaign; polls it doesn't have are skipped.
  assert.ok(fake.state.requests.includes(`/api/public/campaigns/${fake.id}`));
  assert.deepEqual(status.incentives, [{ kind: 'target', id: '1', name: 'Live', raised: 120.5, goal: 500 }]);
  assert.doesNotMatch(JSON.stringify(status), /shh|tok/);

  // A token that stops working is replaced once.
  fake.state.total = 1234.5;
  fake.state.expireToken = true;
  await tiltify.refresh({ withIncentives: false });
  assert.equal(tiltify.status().error, null);
  assert.equal(tiltify.total().value, 1234.5);

  // A blank secret keeps the saved one; a team link works too.
  tiltify.saveSettings({ clientId: 'cid', clientSecret: '', campaign: 'https://tiltify.com/+magfest/cp' });
  await tiltify.refresh();
  status = tiltify.status();
  assert.equal(status.error, null);
  assert.equal(status.hasSecret, true);
  assert.equal(createTiltify({ dataDir, config: { apiBase: fake.base } }).total().value, 1234.5, 'the total is kept for after a restart');

  assert.throws(() => tiltify.saveSettings({ campaign: 'not a link' }), /Tiltify link/);

  // A test amount shows in place of the total, but isn't the real total and isn't kept.
  tiltify.setTestTotal('12345.678');
  status = tiltify.status();
  assert.deepEqual(status.total, { value: 12345.68, currency: 'USD' });
  assert.equal(status.testTotal, 12345.68);
  assert.equal(status.realTotal.value, 1234.5);
  assert.equal(tiltify.total().value, 1234.5);
  assert.equal(createTiltify({ dataDir, config: { apiBase: fake.base } }).status().testTotal, null);
  assert.throws(() => tiltify.setTestTotal(-1), /0 or more/);
  tiltify.setTestTotal(null);
  assert.equal(tiltify.status().total.value, 1234.5);
});

test('the server celebrates a milestone when the total passes it, and serves uploads safely', async (t) => {
  const fake = await fakeTiltify(t);
  const root = tempDir(t);
  const app = createApp({ dataDir: path.join(root, 'data'), outputDir: path.join(root, 'out'), tiltify: { apiBase: fake.base } });
  const { port } = await app.listen(0, '127.0.0.1');
  const client = connect(`http://127.0.0.1:${port}`, { transports: ['websocket'] });
  t.after(async () => {
    client.close();
    await app.close();
  });
  const request = (event, payload) => client.timeout(5000).emitWithAck(event, payload);
  const celebrations = [];
  client.on('celebrate', (c) => celebrations.push(c));

  await request('graphics:omnibar', { milestones: [{ id: 'm', amount: 1000, message: 'Four digits!' }] });
  assert.deepEqual(await request('tiltify:settings', { clientId: 'cid', clientSecret: 'shh', campaign: fake.id }), { ok: true, error: null });
  assert.equal(celebrations.length, 0, 'the first total read celebrates nothing');

  fake.state.total = 1500;
  await request('tiltify:refresh');
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(celebrations.map((c) => [c.id, c.amount, c.message, c.test]), [['m', 1000, 'Four digits!', false]]);

  // A test amount above a milestone doesn't pass it.
  await request('graphics:omnibar', { milestones: [{ id: 'm', amount: 1000, message: 'Four digits!' }, { id: 'big', amount: 50000 }] });
  await request('tiltify:test-total', { value: 99999 });
  await request('tiltify:refresh');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(celebrations.length, 1);
  assert.equal((await request('graphics:omnibar', {})).ok, true);
  await request('tiltify:test-total', { value: null });

  // A test play from the dashboard.
  await request('graphics:celebrate', { id: 'm' });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(celebrations.at(-1).test, true);
  assert.equal((await request('graphics:celebrate', { id: 'gone' })).ok, false);

  // An uploaded SVG is served with a policy that stops it running scripts.
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
  const put = await fetch(`http://127.0.0.1:${port}/api/graphics/logo`, { method: 'PUT', headers: { 'X-Filename': 'x.svg' }, body: svg });
  const { logo } = await put.json();
  const got = await fetch(`http://127.0.0.1:${port}/graphics-assets/logo/${logo.id}`);
  assert.equal(got.headers.get('content-type'), 'image/svg+xml');
  assert.match(got.headers.get('content-security-policy'), /default-src 'none'.*sandbox/);
  const bad = await fetch(`http://127.0.0.1:${port}/api/graphics/logo`, { method: 'PUT', headers: { 'X-Filename': 'x.png' }, body: 'nope' });
  assert.equal(bad.status, 400);

  // An icon for totals from $5,000, and its new amount.
  const added = await fetch(`http://127.0.0.1:${port}/api/graphics/total-icon?from=5000`, { method: 'PUT', headers: { 'X-Filename': 'red.svg' }, body: svg });
  const { icon } = await added.json();
  assert.equal(icon.from, 5000);
  assert.equal((await fetch(`http://127.0.0.1:${port}/graphics-assets/total/${icon.id}`)).headers.get('content-type'), 'image/svg+xml');
  assert.equal((await request('graphics:total-icons', { icons: [{ id: icon.id, from: 7500 }] })).ok, true);
  assert.equal((await request('graphics:total-icons', { icons: [{ id: 'gone', from: 1 }] })).ok, false);

  // A ticker message's image: added, served and removed.
  assert.equal((await request('graphics:omnibar', { messages: [{ id: 'msg', title: '', text: 'Donate!' }] })).ok, true);
  const image = await fetch(`http://127.0.0.1:${port}/api/graphics/message-image/msg`, { method: 'PUT', headers: { 'X-Filename': 'navi.svg' }, body: svg });
  assert.equal((await image.json()).ok, true);
  assert.equal((await fetch(`http://127.0.0.1:${port}/graphics-assets/message/msg`)).headers.get('content-type'), 'image/svg+xml');
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/graphics/message-image/msg`, { method: 'DELETE' })).status, 200);
  assert.equal((await fetch(`http://127.0.0.1:${port}/graphics-assets/message/msg`)).status, 404);
  const orphan = await fetch(`http://127.0.0.1:${port}/api/graphics/message-image/nope`, { method: 'PUT', headers: { 'X-Filename': 'x.svg' }, body: svg });
  assert.equal(orphan.status, 400);

  // The graphics pages and theme files are served.
  assert.equal((await fetch(`http://127.0.0.1:${port}/graphics/omnibar`)).status, 200);
  assert.equal((await fetch(`http://127.0.0.1:${port}/themes/oot-2026/theme.css`)).status, 200);
});

test('upcoming run titles and the countdown are settings', () => {
  const d = normalizeOmnibar({});
  assert.equal(d.nextTitle, 'UP NEXT');
  assert.equal(d.laterTitle, 'COMING LATER');
  assert.equal(d.showCountdown, true);
  assert.equal(d.countdownFrom, 'timer');
  assert.equal(d.countdownDays, false);
  assert.equal(d.upcomingCount, 5);
  assert.equal(d.incentiveCount, 0);
  const counts = normalizeOmnibar({ upcomingCount: 9, incentiveCount: -3, countdownDays: true });
  assert.deepEqual([counts.upcomingCount, counts.incentiveCount, counts.countdownDays], [5, 0, true]);
  assert.equal(normalizeOmnibar({ upcomingCount: 0 }).upcomingCount, 1);
  const o = normalizeOmnibar({ nextTitle: '  Next  ', laterTitle: '', showCountdown: false, countdownFrom: 'nope' });
  assert.deepEqual([o.nextTitle, o.laterTitle, o.showCountdown, o.countdownFrom], ['Next', '', false, 'timer']);
  assert.equal(normalizeOmnibar({ countdownFrom: 'horaro' }).countdownFrom, 'horaro');
});

test('the countdown reads in minutes', () => {
  const min = 60_000;
  assert.equal(formatCountdown(25 * min), 'IN 25 MIN');
  assert.equal(formatCountdown(80 * min + 10_000), 'IN 1 HR 20 MIN');
  assert.equal(formatCountdown(120 * min), 'IN 2 HR');
  assert.equal(formatCountdown(181 * 60 * min + 15 * min), 'IN 181 HR 15 MIN');
  // With days.
  const days = { days: true };
  assert.equal(formatCountdown(30 * 60 * min + 15 * min, days), 'IN 1 DAY 6 HR 15 MIN');
  assert.equal(formatCountdown(48 * 60 * min, days), 'IN 2 DAYS');
  assert.equal(formatCountdown(49 * 60 * min + 5 * min, days), 'IN 2 DAYS 1 HR 5 MIN');
  assert.equal(formatCountdown(25 * min, days), 'IN 25 MIN');
  assert.equal(formatCountdown(40_000), 'IN 1 MIN');
  assert.equal(formatCountdown(20_000), 'STARTING SOON');
  assert.equal(formatCountdown(-5 * min), 'STARTING SOON');
  assert.equal(formatCountdown(null), '');
});

test('upcoming runs start times follow the timer, or come from Horaro', () => {
  const H = 3_600_000;
  const T0 = Date.UTC(2027, 0, 7, 16);
  // The schedule: each item's start and Duration (run plus setup).
  const items = [
    { name: 'Ocarina of Time', category: 'LIVE in Concert', duration: '3:00:00', scheduled: T0 },
    { name: 'Halo 3', category: 'Easy difficulty', duration: '2:00:00', scheduled: T0 + 3 * H },
    { name: 'A Link to the Past', category: 'Randomizer', duration: '3:00:00', scheduled: T0 + 5 * H },
    { name: 'Juggle Show', category: '', duration: '1:00:00', scheduled: T0 + 8 * H },
  ];
  const live = normalizeLive({
    current: { name: 'Ocarina of Time', category: 'LIVE in Concert', estimate: '2:30:00' },
    next: { name: 'Halo 3', category: 'Easy difficulty', estimate: '1:30:00' },
    future: [{ name: 'A Link to the Past', category: 'Randomizer' }, { name: '' }, { name: 'Juggle Show' }],
    schedule: { nextIndex: 1, nextKey: 'x', imported: { next: null, future: [] } },
  });

  // Not started yet: Horaro's times.
  const before = upcomingStarts({ live, timer: emptyTimer(), items, now: T0 });
  assert.deepEqual(before, { next: T0 + 3 * H, future: [T0 + 5 * H, null, T0 + 8 * H, null] });

  // Started 30 minutes late, and an hour in: everything moves back by those 30 minutes.
  const start = T0 + 0.5 * H;
  const running = { ...emptyTimer(), status: 'running', startedAt: start };
  const now = start + H;
  assert.deepEqual(upcomingStarts({ live, timer: running, items, now }), {
    next: start + 3 * H, future: [start + 5 * H, null, start + 8 * H, null],
  });
  // A 10-minute pause pushes them back 10 minutes.
  const paused = { ...emptyTimer(), status: 'paused', banked: H - 10 * 60_000 };
  assert.equal(upcomingStarts({ live, timer: paused, items, now }).next, start + 10 * 60_000 + 3 * H);
  // Finished at 2:30: the setup still counts, up to the Duration.
  const finished = { ...emptyTimer(), status: 'finished', banked: 2.5 * H, stoppedAt: start + 2.5 * H };
  assert.equal(upcomingStarts({ live, timer: finished, items, now: start + 2.6 * H }).next, start + 3 * H);
  // Horaro's times when chosen, whatever the timer says.
  assert.equal(upcomingStarts({ live, timer: running, items, from: 'horaro', now }).next, T0 + 3 * H);

  // Without a schedule, the estimates are added up; a run with no estimate ends the chain.
  const plain = upcomingStarts({ live, timer: running, items: [], now });
  assert.equal(plain.next, start + 2.5 * H);
  assert.deepEqual(plain.future, [start + 4 * H, null, null, null]);
});
