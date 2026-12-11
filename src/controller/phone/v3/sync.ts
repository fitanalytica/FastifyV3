import type { FastifyRequest } from 'fastify';
import { runSyncMeasured } from '../../../services/sync/syncCall.js';
import type { SyncBody } from '../../../types/index.js';

/** POST /phone/v3/sync { up?, have? }. One request for everything that changed, one answer with a result for each section (docs/data/sync.md). A slow or sampled request is timed in the log (never stored). */
export const syncV3 = (req: FastifyRequest) =>
  runSyncMeasured(req.server, { userid: req.userid!, auth: req.auth!, ip: req.ip }, req.body as SyncBody, req.log, Number(req.headers['content-length']) || undefined);
