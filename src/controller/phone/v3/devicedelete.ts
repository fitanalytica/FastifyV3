import type { FastifyRequest } from 'fastify';
import { revokeWatch } from '../../../services/auth/revokeWatch.js';

/** DELETE /phone/v3/devices/:downloadid. The user removes a watch: its credential is revoked, nothing is deleted (docs/data/api.md section 1d). */
export const deviceDeleteV3 = (req: FastifyRequest): Promise<{ revoked: number }> =>
  revokeWatch(req.server, req.userid!, req.auth!.downloadid, (req.params as { downloadid: string }).downloadid);
