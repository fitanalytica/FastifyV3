import { test, expect, beforeAll, afterAll } from 'vitest';
import { gzipSync } from 'node:zlib';
import { build, createAccount, type Account, type TestApp } from '../helpers/app.js';
import { putWalkToday } from '../../src/services/walk/putToday.js';
import { bearer } from '../helpers/fixtures.js';

// The unified sync call (docs/data/sync.md): the envelope, per-section results, and the walk section.
let app: TestApp;
let a: Account;
const DAY = 86400;
const today = Math.floor(Date.now() / 1000 / DAY) * DAY;

const sync = (payload: unknown, token = a.phoneToken) => app.inject({ method: 'POST', url: '/phone/v3/sync', headers: bearer(token), payload: payload as object });
const row = async () => (await app.pg.writer.query('SELECT * FROM walkdata WHERE userid = $1', [a.userid])).rows[0];
const TODAY = { dtgraph: today, stepcount: 4200, distance: 3100, ascend: 3, max_steps: 21000, max_steps_date: today - 9 * DAY, max_distance: 15000, max_distance_date: today - 9 * DAY, steps_goal: 8000 };
const HISTORY = { base: today, dtgraph_json: [1, 2, 0], stepcount_json: [5000, 6000, 7000], ascend_json: [1, 2, 3], distance_json: [3500, 4200, 5000], iso_json: [['IN', 2], ['FR', 1]] };

beforeAll(async () => {
  app = await build();
  a = await createAccount(app);
});
afterAll(async () => {
  await app.pg.writer.query('DELETE FROM walkdata WHERE userid = $1', [a.userid]);
  await a.remove();
  await app.close();
});

test('an empty call is fine: nothing saved, nothing back', async () => {
  const res = await sync({});
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ results: {}, down: {}, more: false });
});

test('walk: history and today in one request, both saved, one answer', async () => {
  const res = await sync({ up: { walk: { history: HISTORY, today: TODAY } } });
  expect(res.statusCode).toBe(200);
  expect(res.json().results).toEqual({ walk: { ok: true, history: 'ok', today: 'ok' } });
  expect(await row()).toMatchObject({ dtgraph: today, stepcount: 4200, history_base: today, stepcount_json: [5000, 6000, 7000], iso_json: [['IN', 2], ['FR', 1]], descend: null });
});

test('walk: today alone, or history alone', async () => {
  expect((await sync({ up: { walk: { today: { ...TODAY, stepcount: 4300 } } } })).json().results.walk).toEqual({ ok: true, today: 'ok' });
  expect((await row()).stepcount).toBe(4300);
  expect((await sync({ up: { walk: { history: HISTORY } } })).json().results.walk).toEqual({ ok: true, history: 'ok' });
});

test('walk: within the same day the higher steps, metres and floors are kept (a second device that saw less does not lower them); a new day takes what is sent', async () => {
  // Through the service itself (the sync route has a rate limit the other tests use up).
  await putWalkToday(app, a.userid, { ...TODAY, stepcount: 5000, distance: 4000, ascend: 5 });
  await putWalkToday(app, a.userid, { ...TODAY, stepcount: 4100, distance: 3000, ascend: 2 });
  expect(await row()).toMatchObject({ stepcount: 5000, distance: 4000, ascend: 5 });
  await putWalkToday(app, a.userid, { ...TODAY, dtgraph: today + DAY, stepcount: 100, distance: 80, ascend: 0 });
  expect(await row()).toMatchObject({ dtgraph: today + DAY, stepcount: 100, distance: 80, ascend: 0 });
  await putWalkToday(app, a.userid, { ...TODAY, stepcount: 4300 });
  expect((await row()).stepcount).toBe(4300);
});

test('walk: a history that is refused makes today wait, and says so; today is not written', async () => {
  const before = (await row()).stepcount;
  const res = await sync({ up: { walk: { history: { ...HISTORY, ascend_json: [1] }, today: { ...TODAY, stepcount: 9999 } } } });
  expect(res.statusCode).toBe(200);
  expect(res.json().results.walk).toEqual({ ok: false, code: 'BAD_HISTORY', history: 'BAD_HISTORY', today: 'WAITING' });
  expect((await row()).stepcount).toBe(before);
});

