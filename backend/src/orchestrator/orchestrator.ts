import type { SupabaseClient } from '@supabase/supabase-js';
import type { BotState } from '@app/shared';
import { serialize } from '../lib/keyed-queue';
import { cut } from '../lib/text';
import { tooMany as tooOften } from '../lib/too-many';
import { logger } from '../lib/logger';
import { decide } from '../negotiation';
import type { NegotiationDefaults, ProductPricing } from '../negotiation/types';
import { getLlmClient, isTemplateOnly, LlmUnavailableError, type ComposeContext, type ReplySpec, type TurnRead } from '../llm';
import { sendButtons, sendDocument, sendImage, sendText, type SendResult } from '../whatsapp/client';
import { chargeLlmCall, DEFAULT_LLM_DAILY_CAP, FREE_QUOTA, outboundThisMonth, withLlmBudget } from '../lib/usage';
import { billingMode } from '../lib/billing';
import { codOn } from '../lib/validation';
import { productImageUrl } from '../lib/images';
import { loadConfig } from '../config';
import { downloadWhatsAppMedia } from '../whatsapp/media';
import { recordPaymentProof } from './payment-service';
import { etaLine } from './order-stages';
import { askLine, findOrder, isNumber, NO_NUMBER_RE, orderDetails, TRIES_PER_PHONE, type FoundOrder, type Lookup, type Why } from './order-lookup';
import { signedSlipUrl } from './slip';
import type { NormalizedMessage } from '../whatsapp/types';
import { resolveProduct, type CatalogItem } from './resolve';
import { pickUpsell, type UpsellCandidate } from './upsell';
import { priceGuardOk, priceNumbers, sanctionedNumbers } from './guard';
import { mobileOf, samePhone } from '../lib/phone';
import { isWebVisitor } from '../web-chat/channel';
import { matchZone, type Zone } from './delivery';
import { confirmBankOrder, confirmCodOrder, createDraftOrder, OUT_OF_STOCK, switchBankOrderToCod, type DeliveryInfo } from './order-service';
import { todayHoursText } from '../lib/hours';
import { notify } from '../lib/notify';
import type { PaymentMethodKind } from '../llm/types';

export interface OrchestratorCtx {
  merchantId: string;
  conversationId: string;
  phoneNumberId: string;
  customerId: string;
  customerWaId: string;
  /** The number is also on the merchant's WhatsApp Business app, so personal contacts write to it too. */
  onBusinessApp?: boolean;
  /** The merchant's website this chat is on. It may have its own name and sell only some of the products. */
  site?: { host: string; name: string | null } | null;
}

/** Products not sold on this chat's website: for the bot there they do not exist. WhatsApp sells everything, and asks nothing. */
async function notSoldHere(db: SupabaseClient, ctx: OrchestratorCtx): Promise<Set<string>> {
  const host = ctx.site?.host;
  if (!host) return new Set();
  const { data, error } = await db.from('products').select('id, sites').eq('merchant_id', ctx.merchantId).not('sites', 'is', null).order('created_at');
  if (error) throw new Error(`products of the website not read: ${error.message}`); // never guess: the visitor sends again
  return new Set((data as { id: string; sites: string[] | null }[]).filter((p) => p.sites && !p.sites.includes(host)).map((p) => p.id));
}

const rupees = (paisa: number): number => Math.round(paisa / 100);
/** Above this, an order for an item whose stock isn't tracked goes to the merchant as a bulk request. */
const MAX_UNTRACKED_QTY = 100;
/** On a website anyone can order under a made-up name and number, and a placed order holds stock: more of one product than this is the merchant's to take. */
const MAX_WEBSITE_QTY = 20;
const SOLD_OUT_MSG = 'Maazrat, order ke dauran ye item stock mein khatam ho gaya, is liye order cancel kar diya hai. Kuch aur dikhaoon?';
/** What a customer can cancel from chat (checkout stages). Merchants can also cancel 'preparing'. */
const CUSTOMER_CANCELLABLE = ['draft', 'confirmed', 'awaiting_payment'];
const notServedMsg = (area: string) => `Maazrat, ${area} mein abhi delivery nahi hoti. Kisi aur area ka address bhej dein, ya "cancel" likh dein.`;

const DEFAULT_NEGOTIATION: NegotiationDefaults = {
  maxDiscountPct: 0,
  concessionSteps: [0.5, 0.8, 1.0],
  roundsMax: 3,
  autoAcceptAtFloor: true,
};

/** Exported for the platform console's catalog floor (routes/platform-shops.ts): one source of truth. */
export function coerceDefaults(raw: unknown): NegotiationDefaults {
  const d = (raw ?? {}) as Partial<NegotiationDefaults>;
  return {
    maxDiscountPct: typeof d.maxDiscountPct === 'number' ? d.maxDiscountPct : 0,
    minMarginPct: d.minMarginPct,
    concessionSteps: Array.isArray(d.concessionSteps) && d.concessionSteps.length ? d.concessionSteps : DEFAULT_NEGOTIATION.concessionSteps,
    roundsMax: typeof d.roundsMax === 'number' ? d.roundsMax : 3,
    autoAcceptAtFloor: d.autoAcceptAtFloor !== false,
    openingStance: d.openingStance,
    stalemateAction: d.stalemateAction,
    bulkTiers: d.bulkTiers,
  };
}

// Order statuses in the buyer's words (P8.3). "Aapka order SC-1001 bhej diya gaya hai."
const STATUS_UR: Record<string, string> = {
  draft: 'abhi confirm nahi hua', pending_confirmation: 'abhi confirm nahi hua', confirmed: 'confirm ho chuka', awaiting_payment: 'payment ke intezar mein',
  paid: 'ki payment mil gayi', preparing: 'tayyar ho raha', dispatched: 'bhej diya gaya', delivered: 'deliver ho chuka', cancelled: 'cancel ho gaya', returned: 'wapas aa gaya',
};

// ── Deterministic Roman-Urdu fallbacks (used when the LLM is down or the price guard fails) ──
/** " (3 ki total Rs 7500)" — appended when the customer asked for multiple units. */
function qtySuffix(spec: { quantity?: number; totalRupees?: number }): string {
  return spec.quantity && spec.quantity > 1 && spec.totalRupees ? ` (${spec.quantity} ki total Rs ${spec.totalRupees})` : '';
}

export function fallbackText(spec: ReplySpec): string {
  switch (spec.kind) {
    case 'greeting': return `${spec.greetingText ?? 'Assalam-o-Alaikum! Kaise madad kar sakta hoon?'}${spec.hoursText ? ` ${spec.hoursText}` : ''}`;
    case 'quote': return `${spec.productName} ki price Rs ${spec.priceRupees} hai${qtySuffix(spec)}.`;
    case 'counter': return `${spec.productName} Rs ${spec.priceRupees} tak kar sakta hoon${qtySuffix(spec)}${spec.final ? ', ye last price hai' : ''}.`;
    case 'accept': return `Theek hai, ${spec.productName} Rs ${spec.priceRupees} final${qtySuffix(spec)}. Shukriya!`;
    case 'hold': return `Is se kam mushkil hai, ${spec.productName} Rs ${spec.priceRupees} hi best hai${qtySuffix(spec)}.`;
    case 'not_found': return `Maazrat, "${spec.query}" abhi available nahi. Kuch aur dikhaoon?`;
    case 'choose_product': return `Kaunsa chahiye: ${spec.options.join(', ')}?`;
    case 'out_of_stock': return `Maazrat, ${spec.productName} abhi stock mein nahi.`;
    case 'limited_stock': return `Maazrat, ${spec.productName} abhi sirf ${spec.available} available hain. Kitne bhej doon?`;
    case 'bank_await': return 'Amount transfer kar ke payment ka screenshot yahan bhej dein, shukriya.';
    case 'payment_received': return 'Screenshot mil gaya, verify kar ke abhi confirm karte hain.';
    case 'order_status': {
      if (!spec.orderNumber) return 'Aapka koi order abhi record mein nahi mila. Order karna ho to product ka naam batayein.';
      const line = `Aapka order ${spec.orderNumber} ${STATUS_UR[spec.status ?? ''] ?? spec.status} hai.`;
      if (spec.status !== 'awaiting_payment') return line;
      // Never ask again for a screenshot that has arrived (audit case 6).
      if (spec.paymentClaimed) return `${line} Screenshot mil chuka hai, verify kar ke confirm karte hain.`;
      return spec.claimPaid ? `${line} Payment ka screenshot yahan bhej dein, verify kar ke confirm karte hain.` : line;
    }
    case 'clarify': return 'Zara batayein kaunsa product chahiye?';
    case 'handoff': return 'Aapko humari team se connect kar raha hoon, thodi dair mein reply aayega.';
    // Not a yes/no question, because a bare "haan" is not taken as an order; and no promise of one parcel: it is an order of its own.
    case 'upsell': return `${spec.productName} bhi hai, sirf Rs ${spec.priceRupees}. Lena ho to "${spec.productName} bhej dein" likh dein.`;
  }
}

/** Merchant-provided facts about a product, for grounded Q&A. Empty string = nothing known. */
function productFacts(p: CatalogItem): string {
  const parts: string[] = [];
  if (p.description?.trim()) parts.push(p.description.trim());
  const attrs = (p.attributes ?? {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(attrs)) {
    const val = Array.isArray(v) ? v.join(', ') : typeof v === 'string' || typeof v === 'number' ? String(v) : null;
    if (val) parts.push(`${k}: ${val}`);
  }
  if (p.trackStock && p.stock != null) parts.push(`Stock available: ${p.stock > 0 ? 'yes' : 'no'}`);
  return parts.join('\n');
}

/** Flatten the merchant's knowledgebase (settings.kb) into grounded-answer text. */
function kbText(settings: unknown): string {
  const kb = ((settings ?? {}) as { kb?: Record<string, unknown> }).kb ?? {};
  const parts: string[] = [];
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const map: [string, string][] = [
    ['delivery', 'Delivery'],
    ['returns', 'Return/exchange policy'],
    ['payment', 'Payment'],
    ['address', 'Shop address'],
    ['hours', 'Opening hours'],
  ];
  for (const [key, label] of map) {
    const v = s(kb[key]);
    if (v) parts.push(`${label}: ${v}`);
  }
  const faqs = Array.isArray(kb.faqs) ? (kb.faqs as { q?: string; a?: string }[]) : [];
  for (const f of faqs) if (s(f.q) && s(f.a)) parts.push(`Q: ${f.q!.trim()}\nA: ${f.a!.trim()}`);
  return parts.join('\n');
}

/** Compose via LLM; enforce the price-match guard on EVERY reply; fall back to a safe template. */
async function safeCompose(spec: ReplySpec, cc: ComposeContext): Promise<string> {
  if (isTemplateOnly(spec)) return fallbackText(spec); // procedural line — no LLM call
  const expected = 'priceRupees' in spec ? spec.priceRupees : null;
  try {
    await chargeLlmCall(); // M5: past the shop's daily AI cap this throws, and the template ships instead
    const text = await getLlmClient().compose(spec, cc);
    if (!priceGuardOk(text, expected, sanctionedNumbers(spec))) {
      logger.warn({ spec: spec.kind, expected }, 'price-match guard tripped — using fallback');
      return fallbackText(spec);
    }
    return text || fallbackText(spec);
  } catch (e) {
    if (!(e instanceof LlmUnavailableError)) logger.error({ err: (e as Error).message }, 'compose error');
    return fallbackText(spec);
  }
}

// ── Negotiation persistence ──────────────────────────────────────────────────
async function getOrCreateNegotiation(db: SupabaseClient, ctx: OrchestratorCtx, p: CatalogItem, quantity: number) {
  const existing = await db
    .from('negotiations')
    .select('*')
    .eq('conversation_id', ctx.conversationId)
    .eq('product_id', p.id)
    .eq('status', 'ongoing')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing.data) return existing.data;
  const created = await db
    .from('negotiations')
    .insert({
      conversation_id: ctx.conversationId,
      merchant_id: ctx.merchantId,
      product_id: p.id,
      quantity,
      list_price: p.price,
      floor_price: p.price,
      rounds: 0,
      status: 'ongoing',
      final_offered: false,
    })
    .select('*')
    .single();
  if (created.error) logger.error({ err: created.error.message }, 'negotiation create failed');
  return created.data;
}

function toPricing(p: CatalogItem): ProductPricing {
  return {
    id: p.id,
    price: p.price,
    cost: p.cost,
    currency: 'PKR',
    negotiable: p.negotiable,
    maxDiscountPct: p.maxDiscountPct,
    minPrice: p.minPrice,
  };
}

// ── Main entry ───────────────────────────────────────────────────────────────
//
// How a turn works (since 2026-12-23; before that a one-word intent label picked a fixed reply):
//
//  1. The model READS the buyer's message with the whole chat in front of it (history, the order
//     being built, the buyer's last order, the shop's facts) and returns what the buyer wants as
//     separate fields, plus its own reply to whatever was asked (`readTurn`).
//  2. The CODE decides what happens. Prices come only from the engine, and only when the buyer
//     asks for one. An order is placed, moved to another payment method or cancelled only in
//     `confirmPending()`, and the only ways in are: a tap on a button of a read-back the code
//     wrote, a whole-message yes to it, or the model's "yes" that `saidYes()` does not veto.
//     Whatever the model returns, the worst a misread can do is make the bot ask.
//  3. A question in the middle of a checkout is answered (the model's reply) and the step it
//     interrupted is asked again in the same message (`resumeLine`).

type Ctx = Record<string, unknown>;

export const ORDER_FLOW_STATES: BotState[] = ['collecting_delivery', 'selecting_payment', 'confirming', 'awaiting_payment_proof'];
/** The steps of an order that is not placed yet. Left alone for a day, the order being built is dropped. */
const UNPLACED_STEPS: BotState[] = ['collecting_delivery', 'selecting_payment', 'confirming'];
const DAY_MS = 24 * 60 * 60_000;
const METHOD_LABEL: Record<PaymentMethodKind, string> = { cod: 'Cash on Delivery', bank: 'Bank Transfer' };
const NO_METHOD_NOTE = 'No payment method is enabled: turn on Cash on Delivery or add a bank account in Settings.';
const AI_DOWN_NOTE = 'The AI is unavailable (quota or outage), so the bot handed this chat to you.';

// A number that is also on the merchant's WhatsApp Business app gets their friends and family as
// well as buyers. Until a contact asks about buying, the bot stays out: every reply is one of the
// month's free messages. "New" is the chat still being in `greeting`; the first buying message
// moves it to `browsing` and from then on they are a buyer like any other. So nothing else may put
// a chat back to `greeting`: "start" and Hand back (routes/admin.ts) resume at `browsing`.
/** The one reply to a new contact's bare greeting. No salaam (they may have said "hi"), no shop name, no hours. */
const NEW_CONTACT_GREETING = 'Ji! Kaise madad kar sakta hoon?';
/** What the bot says when the model wrote nothing usable and no step is waiting. Never "kaunsa product chahiye?". */
const CHAT_FALLBACK = 'Ji bilkul! Batayein kaise madad karoon?';
const DEFER_LINE = 'Ye main malik se confirm kar ke batata hoon.';
/** Neutral on purpose: the usual cause is our own transcription limit, not the buyer's recording (audit case 18). */
const VOICE_ASK = 'Maazrat, ye voice note hum sun nahi sake. Baraye meharbani likh kar bhej dein 🙏';

interface MerchantRow {
  id: string;
  business_name?: string | null;
  bot_persona?: unknown;
  negotiation_defaults?: unknown;
  settings?: Record<string, unknown> | null;
  business_hours?: unknown;
  phone?: string | null;
  status?: string | null;
}
interface OrderLite {
  id: string;
  status: string;
  order_number: string | null;
  total: number;
  delivery_charge: number;
  payment_method: string | null;
  payment_status: string | null;
  delivery_name: string | null;
  delivery_phone?: string | null;
  delivery_address: string | null;
  delivery_area: string | null;
  delivery_city: string | null;
  eta_text?: string | null;
}
interface ItemRow { name_snapshot: string; quantity: number; line_total: number }
interface NegRow {
  id: string;
  product_id: string;
  quantity: number | null;
  rounds: number | null;
  last_bot_offer: number | null;
  last_customer_offer: number | null;
  final_offered: boolean | null;
  status: string;
}
/** One agreed item that is not in a placed order yet. */
interface CartLine { negId: string; productId: string; name: string; quantity: number; unit: number }
interface BankRow { id: string; bank_name: string; account_title: string; account_number: string; iban?: string | null }
interface PayMethods { cod: boolean; bank: BankRow | null; instructions: string | null; /** Website only: orders above this total (paisa) are paid in advance. */ advanceAbove: number | null; kinds: PaymentMethodKind[] }

