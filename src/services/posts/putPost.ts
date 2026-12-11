import type { FastifyInstance } from 'fastify';
import { errors } from '../../errors/AppError.js';
import { ErrorCode } from '../../errors/codes.js';
import type { PostContent, PutPostBody } from '../../types/index.js';

// docs/data/api.md section 12. A post is made on the phone with an id of its own, so a repeat of the same PUT (the answer was lost) changes nothing but what
// it says. The photos and videos come after, through the media routes (the post id is used like an activity id there).

const TEMPLATE_NEEDS: Record<NonNullable<PostContent['template']>, (keyof PostContent)[]> = {
  steps: ['steps'],
  distance: ['distance'],
  steps_distance: ['steps', 'distance'],
};

/** The rules the schema cannot say: a template carries the numbers it shows, and a post has something to show (media coming, a title or a description). */
export function checkPost(body: PutPostBody): void {
  const { content } = body;
  for (const key of content.template ? TEMPLATE_NEEDS[content.template] : []) {
    if (content[key] === undefined) throw errors.BadRequest(`The ${content.template} template needs ${key}`, ErrorCode.BAD_POST);
  }
  const text = Boolean(content.title?.trim() || content.description?.trim());
  if (!text && !(body.media && body.media > 0)) throw errors.BadRequest('A post needs photos or videos, a title or a description', ErrorCode.BAD_POST);
}

/** One statement for the whole list: the posts are made or their words changed (a post that was deleted keeps its marker and is not brought back; another user's id changes nothing and gets no row). */
const UPSERT = `
  INSERT INTO posts (postid, userid, posted_at, content)
  SELECT t.postid, $2::uuid, t.posted_at, t.content::jsonb FROM unnest($1::uuid[], $3::int[], $4::text[]) AS t(postid, posted_at, content)
  ON CONFLICT (postid) DO UPDATE SET content = CASE WHEN posts.tosend > 0 THEN EXCLUDED.content ELSE posts.content END
   WHERE posts.userid = $2
  RETURNING postid, tosend, media_v2, (xmax = 0) AS inserted`;

export type PutPostResult = { status: 'created' | 'exists' | 'deleted'; media_v2: unknown[] };

/**
 * Makes the posts or changes what they say (their time and their media are not changed here), **in one statement** whatever the number. Each post is answered alone: the result, or the error that refused it (`BAD_POST` for one that
 * has nothing to show, 404 for an id that is another user's). A post that was deleted answers `deleted`. The same id twice in one list is made once (the last says what it says).
 */
export async function putPosts(app: FastifyInstance, userid: string, items: { postid: string; body: PutPostBody }[]): Promise<Map<string, PutPostResult | Error>> {
  const out = new Map<string, PutPostResult | Error>();
  const valid = new Map<string, PutPostBody>();
  for (const { postid, body } of items) {
    try {
      checkPost(body);
      valid.set(postid, body);
    } catch (e) {
      out.set(postid, e as Error);
    }
  }
  if (valid.size === 0) return out;
  const ids = [...valid.keys()];
  const r = await app.pg.writer.query(UPSERT, [ids, userid, ids.map((id) => (valid.get(id) as PutPostBody).posted_at), ids.map((id) => JSON.stringify((valid.get(id) as PutPostBody).content))]);
  const rows = new Map<string, { tosend: number; media_v2: unknown[]; inserted: boolean }>(r.rows.map((x) => [x.postid as string, x]));
  for (const id of ids) {
    const row = rows.get(id);
    out.set(id, row ? { status: row.tosend === 0 ? 'deleted' : row.inserted ? 'created' : 'exists', media_v2: row.media_v2 } : errors.NotFound('No such post', ErrorCode.NOT_FOUND));
  }
  return out;
}
