import { test, expect } from 'vitest';
import { PREVIEW_POINTS, isRoutePreview, previewFromTrack, previewPoints, routePreview } from '../../src/services/activities/preview.js';

// 1e-5 degrees. At 12.97 N: 1 unit of latitude is 1.113 m, 1 unit of longitude about 1.085 m.
const line = (n: number, dlat = 0, dlon = 20) => ({ lat: Array.from({ length: n }, (_, i) => 1297160 + i * dlat), lon: Array.from({ length: n }, (_, i) => 7759457 + i * dlon) });

test('a straight line is two points: its ends', () => {
  const { lat, lon } = line(500);
  const p = routePreview(lat, lon)!;
  expect(previewPoints(p)).toEqual([[1297160, 7759457], [1297160, 7759457 + 499 * 20]]);
});

test('the first point is absolute and the rest are steps, in 1e-5 degrees, that add back up to the points', () => {
  const lat = [1000000, 1000100, 1000100, 1000300];
  const lon = [2000000, 2000000, 2000500, 2000500];
  const p = routePreview(lat, lon)!;
  expect(p.p.slice(0, 2)).toEqual([1000000, 2000000]);
  expect(previewPoints(p)).toEqual([[1000000, 2000000], [1000100, 2000000], [1000100, 2000500], [1000300, 2000500]]); // a Z: every corner is kept
  expect(p.p.every(Number.isInteger)).toBe(true);
});

test('a corner further than the tolerance is kept; a wobble within it is dropped', () => {
  // 300 units (about 325 m) east, then 300 north: the corner stays. A 2 m wobble along the first leg does not.
  const lat: number[] = [], lon: number[] = [];
  for (let i = 0; i <= 30; i++) { lon.push(7759457 + i * 10); lat.push(1297160 + (i % 2)); }
  for (let i = 1; i <= 30; i++) { lon.push(7759457 + 300); lat.push(1297160 + i * 10); }
  const pts = previewPoints(routePreview(lat, lon)!);
  expect(pts.length).toBe(3);
  expect(pts[1]).toEqual([1297160 + 0, 7759457 + 300]);
});

test('standing still (many points on top of each other) is thinned, not counted', () => {
  const lat = Array.from({ length: 5000 }, () => 1297160), lon = Array.from({ length: 5000 }, () => 7759457);
  lat.push(1297160 + 500); lon.push(7759457 + 500);
  const pts = previewPoints(routePreview(lat, lon)!);
  expect(pts.length).toBe(2);
});

test('a winding route is never more than 120 points: the tolerance grows until it fits', () => {
  const lat = Array.from({ length: 4000 }, (_, i) => 1297160 + Math.round(Math.sin(i / 7) * 3000)), lon = Array.from({ length: 4000 }, (_, i) => 7759457 + i * 4);
  const p = routePreview(lat, lon)!;
  expect(previewPoints(p).length).toBeLessThanOrEqual(PREVIEW_POINTS);
  expect(previewPoints(p).length).toBeGreaterThan(20);
  expect(isRoutePreview(p)).toBe(true);
});

test('no route: fewer than two points gives none (an indoor activity)', () => {
  expect(routePreview([], [])).toBeNull();
  expect(routePreview([1], [1])).toBeNull();
});

test('the preview is far smaller than the track it came from', () => {
  const lat = Array.from({ length: 3000 }, (_, i) => 1297160 + Math.round(Math.sin(i / 90) * 800)), lon = Array.from({ length: 3000 }, (_, i) => 7759457 + i * 3);
  expect(JSON.stringify(routePreview(lat, lon)).length).toBeLessThan(JSON.stringify([lat, lon]).length / 20);
});

