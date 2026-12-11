import type { FastifyInstance } from 'fastify';
import { AppError } from '../../errors/AppError.js';
import { ErrorCode } from '../../errors/codes.js';
import { isMediaUp, type SectionResult, type SyncContext } from '../../types/index.js';
import { commitMedia } from '../media/commit.js';
import { removeMedia } from '../media/removeMedia.js';
import { codeOf } from './codeOf.js';

// The `media` section of the unified call (docs/data/sync.md, api.md section 6): `remove` goes first (as the phone's loop always did), then `commit`. The files themselves are already in S3 (or are removed from it here). Each item is answered
// alone, under the key `<activityid>/<value>` (an old row's file name is not unique across activities): `remove` gives `ok`, `NOT_FOUND` (the phone treats it as done) or a code; `commit` gives `{ media_v2 }`, the activity's whole list as the old route
// answered it, or the code that refused it (`BAD_MEDIA`, `MEDIA_LIMIT`, `NOT_FOUND`). `ok` is false only for `UNHANDLED` (ours; the phone sends it again).
export async function applyMedia(app: FastifyInstance, { userid }: SyncContext, up: unknown): Promise<SectionResult> {
  if (!isMediaUp(up)) return { ok: false, code: ErrorCode.BAD_REQUEST };
  const result: SectionResult = { ok: true };
  if (up.remove) {
    const removed: Record<string, string> = {};
    for (const { activityid, value } of up.remove) {
      const key = `${activityid}/${value}`;
      try {
        await removeMedia(app, userid, activityid, value);
        removed[key] = 'ok';
      } catch (e) {
        removed[key] = e instanceof AppError && e.statusCode === 404 ? ErrorCode.NOT_FOUND : codeOf(app, e);
        if (removed[key] === 'UNHANDLED') result.ok = false;
      }
    }
    result.remove = removed;
  }
  if (up.commit) {
    const committed: Record<string, unknown> = {};
    for (const { activityid, ...body } of up.commit) {
      const key = `${activityid}/${body.value}`;
      try {
        committed[key] = { media_v2: await commitMedia(app, userid, activityid, body) };
      } catch (e) {
        committed[key] = codeOf(app, e);
        if (committed[key] === 'UNHANDLED') result.ok = false;
      }
    }
    result.commit = committed;
  }
  return result;
}
