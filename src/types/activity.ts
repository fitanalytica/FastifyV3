/** An activity as the app sends it (docs/data/format.md section 1, api.md section 2), after it has been checked.
 *  `userid` is not here: the owner is always the token's user. */
export interface ActivityInput {
  activityid: string;
  downloadid: string;
  startdate: number;
  enddate: number;
  dtgraph?: number | null;
  lat: number;
  lon: number;
  temp?: number | null;
  realfeel?: number | null;
  humidity?: number | null;
  duration?: number | null;
  stepcount?: number | null;
  distance?: number | null;
  wind?: number | null;
  uvi?: number | null;
  iso?: string | null;
  weathericon?: string | null;
  weather?: string | null;
  city?: string | null;
  state?: string | null;
  aqi?: number | null;
  iswatch?: boolean | null;
  description?: string | null;
  /** The track: one entry per point, the same length in every array that is present. */
  activitylat?: number[] | null;
  activitylon?: number[] | null;
  activitytimenow?: number[] | null;
  activityelevation?: number[] | null;
  activitydistance?: number[] | null;
  /** One speed code per point: 0 the first point after a pause, 1 walk, 2 fast walk, 3 slow run, 4 fast run, 5 ride (format.md section 3). An indoor run or walk has no route: its samples are `activitytimenow`, `activitydistance` and `activitysteps`. */
  activitydetail?: number[] | null;
  /** Indoor only: the steps counted by each sample. */
  activitysteps?: number[] | null;
  /** The small settings of the activity: `{ enc, tz, type, src?, late?, plan? }` (format.md section 3). A row is NEW-format when this is present. */
  activityconfig?: Record<string, unknown> | null;
  activitybpm_v2?: Record<string, unknown> | null;
  device?: Record<string, unknown> | null;
  /** Stored as received; the media slice defines the items (format.md section 4). */
  media_v2?: unknown[] | null;
  /** A small route for the feed, `{ p: [lat0, lon0, dlat1, dlon1, ...] }` (format.md section 6); made by the phone. */
  route_preview?: { p: number[]; z?: string } | null;
}

export type ActivityStatus = 'created' | 'exists' | 'deleted';

/** The weather of an activity as its columns hold it (`temp` and `realfeel` in kelvin, `wind` in km/h): what the server gives back to the watch for an activity it uploaded without (docs/data/watch.md). */
export interface ActivityWeather {
  temp: number;
  realfeel: number;
  humidity: number;
  wind: number;
  uvi: number;
  aqi: number;
  weathericon: string;
  weather: string;
}

/** One answer per item sent, in the order sent (api.md section 2). `weather` is there only in the answer to a **watch** upload, for an activity the watch sent without any: the server's own, or the one the phone found first. */
export type ActivityResult =
  | { activityid: string; status: ActivityStatus; tosend: number; weather?: ActivityWeather }
  | { activityid: string | null; status: 'invalid'; error: string };

export interface BatchResponse {
  results: ActivityResult[];
}

/** What the upsert statement returns for each row it wrote. */
export interface WrittenRow {
  tosend: number;
  inserted: boolean;
}

/** An item that passed the checks, or why it did not. */
export type ParsedActivity =
  | { ok: true; row: ActivityInput }
  | { ok: false; activityid: string | null; error: string };
