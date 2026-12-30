import type { SupabaseClient } from '@supabase/supabase-js';
import { serialize } from '../lib/keyed-queue';

/**
 * The founders' switch for the website chat, kept in `platform_settings` under one key: a switch for
 * every shop at once, and the shops it is open for. No row, or a broken one, means closed.
 */
export interface WebsiteAccess { on: boolean; shops: string[]; /** False until a founder has saved it once. */ saved: boolean }
const KEY = 'website_chat';

/** Throws when the database did not answer: that is not "closed". */
export async function websiteAccess(db: SupabaseClient): Promise<WebsiteAccess> {
  const { data, error } = await db.from('platform_settings').select('value').eq('key', KEY).maybeSingle();
  if (error) throw new Error(`website chat switch not read: ${error.message}`);
  const v = data?.value as { on?: unknown; shops?: unknown } | null | undefined;
  return { on: v?.on === true, shops: Array.isArray(v?.shops) ? v.shops.filter((x): x is string => typeof x === 'string') : [], saved: !!data };
}

/** One change at a time: two shops opened in quick succession would otherwise each write a list without the other. */
export async function changeWebsiteAccess(db: SupabaseClient, by: string | null, change: (now: WebsiteAccess) => { on: boolean; shops: string[] }): Promise<void> {
  await serialize('website-access', async () => {
    const value = change(await websiteAccess(db));
    const { error } = await db.from('platform_settings').upsert({ key: KEY, value, updated_at: new Date().toISOString(), updated_by: by }, { onConflict: 'key' });
    if (error) throw new Error(`website chat switch not saved: ${error.message}`);
    forgetShops();
  });
}

export const openFor = (a: WebsiteAccess, merchantId: string): boolean => a.on && a.shops.includes(merchantId);

export interface Shop { merchantId: string; name: string; sites: string[] }

// The chat box asks on every page view and every few seconds while it is open, so the answer is kept for
// a moment. A route that changes either switch calls forgetShops(); a change made in the database takes 30 s.
const SHOP_TTL_MS = 30_000;
const shops = new Map<string, { until: number; shop: Shop | null }>();
export const forgetShops = (): void => shops.clear();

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

/** The shop, or null when its website chat is off. Throws when the database did not answer: that is not "off". */
export async function openShop(db: SupabaseClient, id: string): Promise<Shop | null> {
  const kept = shops.get(id);
  if (kept && kept.until > Date.now()) return kept.shop;
  const access = await websiteAccess(db);
  const merchant = openFor(access, id) ? await db.from('merchants').select('business_name, status, settings').eq('id', id).maybeSingle() : { data: null, error: null };
  if (merchant.error) throw new Error(`website chat lookup failed: ${merchant.error.message}`);
  const m = merchant.data as { business_name: string | null; status: string; settings: { botEnabled?: boolean; websiteChat?: { enabled?: unknown; sites?: unknown } } | null } | null;
  const own = m?.settings?.websiteChat;
  const on = !!m && m.status !== 'suspended' && m.settings?.botEnabled !== false && own?.enabled === true;
  const shop = on ? { merchantId: id, name: m.business_name ?? 'Shop', sites: [TEST_PAGE_HOST, ...(Array.isArray(own.sites) ? own.sites : []).map((s) => hostOf(String(s))).filter(Boolean)] } : null;
  if (shops.size > 1000) shops.clear(); // ids come from outside: made-up ones must not fill the memory
  shops.set(id, { until: Date.now() + SHOP_TTL_MS, shop });
  return shop;
}
