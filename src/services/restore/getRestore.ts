import type { FastifyInstance } from 'fastify';
import { AppError } from '../../errors/AppError.js';
import { deviceName } from '../device/deviceNames.js';
import { readPlanRestore } from '../plan/runPlan.js';
import { getProfile } from '../profile/getProfile.js';
import { SETUP_DONE } from '../profile/stages.js';
import { accountToken } from '../store/accountToken.js';
import { getEntitlement } from '../store/getEntitlement.js';
import { getGrants } from '../store/getGrants.js';
import { readStreakRestore } from '../streak/readStreaks.js';
import { readWalk } from '../walk/readWalk.js';

// docs/data/api.md section 16b. What a new phone, or a new sign-in, takes to be where the user was: **everything small, in one answer** (the activities come page by page, `GET /restore/activities`). The sync call is for changes only.
/** The shape of this answer: a phone that does not know the number asks the user to update the app. */
export const RESTORE_VERSION = 1;
/** The daily step goal of a user with no running streak: the goal is the streak's, and a user without one starts from this. */
export const DEFAULT_STEP_GOAL = 5000;

export interface RestoredDevice {
  downloadid: string;
  type: 'phone' | 'watch';
  platform: string | null;
  /** The model's name ("iPhone 15 Pro", "Apple Watch Ultra 2") when the server knows it. */
  name: string | null;
  /** Epoch seconds. */
  installedAt: number | null;
  lastAccess: number | null;
  /** Whether it still has a sign-in (a removed watch has none). */
  signedIn: boolean;
}

/** The parts of the snapshot, as `?parts=` names them (none asked for: all of them). The version and the stage always come. */
export const RESTORE_PARTS = ['profile', 'walk', 'streak', 'plan', 'devices', 'subscription'] as const;
export type RestorePart = (typeof RESTORE_PARTS)[number];

/** The user's installs, phones and watches, newest first. */
async function readDevices(app: FastifyInstance, userid: string): Promise<RestoredDevice[]> {
  const r = await app.pg.reader.query(
    `SELECT d.downloadid, d.device_type::text AS device_type, d.platform, d.device_code, d.device_model, d.ddate, d.last_access_date,
            EXISTS (SELECT 1 FROM usertokens t WHERE t.downloadid = d.downloadid AND t.userid = d.userid) AS signed_in
       FROM downloads d WHERE d.userid = $1 ORDER BY d.ddate DESC NULLS LAST LIMIT 50`,
    [userid],
  );
  return r.rows.map((d) => ({
    downloadid: d.downloadid,
    type: d.device_type === 'watch' ? 'watch' : 'phone',
    platform: d.platform ?? null,
    name: deviceName(d.device_code) ?? d.device_model ?? null,
    installedAt: d.ddate === null ? null : Number(d.ddate),
    lastAccess: d.last_access_date === null ? null : Number(d.last_access_date),
    signedIn: Boolean(d.signed_in),
  }));
}

/**
 * The snapshot. **A user whose first-run journey is not finished (`stage` is not `SETUP_DONE`) gets only the profile** (what the setup screens start with) and the stage: there is nothing of theirs to restore yet. For the others:
 * the profile and account, the step history (the whole `walkdata` row), the streak (the one to carry on, the earlier ones, the protection days earned), the running plan, the installs, the subscription (what the user has and the
 * invite codes of the packs they bought, the protection days they bought, the account token), and the daily step goal (the running streak's, else `DEFAULT_STEP_GOAL`; it comes with the streak). `parts` asks for some only (the phone's app start takes just the step history).
 */
export async function getRestore(app: FastifyInstance, userid: string, parts: readonly RestorePart[] = RESTORE_PARTS): Promise<Record<string, unknown>> {
  const want = (p: RestorePart) => parts.includes(p);
  // From the writer: the stage and the profile may just have been saved (the setup's last step), and the reader can lag.
  const s = await app.pg.writer.query<{ stage: number | null }>('SELECT stage FROM userlogin WHERE userid = $1', [userid]);
  const stage = s.rows[0]?.stage ?? 0;
  let profile: Record<string, unknown> = {};
  // A user who is not finished always gets the profile (the setup starts from it): it is what they have.
  if (want('profile') || stage !== SETUP_DONE) {
    try {
      profile = JSON.parse(await getProfile(app, userid)) as Record<string, unknown>; // { profile, account }
    } catch (e) {
      if (!(e instanceof AppError && e.statusCode === 404)) throw e; // a login from before the profile was made at sign-in: no profile yet
    }
  }
  if (stage !== SETUP_DONE) return { version: RESTORE_VERSION, stage, ...profile };
  // The step goal is the running streak's, so the streak is read when either is asked for.
  const needStreak = want('streak');
  const [walk, streak, plan, devices, subscription] = await Promise.all([
    want('walk') ? readWalk(app, userid) : undefined,
    needStreak ? readStreakRestore(app, userid) : undefined,
    want('plan') ? readPlanRestore(app, userid) : undefined,
    want('devices') ? readDevices(app, userid) : undefined,
    want('subscription') ? Promise.all([getEntitlement(app, userid), getGrants(app, userid), accountToken(app, userid)]) : undefined,
  ]);
  return {
    version: RESTORE_VERSION,
    stage,
    ...profile,
    ...(streak ? { stepGoal: streak.current?.status === 'in_progress' ? streak.current.goal : DEFAULT_STEP_GOAL } : {}),
    ...(want('walk') ? { walk } : {}),
    ...(streak ? { streak } : {}),
    ...(plan ? { plan } : {}),
    ...(devices ? { devices } : {}),
    ...(subscription ? { subscription: { entitlement: subscription[0], protection: { grants: subscription[1] }, accountToken: subscription[2] } } : {}),
  };
}
