import type { FastifyInstance } from 'fastify';
import { errors } from '../../errors/AppError.js';
import { ErrorCode } from '../../errors/codes.js';
import { SETUP_DONE } from './stages.js';

// docs/data/api.md section 7. The user finished the first-run journey (the success screen): `userlogin.stage` becomes `SETUP_DONE`. It is **refused** unless the profile holds everything the journey asks for, so a phone cannot claim it with an
// empty profile. The list lives here: a field added to the journey later is required of the users who come after, and the ones already done are done. The stage only ever goes up to `SETUP_DONE`; a repeat changes nothing.
const REQUIRED = ['gender', 'dobglobal', 'height', 'weight'] as const;

export async function completeSetup(app: FastifyInstance, userid: string): Promise<{ stage: number }> {
  const w = app.pg.writer;
  const r = await w.query(`SELECT ${REQUIRED.join(', ')} FROM userinfo WHERE userid = $1`, [userid]);
  const row = r.rows[0] as Record<(typeof REQUIRED)[number], unknown> | undefined;
  if (!row || REQUIRED.some((k) => row[k] === null || row[k] === undefined)) throw errors.BadRequest('The profile is not complete', ErrorCode.SETUP_INCOMPLETE);
  await w.query('UPDATE userlogin SET stage = $2 WHERE userid = $1 AND stage IS DISTINCT FROM $2', [userid, SETUP_DONE]);
  return { stage: SETUP_DONE };
}
