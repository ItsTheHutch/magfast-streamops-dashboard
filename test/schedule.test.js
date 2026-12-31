import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { normalizeLive, promoteNext } from '../public/shared/model.js';
import {
  cellText,
  fetchHoraro,
  itemsFromHoraro,
  loadIntoLive,
  normalizeScheduleSettings,
  parseScheduleUrl,
  scheduleDefaults,
  syncLive,
} from '../src/schedule.js';

// A few runs from the real magFAST 2026 schedule, including a cancelled one and a race.
const horaro = JSON.parse(fs.readFileSync(new URL('./fixtures/horaro-magfast-2026.json', import.meta.url), 'utf8')).data;
// That schedule marks interstitials in its Category column.
const settings = normalizeScheduleSettings({ columns: { type: 'Category' } }, scheduleDefaults({ event: 'magfast', schedule: '2026' }));
const { items } = itemsFromHoraro(horaro, settings);
const directory = [{ id: '1', name: 'BlazeBops', pronouns: 'she/her', social: { platform: 'twitch', handle: 'BlazeBops' } }];

test('parseScheduleUrl accepts full and short addresses', () => {
  assert.deepEqual(parseScheduleUrl('https://horaro.net/magfast/2027'), { event: 'magfast', schedule: '2027' });
  assert.deepEqual(parseScheduleUrl('horaro.net/magfast/2027?x=1'), { event: 'magfast', schedule: '2027' });
  assert.deepEqual(parseScheduleUrl('magfast/2027'), { event: 'magfast', schedule: '2027' });
  assert.throws(() => parseScheduleUrl('https://horaro.net/magfast'), /like https:\/\/horaro\.net/);
});

test('cellText keeps the text of Markdown links and emphasis', () => {
  assert.equal(cellText('[BlazeBops](https://twitch.tv/BlazeBops) vs **AllGood**'), 'BlazeBops vs AllGood');
  assert.equal(cellText(null), '');
});

test('Horaro items become runs with types, clean categories and estimates', () => {
  assert.deepEqual(
    { ...items[1], scheduled: undefined },
    { index: 1, type: 'core', name: 'Mega Man X', category: 'Lemons%', estimate: '1:30:00', duration: '1:30:00', performers: 'BlazeBops', scheduled: undefined, start: null, cancelled: false },
  );
  assert.equal(items[2].type, 'host');
  assert.equal(items[2].category, '');
  assert.equal(items[4].category, 'Interview');
  assert.equal(items[0].type, 'core');
  assert.equal(items[0].category, 'Behold! The Lemons.');
  assert.equal(items[6].cancelled, true);
  assert.equal(typeof items[1].scheduled, 'number');
});

test('without a segment type column, every run is Core Content and nothing is reported', () => {
  const plain = normalizeScheduleSettings({ columns: { estimate: '' } }, scheduleDefaults({}));
  assert.equal(plain.columns.type, '');
  const { items: runs, warnings } = itemsFromHoraro(horaro, plain);
  assert.deepEqual(warnings, []);
  assert.ok(runs.every((run) => run.type === 'core'));
});

test('the Start column uses Horaro\'s start time unless another column is chosen', () => {
  assert.equal(scheduleDefaults({}).columns.start, '');
  for (const start of ['', 'When', ' when ']) {
    const { items: runs, warnings } = itemsFromHoraro(horaro, normalizeScheduleSettings({ columns: { start, estimate: '' } }, scheduleDefaults({})));
    assert.deepEqual(warnings, []);
    assert.equal(runs[1].start, null);
  }
  const { items: runs } = itemsFromHoraro(horaro, normalizeScheduleSettings({ columns: { start: 'who' } }, scheduleDefaults({})));
  assert.equal(runs[1].start, 'BlazeBops');
  const { items: fallback, warnings } = itemsFromHoraro(horaro, normalizeScheduleSettings({ columns: { start: 'Local time' } }, scheduleDefaults({})));
  assert.match(warnings[0], /No "Local time" column for start times/);
  assert.equal(fallback[1].start, null);
});

