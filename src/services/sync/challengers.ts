import type { FastifyInstance } from 'fastify';
import { ErrorCode } from '../../errors/codes.js';
import { isChallengersUp, type SectionResult, type SyncContext } from '../../types/index.js';
import { readChallengers as readBoard } from '../leaderboard/stepTotals.js';

// The `challengers` section (docs/data/sync.md section 4c): nothing is stored here (today's steps are the walk section's row); the answer is the seven people around the user, in `down.challengers`.
export async function applyChallengers(_app: FastifyInstance, _ctx: SyncContext, up: unknown): Promise<SectionResult> {
  if (!isChallengersUp(up)) return { ok: false, code: ErrorCode.BAD_REQUEST };
  return { ok: true };
}

export async function readChallengers(app: FastifyInstance, { userid }: SyncContext, up: unknown): Promise<{ down: unknown } | undefined> {
  if (!isChallengersUp(up) || up.day === undefined) return undefined;
  return { down: await readBoard(app, userid, up.day, up.steps ?? 0) };
}
