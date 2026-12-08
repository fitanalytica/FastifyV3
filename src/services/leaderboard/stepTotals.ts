import type { FastifyInstance } from 'fastify';
import { countryName } from '../location/countries.js';
import { pickChallengers, pickWindow } from './window.js';

// The step leaderboards (docs/data/sync.md sections 4b and 4c): **one table holds a user's steps, `walkdata`** (decided 2026-12-08; there is no `step_totals`). Today is `dtgraph` + `stepcount` (the phone's walk section); the week, month,
// year and all time totals are columns beside it, each with the label of its period's first day (`week_key`...), **sent by the phone** (it counts; the server stores and ranks) and kept at the higher value within the same key. A row
// counts for a board only while its key is the current period, so nothing has to roll over. A rank is the number of public users with at least as many steps in the same period (a tie goes to the other person) plus one.
// **A private profile is left out of everyone else's ranking** (not counted, never a neighbour) **but still gets its own rank**, among the public users (`is_public` is the inverse of `userinfo.hideprofile`; it follows the profile:
// `setVisibility`). **A board with fewer than eight people is not sent** (the phone keeps the last full one) .

export const PERIODS = ['Day', 'Week', 'Month', 'Year', 'All time'] as const;
export type Period = (typeof PERIODS)[number];
export type Totals = Record<Period, number>;
/** The label (the local date as UTC midnight, seconds) of each period's first day, as the phone sends them: all time has none. */
export type Keys = Record<Exclude<Period, 'All time'>, number>;
export const keyOf = (keys: Keys, p: Period) => (p === 'All time' ? 0 : keys[p]);

export type RankPerson = { rank: number; name: string; place: string; steps: number; you?: true; userid?: string };
export type RankBlock = { rank: number; of: number; change: number; people: RankPerson[] };
export type RankDown = Record<Period, RankBlock>;
export type ChallengerPerson = { rank: number; name: string; country: string; iso?: string; steps: number; userid?: string; pic?: string };
/** `top` is the seven others around the user (the user is not in it), in rank order, each with a rank. */
export type ChallengersDown = { rank: number; of: number; count: number; country: string; iso: string; top: ChallengerPerson[] };

/**
 * A leaderboard: where a period's rows are and which column is the value (`value`), as SQL for the table aliased `t`. The key of the period is `$1` in `rows`. The names are fixed here, never from a request.
 * `previous` says the table keeps the period before's rows too (the distance board does), so the places gone up can be worked out; the steps board has no such rows (the phone remembers its last rank instead).
 */
export type Board = { from: string; rows: (period: number) => string; value: (period: number) => string; field: 'steps' | 'distance'; previous: boolean };

const STEP_COLUMNS = ['stepcount', 'week_steps', 'month_steps', 'year_steps', 'all_steps'] as const;
const STEP_ROWS = ['t.dtgraph = $1::bigint', 't.week_key = $1::bigint', 't.month_key = $1::bigint', 't.year_key = $1::bigint', '$1::bigint >= 0'] as const;
export const STEPS_BOARD: Board = { from: 'walkdata t', rows: i => STEP_ROWS[i], value: i => `t.${STEP_COLUMNS[i]}`, field: 'steps', previous: false };

export const CHALLENGERS = 8;
/** Fewer people than this with steps in a period and the phone keeps showing the last full list (yesterday's, last week's). */
const MIN_BOARD = CHALLENGERS;

/** The first day of the period before (a label), or `null` for all time. */
export function previousKey(period: Period, key: number): number | null {
  if (period === 'All time') return null;
  if (period === 'Day') return key - 86_400;
  if (period === 'Week') return key - 7 * 86_400;
  const d = new Date(key * 1000);
  return (period === 'Month' ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1) : Date.UTC(d.getUTCFullYear() - 1, 0, 1)) / 1000;
}

/**
 * Stores the week, month, year and all time totals the phone sent (the day's total is the walk section's: today's row). Within the same period (the same key) the higher value is kept, so a second device that has seen fewer steps
 * does not lower it; a new key starts from what was sent. A user with no `walkdata` row yet has nothing to update: the walk section makes it, and the next call stores them.
 */
