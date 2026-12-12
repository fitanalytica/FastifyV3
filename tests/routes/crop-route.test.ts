import { test, expect, beforeAll, afterAll } from 'vitest';
import { build, createAccount, type Account, type TestApp } from '../helpers/app.js';
import { activity, activityRow, bearer } from '../helpers/fixtures.js';
import { phoneBatch } from '../helpers/viaSync.js';

// Crop route (docs/data/format.md section 3): `hideStart` and `hideEnd` in the settings hide points at each end from other people.

let app: TestApp;
let a: Account, b: Account;
const T = 1950000000;

beforeAll(async () => {
  app = await build();
  [a, b] = [await createAccount(app), await createAccount(app)];
  for (const [acc, name] of [[a, 'Asha'], [b, 'Ben']] as const) {
    await app.pg.writer.query(`INSERT INTO userinfo (userid, fname, lname, weight, seconds_from_gmt, hideprofile, city, state, iso, dateregistered) VALUES ($1, $2, 'Test', 68, 0, false, 'Pune', 'MH', 'IN', 1700000000)`, [acc.userid, name]);
  }
});
afterAll(async () => {
  for (const x of [a, b]) await x.remove();
  await app.pg.writer.query('DELETE FROM userinfo WHERE userid = ANY($1)', [[a.userid, b.userid]]);
  await app.close();
});

// Six points: lat steps 0, 10, 20, 30, 40, 50; lon steps 0, 1, 2, 3, 4, 5; a second apart, the first at 4 seconds after the start; bpm readings at 3, 5, 7 and 9 seconds in.
const TRACK = {
  startdate: T, enddate: T + 40, duration: 30, distance: 500,
  activitylat: [0, 10, 20, 30, 40, 50], activitylon: [0, 1, 2, 3, 4, 5], activitytimenow: [4, 1, 1, 1, 1, 1],
  activityelevation: [10, 11, 12, 13, 14, 15], activitydetail: [1, 1, 0, 1, 1, 1], activitydistance: null,
  activitybpm_v2: { t: [3, 2, 2, 2], v: [100, 110, 120, 130] },
  lat: 12.00000, lon: 77.00000,
};
const cropped = (hide: Record<string, unknown>, over: Record<string, unknown> = {}) =>
  activity(a.phoneDownloadid, { ...TRACK, activityconfig: { enc: 1, tz: 0, type: 'run', ...hide }, ...over });
const send = (...items: ReturnType<typeof activity>[]) => phoneBatch(app, a.phoneToken, items);
const read = (id: string, token: string) => app.inject({ url: `/phone/v3/feed/${id}`, headers: bearer(token) });

test('another person is sent the cropped track: the points between, the new start, the times from the same start, the heart rate inside it, no crop in the settings; the totals as recorded', async () => {
  const act = cropped({ hideStart: 1, hideEnd: 2 });
  expect((await send(act)).statusCode).toBe(200);
  const body = (await read(act.activityid, b.phoneToken)).json().activity;
  // points 1, 2, 3 show: increments from the new first point
  expect(body.activitylat).toEqual([0, 20, 30]);
  expect(body.activitylon).toEqual([0, 2, 3]);
  expect(body.activityelevation).toEqual([11, 12, 13]);
  expect(body.activitydetail).toEqual([1, 0, 1]);
  // the new start is the old start plus the first step (10 units = 0.0001 degree, 1 unit of longitude); the time is counted from `startdate` as before: 4 + 1 seconds in
  expect(body.lat).toBeCloseTo(12.0001, 6);
  expect(body.lon).toBeCloseTo(77.00001, 6);
  expect(body.activitytimenow).toEqual([5, 1, 1]);
  // heart rate: readings at 3, 5, 7, 9 seconds in; the visible time is 5 to 7 seconds in
  expect(body.activitybpm_v2).toEqual({ t: [5, 2], v: [110, 120] });
  expect(body.activityconfig).toEqual({ enc: 1, tz: 0, type: 'run' });
  expect(body).toMatchObject({ distance: 500, duration: 30, stepcount: 8123, startdate: T, city: 'Bengaluru' });
});

