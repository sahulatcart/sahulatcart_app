import type { SupabaseClient } from '@supabase/supabase-js';
import { getSubscription, isUnpaid } from '../lib/billing';
import { serialize } from '../lib/keyed-queue';
import { logger } from '../lib/logger';

/**
 * The founders' switches for the website chat, kept in `platform_settings` under one key: a stop for every
 * shop at once, the shops it is open for, and whether the other shops are shown what they do not have.
 * No row, or a broken one, means closed, and shown to nobody.
 */
export interface WebsiteAccess { on: boolean; shops: string[]; announced: boolean; /** False until a founder has saved it once. */ saved: boolean }
const KEY = 'website_chat';

/** Throws when the database did not answer: that is not "closed". */
export async function websiteAccess(db: SupabaseClient): Promise<WebsiteAccess> {
  const { data, error } = await db.from('platform_settings').select('value').eq('key', KEY).maybeSingle();
  if (error) throw new Error(`website chat switch not read: ${error.message}`);
  const v = data?.value as { on?: unknown; shops?: unknown; announced?: unknown } | null | undefined;
  return { on: v?.on === true, shops: Array.isArray(v?.shops) ? v.shops.filter((x): x is string => typeof x === 'string') : [], announced: v?.announced === true, saved: !!data };
}

/** One change at a time: two shops opened in quick succession would otherwise each write a list without the other. */
export async function changeWebsiteAccess(db: SupabaseClient, by: string | null, change: (now: WebsiteAccess) => Partial<Omit<WebsiteAccess, 'saved'>>): Promise<void> {
  await serialize('website-access', async () => {
    const now = await websiteAccess(db);
    const value = { on: now.on, shops: now.shops, announced: now.announced, ...change(now) };
    const { error } = await db.from('platform_settings').upsert({ key: KEY, value, updated_at: new Date().toISOString(), updated_by: by }, { onConflict: 'key' });
    if (error) throw new Error(`website chat switch not saved: ${error.message}`);
    forgetShops();
  });
}

export const openFor = (a: WebsiteAccess, merchantId: string): boolean => a.on && a.shops.includes(merchantId);

/** What the shop sees of it in the portal: everything, the same places blurred with "Ask for Pro", or nothing at all. */
export type WebsiteView = 'open' | 'locked' | 'hidden';
export const viewFor = (a: WebsiteAccess, merchantId: string): WebsiteView => (openFor(a, merchantId) ? 'open' : a.announced ? 'locked' : 'hidden');

export interface Site { host: string; /** Shown to its visitors; null means the shop's own name. */ name: string | null; /** When a page there last loaded the chat box; null means never. */ seenAt: string | null }
export interface Shop { merchantId: string; name: string; sites: Site[] }

// The chat box asks on every page view and every few seconds while it is open, so the answer is kept for
// a moment. A route that changes either switch calls forgetShops(); a change made in the database takes 30 s.
const SHOP_TTL_MS = 30_000;
const shops = new Map<string, { until: number; shop: Shop | null }>();
const seen = new Map<string, number>(); // when last_seen_at of a website was last written
let changes = 0;
export const forgetShops = (): void => { changes += 1; shops.clear(); seen.clear(); };

/** "https://www.shop.pk/" and "shop.pk" are one website. Empty when it is no address at all. */
export function hostOf(site: string): string {
  try {
    return new URL(/^https?:\/\//i.test(site) ? site : `https://${site}`).host.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Our own test page (site/chat-test.html) works for every open shop, so a shop can be tried before its own site has the line. */
const TEST_PAGE_HOST = 'sahulatcart.com';

/** The website a request belongs to. Undefined: it may not use the chat. Null: our test page, which can also name one of the shop's websites to be tried. */
export function siteFor(shop: Shop, host: string, wanted: unknown): Site | null | undefined {
  if (host !== TEST_PAGE_HOST) return shop.sites.find((s) => s.host === host);
  return shop.sites.find((s) => s.host === wanted) ?? null;
}

export async function sitesOf(db: SupabaseClient, merchantId: string): Promise<Site[]> {
  const { data, error } = await db.from('website_sites').select('host, name, last_seen_at').eq('merchant_id', merchantId).order('created_at', { ascending: true });
  if (error) throw new Error(`websites not read: ${error.message}`);
  return (data as { host: string; name: string | null; last_seen_at: string | null }[]).map((r) => ({ host: r.host, name: r.name, seenAt: r.last_seen_at }));
}

/** Called on every page view, written at most every ten minutes. It only informs, so it never holds up or fails the page. */
export function markSeen(db: SupabaseClient, merchantId: string, host: string): void {
  if (host === TEST_PAGE_HOST || (seen.get(host) ?? 0) > Date.now() - 10 * 60_000) return;
  seen.set(host, Date.now());
  void db.from('website_sites').update({ last_seen_at: new Date().toISOString() }).eq('host', host).eq('merchant_id', merchantId)
    .then(({ error }) => { if (error) logger.warn({ err: error.message, merchantId }, 'website last_seen_at not saved'); });
}

/** Can the visitor of this chat read what is written to them? Not when the chat is off for the shop, or their website was taken off the list. */
export async function canRead(db: SupabaseClient, merchantId: string, site: string | null): Promise<boolean> {
  const shop = await openShop(db, merchantId);
  return !!shop && (site === null || shop.sites.some((s) => s.host === site));
}

/** The shop, or null when its website chat is off. Throws when the database did not answer: that is not "off". */
export async function openShop(db: SupabaseClient, id: string): Promise<Shop | null> {
  const kept = shops.get(id);
  if (kept && kept.until > Date.now()) return kept.shop;
  const before = changes;
  const access = await websiteAccess(db);
  const merchant = openFor(access, id) ? await db.from('merchants').select('business_name, status, settings').eq('id', id).maybeSingle() : { data: null, error: null };
  if (merchant.error) throw new Error(`website chat lookup failed: ${merchant.error.message}`);
  const m = merchant.data as { business_name: string | null; status: string; settings: { botEnabled?: boolean; websiteChat?: { enabled?: unknown } } | null } | null;
  const on = !!m && m.status !== 'suspended' && m.settings?.botEnabled !== false && m.settings?.websiteChat?.enabled === true && !isUnpaid(await getSubscription(db, id));
  const shop = on ? { merchantId: id, name: m.business_name ?? 'Shop', sites: await sitesOf(db, id) } : null;
  if (shops.size > 1000) shops.clear(); // ids come from outside: made-up ones must not fill the memory
  if (before === changes) shops.set(id, { until: Date.now() + SHOP_TTL_MS, shop }); // switched while we were reading: this answer may be the old one
  return shop;
}