test('what a phone may send: an object with an even number of integers, 2 to 120 points', () => {
  expect(isRoutePreview({ p: [1, 2, 3, 4] })).toBe(true);
  expect(isRoutePreview({ p: Array.from({ length: 240 }, () => 1) })).toBe(true);
  for (const bad of [null, [], 'x', {}, { p: [] }, { p: [1, 2] }, { p: [1, 2, 3] }, { p: Array.from({ length: 242 }, () => 1) }, { p: [1, 2, 3, 1.5] }, { p: [1, 2, 3, '4'] }, { p: [1, 2, 3, 3e10] }]) {
    expect(isRoutePreview(bad), JSON.stringify(bad)).toBe(false);
  }
});

test('speed colours (z): one digit 0-3 for each line between two points, or none', () => {
  expect(isRoutePreview({ p: [1, 2, 3, 4], z: '2' })).toBe(true);
  expect(isRoutePreview({ p: [1, 2, 3, 4, 5, 6], z: '03' })).toBe(true);
  for (const bad of [{ p: [1, 2, 3, 4], z: '' }, { p: [1, 2, 3, 4], z: '22' }, { p: [1, 2, 3, 4], z: '4' }, { p: [1, 2, 3, 4], z: 2 }, { p: [1, 2, 3, 4], z: 'a' }]) {
    expect(isRoutePreview(bad), JSON.stringify(bad)).toBe(false);
  }
});

test('gaps (b): rising positions of the points after a gap, none of the first, up to 20', () => {
  const four = [1, 2, 3, 4, 5, 6, 7, 8]; // 4 points
  expect(isRoutePreview({ p: four, b: [1, 3] })).toBe(true);
  expect(isRoutePreview({ p: four })).toBe(true);
  for (const b of [[0], [4], [2, 2], [3, 1], [1.5], 'x', [[1]]]) {
    expect(isRoutePreview({ p: four, b }), JSON.stringify(b)).toBe(false);
  }
  const many = Array.from({ length: 60 }, (_, i) => i); // 30 points
  expect(isRoutePreview({ p: many, b: Array.from({ length: 20 }, (_, i) => i + 1) })).toBe(true);
  expect(isRoutePreview({ p: many, b: Array.from({ length: 21 }, (_, i) => i + 1) })).toBe(false);
});

// A track of 40 points, 60 s each 2 m... built as the wire form: increments from the start point (1e-5 degrees) and from startdate.
const walkTrack = (metresPerSecond: number, seconds = 150, extra: Record<string, unknown> = {}) => {
  const unitsPerSecond = metresPerSecond / 1.1132; // north: 1 unit of latitude is 1.1132 m
  const lat = Array.from({ length: seconds }, (_, i) => (i === 0 ? 0 : Math.round((i * unitsPerSecond)) - Math.round(((i - 1) * unitsPerSecond))));
  return {
    lat: 12.9716, lon: 77.59457, startdate: 1_700_000_000, distance: Math.round(metresPerSecond * seconds), duration: seconds,
    activitylat: lat, activitylon: Array(seconds).fill(0), activitytimenow: Array.from({ length: seconds }, (_, i) => (i === 0 ? 0 : 1)),
    activityconfig: { enc: 1, type: 'walk' }, ...extra,
  };
};

test('a preview from a stored track (increments from the start point, as the watch uploads it): the start, then the steps; none without a usable track', () => {
  const made = previewFromTrack({ lat: 12.9716, lon: 77.59457, activitylat: Array(60).fill(0), activitylon: [0, ...Array(59).fill(20)] })!;
  expect(previewPoints(made)).toEqual([[1297160, 7759457], [1297160, 7759457 + 59 * 20]]);
  expect(made.z).toBeUndefined(); // no times: one colour
  expect(previewFromTrack({ lat: 12.9716, lon: 77.59457, activitylat: null, activitylon: null })).toBeNull();
  expect(previewFromTrack({ lat: 12.9716, lon: 77.59457, activitylat: [0], activitylon: [0] })).toBeNull();
  expect(previewFromTrack({ lat: null, lon: 77.59457, activitylat: [0, 1], activitylon: [0, 1] })).toBeNull();
  expect(previewFromTrack({ lat: 12.9716, lon: 77.59457, activitylat: [0, Number.NaN], activitylon: [0, 1] })).toBeNull();
});