export async function writeTotals(app: FastifyInstance, userid: string, keys: Keys, steps: Totals): Promise<void> {
  await app.pg.writer.query(
    `UPDATE walkdata SET
       week_steps  = CASE WHEN week_key  = $2 THEN GREATEST(week_steps,  $3) ELSE $3 END, week_key  = $2,
       month_steps = CASE WHEN month_key = $4 THEN GREATEST(month_steps, $5) ELSE $5 END, month_key = $4,
       year_steps  = CASE WHEN year_key  = $6 THEN GREATEST(year_steps,  $7) ELSE $7 END, year_key  = $6,
       all_steps   = GREATEST(coalesce(all_steps, 0), $8)
     WHERE userid = $1`,
    [userid, keys.Week, steps.Week, keys.Month, steps.Month, keys.Year, steps.Year, steps['All time']],
  );
}

type Row = { userid: string; steps: number; name: string; city: string | null; iso: string | null; pic: string | null };
const WHO = `trim(concat_ws(' ', u.fname, u.lname)) AS name, u.city, u.iso, u.profilepic AS pic`;

/** The nearest public users above (nearest first; a tie counts as above) and below the user in a period, up to `above` and `below` of them. */
async function neighbours(app: FastifyInstance, userid: string, period: number, key: number, steps: number, b: Board = STEPS_BOARD, limits = { above: 4, below: 4 }): Promise<{ above: Row[]; below: Row[] }> {
  const c = b.value(period);
  const q = (cond: string, order: string, limit: number) =>
    app.pg.reader.query<Row>(
      `SELECT t.userid, ${c} AS steps, ${WHO} FROM ${b.from} JOIN userinfo u ON u.userid = t.userid
        WHERE ${b.rows(period)} AND t.is_public AND ${c} > 0 AND t.userid <> $2 AND ${cond} ORDER BY ${order} LIMIT ${limit}`,
      [key, userid, steps],
    );
  const [above, below] = await Promise.all([q(`${c} >= $3::bigint`, `${c} ASC, t.userid DESC`, limits.above), q(`${c} < $3::bigint`, `${c} DESC, t.userid ASC`, limits.below)]);
  return { above: above.rows, below: below.rows };
}

/** How many public users have at least `steps` (not the user), and how many there are in all. */
async function standing(app: FastifyInstance, userid: string, period: number, key: number, steps: number, b: Board = STEPS_BOARD): Promise<{ ahead: number; total: number }> {
  const c = b.value(period);
  const r = await app.pg.reader.query<{ ahead: string; total: string }>(
    `SELECT count(*) FILTER (WHERE ${c} >= $3::bigint AND t.userid <> $2) AS ahead, count(*) AS total FROM ${b.from} WHERE ${b.rows(period)} AND t.is_public AND ${c} > 0`,
    [key, userid, steps],
  );
  return { ahead: Number(r.rows[0].ahead), total: Number(r.rows[0].total) };
}

const place = (r: Row) => [r.city, countryName(r.iso ?? '')].filter(Boolean).join(', ');

export async function isPublic(app: FastifyInstance, userid: string): Promise<boolean> {
  const r = await app.pg.reader.query<{ hidden: boolean | null }>('SELECT hideprofile AS hidden FROM userinfo WHERE userid = $1', [userid]);
  return !r.rows[0]?.hidden;
}

/** One period's window on a board, as `down.rank` (steps) or `down.distanceRank` (metres, in `distance`) gives it. `enough` is false while the period has fewer than eight people: the caller leaves it out and the phone keeps its last one. */
export async function rankBlockOf(app: FastifyInstance, b: Board, userid: string, p: Period, i: number, keys: Keys, value: number, isPub: boolean): Promise<{ rank: number; of: number; change: number; people: Record<string, unknown>[]; enough: boolean }> {
  const key = keyOf(keys, p);
  const { ahead, total } = await standing(app, userid, i, key, value, b);
  const rank = ahead + 1;
  const { above, below } = await neighbours(app, userid, i, key, value, b);
  const w = pickWindow(above, below);
  // A private user takes a place that is nobody else's: the people below them are numbered after it.
  const person = (r: Row, n: number) => ({ rank: n, name: r.name || 'Anonymous', place: place(r), [b.field]: r.steps, userid: r.userid });
  const people = [
    ...w.above.map((r, k) => person(r, rank - w.above.length + k)),
    { rank, name: 'You', place: '', [b.field]: value, you: true },
    ...w.below.map((r, k) => person(r, rank + 1 + k)),
  ];
  // The places gone up since the period before: where the user stood then, from the row they had (only a board that keeps the period before's rows; the phone works it out for the steps).
  let change = 0;
  const prev = b.previous ? previousKey(p, key) : null;
  if (prev !== null) {
    const was = await app.pg.reader.query<{ v: number }>(`SELECT ${b.value(i)} AS v FROM ${b.from} WHERE ${b.rows(i)} AND t.userid = $2`, [prev, userid]);
    if (was.rows[0]) {
      const before = await standing(app, userid, i, prev, Number(was.rows[0].v), b);
      change = before.ahead + 1 - rank;
    }
  }
  const count = total + (isPub && value > 0 ? 0 : 1);
  return { rank, of: count, change, people, enough: total >= MIN_BOARD };
}