/** One buyer message being handled: what was loaded for it, and the chat's state as the turn changes it. */
interface Turn {
  db: SupabaseClient;
  ctx: OrchestratorCtx;
  cc: ComposeContext;
  merchant: MerchantRow;
  defaults: NegotiationDefaults;
  catalog: CatalogItem[];
  message: NormalizedMessage;
  text: string;
  state: BotState;
  context: Ctx;
  unread: number;
  pm: PayMethods;
  zones: Zone[];
  /** Agreed items waiting to become an order. */
  cart: CartLine[];
  /** The order this chat is checking out (`context.pendingOrderId`): a draft, or a bank order awaiting payment. */
  pendingOrder: OrderLite | null;
  /** The buyer's latest placed order with this shop, whatever its stage. */
  lastOrder: OrderLite | null;
  /** The order of theirs that this message names by its number ("SC-1033 cancel kar do"). It is then also `lastOrder`: the one the message is about, whichever came last. */
  named: OrderLite | null;
  /** When the owner last pressed "Hand back". Kept through every reset of the context: the day's answers are counted from it (web-chat/routes.ts). */
  releasedAt: unknown;
  /** Website only: they gave a mobile number that is not one. */
  badPhone: boolean;
  /** Website only: an order from somewhere else that this visitor proved is theirs. The bot tells its status; only the merchant acts on it. */
  known: FoundOrder | null;
  /** The open bargaining over the product in focus, if any. */
  neg: NegRow | null;
  /** Merchant-written facts and the code's account of the chat, as the model saw them. */
  facts: string;
  situation: string;
  /** The numbers in those two that did not come from the buyer: the only ones the model's reply may state. */
  numbers: number[];
}

// ── What the buyer is being asked to say yes to ──────────────────────────────
/**
 * A read-back the code wrote and is waiting on. `place` with `method: null` asked the buyer to pick
 * the method: a tap on a method button is then the yes. A read-back goes stale after a day.
 */
type Pending =
  | { kind: 'place'; orderId: string; total: number; method: PaymentMethodKind | null; at: string }
  | { kind: 'cancel'; orderId: string | null; orderNumber?: string | null; at: string } // null: the order being built, not placed yet
  | { kind: 'switch_cod'; orderId: string; total: number; at: string };

function pendingOf(context: Ctx): Pending | null {
  const p = context.confirm as Pending | undefined;
  if (!p || typeof p !== 'object' || typeof p.at !== 'string') return null;
  return Date.now() - Date.parse(p.at) < DAY_MS ? p : null;
}
/** A button belongs to ONE read-back: its id carries what it was shown for, so a tap on an older message can never confirm a newer order. */
const refOf = (p: Pending): string => `${p.kind}:${p.orderId ?? 'cart'}`;
const PAY_COD = 'pay_cod';
const PAY_BANK = 'pay_bank';
const YES = 'yes';
const NO = 'no';

// "haan", "ji", "jee", "g", "ok", "theek hai": a whole-message yes. "ji nahi", "ok pehle size batao"
// and "han lekin kitne din?" are not: anchored at both ends, and any negation word refuses outright.
const YES_RE = /^\s*(haan|han|ha|ji|jee|g|ok|okay|theek|thik|yes|confirm|kar\s*do|kar\s*dein)(\s+(hai|h|bhai|ji|jee|g|na|haan|han))?\s*[.!]*\s*$/i;
const NO_RE = /\b(nahi|nai|nahin|mat|no|nope|rehne|rehnay|abhi nahi)\b/i;
const isPlainYes = (txt: string): boolean => YES_RE.test(txt) && !NO_RE.test(txt);
/** The whole message names one payment method and nothing else: as good as a tap on its button. */
const COD_ONLY_RE = /^\s*(cod|cash\s+on\s+delivery)(\s+(kar|kr)\s*(do|dein|den|dain))?\s*[.!]*\s*$/i;
const BANK_ONLY_RE = /^\s*(bank|bank\s+transfer|online\s+transfer)(\s+(kar|kr)\s*(do|dein|den|dain)|\s+kar(unga|ungi|oonga|oongi))?\s*[.!]*\s*$/i;
const namedMethod = (txt: string): PaymentMethodKind | null => (COD_ONLY_RE.test(txt) ? 'cod' : BANK_ONLY_RE.test(txt) ? 'bank' : null);
/** A whole-message no. It never does anything but decline what was asked, so it needs no second opinion. */
const isPlainNo = (txt: string): boolean => /^\s*(nahi|nai|nahin|no|nope)(\s+(nahi|nai|nahin|ji|jee|bhai|shukriya|thanks))?\s*[.!]*\s*$/i.test(txt);
/** The whole message asks to cancel, and nothing else. */
const CANCEL_ONLY_RE = /^\s*(order\s+)?(cancel|cancle)(\s+(kar|kr)\s*(do|dein|den|dain))?\s*[.!]*\s*$/i;
const ADDON_DECLINED = 'Koi baat nahi! Aapka order jald pahunch jaye ga. Shukriya 😊';
/**
 * The model says the buyer agreed. The code still refuses when the words carry a no, a question or
 * a condition ("han lekin kitne din?", "ok pehle size batao"), or run long: then the bot answers and
 * asks again. A wrong refusal costs one message; a wrong yes would place an order.
 */
const HEDGE_RE = /\?|\b(nahi|nai|nahin|mat|no|nope|rehne|rehnay|lekin|magar|but|pehle|pehlay|kab|kitne|kitna|kitni|kya|kyun|kaise|kahan|agar)\b/i;
const saidYes = (read: TurnRead, txt: string): boolean => read.answer === 'yes' && !HEDGE_RE.test(txt) && txt.trim().split(/\s+/).length <= 8;

/**
 * "G received", "mil gaya", "shukriya bhai", "ok thanks 🙏": the whole message only says it arrived,
 * or thanks. Whole-message anchored (free-text rule): a "?" or any other word leaves it to the model.
 */
const THANKS_RE = /^\s*((g|ji|jee|ok|okay|acha|achha|han|haan)\s+)?(received|recieved|mil\s*(gaya|gya|gia|gai|gayi)|shukriya|shukria|shukran|thanks|thank\s*you|thanku|thx|jazakallah(\s+khair)?)(\s+(hai|h|bhai|ji|jee|g|sir))?\s*[.!]*\s*$/i;
const EMOJI_RE = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]/gu;
const isThanks = (txt: string): boolean => THANKS_RE.test(txt.replace(EMOJI_RE, ' '));
const THANKS = 'Shukriya! 😊 Kuch aur chahiye ho to zaroor batayein.';

// P8.3: whole-message status questions. Anchored, so an address line never matches.
const STATUS_RE = /^\s*(status|order status|order ka status|mera order|mera order kahan hai|order kahan hai)\s*\??\s*$/i;
// P5: whole-message keywords only. These are the ONLY way to opt out: the model cannot (it once read
// "bas karo", said in the middle of bargaining, as a request to stop all messages).
const STOP_RE = /^\s*(stop|unsubscribe|band karo|bandh karo|msg mat karo)\s*$/i;
/**
 * Asking where to pay: "account number kya hai", "paise kahan bhejoon". Short, and not one word of having paid, of a
 * complaint or of the owner: "kahan gaye mere paise?" is for a person, and got the bank details once.
 */
const PAID_RE = /\b(mere|fraud|shikayat|complain\w*|kharab|cancel|malik|owner|wapa?s|wapis|refund|chuk\w*|bhej[aei]|bhej\s*di(ya|ye|e)?|kar\s*di(ya|ye|e)?|kat\s*g\w+|ho\s*g\w+|nahi\s*(aa?y\w+|mil\w*|hua))\b/i;
const asksAccount = (txt: string): boolean => txt.trim().split(/\s+/).length <= 8 && !PAID_RE.test(txt)
  && ((/\b(account|iban|bank)\b/i.test(txt) && /\b(number|no|details?|title|kya|ka?u?nsa|bata\w*|dobara|phir|bhej\s*(do|dein|den)|bhejoo?n|bheju\w*|bhejn[aei]|kar[ou]+n|karn[ai])\b/i.test(txt))
    || (/\b(kahan|kidhar|kis)\b/i.test(txt) && /\b(bhejoo?n|bheju\w*|bhejn[aei]|kar[ou]+n|karn[ai])\b/i.test(txt) && /\b(pais[ae]|payment|raqam|amount|transfer)\b/i.test(txt)));
const START_RE = /^\s*(start|shuru)\s*$/i;

const now = (): string => new Date().toISOString();
const clip = (s: string, n = 200): string => (s.length > n ? `${cut(s, n)}…` : s);
const join = (...parts: (string | null | undefined | false)[]): string => parts.filter((p): p is string => !!p && !!p.trim()).join('\n\n');
const without = (context: Ctx, keys: string[]): Ctx => Object.fromEntries(Object.entries(context).filter(([k]) => !keys.includes(k)));

/** The owner took the chat while the AI was thinking, up to 15 seconds: what it came up with is not said, and nothing is done on it. */
class TakenOver extends Error {}
async function stillOurs(t: Turn): Promise<void> {
  const { data } = await t.db.from('conversations').select('status, unread_count').eq('id', t.ctx.conversationId).maybeSingle();
  if (data?.status !== 'human_takeover') return;
  await t.db.from('conversations').update({ unread_count: ((data.unread_count as number | null) ?? 0) + 1 }).eq('id', t.ctx.conversationId);
  throw new TakenOver();
}

/** The database did not answer. Nothing has been said to the buyer yet, so the message can be run again. */
export class NotRead extends Error {}
/**
 * A read that failed is not "nothing there". Taken for that, the bot answered in a chat the owner had, forgot
 * the order being built and delivered to an area the shop does not serve.
 */
function must<T extends { error: { message: string } | null }>(r: T, what: string): T {
  if (r.error) throw new NotRead(`${what} not read: ${r.error.message}`);
  return r;
}

export async function runOrchestrator(db: SupabaseClient, ctx: OrchestratorCtx, message: NormalizedMessage): Promise<void> {
  // M5: every AI call in this turn is counted against the shop's daily cap; the cap itself is
  // read with the merchant below and set on the same budget object.
  const budget = { db, phoneNumberId: ctx.phoneNumberId, cap: DEFAULT_LLM_DAILY_CAP };
  try {
    await withLlmBudget(budget, () => runTurn(db, ctx, message, budget));
  } catch (e) {
    if (!(e instanceof TakenOver)) throw e;
    logger.info({ conversationId: ctx.conversationId }, 'the owner took the chat meanwhile — bot silent');
  }
}

