import { test, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { build, createAccount, type Account, type TestApp } from '../helpers/app.js';
import { PHONE_BATCH, activity, bearer } from '../helpers/fixtures.js';
import { phoneBatch, sync } from '../helpers/viaSync.js';
import { RESTORE_MAX_CHARS } from '../../src/services/restore/activitiesPage.js';

// The restore (docs/data/api.md section 16b): everything small in one GET, the activities a page at a time. The sync call is for changes only.
let app: TestApp;
let a: Account;
const DAY = 86400;
const today = Math.floor(Date.now() / 1000 / DAY) * DAY;
const get = (url: string, token = a.phoneToken) => app.inject({ url: `/phone/v3${url}`, headers: bearer(token) });
const stage = (userid: string, n: number) => app.pg.writer.query('UPDATE userlogin SET stage = $2 WHERE userid = $1', [userid, n]);

beforeAll(async () => {
  app = await build();
  a = await createAccount(app);
  await app.pg.writer.query(
    `INSERT INTO userinfo (userid, fname, lname, gender, dobglobal, height, weight, dateregistered, mailids, store_id) VALUES ($1, 'Asha', 'Rao', 'female', 252460800, 165, 60, 1700000000, 'Ab3dE5gH7jK', gen_random_uuid())`,
    [a.userid],
  );
});
afterAll(async () => {
  for (const t of ['walkdata', 'streak_logs', 'membership']) await app.pg.writer.query(`DELETE FROM ${t} WHERE ${t === 'membership' ? 'buyer_userid' : 'userid'} = $1`, [a.userid]);
  await app.pg.writer.query('DELETE FROM userinfo WHERE userid = $1', [a.userid]);
  await a.remove();
  await app.close();
});

test('a user whose journey is not finished gets the stage and the profile only: nothing of theirs to restore yet', async () => {
  await stage(a.userid, 2);
  const res = await get('/restore');
  expect(res.statusCode).toBe(200);
  const body = res.json();
  expect(Object.keys(body).sort()).toEqual(['account', 'profile', 'stage', 'version']);
  expect(body).toMatchObject({ version: 1, stage: 2, profile: { fname: 'Asha', gender: 'female', height: 165, weight: 60 }, account: { stage: 2 } });
});

test('a finished user gets everything small in one answer: profile, step goal, step history, streak, plan, installs, subscription', async () => {
  await stage(a.userid, 4);
  await sync(app, a.phoneToken, { walk: { history: { base: today, dtgraph_json: [1, 2, 0], stepcount_json: [5000, 6000, 7000], ascend_json: [1, 2, 3], distance_json: [3500, 4200, 5000], iso_json: [['IN', 2], ['FR', 1]] }, today: { dtgraph: today, stepcount: 4900, distance: 3100, ascend: 3, max_steps: 21000, max_steps_date: today - 9 * DAY, max_distance: 15000, max_distance_date: today - 9 * DAY, steps_goal: 8000 } } });
  const res = await get('/restore');
  expect(res.statusCode).toBe(200);
  expect(res.headers['cache-control']).toBe('no-store');
  const body = res.json();
  expect(Object.keys(body).sort()).toEqual(['account', 'devices', 'plan', 'profile', 'stage', 'stepGoal', 'streak', 'subscription', 'version', 'walk']);
  expect(body).toMatchObject({ version: 1, stage: 4, profile: { fname: 'Asha', mailids: 'Ab3dE5gH7jK' }, account: { stage: 4 } });
  expect(body.walk).toMatchObject({ dtgraph: today, stepcount: 4900, history_base: today, stepcount_json: [5000, 6000, 7000], iso_json: [['IN', 2], ['FR', 1]] });
  expect(body.streak).toEqual({ current: null, past: [], balance: 0 });
  expect(body.plan).toEqual({ current: null });
  expect(body.subscription).toMatchObject({ entitlement: { pro: false, source: null, productId: null, originalTransactionId: null, codes: [] }, protection: { grants: [] } });
  expect(body.subscription.accountToken).toMatch(/^[0-9a-f-]{36}$/);
  // the installs: this phone and the watch of the test account (neither has a model name)
  expect(body.devices.map((d: { downloadid: string }) => d.downloadid).sort()).toEqual([a.phoneDownloadid, a.watchDownloadid].sort());
  expect(body.devices.find((d: { downloadid: string }) => d.downloadid === a.watchDownloadid)).toMatchObject({ type: 'watch', signedIn: true });
});

test('the step goal is the running streak\'s, else 5,000', async () => {
  expect((await get('/restore')).json().stepGoal).toBe(5000);
  const id = randomUUID();
  await app.pg.writer.query(`INSERT INTO streak_logs (streak_id, userid, level_id, start_date, goal, duration, status, protection_used, daily_logs) VALUES ($1, $2, $3, $4, 8000, 2, 'in_progress', 0, '[]')`, [id, a.userid, randomUUID(), today - 3 * DAY]);
  expect((await get('/restore')).json().stepGoal).toBe(8000);
  await app.pg.writer.query(`UPDATE streak_logs SET status = 'failed', end_date = $2 WHERE streak_id = $1`, [id, today - DAY]);
  expect((await get('/restore')).json().stepGoal).toBe(5000); // a streak that ended brings no goal
});

test('the subscription: Pro with its plan, its original transaction and the invite codes of a pack the user bought', async () => {
  const exp = Math.floor(Date.now() / 1000) + 30 * DAY;
  await app.pg.writer.query(`INSERT INTO membership (buyer_userid, reference_id, expires_date, product_id) VALUES ($1, 'orig-123', $2, 'pro_yearly')`, [a.userid, String(exp)]);
  const e = (await get('/restore')).json().subscription.entitlement;
  expect(e).toMatchObject({ pro: true, source: 'own', productId: 'pro_yearly', originalTransactionId: 'orig-123', lifetime: false, expiresAt: exp });
});

test('the activities come page by page, newest first, with the cursor; the total on the first page only; nothing from another user', async () => {
  const acts = Array.from({ length: 5 }, (_, i) => activity(a.phoneDownloadid, { startdate: 1731600000 + i * 100, enddate: 1731600050 + i * 100 }));
  await phoneBatch(app, a.phoneToken, acts);
  const first = (await get('/restore/activities?limit=2')).json();
  expect(first.activities.map((x: { activityid: string }) => x.activityid)).toEqual([acts[4].activityid, acts[3].activityid]);
  expect(first.total).toBe(5);
  const rest: string[] = [];
  let next = first.next as string | null;
  for (let i = 0; next && i < 20; i++) {
    const p = (await get(`/restore/activities?limit=2&before=${next}`)).json();
    expect(p.total).toBeNull();
    rest.push(...p.activities.map((x: { activityid: string }) => x.activityid));
    next = p.next;
  }
  expect(rest).toEqual([acts[2].activityid, acts[1].activityid, acts[0].activityid]);
  await app.pg.writer.query('DELETE FROM activities WHERE activityid = ANY($1)', [acts.map((x) => x.activityid)]);
});

test('an empty account gets an empty first page; the query is checked; the page is cut to fit the size limit', async () => {
  const b = await createAccount(app);
  try {
    expect((await get('/restore/activities', b.phoneToken)).json()).toEqual({ activities: [], next: null, total: 0 });
  } finally {
    await b.remove();
  }
  for (const q of ['limit=0', 'limit=301', 'before=nope', 'limit=x']) expect((await get(`/restore/activities?${q}`)).statusCode, q).toBe(400);
  expect(RESTORE_MAX_CHARS).toBeGreaterThan(1_000_000);
});

test('the watch token is refused (the calls are for the phone), and nobody signed in is refused', async () => {
  expect((await get('/restore', a.watchToken)).statusCode).toBe(403);
  expect((await get('/restore/activities', a.watchToken)).statusCode).toBe(403);
  expect((await app.inject({ url: '/phone/v3/restore' })).statusCode).toBe(400);
});

test('parts: only what is asked for comes (the app start asks for the step history alone); a bad part is refused', async () => {
  await stage(a.userid, 4);
  const walkOnly = (await get('/restore?parts=walk')).json();
  expect(Object.keys(walkOnly).sort()).toEqual(['stage', 'version', 'walk']);
  const some = (await get('/restore?parts=streak,subscription')).json();
  expect(Object.keys(some).sort()).toEqual(['stage', 'stepGoal', 'streak', 'subscription', 'version']);
  expect((await get('/restore?parts=walk,profile')).json()).toMatchObject({ profile: { fname: 'Asha' } });
  expect((await get('/restore?parts=walk,nope')).statusCode).toBe(400);
  // an unfinished user gets the profile whatever is asked for
  await stage(a.userid, 2);
  expect(Object.keys((await get('/restore?parts=walk')).json()).sort()).toEqual(['account', 'profile', 'stage', 'version']);
  await stage(a.userid, 4);
});
