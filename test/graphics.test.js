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
    milestones: [{ id: 'm2', amount: '20000' }, { id: 'm1', amount: 15000.555, message: 'x' }, { id: 'm3', amount: -5 }],
  });
  assert.deepEqual(o.messages, [{ id: 'a', text: 'hi', on: true }]);
  assert.equal(o.itemSeconds, 4);
  assert.equal(o.logoSeconds, 120);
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
  assert.throws(() => graphics.saveTheme({ preset: 'nope' }), /isn't installed/);
  graphics.resetThemeColors();
  assert.equal(graphics.status().theme.colors.accent, oot.colors.accent);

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

test('graphics uploads: logos and fonts are checked, ordered and deleted', (t) => {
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
  graphics.clearFont('display');
  assert.deepEqual(graphics.status().theme.fonts.display, { uploaded: false, family: 'Cinzel Variable' });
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
  assert.equal((await fetch(`http://127.0.0.1:${port}/themes/oot-2026/theme.css`)).status, 200);
});
