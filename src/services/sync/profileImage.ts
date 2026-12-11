import type { FastifyInstance } from 'fastify';
import { ErrorCode } from '../../errors/codes.js';
import { isProfileImageUp, type SectionResult, type SyncContext } from '../../types/index.js';
import { commitProfileImage, resetProfileImage } from '../media/profileImage.js';
import { codeOf } from './codeOf.js';

// The `profileImage` section of the unified call (docs/data/sync.md, api.md section 7b): for the picture (`pic`) and the cover (`bg`), in that order, `commit` (the file is in S3: it becomes the image; the old file goes) or `reset` (back to no
// image). The answer has, for each kind present, `{ value }` (the file name now set, or `null` after a reset) or the code that refused it (`BAD_MEDIA`; `NOT_FOUND` until the profile exists, which the phone treats as "try again"). Each kind is
// answered alone; `ok` is false only for `UNHANDLED` (ours: the phone sends it again).
export async function applyProfileImage(app: FastifyInstance, { userid }: SyncContext, up: unknown): Promise<SectionResult> {
  if (!isProfileImageUp(up)) return { ok: false, code: ErrorCode.BAD_REQUEST };
  const result: SectionResult = { ok: true };
  for (const kind of ['pic', 'bg'] as const) {
    const op = up[kind];
    if (!op) continue;
    try {
      if ('commit' in op) {
        result[kind] = { value: await commitProfileImage(app, userid, { kind, value: op.commit }) };
      } else {
        await resetProfileImage(app, userid, kind);
        result[kind] = { value: null };
      }
    } catch (e) {
      result[kind] = codeOf(app, e);
      if (result[kind] === 'UNHANDLED') result.ok = false;
    }
  }
  return result;
}