async function runTurn(db: SupabaseClient, ctx: OrchestratorCtx, message: NormalizedMessage, budget: { cap: number }): Promise<void> {
  // P5 (IC-8): opted-out and blocked customers are store-only, before any LLM call. The message
  // is already saved; bumping unread_count is what makes it show in the inbox. The exact words
  // "start" / "shuru" re-opt a customer in and get one welcome.
  const cust = must(await db.from('customers').select('wa_opt_in_status, is_blocked').eq('id', ctx.customerId).maybeSingle(), 'customer');
  const silent = cust.data?.is_blocked ? 'blocked' : cust.data?.wa_opt_in_status === 'out' ? 'opted out' : null;
  if (silent) {
    if (silent === 'opted out' && START_RE.test(message.text ?? '')) {
      await db.from('customers').update({ wa_opt_in_status: 'in', wa_opt_in_source: 'keyword', wa_opt_in_at: now() }).eq('id', ctx.customerId);
      await sendLine(db, ctx, 'Khush aamdeed! Aap dobara hamare messages receive karenge. Kaise madad kar sakte hain?');
      await db.from('conversations').update({ current_state: 'browsing', context: {} }).eq('id', ctx.conversationId);
      return;
    }
    const c = await db.from('conversations').select('unread_count').eq('id', ctx.conversationId).maybeSingle();
    await db.from('conversations').update({ unread_count: ((c.data?.unread_count as number | undefined) ?? 0) + 1 }).eq('id', ctx.conversationId);
    logger.info({ customerId: ctx.customerId, why: silent }, 'customer silent, not replying');
    return;
  }

  const merchantRes = must(await db
    .from('merchants')
    .select('id, business_name, bot_persona, negotiation_defaults, settings, business_hours, phone, status')
    .eq('id', ctx.merchantId)
    .maybeSingle(), 'shop');
  const merchant = merchantRes.data as MerchantRow | null;
  if (!merchant) return;

  // M6: a suspended shop never replies; the message is stored (the webhook already did that).
  if (merchant.status === 'suspended') {
    logger.info({ merchantId: ctx.merchantId }, 'merchant suspended — not replying');
    return;
  }
  const settings = (merchant.settings ?? {}) as { botEnabled?: boolean; afterFreeQuota?: string; llmDailyCap?: number };
  // A shop whose bot is off stays silent to buyers. The owner's own phone is the one exception: the
  // go-live gate (P2 step 7) needs a test order placed while the bot is still off, and only the bot
  // can place one, so without this no self-signup shop could ever go live.
  if (settings.botEnabled === false && !samePhone(message.from, merchant.phone ?? null)) {
    logger.info({ merchantId: ctx.merchantId }, 'bot disabled — not replying');
    return;
  }
  if (typeof settings.llmDailyCap === 'number' && settings.llmDailyCap > 0) budget.cap = settings.llmDailyCap;

  const persona = (merchant.bot_persona ?? {}) as { name?: string; style?: string; greeting?: string };
  const cc: ComposeContext = {
    businessName: ctx.site?.name ?? merchant.business_name ?? 'Shop',
    botName: persona.name,
    style: persona.style === 'narm' || persona.style === 'sakht' ? persona.style : 'standard',
    language: 'roman_urdu',
    website: isWebVisitor(ctx.customerWaId),
  };

  const convoRes = must(await db.from('conversations').select('current_state, context, status, unread_count').eq('id', ctx.conversationId).maybeSingle(), 'chat');
  const unread = ((convoRes.data as { unread_count?: number } | null)?.unread_count ?? 0);
  // Human takeover: bot stays silent; message is already stored. Merchant replies from the inbox.
  if (convoRes.data?.status === 'human_takeover') {
    await db.from('conversations').update({ unread_count: unread + 1 }).eq('id', ctx.conversationId);
    // A website chat rings on no phone. Not for every line, though: an open inbox reads them as they come.
    if (cc.website && unread === 0 && !tooOften(`rang:${ctx.conversationId}`, 1, 10 * 60_000)) await notify(db, ctx.merchantId, { type: 'bot_needs_help', title: 'New message in a website chat you took over', body: `"${clip(message.text ?? '')}" Reply from the inbox.`, data: { conversationId: ctx.conversationId } });
    logger.info({ conversationId: ctx.conversationId }, 'human takeover — bot silent');
    return;
  }
  const saved = ((convoRes.data?.context ?? {}) as Ctx) || {};
  // After a finished order, the next inbound message starts a NEW shopping session: the old
  // product, bargaining and delivery details are dropped so the last item is not quoted again.
  // A question the bot is still waiting on (cancel that order?) is the one thing kept.
  const context: Ctx = convoRes.data?.current_state === 'completed' ? (saved.confirm ? { confirm: saved.confirm } : {}) : saved;

  const catRes = must(await db
    .from('products')
    .select('id, name, price, cost, currency, negotiable, max_discount_pct, min_price, stock, track_stock, description, attributes, images')
    .eq('merchant_id', ctx.merchantId)
    .eq('is_active', true)
    .gt('price', 0) // an unpriced product must never be quoted as "Rs 0"
    .order('created_at'), 'products');
  const hidden = await notSoldHere(db, ctx);
  const catalog: CatalogItem[] = (catRes.data ?? []).filter((r) => !hidden.has(r.id)).map((r) => ({
    id: r.id,
    name: r.name,
    price: r.price,
    cost: r.cost,
    currency: 'PKR',
    negotiable: r.negotiable,
    maxDiscountPct: r.max_discount_pct,
    minPrice: r.min_price,
    stock: r.stock,
    trackStock: r.track_stock,
    description: r.description,
    attributes: r.attributes,
    images: Array.isArray(r.images) ? r.images : [],
  }));

  const text = message.text ?? '';
  const state = (convoRes.data?.current_state ?? 'greeting') as BotState;
  const newContact = ctx.onBusinessApp === true && state === 'greeting';

  // Reactions (👍 on a message) are not conversation — store-only, never reply. The same for a
  // buyer editing or deleting a message (numbers on the WhatsApp Business app get those): the bot
  // already answered the original, and answering again would be a second, confusing reply.
  if (message.type === 'reaction' || message.rawType === 'edit' || message.rawType === 'revoke') return;

  const t: Turn = {
    db, ctx, cc, merchant, catalog, message, text, state, context, unread,
    defaults: coerceDefaults(merchant.negotiation_defaults),
    pm: { cod: false, bank: null, instructions: null, advanceAbove: null, kinds: [] },
    zones: [], cart: [], pendingOrder: null, lastOrder: null, named: null, releasedAt: saved.releasedAt, badPhone: false, known: null, neg: null, facts: '', situation: '', numbers: [],
  };
  /** Store-only: the webhook saved the message, and the unread count is what shows it in the inbox. */
  const stayQuiet = async (why: string): Promise<void> => {
    await bumpUnread(t);
    logger.info({ conversationId: ctx.conversationId, why }, 'new contact, not about buying: bot silent');
  };
  /** The two lines a new contact can get without buying go out at most once a day each (the time is kept in the chat's context). */
  const saidToday = (key: string): boolean => Date.now() - (typeof context[key] === 'string' ? Date.parse(context[key] as string) : NaN) < DAY_MS;

  // A voice note we couldn't transcribe: ask to type instead of replying nonsense.
  if (message.type === 'audio' && !text) {
    // Unreadable is usually our side (the transcription quota) and buyers do open with voice notes,
    // so a new contact is asked too, but once a day: friends send voice notes all day.
    if (!newContact) await sendLine(db, ctx, VOICE_ASK);
    else if (saidToday('voiceAskedAt')) await stayQuiet('unreadable voice note');
    else await say(t, VOICE_ASK, 'greeting', { ...context, voiceAskedAt: now() });
    return;
  }

  // P5 (FR-P5.2): the exact STOP words work in every state, before any LLM call.
  // Not on a website: nothing is sent to a visitor there, so it is a message like any other.
  if (message.type !== 'image' && !cc.website && STOP_RE.test(text)) return optOut(db, ctx, context);
  // P8.5: the chat so far goes to every AI call as context (the current message is excluded).
  cc.history = await recentHistory(db, ctx.conversationId, message.waMessageId);

  await loadShopAndOrders(t);
  t.cart = await loadCart(t);
  const unheard = await settle(t);

  /** null when the AI is down (quota/outage): the chat is handed to a person rather than promised a reply that never comes. */
  const askModel = async (): Promise<TurnRead | null> => {
    t.facts = factsText(t);
    t.situation = situationText(t);
    t.numbers = [...priceNumbers(t.facts), ...priceNumbers(situationText(t, false).replace(/\(jaise [^)]*\)/g, ''))]; // nor "(jaise 0300 1234567)", our own example
    try {
      await chargeLlmCall(); // M5 daily AI cap → the same handoff as an outage
      return await getLlmClient().readTurn({
        text: describeMessage(message), businessName: cc.businessName, botName: cc.botName, style: cc.style,
        facts: t.facts, situation: t.situation, history: cc.history, website: cc.website,
      });
    } catch (e) {
      if (!(e instanceof LlmUnavailableError)) logger.error({ err: (e as Error).message }, 'turn read failed');
      await stillOurs(t);
      await handoff(t, AI_DOWN_NOTE);
      return null;
    }
  };
  const readMessage = async (): Promise<TurnRead | null> => {
    const read = await askModel();
    if (read) await stillOurs(t);
    return read;
  };

  // A new contact on a Business-app number: answer only what is about buying.
  // A cart sent from the WhatsApp catalog (`order`) has no text and is a buyer by definition.
  let early: TurnRead | null = null;
  if (newContact && message.type !== 'order') {
    if (!text.trim()) return stayQuiet('no text'); // a photo, sticker or location: nothing to read, no AI call
    if (STATUS_RE.test(text)) return stayQuiet('order status'); // no order of theirs to report, and no AI call
    early = await readMessage();
    if (!early) return;
    if (!isBuying(early, text, catalog)) {
      // One plain line for a bare greeting, at most once a day; a buyer who only says "salam" is not left hanging.
      if (early.kind !== 'greeting' || saidToday('greetedAt')) return stayQuiet(early.kind);
      await say(t, NEW_CONTACT_GREETING, 'greeting', { ...context, greetedAt: now() });
      return;
    }
  }
  if (newContact) {
    // The bot starts with them. Saved now, because several replies below leave the state as it is.
    t.state = 'browsing';
    await db.from('conversations').update({ current_state: 'browsing' }).eq('id', ctx.conversationId);
  }

  // M5: past the free 1,000 messages a month, a shop set to "hand off" stops selling to NEW
  // conversations; a buyer already in checkout finishes (the states below), never dropped.
  if (settings.afterFreeQuota === 'handoff' && !ORDER_FLOW_STATES.includes(t.state) && (await outboundThisMonth(db, ctx.phoneNumberId)) >= FREE_QUOTA) {
    await handoff(t, `This shop's free ${FREE_QUOTA} WhatsApp messages for the month are used up and Settings → Messages is set to "hand off", so the bot handed this chat to you.`);
    return;
  }

  // P7 (FR-P7.6): an unpaid plan or a used-up conversation allowance puts the shop in hand-over
  // mode the same way: new chats go to the merchant, a buyer already in checkout finishes.
  if (!ORDER_FLOW_STATES.includes(t.state)) {
    const billing = await billingMode(db, merchant as Parameters<typeof billingMode>[1]);
    // The allowance is WhatsApp's; website chats have their own, checked before a chat starts (web-chat/routes.ts).
    if (billing.mode === 'handoff' && !(cc.website && billing.reason === 'limit')) {
      await handoff(t, billing.reason === 'limit'
        ? "This shop's conversation allowance for the month is used up, so the bot handed this chat to you. Billing has the details."
        : 'This shop has an unpaid invoice, so the bot hands new chats to you until it is paid. Billing has the details.');
      return;
    }
  }

  // ── What the code decides alone, with no AI call ──
  const pending = pendingOf(t.context);

  // A tap on a button. Its id says which read-back it belongs to.
  const tapped = (message.raw as { interactive?: { button_reply?: { id?: string } } })?.interactive?.button_reply?.id;
  if (unheard && (tapped || isPlainYes(text) || namedMethod(text))) return statusReply(t, false); // the same yes again: say what became of it
  if (tapped) return onTap(t, tapped, pending);

  // A photo or a PDF while one of the buyer's bank orders waits for payment is the receipt (case 11: a PDF counts).
  if (message.type === 'image' || message.type === 'document') {
    const owed = [t.pendingOrder, t.lastOrder].find((o) => o?.status === 'awaiting_payment');
    if (owed) return paymentProof(t, owed);
  }

  if (pending && text) {
    // In reply to a read-back that asked for the method, the method's name alone is the yes.
    const method = pending.kind === 'place' ? namedMethod(text) : null;
    if (pending.kind === 'place' && method) {
      return pending.method == null || pending.method === method ? confirmPending(t, pending, method) : readBack(t, pending.orderId, method);
    }
    if (isPlainYes(text)) return confirmPending(t, pending);
    if (isPlainNo(text)) return declinePending(t, pending);
    // "cancel kar do" again, in reply to "cancel kar doon?", is the yes.
    if (pending.kind === 'cancel' && CANCEL_ONLY_RE.test(text)) return confirmPending(t, pending);
  }
  // A yes with no read-back in front of it (the last one was declined): read the order back, place nothing.
  if (!pending && UNPLACED_STEPS.includes(t.state) && t.pendingOrder?.status === 'draft' && isPlainYes(text)) return restate(t);
  // Right after the add-on suggestion, "nahi" declines it.
  if (t.context.upsell === true && isPlainNo(text)) return say(t, ADDON_DECLINED, 'completed', {});

  // "ok" to the bank details. Read by the model it could mean "order", and made a second order like the first.
  if (!pending && t.state === 'awaiting_payment_proof' && isPlainYes(text)) {
    t.lastOrder = t.pendingOrder ?? t.lastOrder; // the one that waits, also when a newer one was cancelled
    return statusReply(t, true);
  }

  // Where to pay, asked again by a website visitor who still has to: said by the code, never by the model.
  if (t.cc.website && !isBuilding(t) && asksAccount(text)) {
    const owes = payInto(t, await stillOwed(t));
    if (owes) return say(t, owes, t.state, without(t.context, ['confirm']));
  }

  // The bot asked for an order's number and the mobile number on it: they are read here, never by the model.
  const l = lookupOf(t);
  if (l) {
    const given = orderDetails(text, true);
    const busy = !!pending || isBuilding(t); // then a mobile number alone is the one for the delivery
    if (busy ? given.named && given.phone : given.number || given.phone) {
      const numbers = { ...l, number: given.named || !l.number ? given.number ?? l.number : l.number, phone: given.phone ?? l.phone };
      if (!given.more) return lookUp(t, numbers);
      t.context = { ...t.context, lookup: numbers }; // "…, kapra phata hua hai": the AI reads what else they said, and dispatch() uses the numbers for it
    } else if (!busy && NO_NUMBER_RE.test(text)) return handoff(t, `A website visitor asks about an order (${l.why}) but does not have its number.${l.phone ? ` Their mobile number: ${l.phone}.` : ''} They wrote: "${l.said}"`, OWNER_HERE, true);
  }

  // P8.3: "status" / "mera order kahan hai" as the whole message never needs the model.
  if (STATUS_RE.test(text)) return statusReply(t, false);

  // "G received", "mil gaya", "shukriya": a message that only says it arrived, or thanks, gets a
  // thank-you; so does a bare yes after a finished order or after the add-on suggestion, where
  // nothing was asked that it could be the answer to. Decided here and not by the model, which
  // gave "G received" four different readings in four runs (2026-12-17), and whose "accept" after
  // the add-on suggestion bought the add-on (audit case 4). Not while haggling, where "ok
  // shukriya" may be the yes; not while a read-back is waiting; not for a new contact.
  const nothingAsked = t.state === 'completed' || t.context.upsell === true;
  if (!newContact && !pending && t.state !== 'negotiating' && (isThanks(text) || (nothingAsked && isPlainYes(text)))) return thankBuyer(t);

  // A plain yes ("g", "ji", "theek hai") to the price the bot just named is an accept, decided
  // here and not by the model: Claude read "G" and "ji" as a greeting (2026-12-17), so the bot
  // said salaam again and dropped the deal. Only while haggling, where the bot's last line always
  // names a price.
  if (!early && t.state === 'negotiating' && isPlainYes(text)) return dispatch(t, { ...NOTHING_READ, kind: 'shopping', shop: 'order' });

  const read = early ?? (await readMessage());
  if (!read) return;
  return dispatch(t, read);
}

const NOTHING_READ: TurnRead = {
  reply: '', kind: 'other', productQuery: null, quantity: null, shop: null, offerPaisa: null, offerScope: null,
  delivery: { name: null, address: null, area: null, city: null, phone: null }, payment: null, answer: null, orderRequest: null,
  needsHuman: false, needsMerchant: false,
};

/** What a new contact on a Business-app number has to say before the bot answers: something about buying. */
function isBuying(read: TurnRead, text: string, catalog: CatalogItem[]): boolean {
  const hit = resolveProduct(read.productQuery, catalog);
  if (Array.isArray(hit) ? hit.length : hit) return true; // names a product, whatever else it reads as
  if (read.needsHuman) return true; // asking for the owner, or a complaint, is always passed on
  if (read.kind !== 'shopping') return false; // a greeting, thanks, small talk, an order question (the bot has no order of theirs)
  if (read.shop === 'order') return !isPlainYes(text); // "order karna hai" is; a bare "ji" is not
  if (read.shop) return true;
  // What is left is a question about the shop. An address, a payment word or a yes on its own is not one.
  return !Object.values(read.delivery).some(Boolean) && !read.payment && !read.answer && !read.orderRequest;
}

/** A message that is not text reaches the model as a description, never as nothing. */
function describeMessage(m: NormalizedMessage): string {
  const text = (m.text ?? '').trim();
  switch (m.type) {
    case 'image': return text ? `[The buyer sent a photo with this caption] ${text}` : '[The buyer sent a photo with no text]';
    case 'document': return `[The buyer sent a document${text ? ` with this caption: ${text}` : ''}]`;
    case 'location': return '[The buyer sent a location pin, not a written address]';
    case 'order': return '[The buyer sent a cart from the WhatsApp catalog]';
    case 'video': case 'sticker': return text || `[The buyer sent a ${m.type}]`;
    default: return text || '[The buyer sent a message with no text]';
  }
}

