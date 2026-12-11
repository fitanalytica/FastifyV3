import type { FastifyInstance } from 'fastify';
import { deleteFolder } from '../media/s3Ops.js';

// docs/data/api.md section 12. The row stays as a marker (tosend = 0) so a late PUT of the same id is answered `deleted`; what it said and its media list are
// emptied, and every file under <postid>/ in S3 goes. A failed S3 delete leaves orphans for a clean-up job and never fails the delete.
/** How many posts' files are deleted from S3 at once. */
const S3_AT_ONCE = 5;

/**
 * Deletes the user's posts, **the rows in one statement** and then the files of each (a few at a time). Answers, for each id, `true` (deleted, or already deleted: a repeat is fine) or `false` (no such post, or another user's: the sync call
 * says `NOT_FOUND`, which the app treats as done). A failed S3 delete is logged and never fails the delete.
 */
export async function deletePosts(app: FastifyInstance, userid: string, ids: string[]): Promise<Map<string, boolean>> {
  const r = await app.pg.writer.query(
    `WITH done AS (
       UPDATE posts SET tosend = 0, content = '{}'::jsonb, media_v2 = '[]'::jsonb WHERE postid = ANY($1::uuid[]) AND userid = $2 AND tosend > 0 RETURNING postid)
     SELECT postid FROM posts WHERE postid = ANY($1::uuid[]) AND userid = $2`,
    [ids, userid],
  );
  const mine = new Set<string>(r.rows.map((x) => x.postid as string));
  const found = ids.filter((id) => mine.has(id));
  for (let i = 0; i < found.length; i += S3_AT_ONCE) {
    await Promise.all(found.slice(i, i + S3_AT_ONCE).map((postid) => deleteFolder(postid).catch((e) => app.log.error({ err: e, postid }, 'post files not deleted from S3 (orphans)'))));
  }
  return new Map(ids.map((id) => [id, mine.has(id)]));
}
