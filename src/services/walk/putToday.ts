import type { FastifyInstance } from 'fastify';
import { errors } from '../../errors/AppError.js';
import { ErrorCode } from '../../errors/codes.js';
import type { WalkTodayBody } from '../../types/index.js';

const DAY = 86400;

// docs/data/server.md section 11. A call that changes nothing writes nothing (see the `WHERE` below). Today's fixed-size columns only, stored as received (**within the same day the higher of the steps, metres and floors is kept**: two devices on one account may each have seen part of the day): the large JSON columns are not rewritten. `dtgraph` is a date label (midnight UTC), and a local date is at most
// about 14 hours from UTC, so it is within one day of the server's UTC date; no time zone is needed. `yesterday`, if sent, is exactly `dtgraph - 86400`. A row is made on the first call.
export async function putWalkToday(app: FastifyInstance, userid: string, body: WalkTodayBody, now: number = Math.floor(Date.now() / 1000)): Promise<void> {
  if (body.dtgraph % DAY !== 0 || Math.abs(body.dtgraph - Math.floor(now / DAY) * DAY) > DAY) {
    throw errors.BadRequest('dtgraph is not a day within a day of today', ErrorCode.BAD_DTGRAPH);
  }
  const y = body.yesterday;
  if (y && y.dtgraph !== body.dtgraph - DAY) throw errors.BadRequest('yesterday is not the day before dtgraph', ErrorCode.BAD_YESTERDAY);
  await app.pg.writer.query(
    `INSERT INTO walkdata (userid, dtgraph, stepcount, distance, ascend, max_steps, max_steps_date, max_distance, max_distance_date, steps_goal,
                           yesterday_dtgraph, yesterday_stepcount, yesterday_distance, ddate, is_public)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NOT coalesce((SELECT hideprofile FROM userinfo WHERE userid = $1), false))
     ON CONFLICT (userid) DO UPDATE SET
       stepcount = CASE WHEN walkdata.dtgraph = EXCLUDED.dtgraph THEN GREATEST(walkdata.stepcount, EXCLUDED.stepcount) ELSE EXCLUDED.stepcount END,
       distance  = CASE WHEN walkdata.dtgraph = EXCLUDED.dtgraph THEN GREATEST(walkdata.distance,  EXCLUDED.distance)  ELSE EXCLUDED.distance  END,
       ascend    = CASE WHEN walkdata.dtgraph = EXCLUDED.dtgraph THEN GREATEST(walkdata.ascend,    EXCLUDED.ascend)    ELSE EXCLUDED.ascend    END,
       dtgraph = EXCLUDED.dtgraph,
       max_steps = EXCLUDED.max_steps, max_steps_date = EXCLUDED.max_steps_date, max_distance = EXCLUDED.max_distance, max_distance_date = EXCLUDED.max_distance_date,
       steps_goal = EXCLUDED.steps_goal, ddate = EXCLUDED.ddate,
       yesterday_dtgraph   = COALESCE(EXCLUDED.yesterday_dtgraph,   walkdata.yesterday_dtgraph),
       yesterday_stepcount = COALESCE(EXCLUDED.yesterday_stepcount, walkdata.yesterday_stepcount),
       yesterday_distance  = COALESCE(EXCLUDED.yesterday_distance,  walkdata.yesterday_distance)
     -- Nothing changed (the same day, no more steps, metres or floors, the same records, goal and yesterday): the row is not rewritten (with its indexes), and \`ddate\` is the time of the last change.
     WHERE walkdata.dtgraph IS DISTINCT FROM EXCLUDED.dtgraph
        OR EXCLUDED.stepcount > walkdata.stepcount OR EXCLUDED.distance > walkdata.distance OR EXCLUDED.ascend > walkdata.ascend
        OR (walkdata.max_steps, walkdata.max_steps_date, walkdata.max_distance, walkdata.max_distance_date, walkdata.steps_goal)
           IS DISTINCT FROM (EXCLUDED.max_steps, EXCLUDED.max_steps_date, EXCLUDED.max_distance, EXCLUDED.max_distance_date, EXCLUDED.steps_goal)
        OR (EXCLUDED.yesterday_dtgraph IS NOT NULL AND (walkdata.yesterday_dtgraph, walkdata.yesterday_stepcount, walkdata.yesterday_distance)
           IS DISTINCT FROM (EXCLUDED.yesterday_dtgraph, EXCLUDED.yesterday_stepcount, EXCLUDED.yesterday_distance))`,
    [userid, body.dtgraph, body.stepcount, body.distance, body.ascend, body.max_steps, body.max_steps_date, body.max_distance, body.max_distance_date, body.steps_goal,
      y?.dtgraph ?? null, y?.stepcount ?? null, y?.distance ?? null, now],
  );
}