test('walk: a today that is refused does not undo the history saved in the same request', async () => {
  const res = await sync({ up: { walk: { history: { ...HISTORY, stepcount_json: [1, 2, 3] }, today: { ...TODAY, dtgraph: today + 5 } } } });
  expect(res.json().results.walk).toEqual({ ok: false, code: 'BAD_DTGRAPH', history: 'ok', today: 'BAD_DTGRAPH' });
  expect((await row()).stepcount_json).toEqual([1, 2, 3]);
});

test('a section that is not valid fails alone; a section the server does not have is named; the valid one is saved', async () => {
  const res = await sync({ up: { walk: { today: { ...TODAY, stepcount: 4400 } }, nothing: { x: 1 }, future: 'nonsense' } });
  expect(res.statusCode).toBe(200);
  expect(res.json().results).toEqual({ walk: { ok: true, today: 'ok' }, nothing: { ok: false, code: 'UNKNOWN_SECTION' }, future: { ok: false, code: 'UNKNOWN_SECTION' } });
  const bad = await sync({ up: { walk: { today: { stepcount: 'many' } } } });
  expect(bad.statusCode).toBe(200);
  expect(bad.json().results.walk).toEqual({ ok: false, code: 'BAD_REQUEST' });
  expect((await sync({ up: { walk: { surprise: 1 } } })).json().results.walk).toEqual({ ok: false, code: 'BAD_REQUEST' });
  expect((await row()).stepcount).toBe(4400);
});

test('a name like a built-in property is just an unknown section', async () => {
  expect((await sync({ up: { constructor: {}, toString: 1 } })).json().results).toEqual({ constructor: { ok: false, code: 'UNKNOWN_SECTION' }, toString: { ok: false, code: 'UNKNOWN_SECTION' } });
});

test('the envelope: a body that is not an object, or have with a non-text value, is a 400; a call with no token or a watch token is refused', async () => {
  expect((await sync({ up: [1] })).statusCode).toBe(400);
  expect((await sync({ have: { state: { a: 1 } } })).statusCode).toBe(400);
  expect((await sync({}, a.watchToken)).statusCode).toBe(403);
  const anon = await app.inject({ method: 'POST', url: '/phone/v3/sync', payload: {} });
  expect(anon.statusCode).toBe(400);
  expect(anon.json().code).toBe('INVALID_TOKEN_FORMAT');
});

test('a gzip body is unpacked and handled like a plain one (what the phone sends for a large call)', async () => {
  const body = gzipSync(JSON.stringify({ up: { walk: { history: HISTORY, today: { ...TODAY, stepcount: 4500 } } } }));
  const res = await app.inject({ method: 'POST', url: '/phone/v3/sync', headers: { ...bearer(a.phoneToken), 'content-type': 'application/json', 'content-encoding': 'gzip' }, payload: body });
  expect(res.statusCode).toBe(200);
  expect(res.json().results).toEqual({ walk: { ok: true, history: 'ok', today: 'ok' } });
  expect((await row()).stepcount).toBe(4500);
});

test('walk today: yesterday is kept, and an absent yesterday keeps what is stored', async () => {
  await sync({ up: { walk: { today: { ...TODAY, yesterday: { dtgraph: today - DAY, stepcount: 9000, distance: 6500 } } } } });
  expect(await row()).toMatchObject({ yesterday_dtgraph: today - DAY, yesterday_stepcount: 9000 });
  await sync({ up: { walk: { today: TODAY } } });
  expect((await row()).yesterday_stepcount).toBe(9000);
});

test('walk today: a label that is not a day or is far from the date, a yesterday that is not the day before, or a negative count, is refused with its code', async () => {
  const today1 = async (t: object) => (await sync({ up: { walk: { today: t } } })).json().results.walk;
  expect(await today1({ ...TODAY, dtgraph: today + 5 })).toEqual({ ok: false, code: 'BAD_DTGRAPH', today: 'BAD_DTGRAPH' });
  expect((await today1({ ...TODAY, dtgraph: today - 5 * DAY })).code).toBe('BAD_DTGRAPH');
  expect((await today1({ ...TODAY, yesterday: { dtgraph: today - 2 * DAY, stepcount: 1, distance: 1 } })).code).toBe('BAD_YESTERDAY');
  expect((await today1({ ...TODAY, stepcount: -1 })).code).toBe('BAD_REQUEST');
});

