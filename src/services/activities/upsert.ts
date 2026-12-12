import type { FastifyInstance } from 'fastify';
import type { ActivityInput, ActivityResult, ActivityWeather, AuthInfo, WrittenRow } from '../../types/index.js';
import { collectDownloadIds, parseActivity } from './validate.js';
import { previewFromTrack } from './preview.js';
import { getWeather } from '../weather/getWeather.js';

// docs/data/api.md section 2, server.md section 2, format.md section 1. The start point (`lat`, `lon` and `geom`) is kept to 5 decimals (about a metre, rounded: the same as a user's place, `services/location/coords.ts`).
export const MAX_BATCH = 20;

const COLS = `activityid uuid, downloadid uuid, startdate int, enddate int, dtgraph int,
  lat double precision, lon double precision, temp smallint, realfeel smallint, humidity smallint,
  duration int, stepcount int, distance int, wind real, uvi real, iso text, weathericon text, weather text,
  city text, state text, aqi smallint, iswatch boolean, description text,
  activityconfig jsonb, activitybpm_v2 jsonb, activitylat jsonb, activitylon jsonb, activitytimenow jsonb,
  activityelevation jsonb, activitydistance jsonb, activitydetail jsonb, activitysteps jsonb, device jsonb, media_v2 jsonb, route_preview jsonb`;

// A JSON null arrives as jsonb 'null': store SQL NULL instead, so empty columns look the same as before.
const J = (c: string) => `NULLIF(${c}, 'null'::jsonb)::json`;

// A crop of the route (`hideStart`, `hideEnd` in the settings, format.md section 3) is the one thing of an activity's track that a resend may change: it is the owner's choice and can be set back. It is taken only when the resend carries settings and
// the crop leaves at least two points of the STORED track (a resend may carry no track to check it against). The route preview is replaced when the crop changed (it is made from the part that shows), otherwise it is only ever filled in.
const HIDE_OK = `(EXCLUDED.activityconfig IS NOT NULL
  AND COALESCE((EXCLUDED.activityconfig->>'hideStart')::int, 0) + COALESCE((EXCLUDED.activityconfig->>'hideEnd')::int, 0) <= GREATEST(COALESCE(json_array_length(activities.activitylat), 0) - 2, 0))`;
const HIDE_CHANGED = `((activities.activityconfig->'hideStart')::text IS DISTINCT FROM (EXCLUDED.activityconfig->'hideStart')::text
  OR (activities.activityconfig->'hideEnd')::text IS DISTINCT FROM (EXCLUDED.activityconfig->'hideEnd')::text)`;

// What a resend may change in the settings, nothing else: the crop (when it fits, see HIDE_OK), the author's words (`title`, `description`: an edit of Edit Activity) and the run check (`effort`, `pain`). Each key is taken from the resend, or removed when the resend has none.
const HIDE_MERGE = `((COALESCE(activities.activityconfig::jsonb, '{}'::jsonb) - 'hideStart' - 'hideEnd') || jsonb_strip_nulls(jsonb_build_object('hideStart', EXCLUDED.activityconfig->'hideStart', 'hideEnd', EXCLUDED.activityconfig->'hideEnd')))`;
const TEXT_MERGE = (base: string) => `((${base} - 'title' - 'description' - 'effort' - 'pain') || jsonb_strip_nulls(jsonb_build_object('title', EXCLUDED.activityconfig->'title', 'description', EXCLUDED.activityconfig->'description', 'effort', EXCLUDED.activityconfig->'effort', 'pain', EXCLUDED.activityconfig->'pain')))`;

