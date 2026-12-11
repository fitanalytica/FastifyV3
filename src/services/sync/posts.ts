import type { FastifyInstance } from 'fastify';
import { ErrorCode } from '../../errors/codes.js';
import { isPostsUp, type SectionResult, type SyncContext } from '../../types/index.js';
import { deletePosts } from '../posts/deletePost.js';
import { putPosts } from '../posts/putPost.js';
import { codeOf } from './codeOf.js';

// The `posts` section of the unified call (docs/data/sync.md, api.md section 12): `delete` goes first (as the phone's loop always did), then `put`. The answer has `delete`: for each id `ok`, `NOT_FOUND` (the phone treats it
// as done) or a code, and `put`: for each id what the old route said (`{ status, media_v2 }`) or the code that refused it (`BAD_POST`, `NOT_FOUND` for an id that is another user's). A refused item does not stop the others.
// `ok` is false only when something went wrong that is ours (`UNHANDLED`), so the phone tries those again; a refusal is the post's own and asking again would not help.
export async function applyPosts(app: FastifyInstance, { userid }: SyncContext, up: unknown): Promise<SectionResult> {
  if (!isPostsUp(up)) return { ok: false, code: ErrorCode.BAD_REQUEST };
  const result: SectionResult = { ok: true };
  // Each side is one statement for the whole list, not a round trip for each post; a failure of the statement is the whole side's (the phone sends it again).
  if (up.delete) {
    try {
      const deleted = await deletePosts(app, userid, up.delete);
      result.delete = Object.fromEntries(up.delete.map((id) => [id, deleted.get(id) ? 'ok' : ErrorCode.NOT_FOUND]));
    } catch (e) {
      result.ok = false;
      result.delete = Object.fromEntries(up.delete.map((id) => [id, codeOf(app, e)]));
    }
  }
  if (up.put) {
    try {
      const made = await putPosts(app, userid, up.put.map(({ postid, ...body }) => ({ postid, body })));
      const put: Record<string, unknown> = {};
      for (const { postid } of up.put) {
        const m = made.get(postid);
        put[postid] = m instanceof Error ? codeOf(app, m) : m;
        if (put[postid] === 'UNHANDLED') result.ok = false;
      }
      result.put = put;
    } catch (e) {
      result.ok = false;
      result.code = codeOf(app, e);
      result.put = Object.fromEntries(up.put.map(({ postid }) => [postid, result.code]));
    }
  }
  return result;
}
