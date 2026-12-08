import type { FastifyInstance } from 'fastify';
import { ErrorCode } from '../../errors/codes.js';
import { isWatchNamesUp, type SectionResult, type SyncContext } from '../../types/index.js';
import { deviceName } from '../device/deviceNames.js';

// The `watchNames` section (docs/data/sync.md section 4j): a read. The phone asks for the model names of its own watches it has no name for (a watch that was already signed in on its own tells the phone only its
// identifier), and the server answers from what the watch told it when it installed (`downloads.device_code`) and its table of names (`services/device/deviceNames.ts`). **Only the user's own watches**; a watch
// whose identifier the table does not know is left out of the answer (never a made-up name, never the family word).
export async function applyWatchNames(_app: FastifyInstance, _ctx: SyncContext, up: unknown): Promise<SectionResult> {
  return isWatchNamesUp(up) ? { ok: true } : { ok: false, code: ErrorCode.BAD_REQUEST };
}

export async function readWatchNames(app: FastifyInstance, { userid }: SyncContext, up: unknown): Promise<{ down: unknown } | undefined> {
  if (!isWatchNamesUp(up)) return undefined;
  const r = await app.pg.reader.query<{ downloadid: string; device_code: string | null }>(
    `SELECT downloadid, device_code FROM downloads WHERE userid = $1 AND device_type = 'watch' AND downloadid = ANY($2::uuid[])`,
    [userid, up.downloadids],
  );
  const names: Record<string, string> = {};
  for (const row of r.rows) {
    const name = deviceName(row.device_code);
    if (name) names[row.downloadid] = name;
  }
  return { down: { names } };
}
