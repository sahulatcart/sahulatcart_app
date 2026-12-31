// Validation for merchant-editable fields (admin API, CSV import). Money is integer paisa.
import { normalizeWebsite } from './website';

type Rules = Record<string, (v: unknown) => boolean>;
const paisa = (v: unknown): boolean => Number.isInteger(v) && (v as number) > 0;
const optional = (ok: (v: unknown) => boolean) => (v: unknown): boolean => v == null || ok(v);
const bool = (v: unknown): boolean => typeof v === 'boolean';
const pct = (v: unknown): boolean => typeof v === 'number' && v >= 0 && v <= 100;

/** Returns a checker: the first field of `b` that is present but breaks its rule, or null. */
const firstInvalid = (rules: Rules) => (b: Record<string, unknown>): string | null =>
  Object.keys(rules).find((k) => k in b && !rules[k]!(b[k])) ?? null;

export const invalidProductField = firstInvalid({
  name: (v) => typeof v === 'string' && v.trim().length > 0,
  price: paisa, // never 0 — the bot would quote "Rs 0"
  cost: optional(paisa),
  min_price: optional(paisa),
  max_discount_pct: optional(pct),
  stock: optional((v) => Number.isInteger(v) && (v as number) >= 0),
  negotiable: bool,
  is_active: bool,
  track_stock: bool,
});

/** merchants.negotiation_defaults — a typo like maxDiscountPct 150 would put every floor at Rs 0. */
export const invalidNegotiationField = firstInvalid({
  maxDiscountPct: pct,
  minMarginPct: optional((v) => typeof v === 'number' && v >= 0),
  roundsMax: (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 10,
  concessionSteps: (v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'number' && x > 0 && x <= 1),
  autoAcceptAtFloor: bool,
  openingStance: optional((v) => v === 'list_price' || v === 'small_goodwill'),
  stalemateAction: optional((v) => v === 'handoff' || v === 'hold_and_close'),
  bulkTiers: optional((v) => Array.isArray(v) && v.every((t: { minQty?: unknown; extraDiscountPct?: unknown }) =>
    Number.isInteger(t?.minQty) && (t.minQty as number) >= 2 && pct(t?.extraDiscountPct))),
});

/** merchants.settings — only the money/switch fields; free text (kb, persona) is not constrained. */
export const invalidSettingsField = firstInvalid({
  defaultDeliveryCharge: (v) => Number.isInteger(v) && (v as number) >= 0,
  freeDeliveryThreshold: (v) => Number.isInteger(v) && (v as number) >= 0,
  deliveryConfigured: bool, // "one charge for everywhere" was chosen on purpose (readiness, P2)
  codEnabled: bool,
  paymentInstructions: (v) => typeof v === 'string' && v.length <= 500, // shown under the bank details
  websiteAdvanceAbove: optional((v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1_000_000_000), // paisa; website orders above it are paid in advance, null: never
  unpaidExpiryHours: (v) => Number.isInteger(v) && (v as number) >= 6 && (v as number) <= 72, // P4: bank orders with no screenshot
  botEnabled: bool,
  upsellEnabled: bool,
  websiteChat: () => false, // only PUT /admin/website-bot writes it: that route checks the founders' switch
  // The link Meta's signup popup is pre-filled with. Saved tidied by PUT /whatsapp/website; this
  // route only lets an already-tidied link (or null) through.
  website: (v) => v === null || (typeof v === 'string' && normalizeWebsite(v) === v),
  // M5: what happens after the free 1,000 messages a month, and the daily AI-call cap per shop.
  afterFreeQuota: (v) => v === 'continue' || v === 'handoff',
  llmDailyCap: (v) => Number.isInteger(v) && (v as number) >= 100 && (v as number) <= 100_000,
});

/** The fixed category list the onboarding wizard offers (FR-P2.3 step 1). */
export const CATEGORIES = ['clothing', 'electronics', 'grocery', 'cosmetics', 'home', 'other'] as const;

/** PATCH /admin/profile (P2 step 1). Phone is normalised before this runs; hours are checked in lib/hours. */
export const invalidProfileField = firstInvalid({
  businessName: (v) => typeof v === 'string' && v.trim().length >= 2 && v.trim().length <= 80,
  ownerName: (v) => typeof v === 'string' && v.trim().length >= 2 && v.trim().length <= 80,
  address: optional((v) => typeof v === 'string' && v.trim().length <= 200),
  category: (v) => (CATEGORIES as readonly string[]).includes(v as string),
});

/** Cash on delivery is on unless the merchant switched it off (review P2-3: one rule for readiness, the bot and the portal). */
export const codOn = (settings: unknown): boolean => (settings as { codEnabled?: unknown } | null)?.codEnabled !== false;

/** bot_persona (review P2-6): the greeting goes to buyers and into the prompt, so the limits live here, not only in the browser. */
export const invalidPersonaField = firstInvalid({
  name: (v) => typeof v === 'string' && v.trim().length <= 40,
  style: (v) => v === 'narm' || v === 'standard' || v === 'sakht',
  greeting: (v) => typeof v === 'string' && v.length <= 200,
});

/** Portal image uploads (review P2-5): SVG can carry scripts and the bucket is public, so only raster types. */
export const IMAGE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/** delivery_zones rows (P2). area_name is matched by whole words in the bot, so keep it a real name. */
export const MAX_DELIVERY_CHARGE = 1_000_000; // Rs 10,000 — a typo of 50000 rupees would otherwise be quoted to buyers
const shortText = (max: number) => (v: unknown): boolean => typeof v === 'string' && v.trim().length >= 2 && v.trim().length <= max;
export const invalidZoneField = firstInvalid({
  area_name: shortText(60),
  city: optional((v) => v === '' || shortText(60)(v)),
  charge: (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= MAX_DELIVERY_CHARGE, // paisa; 0 = free
  is_serviceable: bool,
  eta_text: optional((v) => v === '' || (typeof v === 'string' && v.length <= 80)),
});

export const DEFAULT_UNPAID_EXPIRY_HOURS = 24;

/** The merchant's `settings.unpaidExpiryHours`, 6–72 (validated on write), else the default. */
export function unpaidExpiryHours(settings: unknown): number {
  const v = (settings as { unpaidExpiryHours?: unknown } | null)?.unpaidExpiryHours;
  return typeof v === 'number' && Number.isInteger(v) && v >= 6 && v <= 72 ? v : DEFAULT_UNPAID_EXPIRY_HOURS;
}
