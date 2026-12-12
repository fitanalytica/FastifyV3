import { hideOf, visibleRange } from './crop.js';

// The route preview (docs/data/format.md section 6): a small version of an activity's route for a feed card. The PHONE makes it when it uploads an activity (the same
// Ramer-Douglas-Peucker it draws maps with); this is the same thing for what the phone never sent (the activities that were there before, see
// docs/data/backfill-route-preview.ts). The two must agree, so the numbers are the same: tolerance 6 m, at most 120 points.

/** The most points a preview has. */
export const PREVIEW_POINTS = 120;
/** How far a dropped point may be from the line, in metres, to start with. It grows until the preview fits PREVIEW_POINTS. */
export const PREVIEW_TOLERANCE_M = 6;

/** Metres in 1e-5 degrees of latitude. */
const M_PER_UNIT = 1.11320;

export interface RoutePreview {
  /** `[lat0, lon0, dlat1, dlon1, ...]` in 1e-5 degrees: the first point, then the step to each next point. */
  p: number[];
  /** Optional: one digit 0-3 per line between two points (its speed class: slow walk, fast walk, slow run, fast run). Made by the phone; stored as sent. */
  z?: string;
  /** Optional: where the route has a gap (a pause, then on from another spot): the position of the point after each gap, so the gap is the line from the point before. Made by the phone; stored as sent. */
  b?: number[];
}

/**
 * Ramer-Douglas-Peucker, iterative so a long route cannot overflow the stack. Returns every point that sticks out more than `tolerance` metres from the
 * line between the points kept around it, with how far it stuck out (its significance), in the order they are found.
 */
function rdp(xs: number[], ys: number[], tolerance: number): { i: number; d: number }[] {
  const n = xs.length;
  const found: { i: number; d: number }[] = [];
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    if (b <= a + 1) continue;
    const dx = xs[b] - xs[a], dy = ys[b] - ys[a];
    const len2 = dx * dx + dy * dy;
    let far = -1, farD = tolerance;
    for (let i = a + 1; i < b; i++) {
      // distance from the segment a-b (a point beyond an end is measured to that end)
      let t = len2 ? ((xs[i] - xs[a]) * dx + (ys[i] - ys[a]) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(xs[i] - (xs[a] + t * dx), ys[i] - (ys[a] + t * dy));
      if (d > farD) { farD = d; far = i; }
    }
    if (far >= 0) { found.push({ i: far, d: farD }); stack.push([a, far], [far, b]); }
  }
  return found;
}

/**
 * Which points of a track the preview keeps (indices): points on top of each other are thinned first (a phone standing still jitters), then RDP at 6 m; if more than 120 points are left, the 120 that stick out most
 * are kept; the two ends always stay, and so do the points in `must` (the two ends of a gap). The same rule as the phone's `previewIndices`. `null` with fewer than two points.
 */
export function previewIndices(lat: number[], lon: number[], must: number[] = []): number[] | null {
  const n = Math.min(lat.length, lon.length);
  if (n < 2) return null;
  const forced = new Set(must);
  const cos = Math.cos((lat[0] / 1e5) * Math.PI / 180);
  const xs = Array.from({ length: n }, (_, i) => (lon[i] - lon[0]) * M_PER_UNIT * cos);
  const ys = Array.from({ length: n }, (_, i) => (lat[i] - lat[0]) * M_PER_UNIT);
  // thin points within 1.5 m of the last kept one (a quarter of the tolerance), keeping the last point and the points that must stay
  const thinned: number[] = [0];
  for (let i = 1; i < n - 1; i++) {
    const last = thinned[thinned.length - 1];
    if (forced.has(i) || Math.hypot(xs[i] - xs[last], ys[i] - ys[last]) >= PREVIEW_TOLERANCE_M / 4) thinned.push(i);
  }
  thinned.push(n - 1);
  const tx = thinned.map((i) => xs[i]), ty = thinned.map((i) => ys[i]);
  const stay = thinned.map((i, k) => (forced.has(i) && k > 0 && k < thinned.length - 1 ? k : -1)).filter((k) => k >= 0);
  // every point that sticks out more than the tolerance; if that is more than fit, the ones that stick out most (the two ends always stay)
  const found = rdp(tx, ty, PREVIEW_TOLERANCE_M)
    .filter((f) => !stay.includes(f.i))
    .sort((p, q) => q.d - p.d)
    .slice(0, Math.max(PREVIEW_POINTS - 2 - stay.length, 0))
    .map((f) => f.i);
  return [0, ...[...found, ...stay].sort((p, q) => p - q), tx.length - 1].map((k) => thinned[k]);
}

