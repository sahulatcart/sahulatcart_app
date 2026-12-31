import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { WEBSITE_PACK_MESSAGES, WEBSITES_PER_SHOP } from '@app/shared';
import { loadConfig, portalOrigin } from '../config';
import { forbid, isManager, requireMerchant } from '../lib/auth';
import { isReportDays, loadWebsiteReport } from '../lib/analytics';
import { getSubscription, isUnpaid } from '../lib/billing';
import { notifyPlatform } from '../lib/notify';
import { oneSaveAtATime } from '../lib/keyed-queue';
import { getServiceClient } from '../lib/supabase';
import { normalizeWebsite } from '../lib/website';
import { forgetShops, hostOf, openFor, sitesOf, viewFor, websiteAccess } from '../web-chat/access';
import { websiteMessages } from '../web-chat/messages';

/** An address with a name of its own in front: not "shop", "-shop.pk" or, from "www.pk", "pk". */
const HOST = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
/** Not a website but what websites are made of or end in: "com.pk", "myshopify.com". A shop's own part goes in front of these. */
const ONLY_THE_END = /^((com|net|org|edu|gov|web|biz|fam)\.[a-z]{2}|(google|myshopify|wordpress|wixsite|blogspot|weebly|squarespace)\.com)$/;
/** Pages on these belong to many people at once and cannot hold our line; the last is our own. */
const NOT_OWN_SITE = /(^|\.)((facebook|fb|instagram|tiktok|youtube|whatsapp|twitter|x|linkedin|pinterest|snapchat|threads|telegram)\.(com|net|org|me)|youtu\.be|wa\.me|t\.me|m\.me|markaz\.app|linktr\.ee|sites\.google\.com|(daraz|olx|amazon|aliexpress|alibaba|ebay|etsy)(\.[a-z]{2,3}){1,2}|sahulatcart\.com)$/;

const Name = z.object({ name: z.string().trim().max(80) });
const SoldOn = z.object({ ids: z.array(z.string().uuid()).min(1).max(5000), on: z.boolean() });

