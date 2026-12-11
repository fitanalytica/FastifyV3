import type { FastifyInstance } from 'fastify';
import { ipToGeo } from '../location/ipToGeo.js';
import { generateMailids } from './mailids.js';

// docs/data/api.md section 1b. The user's `userinfo` row is made **when the login row is made** (at sign-in), with what is known then: the name the provider gave, the device's timezone, and a place (the request's IP address,
// else the place of the user's latest phone install: `geo_source = 1`, the phone's own place replaces it; `geom` and the coordinates stay empty when the lookup had none, never 0, 0). It also gets its `mailids` (the support
// reference, made once, never changed) and its `store_id`, the account token the app puts on its purchases. An existing row is never touched, so this is safe at every sign-in (and repairs a login that has no row).
export interface StartPlace {
  iso: string;
  city: string | null;
  state: string | null;
  lat: number | null;
  lon: number | null;
}

/** Where a new user starts: the place of this request's IP address, else of their latest phone install. `null` when neither is known. */
export async function startPlace(app: FastifyInstance, userid: string, ip: string | undefined): Promise<StartPlace | null> {
  const found = ip ? await ipToGeo(ip) : null;
  if (found) return found;
  const d = await app.pg.writer.query(
    `SELECT iso, city, state FROM downloads WHERE userid = $1 AND device_type = 'phone' AND iso IS NOT NULL ORDER BY ddate DESC LIMIT 1`,
    [userid],
  );
  return d.rows[0] ? { iso: d.rows[0].iso, city: d.rows[0].city, state: d.rows[0].state, lat: null, lon: null } : null;
}

const cut = (v: string | null | undefined, max: number) => v?.trim().slice(0, max) || null;

/** Makes the user's `userinfo` row if there is none. Resolves whether it made one. */
export async function ensureUserinfo(
  app: FastifyInstance,
  userid: string,
  from: { ip?: string; givenName?: string | null; familyName?: string | null; timezone?: string | null } = {},
): Promise<boolean> {
  const w = app.pg.writer;
  if ((await w.query('SELECT 1 FROM userinfo WHERE userid = $1', [userid])).rowCount) return false;
  const place = await startPlace(app, userid, from.ip);
  const params: unknown[] = [userid, Math.floor(Date.now() / 1000), generateMailids(), cut(from.givenName, 50), cut(from.familyName, 50), cut(from.timezone, 100)];
  if (place) params.push(place.iso, place.city, place.state, place.lat, place.lon);
  const placeColumns = place ? ', iso, city, state, lat, lon, geom, geo_source' : '';
  const placeValues = place
    ? ', $7, left($8, 50), left($9, 50), $10::float8, $11::float8, CASE WHEN $10::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($11::float8, $10::float8), 4326) END, 1'
    : '';
  const r = await w.query(
    `INSERT INTO userinfo (userid, dateregistered, store_id, mailids, fname, lname, timezone${placeColumns}) VALUES ($1, $2, gen_random_uuid(), $3, $4, $5, $6${placeValues})
     ON CONFLICT (userid) DO NOTHING`,
    params,
  );
  return (r.rowCount ?? 0) > 0;
}