test('the owner is sent everything, with the crop, to change it back', async () => {
  const act = cropped({ hideStart: 1, hideEnd: 2 });
  await send(act);
  const body = (await read(act.activityid, a.phoneToken)).json().activity;
  expect(body.activitylat).toEqual(TRACK.activitylat);
  expect(body.activityconfig).toMatchObject({ hideStart: 1, hideEnd: 2 });
  expect(body.lat).toBeCloseTo(12, 6);
});

test('an activity that is not cropped passes through untouched', async () => {
  const act = cropped({});
  await send(act);
  const body = (await read(act.activityid, b.phoneToken)).json().activity;
  expect(body.activitylat).toEqual(TRACK.activitylat);
  expect(body.activitybpm_v2).toEqual(TRACK.activitybpm_v2);
});

test('a crop that would leave fewer than two points is refused; a negative or fractional count too', async () => {
  for (const hide of [{ hideStart: 3, hideEnd: 2 }, { hideStart: 6 }, { hideStart: -1 }, { hideEnd: 1.5 }] as Record<string, number>[]) {
    const act = cropped(hide);
    const res = await send(act);
    expect(res.json().results[0], JSON.stringify(hide)).toMatchObject({ status: 'invalid', error: 'bad_hide' });
  }
  expect((await send(cropped({ hideStart: 2, hideEnd: 2 }))).json().results[0].status).toBe('created');
});

test('the feed card of a cropped route starts where the visible part does (from its preview), never at the real start', async () => {
  const preview = { p: [1200010, 7700001, 20, 2] };
  const act = cropped({ hideStart: 1, hideEnd: 2 }, { route_preview: preview });
  await send(act);
  const res = await app.inject({ url: '/phone/v3/feed', headers: bearer(b.phoneToken) });
  const card = res.json().posts.find((p: { activity: { activityid: string } }) => p.activity.activityid === act.activityid).activity;
  expect(card.lat).toBeCloseTo(12.0001, 6);
  expect(card.lon).toBeCloseTo(77.00001, 6);
  expect(card.route_preview).toEqual(preview);
});

test('a resend changes the crop and the preview (and sets it back); a crop that does not fit the stored track is ignored', async () => {
  const act = cropped({ hideStart: 1 }, { route_preview: { p: [1200010, 7700001, 20, 2] } });
  await send(act);
  // changed: 2 at the start, 1 at the end, with the preview of what shows
  const next = { ...act, activityconfig: { enc: 1, tz: 0, type: 'run', hideStart: 2, hideEnd: 1 }, route_preview: { p: [1200030, 7700003, 10, 1] } };
  expect((await send(next)).json().results[0].status).toBe('exists');
  let row = await activityRow(app, act.activityid);
  expect(row.activityconfig).toEqual({ enc: 1, tz: 0, type: 'run', hideStart: 2, hideEnd: 1 });
  expect(row.route_preview).toEqual({ p: [1200030, 7700003, 10, 1] });
  // too much for the six stored points (the track is left out of the resend, so only the stored one can say): ignored, the crop stays
  const tooMuch = { ...act, activitylat: undefined, activitylon: undefined, activitytimenow: undefined, activityelevation: undefined, activitydetail: undefined, activityconfig: { enc: 1, tz: 0, type: 'run', hideStart: 5, hideEnd: 5 } };
  await send(tooMuch as never);
  row = await activityRow(app, act.activityid);
  expect(row.activityconfig).toMatchObject({ hideStart: 2, hideEnd: 1 });
  // set back: no crop keys
  expect((await send({ ...act, activityconfig: { enc: 1, tz: 0, type: 'run' } })).json().results[0].status).toBe('exists');
  row = await activityRow(app, act.activityid);
  expect(row.activityconfig).toEqual({ enc: 1, tz: 0, type: 'run' });
});

// ---------------------------------------------------------------------------------------------------------------------------------- the author's words (format.md section 3)

