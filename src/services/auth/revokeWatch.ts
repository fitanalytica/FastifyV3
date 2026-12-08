import type { FastifyInstance } from 'fastify';
import { errors } from '../../errors/AppError.js';
import { ErrorCode } from '../../errors/codes.js';
import { knownTokens } from './tokenUtils.js';

/**
 * The user removes a watch (`DELETE /devices/:downloadid`, docs/data/api.md section 1d): **its credential is revoked, nothing is deleted.** The watch's `usertokens` row is marked revoked, so its access and
 * refresh tokens stop working (a refresh gets 401; the access token's 5 minutes in the cache are cleared at once). Its `downloads` row stays: the activities it recorded point to it (`activities.downloadid`) and
 * must keep saying where they were recorded. Linking it again makes new tokens for the same device id and clears the mark (`loginDevice`). Only the user's own watch; a repeat is harmless. The phone's row says a
 * watch is paired only while some watch of the user still holds working tokens.
 */
export async function revokeWatch(app: FastifyInstance, userid: string, phoneDownloadid: string, downloadid: string): Promise<{ revoked: number }> {
  const w = app.pg.writer;
  const own = await w.query(`SELECT 1 FROM downloads WHERE downloadid = $1 AND userid = $2 AND device_type = 'watch'`, [downloadid, userid]);
  if (!own.rowCount) throw errors.NotFound('No such watch', ErrorCode.NOT_FOUND);
  const r = await w.query(`UPDATE usertokens SET revoked = TRUE WHERE userid = $1 AND downloadid = $2 RETURNING access_token`, [userid, downloadid]);
  for (const row of r.rows) knownTokens.delete(String(row.access_token).trim());
  await w.query(
    `UPDATE downloads SET is_watch_paired = EXISTS (
       SELECT 1 FROM usertokens t JOIN downloads d ON d.downloadid = t.downloadid
       WHERE t.userid = $2 AND d.device_type = 'watch' AND t.revoked = FALSE)
     WHERE downloadid = $1 AND userid = $2`,
    [phoneDownloadid, userid],
  );
  return { revoked: r.rowCount ?? 0 };
}
