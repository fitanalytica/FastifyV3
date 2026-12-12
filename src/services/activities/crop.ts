// Crop route (docs/data/format.md section 3): `hideStart` and `hideEnd` in `activityconfig` say how many points are hidden at each end of a route. The track is stored whole (the owner can change the crop back); what
// other people are sent is the part between. The same rule as the phone's `features/activity/crop.ts`.

export type Hide = { start: number; end: number };

/** At least this many points of a route always stay. */
export const MIN_KEPT_POINTS = 2;

const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0);

export function hideOf(config: unknown): Hide {
  const c = typeof config === 'object' && config !== null ? (config as Record<string, unknown>) : {};
  return { start: count(c.hideStart), end: count(c.hideEnd) };
}

/** The points that show, `[from, to)`, of a track of `n` points; the whole track when the crop would leave fewer than `MIN_KEPT_POINTS`. */
export function visibleRange(n: number, hide: Hide): [number, number] {
  if (hide.start + hide.end <= 0 || n - hide.start - hide.end < MIN_KEPT_POINTS) return [0, n];
  return [hide.start, n - hide.end];
}

type Activity = Record<string, unknown>;
const ARRAYS = ['activitylat', 'activitylon', 'activitytimenow', 'activityelevation', 'activitydistance', 'activitydetail', 'activitysteps'] as const;

/**
 * An activity as another person is sent it (the JSON of a restore row: the compact arrays): only the points between the crop, `lat` and `lon` the new first point, the times counted from `startdate` as before, the heart
 * rate inside the visible time, and the crop itself left out of the settings. The totals (distance, duration, steps) and the place stay as recorded. The same activity when nothing is hidden.
 */
export function cropForViewer(a: Activity): Activity {
  const hide = hideOf(a.activityconfig);
  const lat = a.activitylat;
  if (!Array.isArray(lat)) return stripHide(a);
  const n = lat.length;
  const [from, to] = visibleRange(n, hide);
  if (from === 0 && to === n) return stripHide(a);
  const out: Activity = { ...a };
  for (const k of ARRAYS) {
    const v = a[k];
    if (Array.isArray(v) && v.length === n) out[k] = v.slice(from, to);
  }
  // Increments: the new first point is the sum of the steps up to it (the first element of a coordinate array is 0, the start is `lat` / `lon`; a time's first element counts from `startdate`).
  const upTo = (v: unknown, k: number) => (Array.isArray(v) ? (v as number[]).slice(0, k + 1).reduce((s, d) => s + d, 0) : 0);
  const rebase = (v: unknown, first: number) => (Array.isArray(v) && v.length === n ? [first, ...(v as number[]).slice(from + 1, to)] : v);
  const latSteps = upTo(a.activitylat, from);
  const lonSteps = upTo(a.activitylon, from);
  const timeAt = upTo(a.activitytimenow, from);
  if (typeof a.lat === 'number') out.lat = (Math.round(a.lat * 1e5) + latSteps) / 1e5;
  if (typeof a.lon === 'number') out.lon = (Math.round(a.lon * 1e5) + lonSteps) / 1e5;
  out.activitylat = rebase(a.activitylat, 0);
  out.activitylon = rebase(a.activitylon, 0);
  if (Array.isArray(a.activitytimenow) && a.activitytimenow.length === n) out.activitytimenow = rebase(a.activitytimenow, timeAt);
  // Heart rate: readings with their own times (increments from `startdate`), kept when inside the visible time span.
  const bpm = a.activitybpm_v2 as { t?: number[]; v?: number[] } | null | undefined;
  if (bpm && Array.isArray(bpm.t) && Array.isArray(bpm.v) && Array.isArray(a.activitytimenow)) {
    const lastAt = upTo(a.activitytimenow, to - 1);
    let acc = 0;
    const kept: { t: number; v: number }[] = [];
    bpm.t.forEach((d, i) => {
      acc += d;
      if (acc >= timeAt && acc <= lastAt && i < (bpm.v as number[]).length) kept.push({ t: acc, v: (bpm.v as number[])[i] });
    });
    out.activitybpm_v2 = { t: kept.map((r, i) => (i === 0 ? r.t : r.t - kept[i - 1].t)), v: kept.map((r) => r.v) };
  }
  return stripHide(out);
}

/** The keys of the settings that are the owner's alone: the crop (a person who is sent the cropped track must not be sent, or apply, the crop again) and the run check (how it felt, whether it hurt). */
export const PRIVATE_KEYS = ['hideStart', 'hideEnd', 'effort', 'pain'] as const;

/** The settings without them, for everyone but the owner. */
function stripHide(a: Activity): Activity {
  const c = a.activityconfig;
  if (typeof c !== 'object' || c === null || !PRIVATE_KEYS.some((k) => k in c)) return a;
  const rest = { ...(c as Record<string, unknown>) };
  for (const k of PRIVATE_KEYS) delete rest[k];
  return { ...a, activityconfig: rest };
}