/** The merchant's own switch for the website bot, and the addresses it may answer on. */
export async function websiteBotRoutes(app: FastifyInstance): Promise<void> {
  const db = getServiceClient();
  app.addHook('preHandler', requireMerchant);

  app.get('/api/v1/admin/website-bot', async (req) => state(db, req.merchantCtx!.merchantId, isManager(req.merchantCtx!)));

  app.put('/api/v1/admin/website-bot', oneSaveAtATime(async (req: FastifyRequest, reply: FastifyReply) => {
    const c = req.merchantCtx!;
    const refuse = (status: number, code: string, message: string) => reply.code(status).send({ error: { code, message } });
    if (!isManager(c)) return refuse(403, 'FORBIDDEN', 'Owner or manager only');
    const now = await state(db, c.merchantId, true);
    if (now.view !== 'open') return refuse(403, 'website_bot_locked', now.plan === 'pro' ? `Contact ${loadConfig().PRODUCT_NAME} for website bot activation` : 'The website bot comes with Pro. Pro is coming soon');
    const b = (req.body ?? {}) as { enabled?: unknown; sites?: unknown; had?: unknown };
    if (typeof b.enabled !== 'boolean' || !Array.isArray(b.sites)) return refuse(400, 'BAD', 'enabled and the website addresses are required');
    const links = b.sites.map(normalizeWebsite);
    if (links.some((l) => !l)) return refuse(400, 'BAD', 'Enter the address of your website, for example shop.pk');
    const wanted = [...new Set((links as string[]).map(hostOf))];

    // Only what was changed on the page: one left open since yesterday must not undo what was added or removed elsewhere since.
    const have = now.sites.map((s) => s.host);
    const had = Array.isArray(b.had) ? b.had : have;
    const added = wanted.filter((h) => !had.includes(h) && !have.includes(h));
    const removed = have.filter((h) => had.includes(h) && !wanted.includes(h));
    if (have.length - removed.length + added.length > WEBSITES_PER_SHOP) return refuse(400, 'BAD', `A shop can have ${WEBSITES_PER_SHOP} websites`);
    if (added.some((h) => NOT_OWN_SITE.test(h) || h === hostOf(portalOrigin()))) return refuse(400, 'BAD', 'The bot needs your own website. A Facebook, Instagram, TikTok or Daraz page cannot have it.');
    if (added.some((h) => !HOST.test(h) || ONLY_THE_END.test(h))) return refuse(400, 'BAD', 'Enter the address of your website, for example shop.pk');
    if (added.length) {
      const { error } = await db.from('website_sites').insert(added.map((host) => ({ host, merchant_id: c.merchantId, name: null, last_seen_at: null })));
      if (error?.code === '23505') return refuse(409, 'website_in_use', `${added.join(', ')} is already used by another shop. If it is your website, contact ${loadConfig().PRODUCT_NAME}.`);
      if (error) return refuse(500, 'DB', 'could not save, try again');
    }
    if (removed.length) {
      if ((await db.from('website_sites').delete().eq('merchant_id', c.merchantId).in('host', removed)).error) return refuse(500, 'DB', 'could not save, try again');
      await forgetHosts(db, c.merchantId, have.filter((h) => !removed.includes(h)));
    }
    if (b.enabled !== now.enabled) {
      const cur = await db.from('merchants').select('settings').eq('id', c.merchantId).single();
      if (cur.error) return refuse(500, 'DB', 'could not read your settings, try again');
      const { error } = await db.from('merchants').update({ settings: { ...(cur.data.settings as object), websiteChat: { enabled: b.enabled } } }).eq('id', c.merchantId);
      if (error) return refuse(500, 'DB', 'could not save, try again');
    }
    forgetShops();
    if (added.length) await notifyPlatform(db, { kind: 'website_added', merchantId: c.merchantId, title: `website bot added to ${added.join(', ')}`, body: `Check that ${added.join(', ')} is this shop's own website. To stop the bot there, turn the shop off in Access.`, data: { sites: added } });
    return reply.send(await state(db, c.merchantId, true));
  }));

  /** The Website page: `?days=7|30|91`, as for Analytics. Everyone in the shop may read it. */
  app.get('/api/v1/admin/website-bot/report', async (req, reply) => {
    const mid = req.merchantCtx!.merchantId;
    const raw = (req.query as { days?: string } | undefined)?.days;
    const days = raw === undefined ? 30 : Number(raw);
    if (!isReportDays(days)) return reply.code(400).send({ error: { code: 'BAD', message: 'days must be 7, 30 or 91' } });
    if (!openFor(await websiteAccess(db), mid)) return reply.code(403).send({ error: { code: 'website_bot_locked', message: 'The website bot is not open for your shop' } });
    const [hosts, messages] = await Promise.all([sitesOf(db, mid), websiteMessages(db, mid)]);
    return { ...(await loadWebsiteReport(db, mid, days, hosts.map((s) => s.host))), messages };
  });

  /** Buy extra messages: an invoice, paid by bank transfer and confirmed by a founder like the plan's. Nothing is added before that. */
  app.post('/api/v1/admin/website-bot/messages', async (req, reply) => {
    const c = req.merchantCtx!;
    if (!isManager(c)) return forbid(reply);
    const [access, sub] = await Promise.all([websiteAccess(db), getSubscription(db, c.merchantId)]);
    if (openFor(access, c.merchantId) && !sub) return reply.code(409).send({ error: { code: 'no_plan', message: 'Your shop has no plan yet. Please contact us' } });
    if (!openFor(access, c.merchantId) || !sub) return reply.code(403).send({ error: { code: 'website_bot_locked', message: 'The website bot is not open for your shop' } });
    if (isUnpaid(sub)) return reply.code(409).send({ error: { code: 'unpaid', message: 'Pay the invoice of your plan first' } });
    const at = new Date().toISOString();
    const { error } = await db.from('invoices').insert({ merchant_id: c.merchantId, subscription_id: sub.id, plan: sub.plan, period_start: at, period_end: at, amount_paisa: loadConfig().WEBSITE_PACK_PRICE_PAISA, website_messages: WEBSITE_PACK_MESSAGES, status: 'due' });
    if (error && error.code !== '23505') return reply.code(500).send({ error: { code: 'DB', message: 'could not save, try again' } }); // 23505: one is already waiting to be paid
    return reply.send({ ok: true });
  });

  /** What visitors of one website see as the shop's name. Empty: the shop's own name again. */
  app.patch('/api/v1/admin/website-bot/sites/:host', async (req, reply) => {
    const c = req.merchantCtx!;
    if (!isManager(c)) return forbid(reply);
    const b = Name.safeParse(req.body);
    if (!b.success || b.data.name.length === 1) return reply.code(400).send({ error: { code: 'BAD', message: 'The name must be 2 to 80 letters' } });
    const { data, error } = await db.from('website_sites').update({ name: b.data.name || null }).eq('merchant_id', c.merchantId).eq('host', (req.params as { host: string }).host).select('host').maybeSingle();
    if (error) return reply.code(500).send({ error: { code: 'DB', message: 'could not save, try again' } });
    if (!data) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'this website is not on your list' } });
    forgetShops();
    return reply.send(await state(db, c.merchantId, true));
  });

  /** Only the products kept off some website; any other is sold on all of them. Apart from GET /admin/products, which every shop needs. */
  app.get('/api/v1/admin/website-bot/products', async (req) => {
    const { data, error } = await db.from('products').select('id, sites').eq('merchant_id', req.merchantCtx!.merchantId).not('sites', 'is', null).order('created_at');
    if (error) throw new Error(`products of the websites not read: ${error.message}`);
    return { soldOn: Object.fromEntries((data as { id: string; sites: string[] | null }[]).filter((p) => p.sites).map((p) => [p.id, p.sites])) };
  });

  /** Sell these products on one website, or stop. A product ticked for every website is stored as null, so it is also sold on one added later. */
  app.put('/api/v1/admin/website-bot/sites/:host/products', async (req, reply) => {
    const c = req.merchantCtx!;
    if (!isManager(c)) return forbid(reply);
    const { host } = req.params as { host: string };
    const b = SoldOn.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: { code: 'BAD', message: 'ids and on are required' } });
    const hosts = (await sitesOf(db, c.merchantId)).map((s) => s.host);
    if (!hosts.includes(host)) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'this website is not on your list' } });
    for (let i = 0; i < b.data.ids.length; i += 100) { // the ids travel in the address of the request to the database, which has a length limit
      const { data, error } = await db.from('products').select('id, sites').eq('merchant_id', c.merchantId).in('id', b.data.ids.slice(i, i + 100));
      if (error) return reply.code(500).send({ error: { code: 'DB', message: 'could not save, try again' } });
      const groups = new Map<string, { sites: string[] | null; ids: string[] }>();
      for (const p of data as { id: string; sites: string[] | null }[]) {
        const next = hosts.filter((h) => (h === host ? b.data.on : (p.sites ?? hosts).includes(h)));
        const sites = next.length === hosts.length ? null : next;
        const g = groups.get(JSON.stringify(sites)) ?? { sites, ids: [] };
        g.ids.push(p.id);
        groups.set(JSON.stringify(sites), g);
      }
      for (const g of groups.values()) {
        if ((await db.from('products').update({ sites: g.sites }).eq('merchant_id', c.merchantId).in('id', g.ids)).error) return reply.code(500).send({ error: { code: 'DB', message: 'could not save all of them, try again' } });
      }
    }
    return reply.send({ ok: true });
  });
}