/** A pause moved across is a gap worth drawing only when it is at least this far (metres): the phone's `MIN_GAP_M`. */
export const MIN_GAP_M = 10;

/** The gaps worth drawing: the breaks (a pause came before that point) across which the walker moved `MIN_GAP_M` or more; at most 20, the longest, in order. */
export function gapsOf(lat: number[], lon: number[], breaks: number[] | undefined): number[] {
  const n = Math.min(lat.length, lon.length);
  if (!breaks?.length || n < 2) return [];
  const cos = Math.cos((lat[0] / 1e5) * Math.PI / 180);
  return breaks
    .filter((i) => Number.isInteger(i) && i > 0 && i < n)
    .map((i) => ({ i, d: Math.hypot((lon[i] - lon[i - 1]) * M_PER_UNIT * cos, (lat[i] - lat[i - 1]) * M_PER_UNIT) }))
    .filter((g) => g.d >= MIN_GAP_M)
    .sort((x, y) => y.d - x.d)
    .slice(0, MAX_GAPS)
    .map((g) => g.i)
    .sort((x, y) => x - y);
}

/**
 * The preview of a track given as absolute points in 1e-5 degrees, or null when there are fewer than two (an indoor activity). `zones` (the speed class, a digit 0-3, at each point of the track) adds `z`, one digit for each
 * line between two kept points (the class at the middle of what it covers); `breaks` (the points a pause came before) adds `b`, where the gaps are. The same as the phone's `routePreview`.
 */
export function routePreview(lat: number[], lon: number[], zones?: number[], breaks?: number[]): RoutePreview | null {
  const gaps = gapsOf(lat, lon, breaks);
  const points = previewIndices(lat, lon, gaps.flatMap((i) => [i - 1, i]));
  if (!points) return null;
  const p = [lat[points[0]], lon[points[0]]];
  for (let i = 1; i < points.length; i++) p.push(lat[points[i]] - lat[points[i - 1]], lon[points[i]] - lon[points[i - 1]]);
  const at = new Map(points.map((k, j) => [k, j]));
  const b = gaps.flatMap((i) => (at.get(i) !== undefined && at.get(i - 1) === (at.get(i) as number) - 1 ? [at.get(i) as number] : []));
  const extra = b.length ? { b } : {};
  if (!zones || zones.length === 0) return { p, ...extra };
  let z = '';
  for (let j = 0; j + 1 < points.length; j++) z += zones[Math.min(Math.floor((points[j] + points[j + 1]) / 2), zones.length - 1)];
  return { p, z, ...extra };
}

/** The preview's points as absolute `[lat, lon]` in 1e-5 degrees (what the phone does to draw it). */
export function previewPoints(preview: RoutePreview): [number, number][] {
  const out: [number, number][] = [];
  let lat = 0, lon = 0;
  for (let i = 0; i < preview.p.length; i += 2) {
    lat = i === 0 ? preview.p[0] : lat + preview.p[i];
    lon = i === 0 ? preview.p[1] : lon + preview.p[i + 1];
    out.push([lat, lon]);
  }
  return out;
}

/** The most gaps a preview marks. */
export const MAX_GAPS = 20;