// One statement for the whole batch. The server sets userid (from the token) and tosend (from the device kind; 3 for an activity imported from a file, `activityconfig.src = 'file'`: it is the user's own and
// restored to them, but not in the feed, the profile totals or the leaderboard, which count tosend 1 and 2).
// On a repeat only tosend and the editable columns change; another user's row is never touched.
const SQL = `
INSERT INTO activities (activityid, userid, downloadid, startdate, enddate, dtgraph, lat, lon, geom,
  temp, realfeel, humidity, duration, stepcount, distance, wind, uvi, iso, weathericon, weather, city, state, aqi,
  iswatch, description, activityconfig, activitybpm_v2, activitylat, activitylon, activitytimenow,
  activityelevation, activitydistance, activitydetail, activitysteps, device, media_v2, route_preview, tosend)
SELECT activityid, $2::uuid, downloadid, startdate, enddate, dtgraph, round(lat::numeric, 5)::float8, round(lon::numeric, 5)::float8, ST_SetSRID(ST_MakePoint(round(lon::numeric, 5)::float8, round(lat::numeric, 5)::float8), 4326),
  temp, realfeel, humidity, duration, stepcount, distance, wind, uvi, left(iso, 2), left(weathericon, 3),
  left(weather, 100), left(city, 50), left(state, 50), aqi,
  COALESCE(iswatch, false), description, ${J('activityconfig')}, ${J('activitybpm_v2')}, ${J('activitylat')},
  ${J('activitylon')}, ${J('activitytimenow')}, ${J('activityelevation')}, ${J('activitydistance')}, ${J('activitydetail')}, ${J('activitysteps')}, ${J('device')},
  COALESCE(NULLIF(media_v2, 'null'::jsonb), '[]'::jsonb), NULLIF(route_preview, 'null'::jsonb), (CASE WHEN activityconfig->>'src' = 'file' THEN 3 ELSE $3::smallint END)::smallint
FROM jsonb_to_recordset($1::jsonb) AS x(${COLS})
ON CONFLICT (activityid) DO UPDATE
   SET tosend      = LEAST(activities.tosend, EXCLUDED.tosend),
       media_v2    = CASE WHEN activities.tosend > 0 THEN EXCLUDED.media_v2    ELSE activities.media_v2    END,
       description = CASE WHEN activities.tosend > 0 THEN EXCLUDED.description ELSE activities.description END,
       -- the route preview is made from the track, which a resend never changes: it is only ever filled in, never replaced (unless the crop changed, see HIDE_OK)
       route_preview = CASE WHEN activities.tosend > 0 THEN (CASE WHEN ${HIDE_OK} AND ${HIDE_CHANGED} THEN COALESCE(EXCLUDED.route_preview, activities.route_preview) ELSE COALESCE(activities.route_preview, EXCLUDED.route_preview) END) ELSE activities.route_preview END,
       activityconfig = CASE WHEN activities.tosend > 0 AND EXCLUDED.activityconfig IS NOT NULL THEN ${TEXT_MERGE(`(CASE WHEN ${HIDE_OK} THEN ${HIDE_MERGE} ELSE activities.activityconfig::jsonb END)`)}::json ELSE activities.activityconfig END,
       -- the weather and the place are filled in the same way: the watch uploads without them and the phone (or the server) finds them later; what is there is never replaced
       temp        = CASE WHEN activities.tosend > 0 THEN COALESCE(activities.temp,        EXCLUDED.temp)        ELSE activities.temp        END,
       realfeel    = CASE WHEN activities.tosend > 0 THEN COALESCE(activities.realfeel,    EXCLUDED.realfeel)    ELSE activities.realfeel    END,
       humidity    = CASE WHEN activities.tosend > 0 THEN COALESCE(activities.humidity,    EXCLUDED.humidity)    ELSE activities.humidity    END,
       wind        = CASE WHEN activities.tosend > 0 THEN COALESCE(activities.wind,        EXCLUDED.wind)        ELSE activities.wind        END,
       uvi         = CASE WHEN activities.tosend > 0 THEN COALESCE(activities.uvi,         EXCLUDED.uvi)         ELSE activities.uvi         END,
       aqi         = CASE WHEN activities.tosend > 0 THEN COALESCE(activities.aqi,         EXCLUDED.aqi)         ELSE activities.aqi         END,
       weathericon = CASE WHEN activities.tosend > 0 THEN COALESCE(activities.weathericon, EXCLUDED.weathericon) ELSE activities.weathericon END,
       weather     = CASE WHEN activities.tosend > 0 THEN COALESCE(activities.weather,     EXCLUDED.weather)     ELSE activities.weather     END,
       -- and the place (a watch activity's is found by the phone)
       city        = CASE WHEN activities.tosend > 0 THEN COALESCE(activities.city,  EXCLUDED.city)  ELSE activities.city  END,
       state       = CASE WHEN activities.tosend > 0 THEN COALESCE(activities.state, EXCLUDED.state) ELSE activities.state END,
       iso         = CASE WHEN activities.tosend > 0 THEN COALESCE(activities.iso,   EXCLUDED.iso)   ELSE activities.iso   END
   WHERE activities.userid = EXCLUDED.userid
RETURNING activityid, tosend, (xmax = 0) AS inserted`;