test('walk history: with no row yet one is made; arrays that do not line up, a base that is not a day, or a country that is not 2 letters are refused', async () => {
  await app.pg.writer.query('DELETE FROM walkdata WHERE userid = $1', [a.userid]);
  expect((await sync({ up: { walk: { history: HISTORY } } })).json().results.walk).toEqual({ ok: true, history: 'ok' });
  expect(await row()).toMatchObject({ dtgraph: today, history_base: today, stepcount: null, descend_json: null });
  for (const bad of [{ ...HISTORY, iso_json: [['IN', 5]] }, { ...HISTORY, base: today + 1 }]) {
    expect((await sync({ up: { walk: { history: bad } } })).json().results.walk.code).toBe('BAD_HISTORY');
  }
  expect((await sync({ up: { walk: { history: { ...HISTORY, iso_json: [['india', 3]] } } } })).json().results.walk.code).toBe('BAD_REQUEST');
});

// ---- the activities section: send (the batch) and delete
import { activity, activityRow } from '../helpers/fixtures.js';
import { randomUUID } from 'node:crypto';

test('activities: a batch is saved, one result per item in order, the same as the batch route; a repeat is `exists`', async () => {
  const [x, y] = [activity(a.phoneDownloadid), activity(a.phoneDownloadid, { description: 'second' })];
  const res = await sync({ up: { activities: { send: [x, y] } } });
  expect(res.statusCode).toBe(200);
  const r = res.json().results.activities;
  expect(r.ok).toBe(true);
  expect(r.send.map((i: { status: string }) => i.status)).toEqual(['created', 'created']);
  expect((await activityRow(app, x.activityid)).userid).toBe(a.userid);
  expect((await sync({ up: { activities: { send: [x] } } })).json().results.activities.send[0].status).toBe('exists');
  await app.pg.writer.query('DELETE FROM activities WHERE activityid = ANY($1)', [[x.activityid, y.activityid]]);
});

test('activities: an item the server refuses is `invalid` for itself; the others in the batch are saved', async () => {
  const good = activity(a.phoneDownloadid);
  const bad = { ...activity(a.phoneDownloadid), startdate: 'not a number' };
  const r = (await sync({ up: { activities: { send: [bad, good] } } })).json().results.activities;
  expect(r.send.map((i: { status: string }) => i.status)).toEqual(['invalid', 'created']);
  await app.pg.writer.query('DELETE FROM activities WHERE activityid = $1', [good.activityid]);
});

test('activities: delete marks the activity deleted and answers `ok`; a repeat is ok; an unknown id is NOT_FOUND (not a failure of the section); a late upload of a deleted id is `deleted`', async () => {
  const x = activity(a.phoneDownloadid);
  await sync({ up: { activities: { send: [x] } } });
  const unknown = randomUUID();
  const r = (await sync({ up: { activities: { delete: [x.activityid, unknown] } } })).json().results.activities;
  expect(r).toEqual({ ok: true, delete: { [x.activityid]: 'ok', [unknown]: 'NOT_FOUND' } });
  expect((await activityRow(app, x.activityid)).tosend).toBe(0);
  expect((await sync({ up: { activities: { delete: [x.activityid] } } })).json().results.activities.delete[x.activityid]).toBe('ok');
  expect((await sync({ up: { activities: { send: [x] } } })).json().results.activities.send[0].status).toBe('deleted');
  await app.pg.writer.query('DELETE FROM activities WHERE activityid = $1', [x.activityid]);
});

test('activities: send and delete in one request; one section failing (a refused delete id shape) does not touch the walk section', async () => {
  const x = activity(a.phoneDownloadid);
  const res = await sync({ up: { activities: { send: [x] }, walk: { today: { ...TODAY, stepcount: 4600 } } } });
  expect(res.json().results.activities.send[0].status).toBe('created');
  expect(res.json().results.walk).toEqual({ ok: true, today: 'ok' });
  const bad = await sync({ up: { activities: { delete: ['nope'] }, walk: { today: { ...TODAY, stepcount: 4700 } } } });
  expect(bad.json().results).toEqual({ activities: { ok: false, code: 'BAD_REQUEST' }, walk: { ok: true, today: 'ok' } });
  await app.pg.writer.query('DELETE FROM activities WHERE activityid = $1', [x.activityid]);
});

