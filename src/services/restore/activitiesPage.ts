import type { FastifyInstance } from 'fastify';
import { restoreActivities } from '../activities/restore.js';

/** Rows in a restore page when the phone does not say, and the most it may ask for. */
export const RESTORE_PAGE = 200;
export const RESTORE_PAGE_MAX = 300;
/** A page is cut to fit this many characters of JSON (about 1.5 MB): a few big activities do not make a huge answer. */
export const RESTORE_MAX_CHARS = 1_500_000;

/**
 * A page of the user's activities in full, newest first, after the cursor `before` (the `next` of the page before), as JSON text that is **not parsed here** (the large arrays go through as the database made them).
 * Too big: it is asked for again with fewer, in proportion (a page of big activities is rare; at most twice).
 */
export async function restoreActivitiesPage(app: FastifyInstance, userid: string, o: { limit?: number; before?: string }): Promise<string> {
  let limit = o.limit ?? RESTORE_PAGE;
  let text = await restoreActivities(app, userid, { limit, before: o.before });
  for (let tries = 0; tries < 2 && text.length > RESTORE_MAX_CHARS && limit > 1; tries++) {
    limit = Math.max(1, Math.floor((limit * RESTORE_MAX_CHARS) / text.length));
    text = await restoreActivities(app, userid, { limit, before: o.before });
  }
  return text;
}
