import type { FastifyReply, FastifyRequest } from 'fastify';
import { getRestore, RESTORE_PARTS, type RestorePart } from '../../../services/restore/getRestore.js';
import { restoreActivitiesPage } from '../../../services/restore/activitiesPage.js';
import type { RestoreActivitiesQuery, RestoreSnapshotQuery } from '../../../types/index.js';

/** GET /phone/v3/restore[?parts=walk,streak]. Everything small a new phone takes to be where the user was, in one answer (docs/data/api.md section 16b). */
export const restoreV3 = async (req: FastifyRequest, reply: FastifyReply) => {
  reply.header('cache-control', 'no-store');
  const asked = (req.query as RestoreSnapshotQuery).parts?.split(',') as RestorePart[] | undefined;
  return reply.send(await getRestore(req.server, req.userid!, asked ?? RESTORE_PARTS));
};

/** GET /phone/v3/restore/activities?before=<cursor>&limit=200. A page of the user's activities in full, newest first, as JSON text (`{ activities, next, total }`). */
export const restoreActivitiesV3 = async (req: FastifyRequest, reply: FastifyReply) => {
  const { limit, before } = req.query as RestoreActivitiesQuery;
  reply.header('cache-control', 'no-store');
  return reply.type('application/json').send(await restoreActivitiesPage(req.server, req.userid!, { limit, before }));
};