test('activities: an empty list, more than 20 items, or an unknown key is refused for the section only', async () => {
  for (const up of [{ send: [] }, { send: Array.from({ length: 21 }, () => ({})) }, { delete: [] }, { other: 1 }]) {
    const res = await sync({ up: { activities: up } });
    expect(res.statusCode).toBe(200);
    expect(res.json().results.activities).toEqual({ ok: false, code: 'BAD_REQUEST' });
  }
});

test('activities: the watch token cannot send (the call is for the phone)', async () => {
  expect((await sync({ up: { activities: { send: [activity(a.phoneDownloadid)] } } }, a.watchToken)).statusCode).toBe(403);
});

// ---- inbox, state, profile, device
test('inbox: pull gives the watch activities waiting, oldest first, with their tracks; ack takes them out; the next pull is empty', async () => {
  const w = [activity(a.watchDownloadid, { iswatch: true, startdate: 1731480000 }), activity(a.watchDownloadid, { iswatch: true, startdate: 1731483700, enddate: 1731485000 })];
  const sent = await app.inject({ method: 'POST', url: '/wearable/v3/activities/batch', headers: bearer(a.watchToken), payload: { activities: w } });
  expect(sent.statusCode).toBe(200);
  const first = (await sync({ up: { inbox: { pull: true } } })).json();
  expect(first.results.inbox).toEqual({ ok: true });
  expect(first.down.inbox.activities.map((x: { activityid: string }) => x.activityid)).toEqual(w.map(x => x.activityid));
  expect(first.more).toBe(false);
  const ack = (await sync({ up: { inbox: { ack: w.map(x => x.activityid), pull: true } } })).json();
  expect(ack.results.inbox.ack.sort()).toEqual(w.map(x => x.activityid).sort());
  expect(ack.down.inbox.activities).toEqual([]);
  expect((await sync({ up: { inbox: { ack: [w[0].activityid] } } })).json().results.inbox.ack).toEqual([]);
  expect((await sync({ up: { inbox: { ack: [w[0].activityid] } } })).json().down).toEqual({});
  await app.pg.writer.query('DELETE FROM activities WHERE activityid = ANY($1)', [w.map(x => x.activityid)]);
});

test('inbox: more than one pull gives is `more`, and sending the acks and pulling again brings the rest', async () => {
  const w = Array.from({ length: 22 }, (_, i) => activity(a.watchDownloadid, { iswatch: true, startdate: 1731500000 + i * 100, enddate: 1731500050 + i * 100 }));
  for (let i = 0; i < w.length; i += 20) await app.inject({ method: 'POST', url: '/wearable/v3/activities/batch', headers: bearer(a.watchToken), payload: { activities: w.slice(i, i + 20) } });
  const one = (await sync({ up: { inbox: { pull: true } } })).json();
  expect(one.down.inbox.activities).toHaveLength(20);
  expect(one.more).toBe(true);
  const two = (await sync({ up: { inbox: { ack: one.down.inbox.activities.map((x: { activityid: string }) => x.activityid), pull: true } } })).json();
  expect(two.down.inbox.activities).toHaveLength(2);
  expect(two.more).toBe(false);
  await app.pg.writer.query('DELETE FROM activities WHERE activityid = ANY($1)', [w.map(x => x.activityid)]);
});

test('inbox: a bad ack list is refused for the section only', async () => {
  for (const inbox of [{ ack: [] }, { ack: ['x'] }, { pull: 'yes please' }, { other: 1 }]) {
    expect((await sync({ up: { inbox } })).json().results.inbox).toEqual({ ok: false, code: 'BAD_REQUEST' });
  }
});

test('state: the whole state comes back in down.state; with the current versions the catalogue and ads are just their versions', async () => {
  const first = (await sync({ up: { state: { platform: 'ios' } } })).json();
  expect(first.results.state).toEqual({ ok: true });
  expect(first.down.state).toHaveProperty('entitlement');
  expect(first.down.state.catalog).toHaveProperty('version');
  const { catalog, ads } = first.down.state;
  const again = (await sync({ up: { state: { platform: 'ios', catalog: catalog.version, ads: ads.version } } })).json();
  expect(again.down.state.catalog).toEqual({ version: catalog.version });
  expect(again.down.state.ads).toEqual({ version: ads.version });
  expect((await sync({ up: { state: { platform: 'windows' } } })).json().results.state).toEqual({ ok: false, code: 'BAD_REQUEST' });
  expect((await sync({ up: { state: { catalog: 'xyz' } } })).json().results.state.code).toBe('BAD_REQUEST');
});