test('the estimate comes from the Estimate column, and the duration from Horaro\'s length', () => {
  const data = {
    columns: ['What', 'Category', 'Who', 'Estimate'],
    items: [
      { length_t: 10800, scheduled_t: 1799341200, data: ['Ocarina of Time', 'LIVE in Concert', 'Ganon11', '02:30:00'] },
      { length_t: 900, scheduled_t: 1799352000, data: ['Break', null, null, null] },
    ],
  };
  const { items: runs, warnings } = itemsFromHoraro(data, normalizeScheduleSettings({}, scheduleDefaults({})));
  assert.deepEqual(warnings, []);
  assert.deepEqual(runs.map((r) => [r.estimate, r.duration]), [['2:30:00', '3:00:00'], ['', '0:15:00']]);
  // With no Estimate column chosen (or none in the schedule), the estimate is the duration.
  const blank = itemsFromHoraro(data, normalizeScheduleSettings({ columns: { estimate: '' } }, scheduleDefaults({})));
  assert.deepEqual(blank.items.map((r) => r.estimate), ['3:00:00', '0:15:00']);
  const missing = itemsFromHoraro({ ...data, columns: ['What', 'Category', 'Who', 'Run time'] }, normalizeScheduleSettings({}, scheduleDefaults({})));
  assert.match(missing.warnings[0], /No "Estimate" column for estimates/);
  assert.equal(missing.items[0].estimate, '3:00:00');
});

test('missing columns are reported', () => {
  const custom = normalizeScheduleSettings({ columns: { performers: 'Runners' } }, scheduleDefaults({}));
  const { warnings } = itemsFromHoraro(horaro, custom);
  assert.match(warnings[0], /No "Runners" column for performers/);
});

test('Load as Next fills Next Segment and four Future runs, skipping cancelled runs', () => {
  const live = loadIntoLive(normalizeLive({ current: { type: 'core', name: 'Pre-show' } }), items, 5, directory);
  assert.equal(live.current.name, 'Pre-show');
  assert.equal(live.next.name, 'Mega Man X Weakness Quiz');
  assert.equal(live.next.type, 'host');
  assert.deepEqual(live.next.performers.slice(0, 2).map((p) => p.name), ['Xerobladedge', 'TheSkipper1995']);
  assert.deepEqual(live.future.map((r) => r.name), ['Super Mario 64 (DX Mod)', 'World Mario Super', 'Untitled Goose Game', 'Mega Man X (2 Players 1 Controller)']);
  assert.equal(live.schedule.nextIndex, 5);
});

test('moving to Live pulls the next run from the schedule into the last row', () => {
  const loaded = loadIntoLive(normalizeLive({}), items, 0, directory);
  const promoted = promoteNext(loaded, directory, items);
  assert.equal(promoted.current.name, 'MEGA Pre Show X');
  assert.equal(promoted.next.name, 'Mega Man X');
  assert.equal(promoted.next.performers[0].pronouns, 'she/her');
  assert.deepEqual(promoted.future.map((r) => r.name), ['Potpourri Versus!', 'Mega Man X2', 'Xbox Prototype Interview', 'Mega Man X Weakness Quiz']);
  assert.equal(promoted.schedule.nextIndex, 1);
  // Still in step: a refresh with the same schedule changes nothing.
  assert.equal(syncLive(promoted, items, directory), null);
});

test('a refresh updates untouched rows, keeps hand-edited ones, and follows runs that moved', () => {
  let live = loadIntoLive(normalizeLive({}), items, 1, directory);
  live = normalizeLive({ ...live, future: live.future.map((r, i) => (i === 1 ? { ...r, category: 'Edited by hand' } : r)) });

  // On Horaro: a run is added at the top, and the estimate of the first future run changes.
  const changed = structuredClone(horaro);
  changed.items.unshift({ ...changed.items[0], data: ['Opening ceremony', 'Interstitial', 'Staff'] });
  changed.items[3].length_t = 1200;
  const updated = itemsFromHoraro(changed, settings).items;

  const synced = syncLive(live, updated, directory);
  assert.equal(synced.schedule.nextIndex, 2);
  assert.equal(synced.next.name, 'Mega Man X');
  assert.equal(synced.future[0].estimate, '0:20:00');
  assert.equal(synced.future[1].category, 'Edited by hand');
});

test('when Horaro\'s API fails, the schedule\'s JSON export is used, with the hidden key', async (t) => {
  const seen = [];
  const exported = JSON.stringify({ meta: {}, schedule: { ...horaro, url: '/magfast/2026' } });
  const server = http.createServer((req, res) => {
    seen.push(req.url);
    if (req.url.startsWith('/-/api/v1/')) res.writeHead(500, { 'Content-Type': 'application/json' }).end('{"status":500}');
    else if (req.url.startsWith('/magfast/2026.json')) res.writeHead(200, { 'Content-Type': 'application/json' }).end(exported);
    else res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const data = await fetchHoraro({ url: 'magfast/2026', hiddenKey: 's3cret' }, base);
  assert.equal(data.items.length, horaro.items.length);
  assert.equal(data.link, `${base}/magfast/2026`);
  assert.ok(seen.includes('/magfast/2026.json?hiddenkey=s3cret'), seen.join(' '));

  await assert.rejects(fetchHoraro({ url: 'magfast/2099', hiddenKey: '' }, base), /no schedule at magfast\/2099/);
});
