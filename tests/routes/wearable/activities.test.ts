import { test, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { build, createAccount, type Account, type TestApp } from '../../helpers/app.js';
import { PHONE_BATCH, WEARABLE_BATCH, activity, activityRow, bearer } from '../../helpers/fixtures.js';
import { phoneBatch } from '../../helpers/viaSync.js';

let app: TestApp;
let acc: Account;
beforeAll(async () => { app = await build(); acc = await createAccount(app); });
afterAll(async () => { await acc.remove(); await app.close(); });

const post = (url: string, token: string, activities: unknown[]) =>
  app.inject({ method: 'POST', url, headers: bearer(token), payload: { activities } });

test('a watch upload is tosend 2, and the phone repeat acknowledges it (LEAST)', async () => {
  const a = activity(acc.watchDownloadid, { iswatch: true });
  const w = await post(WEARABLE_BATCH, acc.watchToken, [a]);
  expect(w.json().results[0]).toEqual({ activityid: a.activityid, status: 'created', tosend: 2 });
  expect((await activityRow(app, a.activityid)).iswatch).toBe(true);

  const p = await phoneBatch(app, acc.phoneToken, [a]);
  expect(p.json().results[0]).toEqual({ activityid: a.activityid, status: 'exists', tosend: 1 });
  expect((await activityRow(app, a.activityid)).tosend).toBe(1);

  // the watch repeating later does not move it back to 2
  await post(WEARABLE_BATCH, acc.watchToken, [a]);
  expect((await activityRow(app, a.activityid)).tosend).toBe(1);
});

test('the watch group has no logout and no dev-login', async () => {
  for (const url of ['/wearable/v3/auth/logout', '/wearable/v3/auth/dev-login']) {
    const res = await app.inject({ method: 'POST', url, headers: bearer(acc.watchToken), payload: {} });
    expect(res.json().code).toBe('NOT_FOUND');
  }
});

// The weather of a watch activity (docs/data/watch.md): the watch has none, so the server gives it back in the answer, its own or the phone's. The providers are stubbed.
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const json = (data: unknown) => ({ ok: true, status: 200, json: async () => data });
const providers = () => {
  vi.stubEnv('WEATHER_API', 'test-a');
  vi.stubEnv('OPEN_WEATHER_API', 'test-b');
  const fetchMock = vi.fn(async () => json({ location: { localtime: '2026-11-17 07:30' }, current: { temp_c: 20.4, feelslike_c: 19, humidity: 55, wind_kph: 12.5, uv: 3, condition: { code: 1063, text: 'x' }, air_quality: { pm2_5: 12 } } }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};
const NOW = () => Math.floor(Date.now() / 1000);
const recent = (over: Record<string, unknown> = {}) => activity(acc.watchDownloadid, { iswatch: true, startdate: NOW() - 1800, enddate: NOW() - 60, temp: null, realfeel: null, humidity: null, wind: null, uvi: null, aqi: null, weathericon: null, weather: null, ...over });
const WEATHER = { temp: 294, realfeel: 292, humidity: 55, wind: 12.5, uvi: 3, aqi: 2, weathericon: '09d', weather: 'Patchy rain possible' };

test('a watch activity with no weather: the server finds it, keeps it on the row and gives it back in the answer', async () => {
  const fetchMock = providers();
  const a = recent();
  const r = (await post(WEARABLE_BATCH, acc.watchToken, [a])).json().results[0];
  expect(r).toEqual({ activityid: a.activityid, status: 'created', tosend: 2, weather: WEATHER });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(await activityRow(app, a.activityid)).toMatchObject({ temp: 294, realfeel: 292, humidity: 55, uvi: 3, aqi: 2, weathericon: '09d', weather: 'Patchy rain possible' });
  // The watch sends it again (its answer was lost): the stored weather comes back, no second lookup.
  const again = (await post(WEARABLE_BATCH, acc.watchToken, [a])).json().results[0];
  expect(again).toMatchObject({ status: 'exists', weather: WEATHER });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('the phone found the weather first: the watch gets the phone\'s, and the server does not look it up', async () => {
  const fetchMock = providers();
  const a = recent();
  await phoneBatch(app, acc.phoneToken, [{ ...a, temp: 300, realfeel: 299, humidity: 40, wind: 7, uvi: 5, aqi: 1, weathericon: '01d', weather: 'Clear sky' }]);
  const r = (await post(WEARABLE_BATCH, acc.watchToken, [a])).json().results[0];
  expect(r.weather).toEqual({ temp: 300, realfeel: 299, humidity: 40, wind: 7, uvi: 5, aqi: 1, weathericon: '01d', weather: 'Clear sky' });
  expect(fetchMock).not.toHaveBeenCalled();
});

test('the phone finds it after the watch\'s upload had none: the phone\'s fills the row, and a weather that is there is never replaced', async () => {
  vi.stubEnv('WEATHER_API', '');
  vi.stubEnv('OPEN_WEATHER_API', '');
  const a = recent();
  await post(WEARABLE_BATCH, acc.watchToken, [a]); // no keys: no weather
  expect((await activityRow(app, a.activityid)).temp).toBeNull();
  await phoneBatch(app, acc.phoneToken, [{ ...a, temp: 301, realfeel: 300, humidity: 41, wind: 8, uvi: 6, aqi: 2, weathericon: '02d', weather: 'Few clouds' }]);
  expect(await activityRow(app, a.activityid)).toMatchObject({ temp: 301, weather: 'Few clouds' });
  await phoneBatch(app, acc.phoneToken, [{ ...a, temp: 250, weather: 'Snow' }]);
  expect(await activityRow(app, a.activityid)).toMatchObject({ temp: 301, weather: 'Few clouds' });
});

test('no weather from the server for an old activity, one with no start point, or when no provider answers; the activity is kept all the same', async () => {
  const fetchMock = providers();
  const old = recent({ startdate: NOW() - 86_400, enddate: NOW() - 86_000 });
  const nowhere = recent({ lat: 0, lon: 0 });
  const r = (await post(WEARABLE_BATCH, acc.watchToken, [old, nowhere])).json().results;
  expect(r[0]).toEqual({ activityid: old.activityid, status: 'created', tosend: 2 });
  expect(r[1]).toEqual({ activityid: nowhere.activityid, status: 'created', tosend: 2 });
  expect(fetchMock).not.toHaveBeenCalled();
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })));
  const failing = recent();
  expect((await post(WEARABLE_BATCH, acc.watchToken, [failing])).json().results[0]).toEqual({ activityid: failing.activityid, status: 'created', tosend: 2 });
});

test('an activity that comes with weather keeps it, and the phone\'s upload answer never carries weather', async () => {
  const fetchMock = providers();
  const withIt = recent({ ...Object.fromEntries(Object.entries(WEATHER)), temp: 288 });
  const r = (await post(WEARABLE_BATCH, acc.watchToken, [withIt])).json().results[0];
  expect(r).toEqual({ activityid: withIt.activityid, status: 'created', tosend: 2 });
  expect(fetchMock).not.toHaveBeenCalled();
  const fromPhone = recent();
  const p = (await phoneBatch(app, acc.phoneToken, [fromPhone])).json().results[0];
  expect(p).not.toHaveProperty('weather');
});

test('the place is filled in the same way: the phone finds a watch activity\'s place and the server row, which had none, takes it; a place that is there is never replaced', async () => {
  vi.stubEnv('WEATHER_API', '');
  vi.stubEnv('OPEN_WEATHER_API', '');
  const a = recent({ city: null, state: null, iso: null });
  await post(WEARABLE_BATCH, acc.watchToken, [a]);
  expect(await activityRow(app, a.activityid)).toMatchObject({ city: null, iso: null });
  await phoneBatch(app, acc.phoneToken, [{ ...a, city: 'Navi Mumbai', state: 'MH', iso: 'IN' }]);
  expect(await activityRow(app, a.activityid)).toMatchObject({ city: 'Navi Mumbai', state: 'MH', iso: 'IN' });
  await phoneBatch(app, acc.phoneToken, [{ ...a, city: 'Elsewhere', state: 'XX', iso: 'DK' }]);
  expect(await activityRow(app, a.activityid)).toMatchObject({ city: 'Navi Mumbai', state: 'MH', iso: 'IN' });
});