test('profile: put makes or changes the profile and answers the fields as saved; visibility changes the privacy; each fails alone', async () => {
  await app.pg.writer.query('DELETE FROM userinfo WHERE userid = $1', [a.userid]);
  const hidden = (await sync({ up: { profile: { visibility: { hidden: true } } } })).json().results.profile;
  expect(hidden).toEqual({ ok: false, code: 'NOT_FOUND', visibility: 'NOT_FOUND' });
  const both = (await sync({ up: { profile: { put: { fname: 'Asha', weight: 61 }, visibility: { hidden: true } } } })).json().results.profile;
  expect(both).toMatchObject({ ok: true, put: { fname: 'Asha', weight: 61 }, visibility: { hidden: true } });
  const row = (await app.pg.writer.query('SELECT fname, weight, hideprofile FROM userinfo WHERE userid = $1', [a.userid])).rows[0];
  expect(row).toMatchObject({ fname: 'Asha', hideprofile: true });
  expect((await sync({ up: { profile: { put: { fname: '' } } } })).json().results.profile).toEqual({ ok: false, code: 'BAD_REQUEST' });
  expect((await sync({ up: { profile: {} } })).json().results.profile).toEqual({ ok: false, code: 'BAD_REQUEST' });
});

test('device: what changed about the phone is kept on the install the token belongs to, not on the watch', async () => {
  const res = await sync({ up: { device: { os: '18.0', appVersion: '2.0.0', timezone: 'Europe/Paris', fcmToken: 'tok-9' } } });
  expect(res.json().results.device).toEqual({ ok: true });
  const d = (await app.pg.writer.query('SELECT device_os, appversion, timezone, fcm_token FROM downloads WHERE downloadid = $1', [a.phoneDownloadid])).rows[0];
  expect(d).toEqual({ device_os: '18.0', appversion: '2.0.0', timezone: 'Europe/Paris', fcm_token: 'tok-9' });
  expect((await app.pg.writer.query('SELECT device_os FROM downloads WHERE downloadid = $1', [a.watchDownloadid])).rows[0].device_os).toBeNull();
  expect((await sync({ up: { device: { region: 'India' } } })).json().results.device).toEqual({ ok: false, code: 'BAD_REQUEST' });
});

test('all the sections together: one request, one answer with a result for each and the reads in down', async () => {
  const x = activity(a.phoneDownloadid);
  const res = (await sync({
    up: {
      walk: { today: { ...TODAY, stepcount: 4800 } },
      activities: { send: [x] },
      inbox: { pull: true },
      profile: { put: { about: 'hi' } },
      device: { os: '18.1' },
      state: {},
    },
  })).json();
  expect(Object.keys(res.results).sort()).toEqual(['activities', 'device', 'inbox', 'profile', 'state', 'walk']);
  expect(Object.values(res.results).every((r) => (r as { ok: boolean }).ok)).toBe(true);
  expect(Object.keys(res.down).sort()).toEqual(['inbox', 'state']);
  await app.pg.writer.query('DELETE FROM activities WHERE activityid = $1', [x.activityid]);
});

// ---- the restore is not part of the sync call any more (GET /restore: tests/routes/restore-all.test.ts)

test('the sync call is for changes only: a `restore` in it asks for nothing and is not answered', async () => {
  const r = (await sync({ up: {}, restore: { walk: true, activities: {} } })).json();
  expect(r).toEqual({ results: {}, down: {}, more: false });
});

test('device: a push token is kept; an empty one or none keeps it; null takes it away (the user turned notifications off)', async () => {
  const token = async () => (await app.pg.writer.query('SELECT fcm_token FROM downloads WHERE downloadid = $1', [a.phoneDownloadid])).rows[0].fcm_token;
  await sync({ up: { device: { fcmToken: 'tok-A' } } });
  expect(await token()).toBe('tok-A');
  await sync({ up: { device: { os: '18.2' } } });
  expect(await token()).toBe('tok-A');
  await sync({ up: { device: { fcmToken: '' } } });
  expect(await token()).toBe('tok-A');
  const cleared = await sync({ up: { device: { fcmToken: null } } });
  expect(cleared.json().results.device).toEqual({ ok: true });
  expect(await token()).toBeNull();
  await sync({ up: { device: { fcmToken: 'tok-B' } } });
  expect(await token()).toBe('tok-B');
  // The watch's own install is never touched.
  expect((await app.pg.writer.query('SELECT fcm_token FROM downloads WHERE downloadid = $1', [a.watchDownloadid])).rows[0].fcm_token).toBeNull();
});

