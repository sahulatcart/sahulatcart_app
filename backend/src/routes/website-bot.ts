import type { FastifyInstance } from 'fastify';
import type { SupabaseClient } from '@supabase/supabase-js';
import { WEBSITES_PER_SHOP } from '@app/shared';
import { loadConfig } from '../config';
import { isManager, requireMerchant } from '../lib/auth';
import { getSubscription, isUnpaid } from '../lib/billing';
import { notifyPlatform } from '../lib/notify';
import { getServiceClient } from '../lib/supabase';
import { normalizeWebsite } from '../lib/website';
import { forgetShops, hostOf, openFor, sitesOf, websiteAccess } from '../web-chat/access';

/** Pages on these belong to many sellers at once and cannot hold our line. */
const NOT_OWN_SITE = /(^|\.)(facebook\.com|fb\.com|instagram\.com|tiktok\.com|youtube\.com|wa\.me|daraz\.pk|sites\.google\.com)$/;

/** The merchant's own switch for the website bot, and the addresses it may answer on. */
export async function websiteBotRoutes(app: FastifyInstance): Promise<void> {
  const db = getServiceClient();
  app.addHook('preHandler', requireMerchant);

  app.get('/api/v1/admin/website-bot', async (req) => state(db, req.merchantCtx!.merchantId));

  app.put('/api/v1/admin/website-bot', async (req, reply) => {
    const c = req.merchantCtx!;
    const refuse = (status: number, code: string, message: string) => reply.code(status).send({ error: { code, message } });
    if (!isManager(c)) return refuse(403, 'FORBIDDEN', 'Owner or manager only');
    const now = await state(db, c.merchantId);
    if (!now.open) return refuse(403, 'website_bot_locked', now.plan === 'pro' ? `Contact ${loadConfig().PRODUCT_NAME} for website bot activation` : 'Upgrade to Pro to use the bot on your website');
    const b = (req.body ?? {}) as { enabled?: unknown; sites?: unknown };
    if (typeof b.enabled !== 'boolean' || !Array.isArray(b.sites) || b.sites.length > WEBSITES_PER_SHOP) return refuse(400, 'BAD', `enabled and up to ${WEBSITES_PER_SHOP} website addresses are required`);
    const links = b.sites.map(normalizeWebsite);
    if (links.some((l) => !l)) return refuse(400, 'BAD', 'Enter the address of your website, for example shop.pk');
    const hosts = [...new Set((links as string[]).map(hostOf))];
    if (hosts.some((h) => NOT_OWN_SITE.test(h))) return refuse(400, 'BAD', 'The bot needs your own website. A Facebook, Instagram, TikTok or Daraz page cannot have it.');

    const had = now.sites.map((s) => s.host);
    const added = hosts.filter((h) => !had.includes(h));
    const removed = had.filter((h) => !hosts.includes(h));
    if (added.length) {
      const { error } = await db.from('website_sites').insert(added.map((host) => ({ host, merchant_id: c.merchantId, last_seen_at: null })));
      if (error?.code === '23505') return refuse(409, 'website_in_use', `${added.join(', ')} is already used by another shop. If it is your website, contact ${loadConfig().PRODUCT_NAME}.`);
      if (error) return refuse(500, 'DB', 'could not save, try again');
    }
    if (removed.length && (await db.from('website_sites').delete().eq('merchant_id', c.merchantId).in('host', removed)).error) return refuse(500, 'DB', 'could not save, try again');
    if (b.enabled !== now.enabled) {
      const cur = await db.from('merchants').select('settings').eq('id', c.merchantId).single();
      if (cur.error) return refuse(500, 'DB', 'could not read your settings, try again');
      const { error } = await db.from('merchants').update({ settings: { ...(cur.data.settings as object), websiteChat: { enabled: b.enabled } } }).eq('id', c.merchantId);
      if (error) return refuse(500, 'DB', 'could not save, try again');
    }
    forgetShops();
    if (added.length) await notifyPlatform(db, { kind: 'website_added', merchantId: c.merchantId, title: `website bot added to ${added.join(', ')}`, body: `Check that ${added.join(', ')} is this shop's own website. To stop the bot there, turn the shop off in Access.`, data: { sites: added } });
    return reply.send(await state(db, c.merchantId));
  });
}

/** Everything the merchant's row in Settings shows. */
async function state(db: SupabaseClient, merchantId: string) {
  const [access, sub, sites, m] = await Promise.all([websiteAccess(db), getSubscription(db, merchantId), sitesOf(db, merchantId), db.from('merchants').select('plan, settings').eq('id', merchantId).single()]);
  if (m.error) throw new Error(`shop not read: ${m.error.message}`);
  return {
    shopId: merchantId,
    open: openFor(access, merchantId),
    plan: (sub?.plan ?? m.data.plan) as string,
    unpaid: isUnpaid(sub),
    enabled: (m.data.settings as { websiteChat?: { enabled?: unknown } } | null)?.websiteChat?.enabled === true,
    sites,
    maxSites: WEBSITES_PER_SHOP,
  };
}
