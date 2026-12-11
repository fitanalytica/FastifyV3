import type { FastifyInstance } from 'fastify';
import { ErrorCode } from '../../errors/codes.js';
import type { SectionResult, SyncBody, SyncContext, SyncReply } from '../../types/index.js';
import { applyActivities } from './activities.js';
import { codeOf } from './codeOf.js';
import type { SectionTiming } from './syncLog.js';
import { applyChallengers, readChallengers } from './challengers.js';
import { applyDistanceRank, readDistanceRank } from './distanceRank.js';
import { applyMedia } from './media.js';
import { applyPlan } from './plan.js';
import { applyPosts } from './posts.js';
import { applyStreak } from './streak.js';
import { applyStreakConfig, readStreakConfig } from './streakConfig.js';
import { applyFeedScrub, readFeedScrub } from './feedScrub.js';
import { applyStreakLeaders, readStreakLeaders } from './streakLeaders.js';
import { applyDevice } from './device.js';
import { applyInbox, readInbox } from './inbox.js';
import { applyProfile } from './profile.js';
import { applyProfileImage } from './profileImage.js';
import { applyRank, readRank } from './rank.js';
import { applyState, readState } from './state.js';
import { applyWalk } from './walk.js';
import { applyWatchNames, readWatchNames } from './watchNames.js';

// The unified sync call (docs/data/sync.md). The sections of `up`, each its own piece of work: a section fails alone and says so in `results`; the others are saved and answered.
// A section has `apply` (what the phone sent: checked and saved, answered in `results`) and, if it gives something back, `read` (put in `down`, after the apply of the same section; `more` asks the phone to send again at once).
// To add a section: one file here with those functions, and one line below.
type Apply = (app: FastifyInstance, ctx: SyncContext, up: unknown) => Promise<SectionResult>;
type Read = (app: FastifyInstance, ctx: SyncContext, up: unknown) => Promise<{ down: unknown; more?: boolean } | undefined>;
const SECTIONS: Record<string, { apply: Apply; read?: Read }> = {
  walk: { apply: applyWalk },
  activities: { apply: applyActivities },
  posts: { apply: applyPosts },
  media: { apply: applyMedia },
  inbox: { apply: applyInbox, read: readInbox },
  profile: { apply: applyProfile },
  profileImage: { apply: applyProfileImage },
  device: { apply: applyDevice },
  state: { apply: applyState, read: readState },
  rank: { apply: applyRank, read: readRank },
  distanceRank: { apply: applyDistanceRank, read: readDistanceRank },
  challengers: { apply: applyChallengers, read: readChallengers },
  streak: { apply: applyStreak },
  plan: { apply: applyPlan },
  streakConfig: { apply: applyStreakConfig, read: readStreakConfig },
  feedScrub: { apply: applyFeedScrub, read: readFeedScrub },
  streakLeaders: { apply: applyStreakLeaders, read: readStreakLeaders },
  watchNames: { apply: applyWatchNames, read: readWatchNames },
};

// The sections of one call run **side by side in two waves**: what only writes or reads its own data first, then what reads what the first wave wrote (a board reads the steps and the activities just saved; the media of a post and the
// picture of a profile need the post and the profile). Within a wave `WAVE_CONCURRENCY` at a time, so one call cannot take the database's connections. A section still fails alone, and the answer lists them in the order the phone sent them.
const WAVE_TWO = new Set(['profileImage', 'media', 'rank', 'distanceRank', 'challengers', 'streakConfig', 'feedScrub', 'streakLeaders', 'watchNames']);
export const WAVE_CONCURRENCY = 4;

interface Done {
  result: SectionResult;
  down?: unknown;
  more: boolean;
  timing?: SectionTiming;
}

/** One section: apply what the phone sent, then its read. Never throws. */
async function runSection(app: FastifyInstance, ctx: SyncContext, name: string, up: unknown): Promise<Done> {
  const section = Object.hasOwn(SECTIONS, name) ? SECTIONS[name] : undefined;
  if (!section) return { result: { ok: false, code: ErrorCode.UNKNOWN_SECTION }, more: false };
  const began = performance.now();
  let result: SectionResult;
  try {
    result = await section.apply(app, ctx, up);
  } catch (e) {
    return { result: { ok: false, code: codeOf(app, e) }, more: false, timing: { applyMs: Math.round(performance.now() - began) } };
  }
  const applied = performance.now();
  const timing: SectionTiming = { applyMs: Math.round(applied - began) };
  if (!section.read || !result.ok) return { result, more: false, timing };
  try {
    const read = await section.read(app, ctx, up);
    timing.readMs = Math.round(performance.now() - applied);
    return { result, ...(read ? { down: read.down } : {}), more: !!read?.more, timing };
  } catch (e) {
    return { result: { ok: false, code: codeOf(app, e) }, more: false, timing };
  }
}

/** Runs `items` through `work`, at most `limit` at a time; the answers come back in the order of `items`. */
async function limited<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await work(items[i]);
      }
    }),
  );
  return out;
}

/** `timings`: filled with what each section cost (`syncLog.ts`); the call works the same without it. */
export async function runSync(app: FastifyInstance, ctx: SyncContext, body: SyncBody, timings?: Record<string, SectionTiming>): Promise<SyncReply> {
  const entries = Object.entries(body.up ?? {});
  const done = new Map<string, Done>();
  for (const wave of [entries.filter(([name]) => !WAVE_TWO.has(name)), entries.filter(([name]) => WAVE_TWO.has(name))]) {
    const finished = await limited(wave, WAVE_CONCURRENCY, ([name, up]) => runSection(app, ctx, name, up));
    wave.forEach(([name], i) => done.set(name, finished[i]));
  }
  const results: Record<string, SectionResult> = {};
  const down: Record<string, unknown> = {};
  let more = false;
  for (const [name] of entries) {
    const d = done.get(name) as Done;
    results[name] = d.result;
    if ('down' in d) down[name] = d.down;
    more ||= d.more;
    if (timings && d.timing) timings[name] = d.timing;
  }
  return { results, down, more };
}