// The rank section (docs/data/sync.md section 4b): a read, dummy for now. Its own account, with a public profile (the account above was made private by an earlier test).
const STEPS = { Day: 6000, Week: 50000, Month: 200000, Year: 2000000, 'All time': 5000000 };
let c: Account;
const syncC = (payload: unknown) => sync(payload, c.phoneToken);

const RANK_KEYS = { Day: 2_900_000_000, Week: 2_900_000_001, Month: 2_900_000_002, Year: 2_900_000_003 };

test('rank: the week, month, year and all time totals are stored only when asked (store), the higher kept within a period; a board of fewer than eight is left out; a request without the first days gets nothing back; a bad one is refused alone', async () => {
  c = await createAccount(app);
  await app.pg.writer.query(`INSERT INTO userinfo (userid, fname, lname, weight, seconds_from_gmt, hideprofile, city, state, iso, dateregistered) VALUES ($1, 'Pat', 'Test', 68, 0, false, 'Pune', 'MH', 'IN', 1700000000)`, [c.userid]);
  await app.pg.writer.query('INSERT INTO walkdata (userid, dtgraph, stepcount) VALUES ($1, 20000 * 86400, 6000)', [c.userid]);
  const row = async () => (await app.pg.writer.query('SELECT week_key, week_steps, month_steps, year_steps, all_steps FROM walkdata WHERE userid = $1', [c.userid])).rows[0];
  // Without `store` nothing is kept (every sync may ask; only the foreground and the background save).
  const asked = await syncC({ up: { rank: { steps: STEPS, keys: RANK_KEYS } } });
  expect(asked.json().results.rank).toEqual({ ok: true });
  expect((await row()).week_steps).toBeNull();
  // With `store` they are; a lower number for the same period does not lower them, a new period starts from what was sent.
  await syncC({ up: { rank: { steps: STEPS, keys: RANK_KEYS, store: true } } });
  expect(await row()).toMatchObject({ week_key: String(RANK_KEYS.Week), week_steps: 50000, month_steps: 200000, year_steps: 2000000, all_steps: '5000000' });
  await syncC({ up: { rank: { steps: { ...STEPS, Week: 40000 }, keys: RANK_KEYS, store: true } } });
  expect((await row()).week_steps).toBe(50000);
  await syncC({ up: { rank: { steps: { ...STEPS, Week: 700 }, keys: { ...RANK_KEYS, Week: RANK_KEYS.Week + 7 * 86_400 }, store: true } } });
  expect(await row()).toMatchObject({ week_key: String(RANK_KEYS.Week + 7 * 86_400), week_steps: 700 });
  // Fewer than eight people in a period: no block (the phone keeps the one it has).
  expect(asked.json().down.rank).toEqual({});
  expect((await syncC({ up: { rank: { steps: STEPS } } })).json().down.rank).toBeUndefined();
  const bad = await syncC({ up: { rank: { steps: { Day: -1 } }, device: {} } });
  expect(bad.json().results.rank).toMatchObject({ ok: false });
  expect(bad.json().down.rank).toBeUndefined();
});

test('challengers and streakLeaders: each its own section in the same call; a request without the day answers nothing, and a bad one is refused alone (the boards themselves: leaderboards-sync.test.ts)', async () => {
  const res = await syncC({ up: { challengers: { steps: 210, day: RANK_KEYS.Day }, streakLeaders: {}, device: {} } });
  expect(res.json().results).toMatchObject({ challengers: { ok: true }, streakLeaders: { ok: true } });
  expect(res.json().down.challengers).toMatchObject({ top: [], iso: 'IN', country: 'India' });
  expect(res.json().down.streakLeaders.people.some((p: { you?: boolean }) => p.you)).toBe(true);
  expect((await syncC({ up: { challengers: { steps: 210 } } })).json().down.challengers).toBeUndefined();
  const bad = await syncC({ up: { challengers: { steps: -1 }, streakLeaders: { days: -1 } } });
  expect(bad.json().results.challengers).toMatchObject({ ok: false });
  expect(bad.json().results.streakLeaders).toMatchObject({ ok: false });
  expect(bad.json().down.challengers).toBeUndefined();
});