/** The products that are kept off some website, with where each is sold. */
async function limited(db: SupabaseClient, merchantId: string): Promise<{ id: string; sites: string[]; is_active: boolean }[]> {
  const { data, error } = await db.from('products').select('id, sites, is_active').eq('merchant_id', merchantId).not('sites', 'is', null).order('created_at');
  if (error) throw new Error(`products of the websites not read: ${error.message}`);
  return (data as { id: string; sites: string[] | null; is_active: boolean }[]).flatMap((p) => (p.sites ? [{ ...p, sites: p.sites }] : []));
}

/** After a website was taken off the list: a product sold on every one that is left is sold everywhere again, also on one added later. */
async function forgetHosts(db: SupabaseClient, merchantId: string, left: string[]): Promise<void> {
  const groups = new Map<string, { sites: string[] | null; ids: string[] }>();
  for (const p of await limited(db, merchantId)) {
    const on = left.filter((h) => p.sites.includes(h));
    const sites = on.length === left.length ? null : on;
    const g = groups.get(JSON.stringify(sites)) ?? { sites, ids: [] };
    g.ids.push(p.id);
    groups.set(JSON.stringify(sites), g);
  }
  for (const g of groups.values()) for (let i = 0; i < g.ids.length; i += 100) {
    const { error } = await db.from('products').update({ sites: g.sites }).eq('merchant_id', merchantId).in('id', g.ids.slice(i, i + 100));
    if (error) throw new Error(`products of a removed website not saved: ${error.message}`);
  }
}

/** Everything the merchant's row in Settings shows. */
async function state(db: SupabaseClient, merchantId: string, canEdit: boolean) {
  const [active, off] = await Promise.all([
    db.from('products').select('id', { count: 'exact', head: true }).eq('merchant_id', merchantId).eq('is_active', true),
    limited(db, merchantId),
  ]);
  if (active.error) throw new Error(`products not read: ${active.error.message}`);
  const products = active.count ?? 0;
  const sells = (host: string) => products - off.filter((p) => p.is_active && !p.sites.includes(host)).length;
  const [access, sub, sites, messages, m] = await Promise.all([websiteAccess(db), getSubscription(db, merchantId), sitesOf(db, merchantId), websiteMessages(db, merchantId), db.from('merchants').select('business_name, plan, settings').eq('id', merchantId).single()]);
  if (m.error) throw new Error(`shop not read: ${m.error.message}`);
  const settings = (m.data.settings ?? {}) as { websiteChat?: { enabled?: unknown }; websiteAdvanceAbove?: number | null };
  return {
    shopId: merchantId,
    name: m.data.business_name as string,
    view: viewFor(access, merchantId),
    plan: (sub?.plan ?? m.data.plan) as string,
    unpaid: isUnpaid(sub),
    enabled: settings.websiteChat?.enabled === true,
    /** Website orders above this total (paisa) are paid in advance; null: the customer chooses. Saved with the other settings. */
    advanceAbove: settings.websiteAdvanceAbove ?? null,
    sites: sites.map((s) => ({ ...s, sells: sells(s.host) })),
    products,
    canEdit,
    /** They asked for Pro, and the founders have not answered yet. */
    asked: sub?.requested_plan === 'pro',
    messages,
    maxSites: WEBSITES_PER_SHOP,
  };
}