/** The blocks of the periods that have eight people or more (`enough`), without the mark: a period with fewer is left out, and the phone keeps the one it has (yesterday's, last week's) until it is full. */
export const fullBlocks = <K extends string>(periods: readonly K[], blocks: { enough: boolean }[]): Partial<Record<K, unknown>> =>
  Object.fromEntries(periods.flatMap((p, i) => (blocks[i].enough ? [[p, (({ enough: _, ...rest }) => rest)(blocks[i] as { enough: boolean })]] : []))) as Partial<Record<K, unknown>>;

/** `down.rank`: the user's place in the current period of each kind, with the five people around it; a period with fewer than eight people is left out. Needs the totals and the first days the phone sent. */
export async function readRank(app: FastifyInstance, userid: string, keys: Keys, steps: Totals): Promise<Partial<RankDown>> {
  const isPub = await isPublic(app, userid);
  const blocks = await Promise.all(PERIODS.map((p, i) => rankBlockOf(app, STEPS_BOARD, userid, p, i, keys, steps[p], isPub)));
  return fullBlocks(PERIODS, blocks) as Partial<RankDown>;
}

/**
 * `down.challengers`: the people **around the user** today, for this user alone: the six public users just above their steps and the one just below (the user is left out; the phone puts them in), with the user's rank among the public
 * users with steps today and how many there are. Near the top or the bottom the list is filled from the other side, so it is always seven others. With fewer than eight people today there is no list: the phone keeps the last full one.
 */
export async function readChallengers(app: FastifyInstance, userid: string, day: number, steps: number): Promise<ChallengersDown> {
  const me = await app.pg.reader.query<{ iso: string | null }>('SELECT iso FROM userinfo WHERE userid = $1', [userid]);
  const iso = (me.rows[0]?.iso ?? '').toUpperCase();
  const country = countryName(iso) ?? '';
  const { ahead, total } = await standing(app, userid, 0, day, steps);
  const isPub = await isPublic(app, userid);
  const rank = steps > 0 ? ahead + 1 : Math.max(total, CHALLENGERS) + 1;
  const count = total + (isPub || steps <= 0 ? 0 : 1);
  if (total < MIN_BOARD) {
    return { rank, of: count, count, country, iso, top: [] };
  }
  const { above, below } = await neighbours(app, userid, 0, day, steps, STEPS_BOARD, { above: CHALLENGERS - 1, below: CHALLENGERS - 1 });
  const w = pickChallengers(above, below, CHALLENGERS - 1, CHALLENGERS - 2);
  const person = (p: Row, n: number): ChallengerPerson => ({
    rank: n,
    name: p.name || 'Anonymous',
    country: countryName(p.iso ?? '') ?? '',
    ...(p.iso ? { iso: p.iso.toUpperCase() } : {}),
    steps: p.steps,
    ...(p.pic ? { userid: p.userid, pic: p.pic } : {}),
  });
  const top = [...w.above.map((p, k) => person(p, rank - w.above.length + k)), ...w.below.map((p, k) => person(p, rank + 1 + k))];
  return { rank, of: count, count, country, iso, top };
}

/** The visibility of a profile changed: its rows in every leaderboard follow it. */
export async function setBoardsVisibility(app: FastifyInstance, userid: string, hidden: boolean): Promise<void> {
  await app.pg.writer.query('UPDATE distance_totals SET is_public = $2 WHERE userid = $1', [userid, !hidden]);
  await app.pg.writer.query('UPDATE walkdata SET is_public = $2 WHERE userid = $1', [userid, !hidden]);
  await app.pg.writer.query('UPDATE streak_standing SET is_public = $2 WHERE userid = $1', [userid, !hidden]);
}