test('feedScrub: says which of the ids the feed no longer shows, and a bad request is refused alone', async () => {
  const unknown = '11111111-2222-4333-8444-555555555555';
  const res = await syncC({ up: { feedScrub: { ids: [unknown] }, device: {} } });
  expect(res.json().results.feedScrub).toEqual({ ok: true });
  expect(res.json().down.feedScrub).toEqual({ gone: [unknown] });
  const none = await syncC({ up: { feedScrub: { ids: [] } } });
  expect(none.json().down.feedScrub).toEqual({ gone: [] });
  const bad = await syncC({ up: { feedScrub: { ids: ['not-an-id'] } } });
  expect(bad.json().results.feedScrub).toMatchObject({ ok: false });
  expect(bad.json().down.feedScrub).toBeUndefined();
});

test('streakConfig: the levels and texts come whole for a new phone, only the version when it is current, and a bad version is refused alone', async () => {
  const first = await syncC({ up: { streakConfig: {}, device: {} } });
  expect(first.json().results.streakConfig).toEqual({ ok: true });
  const down = first.json().down.streakConfig;
  expect(down.levels).toHaveLength(8);
  expect(down.messages.daily_target).toHaveLength(20);
  const same = await syncC({ up: { streakConfig: { version: down.version } } });
  expect(same.json().down.streakConfig).toEqual({ version: down.version });
  const old = await syncC({ up: { streakConfig: { version: '000000000000' } } });
  expect(old.json().down.streakConfig.levels).toHaveLength(8);
  const bad = await syncC({ up: { streakConfig: { version: 'nope' } } });
  expect(bad.json().results.streakConfig).toMatchObject({ ok: false });
  expect(bad.json().down.streakConfig).toBeUndefined();
});

test('a private user is left out of the boards (the flag on the step row follows the profile); the user\'s rows go with the account', async () => {
  await syncC({ up: { profile: { visibility: { hidden: true } } } });
  expect((await app.pg.writer.query('SELECT is_public FROM walkdata WHERE userid = $1', [c.userid])).rows.every(r => r.is_public === false)).toBe(true);
  await syncC({ up: { profile: { visibility: { hidden: false } } } });
  expect((await app.pg.writer.query('SELECT is_public FROM walkdata WHERE userid = $1', [c.userid])).rows.every(r => r.is_public === true)).toBe(true);
  await app.pg.writer.query('DELETE FROM userinfo WHERE userid = $1', [c.userid]);
  await c.remove();
});

test('watchNames: the model names of the user\'s own watches the server knows; a watch of someone else, an identifier not in the table, and a bad request get nothing', async () => {
  const mine = '11111111-aaaa-4aaa-8aaa-111111111111';
  const unknown = '22222222-aaaa-4aaa-8aaa-222222222222';
  const theirs = '33333333-aaaa-4aaa-8aaa-333333333333';
  const other = await createAccount(app);
  await app.pg.writer.query(`INSERT INTO downloads (downloadid, userid, device_type, platform, device_code) VALUES ($1, $2, 'watch', 'watchos', 'Watch6,1'), ($3, $2, 'watch', 'watchos', 'Watch99,1'), ($4, $5, 'watch', 'watchos', 'Watch7,5')`, [mine, a.userid, unknown, theirs, other.userid]);
  try {
    const res = await sync({ up: { watchNames: { downloadids: [mine, unknown, theirs] } } });
    expect(res.json().results).toMatchObject({ watchNames: { ok: true } });
    expect(res.json().down.watchNames).toEqual({ names: { [mine]: 'Apple Watch Series 6 40mm (GPS)' } });
    expect((await sync({ up: { watchNames: { downloadids: [] } } })).json().results.watchNames).toMatchObject({ ok: false });
    expect((await sync({ up: { watchNames: { downloadids: ['nope'] } } })).json().results.watchNames).toMatchObject({ ok: false });
  } finally {
    await app.pg.writer.query('DELETE FROM downloads WHERE downloadid = ANY($1::uuid[])', [[mine, unknown, theirs]]);
    await other.remove();
  }
});

