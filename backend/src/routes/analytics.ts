import type { FastifyInstance } from 'fastify';
import { getServiceClient } from '../lib/supabase';
import { requireMerchant } from '../lib/auth';
import { isReportDays, loadReport } from '../lib/analytics';

/**
 * /api/v1/admin/analytics — the Analytics page's report for one period (`?days=7|30|91`, default 30):
 * what became of the chats, sales by day, top products, the payment and bargaining figures.
 * Everyone in the shop may read it; it carries no cost and no bank detail.
 */
export async function analyticsRoutes(app: FastifyInstance): Promise<void> {
  const db = getServiceClient();
  app.addHook('preHandler', requireMerchant);

  app.get('/api/v1/admin/analytics', async (req, reply) => {
    const raw = (req.query as { days?: string } | undefined)?.days;
    const days = raw === undefined ? 30 : Number(raw);
    if (!isReportDays(days)) return reply.code(400).send({ error: { code: 'BAD', message: 'days must be 7, 30 or 91' } });
    return reply.send(await loadReport(db, req.merchantCtx!.merchantId, days));
  });
}
