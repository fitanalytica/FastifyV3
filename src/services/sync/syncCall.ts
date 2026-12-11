import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { env } from '../../config/env.js';
import type { SyncBody, SyncContext, SyncReply } from '../../types/index.js';
import { runSync } from './runSync.js';
import { shouldLogSync, syncLogFields, type SectionTiming } from './syncLog.js';

/** The sync call, measured (docs/data/sync.md section 8): the same answer as `runSync`, and one log line when the request is slow or sampled. `bytesIn` is the size on the wire. Nothing is stored. */
export async function runSyncMeasured(app: FastifyInstance, ctx: SyncContext, body: SyncBody, log: FastifyBaseLogger, bytesIn?: number): Promise<SyncReply> {
  const began = performance.now();
  const sections: Record<string, SectionTiming> = {};
  const answer = await runSync(app, ctx, body, sections);
  const ms = Math.round(performance.now() - began);
  const config = env().syncLog;
  if (shouldLogSync(ms, config)) {
    log.info(
      syncLogFields(
        { ms, bytesIn, bytesOut: JSON.stringify(answer).length, sections, failed: Object.entries(answer.results).filter(([, r]) => !r.ok).map(([name]) => name), more: answer.more },
        config.slowMs,
      ),
      'sync',
    );
  }
  return answer;
}