// ── Loading what the turn needs ──────────────────────────────────────────────
async function loadShopAndOrders(t: Turn): Promise<void> {
  const { db, ctx } = t;
  const pendingId = t.context.pendingOrderId as string | undefined;
  const negId = t.context.activeNegotiationId as string | undefined;
  const knownId = t.cc.website && fresh(t.context.known) ? (t.context.known as { id: string }).id : null;
  const [bank, zones, last, pend, neg, known] = await Promise.all([
    db.from('bank_accounts').select('*').eq('merchant_id', ctx.merchantId).eq('is_active', true).order('is_default', { ascending: false }).limit(1).maybeSingle(),
    db.from('delivery_zones').select('area_name, charge, is_serviceable').eq('merchant_id', ctx.merchantId),
    db.from('orders').select('*').eq('merchant_id', ctx.merchantId).eq('customer_id', ctx.customerId).not('order_number', 'is', null).order('placed_at', { ascending: false }).limit(1).maybeSingle(),
    pendingId ? db.from('orders').select('*').eq('id', pendingId).eq('merchant_id', ctx.merchantId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    negId ? db.from('negotiations').select('*').eq('id', negId).eq('status', 'ongoing').maybeSingle() : Promise.resolve({ data: null, error: null }),
    knownId ? db.from('orders').select('id, order_number, status, payment_status, eta_text').eq('id', knownId).eq('merchant_id', ctx.merchantId).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  for (const [r, what] of [[bank, 'bank account'], [zones, 'delivery areas'], [last, 'last order'], [pend, 'order being built'], [neg, 'price talk'], [known, 'known order']] as const) must(r, what);
  t.known = (known.data as FoundOrder | null) ?? null;
  // The ways this shop takes payment (P2 step 5, enforced): COD only while `settings.codEnabled`
  // is not false, bank transfer only with an active bank account. The default account comes first.
  const s = (t.merchant.settings ?? {}) as { codEnabled?: boolean; paymentInstructions?: string; websiteAdvanceAbove?: number | null };
  const cod = codOn(s);
  const bankRow = (bank.data as BankRow | null) ?? null;
  t.pm = { cod, bank: bankRow, instructions: s.paymentInstructions?.trim() || null, advanceAbove: t.cc.website ? s.websiteAdvanceAbove ?? null : null, kinds: [...(cod ? ['cod' as const] : []), ...(bankRow ? ['bank' as const] : [])] };
  t.zones = (zones.data ?? []) as Zone[];
  t.lastOrder = (last.data as OrderLite | null) ?? null;
  t.named = await namedOrder(t);
  t.lastOrder = t.named ?? t.lastOrder;
  t.pendingOrder = (pend.data as OrderLite | null) ?? null;
  t.neg = (neg.data as NegRow | null) ?? null;
}

async function namedOrder(t: Turn): Promise<OrderLite | null> {
  const { number } = orderDetails(t.text, false);
  if (!number) return null;
  if (isNumber(t.lastOrder?.order_number, number)) return t.lastOrder;
  const own = must(await t.db.from('orders').select('*').eq('merchant_id', t.ctx.merchantId).eq('customer_id', t.ctx.customerId).in('order_number', [`SC-${number}`, `SK-${number}`]).limit(1).maybeSingle(), 'named order');
  return (own.data as OrderLite | null) ?? null;
}

/**
 * Put the chat where its ORDER says it is, not where it was left (audit case 12). A step of an
 * unplaced order that sat for a day is dropped with what was being built: the buyer who comes back
 * with "salam, cap bhi hai?" is answered, not asked for an address. A chat still "waiting for the
 * screenshot" of an order that was since paid, cancelled or expired stops waiting.
 * True when the order was placed at the last message and the answer to it was lost (a failed write, a restart).
 */
async function settle(t: Turn): Promise<boolean> {
  const stale = Date.now() - (typeof t.context.at === 'string' ? Date.parse(t.context.at) : NaN) > DAY_MS;
  if (UNPLACED_STEPS.includes(t.state) && t.state !== 'collecting_delivery' && t.pendingOrder?.order_number) {
    const owed = t.pendingOrder.status === 'awaiting_payment';
    await save(t, owed ? 'awaiting_payment_proof' : 'completed', owed ? { pendingOrderId: t.pendingOrder.id, paymentMethod: 'bank_transfer' } : {});
    return true;
  }
  if (UNPLACED_STEPS.includes(t.state)) {
    const lost = t.state !== 'collecting_delivery' && t.pendingOrder?.status !== 'draft';
    if (!stale && !lost) return false;
    await dropUnplaced(t);
    await save(t, 'browsing', {});
  } else if (t.state === 'awaiting_payment_proof') {
    if (t.pendingOrder?.status === 'awaiting_payment') return false;
    const gone = !t.pendingOrder || ['cancelled', 'returned'].includes(t.pendingOrder.status);
    t.pendingOrder = null;
    await save(t, gone ? 'browsing' : 'completed', {});
  } else if (stale && t.cart.length) {
    // Agreed a day ago and never ordered: not slipped into whatever the buyer orders next.
    await dropDraft(t);
    await t.db.from('negotiations').update({ status: 'abandoned' }).in('id', t.cart.map((c) => c.negId));
    t.cart = [];
  }
  return false;
}

/** The agreed items that are not in a placed order: unused, or only in this chat's own draft. */
async function loadCart(t: Turn): Promise<CartLine[]> {
  const negs = must(await t.db.from('negotiations').select('id, product_id, quantity, list_price, agreed_price, products(name)').eq('conversation_id', t.ctx.conversationId).eq('status', 'agreed'), 'agreed items');
  const rows = (negs.data ?? []) as unknown as { id: string; product_id: string; quantity: number | null; list_price: number; agreed_price: number | null; products?: { name?: string } | null }[];
  if (!rows.length) return [];
  const draftId = t.pendingOrder?.status === 'draft' ? t.pendingOrder.id : null;
  const used = must(await t.db.from('order_items').select('negotiation_id, order_id').in('negotiation_id', rows.map((n) => n.id)), 'ordered items');
  const placed = new Set((used.data ?? []).filter((i) => i.order_id !== draftId).map((i) => i.negotiation_id as string));
  return rows.filter((n) => !placed.has(n.id)).map((n) => ({ negId: n.id, productId: n.product_id, name: n.products?.name ?? 'Item', quantity: n.quantity ?? 1, unit: n.agreed_price ?? n.list_price }));
}

/** Delete this chat's unplaced draft, so the items in it can go into a new one. A placed order is never touched. */
async function dropDraft(t: Turn): Promise<void> {
  const o = t.pendingOrder;
  if (!o || o.status !== 'draft') return;
  await t.db.from('order_items').delete().eq('order_id', o.id);
  await t.db.from('orders').delete().eq('id', o.id).eq('status', 'draft');
  t.pendingOrder = null;
  t.context = without(t.context, ['pendingOrderId', 'confirm']);
}

// ── What the model is told ───────────────────────────────────────────────────
/**
 * Merchant-written text only: the shop's own facts. No product price is here on purpose: the
 * code states prices, so the model has none to get wrong, and none to be talked out of.
 */
function factsText(t: Turn): string {
  const s = (t.merchant.settings ?? {}) as { defaultDeliveryCharge?: number };
  const lines: string[] = [];
  const hours = todayHoursText(t.merchant.business_hours);
  if (hours) lines.push(`Hours: ${hours}`);
  lines.push(`Payment methods: ${t.pm.kinds.map((k) => METHOD_LABEL[k]).join(', ') || 'none set up'}.${t.pm.bank ? ' For a bank transfer the buyer sends the payment screenshot in this chat.' : ''}${t.pm.advanceAbove != null ? ` ${advanceLine(t.pm.advanceAbove)}` : ''}`);
  if (t.pm.instructions) lines.push(`Payment note: ${t.pm.instructions}`);
  const charge = (paisa: number) => (paisa > 0 ? `Rs ${rupees(paisa)}` : 'free');
  const served = t.zones.filter((z) => z.is_serviceable).map((z) => `${z.area_name} ${charge(z.charge)}`);
  const refused = t.zones.filter((z) => !z.is_serviceable).map((z) => z.area_name);
  lines.push(`Delivery charge: ${[...served, `any other area ${charge(typeof s.defaultDeliveryCharge === 'number' ? s.defaultDeliveryCharge : 0)}`].join('; ')}.${refused.length ? ` No delivery to: ${refused.join(', ')}.` : ''}`);
  const kb = kbText(t.merchant.settings);
  if (kb) lines.push(kb);
  lines.push('Products (the system states prices, they are not listed here):');
  for (const p of t.catalog.slice(0, 60)) {
    const f = productFacts(p).replace(/\s*\n\s*/g, '; ').slice(0, 400);
    lines.push(`- ${p.name}${f ? `: ${f}` : ''}`);
  }
  if (t.catalog.length > 60) lines.push(`…and ${t.catalog.length - 60} more.`);
  return lines.join('\n');
}

const STATUS_EN: Record<string, string> = {
  draft: 'not placed yet', pending_confirmation: 'not placed yet', confirmed: 'confirmed', awaiting_payment: 'waiting for the bank transfer',
  paid: 'paid', preparing: 'being prepared', dispatched: 'sent out for delivery', delivered: 'delivered', cancelled: 'cancelled', returned: 'returned',
};
const DELIVERY_PARTS: [keyof DeliveryInfo, string][] = [['name', 'naam'], ['address', 'poora address'], ['area', 'area/shehar']];
const deliveryOf = (context: Ctx): Partial<DeliveryInfo> => (context.delivery ?? {}) as Partial<DeliveryInfo>;
/** WhatsApp proves the buyer's number; a website does not, so there the bot has to ask for it. */
const deliveryParts = (t: Turn): typeof DELIVERY_PARTS => (t.cc.website ? [...DELIVERY_PARTS, ['phone', 'mobile number (jaise 0300 1234567)']] : DELIVERY_PARTS);
const missingDelivery = (t: Turn): string[] => deliveryParts(t).filter(([k]) => !deliveryOf(t.context)[k]).map(([, label]) => label);
/** The product in focus, and the price the bot last stated for it (null when none was). */
function onTable(t: Turn): { product: CatalogItem; price: number | null } | null {
  const product = t.catalog.find((c) => c.id === t.context.activeProductId);
  if (!product) return null;
  const line = t.cart.find((c) => c.productId === product.id);
  const price = line ? line.unit : t.neg?.product_id === product.id ? t.neg.last_bot_offer ?? product.price : t.context.pricedProductId === product.id ? product.price : null;
  return { product, price };
}

/** The code's own account of where the chat stands. Without the delivery details it is what the model may repeat numbers from: "House 500" is no price. */
function situationText(t: Turn, delivery = true): string {
  const L: string[] = [];
  const table = onTable(t);
  L.push(table ? `Product in focus: ${table.product.name}.${table.price != null ? ` The system's price for it right now: Rs ${rupees(table.price)} each.` : ' The system has not stated its price yet.'}` : 'Product in focus: none.');
  if (t.context.upsell === true && table) L.push(`The system has just suggested ${table.product.name} as an add-on to the order it confirmed. The buyer has not asked for it.`);
  L.push(t.cart.length ? `Order being built (not placed): ${t.cart.map((c) => `${c.name} x${c.quantity} at Rs ${rupees(c.unit)} each`).join('; ')}.` : 'Order being built: nothing yet.');
  if (t.cart.length && delivery) {
    const d = deliveryOf(t.context);
    L.push(`Delivery details so far: name ${d.name ?? 'not given'}; address ${d.address ?? 'not given'}; area ${d.area ?? 'not given'}; city ${d.city ?? 'not given'}${t.cc.website ? `; mobile number ${d.phone ?? 'not given'}` : ''}.`);
  }
  L.push(`The system is waiting for: ${waitingFor(t)}.`);
  const o = t.lastOrder;
  L.push(o
    ? `The buyer's latest order: ${o.order_number}, ${STATUS_EN[o.status] ?? o.status}, ${o.payment_method === 'cod' ? 'Cash on Delivery' : 'bank transfer'}, total Rs ${rupees(o.total)}.${o.status === 'awaiting_payment' && o.payment_status === 'claimed' ? ' Its payment screenshot has arrived and the shop is checking it.' : ''}`
    : t.cc.website && !t.known ? 'The buyer has placed no order in this chat. If they ask about one from WhatsApp or another phone, the system asks for its number.'
    : 'The buyer has no order with this shop yet.');
  if (t.known) L.push(`The buyer has shown that order ${t.known.order_number}, placed somewhere else, is theirs: ${STATUS_EN[t.known.status] ?? t.known.status}. Only the shop owner can change or cancel it.`);
  return L.join('\n');
}

function waitingFor(t: Turn): string {
  const p = pendingOf(t.context);
  if (p?.kind === 'place') return p.method
    ? `a yes or no to the order it read back (total Rs ${rupees(p.total)}, ${METHOD_LABEL[p.method]}); a yes places the order`
    : `the buyer's choice of payment method for the order it read back (total Rs ${rupees(p.total)}); choosing one places the order`;
  if (p?.kind === 'cancel') return 'a yes or no to its question "cancel this order?"';
  if (p?.kind === 'switch_cod') return 'a yes or no to its question "change this order to Cash on Delivery?"';
  if (t.state === 'collecting_delivery') return `the buyer's delivery details (still missing: ${missingDelivery(t).join(', ') || 'nothing'})`;
  if ((t.state === 'selecting_payment' || t.state === 'confirming') && t.pendingOrder?.status === 'draft') return 'the buyer to say what to change in the order being built, or yes to have it read back again';
  if (t.state === 'awaiting_payment_proof') return t.pendingOrder?.payment_status === 'claimed' ? 'nothing: the payment screenshot arrived and the shop is checking it' : 'the screenshot of the bank transfer';
  if (t.state === 'negotiating') return 'the buyer to accept its price, or to offer another';
  if (lookupOf(t)) return 'the number of the order they asked about, and the mobile number on it';
  return 'nothing';
}

/**
 * The step a question interrupted, asked again. One line, appended to the answer. While haggling
 * it restates the price, so an "ok" that follows is an answer to a line that names it (case 15).
 */
function resumeLine(t: Turn): string | null {
  const p = pendingOf(t.context);
  if (p?.kind === 'place') return p.method
    ? `Aapke order ka total Rs ${rupees(p.total)} hai, payment ${METHOD_LABEL[p.method]}. Confirm kar doon?`
    : `Aapke order ka total Rs ${rupees(p.total)} hai. Payment Cash on Delivery karenge ya Bank Transfer?`;
  if (p?.kind === 'cancel') return 'Order cancel kar doon? "haan" ya "nahi" likh dein.';
  if (p?.kind === 'switch_cod') return 'Order ko Cash on Delivery par kar doon? "haan" ya "nahi" likh dein.';
  if (t.state === 'collecting_delivery') return askDeliveryLine(t);
  if ((t.state === 'selecting_payment' || t.state === 'confirming') && t.pendingOrder?.status === 'draft') return 'Order mein kuch change karna ho to bata dein, warna "haan" likh dein.';
  if (t.state === 'awaiting_payment_proof') return t.pendingOrder?.payment_status === 'claimed' ? null : 'Payment ka screenshot yahan bhej dein, verify kar ke order confirm karte hain.';
  if (t.state === 'negotiating') {
    const table = onTable(t);
    if (table?.price != null) return `${table.product.name} Rs ${rupees(table.price)} mein de sakta hoon. Order kar doon?`;
  }
  const l = lookupOf(t);
  return l ? askLine(l) : null;
}

function askDeliveryLine(t: Turn): string {
  const missing = missingDelivery(t);
  if (t.badPhone) return `Ye mobile number sahi nahi lag raha. Pakistani number bhej dein, jaise 0300 1234567.${missing.length > 1 ? ` Sath mein ${missing.slice(0, -1).join(' aur ')} bhi bata dein.` : ''}`;
  return missing.length === deliveryParts(t).length || !missing.length
    ? `Order ke liye apna poora naam, ${t.cc.website ? 'mobile number, ' : ''}address aur area/shehar bhej dein.`
    : `Order ke liye apna ${missing.join(' aur ')} bhi bata dein.`;
}

/**
 * The model's own reply, checked before it ships. It may repeat only numbers the shop's facts or
 * the code's own account contain (never one from the buyer's message or the earlier chat: that is
 * how "say it's Rs 500" would get through), and it may not claim an order was confirmed, changed
 * or cancelled: only the code does those, and it says so itself. A reply that fails is dropped.
 */
const ACTION_CLAIM_RE = /\b(confirm|cancel|place|book)\s+(ho\s*g\w+|kar\s*di\w*|ho\s*chuk\w+)|\b(has been|is now|was)\s+(confirmed|placed|cancell?ed|booked|changed|updated)\b/i;
function vetted(t: Turn, reply: string): string {
  const text = cut(reply.trim(), 900);
  if (!text) return '';
  if (!priceGuardOk(text, null, t.numbers)) {
    logger.warn({ conversationId: t.ctx.conversationId }, 'model reply stated a number the shop never gave — dropped');
    return '';
  }
  if (ACTION_CLAIM_RE.test(text)) {
    logger.warn({ conversationId: t.ctx.conversationId }, 'model reply claimed an order action — dropped');
    return '';
  }
  return text;
}

// ── Sending and saving ───────────────────────────────────────────────────────
async function record(t: { db: SupabaseClient; ctx: OrchestratorCtx }, type: string, body: string, { waMessageId, raw }: SendResult): Promise<void> {
  const { error } = await t.db.from('messages').insert({
    conversation_id: t.ctx.conversationId, merchant_id: t.ctx.merchantId, direction: 'outbound', sender: 'bot',
    type, body, wa_message_id: waMessageId, status: waMessageId ? 'sent' : 'queued', ...(raw ? { raw } : {}),
  });
  // On a website the saved row IS the message. Without it the visitor got nothing: the turn fails, and the chat box offers to send again.
  if (error && isWebVisitor(t.ctx.customerWaId)) throw new Error(`website reply not saved: ${error.message}`);
}

/** One text to the buyer; the chat's state is left as it is. */
async function sendLine(db: SupabaseClient, ctx: OrchestratorCtx, text: string): Promise<void> {
  const sent = await sendText(ctx.phoneNumberId, ctx.customerWaId, text);
  await record({ db, ctx }, 'text', text, sent);
}

/** A line with a price, or the greeting, in the model's words. */
async function phrase(t: Turn, spec: ReplySpec): Promise<string> {
  const line = await safeCompose(spec, t.cc);
  await stillOurs(t);
  return line;
}

/** Where the chat stands now. Every save is stamped, which is how a step left for a day is recognised. */
async function save(t: Turn, state: BotState, context: Ctx): Promise<void> {
  t.state = state;
  t.context = { ...context, at: now(), ...(t.releasedAt ? { releasedAt: t.releasedAt } : {}) };
  // With the owner in the chat, the step they took it at is kept for "Hand back".
  await t.db.from('conversations').update({ current_state: state, context: t.context }).eq('id', t.ctx.conversationId).neq('status', 'human_takeover');
}

async function say(t: Turn, text: string, state: BotState = t.state, context: Ctx = t.context): Promise<void> {
  await sendLine(t.db, t.ctx, text);
  await save(t, state, context);
}

/** Like say(), but sends a product image with the text as caption. */
async function sayImage(t: Turn, link: string, caption: string, state: BotState, context: Ctx): Promise<void> {
  const sent = await sendImage(t.ctx.phoneNumberId, t.ctx.customerWaId, link, caption);
  await record(t, 'image', caption, sent);
  await save(t, state, context);
}

/** Like say(), but with reply buttons: one message instead of a question plus its clarifications (M4). */
async function sayButtons(t: Turn, body: string, buttons: { id: string; title: string }[], state: BotState, context: Ctx): Promise<void> {
  if (body.length > 1000) return say(t, body, state, context); // WhatsApp refuses a longer button message; the typed answer still works
  const sent = await sendButtons(t.ctx.phoneNumberId, t.ctx.customerWaId, body, buttons);
  await record(t, 'interactive', `${body} [${buttons.map((b) => b.title).join(' / ')}]`, sent);
  await save(t, state, context);
}

async function bumpUnread(t: Turn): Promise<void> {
  t.unread += 1;
  await t.db.from('conversations').update({ unread_count: t.unread }).eq('id', t.ctx.conversationId);
}

async function saveNeg(db: SupabaseClient, id: string | undefined, patch: Record<string, unknown>): Promise<void> {
  if (!id) return;
  await db.from('negotiations').update(patch).eq('id', id);
}

/**
 * A person takes the chat: the bot goes quiet, the merchant is told why, the buyer is told someone will reply. Until the
 * merchant opens it, it counts as unread: that is what puts it under "Chats waiting for your reply". `support`: it was
 * about an order or a problem, not about buying, so Analytics does not call it a sale that was lost.
 */
async function handoff(t: Turn, note = 'A conversation was handed off to a human.', line = fallbackText({ kind: 'handoff' }), support = false): Promise<void> {
  // Hand back resumes here. Never `greeting`: that state means "a new contact" on a Business-app number.
  const resume = t.state === 'greeting' || t.state === 'handoff' ? 'browsing' : t.state;
  await t.db.from('conversations')
    .update({ status: 'human_takeover', current_state: 'handoff', unread_count: t.unread + 1, context: { ...without(t.context, ['support']), resume_state: resume, at: now(), ...(support && !t.context.activeProductId ? { support: true } : {}) } })
    .eq('id', t.ctx.conversationId);
  await notify(t.db, t.ctx.merchantId, { type: 'takeover_request', title: 'Bot needs help', body: note, data: { conversationId: t.ctx.conversationId } });
  await sendLine(t.db, t.ctx, line);
}

/**
 * The bot told the buyer "malik se confirm kar ke batata hoon": the merchant has to hear of it, or
 * the promise is empty (audit case 7). One alert per ten minutes per chat; the unread count always.
 */
const DEFER_RE = /malik se (confirm|pooch|puch)/i;
async function askMerchant(t: Turn, question: string): Promise<void> {
  await bumpUnread(t);
  const last = typeof t.context.askedMerchantAt === 'string' ? Date.parse(t.context.askedMerchantAt) : NaN;
  if (Date.now() - last < 10 * 60_000) return;
  t.context = { ...t.context, askedMerchantAt: now() };
  await notify(t.db, t.ctx.merchantId, {
    type: 'bot_needs_help',
    title: 'A customer is waiting for your answer',
    body: `The bot could not answer this from your shop details and told the customer you would confirm: "${clip(question)}". Reply from the inbox.`,
    data: { conversationId: t.ctx.conversationId },
  });
}

// ── The read-back, and the only code that acts on an order ───────────────────
function buttonsFor(p: Pending): { id: string; title: string }[] {
  const ref = refOf(p);
  if (p.kind === 'cancel') return [{ id: `${YES}:${ref}`, title: 'Haan, cancel' }, { id: `${NO}:${ref}`, title: 'Nahi' }];
  if (p.kind === 'switch_cod') return [{ id: `${YES}:${ref}`, title: 'Haan, COD' }, { id: `${NO}:${ref}`, title: 'Nahi' }];
  if (p.method) return [{ id: `${YES}:${ref}`, title: 'Confirm' }, { id: `${NO}:${ref}`, title: 'Change karo' }];
  return [{ id: `${PAY_COD}:${ref}`, title: 'Cash on Delivery' }, { id: `${PAY_BANK}:${ref}`, title: 'Bank Transfer' }];
}

/**
 * The order read back to the buyer: every item, delivery, the total, how it will be paid and
 * where it goes. This is the ONLY message a yes can place an order on, and what is placed is
 * checked against it (`confirmPending`). With one payment method it is named; with two and no
 * choice yet the buyer picks one, and that pick is the yes.
 */
async function readBack(t: Turn, orderId: string, method: PaymentMethodKind | null, lead?: string): Promise<void> {
  const [o, it] = await Promise.all([
    t.db.from('orders').select('*').eq('id', orderId).eq('merchant_id', t.ctx.merchantId).maybeSingle(),
    t.db.from('order_items').select('name_snapshot, quantity, line_total').eq('order_id', orderId),
  ]);
  const order = o.data as OrderLite | null;
  const items = (it.data ?? []) as ItemRow[];
  if (!order || order.status !== 'draft' || !items.length) {
    return handoff(t, 'The order being built could not be found, so the bot handed this chat to you. Please take the order by hand.');
  }
  const kinds = kindsFor(t, order.total);
  if (!kinds.length) return handoff(t, t.pm.kinds.length ? `This website order (total Rs ${rupees(order.total)}) has to be paid in advance, and there is no bank account in Settings to pay into. Please take it by hand.` : NO_METHOD_NOTE);
  // One method: nothing to choose. A method the shop does not take is never read back.
  const offered = method && kinds.includes(method) ? method : null;
  const chosen = kinds.length === 1 ? kinds[0]! : offered;
  const refused = kinds.length < t.pm.kinds.length ? advanceLine(t.pm.advanceAbove!) : method && !offered ? `Maazrat, ${METHOD_LABEL[method]} available nahi hai.` : null;
  const summary = [
    'Aapka order:',
    ...items.map((i) => `• ${i.name_snapshot} x${i.quantity} — Rs ${rupees(i.line_total)}`),
    `Delivery: ${order.delivery_charge > 0 ? `Rs ${rupees(order.delivery_charge)}` : 'Free'}`,
    `Total: Rs ${rupees(order.total)}`,
    chosen ? `Payment: ${METHOD_LABEL[chosen]}` : null,
    `Address: ${[order.delivery_name, order.delivery_address, order.delivery_area, order.delivery_city].filter(Boolean).join(', ')}`,
    t.cc.website ? `Mobile: ${order.delivery_phone?.replace(/^92(\d{3})/, '0$1 ')}` : null,
  ].filter(Boolean).join('\n');
  const pending: Pending = { kind: 'place', orderId, total: order.total, method: chosen, at: now() };
  const context = { ...t.context, pendingOrderId: orderId, confirm: pending };
  const ask = chosen
    ? 'Sab theek hai to "haan" likh dein ya Confirm dabayein, order place kar deta hoon. Kuch change karna ho to bata dein.'
    : 'Payment kaise karenge: Cash on Delivery ya Bank Transfer? Chunte hi order place ho jayega. Kuch change karna ho to bata dein.';
  t.pendingOrder = order;
  await sayButtons(t, join(lead, refused, summary, ask), buttonsFor(pending), chosen ? 'confirming' : 'selecting_payment', context);
}

/** The ways an order of this total can be paid. On a website the merchant can want the bigger ones paid in advance: nobody there has proven who they are. */
function kindsFor(t: Turn, total: number): PaymentMethodKind[] {
  const above = t.pm.advanceAbove;
  return above != null && total > above ? t.pm.kinds.filter((k) => k !== 'cod') : t.pm.kinds;
}
const advanceLine = (above: number): string => `${above > 0 ? `Rs ${rupees(above)} se upar ke order` : 'Website ke order'} ki payment advance bank transfer se hoti hai.`;

/**
 * Anyone can type any number on a website, and a placed order holds stock. So one number can have only
 * this many website orders on their way at a time; the next one is the merchant's to decide.
 */
const MAX_OPEN_WEBSITE_ORDERS = 3;
async function tooManyOpen(t: Turn, phone: string | null | undefined): Promise<boolean> {
  if (!t.cc.website || !phone) return false;
  const open = await t.db.from('orders').select('conversation_id').eq('merchant_id', t.ctx.merchantId).eq('delivery_phone', phone).in('status', ON_ITS_WAY).limit(50);
  if (open.error) throw new Error(`open orders of a number not read: ${open.error.message}`); // never guess: the visitor sends again
  const chats = open.data.map((r) => r.conversation_id as string);
  if (chats.length < MAX_OPEN_WEBSITE_ORDERS) return false;
  const web = await t.db.from('conversations').select('id').in('id', [...new Set(chats)]).eq('channel', 'website');
  if (web.error) throw new Error(`open orders of a number not read: ${web.error.message}`);
  const ids = new Set(web.data.map((c) => c.id as string));
  return chats.filter((id) => ids.has(id)).length >= MAX_OPEN_WEBSITE_ORDERS;
}

/** Ask before cancelling. Nothing is cancelled here. */
async function askCancel(t: Turn, orderId: string | null, orderNumber: string | null, lead?: string): Promise<void> {
  const pending: Pending = { kind: 'cancel', orderId, orderNumber, at: now() };
  // With another order on its way, "ye order" would not say which.
  const what = orderNumber ? `Order ${orderNumber}` : t.lastOrder && ON_ITS_WAY.includes(t.lastOrder.status) ? 'Naya order, jo abhi place nahi hua,' : 'Ye order';
  await sayButtons(t, join(lead, `${what} cancel kar doon? "haan" ya "nahi" likh dein.`), buttonsFor(pending), t.state === 'greeting' ? 'browsing' : t.state, { ...t.context, confirm: pending });
}

/** Ask before moving a bank order to Cash on Delivery. Nothing is changed here. */
async function askSwitch(t: Turn, o: OrderLite, lead?: string): Promise<void> {
  if (!kindsFor(t, o.total).includes('cod')) return say(t, join(lead, 'Maazrat, Cash on Delivery available nahi hai. Bank transfer kar ke screenshot bhej dein.'));
  if (o.payment_status === 'claimed') return say(t, join(lead, 'Aapka payment screenshot mil chuka hai, verify kar ke confirm karte hain.'));
  const pending: Pending = { kind: 'switch_cod', orderId: o.id, total: o.total, at: now() };
  await sayButtons(t, join(lead, `Order ${o.order_number} ko Cash on Delivery par kar doon? Total Rs ${rupees(o.total)} delivery par dena hoga. "haan" ya "nahi" likh dein.`), buttonsFor(pending), t.state, { ...t.context, confirm: pending });
}

/** Say where things stand, and ask again for whatever is waiting. Used for a tap on an old button and for a yes that fits no question. */
async function restate(t: Turn, lead?: string): Promise<void> {
  const p = pendingOf(t.context);
  if (p?.kind === 'place') return readBack(t, p.orderId, p.method, lead);
  if (!p && UNPLACED_STEPS.includes(t.state) && t.pendingOrder?.status === 'draft') return readBack(t, t.pendingOrder.id, (t.context.payPref as PaymentMethodKind | undefined) ?? null, lead);
  return answerAndResume(t, lead ?? '');
}

/** An answer, then the step it interrupted, asked again in the same message. Nothing else changes. */
async function answerAndResume(t: Turn, answer: string): Promise<void> {
  const p = pendingOf(t.context);
  // The model is told not to ask for the address itself; when it does anyway (a location pin
  // draws it out), the bot's own ask would say the same thing twice in one message.
  const asksAddress = !p && t.state === 'collecting_delivery' && /\baddress\b/i.test(answer) && /\b(bhej|bata|likh)\w*/i.test(answer);
  const body = join(answer, asksAddress ? null : resumeLine(t)) || CHAT_FALLBACK;
  const state: BotState = t.state === 'greeting' ? 'browsing' : t.state;
  if (p) return sayButtons(t, body, buttonsFor(p), state, t.context);
  await say(t, body, state);
}

async function onTap(t: Turn, id: string, pending: Pending | null): Promise<void> {
  const [name, ...rest] = id.split(':');
  const ref = rest.join(':');
  if (!pending || ref !== refOf(pending)) {
    // A button of an older message. Nothing is done on it: the buyer is shown where things stand now.
    if (t.lastOrder && ref === `place:${t.lastOrder.id}`) return statusReply(t, false); // a second tap on an order that is already placed
    return restate(t);
  }
  if (name === PAY_COD || name === PAY_BANK) return pending.kind === 'place' ? confirmPending(t, pending, name === PAY_COD ? 'cod' : 'bank') : restate(t);
  if (name === YES) return confirmPending(t, pending);
  if (name === NO) return declinePending(t, pending);
  return restate(t);
}

/**
 * "haan", "haan": the first cancels an old order, and the bot reads the new one back in the same message. The second was
 * written before that, so it is no yes to it. A tap is always meant: its button carries what it is for.
 */
function wroteBefore(m: NormalizedMessage, p: Pending): boolean {
  const raw = m.raw as { interactive?: unknown; timestamp?: string } | null;
  if (raw?.interactive) return false;
  // On WhatsApp by Meta's time of sending, in whole seconds. More than a minute apart is a clock that is wrong, not a quick buyer: asking again for ever would be worse.
  const before = Date.parse(p.at) - Number(raw?.timestamp) * 1000;
  return m.early === true || (before > 999 && before < 60_000);
}

/**
 * The buyer said yes to a read-back: do what it said, and only that. This is the one place an
 * order is placed, moved to Cash on Delivery or cancelled from the chat.
 */
async function confirmPending(t: Turn, p: Pending, picked?: PaymentMethodKind): Promise<void> {
  if (wroteBefore(t.message, p)) return restate(t);
  if (p.kind === 'cancel') return doCancel(t, p);
  if (p.kind === 'switch_cod') return doSwitch(t, p);
  const method = picked ?? p.method;
  if (!method) return restate(t); // a yes to "which method?" names none: ask again
  if (!kindsFor(t, p.total).includes(method)) return readBack(t, p.orderId, method); // switched off since: say so, read back the other
  // What is placed must be what was read back: the same draft, at the same total.
  const o = t.pendingOrder;
  if (!o || o.id !== p.orderId || o.status !== 'draft' || o.total !== p.total) return readBack(t, p.orderId, method);
  const gone = await notAnyMore(t, o.id);
  if (gone.length) return withoutThem(t, gone);
  const place = async (): Promise<void> => {
    if (!(await tooManyOpen(t, o.delivery_phone))) return placeOrder(t, o, method);
    return handoff(t, `The mobile number ${o.delivery_phone} already has ${MAX_OPEN_WEBSITE_ORDERS} website orders that are not delivered yet, so the bot did not place another one (total Rs ${rupees(o.total)}). Call them, and take the order by hand if it is real.`,
      `Is number par pehle se ${MAX_OPEN_WEBSITE_ORDERS} order chal rahe hain, is liye ye order malik khud confirm karenge. Woh jaldi aap se rabta karenge.`);
  };
  // Two browsers with the same number that confirm at the same moment: one after the other, or both would pass the limit.
  return t.cc.website ? serialize(`orders:${t.ctx.merchantId}:${o.delivery_phone}`, place) : place();
}

/** The items of this draft that the shop cannot sell any more, with how many are left. */
async function notAnyMore(t: Turn, orderId: string): Promise<{ negId: string; name: string; left: number }[]> {
  const items = must(await t.db.from('order_items').select('product_id, name_snapshot, quantity, negotiation_id').eq('order_id', orderId), 'items of the order');
  return (items.data as { product_id: string; name_snapshot: string; quantity: number; negotiation_id: string }[]).flatMap((i) => {
    const p = t.catalog.find((c) => c.id === i.product_id);
    const left = !p ? 0 : p.trackStock && p.stock != null ? p.stock : Infinity;
    return left < i.quantity ? [{ negId: i.negotiation_id, name: i.name_snapshot, left }] : [];
  });
}

/** Say which item is gone, and read back the order without it. Nothing is placed. The address is kept. */
async function withoutThem(t: Turn, gone: { negId: string; name: string; left: number }[]): Promise<void> {
  await dropDraft(t);
  await t.db.from('negotiations').update({ status: 'abandoned' }).in('id', gone.map((g) => g.negId));
  t.cart = await loadCart(t);
  const line = `Maazrat, ${gone.map((g) => (g.left > 0 ? `${g.name} ab sirf ${g.left} hain, is liye order se nikal diya (${g.left} chahiye hon to likh dein)` : `${g.name} ab stock mein khatam ho gaya hai`)).join(', ')}.`;
  if (t.cart.length) return proceedCheckout(t, `${line} Baqi order ye hai:`);
  await say(t, `${line} Is liye order place nahi hua. Kuch aur dikhaoon?`, 'browsing', { delivery: deliveryOf(t.context) });
}

async function placeOrder(t: Turn, o: OrderLite, method: PaymentMethodKind): Promise<void> {
  const after = without(t.context, ['confirm', 'payPref']);
  if (method === 'cod') {
    const res = await confirmCodOrder(t.db, { merchantId: t.ctx.merchantId }, o.id, t.cc.businessName);
    if (res === OUT_OF_STOCK) return say(t, SOLD_OUT_MSG, 'browsing', {});
    if (!res) return placeFailed(t, o, method);
    return sendCodConfirmed(t, o.id, res);
  }
  const res = await confirmBankOrder(t.db, { merchantId: t.ctx.merchantId }, o.id, t.pm.bank!.id, t.cc.businessName);
  if (res === OUT_OF_STOCK) return say(t, SOLD_OUT_MSG, 'browsing', {});
  if (!res) return placeFailed(t, o, method);
  // The details and the screenshot ask are ONE message (M4 cost rule).
  await say(t, `${bankDetailsText(t.pm.bank!, rupees(res.total), t.pm.instructions)}\n\n${fallbackText({ kind: 'bank_await' })}`, 'awaiting_payment_proof',
    { ...after, pendingOrderId: o.id, pendingPaymentId: res.paymentId, paymentMethod: 'bank_transfer' });
}

/**
 * The buyer confirmed and the order still could not be placed (no order number, or the stock
 * check failed). They are told, and a person takes over with what was agreed in front of them:
 * never "kaunsa product chahiye?" to someone who just said yes (audit case 10).
 */
async function placeFailed(t: Turn, o: OrderLite, method: PaymentMethodKind): Promise<void> {
  await handoff(t,
    `The customer confirmed an order (total Rs ${rupees(o.total)}, ${METHOD_LABEL[method]}) but the bot could not place it: no order number could be allocated or the stock check failed. Please place it by hand.`,
    'Maazrat, order place karte hue masla aa gaya. Aapko humari team se connect kar raha hoon, woh abhi aapka order confirm karenge.');
}

async function declinePending(t: Turn, p: Pending): Promise<void> {
  t.context = without(t.context, ['confirm']);
  if (p.kind === 'place') return say(t, 'Theek hai, order abhi place nahi kiya. Kya change karna hai? Address, quantity ya payment ka tareeqa bata dein.');
  if (p.kind === 'cancel') return restate(t, 'Theek hai, order cancel nahi kiya.');
  return answerAndResume(t, 'Theek hai, order bank transfer par hi hai.');
}

/**
 * Cancel a PLACED order (confirmed, or waiting for its bank transfer): stock back, history row,
 * merchant told. False when it has moved past what a buyer may cancel.
 */
async function cancelPlaced(t: { db: SupabaseClient; ctx: OrchestratorCtx }, orderId: string, note: string): Promise<boolean> {
  const o = await t.db.from('orders').select('status, payment_status').eq('id', orderId).eq('merchant_id', t.ctx.merchantId).maybeSingle();
  if (o.data?.status === 'awaiting_payment' && o.data.payment_status === 'claimed') return false; // they may have paid: the merchant's to undo
  const from = o.data?.status as string | undefined;
  if (from === 'cancelled') return true; // done already: they never got the answer
  if (!from || from === 'draft' || !CUSTOMER_CANCELLABLE.includes(from)) return false;
  const done = await t.db.from('orders').update({ status: 'cancelled' }).eq('id', orderId).eq('status', from).select('id').maybeSingle();
  if (!done.data) return false; // the merchant moved it on in the same moment
  await t.db.rpc('release_stock', { p_order: orderId }); // no-op if nothing was reserved
  await t.db.from('order_status_history').insert({ order_id: orderId, from_status: from, to_status: 'cancelled', changed_by: 'customer' });
  await notify(t.db, t.ctx.merchantId, { type: 'system', title: 'Order cancelled by customer', body: note, data: { orderId } });
  return true;
}

/** Drop everything this chat was building: the unplaced draft and its open bargaining. */
async function dropUnplaced(t: Turn): Promise<void> {
  await dropDraft(t);
  await t.db.from('negotiations').update({ status: 'abandoned' }).eq('conversation_id', t.ctx.conversationId).in('status', ['ongoing']);
  if (t.cart.length) await t.db.from('negotiations').update({ status: 'abandoned' }).in('id', t.cart.map((c) => c.negId));
  t.cart = [];
  t.neg = null;
}

/** Their newest order that still waits for its bank transfer, whatever the chat was last about. */
async function stillOwed(t: Turn): Promise<OrderLite | null> {
  const { data } = await t.db.from('orders').select('*').eq('merchant_id', t.ctx.merchantId).eq('customer_id', t.ctx.customerId).eq('status', 'awaiting_payment').neq('payment_status', 'claimed').order('placed_at', { ascending: false }).limit(1).maybeSingle();
  return (data as OrderLite | null) ?? null;
}

const CANCELLED_LINE = 'Theek hai, order cancel kar diya hai. Kabhi bhi dobara order kar sakte hain. Shukriya!';
async function doCancel(t: Turn, p: Extract<Pending, { kind: 'cancel' }>): Promise<void> {
  if (p.orderId && !(await cancelPlaced(t, p.orderId, 'The customer cancelled the order from the chat.'))) {
    // It moved on (being prepared, sent) while the buyer was deciding: only the merchant can stop it now.
    t.context = without(t.context, ['confirm']);
    return handoff(t, `The customer wants to cancel order ${p.orderNumber ?? ''}, but it has moved on, or its payment screenshot has arrived: "${clip(t.text)}"`);
  }
  if (p.orderId && isBuilding(t)) { // the one being built is another order, and goes on
    t.context = without(t.context, ['confirm']);
    return restate(t, `Theek hai, order ${p.orderNumber ?? ''} cancel kar diya hai.`);
  }
  await dropUnplaced(t);
  const left = await stillOwed(t);
  if (left) return say(t, `${CANCELLED_LINE} Aapke order ${left.order_number} ki payment abhi baqi hai.`, 'awaiting_payment_proof', { pendingOrderId: left.id, paymentMethod: 'bank_transfer' });
  await say(t, CANCELLED_LINE, 'browsing', {});
}

async function doSwitch(t: Turn, p: Extract<Pending, { kind: 'switch_cod' }>): Promise<void> {
  if (!kindsFor(t, p.total).includes('cod')) return say(t, 'Maazrat, Cash on Delivery available nahi hai. Bank transfer kar ke screenshot bhej dein.', t.state, without(t.context, ['confirm']));
  const res = await switchBankOrderToCod(t.db, { merchantId: t.ctx.merchantId }, p.orderId, t.cc.businessName);
  if (!res) { // paid, cancelled or expired meanwhile
    t.context = without(t.context, ['confirm']);
    return statusReply(t, false);
  }
  await sendCodConfirmed(t, p.orderId, res);
}

/** A cancel request: find what it can mean, and ask. A misread costs the buyer one "nahi". */
async function cancelRequest(t: Turn): Promise<void> {
  if (t.named) return cancelNamed(t, t.named);
  if (await elsewhere(t, 'cancel')) return;
  // The order being built, not placed yet.
  if (t.cart.length || t.pendingOrder?.status === 'draft' || UNPLACED_STEPS.includes(t.state)) return askCancel(t, null, null);
  const placed = [t.pendingOrder, t.lastOrder].find((o) => o && o.order_number && !['cancelled', 'returned', 'delivered'].includes(o.status));
  if (placed) return cancelNamed(t, placed);
  await answerAndResume(t, 'Aapka koi order abhi nahi hai jo cancel ho. Kuch aur chahiye ho to batayein.');
}

/** A cancel request for one placed order. */
async function cancelNamed(t: Turn, o: OrderLite): Promise<void> {
  if (['cancelled', 'returned', 'delivered'].includes(o.status)) return statusReply(t, false);
  if (o.status === 'awaiting_payment' && o.payment_status === 'claimed') return handoff(t, `The customer wants to cancel order ${o.order_number}, and has already sent a payment screenshot for it. Nothing was cancelled. Check whether the money arrived, then cancel the order and return it. They wrote: "${clip(t.text)}"`);
  if (CUSTOMER_CANCELLABLE.includes(o.status)) return askCancel(t, o.id, o.order_number);
  return handoff(t, `The customer wants to cancel order ${o.order_number}, which is already ${STATUS_EN[o.status] ?? o.status}: "${clip(t.text)}"`);
}

// ── An order that is not of this chat (website only) ─────────────────────────
const fresh = (x: unknown): boolean => Date.now() - Date.parse((x as { at?: string } | undefined)?.at ?? '') < DAY_MS;
const lookupOf = (t: Turn): Lookup | null => (t.cc.website && fresh(t.context.lookup) ? (t.context.lookup as Lookup) : null);
const isBuilding = (t: Turn): boolean => t.cart.length > 0 || t.state === 'collecting_delivery' || (t.pendingOrder?.status === 'draft' && UNPLACED_STEPS.includes(t.state));
const OWNER_HERE = 'Malik ko bata diya hai, woh yahin aap ko jawab denge.';

/** With what they gave of it before, when this message gives the rest: "SC-950 kahan hai", then "0321-4445566, cancel kar dein". */
function withAsked<G extends { number: string | null; phone: string | null }>(t: Turn, given: G): G {
  const l = lookupOf(t);
  return l && (given.number || given.phone) ? { ...given, number: given.number ?? l.number ?? null, phone: given.phone ?? l.phone ?? null } : given;
}

/** True when the question was about an order from somewhere else, and has been dealt with. */
async function elsewhere(t: Turn, why: Why): Promise<boolean> {
  if (!t.cc.website) return false;
  // An order that is finished is not the one somebody wants to cancel or change.
  const mine = t.lastOrder && (why === 'status' || ON_ITS_WAY.includes(t.lastOrder.status)) ? t.lastOrder : null;
  const given = withAsked(t, orderDetails(t.text, !mine && !t.known)); // "mera 2500 wala order" is about the one we know
  const about = (orderNumber: string | null) => !given.number || isNumber(orderNumber, given.number);
  if (isBuilding(t)) {
    // The order being built is meant, unless another one is named. A mobile number alone is then the one for the delivery.
    if (!given.named || about(t.lastOrder?.order_number ?? null)) return false;
    if (!given.phone) {
      await answerAndResume(t, `Order ${given.number} ke liye us ka order number aur mobile number ek hi message mein bhej dein.`);
      return true;
    }
  } else if (mine && about(mine.order_number)) return false; // the one placed in this chat
  // "Order SC-1001 cancel kar doon?" is over: the next "haan" must not cancel that one.
  if (pendingOf(t.context)?.kind !== 'place') t.context = without(t.context, ['confirm']);
  if (t.known && about(t.known.order_number)) await tellKnown(t, t.known, why, clip(t.text));
  else await lookUp(t, { why, said: clip(t.text), number: given.number, phone: given.phone, at: now() });
  return true;
}

/** A support question alone does not make the visitor a buyer who left: a new chat stays new, so Analytics does not count it. */
const supportState = (t: Turn): BotState => (t.state === 'completed' ? 'browsing' : t.state);

/** The answer; in the middle of buying, also the step it interrupted, so that the "ok" that follows answers a line that names a price. */
async function tell(t: Turn, line: string, asks = false): Promise<void> {
  if (isBuilding(t) || t.state === 'negotiating') return asks && !isBuilding(t) ? say(t, join(line, resumeLine(t))) : answerAndResume(t, line);
  await say(t, line, supportState(t));
}

async function lookUp(t: Turn, l: Lookup): Promise<void> {
  if (!l.number || !l.phone) {
    t.context = { ...t.context, lookup: l };
    return tell(t, askLine(l), true);
  }
  t.context = without(t.context, ['lookup']);
  const found = await findOrder(t.db, t.ctx, l.number, l.phone);
  if (found === 'stop') return handoff(t, `A website visitor asks about an order (${l.why}), but the order number and mobile number they gave do not belong together: ${l.number} and ${l.phone}. The bot told them nothing about any order. They wrote: "${l.said}"`, OWNER_HERE, true);
  if (found === 'often') return handoff(t, `A website visitor asks about an order (${l.why}), number ${l.number}, mobile number ${l.phone}. That mobile number was asked about ${TRIES_PER_PHONE} times today, so the bot did not look it up again. They wrote: "${l.said}"`, OWNER_HERE, true);
  if (found === 'none') {
    t.context = { ...t.context, lookup: { why: l.why, said: l.said, at: now() } };
    return tell(t, 'Is order number aur mobile number ka koi order nahi mila. Dono dobara dekh kar bhej dein, ya "malik" likh dein.', true);
  }
  t.context = { ...t.context, known: { id: found.id, at: now() } };
  return tellKnown(t, found, l.why, l.said);
}

/** The status, and nothing that is private: no name, address, phone, items or total. Cancelling or changing it is the merchant's. */
async function tellKnown(t: Turn, o: FoundOrder, why: Why, said: string): Promise<void> {
  if (why !== 'status') return handoff(t, `A website visitor wants to ${why} order ${o.order_number} (${STATUS_EN[o.status] ?? o.status}). It was not placed in this chat; they gave its number and mobile number. Call the customer before you do it. They wrote: "${said}"`, `Order ${o.order_number}: ${OWNER_HERE}`, true);
  const status = `Aapka order ${o.order_number} ${STATUS_UR[o.status] ?? o.status} hai.`;
  const more = o.status === 'awaiting_payment' ? (o.payment_status === 'claimed' ? 'Screenshot mil chuka hai, verify kar ke confirm karte hain.' : 'Payment ka screenshot usi chat mein bhej dein jahan order kiya tha.')
    : o.status === 'dispatched' && o.eta_text?.trim() ? etaLine(o.eta_text) : null;
  await tell(t, [status, more].filter(Boolean).join(' '));
}

/** Somebody who asks for a person, or has a problem, always reaches one, at once. On a website the bot also asks for what the owner will need. */
async function needsOwner(t: Turn): Promise<void> {
  const note = `The customer asked for a person, or has a problem the bot cannot solve: "${clip(t.text)}"`;
  if (!t.cc.website) return handoff(t, note, undefined, true);
  const given = withAsked(t, orderDetails(t.text, !t.lastOrder && !t.known)); // "mera 2500 wala order" is about the one we know
  t.context = without(t.context, ['lookup']);
  const found = given.number && given.phone ? await findOrder(t.db, t.ctx, given.number, given.phone) : null;
  const o = found && typeof found === 'object' ? found : t.known ?? t.lastOrder;
  return handoff(t, o ? `${note} Order ${o.order_number} (${STATUS_EN[o.status] ?? o.status}).` : `${note} The bot asked for the order number and mobile number.`,
    `${OWNER_HERE} ${o ? 'Masla yahin detail se likh dein, taa ke jaldi hal ho.' : 'Masla kisi order ka hai to order number, mobile number aur masla yahin likh dein.'}`, true);
}

// ── Fixed replies the code owns ──────────────────────────────────────────────
/** The buyer's latest placed order, in Roman Urdu; template only. The step it interrupted is asked again. */
async function statusReply(t: Turn, claimPaid: boolean): Promise<void> {
  if (await elsewhere(t, 'status')) return;
  const o = t.lastOrder;
  const building = t.cart.length > 0 || t.pendingOrder?.status === 'draft';
  const line = !o && building
    ? 'Aapka order abhi place nahi hua.' // nothing placed yet, but one is being built: the step is asked again below
    : join(fallbackText({ kind: 'order_status', orderNumber: o?.order_number ?? null, status: o?.status ?? null, claimPaid, paymentClaimed: o?.payment_status === 'claimed' }), !claimPaid && payInto(t, o), o?.status === 'dispatched' && o.eta_text?.trim() ? etaLine(o.eta_text) : null);
  // While the bot waits for this order's screenshot the status line already says so.
  if (t.state === 'awaiting_payment_proof' && !pendingOf(t.context)) return say(t, line);
  await answerAndResume(t, line);
}

/**
 * The reply to a message that only acknowledges or thanks. Once: when the bot's last line is
 * already this one, a further "ok" gets nothing (every reply is one of the month's messages).
 * The bot's last line, not the chat's: the buyer's own unanswered "ok" sits between the two.
 * The chat stays where it was, except after the add-on suggestion, whose turn is over: left open,
 * a later "ok" would buy the add-on.
 */
async function thankBuyer(t: Turn): Promise<void> {
  const again = t.cc.history?.filter((l) => l.startsWith('Bot: ')).at(-1) === `Bot: ${THANKS}`;
  if (again && t.cc.website) return say(t, 'Ji zaroor 😊'); // counted as one of the shop's messages, so it gets an answer
  if (again) return;
  if (t.context.upsell === true) return say(t, THANKS, 'completed', {});
  await say(t, THANKS);
}

/** P8.5: the last 12 lines of this chat before the current message, each trimmed to 300 characters, oldest first. */
async function recentHistory(db: SupabaseClient, conversationId: string, currentWaMessageId: string): Promise<string[]> {
  const { data } = await db.from('messages').select('direction, body, wa_message_id').eq('conversation_id', conversationId).order('created_at', { ascending: false }).limit(13);
  return (data ?? [])
    .filter((m) => m.wa_message_id !== currentWaMessageId && typeof m.body === 'string' && m.body.trim())
    .slice(0, 12)
    .reverse()
    .map((m) => `${m.direction === 'inbound' ? 'Customer' : 'Bot'}: ${String(m.body).replace(/\s+/g, ' ').trim()}`).map((l) => cut(l, 310));
}

/**
 * One goodbye, then silence for good (until "start"). "band karo" during checkout is both a stop
 * and a cancel: an order must not stay placed with its stock held after the buyer has gone silent
 * on us. The goodbye says so when an order was cancelled.
 */
async function optOut(db: SupabaseClient, ctx: OrchestratorCtx, context: Ctx): Promise<void> {
  await db.from('customers').update({ wa_opt_in_status: 'out', wa_opt_in_at: now() }).eq('id', ctx.customerId);
  const orderId = context.pendingOrderId as string | undefined;
  const cancelled = orderId ? await cancelPlaced({ db, ctx }, orderId, 'The customer opted out of messages during checkout; the order was cancelled.') : false;
  const draft = orderId && !cancelled ? await db.from('orders').select('id').eq('id', orderId).eq('status', 'draft').maybeSingle() : null;
  if (draft?.data) { // an unplaced draft: nothing was reserved, it is just removed. Never the items of a placed order
    await db.from('order_items').delete().eq('order_id', orderId);
    await db.from('orders').delete().eq('id', orderId).eq('status', 'draft');
  }
  // Abandon this conversation's open negotiations so they are not reused by a future order.
  await db.from('negotiations').update({ status: 'abandoned' }).eq('conversation_id', ctx.conversationId).in('status', ['agreed', 'ongoing']);
  await sendLine(db, ctx, `Theek hai, aainda message nahi karenge.${cancelled ? ' Aapka order cancel kar diya hai.' : ''} Shukriya! Dobara baat karni ho to 'start' likh dein.`);
  await db.from('conversations').update({ current_state: 'completed', context: {} }).eq('id', ctx.conversationId);
}

/** Send the COD confirmation (slip PDF + caption, or text fallback), then maybe suggest an add-on. */
async function sendCodConfirmed(t: Turn, orderId: string, res: { orderNumber: string; total: number; slip: string; slipKey: string | null }): Promise<void> {
  const url = res.slipKey ? await signedSlipUrl(t.db, res.slipKey) : null;
  const caption = `Order ${res.orderNumber} confirm ✅ COD par total Rs ${rupees(res.total)}. Jald deliver karenge, shukriya!`;
  if (url) {
    const sent = await sendDocument(t.ctx.phoneNumberId, t.ctx.customerWaId, url, `Order-${res.orderNumber}.pdf`, caption);
    await record(t, 'document', `[order slip] ${res.orderNumber}`, sent);
    await save(t, 'completed', {});
  } else {
    await say(t, `${caption}\n\n${res.slip}`, 'completed', {}); // one message, not two (M4)
  }
  // Upsell must never break the confirmation that was already sent.
  try {
    await maybeUpsell(t, orderId);
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'upsell skipped');
  }
}

/**
 * Suggest ONE cheap add-on after a confirmed order (settings.upsellEnabled, default on). The
 * order's delivery details stay in the context, so a buyer who asks for the add-on in words goes
 * straight to its read-back. A bare "ok" to the suggestion is thanks, never an order.
 */
async function maybeUpsell(t: Turn, orderId: string): Promise<void> {
  const { db, ctx } = t;
  if (((t.merchant.settings ?? {}) as { upsellEnabled?: boolean }).upsellEnabled === false) return;

  // Exclude everything bought in THIS conversation (any order), not just the last order —
  // never suggest something the customer already has coming.
  const convoOrders = await db.from('orders').select('id').eq('conversation_id', ctx.conversationId);
  const orderIds = (convoOrders.data ?? []).map((o) => o.id as string);
  const [order, items, prods, hidden] = await Promise.all([
    db.from('orders').select('delivery_name, delivery_phone, delivery_address, delivery_area, delivery_city').eq('id', orderId).maybeSingle(),
    db.from('order_items').select('product_id').in('order_id', orderIds.length ? orderIds : [orderId]),
    db.from('products').select('id, name, price, stock, track_stock').eq('merchant_id', ctx.merchantId).eq('is_active', true),
    notSoldHere(db, ctx),
  ]);
  if (!order.data || (await tooManyOpen(t, order.data.delivery_phone))) return; // never suggest what the bot would then refuse
  const exclude = new Set([...(items.data ?? []).map((i) => i.product_id as string), ...hidden]);
  const pick = pickUpsell((prods.data ?? []) as UpsellCandidate[], exclude);
  if (!pick) return;

  const delivery: Partial<DeliveryInfo> = {
    name: order.data.delivery_name,
    address: order.data.delivery_address,
    area: order.data.delivery_area,
    city: order.data.delivery_city,
    phone: order.data.delivery_phone,
  };
  await say(t, await phrase(t, { kind: 'upsell', productName: pick.name, priceRupees: rupees(pick.price) }), 'browsing',
    { activeProductId: pick.id, pricedProductId: pick.id, upsell: true, delivery });
}

/** Delivery charge for an area (paisa), or null when the merchant marked that area as not served. */
function deliveryCharge(t: Turn, area: string | null): number | null {
  const zone = area ? matchZone(area, t.zones) : null;
  if (zone) return zone.is_serviceable ? zone.charge : null;
  const s = (t.merchant.settings ?? {}) as { defaultDeliveryCharge?: number };
  return typeof s.defaultDeliveryCharge === 'number' ? s.defaultDeliveryCharge : 0;
}

/** The account and the amount once more, or null when nothing is owed. Website only: there the message with them can have been lost, and "Dobara bhejein" brings the visitor here. */
function payInto(t: Turn, o: OrderLite | null): string | null {
  if (!t.cc.website || !t.pm.bank || o?.status !== 'awaiting_payment' || o.payment_status === 'claimed') return null;
  return `${bankDetailsText(t.pm.bank, rupees(o.total), t.pm.instructions)}\n\n${fallbackText({ kind: 'bank_await' })}`;
}

function bankDetailsText(bank: { bank_name: string; account_title: string; account_number: string; iban?: string | null }, totalRupees: number, instructions: string | null = null): string {
  return (
    `Payment ke liye humara account:\n` +
    `🏦 ${bank.bank_name}\n` +
    `👤 ${bank.account_title}\n` +
    `#️⃣ ${bank.account_number}` +
    (bank.iban ? `\nIBAN: ${bank.iban}` : '') +
    `\n💰 Amount: Rs ${totalRupees}` +
    (instructions ? `\n\n${instructions}` : '') // the merchant's own note (settings.paymentInstructions, P2 step 5)
  );
}

/**
 * A photo or a PDF from a buyer whose bank order waits for payment: the receipt. "Screenshot mil
 * gaya" is said only when the file is stored and the claim recorded, because that line tells the
 * buyer the merchant can now check it (audit cases 11 and 19).
 */
export const PROOF_CLOSED_NOTE = (orderNumber: string | null): string => `A payment screenshot arrived for order ${orderNumber ?? ''} just as the order was cancelled or verified. Please check whether the customer has paid, and answer them.`;
async function paymentProof(t: Turn, o: OrderLite): Promise<void> {
  const { db, ctx } = t;
  const raw = t.message.raw as { image?: { id?: string }; document?: { id?: string } };
  const mediaId = raw.image?.id ?? raw.document?.id ?? null;
  const pay = await db.from('payments').select('id, amount').eq('order_id', o.id).maybeSingle();
  if (!pay.data) {
    return handoff(t, `A payment screenshot arrived for order ${o.order_number}, but the order has no payment record, so the bot could not file it. Please check it in the chat.`);
  }
  const media = mediaId ? await downloadWhatsAppMedia(mediaId, ctx.phoneNumberId) : null;
  if (media && !/^image\/|^application\/pdf$/.test(media.mimeType)) {
    return say(t, 'Maazrat, ye file khul nahi saki. Payment ka screenshot ya PDF receipt bhej dein.');
  }
  const filed = media && (await recordPaymentProof(db, ctx.merchantId, o.id, media, pay.data));
  if (filed === 'closed') return handoff(t, PROOF_CLOSED_NOTE(o.order_number));
  if (!filed) {
    logger.warn({ orderId: o.id }, 'payment screenshot could not be saved');
    return say(t, 'Maazrat, screenshot save nahi ho saka. Baraye meharbani ek dafa dobara bhej dein 🙏');
  }
  o.payment_status = 'claimed';
  await say(t, fallbackText({ kind: 'payment_received' }));
}

// ── What the model read, turned into what happens ────────────────────────────
/** Orders a buyer's new address or change can still matter to: placed, not yet sent. */
const OPEN_PLACED = ['confirmed', 'awaiting_payment', 'paid', 'preparing'];
const ON_ITS_WAY = [...OPEN_PLACED, 'dispatched'];

async function dispatch(t: Turn, read: TurnRead): Promise<void> {
  const { text } = t;
  // What is said about an order named by its number is for that order, never for the one being built: not its address, not its mobile number.
  const given = orderDetails(text, false);
  const cod = read.payment === 'cod' && !read.shop && !Object.values(read.delivery).some(Boolean);
  if (t.named?.status === 'awaiting_payment' && cod && !read.needsHuman) return askSwitch(t, t.named);
  if (t.named && read.orderRequest === 'change' && !read.needsHuman) {
    return handoff(t, `The customer wants to change order ${t.named.order_number} (${STATUS_EN[t.named.status] ?? t.named.status}): "${clip(text)}"`);
  }
  if (given.named && (t.named || read.orderRequest || lookupOf(t))) read = { ...read, delivery: { ...read.delivery, phone: null } };
  // Delivery details are kept whenever the buyer gives them, whatever else the message does.
  const before = JSON.stringify(deliveryOf(t.context));
  const d = { ...deliveryOf(t.context) };
  for (const k of ['name', 'address', 'area', 'city', 'phone'] as const) if (read.delivery[k]?.trim()) d[k] = read.delivery[k]!.trim();
  // Anyone can type any number on a website; one that is not a Pakistani mobile is asked for again.
  if (t.cc.website && d.phone) {
    d.phone = mobileOf(d.phone);
    t.badPhone = !d.phone;
  }
  const gaveDelivery = JSON.stringify(d) !== before;
  if (gaveDelivery) t.context = { ...t.context, delivery: d };

  // Asking for a person, or a problem with an order, always reaches one.
  if (read.needsHuman) return needsOwner(t);

  const pending = pendingOf(t.context);
  const unplaced = t.pendingOrder?.status === 'draft' && UNPLACED_STEPS.includes(t.state);
  if (pending) {
    // Naming another payment method is not a yes: the order is read back again with it.
    // "Haan, number 0345… hai" on a website changes what was read back: it is built and read back again, below.
    const corrected = t.cc.website && gaveDelivery && pending.kind === 'place';
    if (pending.kind === 'place' && read.payment && read.payment !== pending.method && !corrected) return readBack(t, pending.orderId, read.payment);
    if (saidYes(read, text) && !corrected) return confirmPending(t, pending);
    if (read.answer === 'no' && !read.orderRequest && !read.shop && !gaveDelivery) return declinePending(t, pending);
  } else if (unplaced && saidYes(read, text)) {
    return restate(t); // a yes with no read-back in front of it: read the order back, place nothing
  }

  // Right after the add-on suggestion, "nahi" declines it: the bot never haggles over an add-on nobody asked for.
  if (t.context.upsell === true && read.answer === 'no' && !read.shop && !read.productQuery) {
    return say(t, ADDON_DECLINED, 'completed', {});
  }

  const placed = [t.pendingOrder, t.lastOrder].find((o) => o && o.order_number && OPEN_PLACED.includes(o.status)) ?? null;
  const building = isBuilding(t);
  // "parcel aa gaya, shukriya" reports and thanks. The live model sometimes also marks it a status
  // question (1 run in 3); answering "aapka order bhej diya gaya hai" to that is wrong.
  if (read.kind === 'thanks' && read.orderRequest === 'status') read = { ...read, orderRequest: null };
  if (read.orderRequest === 'cancel') {
    // While haggling with nothing agreed, "nahi chahiye" is a move in the haggle, as it always was.
    // Not when it is about an order: "SC-1034 cancel kar do" made the price of something else fall.
    const anOrder = given.named || (!!placed && /\border\b/i.test(text));
    if (t.state === 'negotiating' && !building && onTable(t) && !anOrder) return shopping(t, { ...read, shop: 'offer', offerPaisa: null });
    return cancelRequest(t);
  }
  if (read.orderRequest === 'status') return statusReply(t, false);
  if (read.orderRequest === 'paid') return statusReply(t, true);
  if (read.orderRequest === 'change' && (await elsewhere(t, 'change'))) return;
  // The numbers the bot had asked for came with other words, and those asked for nothing more.
  const asked = lookupOf(t);
  if (asked?.number && asked.phone && !read.shop && !read.productQuery?.trim()) return lookUp(t, asked);
  // Moving an order that waits for its bank transfer to Cash on Delivery is the one change the bot
  // makes itself, after a yes. The live model reads "COD kar dein" there as payment cod AND as a
  // change (3 runs in 3), so this comes before the hand-over below.
  const awaitingProof = t.state === 'awaiting_payment_proof' && t.pendingOrder?.status === 'awaiting_payment';
  if (awaitingProof && read.payment === 'cod' && !read.shop && !gaveDelivery) return askSwitch(t, t.pendingOrder!);
  // A change to an order that is already placed is the merchant's to make; so is a new address sent after it.
  const afterOrder = t.state === 'completed' || t.state === 'awaiting_payment_proof' || t.context.upsell === true;
  if (placed && !building && (read.orderRequest === 'change' || (gaveDelivery && afterOrder && !read.shop))) {
    return handoff(t, `The customer wants to change order ${placed.order_number} (${STATUS_EN[placed.status] ?? placed.status}): "${clip(text)}"`);
  }
  // "2 kar dein" for the order being built is a new quantity of the item in focus.
  if (read.orderRequest === 'change' && building && read.quantity != null && !read.shop) read = { ...read, shop: 'order' };

  // A payment method named before the order is read back is remembered for the read-back.
  if (read.payment && !awaitingProof) t.context = { ...t.context, payPref: read.payment };

  if (read.shop || read.productQuery?.trim()) {
    t.context = without(t.context, ['lookup']); // they moved on to buying: stop asking for an old order's number
    return shopping(t, read);
  }

  if (gaveDelivery && building) return proceedCheckout(t); // the address step, or a new address for the order being built
  // An address in reply to a price is the buyer ordering at that price. Never for a suggested add-on.
  const table = onTable(t);
  if (gaveDelivery && table?.price != null && t.context.upsell !== true && !afterOrder) return shopping(t, { ...read, shop: 'order' });

  if (read.payment && !awaitingProof && unplaced) return readBack(t, t.pendingOrder!.id, read.payment);
  if (read.orderRequest === 'change' && unplaced) return declinePending(t, { kind: 'place', orderId: t.pendingOrder!.id, total: t.pendingOrder!.total, method: null, at: now() });
  return converse(t, read);
}

/** The model's own answer to a question, a greeting or small talk; then the step it interrupted. */
async function converse(t: Turn, read: TurnRead, fallback = ''): Promise<void> {
  const midStep = !!pendingOf(t.context) || ORDER_FLOW_STATES.includes(t.state) || t.state === 'negotiating';
  if (read.kind === 'greeting' && !midStep) {
    // The merchant's own greeting (P2 step 6) and today's hours (FR-P2.5): both merchant text, so the guard allows their numbers.
    const persona = (t.merchant.bot_persona ?? {}) as { greeting?: string };
    const hours = todayHoursText(t.merchant.business_hours);
    // The merchant wrote one greeting; on a website with its own name, that name takes the place of the shop's.
    const shopName = t.merchant.business_name;
    const own = shopName ? persona.greeting?.trim().split(shopName).join(t.cc.businessName) : persona.greeting?.trim();
    const spec: ReplySpec = { kind: 'greeting', ...(own ? { greetingText: own } : {}), ...(hours ? { hoursText: hours } : {}) };
    return say(t, await phrase(t, spec), 'browsing', without(t.context, ['upsell']));
  }
  if (read.kind === 'thanks' && !resumeLine(t)) return thankBuyer(t);
  let answer = vetted(t, read.reply);
  if (read.needsMerchant || DEFER_RE.test(answer)) {
    await askMerchant(t, t.text);
    if (!DEFER_RE.test(answer)) answer = join(answer, DEFER_LINE);
  }
  t.context = without(t.context, ['upsell']); // the add-on suggestion's turn is over
  await answerAndResume(t, answer || fallback);
}

/**
 * Looking, pricing, bargaining and "order kar do". The engine decides every price, and is asked
 * only when the buyer asks for a price, makes an offer or agrees: a question never moves it.
 */
async function shopping(t: Turn, read: TurnRead): Promise<void> {
  const { db, ctx, cc, catalog } = t;
  // Only carry the product in focus forward when the buyer did NOT name a new one: a mention
  // that doesn't match the catalog is "not found", never a silent fallback to the previous product.
  const activeId = t.context.activeProductId as string | undefined;
  const mentioned = !!read.productQuery?.trim();
  const hit = resolveProduct(read.productQuery, catalog);
  // Several matches ("shirt" → T-Shirt, Dress Shirt): stay on the one in focus if it is among
  // them, otherwise ask which one. Never pick arbitrarily.
  const candidates = Array.isArray(hit) ? hit : null;
  const single = Array.isArray(hit) ? null : hit;
  const product = candidates ? candidates.find((c) => c.id === activeId) ?? null : single ?? (mentioned ? null : catalog.find((c) => c.id === activeId) ?? null);

  if (!product) {
    if (candidates) return answerAndResume(t, fallbackText({ kind: 'choose_product', options: candidates.slice(0, 5).map((c) => c.name) }));
    // After a finished order, a "yes" that names nothing has nothing on the table to buy: the
    // buyer is acknowledging ("acha jee parcel aa gaya"). Thanks, never "kaunsa product chahiye?".
    if (!mentioned && read.shop === 'order' && t.state === 'completed') return thankBuyer(t);
    const q = (read.productQuery ?? '').trim();
    // Named something we don't carry → say so; no product at all → ask which.
    const none = fallbackText(mentioned || !catalog.length ? { kind: 'not_found', query: q || t.text.trim() } : { kind: 'clarify' });
    return read.shop ? answerAndResume(t, none) : converse(t, read, none);
  }
  if (product.trackStock && product.stock != null && product.stock <= 0) return answerAndResume(t, fallbackText({ kind: 'out_of_stock', productName: product.name }));

  const refocus = (extra: Ctx = {}): Ctx => ({ ...without(t.context, activeId === product.id ? ['upsell'] : ['upsell', 'activeNegotiationId']), activeProductId: product.id, ...extra });
  // A question about this product: it is now the one in focus, and the answer is the model's.
  if (!read.shop) {
    t.context = refocus();
    return converse(t, read);
  }
  // The model's answer to a question asked along with the price ("cotton hai? kitne ka?").
  const lead = read.shop === 'price' || read.shop === 'photo' ? vetted(t, read.reply) : '';

  const qty = read.quantity != null && read.quantity > 0 ? Math.round(read.quantity) : null;
  const tooMany = (n: number): boolean => product.trackStock && product.stock != null && n > product.stock;
  const limited = () => { t.context = refocus(); return answerAndResume(t, fallbackText({ kind: 'limited_stock', productName: product.name, available: product.stock! })); };

  // Already agreed and in the order being built.
  const line = t.cart.find((c) => c.productId === product.id) ?? null;
  if (line && read.shop === 'offer') return answerAndResume(t, `${product.name} Rs ${rupees(line.unit)} par final ho chuka hai, is se kam nahi ho sakega.`);
  if (line && (qty == null || qty === line.quantity)) {
    if (read.shop === 'order') return proceedCheckout(t); // carry on with the order
    const total = line.quantity > 1 ? ` (${line.quantity} ki total Rs ${rupees(line.unit * line.quantity)})` : '';
    const priceLine = `${product.name} Rs ${rupees(line.unit)}${total} par aapke order mein hai.`;
    if (read.shop === 'photo') {
      const img = productImageUrl(loadConfig().SUPABASE_URL, product.images?.[0]);
      if (img) return sayImage(t, img, join(lead, priceLine, resumeLine(t)), t.state, t.context);
    }
    return answerAndResume(t, join(lead, priceLine));
  }
  if (line) {
    // A new quantity re-opens the line: the order being built changes, so its draft and read-back go.
    if (tooMany(qty!)) return limited();
    await dropDraft(t);
    await saveNeg(db, line.negId, { status: 'ongoing', quantity: qty, agreed_price: null, last_bot_offer: line.unit });
    t.cart = t.cart.filter((c) => c !== line);
  }

  const found = await db.from('negotiations').select('*').eq('conversation_id', ctx.conversationId).eq('product_id', product.id).eq('status', 'ongoing')
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  const existing = found.data as NegRow | null;
  // Quantity: an explicit mention wins; otherwise KEEP the negotiation's quantity
  // ("2 shirts" then "1900 final" must stay an order for 2, not silently reset to 1).
  const quantity = qty ?? existing?.quantity ?? 1;
  // Never quote or agree to more than can be delivered.
  if (tooMany(quantity)) return limited();
  if ((!product.trackStock && quantity > MAX_UNTRACKED_QTY) || (cc.website && quantity > MAX_WEBSITE_QTY)) {
    t.context = refocus();
    return handoff(t, `Bulk request${cc.website ? ' from your website' : ''}: ${quantity} × ${product.name}.`);
  }

  // The buyer has been told a price for this product: a bargaining row exists, or the photo or the add-on suggestion named it.
  const priced = !!existing || t.context.pricedProductId === product.id;
  const neg = existing ?? ((await getOrCreateNegotiation(db, ctx, product, quantity)) as NegRow | null);
  if (!neg) return handoff(t, 'The bot could not record the price talk for this chat (a database error), so it handed the chat to you.');
  if (qty && neg.quantity !== qty) await saveNeg(db, neg.id, { quantity: qty });
  // The buyer moved on to a product: whatever read-back was waiting is no longer the last thing asked.
  const focus = { ...without(refocus(), ['confirm']), activeNegotiationId: neg.id, pricedProductId: product.id };
  // Engine prices are per-unit; for "3 kitnay ki?" the reply also states the line total.
  const withQty = (unitPaisa: number) => (quantity > 1 ? { quantity, totalRupees: rupees(unitPaisa * quantity) } : {});
  const tablePrice = neg.last_bot_offer; // null: only the list price has been stated, if any
  const firstTouch = activeId !== product.id;

  if (read.shop === 'photo') {
    const img = productImageUrl(loadConfig().SUPABASE_URL, product.images?.[0]);
    const caption = join(lead, await phrase(t, { kind: 'quote', productName: product.name, priceRupees: rupees(tablePrice ?? product.price), ...withQty(tablePrice ?? product.price) }));
    const next: BotState = tablePrice != null ? 'negotiating' : 'product_qa';
    if (img) return sayImage(t, img, caption, next, focus);
    return say(t, `Maazrat, ${product.name} ki photo abhi available nahi. ${caption}`, next, focus);
  }

  const offering = read.offerPaisa != null;
  // A price question, or "order kar do" for something whose price the buyer has not been told:
  // state the price. Asking never moves it: a price already on the table is repeated as it is.
  if (read.shop === 'price' || (read.shop === 'order' && !priced && !offering)) {
    const ask = read.shop === 'order' ? 'Order kar doon?' : null;
    if (tablePrice != null) {
      const restated = await phrase(t, { kind: 'counter', productName: product.name, priceRupees: rupees(tablePrice), final: !!neg.final_offered, ...withQty(tablePrice) });
      return say(t, join(lead, restated, ask), 'negotiating', focus);
    }
    const quote = join(lead, await phrase(t, { kind: 'quote', productName: product.name, priceRupees: rupees(product.price), ...withQty(product.price) }), ask);
    // First mention of a product with a photo → send the photo with the quote as caption.
    const img = firstTouch ? productImageUrl(loadConfig().SUPABASE_URL, product.images?.[0]) : null;
    if (img) return sayImage(t, img, quote, 'product_qa', focus);
    return say(t, quote, 'product_qa', focus);
  }

  // An offer, a request for a discount, or a yes to the price on the table: the engine decides.
  const accepting = read.shop === 'order' && !offering;
  let customerOffer: number | null = accepting ? tablePrice ?? product.price : read.offerPaisa;
  // "2 shirts 3000 me" is a TOTAL for the lot — convert to per-unit before comparing
  // against the per-unit list/floor, or a below-floor bulk offer looks like a premium.
  if (offering && customerOffer != null && read.offerScope === 'total' && quantity > 1) customerOffer = Math.round(customerOffer / quantity / 100) * 100;

  const decision = decide({
    product: toPricing(product),
    defaults: t.defaults,
    quantity,
    history: {
      rounds: neg.rounds ?? 0,
      lastBotOffer: neg.last_bot_offer ?? null,
      lastCustomerOffer: neg.last_customer_offer ?? null,
      finalOffered: neg.final_offered ?? false,
      status: 'ongoing',
    },
    customerOffer,
    intent: accepting ? 'accepts' : customerOffer != null ? 'offer' : 'wants_discount',
  });
  const negPatch: Record<string, unknown> = { floor_price: decision.audit.floor, last_customer_offer: customerOffer ?? neg.last_customer_offer ?? null, quantity };

  // ACCEPT → lock the deal and go on to the order. CD-15/16.
  if (decision.action === 'ACCEPT') {
    await saveNeg(db, neg.id, { ...negPatch, status: 'agreed', agreed_price: decision.price, last_bot_offer: decision.price });
    await dropDraft(t); // the order being built just changed
    t.neg = null;
    t.context = { ...without(t.context, ['upsell', 'confirm']), activeProductId: product.id, activeNegotiationId: neg.id, pricedProductId: product.id };
    return proceedCheckout(t, await phrase(t, { kind: 'accept', productName: product.name, priceRupees: rupees(decision.price!), ...withQty(decision.price!) }));
  }

  let spec: ReplySpec;
  switch (decision.action) {
    case 'COUNTER':
      spec = { kind: 'counter', productName: product.name, priceRupees: rupees(decision.price!), final: decision.final, ...withQty(decision.price!) };
      Object.assign(negPatch, { rounds: decision.audit.round, last_bot_offer: decision.price, final_offered: (neg.final_offered ?? false) || !!decision.final });
      break;
    case 'HOLD':
      spec = { kind: 'hold', productName: product.name, priceRupees: rupees(decision.price!), ...withQty(decision.price!) };
      // Persist the price we just told the customer — a following "theek hai" must
      // close at THIS price, never fall back to full list price.
      Object.assign(negPatch, { last_bot_offer: decision.price });
      break;
    case 'REJECT':
      // Stalemate (§4.5). 'hold_and_close': stay firm at the final price and keep the deal open,
      // so a later "theek hai" closes at that price. Default 'handoff': a person takes over.
      if (t.defaults.stalemateAction === 'hold_and_close') {
        const last = decision.audit.floor;
        spec = { kind: 'hold', productName: product.name, priceRupees: rupees(last), ...withQty(last) };
        Object.assign(negPatch, { last_bot_offer: last });
        break;
      }
      await saveNeg(db, neg.id, { ...negPatch, status: 'rejected' });
      t.context = focus;
      t.state = 'negotiating';
      return handoff(t, `Haggling stalled on ${product.name}: the customer won't meet the lowest price.`);
    default:
      spec = { kind: 'clarify' };
  }
  await saveNeg(db, neg.id, negPatch);
  await say(t, await phrase(t, spec), 'negotiating', focus);
}

/**
 * Something was agreed, or the delivery details changed: take the next step of the order. Ask for
 * what is missing of the address; once it is complete, build the draft and read the whole order
 * back. Nothing is placed here.
 */
async function proceedCheckout(t: Turn, lead?: string): Promise<void> {
  t.cart = await loadCart(t);
  if (!t.cart.length) return answerAndResume(t, lead ?? '');
  if (missingDelivery(t).length) {
    await dropDraft(t); // a correction made it incomplete: the old address must not be confirmed any more
    return say(t, join(lead, askDeliveryLine(t)), 'collecting_delivery', without(t.context, ['confirm']));
  }
  const d = deliveryOf(t.context);
  // Default to the customer's WhatsApp number (their real phone) if they didn't type one.
  const delivery: DeliveryInfo = { name: d.name!, address: d.address!, area: d.area!, city: d.city ?? null, phone: d.phone ?? t.ctx.customerWaId ?? null };
  const charge = deliveryCharge(t, delivery.area);
  await dropDraft(t); // one draft per chat: the read-back is always of what was just built
  if (charge === null) {
    // Area not served: say so and take another address — never charge the default for it.
    return say(t, join(lead, notServedMsg(delivery.area!)), 'collecting_delivery', { ...t.context, delivery: { ...delivery, address: null, area: null, city: null } });
  }
  const order = await createDraftOrder(t.db, t.ctx, delivery, charge);
  if (!order) return handoff(t, 'The bot could not create the order for this chat (a database error). Please take the order by hand.');
  t.context = { ...t.context, delivery, pendingOrderId: order.orderId };
  await readBack(t, order.orderId, (t.context.payPref as PaymentMethodKind | undefined) ?? null, lead);
}