test('the call is timed: the sections cost is recorded when asked for, and the answer is the same without it', async () => {
  const { runSync } = await import('../../src/services/sync/runSync.js');
  const ctx = { userid: a.userid, auth: { deviceType: 'phone' } as never, ip: undefined };
  const timings: Record<string, { applyMs: number; readMs?: number }> = {};
  const timed = await runSync(app, ctx, { up: { walk: { today: TODAY }, rank: {} } }, timings);
  const plain = await runSync(app, ctx, { up: { walk: { today: TODAY }, rank: {} } });
  expect(Object.keys(timings).sort()).toEqual(['rank', 'walk']);
  expect(timings.walk.applyMs).toBeGreaterThanOrEqual(0);
  expect(timed.results).toEqual(plain.results);
});

// ---- writes only when something changed (docs/data/sync.md section 8b). `xmin` is the id of the transaction that wrote the row's current version: it stays the same only when the row was not written again.
const xmin = async (table: string, key: string, id: string) => (await app.pg.writer.query(`SELECT xmin::text AS x FROM ${table} WHERE ${key} = $1`, [id])).rows[0].x as string;

test('walk today: the same numbers again, or lower ones the same day, write nothing; more steps, a new day or a new goal do', async () => {
  await sync({ up: { walk: { today: { ...TODAY, stepcount: 5000 } } } });
  const first = await xmin('walkdata', 'userid', a.userid);
  await sync({ up: { walk: { today: { ...TODAY, stepcount: 5000 } } } });                        // the same
  await sync({ up: { walk: { today: { ...TODAY, stepcount: 4000 } } } });                        // lower, the same day (the higher is kept)
  expect(await xmin('walkdata', 'userid', a.userid)).toBe(first);
  expect((await row()).stepcount).toBe(5000);
  await sync({ up: { walk: { today: { ...TODAY, stepcount: 5100 } } } });                        // more steps
  const second = await xmin('walkdata', 'userid', a.userid);
  expect(second).not.toBe(first);
  await sync({ up: { walk: { today: { ...TODAY, stepcount: 5100, steps_goal: 9000 } } } });      // another goal
  expect(await xmin('walkdata', 'userid', a.userid)).not.toBe(second);
  expect((await row()).steps_goal).toBe(9000);
});

test('walk history: the same history again writes nothing; a changed one does', async () => {
  await sync({ up: { walk: { history: HISTORY } } });
  const first = await xmin('walkdata', 'userid', a.userid);
  await sync({ up: { walk: { history: HISTORY } } });
  expect(await xmin('walkdata', 'userid', a.userid)).toBe(first);
  await sync({ up: { walk: { history: { ...HISTORY, stepcount_json: [5000, 6000, 7001] } } } });
  expect(await xmin('walkdata', 'userid', a.userid)).not.toBe(first);
  expect((await row()).stepcount_json).toEqual([5000, 6000, 7001]);
});

test('device: the last access moves at most once a day; a field that changed, and a push token taken away, are written at once', async () => {
  const dev = () => app.pg.writer.query('SELECT last_access_date, appversion, fcm_token FROM downloads WHERE downloadid = $1', [a.phoneDownloadid]).then((r) => r.rows[0]);
  await app.pg.writer.query(`UPDATE downloads SET last_access_date = extract(epoch from now())::int - 100, appversion = '1.0.0', fcm_token = 'tok' WHERE downloadid = $1`, [a.phoneDownloadid]);
  const before = await xmin('downloads', 'downloadid', a.phoneDownloadid);
  const lastBefore = (await dev()).last_access_date;
  await sync({ up: { device: { appVersion: '1.0.0' } } });                                      // nothing new
  expect(await xmin('downloads', 'downloadid', a.phoneDownloadid)).toBe(before);
  expect((await dev()).last_access_date).toBe(lastBefore);
  await sync({ up: { device: { appVersion: '1.0.1' } } });                                      // a new version
  expect((await dev()).appversion).toBe('1.0.1');
  expect(await xmin('downloads', 'downloadid', a.phoneDownloadid)).not.toBe(before);
  await app.pg.writer.query(`UPDATE downloads SET last_access_date = extract(epoch from now())::int - 90000 WHERE downloadid = $1`, [a.phoneDownloadid]);
  await sync({ up: { device: { appVersion: '1.0.1' } } });                                      // a day old: moved
  expect((await dev()).last_access_date).toBeGreaterThan(Math.floor(Date.now() / 1000) - 60);
  await sync({ up: { device: { fcmToken: null } } });                                            // notifications off
  expect((await dev()).fcm_token).toBeNull();
});