async function write(app: FastifyInstance, items: ActivityInput[], userid: string, tosend: number) {
  const r = await app.pg.writer.query(SQL, [JSON.stringify(items), userid, tosend]);
  return new Map<string, WrittenRow>(
    r.rows.map((x) => [x.activityid as string, { tosend: Number(x.tosend), inserted: x.inserted as boolean }]));
}

/** An activity that ended longer ago than this gets no weather from the server: the weather it can look up is the weather now (seconds). */
export const WEATHER_WINDOW_S = 6 * 3600;

const WEATHER_COLUMNS = 'activityid, temp, realfeel, humidity, wind, uvi, aqi, weathericon, weather';
const toWeather = (r: Record<string, unknown>): ActivityWeather => ({
  temp: Number(r.temp), realfeel: Number(r.realfeel ?? r.temp), humidity: Number(r.humidity ?? 0), wind: Number(r.wind ?? 0), uvi: Number(r.uvi ?? 0), aqi: Number(r.aqi ?? 3),
  weathericon: String(r.weathericon ?? ''), weather: String(r.weather ?? ''),
});

/**
 * The weather of the watch's activities that came without any, for the answer to the watch (and for the row): **the one already stored** (the phone found it first) or else **the server's own** (`POST /weather`'s provider, at the
 * activity's start point; only for an activity that ended within `WEATHER_WINDOW_S`, with a start point). Sets the item's weather columns so the row has it. A failed lookup is left: the watch asks again with its next upload.
 * Nothing for a phone's upload. Returns the weather by activity id.
 */
async function weatherForWatch(app: FastifyInstance, auth: AuthInfo, good: { row: ActivityInput }[], userid: string, now: number): Promise<Map<string, ActivityWeather>> {
  const found = new Map<string, ActivityWeather>();
  if (auth.deviceType !== 'watch') return found;
  const missing = good.map((g) => g.row).filter((r) => (r.temp === null || r.temp === undefined) && !r.weather);
  if (!missing.length) return found;
  const have = await app.pg.writer.query(`SELECT ${WEATHER_COLUMNS} FROM activities WHERE userid = $1 AND activityid = ANY($2::uuid[]) AND temp IS NOT NULL`, [userid, missing.map((r) => r.activityid)]);
  const stored = new Map<string, Record<string, unknown>>(have.rows.map((x) => [x.activityid as string, x]));
  await Promise.all(missing.map(async (r) => {
    let w: ActivityWeather | undefined;
    const row = stored.get(r.activityid);
    if (row) {
      w = toWeather(row);
    } else if (now - r.enddate <= WEATHER_WINDOW_S && !(r.lat === 0 && r.lon === 0)) {
      try {
        const l = await getWeather(r.lat, r.lon);
        w = { temp: Math.round(l.temp), realfeel: Math.round(l.feels_like), humidity: Math.round(l.humidity), wind: l.wind_speed, uvi: l.uvi, aqi: Math.round(l.aqi), weathericon: l.weather_icon, weather: l.weather_description };
      } catch {
        // no provider answered: the activity goes without, and the watch is not told
      }
    }
    if (!w) return;
    Object.assign(r, { temp: w.temp, realfeel: w.realfeel, humidity: w.humidity, wind: w.wind, uvi: w.uvi, aqi: w.aqi, weathericon: w.weathericon, weather: w.weather });
    found.set(r.activityid, w);
  }));
  return found;
}

