// The columns of an activity as the server sends it to a device (see START below for `lat` and `lon`).
// Built from four parts so the lists can never drift from each other.

/** The start point. A NEW-format row (activityconfig present) gets the exact doubles from `geom`, which its compact arrays are relative to.
 *  An OLD-format row gets the `lat` and `lon` columns, never `geom`: in production some old rows have `geom` swapped (lat, lon) or (0, 0)
 *  (one real account: 12 of 85), because several old code paths built it wrongly. format.md section 2. */
const START = `CASE WHEN activityconfig IS NOT NULL THEN ST_Y(geom) ELSE lat::text::float8 END AS lat,
  CASE WHEN activityconfig IS NOT NULL THEN ST_X(geom) ELSE lon::text::float8 END AS lon`;
// (`::text::float8`: a bare REAL widened to double would print as 19.11927032470703; through text it stays 19.11927.)

/** The start point of a feed card. A cropped route (`hideStart`, format.md section 3) starts where its visible part does: the first point of the route preview (made from the part that shows), never the real start in `geom`. */
const FEED_START = `CASE WHEN activityconfig->>'hideStart' IS NOT NULL THEN COALESCE((route_preview->'p'->>0)::float8 / 100000, 0)
       WHEN activityconfig IS NOT NULL THEN ST_Y(geom) ELSE lat::text::float8 END AS lat,
  CASE WHEN activityconfig->>'hideStart' IS NOT NULL THEN COALESCE((route_preview->'p'->>1)::float8 / 100000, 0)
       WHEN activityconfig IS NOT NULL THEN ST_X(geom) ELSE lon::text::float8 END AS lon`;

/** The small fields. `activityconfig` holds the time zone (`tz`), the media list is small. */
const SUMMARY = `activityid, downloadid, startdate, enddate, dtgraph, ${START},
  temp, realfeel, humidity, duration, stepcount, distance, wind, uvi, iso, weathericon, weather, city, state, aqi,
  iswatch, description, activityconfig, device, media_v2`;
/** The track: the large arrays (`activitydetail`: the speed code of each point of a new row; the old app's own per-point class in an old one; `activitysteps`: an indoor activity's steps). */
const TRACK = `activitybpm_v2, activitylat, activitylon, activitytimenow, activityelevation, activitydistance, activitydetail, activitysteps`;
/** Old-format rows (written by the old app) keep their media here; small. */
const OLD_SMALL = `media, media_details`;
/** Old-format rows: the old heart rate; large. */
const OLD_TRACK = `activitybpm`;

/** A new-format row in full (the inbox: watch rows are always new-format). */
export const ACTIVITY_OUT = `${SUMMARY}, ${TRACK}`;
/** Everything, old-format columns included. For restore pages. */
export const ACTIVITY_FULL = `${SUMMARY}, ${TRACK}, ${OLD_SMALL}, ${OLD_TRACK}`;

/** What a feed card needs of an activity (without the owner's private settings: the run check and the crop): the small fields, the old rows' media names, and the route preview. NOT the track: a card draws `route_preview`, and the
 *  full activity is read by `GET /feed/:activityid` when the user opens it (docs/data/api.md section 11). */
export const FEED_ACTIVITY = `activityid, startdate, enddate, dtgraph, ${FEED_START}, temp, duration, stepcount, distance, iso, weathericon, weather, city, state,
  iswatch, description, (activityconfig::jsonb - 'effort' - 'pain' - 'hideStart' - 'hideEnd') AS activityconfig, media_v2, media, route_preview`;