test('with times the preview has the speed colours as the phone works them out: a slow walk is 0, a fast walk 1, a run 2 or 3; a ride has its own speeds', () => {
  const digits = (mps: number, extra: Record<string, unknown> = {}) => new Set(previewFromTrack(walkTrack(mps, 150, extra))!.z!.split(''));
  expect(digits(1.0)).toEqual(new Set(['0']));   // 3.6 km/h
  expect(digits(1.5)).toEqual(new Set(['1']));   // 5.4 km/h
  expect(digits(2.0)).toEqual(new Set(['2']));   // 7.2 km/h
  expect(digits(3.0)).toEqual(new Set(['3']));   // 10.8 km/h
  // The same speed as a ride is a slow one.
  expect(digits(3.0, { activityconfig: { enc: 1, type: 'ride' } })).toEqual(new Set(['0']));
  // One digit for each line of the preview.
  const made = previewFromTrack(walkTrack(1.5))!;
  expect(made.z!.length).toBe(made.p.length / 2 - 1);
  expect(isRoutePreview(made)).toBe(true);
});

/** One speed code per point (walk), 0 at the first point after a pause. */
const pauseAt = (n: number, at: number) => Array.from({ length: n }, (_, i) => (i === at ? 0 : 1));

test('a pause moved across is marked as a gap (b) and keeps the two points either side of it; a pause across less than 10 m is not', () => {
  // 100 points 1.5 m a second, with a 40 m jump after point 50 (a pause, then on from another spot).
  const base = walkTrack(1.5, 100);
  const lat = [...base.activitylat];
  lat[50] += Math.round(40 / 1.1132);
  const far = previewFromTrack({ ...base, activitylat: lat, activitydetail: pauseAt(100, 50) })!;
  expect(far.b).toBeDefined();
  expect(far.b!.length).toBe(1);
  expect(isRoutePreview(far)).toBe(true);
  const near = previewFromTrack({ ...base, activitydetail: pauseAt(100, 50) })!;
  expect(near.b).toBeUndefined();
});

test('times that make no sense give the points without colours, and do not take long (a client may send anything)', () => {
  const t = Date.now();
  const made = previewFromTrack({ ...walkTrack(1.5, 100), activitytimenow: Array.from({ length: 100 }, (_, i) => 1_731_480_000 + i) })!; // each "increment" is a whole epoch time
  expect(made.z).toBeUndefined();
  expect(made.p.length).toBeGreaterThanOrEqual(4);
  expect(Date.now() - t).toBeLessThan(1000);
});

test('a cropped route (hideStart, hideEnd) is previewed from the part that shows: its start is the first visible point, a pause outside it is no gap', () => {
  const n = 100;
  const lat = Array.from({ length: n }, (_, i) => (i === 0 ? 0 : 20)); // 22 m a point
  const lon = Array.from({ length: n }, () => 0);
  const base = { lat: 12, lon: 77, activitylat: lat, activitylon: lon };
  const whole = previewFromTrack(base)!;
  const cut = previewFromTrack({ ...base, activityconfig: { hideStart: 30, hideEnd: 20 }, activitydetail: pauseAt(n, 10) })!;
  // the visible part starts 30 points on: 30 steps of 20 units from the real start
  expect(cut.p[0]).toBe(whole.p[0] + 30 * 20);
  expect(previewPoints(cut)[previewPoints(cut).length - 1][0]).toBe(whole.p[0] + 79 * 20);
  expect(cut.b).toBeUndefined();
  // a crop that would leave fewer than two points shows the whole route
  expect(previewFromTrack({ ...base, activityconfig: { hideStart: 60, hideEnd: 50 } })!.p).toEqual(whole.p);
});
