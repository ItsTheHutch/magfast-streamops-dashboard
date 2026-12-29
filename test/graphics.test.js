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
import { crossedMilestones, formatMoney, normalizeOmnibar, tickerItems } from '../public/shared/graphics.js';
import { normalizeLive } from '../public/shared/model.js';
import { normalizeScene, normalizeWidget, openIncentives, scheduleSlots, starterLayout } from '../public/shared/widgets.js';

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
  assert.deepEqual(items.map((i) => i.label).slice(0, 3), ['Hey! Listen!', 'Up next', 'Incentive']);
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
  assert.deepEqual(o.messages, [{ id: 'a', text: 'hi', on: true }]);
  assert.equal(o.itemSeconds, 4);
  assert.equal(o.logoSeconds, 120);
  assert.equal(o.scrollSpeed, 60);
  assert.equal(normalizeOmnibar({}).scrollSpeed, 170);
  assert.deepEqual(o.milestones.map((m) => [m.id, m.amount]), [['m1', 15000.56], ['m2', 20000]]);
  assert.equal(formatMoney(18250.99), '$18,250');
  assert.equal(formatMoney(18250.5, 'USD', { cents: true }), '$18,250.50');
  assert.equal(formatMoney(5, 'nope'), '$5');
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

test('widgets: settings are checked against their type, and fall back to defaults', () => {
  const w = normalizeWidget({ id: 'a', type: 'schedule', settings: { later: 9, layout: 'diagonal', showPronouns: 'yes', scale: 5, heading: '  Next!  ' } });
  assert.equal(w.name, 'Schedule');
  assert.equal(w.settings.later, 4);
  assert.equal(w.settings.layout, 'vertical');
  assert.equal(w.settings.showPronouns, true);
  assert.equal(w.settings.scale, 1.8);
  assert.equal(w.settings.heading, 'Next!');
  assert.equal(w.settings.panel, 'fade');
  assert.equal(normalizeWidget({ id: 'b', type: 'text' }).settings.panel, 'none', 'types have their own look defaults');
  assert.equal(normalizeWidget({ id: 'c', type: 'nope' }), null);
  assert.equal(normalizeWidget({ type: 'text' }), null);

  // Scene items stay on the stage and keep a usable size.
  const scene = normalizeScene({ id: 's', items: [{ id: 'i', widget: 'a', x: 1900, y: -50, width: 5, height: 5000 }, { id: '', widget: 'a' }] });
  assert.deepEqual(scene.items, [{ id: 'i', widget: 'a', x: 1880, y: 0, width: 40, height: 1080 }]);
  assert.equal(scene.name, 'Scene');

  const { widgets, scenes } = starterLayout();
  assert.deepEqual(widgets.map((x) => x.type), ['schedule', 'incentives']);
  assert.ok(scenes[0].items.every((item) => widgets.some((x) => x.id === item.widget)));
});

test('the schedule and incentives widgets show the right runs and incentives', () => {
  const live = normalizeLive({
    next: { name: 'Majora\'s Mask', estimate: '2:10:00', performers: [{ name: 'Kirara', pronouns: 'she/her' }, { name: '' }, { name: 'Xero' }] },
    future: [{ name: 'Juggleshow', type: 'host', performers: 'Jules' }, { name: '' }, { name: 'Wind Waker', performers: 'A, B, C' }, { name: 'Race', performers: 'X vs Y' }],
  });
  const { next, later } = scheduleSlots(live);
  assert.deepEqual(next.performers, [{ name: 'Kirara', pronouns: 'she/her' }, { name: 'Xero', pronouns: '' }]);
  assert.deepEqual(later.map((r) => r.name), ['Juggleshow', 'Wind Waker', 'Race']);
  assert.deepEqual(later[1].performers.map((p) => p.name), ['A', 'B', 'C']);
  assert.deepEqual(later[2].performers.map((p) => p.name), ['X vs Y']);
  assert.equal(scheduleSlots(normalizeLive({ future: [{ name: 'One' }, { name: 'Two' }] })).next.name, 'One', 'the first Future run stands in for an empty Next Segment');

  const list = [
    { kind: 'target', id: '1', raised: 120, goal: 500 },
    { kind: 'target', id: '2', raised: 500, goal: 500 },
    { kind: 'target', id: '3', raised: 5, goal: 0 },
    { kind: 'poll', id: '4', options: [{ name: 'LINK', raised: 40 }] },
    { kind: 'poll', id: '5', options: [] },
  ];
  assert.deepEqual(openIncentives(list).map((i) => i.id), ['1', '4']);
  assert.deepEqual(openIncentives(list, { polls: false }).map((i) => i.id), ['1']);
});

test('graphics: widgets and scenes are added, changed, kept and deleted', (t) => {
  const dataDir = tempDir(t);
  const graphics = createGraphics({ dataDir, themesDir: THEMES });
  let status = graphics.status();
  assert.equal(status.scenes[0].name, 'Up next', 'a new install starts with the Up next scene');

  const text = graphics.saveWidget({ type: 'text', name: 'BRB', settings: { text: 'Be right back' } });
  assert.throws(() => graphics.saveWidget({ type: 'clock' }), /no widget of that kind/);
  const changed = graphics.saveWidget({ id: text.id, type: 'schedule', settings: { scale: 1.5 } });
  assert.equal(changed.type, 'text', 'a widget keeps its type');
  assert.equal(changed.settings.text, 'Be right back', 'other settings are kept');
  assert.equal(changed.settings.scale, 1.5);

  const scene = graphics.saveScene({ name: 'Break', items: [{ id: 'one', widget: text.id, x: 100, y: 100, width: 800, height: 140 }] });
  assert.throws(() => graphics.saveScene({ id: scene.id, items: [{ id: 'x', widget: 'gone' }] }), /widget was deleted/);
  assert.throws(() => graphics.saveScene({ id: scene.id, items: [{ id: 'x', widget: text.id }, { id: 'x', widget: text.id }] }), /its own id/);
  graphics.saveScene({ id: scene.id, name: 'Be right back' });
  status = createGraphics({ dataDir, themesDir: THEMES }).status();
  assert.equal(status.scenes.find((s) => s.id === scene.id).name, 'Be right back', 'kept after a restart');
  assert.equal(status.scenes.find((s) => s.id === scene.id).items.length, 1, 'renaming keeps the items');

  // Deleting a widget takes it out of its scenes.
  graphics.deleteWidget(text.id);
  assert.deepEqual(graphics.status().scenes.find((s) => s.id === scene.id).items, []);
  graphics.deleteScene(scene.id);
  assert.equal(graphics.status().scenes.some((s) => s.id === scene.id), false);
  assert.throws(() => graphics.deleteScene(scene.id), /already deleted/);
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

  // The graphics pages and theme files are served.
  assert.equal((await fetch(`http://127.0.0.1:${port}/graphics/omnibar`)).status, 200);
  assert.equal((await fetch(`http://127.0.0.1:${port}/graphics/scene/up-next`)).status, 200);
  assert.equal((await fetch(`http://127.0.0.1:${port}/widgets/up-next-schedule`)).status, 200);
  const { widget } = await request('graphics:widget-save', { type: 'text' });
  assert.equal(widget.type, 'text');
  assert.equal((await request('graphics:scene-save', { name: 'Break', items: [{ id: 'a', widget: widget.id }] })).scene.items.length, 1);
  assert.equal((await fetch(`http://127.0.0.1:${port}/themes/oot-2026/theme.css`)).status, 200);
});