test('a title and a description in the settings are kept, seen by everyone, and changed or cleared by a resend; the crop is not touched by it', async () => {
  const act = cropped({ hideStart: 1, title: 'Evening loop', description: 'Felt good' });
  expect((await send(act)).json().results[0].status).toBe('created');
  const seen = (await read(act.activityid, b.phoneToken)).json().activity;
  expect(seen.activityconfig).toEqual({ enc: 1, tz: 0, type: 'run', title: 'Evening loop', description: 'Felt good' });   // the crop is not sent to others
  // edited, with the crop as it was
  const edited = { ...act, activityconfig: { enc: 1, tz: 0, type: 'run', hideStart: 1, title: 'Hill repeats', description: '' } };
  await send(edited);
  let row = await activityRow(app, act.activityid);
  expect(row.activityconfig).toEqual({ enc: 1, tz: 0, type: 'run', hideStart: 1, title: 'Hill repeats', description: '' });
  // a resend with no settings at all leaves everything as it is
  await send({ ...act, activityconfig: undefined, activitylat: undefined, activitylon: undefined, activitytimenow: undefined, activityelevation: undefined, activitydetail: undefined } as never);
  row = await activityRow(app, act.activityid);
  expect(row.activityconfig).toMatchObject({ hideStart: 1, title: 'Hill repeats' });
  // words taken out
  await send({ ...act, activityconfig: { enc: 1, tz: 0, type: 'run', hideStart: 1 } } as never);
  row = await activityRow(app, act.activityid);
  expect(row.activityconfig).toEqual({ enc: 1, tz: 0, type: 'run', hideStart: 1 });
});

test('a title or a description that is not text, or is too long, is refused', async () => {
  for (const words of [{ title: 5 }, { title: 'x'.repeat(101) }, { description: ['a'] }, { description: 'x'.repeat(1001) }] as Record<string, unknown>[]) {
    const res = await send(cropped({}, { activityconfig: { enc: 1, tz: 0, type: 'run', ...words } }));
    expect(res.json().results[0].status, JSON.stringify(Object.keys(words))).toBe('invalid');
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------- the run check (format.md section 3)

test('the run check (effort 1 to 3, the pain log) is kept, can be sent by a resend, and is the owner\'s alone: never in what others are sent, nor in a feed card', async () => {
  const log1 = [{ at: T + 100, level: 0, areas: [] }];
  const act = cropped({ effort: 2, pain: log1 }, { route_preview: { p: [1200000, 7700000, 10, 1] } });
  expect((await send(act)).json().results[0].status).toBe('created');
  // the next day's check comes later: a resend with the log as it is now
  const log2 = [{ at: T + 100, level: 4, areas: ['back', 'knee'] }, { at: T + 90000, level: 1, areas: ['knee'] }];
  await send({ ...act, activityconfig: { enc: 1, tz: 0, type: 'run', effort: 3, pain: log2 } } as never);
  const row = await activityRow(app, act.activityid);
  expect(row.activityconfig).toEqual({ enc: 1, tz: 0, type: 'run', effort: 3, pain: log2 });
  // the owner gets them back (a restore), others do not
  expect((await read(act.activityid, a.phoneToken)).json().activity.activityconfig).toMatchObject({ effort: 3, pain: log2 });
  expect((await read(act.activityid, b.phoneToken)).json().activity.activityconfig).toEqual({ enc: 1, tz: 0, type: 'run' });
  const card = (await app.inject({ url: '/phone/v3/feed', headers: bearer(b.phoneToken) })).json().posts.find((p: { activity: { activityid: string } }) => p.activity.activityid === act.activityid).activity;
  expect(card.activityconfig).toEqual({ enc: 1, tz: 0, type: 'run' });
});

test('an effort outside 1 to 3, or a pain log that is not a list of checks (a level outside 0 to 5, an unknown area, a bad time, more than 20), is refused', async () => {
  const ok = { at: T, level: 2, areas: ['knee'] };
  const bad = [{ effort: 0 }, { effort: 4 }, { effort: 'easy' }, { effort: 2.5 }, { pain: 'no' }, { pain: [{ ...ok, level: 6 }] }, { pain: [{ ...ok, level: -1 }] }, { pain: [{ ...ok, areas: ['head'] }] },
    { pain: [{ ...ok, areas: 'knee' }] }, { pain: [{ ...ok, at: 1.5 }] }, { pain: [{ level: 1, areas: [] }] }, { pain: Array.from({ length: 21 }, () => ok) }] as Record<string, unknown>[];
  for (const check of bad) {
    const res = await send(cropped({}, { activityconfig: { enc: 1, tz: 0, type: 'run', ...check } }));
    expect(res.json().results[0].status, JSON.stringify(check).slice(0, 80)).toBe('invalid');
  }
  expect((await send(cropped({}, { activityconfig: { enc: 1, tz: 0, type: 'run', pain: [ok, { at: T + 1, level: 0, areas: [] }] } }))).json().results[0].status).toBe('created');
});
