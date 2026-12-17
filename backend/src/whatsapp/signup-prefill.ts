import type { SupabaseClient } from '@supabase/supabase-js';
import { isPakistaniMobile, phoneDigits } from '../lib/phone';
import { normalizeWebsite } from '../lib/website';

export { normalizeWebsite };

/**
 * What Meta's Embedded Signup popup is opened with (`extras.setup.business`), so a merchant who
 * has to create a business portfolio there finds the screen filled in.
 *
 * Meta requires a website on that screen and we cannot make it optional: the screen is Meta's.
 * Many shops have no website, so the portal asks for "website or Facebook / Instagram page" once
 * (`merchants.settings.website`) and passes it on. Meta marks name, email, website and country as
 * required for a new portfolio, so `business` is sent only when all four are known; a half-filled
 * object is not something Meta documents, and the popup with nothing injected is known to work.
 * The merchant can still edit every value inside the popup.
 */
export interface SignupPrefill {
  /** The saved link, for the portal's own input. */
  website: string | null;
  business: { name: string; email: string; website: string; address: { country: string }; timezone?: string } | null;
}

interface ShopRow { business_name?: unknown; email?: unknown; phone?: unknown; timezone?: unknown; settings?: unknown }

const MAX_NAME = 75; // Meta's limit for the portfolio name

/** 'Asia/Karachi' → 'UTC+05:00', the form Meta's popup takes. Undefined for a zone Node does not know. */
function utcOffset(timeZone: unknown): string | undefined {
  if (typeof timeZone !== 'string' || !timeZone) return undefined;
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? '';
    const m = /^GMT([+-]\d{2}:\d{2})?$/.exec(name.replace('−', '-')); // plain "GMT" is UTC itself
    return m ? `UTC${m[1] ?? '+00:00'}` : undefined;
  } catch {
    return undefined;
  }
}

export function signupPrefill(shop: ShopRow | null | undefined): SignupPrefill {
  const stored = (shop?.settings as { website?: unknown } | null | undefined)?.website;
  const website = (typeof stored === 'string' ? normalizeWebsite(stored) : null) ?? null;
  const name = typeof shop?.business_name === 'string' ? shop.business_name.trim().slice(0, MAX_NAME) : '';
  const email = typeof shop?.email === 'string' && /^\S+@\S+\.\S+$/.test(shop.email.trim()) ? shop.email.trim() : '';
  // The only country we can vouch for: the owner's own number is a Pakistani mobile.
  const country = isPakistaniMobile(phoneDigits(shop?.phone)) ? 'PK' : '';
  if (!website || !name || !email || !country) return { website, business: null };
  const timezone = utcOffset(shop?.timezone);
  return { website, business: { name, email, website, address: { country }, ...(timezone ? { timezone } : {}) } };
}

/** The columns `signupPrefill()` reads; all of them have existed since 0001. */
export const PREFILL_COLUMNS = 'business_name, email, phone, timezone, settings';

/**
 * Save (or, with an empty value, clear) the shop's link. Answers null, and writes nothing, when
 * the value is not a link.
 */
export async function saveWebsite(db: SupabaseClient, merchantId: string, input: unknown): Promise<SignupPrefill | null> {
  const website = normalizeWebsite(input);
  if (website === undefined) return null;
  const { data: shop, error: readErr } = await db.from('merchants').select(PREFILL_COLUMNS).eq('id', merchantId).maybeSingle();
  if (readErr || !shop) throw new Error(`shop not readable: ${readErr?.message ?? 'no row'}`);
  const settings = { ...((shop.settings ?? {}) as Record<string, unknown>) };
  if (website) settings.website = website;
  else delete settings.website;
  const { error } = await db.from('merchants').update({ settings }).eq('id', merchantId);
  if (error) throw new Error(`website not saved: ${error.message}`);
  return signupPrefill({ ...shop, settings });
}