/** Is this what a phone may send as `route_preview`? An object with `p`: an even number of integers, 2 to 120 points; and, when it has `z`, one digit 0-3 for each line between two points; and, when it has `b`, up to 20 rising positions, each of a point after the first. */
export function isRoutePreview(v: unknown): v is RoutePreview {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const p = (v as { p?: unknown }).p;
  if (!(Array.isArray(p) && p.length >= 4 && p.length <= PREVIEW_POINTS * 2 && p.length % 2 === 0 && p.every((n) => Number.isInteger(n) && Math.abs(n as number) <= 2_000_000_000))) return false;
  const z = (v as { z?: unknown }).z;
  if (!(z === undefined || (typeof z === 'string' && z.length === p.length / 2 - 1 && /^[0-3]+$/.test(z)))) return false;
  const b = (v as { b?: unknown }).b;
  const points = p.length / 2;
  return b === undefined || (Array.isArray(b) && b.length <= MAX_GAPS && b.every((n, i) => Number.isInteger(n) && (n as number) >= 1 && (n as number) < points && (i === 0 || (n as number) > (b[i - 1] as number))));
}

// The speed classes of a track, as the phone works them out for the Details route and the feed colours (`zonesAlong` in `features/activity/routeZones.ts`): the track is cut in stretches of 60 active seconds and each is given the class of
// the speed it was covered at. The numbers are the phone's.
const STRETCH_S = 60;
const MIN_STRETCH_S = 20;
const ZONE_EDGES = { foot: [4.8, 6.0, 8.3], ride: [15, 20, 26] } as const;
const PAUSE_STEP_S = 1;
/** The longest an activity's active time may be for its colours to be made (seconds): three days. */
const MAX_ACTIVE_S = 3 * 86_400;
const EARTH_M = 6_371_000;
const rad = (deg: number) => (deg * Math.PI) / 180;
const haversine = (lon1: number, lat1: number, lon2: number, lat2: number) => {
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.sqrt(a));
};

function valueAt(axis: number[], values: number[], x: number): number {
  const last = axis.length - 1;
  if (x <= axis[0]) return values[0];
  if (x >= axis[last]) return values[last];
  let lo = 1, hi = last;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (axis[mid] < x) lo = mid + 1; else hi = mid;
  }
  const span = axis[lo] - axis[lo - 1];
  return values[lo - 1] + (span > 0 ? ((x - axis[lo - 1]) / span) * (values[lo] - values[lo - 1]) : 0);
}

/** The class (0-3: slow walk, fast walk, slow run, fast run) at each point: the speed over the 60-second stretch the point is in. */
export function zonesAlong(time: number[], cum: number[], ride: boolean): number[] {
  const n = Math.min(time.length, cum.length);
  if (n < 2 || !(time[n - 1] > 0)) return [];
  const total = time[n - 1];
  let stretches = Math.max(Math.floor(total / STRETCH_S), 1);
  if (stretches > 1 && total - (stretches - 1) * STRETCH_S < MIN_STRETCH_S) stretches -= 1;
  const length = total / stretches;
  const edges = ZONE_EDGES[ride ? 'ride' : 'foot'];
  const classes: number[] = [];
  for (let k = 0; k < stretches; k++) {
    const meters = valueAt(time, cum, (k + 1) * length) - valueAt(time, cum, k * length);
    const kmh = (meters / length) * 3.6;
    const at = edges.findIndex((edge) => kmh < edge);
    classes.push(at === -1 ? edges.length : at);
  }
  return Array.from({ length: n }, (_, i) => classes[Math.min(Math.floor(time[i] / length), stretches - 1)]);
}

const isNumbers = (v: unknown): v is number[] => Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isFinite(x));

/** Walk, run or ride from the pace, when no type was stored: the phone's `activityKind`. */
const rideByPace = (distanceM: number, durationSec: number) => distanceM > 0 && durationSec > 0 && durationSec / (distanceM / 1000) < 240;

