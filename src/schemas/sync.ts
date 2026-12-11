import { Type } from '@sinclair/typebox';
import { DeviceInfoSchema } from './auth.js';
import { CommitBodySchema } from './activities.js';
import { PutPostBodySchema } from './posts.js';
import { LocationBodySchema, ProfileBodySchema } from './profile.js';
import { StateQuerySchema } from './store.js';
import { WalkHistoryBodySchema, WalkTodayBodySchema } from './walk.js';

/**
 * POST /phone/v3/sync (docs/data/sync.md): the envelope only. The sections of `up` are checked **one by one inside the call** (so a bad section fails alone, in `results`, and does not refuse the others),
 * which is why `up` is a free map here. `have` (the versions the phone holds) is accepted now and used when the sections that read are built. **The sync call is for changes only**: what a new phone takes is `GET /restore` (docs/data/api.md section 16b).
 */
export const SyncBodySchema = Type.Object({
  up: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  have: Type.Optional(Type.Record(Type.String(), Type.String())),
});

/**
 * The `activities` section of `up` (docs/data/sync.md): `send` is the batch of docs/data/api.md section 2 (the compact items, 1 to 20; each is checked by the activity code, which answers per item) and `delete` the
 * ids of activities the user deleted (up to 20).
 */
export const ActivitiesUpSchema = Type.Object(
  { send: Type.Optional(Type.Array(Type.Unknown(), { minItems: 1, maxItems: 20 })), delete: Type.Optional(Type.Array(Type.String({ pattern: '^[0-9a-fA-F-]{36}$' }), { minItems: 1, maxItems: 20 })) },
  { additionalProperties: false },
);

const PostId = Type.String({ pattern: '^[0-9a-fA-F-]{36}$' });

/**
 * The `posts` section of `up` (docs/data/sync.md, api.md section 12): `put` the posts made or changed on the phone (each with the id the phone gave it, and the body of the old `PUT /posts/:postid`; 1 to 20) and `delete` the
 * ids of posts the user deleted (up to 20). Deletes are applied first, as the phone's loop always did. Each item is answered alone.
 */
export const PostsUpSchema = Type.Object(
  {
    put: Type.Optional(Type.Array(Type.Composite([Type.Object({ postid: PostId }), PutPostBodySchema]), { minItems: 1, maxItems: 20 })),
    delete: Type.Optional(Type.Array(PostId, { minItems: 1, maxItems: 20 })),
  },
  { additionalProperties: false },
);

/**
 * The `media` section of `up` (docs/data/sync.md, api.md section 6): `commit` the files the phone has uploaded to S3 (each with the id of its activity or post and the body of the old `POST /media/:activityid/commit`; 1 to 20) and `remove` files
 * (`{ activityid, value }`, up to 20). Removals are applied first, as the phone's loop always did. The presign stays its own call (the phone needs the address at once), and the bytes go to S3.
 */
export const MediaUpSchema = Type.Object(
  {
    commit: Type.Optional(Type.Array(Type.Composite([Type.Object({ activityid: PostId }), CommitBodySchema]), { minItems: 1, maxItems: 20 })),
    remove: Type.Optional(Type.Array(Type.Object({ activityid: PostId, value: Type.String({ pattern: '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$' }) }, { additionalProperties: false }), { minItems: 1, maxItems: 20 })),
  },
  { additionalProperties: false },
);

const ActivityId = Type.String({ pattern: '^[0-9a-fA-F-]{36}$' });

/**
 * The `inbox` section of `up` (docs/data/sync.md): `ack` are the watch activities the phone has stored (they leave the inbox; up to 100), and `pull` asks for the next ones waiting (up to 20,
 * oldest first), which come back in `down.inbox`. Acks are applied before the pull, so a pulled item is never one just acknowledged.
 */
export const InboxUpSchema = Type.Object({ ack: Type.Optional(Type.Array(ActivityId, { minItems: 1, maxItems: 100 })), pull: Type.Optional(Type.Boolean()) }, { additionalProperties: false });

/** The `state` section of `up` is a read: the versions of the catalogue and of the ad rules the phone holds, and its platform; each comes back whole in `down.state` only when it changed (docs/data/api.md section 15). */
export const StateUpSchema = StateQuerySchema;

/** The `profile` section of `up`: `put` the fields that changed (docs/data/api.md section 7), `visibility` (`hidden` true is private) and `location` (a fix from the phone's GPS) and `setupDone` (the journey is finished). */
export const ProfileUpSchema = Type.Object(
  {
    put: Type.Optional(ProfileBodySchema),
    visibility: Type.Optional(Type.Object({ hidden: Type.Boolean() }, { additionalProperties: false })),
    location: Type.Optional(LocationBodySchema),
    /** The user finished the first-run journey (the success screen): the server sets the stage if the profile is complete (docs/data/api.md section 7). */
    setupDone: Type.Optional(Type.Literal(true)),
  },
  { additionalProperties: false, minProperties: 1 },
);