const DOWNLOADS = 'SELECT downloadid FROM downloads WHERE userid = $1 AND downloadid = ANY($2::uuid[])';

/** Which of these downloads rows belong to the user: one query for all of them. */
async function ownedDownloads(app: FastifyInstance, userid: string, ids: string[]): Promise<Set<string>> {
  const owned = new Set<string>();
  if (!ids.length) return owned;
  const r = await app.pg.reader.query(DOWNLOADS, [userid, ids]);
  for (const x of r.rows) owned.add(x.downloadid);
  // The reader can lag behind: ask the writer for any id it did not find.
  if (owned.size < ids.length) {
    const w = await app.pg.writer.query(DOWNLOADS, [userid, ids]);
    for (const x of w.rows) owned.add(x.downloadid);
  }
  return owned;
}

const isDataError = (e: unknown): boolean => /^2[23]/.test((e as { code?: string })?.code ?? '');

/** Writes a batch and answers one result per item, in the order received. */
export async function upsertBatch(app: FastifyInstance, auth: AuthInfo, activities: unknown[]): Promise<ActivityResult[]> {
  const tosend = auth.deviceType === 'watch' ? 2 : 1;
  const results: (ActivityResult | undefined)[] = new Array(activities.length);
  const owned = await ownedDownloads(app, auth.userid, collectDownloadIds(activities, auth.downloadid));

  const good: { i: number; row: ActivityInput }[] = [];
  const slot = new Map<string, number>(); // the same id twice in one batch: the later one wins
  activities.forEach((raw, i) => {
    const p = parseActivity(raw, owned, auth.downloadid);
    if (!p.ok) { results[i] = { activityid: p.activityid, status: 'invalid', error: p.error }; return; }
    const at = slot.get(p.row.activityid);
    if (at !== undefined) good[at] = { i, row: p.row };
    else { slot.set(p.row.activityid, good.length); good.push({ i, row: p.row }); }
  });

  // The watch uploads without weather: the phone's, or the server's own, goes back in the answer so the watch can fill its copy.
  const weather = await weatherForWatch(app, auth, good, auth.userid, Math.floor(Date.now() / 1000));
  const answer = (i: number, id: string, m: Map<string, WrittenRow>) => {
    const hit = m.get(id);
    const w = weather.get(id);
    results[i] = !hit ? { activityid: id, status: 'invalid', error: 'not_owner' }
      : hit.tosend === 0 ? { activityid: id, status: 'deleted', tosend: 0 }
      : { activityid: id, status: hit.inserted ? 'created' : 'exists', tosend: hit.tosend, ...(w ? { weather: w } : {}) };
  };

  // An activity that came with no route preview but has a track (the watch uploads on its own and makes none) gets one here, so its feed card has its map instead of "Indoor".
  for (const g of good) {
    if (!g.row.route_preview) {
      const made = previewFromTrack(g.row);
      if (made) g.row.route_preview = made;
    }
  }
  if (good.length) {
    try {
      const m = await write(app, good.map((g) => g.row), auth.userid, tosend);
      for (const g of good) answer(g.i, g.row.activityid, m);
    } catch (e) {
      // A data or integrity error (class 22 or 23) in one item fails the whole statement: find that item.
      if (!isDataError(e)) throw e;
      for (const g of good) {
        try { answer(g.i, g.row.activityid, await write(app, [g.row], auth.userid, tosend)); }
        catch (e2) {
          if (!isDataError(e2)) throw e2;
          results[g.i] = { activityid: g.row.activityid, status: 'invalid', error: 'rejected' };
        }
      }
    }
  }
  // An item overwritten by a later duplicate answers like it.
  activities.forEach((raw, i) => {
    if (results[i]) return;
    const id = String((raw as { activityid: string }).activityid).toLowerCase();
    const winner = results[good[slot.get(id)!].i]!;
    results[i] = 'status' in winner && winner.status !== 'invalid' ? { ...winner, activityid: id } : winner;
  });
  return results as ActivityResult[];
}