/**
 * The preview of an activity that came without one (the watch uploads on its own and sends none), made from its track as stored, the same as the phone makes it: the arrays are increments from the start point (`lat`, `lon`, degrees) and
 * the times from `startdate`, as the restore reads them (format.md section 2). It has the speed colours (`z`) and the gaps (`b`) when the track has times and pauses, so the feed card matches the Details route. `null` when it has no
 * usable track.
 */
export function previewFromTrack(a: {
  lat?: number | null; lon?: number | null; startdate?: number | null; distance?: number | null; duration?: number | null;
  activitylat?: number[] | null; activitylon?: number[] | null; activitytimenow?: number[] | null; activityconfig?: Record<string, unknown> | null; activitydetail?: number[] | null;
}): RoutePreview | null {
  const { lat, lon, activitylat, activitylon } = a;
  if (typeof lat !== 'number' || typeof lon !== 'number' || !isNumbers(activitylat) || !isNumbers(activitylon)) return null;
  const absolute = (increments: number[], start: number) => { let acc = start; return increments.map((d) => (acc += d)); };
  const detail = a.activityconfig ?? null;
  // A cropped route (hideStart, hideEnd: format.md section 3) is previewed from the part that shows: the feed never gets the hidden points.
  const [from, to] = visibleRange(Math.min(activitylat.length, activitylon.length), hideOf(detail));
  const cropped = from > 0 || to < Math.min(activitylat.length, activitylon.length);
  const la = absolute(activitylat, Math.round(lat * 1e5)).slice(from, to);
  const lo = absolute(activitylon, Math.round(lon * 1e5)).slice(from, to);
  // The pauses are the points whose speed code is 0 (the first point after a pause): format.md section 3.
  const codes = isNumbers(a.activitydetail) ? a.activitydetail : [];
  const breaks = codes.flatMap((c, i) => (c === 0 && i > from && i < to ? [i - from] : []));
  const n = Math.min(la.length, lo.length);
  let zones: number[] | undefined;
  if (n >= 2 && typeof a.startdate === 'number' && isNumbers(a.activitytimenow) && a.activitytimenow.length >= n) {
    // The track as the phone reads it: the distance from the coordinates (none across a pause), stretched to the saved distance when it is within a quarter of it; the active time with a second for a pause.
    const times = absolute(a.activitytimenow, a.startdate).slice(from, to);
    const paused = new Set(breaks.filter((i) => i > 0 && i < n));
    const cum = [0];
    for (let i = 1; i < n; i++) cum.push(cum[i - 1] + (paused.has(i) ? 0 : haversine(lo[i - 1] / 1e5, la[i - 1] / 1e5, lo[i] / 1e5, la[i] / 1e5)));
    // The saved distance is the whole route's: a cropped one is measured from its own points.
    const distanceM = cropped ? 0 : a.distance ?? 0;
    const ratio = distanceM > 0 && cum[n - 1] > 0 ? distanceM / cum[n - 1] : 1;
    const scale = ratio >= 0.8 && ratio <= 1.25 ? ratio : 1;
    const wall: number[] = [];
    const active: number[] = [];
    for (let i = 0; i < n; i++) {
      const at = Math.max(i ? wall[i - 1] : 0, times[i] - times[0]);
      wall.push(at);
      active.push(i === 0 ? 0 : active[i - 1] + (paused.has(i) ? PAUSE_STEP_S : at - wall[i - 1]));
    }
    const type = detail?.type;
    const ride = (type === 'walk' || type === 'run' || type === 'ride' ? type : rideByPace(a.distance ?? 0, a.duration ?? 0) ? 'ride' : 'walk') === 'ride';
    // Times that make no sense (a client's mistake) give no colours: the cost of the classes grows with the time, and nothing lasts more than a few days.
    const found = active[n - 1] <= MAX_ACTIVE_S ? zonesAlong(active, cum.map((c) => c * scale), ride) : [];
    if (found.length) zones = found;
  }
  return routePreview(la, lo, zones, breaks);
}