const ProfileImageOp = Type.Union([
  Type.Object({ commit: Type.String({ pattern: '^[0-9a-fA-F-]{36}\\.(webp|jpg)$' }) }, { additionalProperties: false }),
  Type.Object({ reset: Type.Literal(true) }, { additionalProperties: false }),
]);

/**
 * The `profileImage` section of `up` (docs/data/sync.md, api.md section 7b): for `pic` (the profile picture) and `bg` (the cover), either `{ commit: <the file name the server gave> }` (the file is already in S3: it becomes the image) or
 * `{ reset: true }` (back to no image). They are the old `POST /profile/image/commit` and `DELETE /profile/image/:kind`; the presign stays its own call. Needs the profile to exist (`NOT_FOUND` until it does: the phone sends it again).
 */
export const ProfileImageUpSchema = Type.Object({ pic: Type.Optional(ProfileImageOp), bg: Type.Optional(ProfileImageOp) }, { additionalProperties: false, minProperties: 1 });

/** The `device` section of `up`: what changed about this phone (docs/data/api.md section 1d). */
export const DeviceUpSchema = DeviceInfoSchema;

/**
 * The `distanceRank` section of `up` (docs/data/sync.md section 4i): a read for Activity stats' Ranking card. `keys` is the label of the first day of the user's current week, month and year (the local date as UTC midnight, seconds):
 * the server adds up the user's distance from its `activities` table under them and ranks it. All time has no key.
 */
export const DistanceRankUpSchema = Type.Object(
  { keys: Type.Object({ Week: Type.Integer({ minimum: 0, maximum: 4_102_444_800 }), Month: Type.Integer({ minimum: 0, maximum: 4_102_444_800 }), Year: Type.Integer({ minimum: 0, maximum: 4_102_444_800 }) }, { additionalProperties: false }) },
  { additionalProperties: false },
);

/** The `walk` section of `up`: the two bodies of docs/data/api.md section 10, either or both. */
export const WalkUpSchema = Type.Object({ today: Type.Optional(WalkTodayBodySchema), history: Type.Optional(WalkHistoryBodySchema) }, { additionalProperties: false });

/** The `challengers` section of `up` is a read (docs/data/sync.md section 4c): the step challengers of today. `steps` is the user's total today, counted on the phone, and `day` the label of today (the local date as UTC midnight): the server ranks it among today's rows and answers with the seven people around it. */
export const ChallengersUpSchema = Type.Object(
  { steps: Type.Optional(Type.Integer({ minimum: 0, maximum: 1_000_000_000 })), day: Type.Optional(Type.Integer({ minimum: 0, maximum: 4_102_444_800 })) },
  { additionalProperties: false },
);

