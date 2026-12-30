import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../config';
import { isManager, requireMerchant } from '../lib/auth';
import { getServiceClient } from '../lib/supabase';
import { normalizeWebsite } from '../lib/website';
import { forgetShops, hostOf, openFor, websiteAccess } from '../web-chat/access';

const MAX_SITES = 5;

/** The merchant's own switch for the website bot, and the addresses it may answer on. Reading it is part of GET /admin/settings. */
export async function websiteBotRoutes(app: FastifyInstance): Promise<void> {
  const db = getServiceClient();
  app.addHook('preHandler', requireMerchant);

  app.put('/api/v1/admin/website-bot', async (req, reply) => {
    const c = req.merchantCtx!;
    if (!isManager(c)) return reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Owner or manager only' } });
    if (!openFor(await websiteAccess(db), c.merchantId)) {
      return reply.code(403).send({ error: { code: 'website_bot_locked', message: `Contact ${loadConfig().PRODUCT_NAME} for website bot activation` } });
    }
    const b = (req.body ?? {}) as { enabled?: unknown; sites?: unknown };
    if (typeof b.enabled !== 'boolean' || !Array.isArray(b.sites) || b.sites.length > MAX_SITES) return reply.code(400).send({ error: { code: 'BAD', message: `enabled and up to ${MAX_SITES} website addresses are required` } });
    const links = b.sites.map(normalizeWebsite);
    if (links.some((l) => !l)) return reply.code(400).send({ error: { code: 'BAD', message: 'Enter the address of your website, for example shop.pk' } });
    const websiteChat = { enabled: b.enabled, sites: [...new Set((links as string[]).map(hostOf))] };

    const cur = await db.from('merchants').select('settings').eq('id', c.merchantId).single();
    if (cur.error) return reply.code(500).send({ error: { code: 'DB', message: 'could not read your settings, try again' } });
    const { error } = await db.from('merchants').update({ settings: { ...(cur.data.settings as object), websiteChat } }).eq('id', c.merchantId);
    if (error) return reply.code(500).send({ error: { code: 'DB', message: 'could not save, try again' } });
    forgetShops();
    return reply.send({ ok: true, websiteChat });
  });
}