/** The `watchNames` section of `up` is a read (docs/data/sync.md section 4j): the install ids of the user's own watches the phone does not have a model name for yet. At most ten. */
export const WatchNamesUpSchema = Type.Object({ downloadids: Type.Array(Type.String({ pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' }), { minItems: 1, maxItems: 10 }) }, { additionalProperties: false });

/** The `streakLeaders` section of `up` is a read (docs/data/sync.md section 4d): the streak leaderboard window. The user's days come from the streak the phone sent (`days` is ignored). */
export const StreakLeadersUpSchema = Type.Object({ days: Type.Optional(Type.Integer({ minimum: 0, maximum: 100_000 })) }, { additionalProperties: false });

/** A UUID as text: checked by pattern, because a section is checked with `Value.Check`, which has no `uuid` format. */
const IdSchema = Type.String({ pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' });
const DayLogSchema = Type.Object(
  { s: Type.Integer({ minimum: 0, maximum: 1_000_000 }), r: Type.Optional(Type.Integer({ minimum: 0, maximum: 100_000 })), r_t: Type.Optional(Type.Integer({ minimum: 0, maximum: 100_000 })), p: Type.Optional(Type.Literal(true)), n: Type.Optional(Type.Literal(true)) },
  { additionalProperties: false },
);
/** One streak as `streak_logs` keeps it (docs/data/sync.md section 4g). `daily_logs` is a list of levels, each with its days in order from `start_date`: `s` steps, `r` minutes run, `r_t` the run's target, `p` a protection day, `n` a day with no step data (it counts for nothing). */
const StreakBodySchema = Type.Object(
  {
    streak_id: IdSchema,
    level_id: IdSchema,
    start_date: Type.Integer({ minimum: 0, maximum: 4_102_444_800 }),
    end_date: Type.Optional(Type.Integer({ minimum: 0, maximum: 4_102_444_800 })),
    goal: Type.Integer({ minimum: 1000, maximum: 100_000 }),
    status: Type.Union([Type.Literal('in_progress'), Type.Literal('completed'), Type.Literal('failed')]),
    daily_logs: Type.Array(Type.Object({ level_id: IdSchema, logs: Type.Array(DayLogSchema, { maxItems: 4000 }) }, { additionalProperties: false }), { maxItems: 20 }),
  },
  { additionalProperties: false },
);
/** The `streak` section of `up`: the streaks that changed (the running one, and one that has just ended). `duration` and `protection_used` are not sent: the server works them out from the days. */
export const StreakUpSchema = Type.Object({ streaks: Type.Array(StreakBodySchema, { minItems: 1, maxItems: 5 }) }, { additionalProperties: false });

const Day = { minimum: 0, maximum: 4_102_444_800 };
/** One decided week of a plan: `[the plan week it counted as, outcome, its seven days from Sunday]`. Outcome: `o` on track, `r` the week repeats, `b` back one, `p` paused. Days: `R`/`L` run and long run done, `r`/`l` missed, `.` rest, `-` outside the plan or paused. */
const PlanWeekSchema = Type.Tuple([Type.Integer({ minimum: 0, maximum: 400 }), Type.Union([Type.Literal('o'), Type.Literal('r'), Type.Literal('b'), Type.Literal('p')]), Type.String({ pattern: '^[RLrl.-]{7}$' })]);
/**
 * The `plan` section of `up` (docs/data/sync.md section 4h): the running plan as one row of `run_plans`. The answers, the builder's version and the length are written once; `weeks` come as `weeks_from` (the place of the first
 * of them) and are only appended; `ended_on` is set once; the run days, tuning and pause are replaced when `settings_at` is not older than the held one.
 */
export const PlanUpSchema = Type.Object(
  {
    plan: Type.Object(
      {
        plan_id: IdSchema,
        started_on: Type.Integer(Day),
        race_on: Type.Optional(Type.Integer(Day)),
        ended_on: Type.Optional(Type.Integer(Day)),
        longest_run: Type.Integer({ minimum: 0, maximum: 3 }),
        distance: Type.Integer({ minimum: 0, maximum: 3 }),
        gen: Type.Integer({ minimum: 1, maximum: 1000 }),
        total_weeks: Type.Integer({ minimum: 1, maximum: 400 }),
        run_days: Type.Integer({ minimum: 0, maximum: 127 }),
        long_day: Type.Integer({ minimum: 0, maximum: 6 }),
        pace_delta: Type.Integer({ minimum: -600, maximum: 600 }),
        volume_pm: Type.Integer({ minimum: 0, maximum: 100 }),
        tuned_from_week: Type.Optional(Type.Integer({ minimum: 0, maximum: 400 })),
        paused_until: Type.Optional(Type.Integer(Day)),
        settings_at: Type.Integer(Day),
        weeks_from: Type.Integer({ minimum: 0, maximum: 400 }),
        weeks: Type.Array(PlanWeekSchema, { maxItems: 400 }),
      },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);

/** The `streakConfig` section of `up` is a read (docs/data/sync.md section 4f): the version of the levels and notification texts the phone holds; the content comes back whole only when it changed. */
export const StreakConfigUpSchema = Type.Object({ version: Type.Optional(Type.String({ pattern: '^[0-9a-f]{12}$' })) }, { additionalProperties: false });

/** The `feedScrub` section of `up` (docs/data/sync.md section 4e): the ids of the posts and activities the phone keeps in its feed cache; the answer says which of them are no longer in the feed for this user. */
export const FeedScrubUpSchema = Type.Object(
  { ids: Type.Array(Type.String({ pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' }), { maxItems: 500 }) },
  { additionalProperties: false },
);

/**
 * The `rank` section of `up` (docs/data/sync.md section 4b): it asks for the user's place on the step leaderboards (Day, Week, Month, Year, All time: the current one of each). `steps` are the user's own totals for
 * those periods, counted on the phone, and `keys` the label of each period's first day (the local date as UTC midnight, seconds; all time has none): the server stores the totals under them and ranks them.
 */
export const RankUpSchema = Type.Object(
  { steps: Type.Optional(Type.Object({ Day: Type.Integer({ minimum: 0, maximum: 1_000_000_000 }), Week: Type.Integer({ minimum: 0, maximum: 1_000_000_000 }), Month: Type.Integer({ minimum: 0, maximum: 1_000_000_000 }), Year: Type.Integer({ minimum: 0, maximum: 1_000_000_000 }), 'All time': Type.Integer({ minimum: 0, maximum: 1_000_000_000 }) }, { additionalProperties: false })),
    keys: Type.Optional(Type.Object({ Day: Type.Integer({ minimum: 0, maximum: 4_102_444_800 }), Week: Type.Integer({ minimum: 0, maximum: 4_102_444_800 }), Month: Type.Integer({ minimum: 0, maximum: 4_102_444_800 }), Year: Type.Integer({ minimum: 0, maximum: 4_102_444_800 }) }, { additionalProperties: false })),
    /** Keep the week, month, year and all time totals (the phone sets it on the foreground, the background and the start, not on every call). */
    store: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);
